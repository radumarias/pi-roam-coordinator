// A run of the session's main conversation that just ended, as the server is told of it (`runEnded`): read at once, from
// the run's own first entry to its last, so nothing of another run gets into it. Only a question it asked is waited for a
// moment where it isn't recorded yet: without it, a thread that waits for a person would be told as done.

import { type Context, type EpochMs, epochNow, NO_TIME, sleep } from "@earendil-works/pi-roam/v1";
import type { EntryId, EntryRecord, GenerationHooks } from "@earendil-works/pi-roam/v1/worker";
import { RAISED, readRun, requestIn, type Source, saidAt } from "./history.ts";
import type { Run } from "./run.ts";

type OnRunEnd = GenerationHooks["onRunEnd"];
type End = Parameters<OnRunEnd>[0];
type Api = Parameters<OnRunEnd>[1];

/** Ends that are nobody's news: a Stop, a fresh context, nothing to answer. */
const STOPPED: ReadonlySet<string> = new Set(["aborted", "reset", "nothing_to_answer"]);

/** How many entries one read takes. */
const PAGE = 100;

/** How long a question the run asked may take to be recorded, and how often it is looked for. */
const RAISED_MS = 2_000;
const LOOK_MS = 50;

/** The whole arguments of the calls that asked a person something, by the call (`Source.whole`). */
type Questions = ReadonlyMap<string, string>;

/** The run that ended with `end`; `questions` those asked lately. `undefined` for one that placed nothing. */
export async function runEnded(end: End, api: Api, questions: Questions, context: Context): Promise<Run | undefined> {
	const endedAt = epochNow();
	const { first, last } = end;
	if (first === undefined || last === undefined) return undefined;
	const back: Source["back"] = async (newest, limit) => {
		// Cast: an entry's id is its number.
		const query = { maxEntryId: newest as EntryId, order: "descending" } as const;
		return (await api.entries(query, limit, undefined, context)).items;
	};
	const entries = await entriesOf(first, last, api, context);
	const late = await askedLate(entries, last, questions, api, context);
	const whole: Source["whole"] = (call) => questions.get(call);
	const { text, ...read } = await readRun([...entries, ...late], { back, whole });
	const before = await lastSaidBefore(first, back);
	return { ...read, ...outcomeOf(end, text), run: last, endedAt, before };
}

/** How it ended, with its answer or what failed. */
function outcomeOf(end: End, text: string): Pick<Run, "outcome" | "text"> {
	if (end.kind === "answered") return { outcome: "answered", text };
	if (STOPPED.has(end.reason)) return { outcome: "stopped", text: "" };
	return { outcome: "failed", text: end.detail ? `${end.reason}: ${end.detail}` : end.reason };
}

/**
 * The questions the run of `entries` asked that Roam recorded only after its `last`. One that is never recorded, as it
 * was refused, is given up after a moment.
 */
async function askedLate(
	entries: readonly EntryRecord[],
	last: EntryId,
	questions: Questions,
	api: Api,
	context: Context,
): Promise<readonly EntryRecord[]> {
	const calls = new Set(entries.flatMap(callsIn));
	const recorded = new Set(raisedIn(entries).map(({ call }) => call));
	// A script's calls are named after its own.
	const missing = new Set([...questions.keys()].filter((id) => calls.has(id.split("/")[0]!) && !recorded.has(id)));
	if (missing.size === 0) return [];
	// Cast: an entry's id is its number.
	const query = { minEntryId: (last + 1) as EntryId, order: "ascending" } as const;
	for (const until = epochNow() + RAISED_MS; ; ) {
		const after = (await api.entries(query, PAGE, undefined, context)).items;
		const found = raisedIn(after).filter(({ call }) => missing.has(call));
		if (found.length === missing.size || epochNow() >= until) return found.map(({ entry }) => entry);
		await sleep(LOOK_MS, context);
	}
}

/** The calls the agent made in `entry`. */
function callsIn({ model }: EntryRecord): readonly string[] {
	const message = model?.[0];
	if (message?.role !== "assistant") return [];
	return message.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : []));
}

/** The entries of `entries` that raised a question, each with the call that asked it. */
function raisedIn(entries: readonly EntryRecord[]) {
	return entries.flatMap((entry) => {
		const call = entry.kind === RAISED ? requestIn(entry).toolCall : undefined;
		return call === undefined ? [] : [{ entry, call }];
	});
}

async function entriesOf(first: EntryId, last: EntryId, api: Api, context: Context): Promise<EntryRecord[]> {
	const entries: EntryRecord[] = [];
	const query = { minEntryId: first, maxEntryId: last, order: "ascending" } as const;
	for (let cursor: Parameters<Api["entries"]>[2]; ; ) {
		const page = await api.entries(query, PAGE, cursor, context);
		entries.push(...page.items);
		if (page.next === undefined) return entries;
		cursor = page.next;
	}
}

/** When something was last said before entry `first`: later than the server last heard of, and it missed something. */
async function lastSaidBefore(first: EntryId, back: Source["back"]): Promise<EpochMs> {
	if (first <= 1) return NO_TIME;
	// One page: a run's end is among the newest entries before the next one's start.
	return (await back(first - 1, PAGE)).map(saidAt).find((at) => at !== NO_TIME) ?? NO_TIME;
}
