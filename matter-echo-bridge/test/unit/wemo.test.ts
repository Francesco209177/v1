import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { request as httpRequest } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BridgeApp } from "../../src/app/BridgeApp.js";
import { buildConfig } from "../../src/core/Config.js";
import { isPrivateIpv4, serialOf } from "../../src/northbound/wemo/WemoExposer.js";
import "../helpers/quiet.js";

const SSDP_PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE_PORT = 41000 + Math.floor(Math.random() * 10000);

async function startApp(dataDir: string, allowedClients: string[] = []): Promise<BridgeApp> {
    const app = new BridgeApp({
        config: buildConfig({
            dataDir,
            controller: { enabled: false },
            matterBridge: { enabled: false },
            wemo: { enabled: true, address: "127.0.0.1", ssdpPort: SSDP_PORT, basePort: BASE_PORT, allowedClients },
            devices: { defaultExposure: ["wemo"] },
            virtualDevices: [
                { id: "t1", name: "Presa <Test> & Co" },
                { id: "t2", name: "Seconda" },
            ],
        }),
    });
    await app.start();
    return app;
}

function search(target: string, waitMs = 400): Promise<string[]> {
    return new Promise((resolve, reject) => {
        const socket = createSocket("udp4");
        const replies: string[] = [];
        socket.on("message", message => replies.push(message.toString("latin1")));
        socket.on("error", reject);
        const request = ["M-SEARCH * HTTP/1.1", "HOST: 239.255.255.250:1900", 'MAN: "ssdp:discover"', "MX: 3", `ST: ${target}`, "", ""].join("\r\n");
        socket.send(request, SSDP_PORT, "127.0.0.1");
        setTimeout(() => {
            socket.close();
            resolve(replies);
        }, waitMs);
    });
}

async function soap(port: number, action: string, body: string): Promise<{ status: number; text: string }> {
    const response = await fetch(`http://127.0.0.1:${port}/upnp/control/basicevent1`, {
        method: "POST",
        headers: { SOAPACTION: `"urn:Belkin:service:basicevent:1#${action}"`, "Content-Type": 'text/xml; charset="utf-8"' },
        body,
    });
    return { status: response.status, text: await response.text() };
}

const setBody = (value: number) =>
    `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>` +
    `<u:SetBinaryState xmlns:u="urn:Belkin:service:basicevent:1"><BinaryState>${value}</BinaryState></u:SetBinaryState></s:Body></s:Envelope>`;

describe("WeMo emulation", () => {
    let dataDir: string;
    let app: BridgeApp;

    before(async () => {
        dataDir = await mkdtemp(join(tmpdir(), "meb-wemo-"));
        app = await startApp(dataDir);
    });

    after(async () => {
        await app.stop();
        await rm(dataDir, { recursive: true, force: true });
    });

    it("answers an SSDP search with one reply per device", async () => {
        const replies = await search("urn:Belkin:device:**");
        assert.equal(replies.length, 2);
        for (const reply of replies) {
            assert.match(reply, /^HTTP\/1\.1 200 OK\r\n/);
            assert.match(reply, /\r\nST: urn:Belkin:device:\*\*\r\n/);
            assert.match(reply, /\r\nLOCATION: http:\/\/127\.0\.0\.1:\d+\/setup\.xml\r\n/);
            assert.match(reply, /\r\nUSN: uuid:Socket-1_0-MEB[0-9A-F]{11}::urn:Belkin:device:\*\*\r\n/);
        }
        assert.equal((await search("upnp:rootdevice")).length, 2, "also answers the generic root device search");
    });

    it("ignores searches for other device types", async () => {
        assert.equal((await search("urn:schemas-upnp-org:device:MediaRenderer:1", 250)).length, 0);
    });

    it("describes each device with a stable serial and an XML-safe name", async () => {
        const device = app.core.resolve("Presa <Test> & Co");
        const port = app.wemo!.portOf(device.record.id)!;
        assert.equal(port, BASE_PORT + device.record.slot);
        const response = await fetch(`http://127.0.0.1:${port}/setup.xml`);
        assert.equal(response.status, 200);
        const xml = await response.text();
        assert.match(xml, /<deviceType>urn:Belkin:device:controllee:1<\/deviceType>/);
        assert.ok(xml.includes("<friendlyName>Presa &lt;Test&gt; &amp; Co</friendlyName>"));
        assert.ok(xml.includes(`<UDN>uuid:Socket-1_0-${serialOf(device.record)}</UDN>`));
        assert.equal((await fetch(`http://127.0.0.1:${port}/eventservice.xml`)).status, 200);
        assert.equal((await fetch(`http://127.0.0.1:${port}/nothing`)).status, 404);
    });

    it("reports and switches the state over SOAP", async () => {
        const device = app.core.resolve("Seconda");
        const port = app.wemo!.portOf(device.record.id)!;

        let reply = await soap(port, "GetBinaryState", "");
        assert.equal(reply.status, 200);
        assert.match(reply.text, /<BinaryState>0<\/BinaryState>/);

        reply = await soap(port, "SetBinaryState", setBody(1));
        assert.equal(reply.status, 200);
        assert.match(reply.text, /SetBinaryStateResponse[\s\S]*<BinaryState>1<\/BinaryState>/);
        assert.equal(app.core.resolve("Seconda").state.on, true);
        assert.equal(app.core.resolve("Presa <Test> & Co").state.on, false, "the other device is untouched");

        reply = await soap(port, "GetBinaryState", "");
        assert.match(reply.text, /<BinaryState>1<\/BinaryState>/);

        reply = await soap(port, "SetBinaryState", setBody(0));
        assert.equal(app.core.resolve("Seconda").state.on, false);
    });

    it("rejects malformed and unknown actions with an error instead of a false confirmation", async () => {
        const port = app.wemo!.portOf(app.core.resolve("Seconda").record.id)!;
        assert.equal((await soap(port, "SetBinaryState", "<BinaryState>7</BinaryState>")).status, 400);
        assert.equal((await soap(port, "Reboot", "")).status, 500);
        assert.equal(app.core.resolve("Seconda").state.on, false);
    });

    it("stops and starts listening when a device is hidden and shown", async () => {
        const id = app.core.resolve("Seconda").record.id;
        const port = app.wemo!.portOf(id)!;
        app.core.setExposure(id, []);
        await new Promise(resolve => setTimeout(resolve, 100));
        await assert.rejects(fetch(`http://127.0.0.1:${port}/setup.xml`));
        assert.equal((await search("urn:Belkin:device:**")).length, 1);
        app.core.setExposure(id, ["wemo"]);
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal((await fetch(`http://127.0.0.1:${port}/setup.xml`)).status, 200);
    });

    it("drops oversized and malformed search datagrams without effort", async () => {
        const hostile = `M-SEARCH * HTTP/1.1\r\nST:x${" ".repeat(60000)}y`;
        const startedAt = Date.now();
        await new Promise<void>((resolve, reject) => {
            const socket = createSocket("udp4");
            socket.send(hostile, SSDP_PORT, "127.0.0.1", error => {
                socket.close();
                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            });
        });
        // The service must still answer a genuine search promptly afterwards.
        const replies = await search("urn:Belkin:device:**", 300);
        assert.ok(replies.length >= 1);
        assert.ok(Date.now() - startedAt < 1500, "the hostile datagram did not stall the service");
    });

    it("refuses requests that a browser could be tricked into sending", async () => {
        const port = app.wemo!.portOf(app.core.resolve("Presa <Test> & Co").record.id)!;
        const request = (headers: Record<string, string>) =>
            new Promise<number>((resolve, reject) => {
                const call = httpRequest({ host: "127.0.0.1", port, path: "/setup.xml", method: "GET", headers }, response => {
                    response.resume();
                    resolve(response.statusCode ?? 0);
                });
                call.on("error", reject);
                call.end();
            });
        assert.equal(await request({}), 200, "a request addressed by IP is served");
        assert.equal(await request({ Host: "evil.example.com" }), 403, "a rebound host name is refused");
        assert.equal(await request({ Origin: "http://evil.example.com" }), 403, "a browser origin is refused");
    });

    it("records which clients used it", () => {
        const status = app.wemo!.status() as { clients: Array<{ address: string }>; searchesAnswered: number };
        assert.ok(status.clients.some(client => client.address === "127.0.0.1"));
        assert.ok(status.searchesAnswered >= 3);
    });
});

describe("WeMo emulation access control", () => {
    it("refuses clients that are not on the allow list", async () => {
        const dataDir = await mkdtemp(join(tmpdir(), "meb-wemo-"));
        const app = await startApp(dataDir, ["192.168.1.50"]);
        try {
            const port = app.wemo!.portOf(app.core.resolve("Seconda").record.id)!;
            assert.equal((await fetch(`http://127.0.0.1:${port}/setup.xml`)).status, 403);
            assert.equal((await soap(port, "SetBinaryState", setBody(1))).status, 403);
            assert.equal(app.core.resolve("Seconda").state.on, false);
            assert.equal((await search("urn:Belkin:device:**", 250)).length, 0);
        } finally {
            await app.stop();
            await rm(dataDir, { recursive: true, force: true });
        }
    });

    it("only treats private addresses as local", () => {
        for (const address of ["10.0.0.5", "192.168.1.20", "172.16.0.1", "172.31.255.254", "169.254.3.4", "127.0.0.1"]) {
            assert.equal(isPrivateIpv4(address), true, address);
        }
        for (const address of ["8.8.8.8", "172.32.0.1", "192.169.1.1", "fe80::1", "not-an-ip", "300.1.1.1"]) {
            assert.equal(isPrivateIpv4(address), false, address);
        }
    });
});
