// What a run came to, read as it ends (`run-end.ts`), over a conversation made up here: Roam may record a question a
// moment after the run that asked it, so it is known from the call's own answer.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { runEnded } from "../run-end.ts";
import { toolName } from "../tool-names.ts";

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
		const ended = await runEnded(end, conversation(run), QUESTIONS, context);
		assert.deepEqual(ended?.asks, [{ request: "r1", text: "Keep it? [Yes / No]", cut: false }]);
		assert.deepEqual([ended?.text, ended?.calls, ended?.first], ["Asked.", 1, 1]);
		const plain = { ...end, first: 3 } as unknown as End;
		assert.equal((await runEnded(plain, conversation(run), QUESTIONS, context))?.calls, 0);
	});

	it("names it once where it is recorded", async () => {
		const recorded = [input, calling, { ...raised, id: 3 }, { ...answer, id: 4 }];
		const ended = await runEnded({ ...end, last: 4 } as unknown as End, conversation(recorded), QUESTIONS, context);
		assert.deepEqual(
			ended?.asks.map(({ request }) => request),
			["r1"],
		);
	});

	describe("needs nothing", () => {
		const QUIET = toolName("quiet");
		type Part = Omit<Entry, "id">;
		/** One turn of the model's that calls `names`, each with its result. */
		const calls = (...names: readonly string[]): Part => ({
			kind: "pi.assistant",
			model: [
				{
					role: "assistant",
					content: names.map((name, at) => ({ type: "toolCall", id: `call-${at}`, name, arguments: {} })),
					timestamp: 2,
				},
			],
		});
		/** What came of a call; a script's own calls are `names`. */
		const result = (names?: readonly string[], isError = false): Part => {
			const details = names && { calls: names.map((name, id) => ({ id, name, args: "{}", status: "ok" })) };
			const said = {
				role: "toolResult",
				toolCallId: "call-0",
				toolName: "code",
				content: [],
				isError,
				timestamp: 3,
			};
			return { kind: "pi.tool_result", model: [{ ...said, ...(details && { details }) }] };
		};
		const said = { ...answer.model[0]!, content: [{ type: "text", text: "All done." }] };
		const done: Part = { kind: "pi.assistant", model: [said] };
		const isQuiet = async (...parts: readonly Part[]) => {
			const all = [input, ...parts].map((entry, at) => ({ ...entry, id: at + 1 }));
			const whole = { kind: "answered", first: 1, last: all.length } as unknown as End;
			return (await runEnded(whole, conversation(all), QUESTIONS, context))?.quiet;
		};

		it("where the thread said so last, itself or in a script", async () => {
			assert.equal(await isQuiet(calls(QUIET), result(), done), true);
			assert.equal(await isQuiet(calls("codemode"), result([QUIET]), done), true);
			assert.equal(await isQuiet(calls("bash"), result(), calls(QUIET), result(), done), true);
		});

		it("but not where it didn't, did more or was told more", async () => {
			assert.equal(await isQuiet(done), false);
			assert.equal(await isQuiet(calls("bash"), result(), done), false);
			assert.equal(await isQuiet(calls(QUIET), result(), calls("bash"), result(), done), false);
			assert.equal(await isQuiet(calls(QUIET), result(), input, done), false);
		});

		it("nor where it didn't know yet what came of a call beside it", async () => {
			assert.equal(await isQuiet(calls(QUIET, "bash"), result(), result(), done), false);
			// One that Roam refused before it began is listed, too.
			assert.equal(await isQuiet(calls("codemode"), result(["bash", QUIET]), done), false);
			assert.equal(await isQuiet(calls("codemode"), result([QUIET, "bash"]), done), false);
		});

		it("nor where something went wrong or its words aren't all there", async () => {
			assert.equal(await isQuiet(calls(QUIET), result(undefined, true), done), false);
			assert.equal(await isQuiet(calls("codemode"), result([QUIET], true), done), false);
			assert.equal(
				await isQuiet(calls(QUIET), result(), { ...done, model: [{ ...said, stopReason: "length" }] }),
				false,
			);
			assert.equal(await isQuiet(calls(QUIET), result(), { ...done, model: [{ ...said, content: [] }] }), false);
		});
	});

	it("takes none of another run's or a subagent's, and none that Roam refused", async () => {
		const others = new Map([
			["call-2/c1", { args: ARGS, request: "r2" }],
			["call-3", { args: ARGS, request: "r3" }],
			[`${CALL}/c2`, { args: ARGS }],
		]);
		assert.deepEqual((await runEnded(end, conversation(run), others, context))?.asks, []);
	});
});
