// The store of what coordinators write to other projects (`letter-store.ts`), also after a restart.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type PersonId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, LETTERS_MAX, LINKS_MAX } from "../contract.ts";
import { LetterStore, serveLetterStore } from "../letter-store.ts";
import { storeHost } from "./store-host.ts";

const tea = ids.thing("c1", CoordinatorKind);
const shop = ids.thing("c2", CoordinatorKind);
// Cast: any id does for a store.
const ann = "p1" as PersonId;

let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "coordinator-letters-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** The store in `folder`. */
async function opened() {
	const { host, close } = await storeHost(folder, serveLetterStore);
	const store = await host.get(LetterStore, {}, context);
	const waiting = async (of = tea) => (await store.letters.waiting.page({ coordinator: of }, 100, context)).items;
	const links = async (of = tea) => (await store.links.of.page({ coordinator: of }, 100, context)).items;
	/** Keeps one; its id, `undefined` where it wasn't kept. */
	const put = async (text: string, to = "", coordinator = tea) => {
		const id = uuidv7();
		return (await store.put({ id, coordinator, project: "Shop", text, to }, context)) ? id : undefined;
	};
	return { store, close, waiting, links, put };
}

it("keeps what waits in the order it was written, until it is sent or dropped, also after a restart", async () => {
	const first = await opened();
	const one = (await first.put("One"))!;
	const two = (await first.put("Two"))!;
	await first.put("Elsewhere", "", shop);
	// Sent as it is written.
	const gone = (await first.put("Gone", shop))!;
	await first.close();
	const { store, close, waiting } = await opened();
	assert.deepEqual(await waiting(), [
		{ id: one, project: "Shop", text: "One", isMaybeThere: false },
		{ id: two, project: "Shop", text: "Two", isMaybeThere: false },
	]);
	assert.equal((await store.one({ id: gone }, context))?.to, shop);
	await store.goes({ id: one, to: shop }, context);
	assert.equal(await store.drop({ coordinator: shop, id: two }, context), false);
	assert.equal(await store.drop({ coordinator: tea, id: two }, context), true);
	assert.equal(await store.drop({ coordinator: tea, id: two }, context), false);
	assert.deepEqual(await waiting(), []);
	assert.equal((await waiting(shop)).length, 1);
	await close();
});

it("keeps what one says until it arrived, and where it went", async () => {
	const { store, close, put, waiting } = await opened();
	const id = (await put("# One\nmore"))!;
	const kept = {
		id,
		coordinator: tea,
		project: "Shop",
		text: "# One\nmore",
		line: "One",
		to: shop,
		tried: shop,
		reply: "",
	};
	assert.deepEqual(await store.onTheirWay({}, context), []);
	await store.goes({ id, to: shop }, context);
	assert.deepEqual(await store.onTheirWay({}, context), [kept]);
	// It couldn't go: it waits as before.
	await store.waits({ id }, context);
	assert.equal((await store.one({ id }, context))?.tried, shop);
	assert.deepEqual(await waiting(), [{ id, project: "Shop", text: "# One\nmore", isMaybeThere: true }]);
	await store.goes({ id, to: shop }, context);
	await store.arrived({ id }, context);
	assert.deepEqual(await store.onTheirWay({}, context), []);
	assert.deepEqual(await store.one({ id }, context), { ...kept, text: "" });
	assert.equal(await store.one({ id: "none" }, context), null);
	// It keeps the answer that may be there, and takes no other.
	assert.equal(await store.replies({ id, text: "Four" }, context), true);
	assert.equal(await store.replies({ id, text: "Five" }, context), false);
	assert.equal(await store.replies({ id, text: "Four" }, context), true);
	assert.equal(await store.replies({ id: "none", text: "Four" }, context), false);
	// On its way isn't tried yet.
	const by = (await put("By itself", shop))!;
	assert.equal((await store.one({ id: by }, context))?.tried, "");
	await store.waits({ id: by }, context);
	assert.equal((await waiting())[0]?.isMaybeThere, false);
	await store.drop({ coordinator: tea, id: by }, context);
	// Turned down after a try, it may be answered still, but waits no more.
	const two = (await put("Two"))!;
	await store.goes({ id: two, to: shop }, context);
	await store.waits({ id: two }, context);
	await store.turnedDown({ id: two }, context);
	assert.deepEqual(await waiting(), []);
	assert.deepEqual(await store.onTheirWay({}, context), []);
	assert.equal((await store.one({ id: two }, context))?.tried, shop);
	// Never tried, nothing is left of it; nor is a project that is gone in the way.
	const three = (await put("Three"))!;
	await store.turnedDown({ id: three }, context);
	assert.equal(await store.one({ id: three }, context), null);
	const four = (await put("Four"))!;
	await store.goes({ id: four, to: shop }, context);
	await store.waits({ id: four }, context);
	await store.clear({ coordinator: shop }, context);
	assert.equal((await waiting())[0]?.isMaybeThere, false);
	await close();
});

it("holds no more than people can look through", async () => {
	const { close, put, waiting } = await opened();
	for (let n = 0; n < LETTERS_MAX; n++) assert.notEqual(await put(`${n}`), undefined);
	assert.equal(await put("One more"), undefined);
	// What goes by itself waits for nobody.
	assert.notEqual(await put("Goes", shop), undefined);
	assert.equal((await waiting()).length, LETTERS_MAX);
	await close();
});

it("keeps to whom people always let it write, and who said so", async () => {
	const first = await opened();
	const link = { coordinator: tea, to: shop, name: "Shop", by: ann };
	assert.equal(await first.store.link(link, context), true);
	assert.equal(await first.store.link({ ...link, name: "The shop" }, context), true);
	await first.close();
	const { store, close, links } = await opened();
	assert.deepEqual(await links(), [{ to: shop, name: "The shop", by: ann }]);
	assert.deepEqual(await links(shop), []);
	assert.equal(await store.unlink({ coordinator: tea, to: shop }, context), true);
	assert.equal(await store.unlink({ coordinator: tea, to: shop }, context), false);
	for (let n = 0; n < LINKS_MAX; n++)
		assert.equal(await store.link({ ...link, to: ids.thing(`t${n}`, CoordinatorKind) }, context), true);
	assert.equal(await store.link(link, context), false);
	await close();
});

it("forgets all of a project that is deleted, on both sides", async () => {
	const { store, close, put, waiting, links } = await opened();
	await store.link({ coordinator: tea, to: shop, name: "Shop", by: ann }, context);
	await store.link({ coordinator: shop, to: tea, name: "Tea", by: ann }, context);
	await put("Waits");
	const sent = (await put("Sent", shop))!;
	await store.clear({ coordinator: shop }, context);
	assert.deepEqual([await links(), await links(shop)], [[], []]);
	assert.equal(await store.one({ id: sent }, context), null);
	assert.equal((await waiting()).length, 1);
	await close();
});
