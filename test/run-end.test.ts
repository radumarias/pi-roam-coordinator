// What a run came to, read as it ends (`run-end.ts`), over a conversation made up here: Roam may record a question a
// moment after the run that asked it, so it is known from the call's own answer.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { QuietCall, runEnded } from "../run-end.ts";

type End = Parameters<typeof runEnded>[0];
type Api = Parameters<typeof runEnded>[1];
type Entry = { readonly id: number; readonly kind: string; readonly model?: unknown[]; readonly data?: unknown };

const CALL = "call-1";
const ASKED = `${CALL}/c1`;
const ARGS = JSON.stringify({ question: "Keep it?", choices: ["Yes", "No"] });
const QUESTIONS = new Map([[ASKED, { args: ARGS, request: "r1" }]]);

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

/** A conversation of `all`. */
function conversation(all: readonly Entry[]): Api {
	type Query = { readonly minEntryId?: number; readonly maxEntryId?: number; readonly order?: string };
	const entries = async ({ minEntryId = 0, maxEntryId = Number.POSITIVE_INFINITY, order }: Query, limit: number) => {
		const items = all.filter(({ id }) => id >= minEntryId && id <= maxEntryId);
		return { items: (order === "descending" ? items.toReversed() : items).slice(0, limit) };
	};
	// Cast: all that reading a run takes of it.
	return { entries } as unknown as Api;
}

// Cast: entries' ids are their numbers.
const end = { kind: "answered", first: 1, last: 3 } as unknown as End;
const run = [input, calling, answer];

describe("a run's end", () => {
	it("knows the question it asked, not recorded yet", async () => {
		const ended = await runEnded(end, conversation(run), QUESTIONS, undefined, context);
		assert.deepEqual(ended?.asks, [{ request: "r1", text: "Keep it? [Yes / No]", cut: false }]);
		assert.equal(ended?.text, "Asked.");
	});

	it("names it once where it is recorded", async () => {
		const recorded = [input, calling, { ...raised, id: 3 }, { ...answer, id: 4 }];
		const ended = await runEnded(
			{ ...end, last: 4 } as unknown as End,
			conversation(recorded),
			QUESTIONS,
			undefined,
			context,
		);
		assert.deepEqual(
			ended?.asks.map(({ request }) => request),
			["r1"],
		);
	});

	it("needs nothing where the thread said so, unless it was told more since", async () => {
		const result = {
			kind: "pi.tool_result",
			model: [{ role: "toolResult", toolCallId: CALL, toolName: "code", content: [], isError: false, timestamp: 3 }],
		};
		const quiet = async (entries: readonly Omit<Entry, "id">[], call = ASKED) => {
			const all = entries.map((entry, at) => ({ ...entry, id: at + 1 }));
			const whole = { kind: "answered", first: 1, last: all.length } as unknown as End;
			return (await runEnded(whole, conversation(all), QUESTIONS, call, context))?.quiet;
		};
		assert.equal(await quiet([input, calling, result, answer]), true);
		assert.equal(await quiet([input, calling, result, answer], ""), false);
		assert.equal(await quiet([input, calling, result, input, answer]), false);
		// Something went wrong, or it isn't all there.
		const failed = { ...result, model: [{ ...result.model[0], isError: true }] };
		assert.equal(await quiet([input, calling, failed, answer]), false);
		const cut = { ...answer, model: [{ ...answer.model[0], stopReason: "length" }] };
		assert.equal(await quiet([input, calling, result, cut]), false);
		const empty = { ...answer, model: [{ ...answer.model[0], content: [] }] };
		assert.equal(await quiet([input, calling, result, empty]), false);
		// Said in another run, before another call, or beside one whose end it didn't know.
		assert.equal(await quiet([input, answer]), false);
		const other = (...ids: readonly string[]) => {
			const content = ids.map((id) => ({ type: "toolCall", id, name: "code", arguments: {} }));
			return { ...calling, model: [{ role: "assistant", content, timestamp: 2 }] };
		};
		assert.equal(await quiet([input, calling, result, other("call-2"), result, answer]), false);
		assert.equal(await quiet([input, other(CALL, "call-2"), result, result, answer]), false);
	});

	it("takes none of another run's or a subagent's, and none that Roam refused", async () => {
		const others = new Map([
			["call-2/c1", { args: ARGS, request: "r2" }],
			["call-3", { args: ARGS, request: "r3" }],
			[`${CALL}/c2`, { args: ARGS }],
		]);
		assert.deepEqual((await runEnded(end, conversation(run), others, undefined, context))?.asks, []);
	});
});

it("takes only a call that is alone in its script for one that nothing is needed", () => {
	const quiet = new QuietCall("quiet");
	const calls = (...all: readonly (readonly [string, string])[]) => {
		for (const [id, name] of all) quiet.sees({ id, name });
		return quiet.latest;
	};
	assert.equal(calls(["a", "codemode"], ["a/c1", "quiet"]), "a/c1");
	assert.equal(calls(["b", "codemode"], ["b/c1", "bash"], ["b/c2", "quiet"]), undefined);
	assert.equal(calls(["c", "codemode"], ["c/c1", "quiet"], ["c/c2", "bash"]), undefined);
	assert.equal(calls(["d", "quiet"]), "d");
	assert.equal(calls(["e", "codemode"], ["e/c1", "quiet"]), "e/c1");
});
