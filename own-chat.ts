// `OwnChat` on the coordinator's worker: a report that needs nothing of it stands in the chat like any other, and the agent
// reads it with whatever starts its next run.

import { epochNow, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { type DrawnEntry, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { OwnChat } from "./own.ts";
import { mainIn, serverOnly } from "./thread-messages.ts";

/** Serves `OwnChat` on a session's worker `host`. */
export function serveOwnChat(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		OwnChat,
		(_params, _principal, _admitted, self) => {
			const find = mainIn(self);
			return {
				place: async ({ text, author, entry: drawn, requestId }, ctx) => {
					const { open, main } = await find(ctx);
					await open.ready(ctx);
					if (open.closing) throw invalid("args", "coordinator: this session's work ended");
					// Cast: its data came as JSON.
					const { content, entry } = inputDraft(author, text, [], drawn as DrawnEntry);
					const message = { role: "user", content, timestamp: epochNow() } as const;
					// While it works this would wait unseen, and still be read before what waits for the run's end.
					return main.commit(async (tx) => {
						if ((await tx.doc(LiveDoc, main.id)).run !== undefined) return false;
						await main.admit(tx, { type: "write", requestId, entry: { ...entry, model: [message] } });
						return true;
					}, ctx);
				},
			};
		},
		{ admit: serverOnly },
	);
}
