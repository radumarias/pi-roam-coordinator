// The store of runs that wait for a usage limit (`limit-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { LimitStore, serveLimitStore } from "../limit-store.ts";
import { storeHost } from "./store-host.ts";

const tea = ids.thing("c1", CoordinatorKind);
const shop = ids.thing("c2", CoordinatorKind);
const [green, black, oolong] = [ids.session("s1"), ids.session("s2"), ids.session("s3")];

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-limit-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function opened() {
	const { host, close } = await storeHost(folder, serveLimitStore);
	const store = await host.get(LimitStore, {}, context);
	const waiting = async (coordinator = tea) =>
		(await store.limits.of.page({ coordinator }, 100, context)).items.map(({ session, at }) => [session, at]);
	return { store, close, waiting };
}

it("knows which are due and when the next is, also after a restart", async () => {
	const first = await opened();
	await first.store.put({ coordinator: tea, session: green, tries: 1, at: epochOf(50) }, context);
	await first.store.put({ coordinator: tea, session: black, tries: 2, at: epochOf(90) }, context);
	await first.store.put({ coordinator: shop, session: oolong, tries: 1, at: epochOf(20) }, context);
	await first.close();
	const { store, close, waiting } = await opened();
	const { due, next } = await store.due({ at: epochOf(50) }, context);
	assert.deepEqual(due, [
		{ coordinator: shop, session: oolong },
		{ coordinator: tea, session: green },
	]);
	assert.equal(next, 90);
	assert.deepEqual(await waiting(), [
		[green, 50],
		[black, 90],
	]);
	await close();
});

it("remembers how often one was tried until its run comes to something", async () => {
	const { store, close, waiting } = await opened();
	await store.put({ coordinator: tea, session: green, tries: 2, at: epochOf(50) }, context);
	const { items } = await store.rows.ofSessions.page({ sessions: [green, black] }, 9, context);
	assert.deepEqual(items, [{ coordinator: tea, session: green, tries: 2, at: 50 }]);
	await store.move({ session: green, from: epochOf(40), to: epochOf(70) }, context);
	assert.deepEqual(await waiting(), [[green, 50]]);
	await store.move({ session: green, from: epochOf(50), to: NO_TIME }, context);
	await store.move({ session: black, from: NO_TIME, to: epochOf(70) }, context);
	assert.deepEqual([await waiting(), (await store.due({ at: epochOf(99) }, context)).due], [[[green, NO_TIME]], []]);
	assert.deepEqual(await store.of({ session: green }, context), { coordinator: tea, tries: 2, at: NO_TIME });
	assert.equal(await store.forget({ session: green }, context), false);
	assert.equal(await store.of({ session: green }, context), null);
	await close();
});

it("says whether what is called off still waited, and forgets a deleted project's", async () => {
	const { store, close, waiting } = await opened();
	await store.put({ coordinator: tea, session: green, tries: 1, at: epochOf(50) }, context);
	await store.put({ coordinator: tea, session: black, tries: 1, at: epochOf(60) }, context);
	await store.put({ coordinator: shop, session: oolong, tries: 1, at: epochOf(70) }, context);
	assert.equal(await store.forget({ session: green }, context), true);
	await store.move({ session: black, coordinator: shop, from: epochOf(60), to: epochOf(60) }, context);
	await store.clear({ coordinator: tea }, context);
	assert.deepEqual(
		[await waiting(), await waiting(shop)],
		[
			[],
			[
				[black, 60],
				[oolong, 70],
			],
		],
	);
	await close();
});
