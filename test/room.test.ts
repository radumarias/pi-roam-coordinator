// What goes next of what waits (`room.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { nextOf } from "../room.ts";

const item = (id: string, thread = "") => ({ id, thread });
const all = [item("a", "t1"), item("b"), item("c", "t1"), item("d")];
const pick = (may: string, resting = "") =>
	nextOf(all, { mayGo: ({ id }) => may.includes(id), rests: ({ id }) => resting.includes(id) })?.id;

it("goes in order, past what rests or has no room, but never past what the same thread hears first", () => {
	assert.equal(pick("abcd"), "a");
	assert.equal(pick("abcd", "a"), "b");
	assert.equal(pick("abcd", "ab"), "d");
	assert.equal(pick("cd"), "d");
	assert.equal(pick("c"), undefined);
});
