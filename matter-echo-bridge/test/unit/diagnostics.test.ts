import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { describe, it } from "node:test";
import { decodeRecords, DnsType, encodeQuery, encodeResponse } from "../../src/diagnostics/dns.js";
import { type MdnsService, scanMdns } from "../../src/diagnostics/MdnsScanner.js";
import { runDiagnostics } from "../../src/diagnostics/NetworkDiagnostics.js";

describe("DNS codec", () => {
    it("round-trips the record types the diagnostics use", () => {
        const message = encodeResponse([
            { type: DnsType.PTR, name: "_matter._tcp.local", target: "ABCD-0001._matter._tcp.local" },
            { type: DnsType.SRV, name: "ABCD-0001._matter._tcp.local", target: "A1B2C3D4E5F6.local", port: 5540 },
            { type: DnsType.TXT, name: "ABCD-0001._matter._tcp.local", entries: { SII: "500", T: "0", flag: "" } },
            { type: DnsType.A, name: "A1B2C3D4E5F6.local", address: "192.168.1.40" },
            { type: DnsType.AAAA, name: "A1B2C3D4E5F6.local", address: "fe80::1234:5678:9abc:def0" },
            { type: DnsType.AAAA, name: "A1B2C3D4E5F6.local", address: "fd12:3456:789a:1::25" },
        ]);
        const records = decodeRecords(message);
        assert.equal(records.length, 6);
        assert.deepEqual(records[1], { type: DnsType.SRV, name: "ABCD-0001._matter._tcp.local", target: "A1B2C3D4E5F6.local", port: 5540 });
        assert.deepEqual(records[2], { type: DnsType.TXT, name: "ABCD-0001._matter._tcp.local", entries: { SII: "500", T: "0", flag: "" } });
        assert.equal((records[4] as { address: string }).address, "fe80::1234:5678:9abc:def0");
        assert.equal((records[5] as { address: string }).address, "fd12:3456:789a:1::25");
    });

    it("follows compression pointers and survives garbage", () => {
        // Header with one answer: PTR whose owner name is a pointer back into its own data.
        const name = Buffer.from([5, ...Buffer.from("_test"), 5, ...Buffer.from("local"), 0]);
        const header = Buffer.alloc(12);
        header.writeUInt16BE(1, 6);
        const fixed = Buffer.alloc(10);
        fixed.writeUInt16BE(DnsType.PTR, 0);
        fixed.writeUInt16BE(1, 2);
        const data = Buffer.from([3, ...Buffer.from("dev"), 0xc0, 12]);
        fixed.writeUInt16BE(data.length, 8);
        const records = decodeRecords(Buffer.concat([header, name, fixed, data]));
        assert.deepEqual(records, [{ type: DnsType.PTR, name: "_test.local", target: "dev._test.local" }]);

        assert.deepEqual(decodeRecords(Buffer.from([1, 2, 3])), []);
        const looping = Buffer.concat([header, Buffer.from([0xc0, 12]), fixed]);
        assert.doesNotThrow(() => decodeRecords(looping));
        assert.doesNotThrow(() => decodeRecords(Buffer.concat([header, name, fixed.subarray(0, 4)])));
    });

    it("refuses names built to be expensive", () => {
        // 60 KB of labels ending in a pointer back to their start: unbounded decoding would build megabyte names.
        const header = Buffer.alloc(12);
        header.writeUInt16BE(1000, 6);
        const labels = Buffer.concat(Array.from({ length: 20000 }, () => Buffer.from([2, 0x61, 0x61])));
        const loop = Buffer.concat([header, labels, Buffer.from([0xc0, 12])]);
        const startedAt = Date.now();
        assert.deepEqual(decodeRecords(loop), []);
        assert.ok(Date.now() - startedAt < 200);

        // A forward pointer is never valid.
        const forward = Buffer.concat([header, Buffer.from([0xc0, 40]), Buffer.alloc(40)]);
        assert.deepEqual(decodeRecords(forward), []);
    });

    it("sets the unicast-response bit on queries", () => {
        const query = encodeQuery([{ name: "_matter._tcp.local", type: DnsType.PTR }], { unicastResponse: true });
        assert.equal(query.readUInt16BE(4), 1);
        assert.equal(query.readUInt16BE(query.length - 2), 0x8001);
    });
});

describe("mDNS scanner", () => {
    it("collects instances, hosts, text records and addresses from a responder", async () => {
        // A stand-in for the devices on the LAN: answers PTR questions in one packet and the rest in a second one.
        const responder = createSocket("udp4");
        await new Promise<void>(resolve => responder.bind(0, "127.0.0.1", resolve));
        responder.on("message", (message, remote) => {
            const text = message.toString("latin1");
            if (text.includes("_matterc")) {
                responder.send(encodeResponse([{ type: DnsType.PTR, name: "_matterc._udp.local", target: "DD200C20D25AE5F7._matterc._udp.local" }]), remote.port, remote.address);
            }
            if (text.includes("DD200C20D25AE5F7")) {
                responder.send(
                    encodeResponse([
                        { type: DnsType.SRV, name: "DD200C20D25AE5F7._matterc._udp.local", target: "B75AFB458ECD.local", port: 5540 },
                        { type: DnsType.TXT, name: "DD200C20D25AE5F7._matterc._udp.local", entries: { D: "840", VP: "65521+32769", CM: "1", DN: "Smart Plug" } },
                    ]),
                    remote.port,
                    remote.address,
                );
            }
            if (text.includes("B75AFB458ECD")) {
                responder.send(encodeResponse([{ type: DnsType.A, name: "B75AFB458ECD.local", address: "192.168.1.77" }]), remote.port, remote.address);
            }
        });
        try {
            const port = responder.address().port;
            const found = await scanMdns({
                services: ["_matterc._udp.local", "_meshcop._udp.local"],
                timeoutMs: 600,
                targets: [{ family: "udp4", address: "127.0.0.1", port }],
            });
            assert.deepEqual(found, [
                {
                    service: "_matterc._udp.local",
                    instance: "DD200C20D25AE5F7",
                    host: "B75AFB458ECD.local",
                    port: 5540,
                    txt: { D: "840", VP: "65521+32769", CM: "1", DN: "Smart Plug" },
                    addresses: ["192.168.1.77"],
                },
            ]);
        } finally {
            responder.close();
        }
    });
});

describe("network diagnostics", () => {
    const base = { matterBridgePort: 45540, wemoEnabled: false, wemoSsdpPort: 1900, bridgeRunning: false, scanTimeoutMs: 10 };

    it("explains that Thread plugs need a border router when none is on the network", async () => {
        const services: MdnsService[] = [
            { service: "_matter._tcp.local", instance: "F1-01", host: "AABBCCDDEEFF.local", port: 5540, txt: {}, addresses: ["192.168.1.30", "fe80::1"] },
            { service: "_amzn-wplay._tcp.local", instance: "amzn.dmgr:1", host: "echo.local", port: 1234, txt: { n: "Echo Show" }, addresses: ["192.168.1.9"] },
        ];
        const report = await runDiagnostics({ ...base, scan: async () => services });
        assert.equal(report.operationalNodes.length, 1);
        assert.equal(report.operationalNodes[0]!.likelyThread, false);
        assert.equal(report.amazonDevices[0]!.name, "Echo Show");
        assert.ok(report.conclusions.some(text => text.includes("non c'è alcun Thread border router")));
        assert.ok(report.conclusions.some(text => text.includes("non è in esecuzione")));
        assert.equal(report.checks.find(check => check.id === "mdns")?.status, "ok");
    });

    it("recognises nodes announced by a border router as Thread devices", async () => {
        const services: MdnsService[] = [
            { service: "_matter._tcp.local", instance: "F1-02", host: "1A2B3C4D5E6F7081.local", port: 5540, txt: {}, addresses: ["fd9a:1c2b:3d4e:1:aaaa:bbbb:cccc:dddd"] },
            { service: "_meshcop._udp.local", instance: "BR-1", host: "br.local", port: 49154, txt: { vn: "Apple Inc.", mn: "HomePod", nn: "MyHome" }, addresses: ["192.168.1.5"] },
        ];
        const report = await runDiagnostics({ ...base, scan: async () => services });
        assert.equal(report.operationalNodes[0]!.likelyThread, true);
        assert.deepEqual(report.threadBorderRouters[0], { name: "BR-1", vendor: "Apple Inc.", model: "HomePod", network: "MyHome", addresses: ["192.168.1.5"] });
        assert.ok(report.conclusions.some(text => text.includes("sembrano essere su Thread")));
        assert.ok(report.conclusions.some(text => text.includes("Trovati 1 Thread border router")));
    });

    it("points at multicast filtering when nothing answers, and reads the bridge's own state", async () => {
        const report = await runDiagnostics({
            ...base,
            bridgeRunning: true,
            scan: async () => [],
            bridgeStatus: {
                devices: [{ name: "Lampada", reachable: false, lastError: "timeout" }],
                exposers: { matter: { commissioned: false, fabrics: [] } },
                sources: { matter: { nodes: [{ connection: "reconnecting", networkTypes: ["thread"] }] } },
            },
        });
        const mdns = report.checks.find(check => check.id === "mdns");
        assert.equal(mdns?.status, "warn");
        assert.match(mdns?.hint ?? "", /multicast/);
        assert.equal(report.checks.some(check => check.id === "port-matter"), false, "a running bridge legitimately holds its port");
        assert.ok(report.conclusions.some(text => text.includes("non ha visto alcun dispositivo")));
        assert.ok(!report.conclusions.some(text => text.includes("non c'è alcun Thread border router")), "no claim about Thread without evidence");
        assert.ok(report.conclusions.some(text => text.includes("non raggiunge: Lampada")));
        assert.ok(report.conclusions.some(text => text.includes("non è ancora abbinato ad Alexa")));
        assert.ok(report.conclusions.some(text => text.includes("sono su Thread")));
    });
});
