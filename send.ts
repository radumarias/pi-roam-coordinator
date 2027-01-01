// How an alert leaves the server (`send`): one request to an address people gave, of whose answer only the status is had.
// A name can lead anywhere, also to a computer in the server's own network, which who set it may not reach themselves. So
// where that isn't allowed, what the name stands for is looked at as it is connected to.

import { lookup } from "node:dns";
import { request as insecurely } from "node:http";
import { request as securely } from "node:https";
import { BlockList, isIP, isIPv6, type LookupFunction } from "node:net";
import type { Written } from "./alert-message.ts";

/** What isn't out on the internet: a computer itself, networks of one's own, and what stands for several or none. */
const INSIDE = new BlockList();
for (const [net, bits] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["224.0.0.0", 3],
] as const) {
	INSIDE.addSubnet(net, bits, "ipv4");
	// The same as IPv6 names it for a network that translates.
	INSIDE.addSubnet(`64:ff9b::${net}`, 96 + bits, "ipv6");
}
for (const [net, bits] of [
	["::", 96],
	["64:ff9b:1::", 48],
	// They stand for others, of any kind.
	["2001::", 32],
	["2002::", 16],
	["fc00::", 7],
	["fe80::", 10],
	["fec0::", 10],
	["ff00::", 8],
] as const)
	INSIDE.addSubnet(net, bits, "ipv6");

/** Whether `address`, a number, is one that only a network of one's own has. */
export const isInside = (address: string): boolean => INSIDE.check(address, isIPv6(address) ? "ipv6" : "ipv4");

/** Why a request went nowhere. */
class InsideError extends Error {}

/** Looks a name up as any request does, and fails where it leads inside. */
const lookupOutside: LookupFunction = (name, options, done) =>
	lookup(name, { ...options, all: true }, (error, found) => {
		const why = error ?? (found.some(({ address }) => isInside(address)) ? new InsideError(name) : null);
		if (why !== null) return done(why, []);
		if (options.all === true) return done(null, found);
		const { address, family } = found[0]!;
		done(null, address, family);
	});

/**
 * Posts `written` to `address`: the status it was answered with, or `inside` where it leads into the server's network and
 * may not (`isAnywhere`). Fails where nobody answers. An answer that leads elsewhere isn't followed.
 */
export async function send(
	address: string,
	{ headers, body }: Written,
	{ isAnywhere }: { readonly isAnywhere: boolean },
	signal: AbortSignal,
): Promise<number | "inside"> {
	const url = new URL(address);
	// No name to look up.
	const number = url.hostname.replace(/^\[|\]$/g, "");
	if (!isAnywhere && isIP(number) !== 0 && isInside(number)) return "inside";
	const request = url.protocol === "https:" ? securely : insecurely;
	const init = { method: "POST", headers: { ...headers, "Content-Length": Buffer.byteLength(body) }, signal };
	const { promise, resolve, reject } = Promise.withResolvers<number>();
	request(url, { ...init, ...(isAnywhere ? {} : { lookup: lookupOutside }) }, (answer) => {
		// Its words are nobody's to read.
		answer.destroy();
		resolve(answer.statusCode!);
	})
		.on("error", reject)
		.end(body);
	try {
		return await promise;
	} catch (error) {
		if (error instanceof InsideError) return "inside";
		throw error;
	}
}
