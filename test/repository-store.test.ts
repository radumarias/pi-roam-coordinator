// The store of the repositories a workspace's threads may work in (`repository-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, REPOSITORIES_MAX } from "../contract.ts";
import { RepositoryStore, serveRepositoryStore } from "../repository-store.ts";
import { storeHost } from "./store-host.ts";

const coordinator = ids.thing("c1", CoordinatorKind);
const other = ids.thing("c2", CoordinatorKind);
// Cast: any id does for a store.
const machine = "m1" as MachineId;
const SHOP = { coordinator, machine, folder: "/home/ann/shop", name: "shop" };

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-repositories-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The store in `folder`, with what `coordinator` has there. */
async function opened() {
	const { host, close } = await storeHost(folder, serveRepositoryStore);
	const store = await host.get(RepositoryStore, {}, context);
	const all = async (of = coordinator) => (await store.repositories.of.page({ coordinator: of }, 100, context)).items;
	return { store, close, all };
}

it("keeps repositories in the order they were added, each once and by a name of its own, also after a restart", async () => {
	const first = await opened();
	assert.equal(await first.store.add(SHOP, context), "kept");
	assert.equal(await first.store.add({ ...SHOP, name: "Again" }, context), "there");
	// Named alike they couldn't be told apart, and `own` is the workspace's own.
	assert.equal(await first.store.add({ ...SHOP, folder: "/home/ann/old/shop" }, context), "kept");
	assert.equal(await first.store.add({ ...SHOP, folder: "/home/ann/older/SHOP", name: "SHOP" }, context), "kept");
	assert.equal(await first.store.add({ ...SHOP, folder: "/home/ann/own", name: "own" }, context), "kept");
	assert.equal(await first.store.add({ ...SHOP, folder: "/home/ann/a", name: "two\n lines " }, context), "kept");
	assert.equal(await first.store.add({ ...SHOP, coordinator: other }, context), "kept");
	await first.close();
	const { close, all } = await opened();
	assert.deepEqual(
		(await all()).map(({ name, folder, base, setup }) => [name, folder, base, setup]),
		[
			["shop", "/home/ann/shop", "", ""],
			["shop-2", "/home/ann/old/shop", "", ""],
			["SHOP-3", "/home/ann/older/SHOP", "", ""],
			["own-2", "/home/ann/own", "", ""],
			["two lines", "/home/ann/a", "", ""],
		],
	);
	assert.equal((await all(other)).length, 1);
	await close();
});

it("keeps how threads work in each, and is changed by its own Coordinator alone", async () => {
	const { store, close, all } = await opened();
	await store.add(SHOP, context);
	const { id } = (await all())[0]!;
	assert.equal(await store.change({ coordinator, id, base: "develop" }, context), true);
	assert.equal(await store.change({ coordinator, id, setup: "npm ci" }, context), true);
	assert.deepEqual(await store.one({ id }, context), {
		id,
		machine,
		folder: SHOP.folder,
		name: "shop",
		base: "develop",
		setup: "npm ci",
	});
	assert.equal(await store.change({ coordinator: other, id, base: "" }, context), false);
	assert.equal(await store.drop({ coordinator: other, id }, context), false);
	assert.equal(await store.drop({ coordinator, id }, context), true);
	assert.equal(await store.drop({ coordinator, id }, context), false);
	assert.equal(await store.change({ coordinator, id, base: "" }, context), false);
	assert.deepEqual(await all(), []);
	// Threads begun in it go on as they were.
	assert.equal((await store.one({ id }, context))?.setup, "npm ci");
	await store.add(SHOP, context);
	assert.deepEqual(
		(await all()).map(({ name, setup }) => [name, setup]),
		[["shop", ""]],
	);
	// Added anew, what is set there now is for them, too: else nobody could set theirs right.
	assert.equal((await store.one({ id }, context))?.setup, "");
	// Its name is no other's: work that waits or comes back by it isn't to begin in that.
	await store.drop({ coordinator, id }, context);
	await store.add({ ...SHOP, folder: "/home/ann/new/shop" }, context);
	assert.deepEqual(
		(await all()).map(({ name }) => name),
		["shop-2"],
	);
	await store.add(SHOP, context);
	assert.deepEqual(new Set((await all()).map(({ name }) => name)), new Set(["shop", "shop-2"]));
	await store.clear({ coordinator }, context);
	assert.deepEqual([await all(), await store.one({ id }, context)], [[], null]);
	await close();
});

it("takes no more than there may be, but says so of one that is there", async () => {
	const { store, close } = await opened();
	for (let at = 0; at < REPOSITORIES_MAX; at++)
		assert.equal(await store.add({ ...SHOP, folder: `/home/ann/${at}` }, context), "kept");
	assert.equal(await store.add(SHOP, context), "full");
	assert.equal(await store.add({ ...SHOP, folder: "/home/ann/0" }, context), "there");
	await close();
});
