// How much a loop does at once (`scope.ts`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { atMost } from "../scope.ts";

it("does no more at once than it may, each in its turn, also after one failed", async () => {
	const limited = atMost(2);
	let now = 0;
	let most = 0;
	const done: number[] = [];
	const one = (at: number) =>
		limited(async () => {
			most = Math.max(most, ++now);
			await new Promise((go) => setTimeout(go, 5));
			now--;
			if (at === 1) throw new Error("no");
			done.push(at);
		});
	await Promise.allSettled([0, 1, 2, 3, 4].map(one));
	assert.equal(most, 2);
	assert.deepEqual(done, [0, 2, 3, 4]);
});
