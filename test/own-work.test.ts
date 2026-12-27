// What the coordinator may do itself (`own-work.ts`), and what it is told of that (`prompts.ts`).

import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { LOOKS_MAX, OwnWork } from "../own-work.ts";
import { coordinatorText } from "../prompts.ts";
import { toolName } from "../tool-names.ts";

let own: OwnWork;
beforeEach(() => {
	own = new OwnWork();
});

const main = (call: string, name = "bash") => own.held({ call, name, isMain: true });

it("changes no file, nor does a subagent of its, and is told what to do instead", () => {
	for (const name of ["write", "edit"]) {
		assert.match(main("a", name)!, new RegExp(toolName("start")), name);
		assert.notEqual(main("b", name), undefined, "also when it tries again");
		assert.match(own.held({ call: "c", name, isMain: false })!, /thread/);
	}
});

it("looks a few things up itself; more of it is said to be work, once", () => {
	for (let at = 0; at < LOOKS_MAX; at++) assert.equal(main(`call-${at}`), undefined);
	const why = main("more");
	assert.match(why!, new RegExp(toolName("start")));
	// The same call, asked about again as its session wakes.
	assert.equal(main("more"), why);
	assert.equal(main("call-0"), undefined);
	// It was nearly done, and goes on.
	assert.equal(main("again"), undefined);
	// Each run anew.
	own.ended();
	assert.equal(main("next"), undefined);
});

it("counts neither Roam's own tools nor a subagent's looks", () => {
	for (let at = 0; at < 3 * LOOKS_MAX; at++) {
		assert.equal(main(`own-${at}`, at % 2 === 0 ? toolName("look") : "codemode"), undefined);
		assert.equal(own.held({ call: `sub-${at}`, name: "bash", isMain: false }), undefined);
	}
	assert.equal(main("first"), undefined);
});

it("is told first of all that threads do the work, and shown how one is started", () => {
	const [first] = coordinatorText({ goal: "" }).split("\n\n");
	assert.match(first!, /never do the work yourself/i);
	assert.match(coordinatorText({ goal: "" }), new RegExp(`${toolName("start")}\\(\\{ title: `));
});
