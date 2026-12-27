// The bell the loop over the threads' folders waits at (`bell.ts`): no ring is overlooked, and a wait leaves nothing behind.

import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { it } from "node:test";
import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Bell } from "../bell.ts";

/** All a bell takes of a context: its signal. */
const until = (abortSignal: AbortSignal) => ({ abortSignal }) as unknown as Ctx<PiRoamPrincipal>;

it("wakes who waits, keeps a ring for the next who does, and ends with its time", async () => {
	const bell = new Bell();
	const ctx = until(new AbortController().signal);
	const waits = bell.wait(60_000, ctx);
	bell.ring();
	assert.equal(await waits, true);
	bell.ring();
	assert.equal(await bell.wait(60_000, ctx), true);
	assert.equal(await bell.wait(1, ctx), false);
});

it("leaves nothing on the context it waited with, and ends with that", async () => {
	const bell = new Bell();
	const control = new AbortController();
	for (let i = 0; i < 5; i++) await bell.wait(1, until(control.signal));
	assert.equal(getEventListeners(control.signal, "abort").length, 0);
	const waits = bell.wait(60_000, until(control.signal));
	control.abort();
	await assert.rejects(waits);
});
