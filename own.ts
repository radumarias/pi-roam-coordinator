// What a thread's worker answers the server (`ThreadMessages`): what was said in the thread, read off the session's own
// history when the coordinator asks to read it. And what the coordinator's own worker takes from the server (`OwnChat`).

import { method, nul, obj, Session, SessionId, str, unknown } from "@earendil-works/pi-roam/v1";
import { EntryText, MessagesFrom, TextFrom, ThreadWords } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

/** A session's messages for the coordinator's server code, served on the session's worker for the server alone. */
export const ThreadMessages = coordinatorPlugin.remote("thread-messages", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** What was said after an entry, the oldest first. */
		since: method(obj(MessagesFrom), ThreadWords),
		/** One message whole. */
		text: method(obj(TextFrom), EntryText),
	},
});

/** The coordinator's own chat, served on its session's worker for the server alone. */
export const OwnChat = coordinatorPlugin.remote("own-chat", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/**
		 * Puts a report (`data`: a `ReportData`) of the thread `name` there without starting a run, once per `requestId`:
		 * the agent reads `text` with the next one.
		 */
		place: method(obj({ name: str(), text: str(), data: unknown(), requestId: str() }), nul()),
	},
});
