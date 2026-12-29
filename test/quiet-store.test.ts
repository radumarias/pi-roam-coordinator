// The store of which reports need nothing of the coordinator (`quiet-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { QuietStore, serveQuietStore } from "../quiet-store.ts";
import { storeHost } from "./store-host.ts";

it("keeps which reports need nothing until they are delivered or their Coordinator is gone", async () => {
	const folder = await mkdtemp(join(tmpdir(), "coordinator-quiet-"));
	try {
		const one = { coordinator: ids.thing("c1", CoordinatorKind), session: ids.session("t1"), run: 7 };
		const others = [
			{ ...one, run: 9 },
			{ ...one, coordinator: ids.thing("c2", CoordinatorKind) },
		];
		const first = await storeHost(folder, serveQuietStore);
		const before = await first.host.get(QuietStore, {}, context);
		for (const each of [one, one, ...others]) await before.mark(each, context);
		await first.close();
		const { host, close } = await storeHost(folder, serveQuietStore);
		const store = await host.get(QuietStore, {}, context);
		const are = () => Promise.all([one, ...others].map((each) => store.is(each, context)));
		assert.deepEqual(await are(), [true, true, true]);
		assert.equal(await store.is({ ...one, session: ids.session("t2") }, context), false);
		await store.drop(one, context);
		assert.deepEqual(await are(), [false, true, true]);
		await store.forget({ session: one.session }, context);
		assert.deepEqual(await are(), [false, false, false]);
		for (const each of others) await store.mark(each, context);
		await store.clear({ coordinator: one.coordinator }, context);
		assert.deepEqual(await are(), [false, false, true]);
		await close();
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});
