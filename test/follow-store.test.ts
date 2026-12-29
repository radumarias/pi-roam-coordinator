// The store of what threads were told of their pull requests (`follow-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type Reference } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { FollowStore, serveFollowStore, standsAt } from "../follow-store.ts";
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

const row = (id: string, coordinator: typeof COORDINATOR, session: typeof T1) => ({
	coordinator,
	session,
	url: `https://github.com/ann/tea/pull/${id}`,
	failed: "c1",
	conflict: "",
	tries: 2,
	seen: "2026-12-02T10:00:00Z",
	looked: "k1",
	isStuck: true,
	others: 3,
});
const all = async (coordinator = COORDINATOR) => (await store.follows.of.page({ coordinator }, 9, context)).items;

it("keeps what each thread was told, also after a restart, until its thread or Coordinator is gone", async () => {
	const [one, two, three] = [row("1", COORDINATOR, T1), row("2", COORDINATOR, T2), row("3", OTHER, T3)];
	for (const each of [one, two, three]) await store.keep(each, context);
	await store.keep({ ...one, tries: 3 }, context);
	await close();
	await open();
	assert.deepEqual(await store.one({ session: T1 }, context), { ...one, tries: 3 });
	assert.equal(await store.one({ session: "t9" }, context), null);
	assert.deepEqual(new Set((await all()).map(({ session }) => session)), new Set([T1, T2]));
	for (const session of [T2, T3]) await store.forget({ session }, context);
	assert.deepEqual([(await all()).length, (await all(OTHER)).length], [1, 0]);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.deepEqual(await all(), []);
});

it("has a thread stand for as long as the same pull request is open", () => {
	const told = row("1", COORDINATOR, T1);
	const pull = { url: told.url, state: "failed" } as const;
	assert.deepEqual(standsAt(pull, told), { stuck: true, others: 3 });
	assert.deepEqual(standsAt({ ...pull, state: "closed" }, told), { stuck: false, others: 3 });
	assert.deepEqual(standsAt({ ...pull, url: "https://github.com/ann/tea/pull/2" }, told), { stuck: false, others: 0 });
	assert.deepEqual(standsAt(pull, undefined), { stuck: false, others: 0 });
});

it("keeps whether threads see to their pull requests, which they do where nothing is set", async () => {
	const set = async () => (await store.settings.one.page({ coordinator: COORDINATOR }, 1, context)).items[0];
	assert.equal(await set(), undefined);
	await store.set({ coordinator: COORDINATOR, follows: false }, context);
	assert.equal((await set())?.follows, false);
	// Whoever switches it off sees to it: nothing waits for them, and later it starts anew.
	await store.keep(row("1", COORDINATOR, T1), context);
	await store.keep(row("3", OTHER, T3), context);
	await store.set({ coordinator: COORDINATOR, follows: false }, context);
	assert.deepEqual(
		[...(await all()), ...(await all(OTHER))].map(({ isStuck, tries }) => [isStuck, tries]),
		[
			[false, 0],
			[true, 2],
		],
	);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.equal(await set(), undefined);
});
