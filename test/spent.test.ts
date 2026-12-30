// What sessions spent, summed and in words (`spent.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { costText, lookOfSpent, NOTHING_SPENT, spentIn, sumOf, tokensText, withSpent } from "../spent.ts";

const usage = (input: number, output: number, cacheRead: number, cacheWrite: number, total: number) => ({
	input,
	output,
	cacheRead,
	cacheWrite,
	cost: { total },
});

it("sums what a session spent, on models and in tools", () => {
	const models = { "a/one": usage(10, 5, 100, 20, 0.1), "b/two": usage(1, 1, 0, 0, 0.000_001_4) };
	assert.deepEqual(spentIn({ models, tools: { draw: usage(2, 3, 0, 0, 0.2) } }), {
		cost: 300_001,
		input: 133,
		output: 9,
	});
	assert.deepEqual(spentIn({ models: {}, tools: {} }), NOTHING_SPENT);
});

it("adds up several, and takes one off others", () => {
	const one = { cost: 1, input: 2, output: 3 };
	assert.deepEqual(sumOf([one, one, NOTHING_SPENT]), { cost: 2, input: 4, output: 6 });
	assert.deepEqual(withSpent({ cost: 5, input: 1, output: 3 }, one, "off"), { cost: 4, input: 0, output: 0 });
});

it("tells agents dollars", () => {
	assert.deepEqual(lookOfSpent({ cost: 1_234_567, input: 5, output: 6 }), { cost: 1.2346, read: 5, written: 6 });
});

it("says money and tokens as people read them", () => {
	assert.deepEqual(
		[0, 1, 9_999, 10_000, 12_404_000, 99_994_000, 99_996_000, 1_234_567_000].map((cost) => costText(cost)),
		["$0.00", "<$0.01", "<$0.01", "$0.01", "$12.40", "$99.99", "$100", "$1,235"],
	);
	assert.deepEqual(
		[0, 999, 1_234, 1_250_000].map((tokens) => tokensText(tokens)),
		["0", "999", "1.2K", "1.3M"],
	);
});
