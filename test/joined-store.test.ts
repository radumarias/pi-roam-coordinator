// The store of which Coordinators hear what sessions did before (`joined-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { JoinedStore, serveJoinedStore } from "../joined-store.ts";
import { storeHost } from "./store-host.ts";

const [tea, shop] = [ids.thing("c1", CoordinatorKind), ids.thing("c2", CoordinatorKind)];

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-joined-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function opened() {
	const { host, close } = await storeHost(folder, serveJoinedStore);
	return { store: await host.get(JoinedStore, {}, context), close };
}

it("knows each Coordinator that hears it, until that is deleted", async () => {
	const first = await opened();
	assert.equal(await first.store.hears({ coordinator: tea }, context), false);
	await first.store.begin({ coordinator: tea }, context);
	await first.store.begin({ coordinator: tea }, context);
	await first.close();
	const { store, close } = await opened();
	assert.equal(await store.hears({ coordinator: tea }, context), true);
	assert.equal(await store.hears({ coordinator: shop }, context), false);
	await store.begin({ coordinator: shop }, context);
	await store.clear({ coordinator: tea }, context);
	assert.equal(await store.hears({ coordinator: tea }, context), false);
	assert.equal(await store.hears({ coordinator: shop }, context), true);
	await close();
});
