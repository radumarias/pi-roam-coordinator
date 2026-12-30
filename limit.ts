// Which failure of a run is its model's usage limit (`isLimit`), when that resets (`resetOf`) and when the run is tried
// again (`againAt`). Pi gives a failure as words only: its own, such as "Try again in ~20 min.", and the provider's,
// often with the JSON it answered. Pure.

import { type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";

/** What the words of a limit on use have. */
const LIMIT =
	/(?:usage|rate|requests?|tokens?|spend|spending|weekly|daily|monthly|session|hours?).{0,3}limit|too many requests|quota|allowance|requested \d+s retry delay|throttl|rate increased too quickly|resource.?exhausted/i;

/** What waiting never changes, whatever else is said: one request that is too large, or a model the plan is without. */
const NEVER =
	/insufficient_quota|too (?:large|long)|model token limit|token limit exceeded|exceeds the limit of|(?:size|image|file|context).{0,8}limit|context.{0,3}(?:length|window)|not available on|not.included|extra usage is required/i;

/** What a failure of the model begins with, before what the provider said, and the status that may begin with. */
const MODEL = "model_error: ";
const STATUS = /^(?:[^(:]{0,40}\()?(\d{3})(?!\w)/;

/** A limit on how much in a time, which passes. */
const RATE = /rate.?limit|per.?(?:day|minute)|too many requests|throttl/i;

/** What only people change, such as money; many a provider also names it as advice at a limit that passes. */
const PEOPLE = /billing|credit|payment|out of budget|available balance|workplace_individual/i;

/** Whether a run that failed with `text` at `now` (see `runEnded`) did so on a limit that passes. */
export function isLimit(text: string, now: EpochMs): boolean {
	// A page to read more on says nothing of what happened.
	const words = text.replace(/https?:\/\/\S+/g, "");
	if (!words.startsWith(MODEL)) return false;
	const [, status] = STATUS.exec(words.slice(MODEL.length)) ?? [];
	if (status === "413" || NEVER.test(words) || !(status === "429" || LIMIT.test(words))) return false;
	return !PEOPLE.test(words) || RATE.test(words) || waitsIn(words, now).length > 0;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A time span's parts, such as `1h2m3s` and `3 hours and 20 minutes`. */
const PART = String.raw`\d+(?:\.\d+)?\s*(?:ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])`;
/** One until a limit is over, not the one it counts in: `50 requests in 5 hours`. */
const SPAN = new RegExp(
	String.raw`(?:again|retry|resets?|wait|access|available)\b[^.\n\d]{0,30}?\b(?:in|after)\s+(?:about\s+|~\s*)?(${PART}(?:[\s,]*(?:and\s+)?${PART})*)`,
	"gi",
);

/** How long each unit is, by its first letter; `ms` by itself. */
const UNITS: Readonly<Record<string, number>> = { d: DAY, h: HOUR, m: MINUTE, s: SECOND };

/** How long `span` is (see `SPAN`). */
function lengthOf(span: string): number {
	const parts = span.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi);
	const each = [...parts].map(([, count, unit]) => {
		const name = unit!.toLowerCase();
		return Number(count) * (name === "ms" ? 1 : UNITS[name[0]!]!);
	});
	return each.reduce((sum, one) => sum + one, 0);
}

/** The first group of each place in `text` that `pattern` finds. */
const found = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map(([, one]) => one!);

/** The ways a time to come is said, each as how long it is from `now`, the surest first. */
const SAYS: readonly ((text: string, now: number) => readonly number[])[] = [
	(text) => found(text, /requested (\d+)s retry delay/gi).map((seconds) => Number(seconds) * SECOND),
	(text) =>
		found(text, /"(?:resets?_in|retry_after)(?:_seconds)?"\s*:\s*"?(\d+)/gi).map(
			(seconds) => Number(seconds) * SECOND,
		),
	(text, now) =>
		found(text, /"(?:resets?_?at|x-ratelimit-reset)"\s*:\s*"?(\d{10,13})\b/gi).map(
			(at) => Number(at) * (at.length > 11 ? 1 : SECOND) - now,
		),
	(text, now) =>
		[
			...text.matchAll(
				/(\d{4}-\d\d-\d\d)(?:(?:T|\s+at\s+|\s+)(\d\d:\d\d(?::\d\d)?)(?:\.\d+)?\s*(Z|UTC|([+-]\d\d):?(\d\d))?)?/gi,
			),
		].flatMap(([, day, time = "00:00", zone, hours, minutes]) => {
			// Without a zone it is anyone's guess: that of China, whose providers leave it out, and then UTC.
			const zones = zone === undefined ? ["+08:00", "Z"] : [hours === undefined ? "Z" : `${hours}:${minutes}`];
			return zones.map((one) => Date.parse(`${day}T${time}${one}`) - now);
		}),
	(text) => found(text, SPAN).map(lengthOf),
];

/** The longest a limit is waited for: those of a month. */
const RESET_MAX = 35 * DAY;

/** How long the limit that `text` tells of still lasts from `now` on, in each way it is said that makes sense. */
const waitsIn = (text: string, now: number): readonly number[] =>
	// A date may be another one, such as that in a model's name.
	SAYS.flatMap((says) => says(text, now)).filter((after) => after >= 0 && after <= RESET_MAX);

/** When the limit that `text` tells of resets, said at `now`; `undefined` where it doesn't say, or nothing sensible. */
export function resetOf(text: string, now: EpochMs): EpochMs | undefined {
	const [after] = waitsIn(text, now);
	return after === undefined ? undefined : epochOf(now + after);
}

/** How often in a row a run is tried again before people are to see to it. */
export const TRIES_MAX = 12;

/** Before the first try where nothing says when the limit resets; each next waits twice as long, up to the longest. */
const FIRST_MS = 5 * MINUTE;
const LONGEST_MS = HOUR;

/** After a reset: clocks differ, and the time given is often rounded. */
const AFTER_MS = MINUTE;

/**
 * When a run that failed at `now` on the limit `text` tells of is tried for the `tries`th time in a row, and whether it
 * `isKnown` when that resets; `undefined`: no more. A reset that was given but didn't help is trusted less each time.
 */
export function againAt(
	text: string,
	tries: number,
	now: EpochMs,
): { readonly at: EpochMs; readonly isKnown: boolean } | undefined {
	if (tries > TRIES_MAX) return undefined;
	const wait = Math.min(FIRST_MS * 2 ** (tries - 1), LONGEST_MS);
	const reset = resetOf(text, now);
	if (reset === undefined) return { at: epochOf(now + wait), isKnown: false };
	const after = reset + AFTER_MS;
	return { at: epochOf(tries === 1 ? after : Math.max(after, now + wait)), isKnown: true };
}
