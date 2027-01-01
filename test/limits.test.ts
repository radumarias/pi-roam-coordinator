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
import type { Limited, QueuedWork } from "../contract.ts";
import { TRIES_MAX } from "../limit.ts";
import { LimitStore } from "../limit-store.ts";
import { sweep } from "../reports.ts";
import type { Run } from "../run.ts";
import { CoordinatorStore } from "../store.ts";
import { Turns } from "../turns.ts";
import {
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	limitedUntil,
	modelAnswering,
	moving,
	newSession,
	notesOf,
	noticesFor,
	pauseAll,
	pluginCopy,
	queueOf,
	reportingAs,
	saidIn,
	say,
	script,
	setPrivate,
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
	await limitedUntil(world, tea, session, epochOf(epochNow() - 1), tries);
	await ends(tea, by, { outcome: "answered", text: "", news: false, work: false });
}

/** One sweep, to which what a run said counts as told or missed after `arrivesMs`. */
function swept(arrivesMs = 30_000): Promise<void> {
	const looks = { workers: () => world.t.workers(context), started: new Map(), arrivesMs };
	return world.t.host.root((ctx) => sweep(world.t.host, new Turns(), looks, ctx), context);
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
		const tea = await coordinatorAnswering(world, [
			"Heard one.",
			"Heard of the limit.",
			"Heard again.",
			"Heard it gave up.",
		]);
		const thread = await green(tea);
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		await saidIn(world, tea.session, (text) => text.includes("Heard of the limit."), "the report");
		const tried = (tries: number) => limitedUntil(world, tea, thread, NO_TIME, tries);
		await tried(1);
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		const second = await kept(thread);
		assert.equal(second?.tries, 2);
		assert.equal(Math.round((second!.at - epochNow()) / 60_000), 10);
		assert.equal((await saidIn(world, tea.session, () => true, "its chat")).includes("Heard again."), false);
		// Someone gave it more meanwhile: no try of ours, and what they gave waits, which is news.
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests" });
		assert.equal((await kept(thread))?.tries, 2);
		await saidIn(world, tea.session, (text) => text.includes("Heard again."), "that it waits");

		// One that got on with its work before it reached the limit again begins anew.
		await limitedUntil(world, tea, thread, NO_TIME, 5);
		await ends(tea, thread, { text: "model_error: 429 Too Many Requests", calls: 5 });
		assert.equal((await kept(thread))?.tries, 1);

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

	it("is looked at again later while its session is at work, and forgotten once its word is taken back", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard."]);
		const wait = script("await new Promise((done) => setTimeout(done, 60_000));");
		const thread = await green(tea, wait);
		await say(world, thread, "And this");
		await eventually(async () => {
			const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
			return threads[0]!.state === "working";
		}, "it at work");
		await isTime(tea, thread, tea.session);
		await eventually(async () => ((await kept(thread))?.at ?? NO_TIME) > epochNow() + 30_000, "it put off");
		await pauseAll(world, tea, true);
		await eventually(async () => {
			const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
			return threads[0]!.state !== "working";
		}, "it stopped");
		const other = await newSession(world, tea.place, "Black tea");
		await isTime(tea, other, tea.session);
		const queue = await queueOf(
			world,
			world.owner,
			tea,
			(all) => all.some((one) => one.thread === other),
			"its word",
		);
		const { id } = queue.find((one) => one.thread === other)!;
		assert.equal((await kept(other))?.at, NO_TIME);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.arrange({ id, to: "out" }, ctx),
		);
		assert.equal(await kept(other), null);
	});

	it("isn't told to one that ran meanwhile, nor called off with other work", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one."]);
		const thread = await green(tea, "Tested.");
		await pauseAll(world, tea, true);
		await isTime(tea, thread, tea.session);
		const waiting = (count: number, what: string) =>
			queueOf(world, world.owner, tea, ({ length }) => length === count, what);
		await waiting(1, "its word");
		await ends(tea, thread, { outcome: "answered", text: "Did it.", work: false });
		await waiting(0, "none any more");
		assert.equal(await kept(thread), null);

		await limitedUntil(world, tea, thread, epochOf(epochNow() + 3_600_000));
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "The docs, too." }, ctx));
		const [{ id }] = (await waiting(1, "what it was told")) as [QueuedWork];
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.arrange({ id, to: "out" }, ctx),
		);
		assert.notEqual(await kept(thread), null);

		// Told more while its word waits, it has work of its own again.
		await isTime(tea, thread, tea.session);
		await waiting(1, "its word again");
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "The tests, too." }, ctx));
		assert.notEqual(await kept(thread), null);
		await pauseAll(world, tea, false);
		await saidIn(world, thread, (text) => text.includes("Tested."), "it done");
		assert.equal(await kept(thread), null);
	});

	it("goes on in the project it was moved to", async () => {
		const [tea, other] = [
			await coordinatorAnswering(world, ["Heard one."]),
			await coordinatorAnswering(world, ["Hi."]),
		];
		const thread = await green(tea, "All done.");
		await limitedUntil(world, tea, thread, epochOf(epochNow() + 3_600_000));
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: thread, to: other.place }, ctx));
		await isTime(tea, thread, tea.session);
		await saidIn(world, thread, (text) => text.includes("All done."), "it done there");
	});

	it("goes on in the project it was moved to while its word waited in the queue", async () => {
		const [tea, other] = [
			await coordinatorAnswering(world, ["Heard one."]),
			await coordinatorAnswering(world, ["Hi."]),
		];
		const thread = await green(tea, "All done.");
		await pauseAll(world, tea, true);
		await isTime(tea, thread, tea.session);
		await queueOf(world, world.owner, tea, ({ length }) => length === 1, "its word");
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: thread, to: other.place }, ctx));
		await swept();
		await ends(other, other.session, { outcome: "answered", text: "", news: false, work: false });
		await saidIn(world, thread, (text) => text.includes("All done."), "it done there");
	});

	it("isn't promised to one that was resolved at work, nor kept for one that ran unseen", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard.", "Heard."]);
		const thread = await green(tea);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		await ends(tea, thread);
		assert.equal(await kept(thread), null);

		await limitedUntil(world, tea, thread, epochOf(epochNow() + 3_600_000));
		await inStore(async (ctx) => {
			const store = await ctx.get(CoordinatorStore, {});
			await store.setThread({ coordinator: tea.coordinator, session: thread, touchedAt: epochOf(1) }, ctx);
		});
		await swept(-1_000);
		assert.equal(await kept(thread), null);
	});

	it("isn't promised to one that waits for an answer", async () => {
		const ask = script(
			"return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });",
		);
		const tea = await coordinatorAnswering(world, ["Heard one."]);
		const thread = await green(tea, ask, "I asked.");
		await say(world, thread, "Ask me");
		await notesOf(world, world.owner, tea, ([note]) => note?.asking === true, "it asking");
		await ends(tea, thread);
		assert.equal(await kept(thread), null);
	});

	it("isn't promised to a Private thread", async () => {
		const tea = await coordinatorAnswering(world, ["Heard one."]);
		const thread = await green(tea);
		await setPrivate(world, thread, true);
		await ends(tea, thread);
		assert.equal(await kept(thread), null);
	});

	it("goes on in the coordinator's own chat, too", async () => {
		const tea = await coordinatorAnswering(world, ["Went on."]);
		const other = await newSession(world, tea.place, "Black tea");
		await ends(tea, tea.session);
		assert.equal((await kept(tea.session))?.tries, 1);
		const [notice] = await noticesFor(world, world.owner, tea, ({ length }) => length === 1, "people told");
		assert.deepEqual([notice!.event, notice!.session], ["fails", tea.session]);
		assert.match(notice!.text, /It goes on by itself at /);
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
