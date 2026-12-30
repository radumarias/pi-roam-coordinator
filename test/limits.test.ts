// Runs that end at their model's usage limit, on a real server with faux models: they go on by themselves once it is
// time, a thread as well as the coordinator, unless people or the coordinator keep them from it. A faux model can't
// fail, so a run that did is told of as a session's worker would.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	epochOf,
	NO_TIME,
	type PiRoamPrincipal,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { Limited } from "../contract.ts";
import { TRIES_MAX } from "../limit.ts";
import { LimitStore } from "../limit-store.ts";
import type { Run } from "../run.ts";
import {
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	modelAnswering,
	newSession,
	notesOf,
	noticesFor,
	pauseAll,
	pluginCopy,
	reportingAs,
	saidIn,
	say,
	type Tea,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let plugin: string;

beforeEach(async () => {
	plugin = await pluginCopy();
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

const LIMIT = "model_error: You have hit your ChatGPT usage limit (plus plan). Try again in ~90 min.";

/** What the next run of a session is numbered: after all it has. */
let runs = 1_000;

/** Has a run of `session` end as its worker tells it, by default at a usage limit. */
const ends = (tea: Tea, session: SessionId, over: Partial<Run> = {}) =>
	reportingAs(world, tea, session, (ref, ctx) => {
		const run = { run: runs++, outcome: "failed" as const, text: LIMIT, said: [], asks: [], work: true, news: true };
		return ref.ended({ ...run, endedAt: epochNow(), before: NO_TIME, ...over }, ctx);
	});

const inStore = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => world.t.host.root(fn, context);

/** How `session` stands in the store. */
const kept = (session: SessionId) => inStore(async (ctx) => (await ctx.get(LimitStore, {})).of({ session }, ctx));

/** Has it be time for `session` now, after `tries`, which the end of a run of `by` has the loop see. */
async function isTime(tea: Tea, session: SessionId, by: SessionId, tries = 1) {
	const { coordinator } = tea;
	await inStore(async (ctx) =>
		(await ctx.get(LimitStore, {})).put({ coordinator, session, tries, at: epochOf(epochNow() - 1) }, ctx),
	);
	await ends(tea, by, { outcome: "answered", text: "", news: false, work: false });
}

/** The sessions that go on by themselves as the owner sees them, once `test` holds. */
const limitsOf = (tea: Tea, test: (limits: readonly Limited[]) => boolean, what: string) =>
	coordinating(world, world.owner, tea, (ref, ctx) => until(withTicks(ref, "read")!.limits, test, within(what, ctx)));

/** A thread "Green" of `tea` that did its first task, and answers `more`. */
async function green(tea: Tea, ...more: readonly string[]): Promise<SessionId> {
	const model = await modelAnswering(world, ["Began.", ...more]);
	const started = await coordinatingAs(world, tea, (ref, ctx) =>
		ref.start({ title: "Green", brief: "Do it", model }, ctx),
	);
	await saidIn(world, tea.session, (text) => text.includes("Heard one."), "its first report");
	return started.thread!;
}

describe("a run that ends at its model's usage limit", () => {
	it("goes on by itself once that resets, and people and the coordinator see when", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard of the limit.", "Heard it done."]);
		const thread = await green(tea, "All done.");
		const from = epochNow();
		await ends(tea, thread);
		const [limited] = await limitsOf(tea, ({ length }) => length === 1, "it waits");
		assert.equal(limited!.session, thread);
		const minutes = Math.round((limited!.at - from) / 60_000);
		assert.equal(minutes, 91);
		await saidIn(world, tea.session, (text) => text.includes("Heard of the limit."), "the report");
		const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.equal(threads[0]!.goesOnAt, limited!.at);
		assert.equal(threads[0]!.line, "It reached its model's usage limit.");
		// Nobody needs to do anything, so no alert.
		assert.deepEqual(await noticesFor(world, world.owner, tea, () => true, "no notice"), []);

		world = { ...world, t: await world.t.restart(context) };
		await isTime(tea, thread, tea.session);
		await saidIn(
			world,
			thread,
			(text) => text.includes("Your last run ended at your model's usage limit"),
			"it told",
		);
		await saidIn(world, thread, (text) => text.includes("All done."), "it done");
		await saidIn(world, tea.session, (text) => text.includes("Heard it done."), "the last report");
		assert.equal(await kept(thread), null);
	});

	it("waits longer each time, says nothing of that, and is left to people after the last try", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard of the limit.", "Heard it gave up."]);
		const thread = await green(tea);
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		await saidIn(world, tea.session, (text) => text.includes("Heard of the limit."), "the report");
		const { coordinator } = tea;
		const tried = (tries: number) =>
			inStore(async (ctx) =>
				(await ctx.get(LimitStore, {})).put({ coordinator, session: thread, tries, at: NO_TIME }, ctx),
			);
		await tried(1);
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		const second = await kept(thread);
		assert.equal(second?.tries, 2);
		assert.equal(Math.round((second!.at - epochNow()) / 60_000), 10);
		// Someone gave it more meanwhile: no try of ours.
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		assert.equal((await kept(thread))?.tries, 2);

		await tried(TRIES_MAX);
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		assert.equal(await kept(thread), null);
		await saidIn(world, tea.session, (text) => text.includes("Heard it gave up."), "that it gave up");
		const [notice] = await noticesFor(world, world.owner, tea, ({ length }) => length === 1, "the alert");
		assert.equal(notice!.event, "fails");
	});

	it("stays as it is once the coordinator stops it or someone resolves it", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard of the limit.", "Again."]);
		const thread = await green(tea);
		await ends(tea, thread);
		assert.deepEqual(await coordinatingAs(world, tea, (ref, ctx) => ref.stop({ thread }, ctx)), { stopped: true });
		assert.equal(await kept(thread), null);
		await ends(tea, thread);
		assert.notEqual(await kept(thread), null);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		assert.equal(await kept(thread), null);
	});

	it("waits for the pause to end, and does nothing where it is at work by then", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard of the limit.", "Heard it done."]);
		const thread = await green(tea, "All done.");
		await ends(tea, thread);
		await saidIn(world, tea.session, (text) => text.includes("Heard of the limit."), "the report");
		await pauseAll(world, tea, true);
		await isTime(tea, thread, tea.session);
		await eventually(async () => (await kept(thread))?.at === NO_TIME, "it is given");
		const { queue } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.equal(queue?.length, 1);
		await pauseAll(world, tea, false);
		await saidIn(world, thread, (text) => text.includes("All done."), "it done");
	});

	it("goes on in the coordinator's own chat, too", async () => {
		const tea = await coordinatorAnswering(world, ["Hi.", "Went on."]);
		await say(world, tea.session, "Hello");
		await saidIn(world, tea.session, (text) => text.includes("Hi."), "its answer");
		const other = await newSession(world, tea.place, "Black tea");
		await ends(tea, tea.session);
		assert.equal((await kept(tea.session))?.tries, 1);
		await isTime(tea, tea.session, other);
		await saidIn(world, tea.session, (text) => text.includes("Went on."), "it gone on");
		await eventually(async () => (await kept(tea.session)) === null, "it forgotten");
	});

	it("leaves other failures to people as before", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard it failed."]);
		const thread = await green(tea);
		await ends(tea, thread, { text: "model_error: 401 invalid x-api-key" });
		await saidIn(world, tea.session, (text) => text.includes("Heard it failed."), "the report");
		assert.equal(await kept(thread), null);
		const notes = await notesOf(world, world.owner, tea, ([note]) => note?.line.includes("401") === true, "its line");
		assert.equal(notes.length, 1);
	});
});
