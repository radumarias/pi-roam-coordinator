// The store of what threads were told of their pull requests (`follow-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochOf, NO_TIME, type Reference } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { FollowStore, type StoredFollow, serveFollowStore, standsAt } from "../follow-store.ts";
import { storeHost } from "./store-host.ts";

const COORDINATOR = ids.thing("c1", CoordinatorKind);
const OTHER = ids.thing("c2", CoordinatorKind);
const T1 = ids.session("t1");
const T2 = ids.session("t2");
const T3 = ids.session("t3");

let folder: string;
let store: Reference<typeof FollowStore>;
let close: () => Promise<void>;

async function open() {
	const opened = await storeHost(folder, serveFollowStore);
	store = await opened.host.get(FollowStore, {}, context);
	({ close } = opened);
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-follow-"));
	await open();
});

afterEach(async () => {
	await close();
	await rm(folder, { recursive: true, force: true });
});

const TOLD = {
	commit: "c1",
	failed: ["build"],
	conflict: false,
	broken: ["build"],
	tries: 2,
	heard: ["C1"],
	aside: [],
};
const row = (id: string, coordinator: typeof COORDINATOR, session: typeof T1): StoredFollow => ({
	id: `f${id}`,
	coordinator,
	session,
	url: `https://github.com/ann/tea/pull/${id}`,
	told: TOLD,
	waits: null,
	looked: "k1",
	isStuck: true,
	others: 3,
	givenAt: NO_TIME,
	doneAt: NO_TIME,
});
const all = async (coordinator = COORDINATOR) => (await store.follows.of.page({ coordinator }, 9, context)).items;

it("keeps what each thread was told, also after a restart, until its thread or Coordinator is gone", async () => {
	const [one, two, three] = [row("1", COORDINATOR, T1), row("2", COORDINATOR, T2), row("3", OTHER, T3)];
	for (const each of [one, two, three]) await store.keep(each, context);
	await store.keep({ ...one, others: 4 }, context);
	await close();
	await open();
	assert.deepEqual(await store.of({ id: "f1", session: T1 }, context), { ...one, others: 4 });
	assert.equal(await store.of({ id: "f9", session: T3 }, context), null);
	assert.deepEqual(new Set((await all()).map(({ session }) => session)), new Set([T1, T2]));
	for (const session of [T2, T3]) await store.forget({ session }, context);
	assert.deepEqual([(await all()).length, (await all(OTHER)).length], [1, 0]);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.deepEqual(await all(), []);
});

it("has a thread stand for as long as the same pull request is open", () => {
	const [told, other] = [row("1", COORDINATOR, T1), { ...row("3", COORDINATOR, T1), isStuck: false }];
	const pull = { url: told.url, state: "failed" } as const;
	assert.deepEqual(standsAt(pull, [other, told]), { stuck: true, others: 3 });
	assert.deepEqual(standsAt({ ...pull, state: "closed" }, [told]), { stuck: false, others: 3 });
	assert.deepEqual(standsAt({ ...pull, url: "https://github.com/ann/tea/pull/2" }, [told]), {
		stuck: false,
		others: 0,
	});
	assert.deepEqual(standsAt(pull), { stuck: false, others: 0 });
});

it("counts as told what waited for a thread only once that heard it", async () => {
	const after = { ...TOLD, commit: "c2", tries: 3 };
	await store.keep(
		{ ...row("1", COORDINATOR, T1), waits: { id: "w1", told: after, words: "", at: epochOf(1) } },
		context,
	);
	await store.given({ session: T1, id: "w0", at: epochOf(5) }, context);
	assert.deepEqual((await store.of({ id: "f1", session: T1 }, context))?.told, TOLD);
	await store.given({ session: T1, id: "w1", at: epochOf(5) }, context);
	const { told, waits, givenAt } = (await store.of({ id: "f1", session: T1 }, context))!;
	assert.deepEqual([told, waits, givenAt], [after, null, 5]);
	await store.given({ session: T2, id: "w1", at: epochOf(5) }, context);
	assert.equal(await store.of({ id: "f2", session: T2 }, context), null);
});

it("has a thread hear later what people wrote, when what waited for it was called off", async () => {
	const after = { ...TOLD, commit: "c2", tries: 3, heard: ["C1", "C2"] };
	const waits = { id: "w1", told: after, words: "", at: epochOf(1) };
	await store.keep({ ...row("1", COORDINATOR, T1), waits }, context);
	await store.left({ session: T1, id: "w0" }, context);
	assert.deepEqual((await store.of({ id: "f1", session: T1 }, context))?.waits, waits);
	await store.left({ session: T1, id: "w1" }, context);
	const kept = (await store.of({ id: "f1", session: T1 }, context))!;
	assert.deepEqual([kept.told, kept.waits, kept.looked], [{ ...after, heard: ["C1"] }, null, ""]);
	assert.equal(kept.givenAt, NO_TIME);
});

it("keeps whether threads see to their pull requests, which they do where nothing is set, and since when", async () => {
	const set = async () => (await store.settings.one.page({ coordinator: COORDINATOR }, 1, context)).items[0];
	const switched = (follows: boolean, at: number) =>
		store.set({ coordinator: COORDINATOR, follows, at: epochOf(at) }, context);
	assert.equal(await set(), undefined);
	// Comments from before the first look are none of theirs.
	assert.deepEqual(await store.begin({ coordinator: COORDINATOR, at: epochOf(3) }, context), {
		coordinator: COORDINATOR,
		follows: true,
		since: 3,
	});
	assert.equal((await store.begin({ coordinator: COORDINATOR, at: epochOf(4) }, context)).since, 3);
	await switched(true, 5);
	assert.deepEqual([(await set())?.follows, (await set())?.since], [true, 3]);
	// Whoever switches it off sees to it: nothing waits for them, and later it starts anew.
	const waits = { id: "w1", told: TOLD, words: "", at: epochOf(1) };
	await store.keep({ ...row("1", COORDINATOR, T1), waits }, context);
	await store.keep(row("3", OTHER, T3), context);
	await switched(false, 6);
	assert.equal((await set())?.follows, false);
	const rows = [...(await all()), ...(await all(OTHER))];
	assert.deepEqual(
		rows.map(({ isStuck, looked, told, waits }) => [isStuck, looked, told.tries, waits]),
		[
			[false, "", 0, null],
			[true, "k1", 2, null],
		],
	);
	await switched(true, 7);
	await switched(true, 8);
	assert.equal((await set())?.since, 7);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.equal(await set(), undefined);
});

it("keeps what a thread was told of each of its pull requests by itself", async () => {
	const waits = (id: string) => ({ id, told: { ...TOLD, tries: 3 }, words: "", at: epochOf(1) });
	await store.keep({ ...row("1", COORDINATOR, T1), waits: waits("w1") }, context);
	await store.keep({ ...row("2", COORDINATOR, T1), waits: waits("w2") }, context);
	const rows = async () => (await store.follows.ofSessions.page({ sessions: [T1] }, 9, context)).items;
	assert.equal((await rows()).length, 2);
	await store.given({ session: T1, id: "w2", at: epochOf(5) }, context);
	assert.deepEqual((await rows()).map(({ id, waits, told }) => [id, waits?.id, told.tries]).toSorted(), [
		["f1", "w1", 2],
		["f2", undefined, 3],
	]);
	await store.left({ session: T1, id: "w1" }, context);
	assert.deepEqual(
		(await rows()).map(({ waits }) => waits),
		[null, null],
	);
	await store.forget({ session: T1 }, context);
	assert.deepEqual(await rows(), []);
});
