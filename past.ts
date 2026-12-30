// What was done in a session before it became a thread (`readPast`), read off its own history by its worker: what it
// began with, what people wrote there last and its newest answer. The coordinator hears it once (`joined.ts`).

import { arr, int, nul, obj, type Static, union } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { ThreadMessage } from "./contract.ts";
import { raisedBy, raisedIn, type Source, settledBy, spokenIn, wordsOf } from "./history.ts";
import { Question } from "./run.ts";
import { cut } from "./words.ts";

/**
 * What was done in a session: the message it `began` with, those people wrote since (`asked`, the newest `ASKED_MAX`, the
 * oldest first), its newest `answer`, and the questions it asked people lately that nobody had settled then (`asks`);
 * `last` its last entry that was read.
 */
export const Past = obj({
	began: ThreadMessage,
	asked: arr(ThreadMessage),
	answer: union([ThreadMessage, nul()]),
	asks: arr(Question),
	last: int(),
});

/** What was done in a session (see `Past`). */
export type Past = Static<typeof Past>;

/** A conversation's history: `from` gives up to `limit` entries from entry `first` on, the oldest first. */
export type History = Source & {
	readonly from: (first: number, limit: number) => Promise<readonly EntryRecord[]>;
};

/** How many of people's messages are kept, and how much of each message. */
export const ASKED_MAX = 5;
export const PART_MAX = 4_000;

/** How many entries one read takes, and how many are looked through from each end. */
const PAGE = 100;
const LOOKED_MAX = 2_000;

/** Reads what was said in `history` before entry `until`, all of it when left out; `null` where nobody gave it anything. */
export async function readPast(history: History, until = Number.MAX_SAFE_INTEGER): Promise<Past | null> {
	const began = await beginningOf(history, until);
	if (began === null) return null;
	const asked: ThreadMessage[] = [];
	const asks: Question[] = [];
	const settled = new Set<string>();
	let answer: ThreadMessage | null = null;
	let last = until - 1;
	let newest = began.entry;
	for (let left = LOOKED_MAX; left > 0 && (asked.length < ASKED_MAX || answer === null); left -= PAGE) {
		const entries = await history.back(last, PAGE);
		newest = Math.max(newest, entries[0]?.id ?? 0);
		for (const entry of entries) {
			const [end, raised] = [settledBy(entry), raisedBy(entry)];
			if (end !== undefined) settled.add(end);
			else if (raised !== undefined) {
				const ask = settled.has(raised) ? undefined : await raisedIn(entry, history);
				if (ask !== undefined) asks.push(ask);
			} else if (isAnswer(entry)) answer ??= await messageIn(entry, history);
			else if (entry.id > began.entry && asked.length < ASKED_MAX && inputAuthor(entry)?.kind === "person") {
				const message = await messageIn(entry, history);
				if (message !== null) asked.push(message);
			}
		}
		if (entries.length < PAGE) break;
		last = entries.at(-1)!.id - 1;
	}
	return { began, asked: asked.reverse(), answer, asks: asks.reverse(), last: newest };
}

/** What stands for a message without any text. */
const WORDLESS = "(without words: an image or a file)";

/** The first message before entry `until` that someone gave the session: a person, or the coordinator it was of. */
async function beginningOf(history: History, until: number): Promise<ThreadMessage | null> {
	for (let first = 1; first < Math.min(until, LOOKED_MAX); ) {
		const entries = await history.from(first, PAGE);
		for (const entry of entries) {
			if (entry.id >= until) return null;
			const author = inputAuthor(entry);
			if (author === undefined) continue;
			const by = `${author.kind} ${author.name}`;
			return (await messageIn(entry, history)) ?? { entry: entry.id, by, text: WORDLESS, cut: false };
		}
		if (entries.length < PAGE) return null;
		first = entries.at(-1)!.id + 1;
	}
	return null;
}

/** Whether `entry` is what the agent ended a run with: words that weren't cut off, and nothing it called. */
function isAnswer(entry: EntryRecord): boolean {
	const message = entry.model?.[0];
	return message?.role === "assistant" && message.stopReason === "stop" && wordsOf(entry) !== "";
}

/** What `entry` says, `PART_MAX` of it at most; `null` for one that says nothing. */
export async function messageIn(entry: EntryRecord, source: Source): Promise<ThreadMessage | null> {
	const spoken = await spokenIn(entry, source);
	if (spoken === undefined) return null;
	const text = cut(spoken.text, PART_MAX);
	return { entry: entry.id, by: spoken.by, text, cut: text !== spoken.text };
}
