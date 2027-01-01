// The words the server puts together: a thread's line from its answer, a brief with the person's own words, a report.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { LINE_MAX } from "../contract.ts";
import {
	briefText,
	cut,
	heldText,
	keepEnds,
	lineOf,
	mustBeSeen,
	pastText,
	reportText,
	saidText,
	settledLine,
	wroteLine,
} from "../words.ts";

describe("a thread's line", () => {
	it("is the first line with words, without Markdown's marks", () => {
		assert.equal(lineOf("\n---\n## The **note** is in `tea/`\n\nMore."), "The note is in tea/");
		assert.equal(lineOf("- [green-tea.md](tea/green-tea.md) written"), "green-tea.md written");
		assert.equal(lineOf("2. snake_case_name stays"), "snake_case_name stays");
		assert.equal(lineOf("---\n\n"), "");
	});

	it("takes the next line along after one that only announces it", () => {
		assert.equal(lineOf("The line is:\n\n> Moon over tea\n\nMore."), "The line is: Moon over tea");
		assert.equal(lineOf("Done:"), "Done:");
	});

	it("is cut at its bound, never inside a character", () => {
		assert.equal(lineOf("a".repeat(500)).length, LINE_MAX);
		assert.equal(cut("ab😀cd", 4), "ab…");
	});
});

it("quotes the person's words before the task, which has the last word", () => {
	assert.match(
		briefText("Write it.", "Do not restrict it\nto green"),
		/^A person wrote:\n\n> Do not restrict it\n> to green\n\n[^\n]*nothing more:\n\nWrite it\.$/,
	);
	assert.equal(briefText("Write it.", "  "), "Write it.");
});

describe("a report", () => {
	const TEA = { thread: "s1", name: "Tea" };

	it("names the thread and how its run ended", () => {
		assert.equal(
			reportText({ ...TEA, outcome: "answered", text: " Done. ", said: "", made: [] }),
			'Thread "Tea" (s1) finished a run.\n\nDone.',
		);
		assert.equal(
			reportText({ ...TEA, outcome: "failed", text: "", said: "", made: [] }),
			'Thread "Tea" (s1) failed.',
		);
	});

	it("says that it needs nothing, where its thread did", () => {
		const text = reportText({ ...TEA, outcome: "answered", text: "Done.", said: "", made: [], quiet: true });
		assert.match(
			text,
			/^Thread "Tea" \(s1\) finished a run\.\n\nDone\.\n\n\(It says that this needs nothing of you: /,
		);
	});

	it("doesn't say so of its thread where only people had it work", () => {
		const text = reportText({ ...TEA, outcome: "answered", text: "Done.", said: "- [1] Hi", made: [], quiet: true });
		assert.doesNotMatch(text, /It says/);
		assert.match(text, /\n\n\(You were not woken for this[^\n]*$/);
	});

	it("of what a thread did before says that nothing is to be done, not that its thread said so", () => {
		const text = reportText({ ...TEA, outcome: "joined", text: "Before.", said: "", made: [], quiet: true });
		assert.match(
			text,
			/^Thread "Tea" \(s1\) is new here\.\n\nBefore\.\n\n\(It was said to that thread, never to you[^\n]*__read/,
		);
		assert.match(text, /\n\n\(You were not woken for this[^\n]*$/);
		const woken = reportText({ ...TEA, outcome: "joined", text: "Before.", said: "", made: [] });
		assert.match(woken, /never to you[^\n]*$/);
	});

	it("names what people can open from it", () => {
		const made = [{ thing: "d1" as ThingId, kind: DocumentKind.name, name: "Green tea" }];
		assert.match(
			reportText({ ...TEA, outcome: "answered", text: "Done.", said: "", made }),
			/Done\.\n\n[^\n]*Green tea\.$/,
		);
	});

	it("ends with what people said there, a line each", () => {
		const question = { text: "Which language?", cut: false };
		const said = saidText("", [
			wroteLine({ name: "Ann", text: "In blue", entry: 3, left: 0 }),
			settledLine({ entry: 5, names: ["Badlogic"], question, status: "resolved", answer: "Italian" }),
		]);
		assert.match(
			reportText({ ...TEA, outcome: "answered", text: "Done.", said, made: [] }),
			/recorded it[^\n]*\n- \[3\] Ann wrote: In blue\n- \[5\] Badlogic answered the thread's question "Which language\?": Italian$/,
		);
	});
});

describe("what people said", () => {
	it("says to read the thread first where the question isn't known whole", () => {
		const settled = { entry: 5, names: [], status: "resolved", answer: "Yes" } as const;
		assert.match(
			settledLine({ ...settled, question: undefined }),
			/^- \[5\] A person answered .*before you act on this: read the thread\): Yes$/,
		);
		assert.match(
			settledLine({ ...settled, question: { text: "May I del", cut: true } }),
			/"May I del…" \(not known whole here/,
		);
	});

	it("tells a declined and an unanswered question apart from an answer", () => {
		const question = { text: "Delete it?", cut: false };
		assert.match(
			settledLine({ entry: 5, names: ["Ann"], question, status: "declined", answer: undefined }),
			/^- \[5\] Ann declined/,
		);
		assert.match(
			settledLine({ entry: 5, names: [], question, status: "expired", answer: undefined }),
			/^- \[5\] Nobody answered/,
		);
	});

	it("keeps the start and the end of a message too long to repeat, and says how to read it whole", () => {
		const { text, left } = keepEnds(`${"a".repeat(60)}${"b".repeat(60)}`, 40);
		assert.equal(left, 80);
		assert.match(text, /^a{20}\n\[… 80 characters left out …\]\nb{20}$/);
		assert.match(wroteLine({ name: "Ann", text, entry: 7, left }), /read it whole: \S+__message with `entry: 7`/);
	});

	it("names where to read the oldest of it when it is too much to repeat", () => {
		const line = (entry: number, text: string) => wroteLine({ name: "Ann", text, entry, left: 0 });
		let said = saidText("", [line(7, "Do not publish")]);
		for (let entry = 10; entry < 80; entry += 1) said = saidText(said, [line(entry, "tea ".repeat(500))]);
		assert.ok(said.length < 101_000);
		assert.match(
			said,
			/^- \(Left out here, the oldest: \S+__read with `after: 6` before you act on this\.\)\n- \[\d+\] Ann/,
		);
		assert.match(said, /\n- \[79\] Ann wrote/);
	});
});

it("says in one message what could not start, a new thread by its title and a told one by its name and id", () => {
	const text = heldText([
		{ id: "q1", title: "Green tea", thread: "", name: "", why: "no machine" },
		{ id: "q3", title: "White tea", thread: "t3", name: "White", why: "no worker" },
		{ id: "q2", title: "", thread: "t2", name: "Black tea", why: "it ended" },
	]);
	assert.match(text, /^- "Green tea" could not start, .*q1\): no machine$/m);
	// It is there: another start would make a second one.
	assert.match(
		text,
		/^- Thread "White" \(t3\) was made but could not take its brief yet \(queue id q3\): no worker$/m,
	);
	assert.match(text, /^- What you told thread "Black tea" \(t2\) could not start, .*q2\): it ended$/m);
});

it("lets people's own scripts and emoji by, not what they can't see", () => {
	for (const text of [
		"\u2764\u200d\u{1f525} \u{1f3f3}\u200d\u{1f308} \u{1f525}\ufe0f",
		"Status:\n\u2705\n\u2705\n\u2705\n\u2705\nDone",
		"\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
		"\u0915\u094d\u200d\u0937",
		"1\ufe0f\u20e3 #\ufe0f\u20e3",
		"\u{1f469}\u{1f3fd}\u200d\u{1f4bb}",
		"\u2764\ufe0f\u200d\u{1f525}",
	])
		assert.doesNotThrow(() => mustBeSeen(text), JSON.stringify(text));
	for (const text of [
		"pa\u200cy",
		"\u0645\u200c\u200c\u06cc",
		"\u0645\u200c x",
		"1\ufe0f",
		"\u{1f3fd}\u200d",
		"\u{1f3f4}\u{e0067}",
	])
		assert.throws(() => mustBeSeen(text), /can't see/, JSON.stringify(text));
});

describe("what was done in a thread before", () => {
	const said = (entry: number, by: string, text: string) => ({ entry, by, text, cut: false });

	it("quotes what it began with, what people wrote since and its newest answer", () => {
		const text = pastText({
			began: said(1, "person Mario", "Compare\nthe shops"),
			asked: [said(4, "person Mario", "Add prices"), { ...said(8, "person Ana", "And"), cut: true }],
			answer: said(9, "the thread", "Prices are in."),
		});
		assert.match(text, /\[1\] person Mario:\n\n> Compare\n> the shops\n/);
		assert.match(text, /- \[4\] person Mario: Add prices\n- \[8\] person Ana: And \(only its start\)\n/);
		assert.match(text, /\[9\]:\n\n> Prices are in\.$/);
	});

	it("leaves out what there is nothing of, and says so where nothing can be read", () => {
		const text = pastText({ began: said(1, "person Mario", "Hi"), asked: [], answer: null });
		assert.doesNotMatch(text, /answer|since/);
		assert.match(pastText(undefined), /can't be read now\.$/);
	});
});
