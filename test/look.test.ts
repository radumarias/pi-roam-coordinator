// What the coordinator's agent is shown of its threads: all but the older ones that are done with.

import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { ThreadLook } from "../contract.ts";
import { lately, RESOLVED_SHOWN } from "../threads.ts";

const look = (at: number, resolved: boolean, state: ThreadLook["state"] = "idle"): ThreadLook => ({
	thread: ids.session(`s${at}`),
	name: `Thread ${at}`,
	state,
	line: "",
	resolved,
	startedBy: "coordinator",
	lastActivityAt: epochOf(at),
});
const times = (looks: readonly ThreadLook[]) => looks.map(({ lastActivityAt }) => lastActivityAt);

it("shows few threads whole, the last active first", () => {
	const { threads, more } = lately([look(1, true), look(3, false), look(2, true)], false);
	assert.deepEqual([times(threads), more], [[3, 2, 1], undefined]);
});

it("counts the older ones that are done with, and leaves out none that is open or at work", () => {
	const done = Array.from({ length: RESOLVED_SHOWN + 5 }, (_none, at) => look(100 + at, true));
	const looks = [look(1, false), look(2, true, "working"), ...done];
	const { threads, more } = lately(looks, false);
	assert.equal(more, 5);
	assert.equal(threads.length, RESOLVED_SHOWN + 2);
	assert.deepEqual(times(threads).slice(-3), [105, 2, 1]);
	const all = lately(looks, true);
	assert.deepEqual([all.threads.length, all.more], [looks.length, undefined]);
});
