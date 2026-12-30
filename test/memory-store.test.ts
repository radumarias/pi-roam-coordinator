// The store of what a workspace remembers (`memory-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, MEMORY_MAX } from "../contract.ts";
import { MemoryStore, serveMemoryStore } from "../memory-store.ts";
import { storeHost } from "./store-host.ts";

const coordinator = ids.thing("c1", CoordinatorKind);
const NOTE = {
	coordinator,
	name: "Leaves",
	summary: "Where they come from",
	text: "From Assam.",
	by: "thread",
} as const;

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-memory-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The store in `folder`, with what `coordinator` keeps by name. */
async function opened() {
	const { host, close } = await storeHost(folder, serveMemoryStore);
	const store = await host.get(MemoryStore, {}, context);
	const names = async (of = coordinator) =>
		(await store.heads.of.page({ coordinator: of }, 100, context)).items.map(({ name }) => name);
	const one = async (name: string) => (await store.notes.one.page({ coordinator, name }, 1, context)).items[0];
	return { store, close, names, one };
}

it("keeps notes by name, however that is written, also after a restart", async () => {
	const first = await opened();
	assert.equal(await first.store.keep(NOTE, context), "kept");
	assert.equal(await first.store.keep({ ...NOTE, name: "Cups" }, context), "kept");
	await first.close();
	const { store, close, names, one } = await opened();
	assert.deepEqual(await names(), ["Cups", "Leaves"]);
	assert.equal((await one("  leaves "))?.text, "From Assam.");
	assert.equal(await one("Pots"), undefined);
	assert.deepEqual(await names(ids.thing("c2", CoordinatorKind)), []);
	const { version } = (await one("Leaves"))!;
	assert.equal(await store.drop({ coordinator, name: "LEAVES", version: "other" }, context), "changed");
	assert.equal(await store.drop({ coordinator, name: "LEAVES", version }, context), "dropped");
	assert.equal(await store.drop({ coordinator, name: "LEAVES", version }, context), "gone");
	assert.deepEqual(await names(), ["Cups"]);
	await store.clear({ coordinator }, context);
	assert.deepEqual(await names(), []);
	await close();
});

it("takes no note that says nothing, and keeps the name of one that is corrected", async () => {
	const { store, close, names, one } = await opened();
	for (const blank of [{ name: "  " }, { summary: " " }, { text: "\n" }])
		assert.equal(await store.keep({ ...NOTE, ...blank }, context), "blank");
	await store.keep(NOTE, context);
	const { version } = (await one("Leaves"))!;
	assert.equal(await store.keep({ ...NOTE, name: "LEAVES", version }, context), "kept");
	assert.deepEqual(await names(), ["Leaves"]);
	// Written with marks of their own, but the same; and where marks tell words apart, others.
	assert.equal(await store.keep({ ...NOTE, name: "Caf\u00e9" }, context), "kept");
	assert.equal(await store.keep({ ...NOTE, name: "Cafe\u0301" }, context), "there");
	assert.equal(await store.keep({ ...NOTE, name: "किताब" }, context), "kept");
	assert.equal(await store.keep({ ...NOTE, name: "कुतुब" }, context), "kept");
	await close();
});

it("replaces a note only for who knows it as it is now", async () => {
	const { store, close, one } = await opened();
	await store.keep(NOTE, context);
	const { version } = (await one("Leaves"))!;
	assert.equal(await store.keep({ ...NOTE, text: "Mine." }, context), "there");
	assert.equal((await one("Leaves"))?.text, "From Assam.");
	const corrected = { ...NOTE, text: "From Darjeeling.", version: version, by: "person" } as const;
	assert.equal(await store.keep(corrected, context), "kept");
	assert.equal(await store.keep({ ...corrected, text: "Late." }, context), "changed");
	const now = (await one("Leaves"))!;
	assert.deepEqual([now.text, now.by], ["From Darjeeling.", "person"]);
	// One forgotten and noted again is another note.
	await store.drop({ coordinator, name: "Leaves", version: now.version }, context);
	assert.equal(await store.keep({ ...corrected, version: now.version }, context), "gone");
	await store.keep(NOTE, context);
	assert.equal(await store.keep({ ...corrected, version: version }, context), "changed");
	await close();
});

it("holds only so many, but still takes corrections", async () => {
	const { store, close, one } = await opened();
	for (let at = 0; at < MEMORY_MAX; at++)
		assert.equal(await store.keep({ ...NOTE, name: `Note ${at}` }, context), "kept");
	assert.equal(await store.keep(NOTE, context), "full");
	assert.equal(await store.keep({ ...NOTE, coordinator: ids.thing("c2", CoordinatorKind) }, context), "kept");
	const { version } = (await one("Note 3"))!;
	assert.equal(await store.keep({ ...NOTE, name: "Note 3", version: version }, context), "kept");
	await close();
});
