// The words the server puts together: the line a thread shows from an answer, a thread's first input, and a thread's
// report to the coordinator with what people said in it. Pure functions; English where the agents read them.

import { type EpochMs, epochOf, invalid } from "@earendil-works/pi-roam/v1";
import { LINE_MAX, type Made, type Outcome, type ThreadMessage } from "./contract.ts";
import type { Past } from "./past.ts";
import type { Question, Said } from "./run.ts";
import { toolName } from "./tool-names.ts";

/** `text`, such as a name or what something is for, in one line. */
export const inOneLine = (text: string) => text.trim().replace(/\s+/g, " ");

/** Emoji, each whole, and the signs in those written in a shorter way: anywhere else nobody sees such signs. */
const EMOJI =
	/\p{RGI_Emoji}|(?<=\p{Extended_Pictographic})\ufe0f|(?<=\p{Extended_Pictographic}|\ufe0f)\u200d(?=\p{Extended_Pictographic})/gv;

/** A letter of a script whose words are written with joiners between letters, such as Persian or Hindi. */
const JOINED = [
	"Arab",
	"Beng",
	"Deva",
	"Gujr",
	"Guru",
	"Khmr",
	"Knda",
	"Mlym",
	"Mymr",
	"Orya",
	"Sinh",
	"Syrc",
	"Taml",
	"Telu",
]
	.map((script) => `\\p{Script=${script}}`)
	.join("");

/** The signs that join such letters or keep them apart. */
const JOINERS = new RegExp(`(?<=[${JOINED}])[\\u200c\\u200d](?=[${JOINED}])`, "gu");

/**
 * What someone who reads a text doesn't see, or not where it stands: characters that show nothing or only steer others,
 * and gaps of many lines or spaces.
 */
const UNSEEN = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|\n(?:[^\S\n]*\n){4}|[^\S\n]{100}/u;

/** Whether someone who reads `text` sees all of it. */
const isSeen = (text: string) => !UNSEEN.test(text.replaceAll(EMOJI, "x").replaceAll(JOINERS, ""));

/** Refuses `texts` that people are to read whole before they agree, where they can't see all of them. */
export function mustBeSeen(...texts: readonly string[]): void {
	if (!texts.every(isSeen))
		throw invalid(
			"args",
			"coordinator: people can't see all of that: leave out characters that show nothing and long gaps",
		);
}

/**
 * The line a thread shows of `text`: its first line with words, without Markdown's marks, cut at `LINE_MAX`. One that
 * only announces the next ("The line is:") takes it along, so it never stops where the news begins.
 */
export function lineOf(text: string): string {
	let line = "";
	for (const raw of text.split("\n")) {
		const words = wordsOf(raw);
		if (!/[\p{L}\p{N}]/u.test(words)) continue;
		line = line === "" ? words : `${line} ${words}`;
		if (!line.endsWith(":")) break;
	}
	return cut(line, LINE_MAX);
}

/** One line of Markdown as plain words. */
function wordsOf(raw: string): string {
	return (
		raw
			.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*|```.*$)/, "")
			.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/[*`]{1,3}(\S(?:.*?\S)?)[*`]{1,3}/g, "$1")
			// Underscores only around words: inside one they are its own.
			.replace(/(?<![\p{L}\p{N}_])_{1,2}(\S(?:.*?\S)?)_{1,2}(?![\p{L}\p{N}_])/gu, "$1")
			.trim()
	);
}

/**
 * What a new thread reads first: the person's own words, where the coordinator passed them on, and then its task, which
 * has the last word: a message may have held other threads' work too.
 */
export function briefText(brief: string, words: string | undefined): string {
	if (words === undefined || words.trim() === "") return brief;
	return `A person wrote:\n\n${linesQuoted(words.trim())}\n\nOther threads do whatever else is in that. Your task is this and nothing more:\n\n${brief}`;
}

/** `text` as a quotation, each of its lines marked. */
const linesQuoted = (text: string) => `> ${text.split("\n").join("\n> ")}`;

const HOW: Readonly<Record<Outcome, string>> = {
	answered: "finished a run",
	failed: "failed",
	stopped: "was stopped",
	missed: "did something unseen",
	joined: "is new here",
};

/** What stands under a report the coordinator wasn't woken for: its thread said so, people had
 * that thread at work, or it tells of before. */
const THREAD_QUIET = "(It says that this needs nothing of you: you were not woken, and nobody waits for a word on it.)";
const PEOPLE_QUIET = "(You were not woken for this: people had it do that.)";
const JOINED_QUIET = "(You were not woken for this, and nothing is to be done: it is for you to know.)";

/** What stands under a report of before, woken for it or not. */
const JOINED_READ =
	`(It was said to that thread, never to you. ${toolName("read")} has all of it, ${toolName("message")} one message ` +
	"whole.)";

/** What the coordinator reads when a thread ended a run: how, its answer, and what people said in it meanwhile. */
export function reportText(report: {
	readonly thread: string;
	readonly name: string;
	readonly outcome: Outcome;
	readonly text: string;
	readonly said: string;
	readonly made: readonly Made[];
	readonly quiet?: boolean;
}): string {
	const { thread, name, outcome, text, said, made, quiet } = report;
	const how = HOW[outcome];
	const answer = text.trim() === "" ? "" : `\n\n${text.trim()}`;
	const people =
		said === ""
			? ""
			: `\n\nWhat people said in this thread, as the app recorded it (it counts as if they had said it to you):\n${said}`;
	const things =
		made.length === 0 ? "" : `\n\nIts report shows people links to: ${made.map((thing) => thing.name).join(", ")}.`;
	const isJoined = outcome === "joined";
	const before = isJoined ? `\n\n${JOINED_READ}` : "";
	// One with people's words in it is never the thread's own to call off.
	const why = isJoined ? JOINED_QUIET : said === "" ? THREAD_QUIET : PEOPLE_QUIET;
	const nothing = quiet === true ? `\n\n${why}` : "";
	return `Thread "${name}" (${thread}) ${how}.${answer}${things}${people}${before}${nothing}`;
}

/** The most kept of what people said in a thread between two reports. */
const SAID_TOTAL = 100_000;

/**
 * Adds `lines` to what people said before, a line each, named by its entry (`[12]`). When it is too much the oldest go,
 * and a line in their place says where to read them.
 */
export function saidText(before: string, lines: readonly string[]): string {
	const all = [before, ...lines].filter((line) => line !== "").join("\n");
	if (all.length <= SAID_TOTAL) return all;
	const oldest = Number(/^- \[(\d+)\]/m.exec(all)?.[1] ?? 1);
	const from = Number(/^- \(Left out[^\n]*`after: (\d+)`/.exec(all)?.[1] ?? oldest - 1);
	const kept = all.slice(all.indexOf("\n- [", all.length - SAID_TOTAL) + 1);
	return `- (Left out here, the oldest: ${toolName("read")} with \`after: ${from}\` before you act on this.)\n${kept}`;
}

/** A message a person wrote in a thread, as a line; one too long to repeat says how to read the rest. */
export function wroteLine({ name, text, entry, left }: Omit<Extract<Said, { kind: "wrote" }>, "kind">): string {
	const rest =
		left === 0 ? "" : `\n  (Before you act on it, read it whole: ${toolName("message")} with \`entry: ${entry}\`.)`;
	return `- [${entry}] ${name} wrote: ${text}${rest}`;
}

/** What a report says of something that happened unseen: when, and where to read it. */
export function missedText({
	after,
	from,
	to,
}: {
	readonly after: number;
	readonly from: EpochMs;
	readonly to: EpochMs;
}) {
	const since = from <= BEFORE_ALL ? `until ${timeText(to)}` : `between ${timeText(from)} and ${timeText(to)}`;
	const where = after < 0 ? "" : ` with \`after: ${after}\``;
	return (
		`What happened in this thread ${since} didn't reach you: the app was off, or the thread was somewhere else. ` +
		`Before you act on it, or say how it stands, read it: ${toolName("read")}${where}.`
	);
}

/**
 * What the coordinator hears of what was done in a session before it became a thread here; `past` left out where that
 * can't be read now.
 */
export function pastText(past: Pick<Past, "began" | "asked" | "answer"> | undefined): string {
	if (past === undefined)
		return "This session worked before it was a thread here. What was done in it can't be read now.";
	const { began, asked, answer } = past;
	const parts = [
		"What was done in this session before it was a thread here, in short.",
		`It began with [${began.entry}] ${began.by}:`,
		quote(began),
		...(asked.length === 0
			? []
			: ["What people wrote there since, the newest last:", asked.map(lineOfPast).join("\n")]),
		...(answer === null ? [] : [`Its newest answer [${answer.entry}]:`, quote(answer)]),
	];
	return parts.join("\n\n");
}

const START = " (only its start)";

/** A message of the past, each of its lines marked as quoted. */
const quote = ({ text, cut }: ThreadMessage) => `${linesQuoted(text)}${cut ? `\n\n${START.trim()}` : ""}`;

/** How much of a message a line of the past holds. */
const PAST_LINE_MAX = 500;

function lineOfPast({ entry, by, text, cut: isCut }: ThreadMessage): string {
	const whole = inOneLine(text);
	const line = cut(whole, PAST_LINE_MAX);
	return `- [${entry}] ${by}: ${line}${isCut || line !== whole ? START : ""}`;
}

/** How a session takes up again what it was stopped in. */
export const GO_ON_FROM_THERE =
	"See what is done already, then go on where you were, unless people told you otherwise since.";

/** What a session hears that is tried again after a usage limit. */
export const LIMIT_GO_ON = `Your last run ended at your model's usage limit, which may have reset by now. ${GO_ON_FROM_THERE}`;

/** What is said of a run that ended at a usage limit and is tried again `at` then, `isKnown` when that resets. */
export function limitedText({
	at,
	isKnown,
	why,
}: {
	readonly at: EpochMs;
	readonly isKnown: boolean;
	readonly why: string;
}): string {
	const how = isKnown ? "when that resets" : "to see whether that has reset";
	// The time by itself: the first line stands in the list, where it would be past after the next try.
	return `It reached its model's usage limit.\n\nIt goes on by itself at ${timeText(at)}, ${how}: nothing is needed.\n\n${why}`;
}

/** Up to when a thread was seen that just began. */
export const BEFORE_ALL: EpochMs = epochOf(1);

function timeText(at: EpochMs): string {
	return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A question's words, `cut` when only their start; `entry`: the message that has the whole. */
type Quotable = Pick<Question, "text" | "cut"> & { readonly entry?: number };

/** A question in quotes; one not known whole says where to read it. */
export function quoted(question: Quotable | undefined): string {
	if (question !== undefined && !question.cut) return `"${question.text}"`;
	const where =
		question?.entry === undefined ? "read the thread" : `${toolName("message")} with \`entry: ${question.entry}\``;
	const start = question === undefined || question.text === "" ? "" : `"${question.text}…" `;
	return `${start}(not known whole here; before you act on this: ${where})`;
}

/** How a question of the thread's was settled, as a line: who, the question itself, and the answer. */
export function settledLine(settled: {
	readonly entry: number;
	readonly names: readonly string[];
	readonly question: Quotable | undefined;
	readonly status: "resolved" | "declined" | "expired";
	readonly answer: string | undefined;
}): string {
	const { entry, names, question, status, answer } = settled;
	const who = names.length === 0 ? "A person" : names.join(", ");
	const asked = ` ${quoted(question)}`;
	if (status === "expired") return `- [${entry}] Nobody answered the thread's question in time:${asked}`;
	if (status === "declined") return `- [${entry}] ${who} declined to answer the thread's question${asked}`;
	return `- [${entry}] ${who} answered the thread's question${asked}: ${answer ?? ""}`;
}

/** `text` whole, or its start and its end around how much is left out, with `left` that many characters. */
export function keepEnds(text: string, max: number): { readonly text: string; readonly left: number } {
	if (text.length <= max) return { text, left: 0 };
	const half = Math.floor(max / 2);
	const left = text.length - 2 * half;
	return { text: `${text.slice(0, half)}\n[… ${left} characters left out …]\n${text.slice(-half)}`, left };
}

/** `text` in at most `max` UTF-16 units, an ellipsis at its end where it was cut, no half character before it. */
export function cut(text: string, max: number): string {
	if (text.length <= max) return text;
	return `${text
		.slice(0, max - 1)
		.replace(/[\uD800-\uDBFF]$/, "")
		.trimEnd()}…`;
}

/**
 * Queued work that couldn't start, and `why`: a new thread called `title`, once it was made `thread`, called `name`, or
 * what was told that (`title` is `""`).
 */
export type Held = {
	readonly id: string;
	readonly title: string;
	readonly thread: string;
	readonly name: string;
	readonly why: string;
};

/** What the coordinator reads of it. */
export function heldText(all: readonly Held[]): string {
	const lines = all.map(({ id, title, thread, name, why }) => {
		if (title !== "" && thread !== "")
			return `- Thread "${name}" (${thread}) was made but could not take its brief yet (queue id ${id}): ${why}`;
		const what = title === "" ? `What you told thread "${name}" (${thread})` : `"${title}"`;
		return `- ${what} could not start, though there is room (queue id ${id}): ${why}`;
	});
	return (
		`${lines.join("\n")}\n\nIt stays in the queue and is tried again by itself: don't start or tell it again. Tell people ` +
		"what they must see to. What can't work as you asked for it, take out of the queue and start as it can, or tell the thread that was made."
	);
}
