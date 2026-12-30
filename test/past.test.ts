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
const says = (text: string, ...calls: readonly string[]): Entry => ({
	kind: "pi.assistant",
	model: [
		{
			role: "assistant",
			content: [
				{ type: "text", text },
				...calls.map((name) => ({ type: "toolCall", id: name, name, arguments: {} })),
			],
			timestamp: 2,
		},
	],
});
const raised = (request: string): Entry => ({ kind: "pi.things.request", data: { request } });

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
		});
	});

	it("is nothing where nobody wrote anything", async () => {
		assert.deepEqual(await readPast(history({ kind: "x" })), { began: null, asked: [], answer: null, asks: [] });
	});

	it("ends before the entry given: what follows is told by itself", async () => {
		const all = history(mario("One"), says("First."), mario("Two"), says("Second."));
		const { asked, answer } = await readPast(all, 3);
		assert.deepEqual([asked, answer?.text], [[], "First."]);
		assert.equal((await readPast(all, 1)).began, null);
	});

	it("holds the newest of many messages, in order, and of a long one its start", async () => {
		const many = Array.from({ length: 300 }, (_, at) => [mario(`Step ${at}`), says(`Done ${at}.`)]).flat();
		const { began, asked, answer } = await readPast(history(mario("x".repeat(9_000)), ...many));
		assert.deepEqual([began!.text.length, began!.cut], [PART_MAX, true]);
		assert.deepEqual(
			asked.map(({ text }) => text),
			Array.from({ length: ASKED_MAX }, (_, at) => `Step ${300 - ASKED_MAX + at}`),
		);
		assert.equal(answer?.text, "Done 299.");
	});

	it("knows the questions it asked, whether they were answered or not", async () => {
		const { asks } = await readPast(history(mario("Clean up"), raised("r1"), says("Asked.")));
		assert.deepEqual(asks, [{ request: "r1", text: "", cut: true }]);
	});
});
