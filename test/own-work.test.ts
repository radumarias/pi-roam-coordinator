// What the coordinator may do itself (`own-work.ts`), and what it is told of that (`prompts.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { heldBack } from "../own-work.ts";
import { coordinatorText, threadText } from "../prompts.ts";
import { toolName } from "../tool-names.ts";

it("runs no commands and changes no files, and is told what to call instead", () => {
	const typing = ["open", "send"].map((verb) => `pi__terminals__tools__${verb}`);
	for (const name of ["bash", "write", "edit", ...typing])
		assert.match(heldBack(name, true)!, new RegExp(toolName("start")), name);
	assert.match(heldBack("bash", true)!, /look something up\? A subagent/);
	const other = ["read", "codemode", "pi__terminals__tools__read", "pi__things__workspace__ask", toolName("start")];
	for (const name of other) assert.equal(heldBack(name, true), undefined, name);
});

it("may have a subagent look something up, which changes no files either", () => {
	for (const name of ["write", "edit"]) assert.match(heldBack(name, false)!, /thread must do it/, name);
	for (const name of ["bash", "read", "reply"]) assert.equal(heldBack(name, false), undefined, name);
});

it("is told first of all that threads do the work, and shown how one is started", () => {
	const [first] = coordinatorText({ goal: "" }).split("\n\n");
	assert.match(first!, /never do the work yourself/i);
	// Two at once would write over each other's files.
	assert.match(coordinatorText({ goal: "" }), /`shared: true`/);
	assert.match(coordinatorText({ goal: "" }), new RegExp(`${toolName("start")}\\(\\{ title: `));
});

it("tells a thread in the folder made for the coordinator to keep its files apart, and no other", () => {
	assert.match(threadText({ goal: "", isBeside: true }), /subfolder of its own/);
	assert.doesNotMatch(threadText({ goal: "", isBeside: false }), /subfolder/);
});
