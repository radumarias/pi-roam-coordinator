// Which failure of a run is its model's usage limit (`isLimit`), when that resets (`resetOf`) and when the run is tried
// again (`againAt`). Pi gives a failure as words only: its own, such as "Try again in ~20 min.", and the provider's,
// often with the JSON it answered. Pure.

import { type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";

/** What the words of a limit have. */
const LIMIT =
	/(?:usage|rate|request|token|spend|weekly|daily|monthly|session|hour).{0,3}limit|limit.{0,12}(?:reached|exceeded)|too many requests|quota|allowance|(?<![\w.])429(?!\w)|requested \d+s retry delay/i;

/** What only people can change, however long one waits: money, the plan, an administrator's limit, too long a prompt. */
const LASTING =
	/insufficient_quota|billing|credit|payment|out of budget|available balance|not available on|not.included|workplace_individual|context|too long|maximum.{0,20}tokens/i;

/** Whether a run that failed with `text` (see `runEnded`) did so on a limit that passes. */
export function isLimit(text: string): boolean {
	return text.startsWith("model_error: ") && LIMIT.test(text) && !LASTING.test(text);
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A time span's parts, such as `1h2m3s` and `3 hours and 20 minutes`. */
const PART = String.raw`\d+(?:\.\d+)?\s*(?:ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])`;
const SPAN = new RegExp(String.raw`\bin\s+(?:about\s+|~\s*)?(${PART}(?:[\s,]*(?:and\s+)?${PART})*)`, "i");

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

/** The ways a time to come is said, as how long it is from `now`; `undefined` where `text` says it another way. */
const SAYS: readonly ((text: string, now: number) => number | undefined)[] = [
	(text) => {
		const [, seconds] = /requested (\d+)s retry delay/i.exec(text) ?? [];
		return seconds === undefined ? undefined : Number(seconds) * SECOND;
	},
	(text) => {
		const [, seconds] = /"(?:resets?_in|retry_after)(?:_seconds)?"\s*:\s*"?(\d+)/i.exec(text) ?? [];
		return seconds === undefined ? undefined : Number(seconds) * SECOND;
	},
	(text, now) => {
		const [, at] = /"resets?_?at"\s*:\s*"?(\d{10,13})\b/i.exec(text) ?? [];
		return at === undefined ? undefined : Number(at) * (at.length > 11 ? 1 : SECOND) - now;
	},
	(text, now) => {
		const [, day, time = "00:00", zone] =
			/(\d{4}-\d\d-\d\d)(?:(?:T|\s+at\s+|\s+)(\d\d:\d\d(?::\d\d)?)(?:\.\d+)?\s*(Z|UTC|[+-]\d\d:\d\d)?)?/i.exec(
				text,
			) ?? [];
		// Without a zone it is anyone's guess, and UTC the best one.
		return day === undefined ? undefined : Date.parse(`${day}T${time}${/^[+-]/.test(zone ?? "") ? zone : "Z"}`) - now;
	},
	(text) => {
		const [, span] = SPAN.exec(text) ?? [];
		return span === undefined ? undefined : lengthOf(span);
	},
];

/** The longest a limit is waited for: those of a month. */
const RESET_MAX = 35 * DAY;

/** When the limit that `text` tells of resets, said at `now`; `undefined` where it doesn't say, or nothing sensible. */
export function resetOf(text: string, now: EpochMs): EpochMs | undefined {
	for (const says of SAYS) {
		const after = says(text, now);
		// A date it may have found is not the one, such as that in a model's name.
		if (after !== undefined && after >= 0 && after <= RESET_MAX) return epochOf(now + after);
	}
	return undefined;
}

/** How often in a row a run is tried again before people are to see to it. */
export const TRIES_MAX = 12;

/** Before the first try where nothing says when the limit resets; each next waits twice as long, up to the longest. */
const FIRST_MS = 5 * MINUTE;
const LONGEST_MS = HOUR;

/** After a reset: clocks differ, and the time given is often rounded. */
const AFTER_MS = MINUTE;

/**
 * When a run that failed at `now` on the limit `text` tells of is tried for the `tries`th time in a row; `undefined`:
 * no more. A reset that was given but didn't help is trusted less each time.
 */
export function againAt(text: string, tries: number, now: EpochMs): EpochMs | undefined {
	if (tries > TRIES_MAX) return undefined;
	const wait = Math.min(FIRST_MS * 2 ** (tries - 1), LONGEST_MS);
	const reset = resetOf(text, now);
	if (reset === undefined) return epochOf(now + wait);
	return epochOf(tries === 1 ? reset + AFTER_MS : Math.max(reset + AFTER_MS, now + wait));
}
