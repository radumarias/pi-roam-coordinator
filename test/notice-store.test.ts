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
	requests: ["r1"],
	at: epochNow(),
};
const NTFY = { address: "https://ntfy.sh/tea", form: "ntfy" as const, base: "https://pi.example" };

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

it("has each later than the one before, whatever the clock says", async () => {
	const at = await store();
	await at.add(notice, context);
	await at.add({ ...notice, id: "second" }, context);
	await at.add({ ...notice, id: "third", at: epochOf(notice.at - 60_000) }, context);
	const { items } = await at.notices.of.page({ coordinator: c1 }, 50, context);
	assert.deepEqual(
		items.map(({ id }) => id),
		["third", "second", notice.id],
	);
	assert.equal(new Set(items.map((one) => one.at)).size, 3);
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
	await at.later(
		{ coordinator: c1, ids: [notice.id], at: later, tried: "https://ntfy.sh/tea", trouble: "away" },
		context,
	);
	assert.deepEqual(await waiting(), []);
	assert.deepEqual(await at.due({ at: epochNow() }, context), { due: [], next: later });
	await opened.close();
	opened = await storeHost(folder, serveNoticeStore);
	at = await store();
	assert.deepEqual(await waiting(later), [[notice.id, 1]]);
	assert.equal((await at.setting({ coordinator: c1 }, context)).trouble, "away");
	await at.sent({ coordinator: c1, ids: [notice.id], tried: "https://ntfy.sh/tea", trouble: "" }, context);
	assert.deepEqual(await at.due({ at: later }, context), { due: [], next: NO_TIME });
	assert.equal((await at.setting({ coordinator: c1 }, context)).trouble, "");
	// The page still shows it.
	assert.deepEqual(await kept(), [notice.id]);
});

it("sends to a new address what the old one was still being tried for", async () => {
	const at = await store();
	await at.set({ coordinator: c1, ...NTFY, isAnywhere: true }, context);
	await at.add(notice, context);
	await at.set({ coordinator: c1, address: "https://ntfy.sh/better" }, context);
	const old = { coordinator: c1, ids: [notice.id], tried: NTFY.address };
	await at.sent({ ...old, trouble: "404" }, context);
	await at.later({ ...old, at: epochOf(Date.now() + 60_000), trouble: "away" }, context);
	assert.deepEqual(await waiting(), [[notice.id, 0]]);
	const { trouble, isAnywhere } = await at.setting({ coordinator: c1 }, context);
	// Nor may it lead where the old one might.
	assert.deepEqual([trouble, isAnywhere], ["", false]);
	assert.deepEqual((await at.waiting({ coordinator: c1, at: epochNow() }, context))[0]!.requests, ["r1"]);
	// Who may save the same again to have it go there sees that it helped.
	const better = { coordinator: c1, address: "https://ntfy.sh/better" };
	await at.sent({ coordinator: c1, ids: [], tried: better.address, trouble: "inside" }, context);
	await at.set({ ...better, isAnywhere: true }, context);
	const now = await at.setting({ coordinator: c1 }, context);
	assert.deepEqual([now.trouble, now.isAnywhere], ["", true]);
});

it("sends no failure that was got over, but all else of that session", async () => {
	const at = await store();
	await at.set({ coordinator: c1, ...NTFY }, context);
	const of = async (id: string, more: object) => at.add({ ...notice, id, requests: [], ...more }, context);
	await of("failed", { event: "fails" });
	await of("stuck", { event: "fails", url: "https://github.com/ann/tea/pull/1" });
	await of("other", { event: "fails", session: ids.session("t2") });
	await of("asks", {});
	await at.mended({ coordinator: c1, session: notice.session }, context);
	assert.deepEqual(
		(await waiting()).map(([id]) => id),
		["stuck", "other", "asks"],
	);
});

it("knows of each commit of a pull request whether people were told, for as long as its thread is there", async () => {
	const at = await store();
	const url = "https://github.com/ann/tea/pull/1";
	const looked = (commit: string, seconds: number, changed: number) => {
		const seen = { at: epochOf(seconds * 1_000), changedAt: epochOf(changed * 1_000) };
		return at.ready({ coordinator: c1, session: notice.session, url, commit, ...seen }, context);
	};
	assert.equal(await looked("a", 1_000, 990), false);
	assert.equal(await looked("a", 1_060, 1_055), false);
	// However late the next look is, and whatever moved there.
	assert.equal(await looked("a", 90_000, 89_999), true);
	assert.equal(await looked("a", 90_001, 80_000), true);
	await at.toldReady({ coordinator: c1, url, commit: "a" }, context);
	assert.equal(await looked("a", 900_000, 80_000), false);
	assert.equal(await looked("b", 900_001, 890_000), true);
	// GitHub's clock may go before.
	assert.equal(await looked("c", 900_010, 999_999), false);
	await at.forget({ session: notice.session }, context);
	assert.equal(await looked("a", 900_020, 900_019), false);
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
		base: "",
		trouble: "",
	});
});
