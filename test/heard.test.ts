// Which of the notices a page is given are news to it (`heard.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";
import { hearing } from "../heard.ts";

const one = (id: string, at: number): { readonly id: string; readonly at: EpochMs } => ({ id, at: epochOf(at) });

it("is what came after the page opened, the oldest first and once each", () => {
	const [b, c, d] = [one("b", 2), one("c", 3), one("d", 4)];
	const opened = hearing(undefined, [b]);
	assert.deepEqual(opened.news, []);
	const next = hearing(opened.newest, [d, c, b]);
	assert.deepEqual(next.news, [c, d]);
	assert.deepEqual(hearing(next.newest, [d, c, b]).news, []);
});

it("is nothing older that moves up as others go", () => {
	const opened = hearing(undefined, [one("c", 3), one("b", 2)]);
	assert.deepEqual(hearing(opened.newest, [one("b", 2), one("a", 1)]).news, []);
	// All of it gone, too.
	const none = hearing(opened.newest, []);
	assert.deepEqual(hearing(none.newest, [one("a", 1)]).news, []);
	assert.deepEqual(hearing(none.newest, [one("e", 5)]).news, [one("e", 5)]);
});
