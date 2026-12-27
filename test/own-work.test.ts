// What the coordinator may do itself (`own-work.ts`), and what it is told of that (`prompts.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { heldBack } from "../own-work.ts";
import { coordinatorText } from "../prompts.ts";
import { toolName } from "../tool-names.ts";

it("runs no commands and changes no files, and is told what to call instead", () => {
	for (const name of ["bash", "write", "edit"])
		assert.match(heldBack(name, true)!, new RegExp(toolName("start")), name);
	for (const name of ["read", "codemode", "pi__things__workspace__ask", toolName("start")])
		assert.equal(heldBack(name, true), undefined, name);
});

it("may have a subagent look something up, which changes no files either", () => {
	for (const name of ["write", "edit"]) assert.match(heldBack(name, false)!, /thread must do it/, name);
	for (const name of ["bash", "read", "reply"]) assert.equal(heldBack(name, false), undefined, name);
});

it("is told first of all that threads do the work, and shown how one is started", () => {
	const [first] = coordinatorText({ goal: "" }).split("\n\n");
	assert.match(first!, /never do the work yourself/i);
	assert.match(coordinatorText({ goal: "" }), new RegExp(`${toolName("start")}\\(\\{ title: `));
});
