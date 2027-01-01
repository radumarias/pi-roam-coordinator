// When a schedule runs (`nextRun`), by the wall clock of its time zone, and how the agents read that (`whenText`). Pure
// functions over what `Intl` knows of time zones.

import { type EpochMs, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { Schedule, ScheduleLook, When } from "./contract.ts";
import { toolName } from "./tool-names.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** What reads the clock of `zone`, made once for each; throws for no time zone. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(zone: string): Intl.DateTimeFormat {
	let clock = clocks.get(zone);
	if (clock === undefined) {
		clock = new Intl.DateTimeFormat("en-US", {
			timeZone: zone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
		});
		clocks.set(zone, clock);
	}
	return clock;
}

/** Whether `zone` names a time zone. */
export function isZone(zone: string): boolean {
	try {
		clockOf(zone);
		return true;
	} catch {
		return false;
	}
}

/** The time zone of this computer, `UTC` where it names none. */
export function ownZone(): string {
	// Not always there, whatever its type says: that of a computer set up in some other way may be missing or unknown.
	const zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return zone !== undefined && isZone(zone) ? zone : "UTC";
}

/** What the clocks of `zone` show at `at`, as if it were UTC. */
function shownAt(at: number, zone: string): number {
	const part = Object.fromEntries(
		clockOf(zone)
			.formatToParts(at)
			.map(({ type, value }) => [type, Number(value)]),
	);
	return Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!, part.second!);
}

/**
 * When the clocks of `zone` show `shown` (as if it were UTC): the first time where they do twice, and as long after they
 * were put forward as it would have been, where they never do.
 */
function instantOf(shown: number, zone: string): number {
	const offset = (at: number) => shownAt(at, zone) - at;
	const before = shown - offset(shown - DAY_MS);
	const after = shown - offset(shown + DAY_MS);
	return shownAt(before, zone) !== shown && shownAt(after, zone) === shown ? after : before;
}

/** The day `date` begins with (UTC), `undefined` for one no calendar has. */
function dayOf(date: string): number | undefined {
	const day = Date.parse(`${date}T00:00Z`);
	return !Number.isNaN(day) && new Date(day).toISOString().startsWith(date) ? day : undefined;
}

/** How long after midnight a clock shows `at`. */
const timeOf = (at: string) => {
	const [hours, minutes] = at.split(":").map(Number);
	return hours! * HOUR_MS + minutes! * 60_000;
};

/** The day of the week as `When` counts it: 1 Monday to 7 Sunday. */
const weekdayOf = (day: number) => new Date(day).getUTCDay() || 7;

/** The days a schedule may run on from `today` on: enough of them that one is still to come. */
function daysOf(when: Exclude<When, { every: "hours" }>, today: number): readonly number[] {
	switch (when.every) {
		case "week":
			return Array.from({ length: 8 }, (_none, ahead) => today + ahead * DAY_MS).filter((day) =>
				when.on.includes(weekdayOf(day)),
			);
		case "month": {
			const now = new Date(today);
			return [0, 1, 2].map((ahead) => {
				const [year, month] = [now.getUTCFullYear(), now.getUTCMonth() + ahead];
				const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
				return Date.UTC(year, month, Math.min(when.day, last));
			});
		}
		case "once": {
			const day = dayOf(when.date);
			return day === undefined ? [] : [day];
		}
	}
}

/** When `when` is next after `after`, by the clocks of `zone`; `undefined` for never again. */
export function nextRun(when: When, zone: string, after: EpochMs): EpochMs | undefined {
	if (when.every === "hours") return epochOf(after + when.hours * HOUR_MS);
	const today = Math.floor(shownAt(after, zone) / DAY_MS) * DAY_MS;
	const found = daysOf(when, today)
		.map((day) => instantOf(day + timeOf(when.at), zone))
		.find((at) => at > after);
	return found === undefined ? undefined : epochOf(found);
}

/** `when` as it is kept: its days once each, in their order. */
export const tidied = (when: When): When =>
	when.every === "week" ? { ...when, on: [...new Set(when.on)].sort((a, b) => a - b) } : when;

const NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The days of the week `on`, in words. */
function daysText(days: readonly number[]): string {
	if (days.length === 7) return "every day";
	if (days.join() === "1,2,3,4,5") return "every weekday";
	const names = days.map((day) => NAMES[day - 1]);
	const last = names.pop();
	return `every ${names.length === 0 ? last : `${names.join(", ")} and ${last}`}`;
}

/** When a schedule runs, as the agents read it. */
export function whenText(when: When, zone: string): string {
	switch (when.every) {
		case "week":
			return `${daysText(when.on)} at ${when.at} (${zone})`;
		case "month":
			return `every month on day ${when.day} at ${when.at} (${zone})`;
		case "hours":
			return when.hours === 1 ? "every hour" : `every ${when.hours} hours`;
		case "once":
			return `once, on ${when.date} at ${when.at} (${zone})`;
	}
}

/** Time `at` by the clocks of `zone`, as the agents read it. */
export function timeIn(at: EpochMs, zone: string): string {
	const shown = shownAt(at, zone);
	const [date, time] = new Date(shown).toISOString().slice(0, 16).split("T");
	return `${NAMES[weekdayOf(shown) - 1]}, ${date} ${time} (${zone})`;
}

/** A schedule as the coordinator's agent reads it. */
export const lookOfSchedule = ({ id, title, when, zone, next }: Schedule): ScheduleLook => {
	return { id, title, when: whenText(when, zone), next: next === NO_TIME ? "off" : timeIn(next, zone) };
};

/** What the thread of a schedule's run hears first: its task, and what it is to know of that. */
export const runText = (brief: string, when: When, zone: string) =>
	`${brief}\n\nThis is one run of a schedule (${whenText(when, zone)}): it began by itself, and maybe nobody is there. ` +
	"Ask people only what you can't go on without. Where there is nothing new and nothing to do, say so in a sentence and " +
	`call ${toolName("quiet")} right before it. Never call it here where people should see what you found, made or ` +
	"changed, also when all is done as asked.";
