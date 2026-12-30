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
	const asked = async (sessions: SessionId[]) =>
		(await store.explorers.ofSessions.page({ sessions }, 10, context)).items.map(({ session }) => session);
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

it("knows the threads that were asked, for good", async () => {
	const { store, close, asked } = await opened();
	assert.deepEqual(await asked([thread, later]), []);
	await store.explored({ coordinator, session: thread }, context);
	await store.explored({ coordinator, session: later }, context);
	assert.deepEqual(await asked([thread]), [thread]);
	assert.deepEqual(await asked([thread, later]), [thread, later]);
	// Wherever it is by now.
	await store.clear({ coordinator }, context);
	assert.deepEqual(await asked([thread, later]), [thread, later]);
	await store.forget({ session: later }, context);
	assert.deepEqual(await asked([thread, later]), [thread]);
	await store.forget({ session: thread }, context);
	assert.deepEqual(await asked([thread, later]), []);
	await close();
});
