// The store of what people are to be told (`notice-store.ts`): each thing once, what waits to be sent and is tried again,
// what a Coordinator's people chose, also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochNow, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, FIRST_ALERTS } from "../contract.ts";
import { NoticeStore, serveNoticeStore } from "../notice-store.ts";
import { storeHost } from "./store-host.ts";

const [c1, c2] = [ids.thing("c1", CoordinatorKind), ids.thing("c2", CoordinatorKind)];
const notice = {
	id: "asks:t1:7",
	coordinator: c1,
	event: "asks" as const,
	session: ids.session("t1"),
	name: "Green",
	text: "Oak?",
	url: "",
	at: epochNow(),
};
const NTFY = { address: "https://ntfy.sh/tea", form: "ntfy" as const, origin: "https://pi.example" };

let folder: string;
let opened: Awaited<ReturnType<typeof storeHost>>;
const store = () => opened.host.get(NoticeStore, {}, context);

before(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-notices-"));
	opened = await storeHost(folder, serveNoticeStore);
});
beforeEach(async () => {
	for (const coordinator of [c1, c2]) await (await store()).clear({ coordinator }, context);
});
after(async () => {
	await opened.close();
	await rm(folder, { recursive: true, force: true });
});

const kept = async (coordinator = c1) =>
	(await (await store()).notices.of.page({ coordinator }, 50, context)).items.map(({ id }) => id);
const waiting = async (at = epochNow()) =>
	(await (await store()).waiting({ coordinator: c1, at }, context)).map(({ id, tries }) => [id, tries]);

it("keeps each thing once, and only what people want to hear of", async () => {
	const at = await store();
	assert.equal(await at.add(notice, context), true);
	assert.equal(await at.add({ ...notice, text: "Again?" }, context), false);
	assert.equal(await at.add({ ...notice, id: "done:t1:8", event: "done" }, context), false);
	assert.deepEqual(await kept(), ["asks:t1:7"]);
	assert.deepEqual(FIRST_ALERTS, ["asks", "fails", "review"]);
	await at.set({ coordinator: c1, events: ["done"] }, context);
	assert.equal(await at.add({ ...notice, id: "done:t1:9", event: "done" }, context), true);
	assert.equal(await at.add({ ...notice, id: "asks:t1:9" }, context), false);
	assert.deepEqual(await kept(c2), []);
});

it("forgets what is older than a week, and lists the newest first", async () => {
	const at = await store();
	await at.add({ ...notice, id: "old", at: epochOf(Date.now() - 8 * 24 * 3_600_000) }, context);
	await at.add({ ...notice, id: "before", at: epochOf(Date.now() - 1_000) }, context);
	await at.add(notice, context);
	assert.deepEqual(await kept(), ["asks:t1:7", "before"]);
});

it("has nothing sent without an address, and nothing of before once there is one", async () => {
	const at = await store();
	await at.add(notice, context);
	await at.set({ coordinator: c1, ...NTFY }, context);
	assert.deepEqual(await waiting(), []);
	await at.add({ ...notice, id: "new" }, context);
	assert.deepEqual(await waiting(), [["new", 0]]);
	assert.deepEqual((await at.due({ at: epochNow() }, context)).due, [c1]);
	await at.set({ coordinator: c1, address: "" }, context);
	assert.deepEqual(await waiting(), []);
});

it("tries again what couldn't be sent, also after a restart, and says what is in the way", async () => {
	let at = await store();
	await at.set({ coordinator: c1, ...NTFY }, context);
	await at.add(notice, context);
	const later = epochOf(Date.now() + 60_000);
	await at.later({ coordinator: c1, ids: [notice.id], at: later, trouble: "away" }, context);
	assert.deepEqual(await waiting(), []);
	assert.deepEqual(await at.due({ at: epochNow() }, context), { due: [], next: later });
	await opened.close();
	opened = await storeHost(folder, serveNoticeStore);
	at = await store();
	assert.deepEqual(await waiting(later), [[notice.id, 1]]);
	assert.equal((await at.setting({ coordinator: c1 }, context)).trouble, "away");
	await at.sent({ coordinator: c1, ids: [notice.id], trouble: "" }, context);
	assert.deepEqual(await at.due({ at: later }, context), { due: [], next: NO_TIME });
	assert.equal((await at.setting({ coordinator: c1 }, context)).trouble, "");
	// The page still shows it.
	assert.deepEqual(await kept(), [notice.id]);
});

it("forgets a deleted session's and a deleted Coordinator's", async () => {
	const at = await store();
	await at.set({ coordinator: c1, ...NTFY }, context);
	await at.add(notice, context);
	await at.add({ ...notice, id: "other", session: ids.session("t2") }, context);
	await at.forget({ session: notice.session }, context);
	assert.deepEqual(await kept(), ["other"]);
	await at.clear({ coordinator: c1 }, context);
	assert.deepEqual(await kept(), []);
	assert.deepEqual(await at.setting({ coordinator: c1 }, context), {
		coordinator: c1,
		events: FIRST_ALERTS,
		address: "",
		isAnywhere: false,
		form: "ntfy",
		origin: "",
		trouble: "",
	});
});
