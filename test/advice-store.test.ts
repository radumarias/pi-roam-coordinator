// The store of what a thread proposes for a workspace's setup (`advice-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { AdviceStore, serveAdviceStore } from "../advice-store.ts";
import { CoordinatorKind } from "../contract.ts";
import { storeHost } from "./store-host.ts";

const [coordinator, other] = [ids.thing("c1", CoordinatorKind), ids.thing("c2", CoordinatorKind)];
const [thread, later] = ["s1", "s2"].map((id) => id as SessionId) as [SessionId, SessionId];
const NONE = { when: null, zone: "", readOnly: false } as const;
const COMMAND = { kind: "command", title: "", text: "npm ci", ...NONE } as const;
const WHEN = { every: "month", day: 1, at: "09:00" } as const;
const CHECK = { kind: "schedule", title: "Check", text: "Check it", when: WHEN, zone: "UTC", readOnly: true } as const;

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-advice-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The store in `folder`, with what `coordinator` has there. */
async function opened() {
	const { host, close } = await storeHost(folder, serveAdviceStore);
	const store = await host.get(AdviceStore, {}, context);
	const all = async (of = coordinator) => (await store.advice.of.page({ coordinator: of }, 100, context)).items;
	const asked = async (...sessions: string[]) =>
		(await store.asked.ofSessions.page({ coordinator, sessions }, 10, context)).items.length > 0;
	return { store, close, all, asked };
}

it("keeps what was proposed last, in its order, until it is settled, also after a restart", async () => {
	const first = await opened();
	await first.store.put({ coordinator, advice: [{ ...COMMAND, text: "npm i" }] }, context);
	await first.store.put({ coordinator, advice: [COMMAND, CHECK] }, context);
	await first.store.put({ coordinator: other, advice: [COMMAND] }, context);
	await first.close();
	const { store, close, all } = await opened();
	const kept = await all();
	assert.deepEqual(
		kept.map(({ id: _, ...advice }) => advice),
		[COMMAND, CHECK],
	);
	const [command, check] = kept.map(({ id }) => id) as [string, string];
	assert.equal((await store.one({ coordinator, id: check }, context))?.title, "Check");
	assert.equal(await store.one({ coordinator: other, id: check }, context), null);
	assert.equal(await store.drop({ coordinator: other, id: command }, context), false);
	assert.equal(await store.drop({ coordinator, id: command }, context), true);
	assert.equal(await store.drop({ coordinator, id: command }, context), false);
	assert.deepEqual(
		(await all()).map(({ id }) => id),
		[check],
	);
	await store.clear({ coordinator }, context);
	assert.deepEqual([(await all()).length, (await all(other)).length], [0, 1]);
	await close();
});

it("knows the thread that was asked last", async () => {
	const { store, close, asked } = await opened();
	assert.equal(await store.last({ coordinator }, context), null);
	await store.ask({ coordinator, work: "w1" }, context);
	assert.deepEqual(await store.last({ coordinator }, context), { work: "w1", thread: "" });
	assert.equal(await asked(""), false);
	await store.made({ coordinator, work: "w1", thread }, context);
	assert.equal(await asked(thread), true);
	await store.ask({ coordinator, work: "w2" }, context);
	// Work that was asked for before says nothing any more.
	await store.made({ coordinator, work: "w1", thread }, context);
	assert.equal(await asked(thread), false);
	await store.made({ coordinator, work: "w2", thread: later }, context);
	assert.deepEqual([await asked(thread), await asked(later)], [false, true]);
	await store.clear({ coordinator }, context);
	assert.equal(await asked(later), false);
	await close();
});
