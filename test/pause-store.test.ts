// The store of which Coordinators are paused (`pause-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type CoordinatorId, CoordinatorKind } from "../contract.ts";
import { PauseStore, servePauseStore } from "../pause-store.ts";
import { storeHost } from "./store-host.ts";

const [one, two] = [ids.thing("c1", CoordinatorKind), ids.thing("c2", CoordinatorKind)];

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-pause-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function opened() {
	const { host, close } = await storeHost(folder, servePauseStore);
	const store = await host.get(PauseStore, {}, context);
	const isPaused = async (coordinator: CoordinatorId) =>
		(await store.pauses.of.page({ coordinator }, 1, context)).items.length > 0;
	return { store, isPaused, close };
}

it("keeps each Coordinator paused until its work goes on", async () => {
	const first = await opened();
	assert.equal(await first.isPaused(one), false);
	await first.store.pause({ coordinator: one }, context);
	await first.store.pause({ coordinator: one }, context);
	await first.close();
	const { store, isPaused, close } = await opened();
	assert.deepEqual([await isPaused(one), await isPaused(two)], [true, false]);
	// Until all is stopped, as after a restart between.
	assert.deepEqual(await store.stopping({}, context), [one]);
	await store.stopped({ coordinator: one }, context);
	await store.stopped({ coordinator: two }, context);
	assert.deepEqual(await store.stopping({}, context), []);
	assert.deepEqual([await isPaused(one), await isPaused(two)], [true, false]);
	await store.pause({ coordinator: two }, context);
	await store.clear({ coordinator: one }, context);
	await store.clear({ coordinator: one }, context);
	assert.deepEqual([await isPaused(one), await isPaused(two)], [false, true]);
	await close();
});
