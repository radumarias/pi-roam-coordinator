// Schedules as they are kept (`schedule-store.ts`), beside the queue their runs go into: what is due, that a run is put
// there once, and all of it after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochOf, NO_TIME, type Reference } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, SCHEDULES_MAX, type When } from "../contract.ts";
import { QueueStore, runId, serveQueueStore } from "../queue-store.ts";
import { storeHost } from "./store-host.ts";

const COORDINATOR = ids.thing("c1", CoordinatorKind);
const OTHER = ids.thing("c2", CoordinatorKind);
const DAILY: When = { every: "week", on: [1, 2, 3, 4, 5, 6, 7], at: "09:00" };

let folder: string;
let store: Reference<typeof QueueStore>;
let close: () => Promise<void>;

async function open() {
	const opened = await storeHost(folder, serveQueueStore);
	store = await opened.host.get(QueueStore, {}, context);
	({ close } = opened);
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-schedule-"));
	await open();
});

afterEach(async () => {
	await close();
	await rm(folder, { recursive: true, force: true });
});

const add = (id: string, next: number, coordinator = COORDINATOR) =>
	store.addSchedule(
		{
			id,
			coordinator,
			title: id,
			brief: `Do ${id}`,
			model: null,
			code: true,
			readOnly: false,
			when: DAILY,
			zone: "UTC",
			next: epochOf(next),
		},
		context,
	);
const work = (id: string) => ({ id, title: "Tea", text: "Do it", line: "", model: null, code: true });
const listed = async (coordinator = COORDINATOR) =>
	(await store.schedules.of.page({ coordinator }, 100, context)).items;
const names = async (coordinator = COORDINATOR) => (await listed(coordinator)).map(({ id }) => id);
const queued = async () => (await store.items.of.page({ coordinator: COORDINATOR }, 100, context)).items;
const due = async (at: number) => {
	const found = await store.dueSchedules({ at: epochOf(at) }, context);
	return { due: found.due.map(({ id }) => id), next: found.next };
};

it("knows what is due and what comes next, also after a restart", async () => {
	assert.deepEqual(await due(100), { due: [], next: 0 });
	await add("late", 300);
	await add("soon", 100);
	await add("other", 50, OTHER);
	await add("off", 0);
	await close();
	await open();
	assert.deepEqual(await names(), ["late", "soon", "off"]);
	assert.deepEqual(await due(10), { due: [], next: 50 });
	assert.deepEqual(await due(100), { due: ["other", "soon"], next: 300 });
	assert.deepEqual(await due(300), { due: ["other", "soon", "late"], next: 0 });
	assert.equal((await store.schedule({ id: "soon", coordinator: COORDINATOR }, context))?.brief, "Do soon");
	assert.equal(await store.schedule({ id: "soon", coordinator: OTHER }, context), null);
});

it("puts a run in the queue once, and no other while that one waits", async () => {
	await add("tea", 100);
	const run = (was: number, next: number, id: string) =>
		store.runSchedule({ id: "tea", was: epochOf(was), next: epochOf(next), work: work(id) }, context);
	assert.equal(await run(100, 200, "run-one"), true);
	// Known as it was before.
	assert.equal(await run(100, 200, "run-again"), false);
	assert.equal(await run(200, 300, "run-two"), false);
	assert.deepEqual(
		(await queued()).map(({ id, title, thread }) => [id, title, thread]),
		[["run-one", "Tea", ""]],
	);
	assert.deepEqual(await due(299), { due: [], next: 300 });
	await store.made({ id: "run-one", thread: "t1", folder: "" }, context);
	await store.remove({ id: "run-one", coordinator: COORDINATOR }, context);
	assert.equal((await store.schedule({ id: "tea", coordinator: COORDINATOR }, context))?.thread, "t1");
	assert.equal(
		await store.runSchedule({ id: "tea", was: epochOf(300), next: epochOf(400), work: null }, context),
		false,
	);
	assert.equal(await run(400, 500, "run-three"), true);
	assert.deepEqual(
		(await queued()).map(({ id }) => id),
		["run-three"],
	);
});

it("forgets one that has no run left, once that waits in the queue", async () => {
	await add("once", 100);
	assert.equal(
		await store.runSchedule({ id: "once", was: epochOf(100), next: NO_TIME, work: work("one") }, context),
		true,
	);
	assert.deepEqual(await names(), []);
	assert.equal((await queued()).length, 1);
});

it("changes and drops only a Coordinator's own, and holds only so many", async () => {
	await add("tea", 100);
	const change = (coordinator: typeof COORDINATOR) =>
		store.changeSchedule({ id: "tea", coordinator, changes: { title: "Cups", next: NO_TIME } }, context);
	assert.equal(await change(OTHER), false);
	assert.equal(await change(COORDINATOR), true);
	assert.deepEqual(
		(await listed()).map(({ title, next }) => [title, next]),
		[["Cups", 0]],
	);
	assert.equal((await store.schedule({ id: "tea", coordinator: COORDINATOR }, context))?.brief, "Do tea");
	assert.equal(await store.dropSchedule({ id: "tea", coordinator: OTHER }, context), false);
	assert.equal(await store.dropSchedule({ id: "tea", coordinator: COORDINATOR }, context), true);
	assert.equal(await store.dropSchedule({ id: "tea", coordinator: COORDINATOR }, context), false);
	for (let at = 0; at < SCHEDULES_MAX; at++) assert.equal(await add(`s${at}`, 100 + at), true);
	assert.equal(await add("more", 1), false);
	assert.equal(await add("other", 1, OTHER), true);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.deepEqual([await names(), await names(OTHER)], [[], ["other"]]);
});

it("knows the threads that schedules began, also of one that ran once, until they are deleted", async () => {
	await add("once", 100);
	const id = runId(true);
	await store.runSchedule({ id: "once", was: epochOf(100), next: NO_TIME, work: work(id) }, context);
	await store.add({ ...work("other"), coordinator: COORDINATOR, thread: "" }, context);
	await store.made({ id, thread: "t1", folder: "" }, context);
	await store.made({ id: "other", thread: "t2", folder: "" }, context);
	const isRun = (thread: string, coordinator = COORDINATOR) => store.isRun({ thread, coordinator }, context);
	assert.deepEqual([await isRun("t1"), await isRun("t1", OTHER), await isRun("t2")], [true, false, false]);
	await store.forget({ thread: "t1", coordinator: COORDINATOR }, context);
	assert.equal(await isRun("t1"), true);
	await store.forget({ thread: "t1" }, context);
	assert.equal(await isRun("t1"), false);
});
