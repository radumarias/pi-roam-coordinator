// `AtWork` on a thread's worker: what a stop of all it does has to reach, and what agents told it that would be dropped.

import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { InboxDoc, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { AtWork } from "./own.ts";
import { mainIn, serverOnly } from "./thread-messages.ts";

/** Serves `AtWork` on a session's worker `host`. */
export function serveAtWork(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AtWork,
		(_params, _principal, _admitted, self) => {
			const find = mainIn(self);
			return {
				now: async ({ by }, ctx) => {
					const { open, main, known } = await find(ctx);
					const all = [...new Set([known.main, ...known.conversations.keys()])];
					const runs = await Promise.all(
						all.map(async (one) => (await open.durable.snapshot(LiveDoc, conversationId(one), ctx))?.run),
					);
					// Without a run a stop drops nothing: what waits there stays.
					const isRunning = runs[0] !== undefined;
					const inbox = !isRunning ? [] : ((await open.durable.snapshot(InboxDoc, main.id, ctx))?.items ?? []);
					const unheard = inbox.flatMap((item) => {
						if (item.mode === "write") return [];
						const author = inputAuthor(item.entry);
						if (author?.kind !== "agent") return [];
						// Cast: an input the harness placed is a user message's parts, the sender block first (`inputDraft`).
						const parts = saidParts(item.content as readonly { type: string; text?: string }[], item.entry);
						const said = parts.map(({ text = "" }) => text).join("\n\n");
						return [
							author.session === by
								? said
								: `${author.name}, another agent (session ${author.session}), told you: ${said}`,
						];
					});
					return { conversations: all.filter((_one, at) => runs[at] !== undefined), unheard };
				},
			};
		},
		{ admit: serverOnly },
	);
}
