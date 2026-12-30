// What sessions spent, summed and in words (`spent.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { costText, NOTHING_SPENT, spentIn, sumOf, tokensText } from "../spent.ts";

const usage = (input: number, output: number, cacheRead: number, cacheWrite: number, total: number) => ({
	input,
	output,
	cacheRead,
	cacheWrite,
	cost: { total },
});

it("sums what every conversation of a session spent, on models and in tools", () => {
	const main = { models: { "a/one": usage(10, 5, 100, 20, 0.1), "b/two": usage(1, 1, 0, 0, 0.000_001_4) }, tools: {} };
	const helper = { models: {}, tools: { "a/one": usage(2, 3, 0, 0, 0.2) } };
	assert.deepEqual(spentIn([main, undefined, helper]), { cost: 300_001, input: 133, cached: 100, output: 9 });
	assert.deepEqual(spentIn([]), NOTHING_SPENT);
});

it("adds up several", () => {
	const one = { cost: 1, input: 2, cached: 1, output: 3 };
	assert.deepEqual(sumOf([one, one, NOTHING_SPENT]), { cost: 2, input: 4, cached: 2, output: 6 });
});

it("says money and tokens as people read them", () => {
	assert.deepEqual(
		[0, 1, 9_999, 10_000, 12_404_000, 99_994_000, 99_996_000, 1_234_567_000].map((cost) => costText(cost, "en-US")),
		["$0.00", "<$0.01", "<$0.01", "$0.01", "$12.40", "$99.99", "$100", "$1,235"],
	);
	assert.deepEqual(
		[0, 999, 1_234, 1_250_000].map((tokens) => tokensText(tokens, "en-US")),
		["0", "999", "1.2K", "1.3M"],
	);
});
