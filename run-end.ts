// A run of the session's main conversation that just ended, as the server is told of it (`runEnded`): read at once, from
// the run's own first entry to its last, so nothing of another run gets into it. A question it asked may be recorded only
// after its last words: it is known from the call that asked it, or a thread that waits for a person would be told as done.

import { type Context, type EpochMs, epochNow, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { EntryId, EntryRecord, GenerationHooks } from "@earendil-works/pi-roam/v1/worker";
import { isInput, questionOf, readRun, type Source, saidAt } from "./history.ts";
import type { Question, Run } from "./run.ts";

type OnRunEnd = GenerationHooks["onRunEnd"];
type End = Parameters<OnRunEnd>[0];
type Api = Parameters<OnRunEnd>[1];

/** Ends that are nobody's news: a Stop, a fresh context, nothing to answer. */
const STOPPED: ReadonlySet<string> = new Set(["aborted", "reset", "nothing_to_answer"]);

/** How many entries one read takes. */
const PAGE = 100;

/** A call that asked a person something: its whole arguments, and the request it raised once it did. */
export type AskCall = { readonly args: string; readonly request?: string };

/**
 * The run that ended with `end`; `asked` the latest calls that asked something, `quietCall` the latest that said that
 * nothing is needed of the coordinator. `undefined` for one that placed nothing.
 */
export async function runEnded(
	end: End,
	api: Api,
	asked: ReadonlyMap<string, AskCall>,
	quietCall: string | undefined,
	context: Context,
): Promise<Run | undefined> {
	const endedAt = epochNow();
	const { first, last } = end;
	if (first === undefined || last === undefined) return undefined;
	const back: Source["back"] = async (newest, limit) => {
		// Cast: an entry's id is its number.
		const query = { maxEntryId: newest as EntryId, order: "descending" } as const;
		return (await api.entries(query, limit, undefined, context)).items;
	};
	const entries = await entriesOf(first, last, api, context);
	const { text, ...read } = await readRun(entries, { back, whole: (call) => asked.get(call)?.args });
	const asks = [...read.asks, ...unrecorded(entries, read.asks, asked)];
	const before = await lastSaidBefore(first, back);
	const quiet = text !== "" && quietCall !== undefined && isLastCall(entries, quietCall);
	return { ...read, asks, ...outcomeOf(end, text), run: last, endedAt, before, quiet };
}

/**
 * Whether the run of `entries` called nothing after or beside `call`, which went well, was told nothing more since, and
 * said all it had to say.
 */
function isLastCall(entries: readonly EntryRecord[], call: string): boolean {
	const at = entries.findLastIndex((entry) => callsIn(entry).length > 0);
	if (at < 0) return false;
	const calls = callsIn(entries[at]!);
	if (calls.length !== 1 || calls[0] !== scriptOf(call)) return false;
	return !entries.slice(at).some((entry) => {
		const message = entry.model?.[0];
		if (message?.role === "toolResult") return message.isError;
		return isInput(entry) || (message?.role === "assistant" && message.stopReason === "length");
	});
}

/** A script's calls are named after its own: the script's id, or that of a call by itself. */
const scriptOf = (call: string) => call.split("/")[0]!;

/** The latest call of the tool `name` that was by itself: beside others its thread didn't know yet what comes of those. */
export class QuietCall {
	latest: string | undefined;
	readonly #name: string;
	/** The latest script that called something else. */
	#mixed = "";

	constructor(name: string) {
		this.#name = name;
	}

	/** Takes note of `call` as it begins. */
	sees({ id, name }: { readonly id: string; readonly name: string }): void {
		const script = scriptOf(id);
		if (name === this.#name) this.latest = this.#mixed === script ? undefined : id;
		else if (id !== script) {
			this.#mixed = script;
			if (this.latest !== undefined && scriptOf(this.latest) === script) this.latest = undefined;
		}
	}
}

/** How it ended, with its answer or what failed. */
function outcomeOf(end: End, text: string): Pick<Run, "outcome" | "text"> {
	if (end.kind === "answered") return { outcome: "answered", text };
	if (STOPPED.has(end.reason)) return { outcome: "stopped", text: "" };
	return { outcome: "failed", text: end.detail ? `${end.reason}: ${end.detail}` : end.reason };
}

/** The questions the run of `entries` asked that aren't among its `recorded` ones. */
function unrecorded(
	entries: readonly EntryRecord[],
	recorded: readonly Question[],
	asked: ReadonlyMap<string, AskCall>,
): Question[] {
	const calls = new Set(entries.flatMap(callsIn));
	return [...asked].flatMap(([call, { args, request }]): Question[] => {
		if (request === undefined || !calls.has(scriptOf(call))) return [];
		return recorded.some((one) => one.request === request) ? [] : [{ request, ...questionOf(args) }];
	});
}

/** The calls the agent made in `entry`. */
function callsIn({ model }: EntryRecord): readonly string[] {
	const message = model?.[0];
	if (message?.role !== "assistant") return [];
	return message.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : []));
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
