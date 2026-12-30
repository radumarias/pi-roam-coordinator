// What a thread's worker answers the server (`ThreadMessages`): what was said in the thread, read off the session's own
// history when the coordinator asks to read it. And what the coordinator's own worker takes from the server (`OwnChat`).

import {
	arr,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { EntryText, MessagesFrom, TextFrom, ThreadWords } from "./contract.ts";
import { Past } from "./past.ts";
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
		/** What was done there before entry `until`, in short; `null` where nobody gave it anything. */
		past: method(obj({ until: opt(int()) }), union([Past, nul()])),
	},
});

/** What a thread is at now, served on its session's worker for the server alone (`at-work.ts`). */
export const AtWork = coordinatorPlugin.remote("at-work", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/**
		 * The conversations with a run, the main one first, and what agents told that one that it didn't hear yet: `by`'s,
		 * the coordinator's session, as it is, others' with their names.
		 */
		now: method(obj({ by: SessionId }), obj({ conversations: arr(ConversationKey), unheard: arr(str()) })),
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
		 * Places an input there like `SessionControl.send`, but starts no run: the agent reads it with its next turn, of the
		 * run under way too. Nothing is placed while an earlier input of the same thread waits for that run's end
		 * (`waits`), or the chat was stopped with one still there, which would start (`stopped`).
		 */
		place: method(
			obj({
				text: str(),
				author: InputAuthor,
				entry: obj({ kind: str(), data: unknown() }),
				requestId: str(),
			}),
			oneOf("placed", "waits", "stopped"),
		),
	},
});
