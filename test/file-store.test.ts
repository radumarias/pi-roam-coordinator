// The store of the files and folders people added to a workspace (`file-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, FILES_MAX } from "../contract.ts";
import { FileStore, serveFileStore } from "../file-store.ts";
import { storeHost } from "./store-host.ts";

const coordinator = ids.thing("c1", CoordinatorKind);
// Cast: any id does for a store.
const machine = "m1" as MachineId;
const SPEC = { coordinator, machine, path: "/home/ann/spec.md", kind: "file", name: "spec.md" } as const;

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-files-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The store in `folder`, with what `coordinator` has there. */
async function opened() {
	const { host, close } = await storeHost(folder, serveFileStore);
	const store = await host.get(FileStore, {}, context);
	const all = async (of = coordinator) => (await store.files.of.page({ coordinator: of }, 100, context)).items;
	return { store, close, all };
}

it("keeps files in the order they were added, each once, also after a restart", async () => {
	const first = await opened();
	assert.equal(await first.store.add(SPEC, context), "kept");
	assert.equal(
		await first.store.add({ ...SPEC, path: "/home/ann/api", kind: "folder", name: "api" }, context),
		"kept",
	);
	assert.equal(await first.store.add({ ...SPEC, name: "Again" }, context), "there");
	// The same path on another machine is another file.
	assert.equal(await first.store.add({ ...SPEC, machine: "m2" as MachineId }, context), "kept");
	await first.close();
	const { store, close, all } = await opened();
	assert.deepEqual(
		(await all()).map(({ machine, path, kind, name, about }) => [machine, path, kind, name, about]),
		[
			["m1", "/home/ann/spec.md", "file", "spec.md", ""],
			["m1", "/home/ann/api", "folder", "api", ""],
			["m2", "/home/ann/spec.md", "file", "spec.md", ""],
		],
	);
	assert.deepEqual(await all(ids.thing("c2", CoordinatorKind)), []);
	await store.clear({ coordinator }, context);
	assert.deepEqual(await all(), []);
	await close();
});

it("says what one is for in a line, and drops it", async () => {
	const { store, close, all } = await opened();
	await store.add(SPEC, context);
	const { id } = (await all())[0]!;
	assert.equal(await store.describe({ coordinator, id, was: "", about: "  What to\n build " }, context), "kept");
	assert.equal((await all())[0]?.about, "What to build");
	// Over what someone else said meanwhile only by who read it.
	assert.equal(await store.describe({ coordinator, id, was: "", about: "Mine" }, context), "changed");
	assert.equal(await store.describe({ coordinator, id, was: "", about: "What to build" }, context), "kept");
	assert.equal((await all())[0]?.about, "What to build");
	const other = ids.thing("c2", CoordinatorKind);
	assert.equal(await store.describe({ coordinator: other, id, was: "", about: "Mine" }, context), "gone");
	assert.equal(await store.drop({ coordinator: other, id }, context), false);
	assert.equal(await store.drop({ coordinator, id }, context), true);
	assert.equal(await store.drop({ coordinator, id }, context), false);
	assert.equal(await store.describe({ coordinator, id, was: "", about: "Gone" }, context), "gone");
	assert.deepEqual(await all(), []);
	await close();
});

it("takes no more than there may be, but says so of one that is there", async () => {
	const { store, close } = await opened();
	for (let at = 0; at < FILES_MAX; at++)
		assert.equal(await store.add({ ...SPEC, path: `/home/ann/${at}` }, context), "kept");
	assert.equal(await store.add(SPEC, context), "full");
	assert.equal(await store.add({ ...SPEC, path: "/home/ann/0" }, context), "there");
	await close();
});
