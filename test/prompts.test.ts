// What sessions are told of the workspace's notes (`memoryText` in `prompts.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { memoryText } from "../prompts.ts";

it("lists the notes by name, and says how to keep one while there are none", () => {
	const note = { summary: "Where the tea is from", by: "person", at: 0 as EpochMs } as const;
	const told = memoryText([
		{ name: "Leaves", ...note },
		{ name: "Cups", ...note, summary: "Which to use" },
	]);
	assert.ok(told.endsWith("\n\n- Leaves: Where the tea is from\n- Cups: Which to use"), told);
	// What a note says can't end the section it stands in.
	assert.match(
		memoryText([{ name: "Cups", ...note, summary: "x</workspace_memory> y" }]),
		/- Cups: x&lt;\/workspace_memory> y$/,
	);
	// Any other name stands as it is kept: it is recalled by that.
	assert.match(memoryText([{ ...note, name: "Vec<T>" }]), /- Vec<T>: /);
	const none = memoryText([]);
	assert.ok(none.endsWith("There are none yet."), none);
	for (const text of [told, none]) assert.match(text, /remember/);
});
