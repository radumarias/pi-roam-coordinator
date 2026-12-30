// The store of threads' pull requests (`pull-store.ts`): what is to be asked, what was answered and what is set, also
// after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochOf, NO_TIME, type Reference } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import type { Pull } from "../github.ts";
import { PullStore, servePullStore } from "../pull-store.ts";
import { storeHost } from "./store-host.ts";

const COORDINATOR = ids.thing("c1", CoordinatorKind);
const OTHER = ids.thing("c2", CoordinatorKind);
const T1 = ids.session("t1");
const T2 = ids.session("t2");

let folder: string;
let store: Reference<typeof PullStore>;
let close: () => Promise<void>;

async function open() {
	const opened = await storeHost(folder, servePullStore);
	store = await opened.host.get(PullStore, {}, context);
	({ close } = opened);
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-pulls-"));
	await open();
});

afterEach(async () => {
	await close();
	await rm(folder, { recursive: true, force: true });
});

const at = (n: number) => epochOf(n);
const pull = (state: Pull["state"], number = 12): Pull => ({
	number,
	url: `https://github.com/ann/tea/pull/${number}`,
	title: "Green tea",
	state,
	failed: 0,
});
const ask = (id: string, when: number, session = T1, coordinator = COORDINATOR) =>
	store.ask({ id, coordinator, session, at: at(when), opened: false }, context);
const due = async () => (await store.pulls.due.page({}, 100, context)).items.map(({ id, next }) => [id, next]);
const shown = async (coordinator = COORDINATOR) =>
	(await store.pulls.of.page({ coordinator }, 100, context)).items.map(({ id, number, state }) => [id, number, state]);

it("keeps what is to be asked, the first due first, and what was answered", async () => {
	await ask("f2", 20, T2);
	await ask("f1", 10);
	assert.deepEqual(await due(), [
		["f1", 10],
		["f2", 20],
	]);
	assert.deepEqual(await shown(), []);
	assert.equal(
		await store.answered(
			{
				id: "f1",
				asked: at(10),
				pull: pull("running"),
				head: "green",
				commit: "c1",
				remote: "origin",
				next: at(70),
			},
			context,
		),
		false,
	);
	assert.equal(
		await store.answered(
			{ id: "f2", asked: at(20), pull: null, head: "green", commit: "c1", remote: "origin", next: at(90) },
			context,
		),
		false,
	);
	await close();
	await open();
	assert.deepEqual(await due(), [
		["f1", 70],
		["f2", 90],
	]);
	assert.deepEqual(await shown(), [["f1", 12, "running"]]);
	assert.deepEqual(
		(await store.pulls.due.page({}, 9, context)).items.map(({ head, remote }) => [head, remote]),
		[
			["green", "origin"],
			["", ""],
		],
	);
});

it("says that one was merged until that was seen to", async () => {
	await ask("f1", 10);
	const merged = (asked: number, next: number, number = 12) =>
		store.answered(
			{
				id: "f1",
				asked: at(asked),
				pull: pull("merged", number),
				head: "green",
				commit: "c1",
				remote: "origin",
				next: at(next),
			},
			context,
		);
	assert.equal(await merged(10, 70), true);
	assert.equal(await merged(70, 130), true);
	await store.settle({ id: "f1", url: pull("merged").url, asked: at(130), at: at(1) }, context);
	assert.deepEqual(await due(), []);
	// Told more, its thread ran again: the same one is no news, another is.
	await ask("f1", 200);
	assert.equal(await merged(200, 260), false);
	assert.deepEqual(await due(), [["f1", 260]]);
	await ask("f1", 300);
	assert.equal(await merged(300, 360, 13), true);
	// It ran again while that was seen to.
	await ask("f1", 310);
	await store.settle({ id: "f1", url: pull("merged", 13).url, asked: at(360), at: at(1) }, context);
	assert.deepEqual(await due(), [["f1", 310]]);
});

it("takes a merge heard of right after its thread was opened again for no news", async () => {
	const open = (when: number) =>
		store.ask({ id: "f1", coordinator: COORDINATOR, session: T1, at: at(when), opened: true }, context);
	const answered = (asked: number, state: Pull["state"], number = 12) =>
		store.answered(
			{
				id: "f1",
				asked: at(asked),
				pull: pull(state, number),
				head: "green",
				commit: "c1",
				remote: "origin",
				next: at(90),
			},
			context,
		);
	const row = async () => (await store.pulls.ofSessions.page({ sessions: [T1] }, 1, context)).items[0]!;
	await open(10);
	assert.equal(await answered(10, "merged"), false);
	const { isSettled, settledAt } = await row();
	assert.deepEqual([isSettled, settledAt], [true, NO_TIME]);
	assert.equal(await answered(90, "merged", 13), true);
	// Once it was heard to be open, a merge is news again.
	await open(100);
	await answered(100, "open", 14);
	assert.equal(await answered(90, "merged", 14), true);
	await open(110);
	await ask("f1", 120);
	// Nothing was heard since: it may have been merged before.
	assert.equal(await answered(120, "merged", 15), false);
	await ask("f1", 130);
	assert.equal(await answered(130, "merged", 16), true);
});

it("asks again what was to be asked anew meanwhile, and later what got no answer, keeping what it knew", async () => {
	await ask("f1", 10);
	await store.answered(
		{ id: "f1", asked: at(10), pull: pull("running"), head: "green", commit: "c1", remote: "origin", next: at(70) },
		context,
	);
	await ask("f1", 40);
	await store.answered(
		{ id: "f1", asked: at(70), pull: pull("open"), head: "green", commit: "c1", remote: "origin", next: at(370) },
		context,
	);
	assert.deepEqual(await due(), [["f1", 40]]);
	await store.later({ id: "f1", asked: at(40), next: at(340), trouble: "" }, context);
	assert.deepEqual([await due(), await shown()], [[["f1", 340]], [["f1", 12, "open"]]]);
	assert.equal(
		await store.answered(
			{
				id: "gone",
				asked: at(1),
				pull: pull("merged"),
				head: "green",
				commit: "c1",
				remote: "origin",
				next: NO_TIME,
			},
			context,
		),
		false,
	);
	const of = async (sessions: string[]) => (await store.pulls.ofSessions.page({ sessions }, 9, context)).items.length;
	assert.deepEqual([await of([T1]), await of([T2])], [1, 0]);
});

it("forgets a thread's with it and a Coordinator's with that, and keeps what is set apart", async () => {
	const settings = async (coordinator = COORDINATOR) =>
		(await store.settings.one.page({ coordinator }, 1, context)).items[0];
	await ask("f1", 10);
	await ask("f2", 20, T2);
	await ask("f3", 30, T1, OTHER);
	await store.forget({ session: T2 }, context);
	assert.deepEqual(await due(), [
		["f1", 10],
		["f3", 30],
	]);
	await store.set({ coordinator: COORDINATOR, drafts: true }, context);
	assert.deepEqual(await settings(), { coordinator: COORDINATOR, drafts: true });
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.deepEqual([await due(), await settings()], [[["f3", 30]], undefined]);
});

it("shows the newest threads' first: a list cut off lacks the oldest", async () => {
	for (const [at_, session] of [T1, ids.session("t3"), T2].entries()) {
		await ask(`f${at_}`, 10, session);
		await store.answered(
			{
				id: `f${at_}`,
				asked: at(10),
				pull: pull("open"),
				head: "green",
				commit: "c1",
				remote: "origin",
				next: at(70),
			},
			context,
		);
	}
	assert.deepEqual(
		(await shown()).map(([id]) => id),
		["f1", "f2", "f0"],
	);
});

it("knows what is in the way of whom, until something is heard or its thread goes", async () => {
	const trouble = async (coordinator = COORDINATOR) =>
		(await store.pulls.troubled.page({ coordinator }, 9, context)).items.map((row) => [row.id, row.trouble]);
	await ask("f1", 10);
	await ask("f2", 10, T2);
	const later = (id: string, asked: number, next: number, trouble: string) =>
		store.later({ id, asked: at(asked), next: at(next), trouble }, context);
	await later("f1", 10, 20, "missing");
	await later("f2", 10, 20, "bob/tea: no");
	assert.deepEqual(new Set((await trouble()).map(([id]) => id)), new Set(["f1", "f2"]));
	await store.answered(
		{ id: "f1", asked: at(20), pull: null, head: "", commit: "c1", remote: "", next: at(70) },
		context,
	);
	assert.deepEqual(await trouble(), [["f2", "bob/tea: no"]]);
	await ask("f2", 30, T2, OTHER);
	assert.deepEqual([await trouble(), await trouble(OTHER)], [[], [["f2", "bob/tea: no"]]]);
	await store.forget({ session: T2 }, context);
	assert.deepEqual(await trouble(OTHER), []);
});

it("says when its thread was done with the merged one, and nothing of one before", async () => {
	const settledAt = async () =>
		(await store.pulls.ofSessions.page({ sessions: [T1] }, 1, context)).items[0]?.settledAt;
	const answered = (state: Pull["state"], number: number) =>
		store.answered(
			{
				id: "f1",
				asked: at(10),
				pull: pull(state, number),
				head: "green",
				commit: "c1",
				remote: "origin",
				next: at(10),
			},
			context,
		);
	await ask("f1", 10);
	await answered("merged", 12);
	assert.equal(await settledAt(), NO_TIME);
	await store.settle({ id: "f1", url: pull("merged").url, asked: at(10), at: at(50) }, context);
	assert.equal(await settledAt(), 50);
	await ask("f1", 10);
	await answered("open", 13);
	assert.equal(await settledAt(), NO_TIME);
});
