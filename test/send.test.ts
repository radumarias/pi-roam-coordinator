// How an alert leaves the server (`send.ts`): what it is answered, and that a name leads nowhere inside its network unless
// that is allowed.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isInside, send } from "../send.ts";

let service: Server;
let port: number;
const got: string[] = [];

beforeEach(async () => {
	got.length = 0;
	service = createServer((request, response) => {
		const parts: Buffer[] = [];
		request.on("data", (part: Buffer) => parts.push(part));
		request.on("end", () => {
			got.push(`${request.method} ${request.url} ${request.headers.title} ${Buffer.concat(parts)}`);
			response.writeHead(request.url === "/moved" ? 302 : 200, { Location: "/elsewhere" }).end("words");
		});
	});
	service.listen(0, "127.0.0.1");
	await once(service, "listening");
	port = (service.address() as AddressInfo).port;
});

afterEach(() => {
	service.closeAllConnections();
	service.close();
});

const written = { headers: { Title: "Tea" }, body: "Grün?" };
const soon = () => AbortSignal.timeout(5_000);

describe("an alert", () => {
	it("is posted, and only the answer's status is had", async () => {
		assert.equal(await send(`http://127.0.0.1:${port}/tea?up=1`, written, { isAnywhere: true }, soon()), 200);
		assert.deepEqual(got, ["POST /tea?up=1 Tea Grün?"]);
	});

	it("isn't sent on to where the answer leads", async () => {
		assert.equal(await send(`http://127.0.0.1:${port}/moved`, written, { isAnywhere: true }, soon()), 302);
		assert.equal(got.length, 1);
	});

	it("goes to a name inside the server's network only where that is allowed", async () => {
		const address = `http://localhost:${port}/tea`;
		assert.equal(await send(address, written, { isAnywhere: false }, soon()), "inside");
		assert.deepEqual(got, []);
		assert.equal(await send(address, written, { isAnywhere: true }, soon()), 200);
		const numbered = `http://127.0.0.1:${port}/tea`;
		assert.equal(await send(numbered, written, { isAnywhere: false }, soon()), "inside");
		assert.equal(got.length, 1);
	});

	it("fails where nobody answers, or not in time", async () => {
		service.closeAllConnections();
		service.close();
		await assert.rejects(send(`http://127.0.0.1:${port}/tea`, written, { isAnywhere: true }, soon()));
		const silent = createServer(() => {}).listen(0, "127.0.0.1");
		await once(silent, "listening");
		const at = `http://127.0.0.1:${(silent.address() as AddressInfo).port}/`;
		await assert.rejects(send(at, written, { isAnywhere: true }, AbortSignal.timeout(50)));
		silent.closeAllConnections();
		silent.close();
	});
});

it("knows the addresses only a network of one's own has", () => {
	for (const inside of [
		"127.0.0.1",
		"10.0.0.5",
		"172.16.3.4",
		"192.168.1.1",
		"169.254.169.254",
		"100.64.0.1",
		"0.0.0.0",
		"::1",
		"::",
		"fe80::1",
		"fd00::1",
		"::ffff:10.0.0.5",
		"64:ff9b::a00:5",
		"64:ff9b:1::1",
		"::7f00:1",
		"2002:7f00:1::",
		"fec0::1",
	])
		assert.equal(isInside(inside), true, inside);
	for (const outside of ["1.1.1.1", "172.32.0.1", "2606:4700::1111", "::ffff:1.1.1.1", "64:ff9b::101:101"])
		assert.equal(isInside(outside), false, outside);
});
