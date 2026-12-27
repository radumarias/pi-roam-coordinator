// The store of work that waits for room (`queue-store.ts`): its order, and that it is still there after a restart.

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
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { QueueStore, serveQueueStore } from "../queue-store.ts";

const COORDINATOR = ids.thing("c1", CoordinatorKind);
const OTHER = ids.thing("c2", CoordinatorKind);

let folder: string;
let store: Reference<typeof QueueStore>;
let close: () => Promise<void>;

async function open() {
	const kept = await openStore(sqliteBackend(await openNodeSqliteDatabase(join(folder, "store.db"))), context);
	const host: Host<PiRoamPrincipal> = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store: kept,
		onError: (error) => assert.fail(error.kind),
	});
	await host.load([{ name: "queue", facet: defineFacet((host) => serveQueueStore(host)) }], context);
	store = await host.get(QueueStore, {}, context);
	close = async () => {
		await host.close(context);
		await kept.close(context);
	};
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-queue-"));
	await open();
});

afterEach(async () => {
	await close();
	await rm(folder, { recursive: true, force: true });
});

const add = (id: string, more: { readonly thread?: string; readonly coordinator?: typeof COORDINATOR } = {}) =>
	store.add(
		{
			id,
			coordinator: COORDINATOR,
			thread: "",
			title: id,
			text: `Do ${id}`,
			line: "",
			model: null,
			code: true,
			at: epochOf(1),
			...more,
		},
		context,
	);
const items = async (coordinator = COORDINATOR) =>
	(await store.items.of.page({ coordinator }, 100, context)).items.map(({ id }) => id);
const one = async (id: string) => (await store.items.one.page({ id }, 1, context)).items[0];

it("keeps the order work came in, one put first before all, and still does after a restart", async () => {
	assert.equal(await add("a"), 0);
	assert.equal(await add("b"), 1);
	assert.equal(await add("x", { coordinator: OTHER }), 0);
	assert.equal(await add("c"), 2);
	assert.deepEqual(await items(), ["a", "b", "c"]);
	assert.equal(await store.first({ id: "c" }, context), true);
	assert.equal(await store.first({ id: "b" }, context), true);
	assert.equal(await store.first({ id: "b" }, context), true);
	assert.deepEqual(await items(), ["b", "c", "a"]);
	assert.equal(await store.remove({ id: "c" }, context), true);
	assert.equal(await store.remove({ id: "c" }, context), false);
	assert.equal(await store.first({ id: "c" }, context), false);
	assert.equal(await add("d"), 2);
	await close();
	await open();
	assert.deepEqual(await items(), ["b", "a", "d"]);
	assert.deepEqual(await items(OTHER), ["x"]);
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.deepEqual([await items(), await items(OTHER)], [[], ["x"]]);
});

it("finds what waits for a thread, takes more for it, and forgets it with the thread", async () => {
	const thread = ids.session("t1");
	await add("start");
	await add("tell", { thread });
	const found = async () => (await store.items.ofThread.page({ thread }, 9, context)).items;
	assert.deepEqual(
		(await found()).map(({ id }) => id),
		["tell"],
	);
	assert.equal((await store.items.ofThread.page({ thread: "" }, 9, context)).items.length, 0);
	await store.append({ id: "tell", text: "In blue" }, context);
	assert.equal((await one("tell"))?.text, "Do tell\n\nIn blue");
	await store.held({ id: "start", why: "no room for it" }, context);
	await store.made({ id: "start", thread, folder: "f1" }, context);
	const start = await one("start");
	assert.deepEqual([start?.thread, start?.folder, start?.why], [thread, "f1", "no room for it"]);
	assert.equal(await store.forget({ thread }, context), true);
	assert.equal(await store.forget({ thread }, context), false);
	assert.deepEqual(await items(), []);
});
