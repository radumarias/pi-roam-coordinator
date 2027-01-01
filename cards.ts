// The agents' tools as steps in the transcript, in plain words with what each was about: a started thread by its title.

import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type CardCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { toolName } from "./tool-names.ts";

/** Gives each tool its card. */
export function coordinatorCards(self: FacetSelf): void {
	const card = (
		verb: Parameters<typeof toolName>[0],
		kind: "agent" | "read",
		text: Parameters<typeof messages.message>[0],
		about?: string,
	) =>
		toolCard(self, toolName(verb), {
			describe: () => ({ kind, verb: messages.message(text) }),
			...(about === undefined ? {} : { description: (call: CardCall) => textOf(call, about) }),
		});
	card("start", "agent", "cardStart", "title");
	card("tell", "agent", "cardTell", "message");
	card("stop", "agent", "cardStop");
	card("resolve", "agent", "cardResolve");
	card("queue", "agent", "cardQueue");
	card("suggest", "agent", "cardSuggest");
	card("decide", "agent", "cardDecide");
	card("write", "agent", "cardWrite", "message");
	card("schedule", "agent", "cardSchedule", "title");
	card("unschedule", "agent", "cardUnschedule");
	card("look", "read", "cardLook");
	card("answers", "read", "cardAnswers");
	card("read", "read", "cardAnswers");
	card("message", "read", "cardAnswers");
	card("note", "agent", "cardNote", "line");
	card("recall", "read", "cardRecall", "name");
	card("remember", "agent", "cardRemember", "name");
	card("forget", "agent", "cardForget", "name");
}

/** Argument `name` of `call` as one line, where it is a text. */
function textOf(call: CardCall, name: string): string | undefined {
	// Trust boundary: a call's arguments are the model's, never checked by the card.
	const value = call.args.kind === "object" ? call.args.value[name] : undefined;
	return typeof value === "string" && value.trim() !== "" ? value.trim().split("\n", 1)[0] : undefined;
}
