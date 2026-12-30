// What earlier versions of the plugin stored is read by this one: rows written with a table as it was.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	arr,
	bool,
	BACKGROUND_CONTEXT as context,
	EpochMs,
	epochOf,
	type FacetHost,
	int,
	json,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	SessionId,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorId, CoordinatorKind } from "../contract.ts";
import { Followed } from "../follow.ts";
import { FollowStore, serveFollowStore } from "../follow-store.ts";
import { coordinatorPlugin } from "../plugin.ts";
import { QueueStore, serveQueueStore } from "../queue-store.ts";
import { Task } from "../task.ts";
import { serveWorkStore, WorkStore } from "../work-store.ts";
import { storeHost } from "./store-host.ts";

const coordinator = ids.thing("c1", CoordinatorKind);

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-before-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The table of the queue as it was first. */
const QueueThen = coordinatorPlugin.table("queue", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		place: int(),
		thread: str(),
		folder: str(),
		title: str(),
		text: str(),
		line: str(),
		model: json(Task.model, { version: 1 }),
		code: bool(),
		sent: bool(),
		why: str(),
		told: bool(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"], by_thread: ["thread"] },
});

it("work that waited before threads could have several repositories waits still", async () => {
	const Then = coordinatorPlugin.local("queue", { version: 1, params: {}, members: { put: method(obj({}), nul()) } });
	const work = { title: "Green", text: "Do it", line: "", model: null, code: true, sent: false, why: "", told: false };
	const { host, close } = await storeHost(folder, (host: FacetHost<PiRoamPrincipal>) =>
		host.serve(Then, (_params, self) => {
			const queue = self.table(QueueThen);
			return {
				put: (_args, ctx) =>
					self.tx(async (tx) => {
						tx.put(queue, { id: "a", coordinator, place: 1, thread: "", folder: "", ...work });
						return null;
					}, ctx),
			};
		}),
	);
	await (await host.get(Then, {}, context)).put({}, context);
	await close();
	const now = await storeHost(folder, serveQueueStore);
	const store = await now.host.get(QueueStore, {}, context);
	const [row] = (await store.items.of.page({ coordinator }, 9, context)).items;
	assert.deepEqual([row?.title, row?.repositories], ["Green", []]);
	await now.close();
});

/** The table of threads' folders as it was first. */
const FoldersThen = coordinatorPlugin.table("work-folders", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		place: WorkspaceId,
		session: str(),
		name: str(),
		machine: str(),
		root: str(),
		inside: str(),
		folder: str(),
		branch: str(),
		base: str(),
		state: str(),
		why: str(),
		prepared: bool(),
		archived: bool(),
		private: bool(),
		deleted: bool(),
		added: bool(),
		on: str(),
		news: str(),
		due: bool(),
		saying: int(),
		texts: json(arr(str()), { version: 1 }),
		sent: int(),
		at: EpochMs,
	},
	key: ["id"],
	indexes: { by_session: ["session"], by_coordinator: ["coordinator", "id"], by_state: ["state", "id"] },
});

it("a folder made before a thread could have several is its thread's first", async () => {
	const Then = coordinatorPlugin.local("work", { version: 1, params: {}, members: { put: method(obj({}), nul()) } });
	const [texts, words] = [
		[] as string[],
		{
			name: "Green",
			machine: "m1",
			root: "/tea",
			inside: "",
			folder: "/x",
			branch: "b",
			base: "",
			why: "",
			on: "b",
			news: "",
		},
	];
	const facts = {
		prepared: true,
		archived: false,
		private: false,
		deleted: false,
		added: true,
		due: false,
		saying: 0,
		sent: 1,
	};
	const { host, close } = await storeHost(folder, (host: FacetHost<PiRoamPrincipal>) =>
		host.serve(Then, (_params, self) => {
			const folders = self.table(FoldersThen);
			const place = ids.workspace("p1");
			const row = {
				id: "f1",
				coordinator,
				place,
				session: "t1",
				state: "ready",
				...words,
				...facts,
				texts,
				at: epochOf(1),
			};
			return {
				put: (_args, ctx) =>
					self.tx(async (tx) => {
						tx.put(folders, row);
						return null;
					}, ctx),
			};
		}),
	);
	await (await host.get(Then, {}, context)).put({}, context);
	await close();
	const now = await storeHost(folder, serveWorkStore);
	const store = await now.host.get(WorkStore, {}, context);
	const [row] = (await store.folders.ofSessions.page({ sessions: ["t1"] }, 9, context)).items;
	assert.deepEqual([row?.id, row?.beside, row?.repository, row?.took], ["f1", "", "", ""]);
	await now.close();
});

/** The table of what threads were told of their pull requests, as it was with one for each thread. */
const FollowsThen = coordinatorPlugin.table("follows", {
	version: 1,
	columns: {
		session: SessionId,
		coordinator: CoordinatorId,
		url: str(),
		told: json(Followed, { version: 1 }),
		waits: json(union([obj({ id: str(), told: Followed, words: str(), at: EpochMs }), nul()]), { version: 1 }),
		looked: str(),
		isStuck: bool(),
		others: int(),
		givenAt: EpochMs,
		doneAt: EpochMs,
	},
	key: ["session"],
	indexes: { by_coordinator: ["coordinator", "session"] },
});

it("what a thread was told of its pull request before it could have several it isn't told again", async () => {
	const Then = coordinatorPlugin.local("follows", {
		version: 1,
		params: {},
		members: { put: method(obj({}), nul()) },
	});
	const told = {
		commit: "c1",
		failed: ["build"],
		conflict: false,
		broken: ["build"],
		tries: 3,
		heard: ["C1"],
		aside: [],
	};
	const at = { givenAt: epochOf(1), doneAt: epochOf(2) };
	const [t1, t2, t3, t4] = [ids.session("t1"), ids.session("t2"), ids.session("t3"), ids.session("t4")];
	const facts = { coordinator, url: "u", told, waits: null, looked: "k", isStuck: true, others: 0, ...at };
	const { host, close } = await storeHost(folder, (host: FacetHost<PiRoamPrincipal>) =>
		host.serve(Then, (_params, self) => {
			const follows = self.table(FollowsThen);
			return {
				put: (_args, ctx) =>
					self.tx(async (tx) => {
						for (const session of [t1, t2, t3]) tx.put(follows, { session, ...facts });
						const waits = { id: "news:1", told: { ...told, tries: 4 }, words: "", at: epochOf(1) };
						tx.put(follows, { session: t4, ...facts, waits });
						return null;
					}, ctx),
			};
		}),
	);
	await (await host.get(Then, {}, context)).put({}, context);
	await close();
	const now = await storeHost(folder, serveFollowStore);
	const store = await now.host.get(FollowStore, {}, context);
	const row = { id: "f1", session: t1, ...facts };
	assert.deepEqual(await store.of({ id: "f1", session: t1 }, context), row);
	await store.keep({ ...row, others: 2 }, context);
	assert.equal((await store.of({ id: "f1", session: t1 }, context))?.others, 2);
	assert.equal(await store.of({ id: "f2", session: t1 }, context), null);
	// News that was on its way over the update is heard.
	await store.given({ session: t4, id: "news:1", at: epochOf(4) }, context);
	const heard = await store.of({ id: "f5", session: t4 }, context);
	assert.deepEqual([heard?.told.tries, heard?.waits, heard?.givenAt], [4, null, 4]);
	await store.forget({ session: t2 }, context);
	assert.equal(await store.of({ id: "f3", session: t2 }, context), null);
	await store.set({ coordinator, follows: false, at: epochOf(3) }, context);
	const after = await store.of({ id: "f4", session: t3 }, context);
	assert.deepEqual([after?.isStuck, after?.looked, after?.told.tries], [false, "", 0]);
	await now.close();
});
