// When a schedule runs next (`schedule.ts`): by the wall clock of its time zone, also where that is put forward or back.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { When } from "../contract.ts";
import { runTime } from "../messages.ts";
import { isZone, nextRun, ownZone, runText, timeIn, whenText } from "../schedule.ts";

const ZONE = "Europe/Bucharest";
const WEEKDAYS = [1, 2, 3, 4, 5];
const at = (text: string) => epochOf(Date.parse(text));

/** The next run of `when` after `from`, as UTC. */
const next = (when: When, from: string, zone = ZONE) => {
	const found = nextRun(when, zone, at(from));
	return found === undefined ? undefined : new Date(found).toISOString().slice(0, 16);
};

describe("the next run", () => {
	it("is on the next of the chosen days, at the hour the zone's clocks show", () => {
		const weekdays: When = { every: "week", on: WEEKDAYS, at: "09:00" };
		// A Wednesday, two hours ahead of UTC.
		assert.equal(next(weekdays, "2026-12-30T06:59Z"), "2026-12-30T07:00");
		assert.equal(next(weekdays, "2026-12-30T07:00Z"), "2026-12-31T07:00");
		assert.equal(next(weekdays, "2027-01-01T08:00Z"), "2027-01-04T07:00");
		assert.equal(next({ every: "week", on: [3], at: "09:00" }, "2026-12-30T07:00Z"), "2027-01-06T07:00");
		// Already Thursday there.
		assert.equal(next({ every: "week", on: [4], at: "00:30" }, "2026-12-30T22:15Z"), "2026-12-30T22:30");
		assert.equal(next(weekdays, "2026-12-30T07:00Z", "America/New_York"), "2026-12-30T14:00");
	});

	it("keeps its hour when the clocks change, and happens once where they show it twice or never", () => {
		const daily = (time: string): When => ({ every: "week", on: [1, 2, 3, 4, 5, 6, 7], at: time });
		assert.equal(next(daily("09:00"), "2026-03-28T08:00Z"), "2026-03-29T06:00");
		assert.equal(next(daily("09:00"), "2026-10-24T08:00Z"), "2026-10-25T07:00");
		// 03:00 becomes 04:00 on 29 March: half past three there is half past four.
		assert.equal(next(daily("03:30"), "2026-03-28T02:00Z"), "2026-03-29T01:30");
		assert.equal(next(daily("03:30"), "2026-03-29T01:30Z"), "2026-03-30T00:30");
		// 04:00 becomes 03:00 on 25 October: the first half past three counts.
		assert.equal(next(daily("03:30"), "2026-10-24T12:00Z"), "2026-10-25T00:30");
		assert.equal(next(daily("03:30"), "2026-10-25T00:30Z"), "2026-10-26T01:30");
	});

	it("is on a month's last day where it lacks the one asked for", () => {
		const last: When = { every: "month", day: 31, at: "08:00" };
		assert.equal(next(last, "2027-01-31T06:00Z"), "2027-02-28T06:00");
		assert.equal(next(last, "2027-02-28T06:00Z"), "2027-03-31T05:00");
		assert.equal(next({ every: "month", day: 1, at: "08:00" }, "2026-12-30T07:00Z"), "2027-01-01T06:00");
	});

	it("is so many hours later, or the one time asked for, until that is over", () => {
		assert.equal(next({ every: "hours", hours: 6 }, "2026-12-30T07:10Z"), "2026-12-30T13:10");
		const once: When = { every: "once", date: "2027-01-02", at: "10:15" };
		assert.equal(next(once, "2026-12-30T07:00Z"), "2027-01-02T08:15");
		assert.equal(next(once, "2027-01-02T08:15Z"), undefined);
		// No such day.
		assert.equal(next({ every: "once", date: "2027-02-30", at: "10:15" }, "2026-12-30T07:00Z"), undefined);
	});
});

it("knows a time zone from any other word", () => {
	assert.equal(isZone(ZONE), true);
	assert.equal(isZone("UTC"), true);
	for (const other of ["", "Bucharest", "Europe/Nowhere"]) assert.equal(isZone(other), false);
	assert.equal(isZone(ownZone()), true);
});

it("says in words when it runs", () => {
	const texts = (
		[
			{ every: "week", on: [1, 2, 3, 4, 5, 6, 7], at: "09:00" },
			{ every: "week", on: WEEKDAYS, at: "09:00" },
			{ every: "week", on: [1, 6], at: "09:00" },
			{ every: "month", day: 2, at: "08:30" },
			{ every: "hours", hours: 1 },
			{ every: "hours", hours: 6 },
			{ every: "once", date: "2027-01-02", at: "10:15" },
		] as When[]
	).map((when) => whenText(when, ZONE));
	assert.deepEqual(texts, [
		"every day at 09:00 (Europe/Bucharest)",
		"every weekday at 09:00 (Europe/Bucharest)",
		"every Monday and Saturday at 09:00 (Europe/Bucharest)",
		"every month on day 2 at 08:30 (Europe/Bucharest)",
		"every hour",
		"every 6 hours",
		"once, on 2027-01-02 at 10:15 (Europe/Bucharest)",
	]);
	assert.equal(timeIn(at("2026-12-31T07:00Z"), ZONE), "Thursday, 2026-12-31 09:00 (Europe/Bucharest)");
	const text = runText("Check the dependencies.", { every: "week", on: WEEKDAYS, at: "09:00" }, ZONE);
	assert.match(text, /^Check the dependencies\.\n\n/);
	assert.match(text, /every weekday at 09:00/);
	assert.match(text, /nothing new and nothing to do[^.]*quiet/);
	assert.match(text, /Never call it here where people should see/);
});

it("is shown to people by its zone's clocks, or by their own where their browser doesn't know that zone", () => {
	const next = at("2026-12-31T07:00Z");
	assert.match(runTime(next, ZONE, true), /09:00/);
	const own = Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(next);
	assert.ok(runTime(next, "Nowhere/Town", true).includes(own));
});

it("falls back to UTC where the computer names no time zone, or one nobody knows", () => {
	const { resolvedOptions } = Intl.DateTimeFormat.prototype;
	const named = (timeZone: string | undefined) => {
		// Cast: what some computers give, against its type.
		Intl.DateTimeFormat.prototype.resolvedOptions = () => ({ timeZone }) as Intl.ResolvedDateTimeFormatOptions;
		return ownZone();
	};
	try {
		assert.deepEqual([undefined, "Etc/Unknown", ZONE].map(named), ["UTC", "UTC", ZONE]);
	} finally {
		Intl.DateTimeFormat.prototype.resolvedOptions = resolvedOptions;
	}
});
