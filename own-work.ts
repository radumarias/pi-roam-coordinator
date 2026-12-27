// What the coordinator may do itself: answer, and look a few things up. It writes everything people say to it into one
// conversation, so work done there blocks them all. Being told so isn't enough for every model: it has the tools that
// change files at hand, as any agent does. So those are refused to it, and once it looks things up for long it is told
// to hand that on.

import { toolName } from "./tool-names.ts";
import { needsFolder } from "./work.ts";

/** How many commands and files it may run and read in one run before it is told that this is work. */
export const LOOKS_MAX = 8;

const CHANGING: ReadonlySet<string> = new Set(["write", "edit"]);

const CHANGES =
	"You are the coordinator: you change no files, however small the change. Nothing was changed. Hand this to a thread " +
	`now with ${toolName("start")}, or with ${toolName("tell")} to the one already on it.`;
const CHANGES_HELPER =
	"You help a coordinator, which changes no files, and neither do you. Nothing was changed. Answer that a thread must " +
	"do this.";
const LONG =
	"This is getting long, and people can't talk to you meanwhile. Nothing was run. Is it work? Hand it to a thread now " +
	`with ${toolName("start")}, with what you found out in its \`brief\`. Only when you are nearly done answering a ` +
	"question, go on: call it again.";

/** A tool call in the coordinator's session; `isMain`: by itself, not by a subagent. */
type Call = { readonly call: string; readonly name: string; readonly isMain: boolean };

/** Keeps the coordinator from doing threads' work, one run at a time. */
export class OwnWork {
	readonly #looks = new Set<string>();
	/** The call it was told at that this gets long. */
	#told: string | undefined;

	/** Why a call isn't run; `undefined` where it is. The same call gets the same answer: it may be asked about again. */
	held({ call, name, isMain }: Call): string | undefined {
		if (CHANGING.has(name)) return isMain ? CHANGES : CHANGES_HELPER;
		if (!isMain || !needsFolder(name)) return undefined;
		if (call === this.#told) return LONG;
		this.#looks.add(call);
		if (this.#told !== undefined || this.#looks.size <= LOOKS_MAX) return undefined;
		this.#told = call;
		return LONG;
	}

	/** Its run ended: the next one begins anew. */
	ended(): void {
		this.#looks.clear();
		this.#told = undefined;
	}
}
