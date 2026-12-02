/**
 * The small part of the DNS wire format (RFC 1035, with the mDNS conventions of RFC 6762) that the diagnostics need:
 * building a query and reading PTR, SRV, TXT, A and AAAA records out of a response.
 */

export const DnsType = { A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33 } as const;
export type DnsTypeCode = (typeof DnsType)[keyof typeof DnsType];

/** Upper bound on the records read from one message. */
const MAX_RECORDS = 256;

export interface DnsQuestion {
    name: string;
    type: number;
}

export type DnsRecord =
    | { type: typeof DnsType.PTR; name: string; target: string }
    | { type: typeof DnsType.SRV; name: string; target: string; port: number }
    | { type: typeof DnsType.TXT; name: string; entries: Record<string, string> }
    | { type: typeof DnsType.A | typeof DnsType.AAAA; name: string; address: string };

/** Builds a query. With `unicastResponse` the mDNS "QU" bit asks responders to answer the sender directly. */
export function encodeQuery(questions: DnsQuestion[], options?: { id?: number; unicastResponse?: boolean }): Buffer {
    const parts: Buffer[] = [];
    const header = Buffer.alloc(12);
    header.writeUInt16BE(options?.id ?? 0, 0);
    header.writeUInt16BE(questions.length, 4);
    parts.push(header);
    for (const question of questions) {
        parts.push(encodeName(question.name));
        const tail = Buffer.alloc(4);
        tail.writeUInt16BE(question.type, 0);
        tail.writeUInt16BE(1 | (options?.unicastResponse ? 0x8000 : 0), 2);
        parts.push(tail);
    }
    return Buffer.concat(parts);
}

/** Builds a response carrying `records`; names are written without compression. Used by the tests. */
export function encodeResponse(records: DnsRecord[], id = 0): Buffer {
    const parts: Buffer[] = [];
    const header = Buffer.alloc(12);
    header.writeUInt16BE(id, 0);
    header.writeUInt16BE(0x8400, 2);
    header.writeUInt16BE(records.length, 6);
    parts.push(header);
    for (const record of records) {
        let data: Buffer;
        if (record.type === DnsType.PTR) {
            data = encodeName(record.target);
        } else if (record.type === DnsType.SRV) {
            const fixed = Buffer.alloc(6);
            fixed.writeUInt16BE(record.port, 4);
            data = Buffer.concat([fixed, encodeName(record.target)]);
        } else if (record.type === DnsType.TXT) {
            data = Buffer.concat(
                Object.entries(record.entries).map(([key, value]) => {
                    const entry = Buffer.from(`${key}=${value}`, "utf8");
                    return Buffer.concat([Buffer.from([entry.length]), entry]);
                }),
            );
        } else if (record.type === DnsType.A) {
            data = Buffer.from(record.address.split(".").map(Number));
        } else {
            data = ipv6ToBuffer(record.address);
        }
        const fixed = Buffer.alloc(10);
        fixed.writeUInt16BE(record.type, 0);
        fixed.writeUInt16BE(1, 2);
        fixed.writeUInt32BE(120, 4);
        fixed.writeUInt16BE(data.length, 8);
        parts.push(encodeName(record.name), fixed, data);
    }
    return Buffer.concat(parts);
}

/**
 * Reads the records of a DNS message. Record types the diagnostics do not use are skipped. A malformed message
 * yields the records read up to the damage instead of throwing: the input comes from arbitrary devices on the LAN.
 */
export function decodeRecords(message: Buffer): DnsRecord[] {
    const records: DnsRecord[] = [];
    try {
        if (message.length < 12) {
            return records;
        }
        const questions = message.readUInt16BE(4);
        // No genuine mDNS answer carries more records than this.
        const total = Math.min(message.readUInt16BE(6) + message.readUInt16BE(8) + message.readUInt16BE(10), MAX_RECORDS);
        let offset = 12;
        for (let i = 0; i < questions; i++) {
            offset = readName(message, offset).next + 4;
        }
        for (let i = 0; i < total && offset < message.length; i++) {
            const owner = readName(message, offset);
            offset = owner.next;
            const type = message.readUInt16BE(offset);
            const length = message.readUInt16BE(offset + 8);
            const dataStart = offset + 10;
            const dataEnd = dataStart + length;
            if (dataEnd > message.length) {
                break;
            }
            if (type === DnsType.PTR) {
                records.push({ type, name: owner.name, target: readName(message, dataStart).name });
            } else if (type === DnsType.SRV && length >= 7) {
                records.push({
                    type,
                    name: owner.name,
                    port: message.readUInt16BE(dataStart + 4),
                    target: readName(message, dataStart + 6).name,
                });
            } else if (type === DnsType.TXT) {
                records.push({ type, name: owner.name, entries: readTxt(message.subarray(dataStart, dataEnd)) });
            } else if (type === DnsType.A && length === 4) {
                records.push({ type, name: owner.name, address: [...message.subarray(dataStart, dataEnd)].join(".") });
            } else if (type === DnsType.AAAA && length === 16) {
                records.push({ type, name: owner.name, address: bufferToIpv6(message.subarray(dataStart, dataEnd)) });
            }
            offset = dataEnd;
        }
    } catch {
        // Truncated or malformed: keep what was read.
    }
    return records;
}

function encodeName(name: string): Buffer {
    const parts: Buffer[] = [];
    for (const label of name.split(".").filter(part => part.length > 0)) {
        const bytes = Buffer.from(label, "utf8").subarray(0, 63);
        parts.push(Buffer.from([bytes.length]), bytes);
    }
    parts.push(Buffer.from([0]));
    return Buffer.concat(parts);
}

/**
 * Reads a possibly compressed name. A name is at most 255 bytes long (RFC 1035) and a compression pointer may only
 * point backwards; anything else is a malformed or hostile message and throws, which ends the decoding of that
 * message.
 */
function readName(message: Buffer, start: number): { name: string; next: number } {
    const labels: string[] = [];
    let offset = start;
    let next: number | undefined;
    let length = 0;
    for (;;) {
        const size = message.readUInt8(offset);
        if (size === 0) {
            offset += 1;
            break;
        }
        if ((size & 0xc0) === 0xc0) {
            const target = ((size & 0x3f) << 8) | message.readUInt8(offset + 1);
            if (target >= offset) {
                throw new RangeError("DNS compression pointer does not point backwards");
            }
            next ??= offset + 2;
            offset = target;
            continue;
        }
        length += size + 1;
        if (size > 63 || length > 255) {
            throw new RangeError("DNS name too long");
        }
        labels.push(message.toString("utf8", offset + 1, offset + 1 + size));
        offset += 1 + size;
    }
    return { name: labels.join("."), next: next ?? offset };
}

function readTxt(data: Buffer): Record<string, string> {
    const entries: Record<string, string> = {};
    let offset = 0;
    while (offset < data.length) {
        const length = data.readUInt8(offset);
        const entry = data.toString("utf8", offset + 1, Math.min(offset + 1 + length, data.length));
        offset += 1 + length;
        if (entry.length === 0) {
            continue;
        }
        const separator = entry.indexOf("=");
        if (separator < 0) {
            entries[entry] = "";
        } else {
            entries[entry.slice(0, separator)] = entry.slice(separator + 1);
        }
    }
    return entries;
}

function bufferToIpv6(data: Buffer): string {
    const groups: string[] = [];
    for (let i = 0; i < 16; i += 2) {
        groups.push(data.readUInt16BE(i).toString(16));
    }
    // Collapse the longest run of zero groups, as addresses are usually written.
    let bestStart = -1;
    let bestLength = 0;
    for (let i = 0; i < 8; ) {
        if (groups[i] !== "0") {
            i++;
            continue;
        }
        let j = i;
        while (j < 8 && groups[j] === "0") {
            j++;
        }
        if (j - i > bestLength) {
            bestStart = i;
            bestLength = j - i;
        }
        i = j;
    }
    if (bestLength < 2) {
        return groups.join(":");
    }
    return `${groups.slice(0, bestStart).join(":")}::${groups.slice(bestStart + bestLength).join(":")}`;
}

function ipv6ToBuffer(address: string): Buffer {
    const [head = "", tail] = address.split("::");
    const headGroups = head.length > 0 ? head.split(":") : [];
    const tailGroups = tail !== undefined && tail.length > 0 ? tail.split(":") : [];
    const missing = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
    const groups = [...headGroups, ...Array<string>(Math.max(0, missing)).fill("0"), ...tailGroups];
    const buffer = Buffer.alloc(16);
    for (let i = 0; i < 8; i++) {
        buffer.writeUInt16BE(parseInt(groups[i] ?? "0", 16) || 0, i * 2);
    }
    return buffer;
}
