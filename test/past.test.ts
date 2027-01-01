// What was done in a session before it became a thread (`past.ts`), read over a conversation made up here.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { ASKED_MAX, type History, PART_MAX, readPast } from "../past.ts";

type Entry = { readonly kind: string; readonly model?: unknown[]; readonly data?: unknown };

const by = (kind: "person" | "plugin", name: string, text: string): Entry => ({
	kind: "pi.harness.input",
	data: { author: { kind, person: name, plugin: name, name } },
	model: [{ role: "user", content: text, timestamp: 1 }],
});
const mario = (text: string) => by("person", "Mario", text);
const says = (text: string, ...calls: readonly string[]) =>
	ended(calls.length > 0 ? "toolUse" : "stop", text, ...calls);
const ended = (stopReason: string, text: string, ...calls: readonly string[]): Entry => ({
	kind: "pi.assistant",
	model: [
		{
			role: "assistant",
			content: [
				{ type: "text", text },
				...calls.map((name) => ({ type: "toolCall", id: name, name, arguments: {} })),
			],
			stopReason,
			timestamp: 2,
		},
	],
});
const raised = (request: string): Entry => ({ kind: "pi.things.request", data: { request } });
const settled = (request: string): Entry => ({ kind: "pi.things.reply", data: { request, status: "resolved" } });

/** The conversation of `all`, its entries numbered from 1 on. */
function history(...all: readonly Entry[]): History {
	// Cast: all that reading takes of an entry.
	const entries = all.map((entry, at) => ({ ...entry, id: at + 1 })) as unknown as EntryRecord[];
	return {
		from: async (first, limit) => entries.filter(({ id }) => id >= first).slice(0, limit),
		back: async (last, limit) =>
			entries
				.filter(({ id }) => id <= last)
				.toReversed()
				.slice(0, limit),
		whole: () => undefined,
	};
}

describe("what was done before", () => {
	it("is what it began with, what people wrote since, and its newest answer", async () => {
		const past = await readPast(
			history(
				mario("Compare the shops"),
				says("I look.", "bash"),
				says("Three shops."),
				mario("Add prices"),
				says("Prices are in."),
				by("plugin", "App", "Try again"),
				says("Now I", "bash"),
			),
		);
		assert.deepEqual(past, {
			began: { entry: 1, by: "person Mario", text: "Compare the shops", cut: false },
			asked: [{ entry: 4, by: "person Mario", text: "Add prices", cut: false }],
			answer: { entry: 5, by: "the thread", text: "Prices are in.", cut: false },
			asks: [],
			last: 7,
		});
	});

	it("is nothing where nobody wrote anything", async () => {
		assert.equal(await readPast(history({ kind: "x" })), null);
	});

	it("begins with what came without words, too, such as an image", async () => {
		const past = await readPast(history(mario(""), says("A teapot.")));
		assert.match(past!.began.text, /^\(without words/);
		assert.deepEqual([past?.began.by, past?.answer?.text], ["person Mario", "A teapot."]);
	});

	it("ends before the entry given: what follows is told by itself", async () => {
		const all = history(mario("One"), says("First."), mario("Two"), says("Second."));
		const past = await readPast(all, 3);
		assert.deepEqual([past?.asked, past?.answer?.text, past?.last], [[], "First.", 2]);
		assert.equal(await readPast(all, 1), null);
	});

	it("holds the newest of many messages, in order, and of a long one its start", async () => {
		const many = Array.from({ length: 300 }, (_, at) => [mario(`Step ${at}`), says(`Done ${at}.`)]).flat();
		const { began, asked, answer } = (await readPast(history(mario("x".repeat(9_000)), ...many)))!;
		assert.deepEqual([began.text.length, began.cut], [PART_MAX, true]);
		assert.deepEqual(
			asked.map(({ text }) => text),
			Array.from({ length: ASKED_MAX }, (_, at) => `Step ${300 - ASKED_MAX + at}`),
		);
		assert.equal(answer?.text, "Done 299.");
	});

	it("takes no words that were cut off for an answer", async () => {
		const all = history(mario("One"), says("First."), mario("Two"), ended("aborted", "I will now"));
		assert.equal((await readPast(all))?.answer?.text, "First.");
	});

	it("knows the questions it asked that nobody answered yet", async () => {
		const all = [mario("Clean up"), raised("r1"), says("Asked."), settled("r1"), raised("r2")];
		const asked = async (until?: number) => (await readPast(history(...all), until))?.asks;
		assert.deepEqual(await asked(), [{ request: "r2", text: "", cut: true }]);
		assert.deepEqual(await asked(4), [{ request: "r1", text: "", cut: true }]);
	});
});
