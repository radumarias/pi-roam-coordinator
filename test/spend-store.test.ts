// The store of what a project's sessions spent (`spend-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { SpendStore, serveSpendStore } from "../spend-store.ts";
import { NOTHING_SPENT } from "../spent.ts";
import { storeHost } from "./store-host.ts";

const tea = ids.thing("c1", CoordinatorKind);
const shop = ids.thing("c2", CoordinatorKind);
const [green, black] = [ids.session("s1"), ids.session("s2")];
const spent = (cost: number) => ({ cost, input: cost * 2, output: 1 });

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-spend-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The store in `folder`; `of` what it has of a Coordinator, by session. */
async function opened() {
	const { host, close } = await storeHost(folder, serveSpendStore);
	const store = await host.get(SpendStore, {}, context);
	const of = async (coordinator = tea) => {
		const { items } = await store.spend.of.page({ coordinator }, 100, context);
		return Object.fromEntries(items.map(({ session, cost }) => [session, cost]));
	};
	const total = async (coordinator = tea) =>
		(await store.totals.of.page({ coordinator }, 1, context)).items[0] ?? NOTHING_SPENT;
	return { store, close, of, total };
}

it("keeps what each session spent last, also after a restart", async () => {
	const first = await opened();
	await first.store.set({ coordinator: tea, session: green, ...spent(1) }, context);
	await first.store.set({ coordinator: tea, session: green, ...spent(5) }, context);
	await first.store.set({ coordinator: tea, session: black, ...spent(2) }, context);
	await first.store.set({ coordinator: shop, session: ids.session("s3"), ...spent(9) }, context);
	await first.close();
	const { store, close, of, total } = await opened();
	assert.deepEqual(await of(), { [green]: 5, [black]: 2 });
	assert.deepEqual(await total(), { cost: 7, input: 14, output: 2 });
	const some = await store.spend.ofSessions.page({ coordinator: tea, sessions: [black, "s3"] }, 10, context);
	assert.deepEqual(some.items, [{ session: black, ...spent(2) }]);
	await close();
});

it("has a session that moved count where it is now, once", async () => {
	const { store, close, of, total } = await opened();
	await store.set({ coordinator: tea, session: green, ...spent(5) }, context);
	await store.set({ coordinator: shop, session: green, ...spent(6) }, context);
	assert.deepEqual([await of(), await of(shop)], [{}, { [green]: 6 }]);
	assert.deepEqual([await total(), await total(shop)], [NOTHING_SPENT, spent(6)]);
	await close();
});

it("still counts what deleted sessions spent, and forgets all of a project that is deleted", async () => {
	const { store, close, of, total } = await opened();
	await store.set({ coordinator: tea, session: green, ...spent(5) }, context);
	await store.set({ coordinator: tea, session: black, ...spent(2) }, context);
	await store.set({ coordinator: shop, session: ids.session("s3"), ...spent(9) }, context);
	await store.forget({ session: green }, context);
	assert.deepEqual([await of(), (await total()).cost], [{ [black]: 2 }, 7]);
	await store.clear({ coordinator: tea }, context);
	assert.deepEqual([await of(), await total(), await total(shop)], [{}, NOTHING_SPENT, spent(9)]);
	await close();
});
