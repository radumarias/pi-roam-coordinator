// A thread's run read off its entries (`readRun`), what an entry says (`spokenIn`), and the question behind a request
// (`askedIn`). What people said is read off the entries themselves, never from the agent's account of it.

import { type EpochMs, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { Asked, Question, Run, Said } from "./run.ts";
import { keepEnds, quoted } from "./words.ts";

/** Roam's own entries for a question: raised, and settled. */
const RAISED = "pi.things.request";
const SETTLED = "pi.things.reply";

/** The longest message of a person's a run carries; of a longer one its start and end. */
const WROTE_MAX = 20_000;

/** The longest answer a run carries. */
const ANSWER_MAX = 100_000;

/** What reading needs of a conversation beside the entries at hand. */
export type Source = {
	/** Up to `limit` entries up to entry `last`, the newest first. */
	readonly back: (last: number, limit: number) => Promise<readonly EntryRecord[]>;
	/** The whole arguments of a call that asked a question, by its id, where the worker still knows them. */
	readonly whole: (call: string) => string | undefined;
};

/** What `readRun` finds in a run's entries. */
export type Read = Pick<Run, "said" | "asks" | "work" | "news"> & { readonly text: string };

/** Reads a run's `entries`, the oldest first. */
export async function readRun(entries: readonly EntryRecord[], source: Source): Promise<Read> {
	const said: Said[] = [];
	const asks: Question[] = [];
	let text = "";
	let worked = false;
	for (const entry of entries) {
		const message = entry.model?.[0];
		const author = inputAuthor(entry);
		const ask = await raisedIn(entry, source);
		if (ask !== undefined) asks.push(ask);
		else if (entry.kind === SETTLED) said.push(await settledIn(entry, source));
		else if (author?.kind === "person") {
			const kept = keepEnds(wordsOf(entry), WROTE_MAX);
			said.push({ kind: "wrote", entry: entry.id, name: author.name, ...kept });
		} else if (author !== undefined || isInput(entry)) worked = true;
		else if (message?.role === "assistant") text = textOf(message.content);
	}
	// A question's end is work to go on with, but one taken back by the thread, or that nobody is left to answer.
	const closed = said.some((one) => one.kind === "settled" && one.status === "closed");
	const work = worked || said.some((one) => one.kind === "settled" && one.status !== "closed");
	return {
		text: keepEnds(text, ANSWER_MAX).text,
		said,
		asks,
		// A run with no input of its own goes on with work of before.
		work: work || said.length === 0,
		news: work || !closed || said.some(({ kind }) => kind === "wrote"),
	};
}

/** The question `entry` raised; `undefined` for any other entry. */
export async function raisedIn(entry: EntryRecord, source: Source): Promise<Question | undefined> {
	if (entry.kind !== RAISED) return undefined;
	const { text, cut } = (await askedIn(entry, source)) ?? UNKNOWN_WORDS;
	return { request: requestIn(entry).request, text, cut };
}

/** The question `entry` raised, by its request alone; `undefined` for any other entry. */
export function raisedBy(entry: EntryRecord): string | undefined {
	return entry.kind === RAISED ? requestIn(entry).request : undefined;
}

/** The question whose end `entry` is; `undefined` for any other entry. */
export function settledBy(entry: EntryRecord): string | undefined {
	return entry.kind === SETTLED ? requestIn(entry).request : undefined;
}

const UNKNOWN_WORDS = { text: "", cut: true };

/** What an entry of a question's holds, raised or settled. */
type RequestData = {
	readonly request: string;
	readonly toolCall?: string;
	readonly status?: Extract<Said, { readonly kind: "settled" }>["status"];
	readonly answer?: { readonly text: string };
};

function requestIn(entry: EntryRecord): RequestData {
	// Cast: only the sessions plugin writes these kinds, with the request's id and the call that raised it, and once
	// settled how, with the answer.
	return entry.data as RequestData;
}

async function settledIn(entry: EntryRecord, source: Source): Promise<Said> {
	const { request, status = "closed", answer } = requestIn(entry);
	const asked = status === "closed" ? undefined : await askedIn(entry, source);
	return {
		kind: "settled",
		entry: entry.id,
		request,
		status,
		...(answer === undefined ? {} : { answer: answer.text }),
		...(asked === undefined ? {} : { asked }),
	};
}

/** How many entries back a question is looked for: it is among the last before its answer, unless people wrote a lot. */
const BACK_MAX = 2_000;
const BACK_PAGE = 100;

/**
 * The question behind `entry`, which raised or settled it, from the call that asked it: made by a script, whose result
 * keeps the start of its calls' arguments, or by the agent itself.
 */
async function askedIn(entry: EntryRecord, source: Source): Promise<Asked | undefined> {
	const { toolCall } = requestIn(entry);
	if (toolCall === undefined) return undefined;
	const [outer] = toolCall.split("/");
	let args = source.whole(toolCall);
	// A script's result may stand after the request it raised.
	for (let last = entry.id + BACK_PAGE / 2; last > Math.max(0, entry.id - BACK_MAX); ) {
		const entries = await source.back(last, BACK_PAGE);
		for (const one of entries) {
			const message = one.model?.[0];
			if (message?.role === "toolResult" && message.toolCallId === outer) args ??= argsIn(message.details, toolCall);
			if (message?.role !== "assistant") continue;
			const call = message.content.find((part) => part.type === "toolCall" && part.id === outer);
			if (call?.type !== "toolCall") continue;
			if (outer === toolCall) args ??= JSON.stringify(call.arguments);
			return { ...questionOf(args ?? ""), entry: one.id };
		}
		if (entries.length < BACK_PAGE) return undefined;
		last = entries.at(-1)!.id - 1;
	}
	return undefined;
}

/** The arguments of call `toolCall` of a script, their start, off the script's result. */
function argsIn(details: unknown, toolCall: string): string | undefined {
	// Cast: a script's result lists the calls it made, each with its arguments' start (Durable's `CodeModeDetails`).
	const { calls } = (details ?? {}) as { calls?: readonly { readonly id: number; readonly args?: string }[] };
	return calls?.find(({ id }) => toolCall.endsWith(`/c${id}`))?.args;
}

/**
 * A question's words with its choices from the arguments `args` of the call that asked it; of arguments the history
 * cut, as much of the question as there is.
 */
export function questionOf(args: string): Pick<Question, "text" | "cut"> {
	try {
		// Cast: checked by the ask tool before the call was made.
		const { question, choices } = JSON.parse(args) as { readonly question: string; readonly choices?: string[] };
		return { text: choices === undefined ? question : `${question} [${choices.join(" / ")}]`, cut: false };
	} catch {
		const start = /"question":"((?:[^"\\]|\\.)*)/.exec(args)?.[1] ?? "";
		const text = start.replace(/\\n/g, " ").replace(/\\(.)/g, "$1");
		return { text: text.replace(/\.{3}$/, ""), cut: true };
	}
}

/** Whether `entry` carries an input: a person's, an agent's, a plugin's, or Roam's own of a request or a role. */
export function isInput(entry: EntryRecord): boolean {
	if (inputAuthor(entry) !== undefined) return true;
	return entry.model?.[0]?.role === "user" && (entry.kind === "pi.user" || entry.kind.startsWith("pi.things."));
}

/** When `entry` was said, by a person, an agent or the thread itself; `NO_TIME` for one that says nothing. */
export function saidAt(entry: EntryRecord): EpochMs {
	const message = entry.model?.[0];
	if (message?.role !== "assistant" && !isInput(entry)) return NO_TIME;
	return epochOf(message?.timestamp ?? 0);
}

/** Who says what in `entry`; `undefined` for one that carries no words of a person, an agent or the thread. */
export async function spokenIn(
	entry: EntryRecord,
	source: Source,
): Promise<{ readonly by: string; readonly text: string } | undefined> {
	if (entry.kind === RAISED) {
		const asked = await askedIn(entry, source);
		return { by: "the thread", text: `asked a person ${quoted(asked)}` };
	}
	if (entry.kind === SETTLED) {
		const { status, answer } = requestIn(entry);
		const how = status === "resolved" ? `answered: ${answer?.text ?? ""}` : status;
		return { by: "app", text: `the question ${quoted(await askedIn(entry, source))} was ${how}` };
	}
	const text = wordsOf(entry);
	if (text === "") return undefined;
	const author = inputAuthor(entry);
	if (author !== undefined) return { by: `${author.kind} ${author.name}`, text };
	if (entry.model?.[0]?.role === "assistant") return { by: "the thread", text };
	return isInput(entry) ? { by: "app", text } : undefined;
}

/** All of `entry`, for whoever reads it whole: its words, and the calls it made, where a long question stands. */
export function wholeOf(entry: EntryRecord): string {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return wordsOf(entry);
	const calls = message.content.flatMap((part) =>
		part.type === "toolCall" ? [`[called ${part.name}: ${JSON.stringify(part.arguments)}]`] : [],
	);
	return [wordsOf(entry), ...calls].filter((text) => text !== "").join("\n\n");
}

/** An entry's words; an input's without what the harness put around them. */
export function wordsOf(entry: EntryRecord): string {
	const message = entry.model?.[0];
	const content = message?.content;
	if (content === undefined || typeof content === "string") return content ?? "";
	if (message?.role === "assistant") return textOf(content);
	return textOf(saidParts<(typeof content)[number]>(content, entry));
}

/** The text parts of `parts`, joined. */
function textOf(parts: readonly { readonly type: string; readonly text?: string }[]): string {
	return parts
		.flatMap((part) => (part.type === "text" ? [part.text ?? ""] : []))
		.join("")
		.trim();
}
