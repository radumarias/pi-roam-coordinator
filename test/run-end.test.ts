// What a run came to, read as it ends (`run-end.ts`), over a conversation made up here: Roam may record a question a
// moment after the run that asked it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { runEnded } from "../run-end.ts";

type End = Parameters<typeof runEnded>[0];
type Api = Parameters<typeof runEnded>[1];
type Entry = { readonly id: number; readonly kind: string; readonly model?: unknown[]; readonly data?: unknown };

const CALL = "call-1";
const ASKED = `${CALL}/c1`;
const QUESTIONS = new Map([[ASKED, JSON.stringify({ question: "Keep it?", choices: ["Yes", "No"] })]]);

const input = { id: 1, kind: "pi.user", model: [{ role: "user", content: "Clean up", timestamp: 1 }] };
const calling = {
	id: 2,
	kind: "pi.assistant",
	model: [{ role: "assistant", content: [{ type: "toolCall", id: CALL, name: "code", arguments: {} }], timestamp: 2 }],
};
const answer = {
	id: 3,
	kind: "pi.assistant",
	model: [{ role: "assistant", content: [{ type: "text", text: "Asked." }], timestamp: 3 }],
};
const raised = { id: 4, kind: "pi.things.request", data: { request: "r1", toolCall: ASKED } };

/** A conversation that shows, at its nth read, what `reads` has there, and later its last; counts the reads. */
function conversation(...reads: readonly (readonly Entry[])[]) {
	const seen = { reads: 0 };
	type Query = { readonly minEntryId?: number; readonly maxEntryId?: number; readonly order?: string };
	const entries = async ({ minEntryId = 0, maxEntryId = Number.POSITIVE_INFINITY, order }: Query, limit: number) => {
		const now = reads[Math.min(seen.reads++, reads.length - 1)]!;
		const items = now.filter(({ id }) => id >= minEntryId && id <= maxEntryId);
		return { items: (order === "descending" ? items.toReversed() : items).slice(0, limit) };
	};
	// Cast: all that reading a run takes of it.
	return { api: { entries } as unknown as Api, seen };
}

// Cast: entries' ids are their numbers.
const end = { kind: "answered", first: 1, last: 3 } as unknown as End;
const run = [input, calling, answer];

describe("a run's end", () => {
	it("knows the question it asked, recorded only after its last words", async () => {
		const { api } = conversation(run, run, run, [...run, raised]);
		const ended = await runEnded(end, api, QUESTIONS, context);
		assert.deepEqual(ended?.asks, [{ request: "r1", text: "Keep it? [Yes / No]", cut: false }]);
		assert.equal(ended?.text, "Asked.");
		assert.equal(ended?.run, 3);
	});

	it("takes nothing else that came after it", async () => {
		const next = { id: 5, kind: "pi.user", model: [{ role: "user", content: "And then?", timestamp: 5 }] };
		const other = { id: 6, kind: "pi.things.request", data: { request: "r2", toolCall: "call-2" } };
		const { api } = conversation([...run, raised, next, other]);
		const ended = await runEnded(end, api, QUESTIONS, context);
		assert.deepEqual(
			ended?.asks.map(({ request }) => request),
			["r1"],
		);
		assert.deepEqual(ended?.said, []);
	});

	it("doesn't wait where it asked nothing, or the question is there", async () => {
		const quiet = conversation(run);
		await runEnded(end, quiet.api, new Map(), context);
		const there = conversation([input, calling, { ...raised, id: 3 }, { ...answer, id: 4 }]);
		const ended = await runEnded({ ...end, last: 4 } as unknown as End, there.api, QUESTIONS, context);
		assert.equal(ended?.asks.length, 1);
		assert.ok(there.seen.reads <= quiet.seen.reads + 1, `${there.seen.reads} reads, ${quiet.seen.reads} without`);
	});

	it("goes on without a question that is never recorded: Roam refused it", async () => {
		const { api } = conversation(run);
		const ended = await runEnded(end, api, QUESTIONS, context);
		assert.deepEqual(ended?.asks, []);
		assert.equal(ended?.text, "Asked.");
	});
});
