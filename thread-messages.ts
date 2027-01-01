// `ThreadMessages` on a session's worker: what was said in its main conversation, page by page, for the server alone.

import {
	type Admission,
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type Self,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import type { Conversation, EntryId } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ThreadMessage, ThreadWords } from "./contract.ts";
import { type Source, wholeOf } from "./history.ts";
import { ThreadMessages } from "./own.ts";
import { type History, messageIn, readPast } from "./past.ts";

/** How many messages one answer holds at most. */
const MESSAGES_MAX = 50;

/** How many characters of one message a read of it whole holds. */
const TEXT_PART = 50_000;

/** How many entries one read takes. */
const PAGE = 100;

/** Serves `ThreadMessages` on a session's worker `host`; `whole` as `Source` has it. */
export function serveThreadMessages(host: FacetHost<PiRoamPrincipal>, whole: Source["whole"]): void {
	host.serve(
		ThreadMessages,
		(_params, _principal, _admitted, self) => {
			const find = mainIn(self);
			const main = async (ctx: Context) => (await find(ctx)).main;
			return {
				since: async ({ after }, ctx) => messagesAfter(await main(ctx), after ?? 0, whole, ctx),
				text: async ({ entry, from = 0 }, ctx) => {
					const [found] = await entriesFrom(await main(ctx), entry, 1, ctx);
					if (found?.id !== entry) throw invalid("args", `coordinator: no message ${entry} in that thread`);
					const text = wholeOf(found);
					const part = text.slice(from, from + TEXT_PART);
					return { text: part, more: Math.max(0, text.length - from - part.length) };
				},
				past: async ({ until }, ctx) => readPast(historyOf(await main(ctx), whole, ctx), until),
			};
		},
		{ admit: serverOnly },
	);
}

const SERVER: Admission<Record<string, never>> = allow({});
const NOT_SERVER: Admission<never> = deny("coordinator: a session's conversation is the server's only");

/** Lets the server in alone, which decided whom it acts for. */
export const serverOnly = (_params: unknown, principal: PiRoamPrincipal) =>
	constant(principal.kind === "server" ? SERVER : NOT_SERVER);

/** Finds the session's main conversation and the harness it is in, once a worker that just started has them. */
export function mainIn(self: Pick<Self<PiRoamPrincipal>, "registry">) {
	const harness = self.registry(SessionHarness);
	const settings = self.registry(SessionSettings);
	return async (ctx: Context) => {
		const open = (await until(harness, (value) => value !== undefined, ctx))!;
		const known = await until(settings, (value) => value !== undefined, ctx);
		const main = known?.known ? await open.durable.conversation(conversationId(known.main), ctx) : undefined;
		if (!known?.known || main === undefined) throw invalid("args", "coordinator: no main conversation here");
		return { open, main, known };
	};
}

/** The history of `conversation`; `whole` as `Source` has it. */
function historyOf(conversation: Conversation, whole: Source["whole"], ctx: Context): History {
	return {
		from: (first, limit) => entriesFrom(conversation, first, limit, ctx),
		back: (last, limit) => entriesOf(conversation, { maxEntryId: last as EntryId }, limit, ctx),
		whole,
	};
}

/** What was said in `conversation` after entry `after`, in one answer's bounds. */
async function messagesAfter(
	conversation: Conversation,
	after: number,
	whole: Source["whole"],
	ctx: Context,
): Promise<ThreadWords> {
	const history = historyOf(conversation, whole, ctx);
	const messages: ThreadMessage[] = [];
	for (let from = after + 1; ; ) {
		const entries = await history.from(from, PAGE);
		for (const entry of entries) {
			const message = await messageIn(entry, history);
			if (message === null) continue;
			if (messages.length === MESSAGES_MAX) return { messages, more: true };
			messages.push(message);
		}
		if (entries.length < PAGE) return { messages, more: false };
		from = entries.at(-1)!.id + 1;
	}
}

/** Up to `limit` entries of `conversation` from entry `from` on, the oldest first. */
function entriesFrom(conversation: Conversation, from: number, limit: number, ctx: Context) {
	return entriesOf(conversation, { minEntryId: from as EntryId }, limit, ctx);
}

/** Up to `limit` entries of `conversation`: from one on, or back from one. (Casts above: an entry's id is its number.) */
async function entriesOf(
	conversation: Conversation,
	bound: { readonly minEntryId: EntryId } | { readonly maxEntryId: EntryId },
	limit: number,
	ctx: Context,
) {
	const query = {
		conversationId: conversation.id,
		...bound,
		order: "minEntryId" in bound ? "ascending" : "descending",
	} as const;
	return conversation.commit(async (tx) => (await tx.scanEntries(query, limit)).items, ctx);
}
