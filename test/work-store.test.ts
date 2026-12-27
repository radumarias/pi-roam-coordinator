// The store of threads' folders and of how a Coordinator's threads work on code (`work-store.ts`): what waits to be said
// is never lost or said twice, and a Coordinator deleted leaves its folders to be cleaned up.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	epochOf,
	type Host,
	openStore,
	type PiRoamPrincipal,
	type Reference,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { FIRST_WORK } from "../work.ts";
import { type StoredFolder, serveWorkStore, toSay, WorkStore } from "../work-store.ts";

const COORDINATOR = ids.thing("c1", CoordinatorKind);
const FOLDER: StoredFolder = {
	id: "1a2b3c4d",
	coordinator: COORDINATOR,
	place: ids.workspace("p1"),
	session: "",
	name: "Green tea",
	machine: ids.thing("m1", ThisDevice),
	root: "/home/ann/tea",
	inside: "",
	folder: "/home/ann/.pi-coordinator/tea/green-tea-1a2b3c4d",
	branch: "thread/green-tea-1a2b3c4d",
	base: "",
	state: "making",
	why: "",
	prepared: false,
	archived: false,
	private: false,
	deleted: false,
	added: false,
	on: "thread/green-tea-1a2b3c4d",
	news: "",
	due: false,
	saying: 0,
	texts: [],
	sent: 0,
	took: "",
	at: epochOf(1),
};

let folder: string;
let host: Host<PiRoamPrincipal>;
let store: Reference<typeof WorkStore>;
let close: () => Promise<void>;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-work-"));
	const kept = await openStore(sqliteBackend(await openNodeSqliteDatabase(join(folder, "store.db"))), context);
	host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store: kept,
		onError: (error) => assert.fail(error.kind),
	});
	await host.load([{ name: "work", facet: defineFacet((host) => serveWorkStore(host)) }], context);
	store = await host.get(WorkStore, {}, context);
	close = async () => {
		await host.close(context);
		await kept.close(context);
	};
});

afterEach(async () => {
	await close();
	await rm(folder, { recursive: true, force: true });
});

/** Has the thread hear `text`, named by it. */
const say = (text: string, at = { coordinator: COORDINATOR, place: FOLDER.place }) =>
	store.say({ id: FOLDER.id, text, name: text, ...at }, context);
const row = async () => (await store.folders.one.page({ id: FOLDER.id }, 1, context)).items[0];

it("keeps what a thread is to hear until all of it was said, also what came meanwhile", async () => {
	await store.add(FOLDER, context);
	await store.own({ id: FOLDER.id, session: ids.session("t1") }, context);
	await say("Write it.");
	assert.deepEqual(
		[(await row())!.session, (await row())!.texts, (await row())!.state],
		[ids.session("t1"), ["Write it."], "preparing"],
	);
	await say("In blue.");
	// Cut off while it said the first: what is said again is that alone, or it wouldn't be known as the same.
	await store.change({ id: FOLDER.id, saying: 1 }, context);
	assert.deepEqual(toSay((await row())!), ["Write it."]);
	// Only one was said when it looked: the other came later, so it isn't done.
	assert.equal(await store.said({ id: FOLDER.id, count: 1 }, context), false);
	assert.deepEqual([(await row())!.texts, (await row())!.sent], [["In blue."], 1]);
	assert.deepEqual(toSay((await row())!), ["In blue."]);
	assert.equal(await store.said({ id: FOLDER.id, count: 1 }, context), true);
	assert.deepEqual([(await row())!.texts, (await row())!.sent, (await row())!.state], [[], 2, "ready"]);
	// Nothing to say: ready, as for a person who writes there themselves; what it is to know of its folder waits.
	await store.move({ id: FOLDER.id, from: "ready", to: "preparing", news: "Made anew." }, context);
	assert.equal(await store.said({ id: FOLDER.id, count: 0 }, context), true);
	assert.deepEqual([(await row())!.news, (await row())!.state], ["Made anew.", "ready"]);
	const at = { coordinator: ids.thing("c2", CoordinatorKind), place: ids.workspace("p2") };
	await say("Here now.", at);
	assert.deepEqual(
		[(await row())!.coordinator, (await row())!.place, (await row())!.due],
		[...Object.values(at), true],
	);
	assert.equal(await store.said({ id: FOLDER.id, count: 1 }, context), true);
	assert.deepEqual([(await row())!.news, (await row())!.due], ["", false]);
});

it("takes the same words once, also when it was told them before they were said again", async () => {
	await store.add(FOLDER, context);
	await store.own({ id: FOLDER.id, session: ids.session("t1") }, context);
	// Made, but not told anything yet: its thread is known, and nothing is due.
	assert.deepEqual([(await row())!.session, (await row())!.state], [ids.session("t1"), "making"]);
	await say("Write it.");
	await say("Write it.");
	assert.deepEqual((await row())!.texts, ["Write it."]);
	await store.said({ id: FOLDER.id, count: 1 }, context);
	await say("Write it.");
	assert.deepEqual([(await row())!.texts, (await row())!.state], [[], "ready"]);
	await say("In blue.");
	assert.deepEqual((await row())!.texts, ["In blue."]);
});

it("keeps what was called off, unsaid, until there is more to say", async () => {
	await store.add(FOLDER, context);
	assert.equal(await store.callOff({ id: FOLDER.id }, context), false);
	await store.own({ id: FOLDER.id, session: ids.session("t1") }, context);
	await say("Write it.");
	assert.equal(await store.callOff({ id: FOLDER.id }, context), true);
	// The folder may be made ready all the same, for a person who goes on there.
	assert.equal(await store.said({ id: FOLDER.id, count: 0 }, context), true);
	assert.deepEqual([(await row())!.texts, (await row())!.state, (await row())!.due], [["Write it."], "ready", false]);
	await say("In blue.");
	assert.deepEqual([(await row())!.texts, (await row())!.due], [["Write it.", "In blue."], true]);
});

it("finds a thread's folder by its session and a Coordinator's by it, and changes a state only from the one seen", async () => {
	await store.add(FOLDER, context);
	const session = ids.session("t1");
	await store.own({ id: FOLDER.id, session }, context);
	await say("Write it.");
	await store.said({ id: FOLDER.id, count: 1 }, context);
	assert.equal((await store.folders.ofSession.page({ session }, 1, context)).items[0]?.id, FOLDER.id);
	const shown = async () => (await store.folders.shown.page({ coordinator: COORDINATOR }, 9, context)).items.length;
	assert.equal((await store.folders.of.page({ sessions: [session] }, 9, context)).items.length, 1);
	assert.equal(await shown(), 1);
	assert.equal(await store.move({ id: FOLDER.id, from: "preparing", to: "removing" }, context), false);
	assert.equal(await store.move({ id: FOLDER.id, from: "ready", to: "removing" }, context), true);
	assert.equal((await row())?.state, "removing");
	// One gone is of no more use to anyone who reads the list.
	assert.equal(await store.move({ id: FOLDER.id, from: "removing", to: "gone" }, context), true);
	assert.equal(await shown(), 0);
	assert.equal((await store.folders.standing.page({}, 9, context)).items.length, 0);
	// Its thread deleted for good: one that is gone is forgotten, one that isn't knows it.
	await store.forget({ session }, context);
	assert.equal(await row(), undefined);
	await store.add({ ...FOLDER, session, state: "kept" }, context);
	await store.forget({ session }, context);
	assert.equal((await row())?.deleted, true);
	await store.drop({ id: FOLDER.id }, context);
	assert.equal(await row(), undefined);
});

it("keeps how a Coordinator's threads work on code, and its folders beyond it", async () => {
	const read = async () => (await store.settings.one.page({ coordinator: COORDINATOR }, 1, context)).items[0];
	assert.equal(await read(), undefined);
	await store.set({ coordinator: COORDINATOR, prefix: "tea/" }, context);
	await store.set({ coordinator: COORDINATOR, setup: "npm ci", setupMachine: FOLDER.machine }, context);
	assert.deepEqual(await read(), {
		coordinator: COORDINATOR,
		...FIRST_WORK,
		prefix: "tea/",
		setup: "npm ci",
		setupMachine: FOLDER.machine,
	});
	// Only the machine it was last set for is taken back: someone may have saved it for another meanwhile.
	const setupMachine = async () => (await read())!.setupMachine;
	await store.disown({ coordinator: COORDINATOR, machine: "m2" }, context);
	assert.equal(await setupMachine(), FOLDER.machine);
	await store.disown({ coordinator: COORDINATOR, machine: FOLDER.machine }, context);
	assert.equal(await setupMachine(), "");
	await store.add(FOLDER, context);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.equal(await read(), undefined);
	assert.equal((await row())?.id, FOLDER.id);
});
