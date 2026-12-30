// The stores of what the coordinator suggests (`suggest-store.ts`) and of the threads that only read
// (`read-only-store.ts`): both still there after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, SUGGESTED_MAX } from "../contract.ts";
import { ReadOnlyStore, serveReadOnlyStore } from "../read-only-store.ts";
import { SuggestStore, serveSuggestStore } from "../suggest-store.ts";
import { storeHost } from "./store-host.ts";

const [one, two] = [ids.thing("c1", CoordinatorKind), ids.thing("c2", CoordinatorKind)];

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-suggest-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const task = (id: string) => {
	return { id, title: id, text: `Do ${id}`, line: `Line ${id}`, model: null, code: true, readOnly: id === "b" };
};

it("keeps what is suggested in its order until it is decided on", async () => {
	const first = await storeHost(folder, serveSuggestStore);
	const before = await first.host.get(SuggestStore, {}, context);
	assert.equal(await before.add({ coordinator: one, tasks: ["b", "a"].map(task) }, context), true);
	assert.equal(await before.add({ coordinator: one, tasks: [task("c")] }, context), true);
	assert.equal(await before.add({ coordinator: two, tasks: [task("x")] }, context), true);
	await first.close();
	const { host, close } = await storeHost(folder, serveSuggestStore);
	const store = await host.get(SuggestStore, {}, context);
	const items = async (coordinator = one) => (await store.items.of.page({ coordinator }, 100, context)).items;
	assert.deepEqual(
		(await items()).map(({ id, line, readOnly }) => [id, line, readOnly]),
		[
			["b", "Line b", true],
			["a", "Line a", false],
			["c", "Line c", false],
		],
	);
	// Another's, or one that is gone, is left out.
	assert.deepEqual(await store.tasks({ coordinator: one, ids: ["c", "x", "b", "gone"] }, context), [
		task("b"),
		task("c"),
	]);
	assert.equal(await store.remove({ coordinator: one, ids: ["b", "x"] }, context), true);
	assert.equal(await store.remove({ coordinator: one, ids: ["b", "x"] }, context), false);
	assert.deepEqual([(await items()).length, (await items(two)).length], [2, 1]);
	const many = Array.from({ length: SUGGESTED_MAX - 1 }, (_one, at) => task(`many ${at}`));
	assert.equal(await store.add({ coordinator: one, tasks: many }, context), false);
	assert.equal((await items()).length, 2);
	assert.equal(await store.add({ coordinator: one, tasks: many.slice(1) }, context), true);
	assert.equal((await items()).length, SUGGESTED_MAX);
	await store.clear({ coordinator: one }, context);
	assert.deepEqual([(await items()).length, (await items(two)).length], [0, 1]);
	await close();
});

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
