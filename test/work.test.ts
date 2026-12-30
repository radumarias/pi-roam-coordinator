// The rules of threads' own branches and folders (`work.ts`): names, what people may set, when a folder goes, and what
// the thread is told.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import {
	besideAgainText,
	besideNoneText,
	besideText,
	branchFor,
	folderText,
	isDue,
	isRefText,
	MAKING_MS,
	needsFolder,
	QUIET_FOLDER_MS,
	RETRY_MS,
	setupText,
} from "../work.ts";

describe("a thread's branch name", () => {
	it("is its title in a few plain letters, with an id", () => {
		assert.equal(
			branchFor("thread/", "Fix Safari export button!", "1a2b3c4d"),
			"thread/fix-safari-export-button-1a2b3c4d",
		);
		assert.equal(branchFor("", "Grüner Tee: Überblick", "1a2b3c4d"), "gruner-tee-uberblick-1a2b3c4d");
		assert.equal(branchFor("thread/", "…", "1a2b3c4d"), "thread/work-1a2b3c4d");
		assert.equal(branchFor("thread/", "茶について", "1a2b3c4d"), "thread/work-1a2b3c4d");
	});

	it("stays short and ends in no dash before its id", () => {
		const name = branchFor("t/", `${"tea ".repeat(9)}abc ${"more ".repeat(20)}`, "1a2b3c4d");
		assert.ok(name.length <= 2 + 40 + 9, name);
		assert.doesNotMatch(name, /--/);
	});
});

describe("a branch as people type it", () => {
	it("is taken when git takes it, and never as an option", () => {
		for (const good of ["main", "origin/main", "release/1.2", "radu_x", "größe"])
			assert.equal(isRefText(good), true, good);
		for (const bad of [
			"",
			"-f",
			"--upload-pack=x",
			"a b",
			"a..b",
			"a//b",
			"/a",
			"a/",
			"a.lock",
			"a/.b",
			"a.",
			"a~1",
			"a:b",
			"@{u}",
			"a\nb",
		])
			assert.equal(isRefText(bad), false, bad);
	});
});

describe("when a folder goes", () => {
	const now = 100 * QUIET_FOLDER_MS;
	const at = (ago: number) => epochOf(now - ago);
	const live = { here: true, resolved: true, busy: false, touchedAt: at(QUIET_FOLDER_MS + 1) };

	it("is at once with its thread archived", () => {
		assert.equal(isDue({ state: "ready", at: at(0) }, undefined, now), true);
	});

	it("is an hour after a resolved thread's last word, never while it works or is open", () => {
		assert.equal(isDue({ state: "ready", at: at(0) }, live, now), true);
		assert.equal(isDue({ state: "ready", at: at(0) }, { ...live, touchedAt: at(1_000) }, now), false);
		assert.equal(isDue({ state: "ready", at: at(0) }, { ...live, busy: true }, now), false);
		assert.equal(isDue({ state: "ready", at: at(0) }, { ...live, resolved: false }, now), false);
	});

	it("is not for a thread archived where it had moved to: brought back there, nobody makes it again", () => {
		assert.equal(isDue({ state: "ready", at: at(0), moved: true }, undefined, now), false);
		assert.equal(isDue({ state: "kept", at: at(0), moved: true }, undefined, now), false);
	});

	it("is never while it is being prepared, or once it is gone", () => {
		assert.equal(isDue({ state: "preparing", at: at(0) }, live, now), false);
		assert.equal(isDue({ state: "gone", at: at(0) }, undefined, now), false);
	});

	it("is at once where its pull request was merged and it is resolved, but never while it works", () => {
		const merged = { ...live, touchedAt: at(1_000), merged: true };
		assert.equal(isDue({ state: "ready", at: at(0) }, merged, now), true);
		assert.equal(isDue({ state: "ready", at: at(0) }, { ...merged, busy: true }, now), false);
		assert.equal(isDue({ state: "ready", at: at(0) }, { ...merged, resolved: false }, now), false);
	});

	it("is not for a thread moved elsewhere, which goes on there", () => {
		assert.equal(isDue({ state: "ready", at: at(0) }, { ...live, here: false }, now), false);
	});

	it("is looked at again now and then where it was kept, and right after a stop on the way", () => {
		assert.equal(isDue({ state: "kept", at: at(1_000) }, undefined, now), false);
		assert.equal(isDue({ state: "kept", at: at(RETRY_MS + 1) }, undefined, now), true);
		assert.equal(isDue({ state: "removing", at: at(0) }, undefined, now), true);
	});

	it("is with its thread archived too where it was never made", () => {
		assert.equal(isDue({ state: "failed", at: at(0) }, undefined, now), true);
		assert.equal(isDue({ state: "failed", at: at(0) }, { ...live, resolved: false }, now), false);
	});

	it("is when its session was never made, but not while that may still come", () => {
		assert.equal(isDue({ state: "making", at: at(1_000) }, undefined, now), false);
		assert.equal(isDue({ state: "making", at: at(MAKING_MS + 1) }, undefined, now), true);
	});
});

describe("a tool", () => {
	it("needs the folder unless it is Roam's own: a script, an agent's tool, a subagent's answer", () => {
		for (const name of ["bash", "read", "edit"]) assert.equal(needsFolder(name), true, name);
		for (const name of ["codemode", "pi__things__workspace__ask", "reply"])
			assert.equal(needsFolder(name), false, name);
	});
});

describe("what a thread is told of its folder", () => {
	const row = { folder: "/home/ann/x/green", root: "/home/ann/tea", branch: "thread/green-1", base: "origin/main" };

	it("names its folder, its branch and where that began", () => {
		const text = folderText(row, { stale: false, back: false, instead: "" });
		assert.match(text, /\/home\/ann\/x\/green/);
		assert.match(text, /thread\/green-1/);
		assert.match(text, /origin\/main/);
		assert.match(text, /\/home\/ann\/tea/);
		assert.doesNotMatch(text, /could not|set-up/i);
	});

	it("says that the base may be old, and how the set-up command ended", () => {
		assert.match(folderText(row, { stale: true, back: false, instead: "" }), /may be out of date/);
		const text = setupText({ code: 1, out: "npm: no network" });
		assert.match(text, /failed \(exit code 1\)/);
		assert.match(text, /npm: no network/);
		assert.match(setupText({ code: 0, out: "" }), /ran without an error/);
		assert.match(setupText({ code: -1, out: "" }), /did not finish/);
	});

	it("names one in another repository beside the first, in fewer words", () => {
		const shop = { ...row, folder: "/home/ann/x/shop", root: "/home/ann/shop" };
		const text = besideText(shop, "shop-2", { stale: true, back: false, instead: "" });
		assert.match(text, /repository shop-2\b/);
		assert.match(text, /\/home\/ann\/x\/shop\n[\s\S]*\/home\/ann\/shop\b/);
		assert.match(text, /thread\/green-1[\s\S]*origin\/main[\s\S]*out of date/);
		assert.doesNotMatch(text, /You are in it already/);
		assert.match(besideText(shop, "shop-2", { stale: false, back: true, instead: "" }), /made anew/);
		assert.match(besideAgainText("shop-2", "/x"), /repository shop-2 again:\n\n {4}\/x$/);
		assert.match(besideNoneText("shop-2", "it is gone."), /repository shop-2 can't be made now: it is gone\. Go/);
	});

	it("says that it was made anew for a thread that goes on", () => {
		assert.match(folderText(row, { stale: false, back: true, instead: "" }), /made anew/);
	});

	it("says so when its branch was taken and it is on a new one", () => {
		const text = folderText(row, { stale: false, back: true, instead: "thread/green-0" });
		assert.match(text, /thread\/green-0 is checked out in another folder/);
	});
});
