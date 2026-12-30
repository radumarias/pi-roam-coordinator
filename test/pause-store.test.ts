// The store of which Coordinators are paused (`pause-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type EpochMs } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { PauseStore, servePauseStore } from "../pause-store.ts";
import { storeHost } from "./store-host.ts";

const coordinator = ids.thing("c1", CoordinatorKind);
const [one, two] = [ids.session("s1"), ids.session("s2")];
const AT = 1_000 as EpochMs;

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-pause-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function opened() {
	const { host, close } = await storeHost(folder, servePauseStore);
	return { store: await host.get(PauseStore, {}, context), close };
}

it("keeps since when work is paused and what that stopped, until it goes on", async () => {
	const first = await opened();
	assert.equal(await first.store.at({ coordinator }, context), null);
	await first.store.pause({ coordinator, at: AT }, context);
	await first.store.stopped({ coordinator, session: one }, context);
	await first.store.stopped({ coordinator, session: two }, context);
	await first.store.stopped({ coordinator, session: one }, context);
	// Paused again, it is since the first time.
	await first.store.pause({ coordinator, at: 2_000 as EpochMs }, context);
	await first.close();
	const { store, close } = await opened();
	assert.equal(await store.at({ coordinator }, context), AT);
	assert.equal(await store.at({ coordinator: ids.thing("c2", CoordinatorKind) }, context), null);
	assert.deepEqual(await store.sessions({ coordinator }, context), [one, two]);
	await store.resume({ coordinator }, context);
	assert.equal(await store.at({ coordinator }, context), null);
	assert.deepEqual(await store.sessions({ coordinator }, context), []);
	// Nothing is stopped by a pause that is over.
	await store.stopped({ coordinator, session: one }, context);
	assert.deepEqual(await store.sessions({ coordinator }, context), []);
	await close();
});

it("forgets a deleted session, and a Coordinator's with it", async () => {
	const { store, close } = await opened();
	await store.pause({ coordinator, at: AT }, context);
	await store.stopped({ coordinator, session: one }, context);
	await store.stopped({ coordinator, session: two }, context);
	await store.forget({ session: one }, context);
	assert.deepEqual(await store.sessions({ coordinator }, context), [two]);
	await store.clear({ coordinator }, context);
	assert.equal(await store.at({ coordinator }, context), null);
	await close();
});
