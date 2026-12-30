// The store of work that waits for room (`queue-store.ts`): its order, and that it is still there after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type Reference } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind } from "../contract.ts";
import { isNews, newsId, QueueStore, serveQueueStore } from "../queue-store.ts";
import { storeHost } from "./store-host.ts";

const COORDINATOR = ids.thing("c1", CoordinatorKind);
const OTHER = ids.thing("c2", CoordinatorKind);

let folder: string;
let store: Reference<typeof QueueStore>;
let close: () => Promise<void>;

async function open() {
	const opened = await storeHost(folder, serveQueueStore);
	store = await opened.host.get(QueueStore, {}, context);
	({ close } = opened);
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-queue-"));
	await open();
});

afterEach(async () => {
	await close();
	await rm(folder, { recursive: true, force: true });
});

type Of = { readonly thread?: string; readonly coordinator?: typeof COORDINATOR };
const add = (id: string, more: Of = {}) => {
	const task = { title: id, text: `Do ${id}`, line: "", model: null, code: true };
	return store.add({ id, coordinator: COORDINATOR, thread: "", ...task, ...more }, context);
};
const rows = async (coordinator = COORDINATOR) => (await store.items.of.page({ coordinator }, 100, context)).items;
const items = async (coordinator = COORDINATOR) => (await rows(coordinator)).map(({ id }) => id);
const of = (id: string, coordinator = COORDINATOR) => ({ id, coordinator });

it("keeps the order work came in, one put first before all, and still does after a restart", async () => {
	for (const id of ["a", "b", "c"]) assert.equal(await add(id), id);
	await add("x", { coordinator: OTHER });
	assert.deepEqual(await items(), ["a", "b", "c"]);
	assert.equal(await store.first(of("c"), context), true);
	assert.equal(await store.first(of("b"), context), true);
	assert.equal(await store.first(of("b"), context), true);
	assert.deepEqual(await items(), ["b", "c", "a"]);
	assert.equal(await store.remove(of("c"), context), true);
	assert.equal(await store.remove(of("c"), context), false);
	assert.equal(await store.first(of("c"), context), false);
	await add("d");
	// It is there already: added again, as after a stop, it neither moves nor starts anew.
	await store.made({ id: "b", thread: "s1", folder: "" }, context);
	assert.equal(await add("b"), "b");
	assert.deepEqual(
		(await rows()).map(({ id, thread }) => [id, thread]),
		[
			["b", "s1"],
			["a", ""],
			["d", ""],
		],
	);
	await close();
	await open();
	assert.deepEqual(await items(), ["b", "a", "d"]);
	assert.deepEqual(await items(OTHER), ["x"]);
	assert.deepEqual(new Set(await store.waiting({}, context)), new Set([COORDINATOR, OTHER]));
	await store.clear({ coordinator: COORDINATOR }, context);
	assert.deepEqual([await items(), await items(OTHER)], [[], ["x"]]);
	assert.deepEqual(await store.waiting({}, context), [OTHER]);
});

it("puts what a thread is to hear first along with one put first for it", async () => {
	const thread = ids.session("t1");
	await add("a");
	await add("brief", { thread });
	await add("theirs", { thread, coordinator: OTHER });
	await store.sending({ id: "brief" }, context);
	await store.held({ id: "brief", why: "no machine" }, context);
	await add("b");
	await add("more", { thread });
	await store.sending({ id: "more" }, context);
	await add("last", { thread });
	await store.first(of("more"), context);
	assert.deepEqual(await items(), ["brief", "more", "a", "b", "last"]);
	assert.equal((await rows())[0]?.why, "");
	await store.first(of("last"), context);
	assert.deepEqual(await items(), ["brief", "more", "last", "a", "b"]);
});

it("is changed by its own Coordinator alone", async () => {
	await add("a");
	assert.equal(await store.first(of("a", OTHER), context), false);
	assert.equal(await store.remove(of("a", OTHER), context), false);
	assert.deepEqual(await items(), ["a"]);
});

it("takes more for a thread until it is sent, each Coordinator its own, and forgets it with the thread", async () => {
	const thread = ids.session("t1");
	await add("start");
	assert.equal(await add("one", { thread }), "one");
	assert.equal(await add("two", { thread }), "one");
	assert.equal(await add("theirs", { thread, coordinator: OTHER }), "theirs");
	await store.sending({ id: "one" }, context);
	assert.equal(await add("three", { thread }), "three");
	assert.deepEqual(await Promise.all((await items()).map((id) => store.text({ id }, context))), [
		"Do start",
		"Do one\n\nDo two",
		"Do three",
	]);
	assert.equal(await store.forget({ thread, coordinator: COORDINATOR }, context), true);
	assert.deepEqual([await items(), await items(OTHER)], [["start"], ["theirs"]]);
	assert.equal(await store.forget({ thread }, context), true);
	assert.equal(await store.forget({ thread }, context), false);
	assert.deepEqual([await items(), await items(OTHER)], [["start"], []]);
});

it("keeps why one didn't start until it is put first, and the thread made for it", async () => {
	const thread = ids.session("t1");
	await add("start");
	await store.held({ id: "start", why: "no machine" }, context);
	await store.told({ id: "start" }, context);
	await store.made({ id: "start", thread, folder: "f1" }, context);
	const now = async () => {
		const [row] = await rows();
		return [row?.thread, row?.folder, row?.sent, row?.why, row?.told];
	};
	assert.deepEqual(await now(), [thread, "f1", true, "no machine", true]);
	await store.first(of("start"), context);
	assert.deepEqual(await now(), [thread, "f1", true, "", true]);
});

it("keeps the news of a thread's pull request apart from its other work, its newest words alone", async () => {
	const thread = ids.session("t1");
	const news = (id: string, text: string) => {
		const task = { title: "", text, line: text, model: null, code: false };
		return store.put({ id, coordinator: COORDINATOR, thread, ...task }, context);
	};
	const id = newsId();
	assert.deepEqual([isNews(id), isNews("a")], [true, false]);
	assert.equal(await news(id, "One failed"), true);
	await add("a");
	await add("more", { thread });
	assert.equal(await news(id, "Two failed"), true);
	assert.deepEqual(await items(), [id, "a", "more"]);
	assert.equal(await store.text({ id }, context), "Two failed");
	assert.equal(await store.text({ id: "more" }, context), "Do more");
	await store.sending({ id }, context);
	assert.equal(await news(id, "Three failed"), false);
	assert.equal(await store.text({ id }, context), "Two failed");
});
