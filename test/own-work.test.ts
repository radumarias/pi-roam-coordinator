// What the coordinator may do itself (`own-work.ts`), and what it is told of that (`prompts.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { heldBack, onlyReads, reaches } from "../own-work.ts";
import { coordinatorText, privateText, threadText } from "../prompts.ts";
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

it("sends what only looks something up to a thread that can't change files", () => {
	assert.match(heldBack("bash", true)!, /`readOnly: true`/);
	assert.doesNotMatch(heldBack("bash", true)!, /`code: false`/);
});

it("leaves files alone in a thread that only reads, which may run commands", () => {
	for (const name of ["write", "edit"]) assert.match(onlyReads(name, false)!, /only reads/, name);
	for (const name of ["bash", "read", "codemode", toolName("note")])
		assert.equal(onlyReads(name, false), undefined, name);
	const facts = { goal: "", isBeside: true };
	assert.match(threadText({ ...facts, readOnly: true }), /only reads/);
	assert.doesNotMatch(threadText({ ...facts, readOnly: true }), /worktree|subfolder/);
	assert.doesNotMatch(threadText({ ...facts, readOnly: false }), /only reads/);
	// Private, too.
	assert.match(privateText({ goal: "", readOnly: true }), /only reads/);
	assert.doesNotMatch(privateText({ goal: "", readOnly: false }), /only reads/);
});

it("runs nothing in a thread asked for a setup, as long as it only reads", () => {
	const doing = [
		"bash",
		"pi__terminals__tools__open",
		"pi__control__plugins__install",
		"pi__agent_to_agent__messages__send",
		"pi__subagents__tools__spawn",
		"mcp__shop__order",
		// What every session here reads.
		toolName("remember"),
		// What the coordinator hears.
		toolName("note"),
		"pi__things__workspace__ask",
	];
	for (const name of doing) {
		assert.match(onlyReads(name, true)!, new RegExp(toolName("list")), name);
		assert.equal(onlyReads(name, false), undefined, name);
	}
	const own = (["list", "propose", "recall"] as const).map(toolName);
	for (const name of ["read", "codemode", "reply", ...own]) assert.equal(onlyReads(name, true), undefined, name);
	assert.match(onlyReads("write", true)!, /only reads/);
});

it("suggests first where people want that, and leaves it to them to start it", () => {
	const text = coordinatorText({ goal: "" });
	assert.match(text, new RegExp(toolName("suggest")));
	assert.match(text, new RegExp(`${toolName("decide")}[^.]*only`));
	assert.match(text, /`readOnly: true`/);
	// All that belongs in a repository gets a branch, also a text.
	assert.match(text, /`code: false` only for one whose files\s+don't belong in the repository/);
});

it("is told first of all that threads do the work, and shown how one is started", () => {
	const [first] = coordinatorText({ goal: "" }).split("\n\n");
	assert.match(first!, /never do the work yourself/i);
	// Two at once would write over each other's files.
	assert.match(coordinatorText({ goal: "" }), /`shared: true`/);
	assert.match(coordinatorText({ goal: "" }), new RegExp(`${toolName("start")}\\(\\{ title: `));
});

it("tells a thread in the folder made for the coordinator to keep its files apart, and no other", () => {
	assert.match(threadText({ goal: "", isBeside: true, readOnly: false }), /in a subfolder/);
	assert.doesNotMatch(threadText({ goal: "", isBeside: false, readOnly: false }), /subfolder/);
});

it("knows which of Roam's tools reach another session's agent", () => {
	const session = "s1";
	for (const verb of ["send", "answer", "stop"])
		assert.equal(reaches(`pi__agent_to_agent__messages__${verb}`, { session }), session, verb);
	for (const name of ["pi__agent_to_agent__messages__list", "read", toolName("write")])
		assert.equal(reaches(name, { session }), undefined, name);
	for (const args of [{}, { session: 1 }, null, "s1"])
		assert.equal(reaches("pi__agent_to_agent__messages__send", args), undefined);
});
