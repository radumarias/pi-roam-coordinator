// `OwnChat` on the coordinator's worker: a report that needs nothing of it stands in the chat like any other, and the agent
// reads it with whatever starts its next run.

import { epochNow, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { type DrawnEntry, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { InboxDoc, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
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
					return main.commit(async (tx) => {
						if ((await tx.submissionByRequest(main.id, requestId)) !== undefined) return "placed";
						// While it works this would wait unseen, and be read before what waits for the run's end; what waits
						// still after a Stop would start with it.
						if ((await tx.doc(LiveDoc, main.id)).run !== undefined) return "busy";
						if ((await tx.doc(InboxDoc, main.id)).items.length > 0) return "stopped";
						await main.admit(tx, { type: "write", requestId, entry: { ...entry, model: [message] } });
						return "placed";
					}, ctx);
				},
			};
		},
		{ admit: serverOnly },
	);
}
