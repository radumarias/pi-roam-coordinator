// What a thread's worker says of a run that ended (`Run`), and what of it the server keeps: the shapes both sides and the
// stored rows share. It imports nothing of the plugin's.

import { arr, bool, EpochMs, int, lit, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";

/** How a thread's run ended. */
export const RunOutcome = oneOf("answered", "failed", "stopped");

/** A question a thread asked: its request and its words with the choices, `cut` when only their start is known. */
export const Question = obj({ request: str(), text: str(), cut: bool() });

/** A question a thread asked (see `Question`). */
export type Question = Static<typeof Question>;

/** A question as the history has it, `cut` when only its start: the whole is in the message at `entry` that asked it. */
export const Asked = obj({ text: str(), cut: bool(), entry: int() });

/** A question as the history has it (see `Asked`). */
export type Asked = Static<typeof Asked>;

/**
 * What a person did in a run, at `entry` of the thread's history: a message they wrote (`left`: how many characters the
 * text leaves out), or how a question of the thread's was settled (`answer` in the person's words, `asked` where the
 * history still has it).
 */
export const Said = union([
	obj({ kind: lit("wrote"), entry: int(), name: str(), text: str(), left: int() }),
	obj({
		kind: lit("settled"),
		entry: int(),
		request: str(),
		status: oneOf("resolved", "declined", "expired", "closed"),
		answer: opt(str()),
		asked: opt(Asked),
	}),
]);

/** What a person did in a run (see `Said`). */
export type Said = Static<typeof Said>;

/**
 * A run of a thread's main conversation, named by its last entry (`run`): how it ended, its final answer or what failed,
 * what people did in it, the questions it asked, whether anyone but people gave it something to do (`work`), whether
 * anything did at all but a question's end (`news`). Times are the worker's clock, as the session's own: `endedAt`, and
 * `before`, when the conversation last did something before this run (`NO_TIME`: never). `quiet`: the thread said that
 * nothing is needed of the coordinator. `calls`: how many tools its agent called, a script as one. `first`: its first
 * entry.
 */
export const Run = obj({
	run: int(),
	outcome: RunOutcome,
	text: str(),
	said: arr(Said),
	asks: arr(Question),
	work: bool(),
	news: bool(),
	endedAt: EpochMs,
	before: EpochMs,
	quiet: opt(bool()),
	calls: opt(int()),
	first: opt(int()),
});

/** A run of a thread (see `Run`). */
export type Run = Static<typeof Run>;
