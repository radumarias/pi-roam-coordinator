// The app's piece of the address, read back as it was written, and what an address shows beside the chat.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sessionOf } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type AppRoute, appRoute, CHAT, nameAt, shownAt } from "../route.ts";

const own = sessionOf(ids.workspace("coordinator"));
const thread = sessionOf(ids.workspace("thread"));
const HERE = { kind: "here" } as const;

describe("the piece", () => {
	it("reads back what it writes", () => {
		const routes: readonly AppRoute[] = [
			CHAT,
			{ kind: "threads" },
			{ kind: "context" },
			{ kind: "new" },
			{ kind: "settings" },
			{ kind: "file", spot: ["m1", "home", "ann", "a b/c.md"] },
			{ kind: "folder", spot: ["m1"] },
		];
		for (const route of routes) assert.deepEqual(appRoute.parse(appRoute.format(route)), { value: route, inner: [] });
	});

	it("refuses what it doesn't know of its own, and hands on what a hosted view wrote", () => {
		assert.equal(appRoute.parse(["~threads", "a"]), undefined);
		assert.equal(appRoute.parse(["~file"]), undefined);
		assert.deepEqual(appRoute.parse(["edit"]), { value: CHAT, inner: ["edit"] });
	});
});

describe("what shows", () => {
	it("is the piece at the workspace itself", () => {
		assert.deepEqual(shownAt({ kind: "context" }, HERE, own), { kind: "context" });
		const file = { kind: "file", spot: ["m1", "a.md"] } as const;
		assert.deepEqual(shownAt(file, HERE, own), file);
	});

	it("is what a plain link names: a thread, the chat, a thing, a place below", () => {
		const place = ids.workspace("below");
		assert.deepEqual(shownAt(CHAT, { kind: "session", session: thread }, own), { kind: "thread", session: thread });
		assert.deepEqual(shownAt(CHAT, { kind: "session", session: own }, own), { kind: "chat" });
		assert.deepEqual(shownAt(CHAT, { kind: "place", workspace: place }, own), {
			kind: "target",
			target: { kind: "workspace", workspace: place },
		});
	});
});

it("calls an opened file as people do, else by its own name", () => {
	const machine = "m1" as MachineId;
	const files = [{ id: "f", machine, path: "/up/1-100%.pdf", kind: "file", name: "100%.pdf", about: "" } as const];
	assert.equal(nameAt(files, ["m1", "up", "1-100%25.pdf"]), "100%.pdf");
	assert.equal(nameAt(files, ["m2", "up", "1-100%25.pdf"]), "1-100%.pdf");
	// A folder's pane puts its conversation first once someone moved there.
	assert.equal(nameAt(files, ["12", "m1", "up"]), "up");
	assert.equal(nameAt(files, ["m1"]), "/");
	assert.equal(nameAt(files, []), "/");
});
