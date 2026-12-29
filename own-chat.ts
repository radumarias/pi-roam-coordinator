// `OwnChat` on the coordinator's worker: a report that needs nothing of it stands in the chat like any other, and the agent
// reads it with whatever starts its next run.

import { epochNow, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { type DrawnEntry, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { ReportEntry } from "./contract.ts";
import { OwnChat } from "./own.ts";
import { authorNamed } from "./plugin.ts";
import { mainIn, serverOnly } from "./thread-messages.ts";

/** Serves `OwnChat` on a session's worker `host`. */
export function serveOwnChat(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		OwnChat,
		(_params, _principal, _admitted, self) => {
			const find = mainIn(self);
			return {
				place: async ({ name, text, data, requestId }, ctx) => {
					const { open, main } = await find(ctx);
					await open.ready(ctx);
					if (open.closing) throw invalid("args", "coordinator: this session's work ended");
					// Cast: a `ReportData`, which came as JSON.
					const drawn = { kind: ReportEntry.kind, data: data as DrawnEntry["data"] };
					const { content, entry } = inputDraft(authorNamed(name), text, [], drawn);
					const message = { role: "user", content, timestamp: epochNow() } as const;
					await main.submit({ type: "write", requestId, entry: { ...entry, model: [message] } }, ctx);
					return null;
				},
			};
		},
		{ admit: serverOnly },
	);
}
