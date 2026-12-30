// The store of the threads that only read (`read-only-store.ts`): still there after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { ReadOnlyStore, serveReadOnlyStore } from "../read-only-store.ts";
import { storeHost } from "./store-host.ts";

const [one, two] = [ids.thing("c1", CoordinatorKind), ids.thing("c2", CoordinatorKind)];

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-read-only-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

it("keeps which threads only read", async () => {
	const [read, more, other] = ["s1", "s2", "s3"].map((id) => id as SessionId);
	const first = await storeHost(folder, serveReadOnlyStore);
	const before = await first.host.get(ReadOnlyStore, {}, context);
	for (const session of [read!, more!, read!]) await before.mark({ coordinator: one, session }, context);
	await before.mark({ coordinator: two, session: other! }, context);
	await first.close();
	const { host, close } = await storeHost(folder, serveReadOnlyStore);
	const store = await host.get(ReadOnlyStore, {}, context);
	const of = async (coordinator = one) =>
		(await store.marks.of.page({ coordinator }, 100, context)).items.map(({ session }) => session);
	assert.deepEqual(await of(), [read, more]);
	const among = { coordinator: one, sessions: [more!, other!, "gone"] };
	assert.deepEqual((await store.marks.ofSessions.page(among, 100, context)).items, [{ session: more }]);
	await store.forget({ session: read! }, context);
	assert.deepEqual([await of(), await of(two)], [[more], [other]]);
	await store.clear({ coordinator: two }, context);
	assert.deepEqual(await of(two), []);
	await close();
});
