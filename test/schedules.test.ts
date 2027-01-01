// Schedules on a real server with faux models: a run that is due becomes a thread through the queue, one missed while the
// server was off happens once, a pause holds it, and who may set one.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochOf, NO_TIME, sleep, until, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { QueuedWork, Schedule, SetSchedule, When } from "../contract.ts";
import { QueueStore } from "../queue-store.ts";
import { testRepo } from "./repo.ts";
import {
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	limitedUntil,
	modelAnswering,
	moving,
	notesOf,
	pauseAll,
	pluginCopy,
	queueOf,
	saidIn,
	say,
	script,
	sessionsIn,
	type Tea,
	TOOLS,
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

const QUIET = script(`return await ${TOOLS}quiet({});`);

const DAILY: When = { every: "week", on: [1, 2, 3, 4, 5, 6, 7], at: "09:00" };

const set = (tea: Tea, schedule: SetSchedule, who = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "configure")!.schedule(schedule, ctx));

const schedulesOf = (tea: Tea, test: (all: readonly Schedule[]) => boolean, what: string, who = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => until(withTicks(ref, "read")!.schedules, test, within(what, ctx)));

/** Has schedule `id` have been due since `at`. */
const dueSince = (tea: Tea, id: string, at: number) =>
	world.t.host.root(async (ctx) => {
		const store = await ctx.get(QueueStore, {});
		const work = { id: "run", title: "", text: "", line: "", model: null, code: false, repositories: [] };
		await store.changeSchedule({ id, coordinator: tea.coordinator, changes: { next: epochOf(at) }, work }, ctx);
	}, context);

/** Has schedule `id` be due now, and waits until it is to run again. */
async function isDue(tea: Tea, id: string) {
	await dueSince(tea, id, Date.now() - 1_000);
	// As it is, it has the server look again.
	await set(tea, { id });
	const isNext = (all: readonly Schedule[]) => all.find((one) => one.id === id)!.next > Date.now();
	await schedulesOf(tea, isNext, "the next run");
}

const threadsOf = (tea: Tea) => coordinatingAs(world, tea, async (ref, ctx) => (await ref.look({}, ctx)).threads);

describe("a schedule", () => {
	it("has a thread begin when it is due", async () => {
		const model = await modelAnswering(world, ["All leaves are fresh.", "Still fresh."]);
		const sets = script(
			`return await ${TOOLS}schedule({ title: 'Check the leaves', brief: 'See if they are fresh.', model: ${JSON.stringify(model)}, when: ${JSON.stringify(DAILY)}, zone: 'Europe/Bucharest' });`,
		);
		const looks = script(`return await ${TOOLS}look({});`);
		const tea = await coordinatorAnswering(world, [sets, "It is set.", looks, "Seen.", "Heard.", "Heard."]);
		await say(world, tea.session, "Check the leaves every day at 9");
		const [one] = await schedulesOf(tea, ({ length }) => length === 1, "the schedule");
		assert.deepEqual([one!.title, one!.when, one!.zone], ["Check the leaves", DAILY, "Europe/Bucharest"]);
		assert.ok(one!.next > Date.now());
		const answer = await saidIn(world, tea.session, (text) => text.includes("It is set."), "its answer");
		assert.match(answer, /09:00 \(Europe\/Bucharest\)/);
		assert.match(answer, /See if they are fresh\.[\s\S]*See if they are fresh\./);
		await say(world, tea.session, "What is set?");
		const seen = await saidIn(world, tea.session, (text) => text.includes("Seen."), "its look");
		assert.match(seen, /every day at 09:00/);

		await dueSince(tea, one!.id, Date.now() - 1_000);
		// Any change has the server look again; one of the name leaves the time as it was.
		await set(tea, { id: one!.id, title: "Look at the leaves" });
		const names = await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		const thread = names.get("Look at the leaves")!;
		const said = await saidIn(world, thread, (text) => text.includes("All leaves are fresh."), "its work");
		assert.match(said, /See if they are fresh\./);
		assert.match(said, /every day at 09:00/);
		const [after] = await schedulesOf(tea, ([now]) => now!.next > Date.now(), "the next run");
		assert.equal(after!.next, one!.next);
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
	});

	it("begins no thread beside one at work, and the next once that is done", async () => {
		const model = await modelAnswering(world, [callAnswer("bash", { command: "sleep 5" }), "Slow.", "Fresh."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, when: DAILY });
		await isDue(tea, id);
		const names = await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		await saidIn(world, names.get("Leaves")!, (text) => text.includes("sleep 5"), "it at work");
		await isDue(tea, id);
		assert.deepEqual(await queueOf(world, world.owner, tea, () => true, "it"), []);
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
		assert.equal((await threadsOf(tea)).length, 1);
		await isDue(tea, id);
		await eventually(async () => (await threadsOf(tea)).length === 2, "another thread");
		await saidIn(world, tea.session, (text) => text.split("Heard.").length === 3, "its report, too");
	});

	it("begins no thread beside one that goes on after its usage limit", async () => {
		const model = await modelAnswering(world, ["Began.", "Fresh."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, when: DAILY });
		await isDue(tea, id);
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
		const { thread } = (await threadsOf(tea))[0]!;
		await limitedUntil(world, tea, thread, epochOf(Date.now() + 3_600_000));
		await isDue(tea, id);
		assert.deepEqual(await queueOf(world, world.owner, tea, () => true, "it"), []);
		assert.equal((await threadsOf(tea)).length, 1);
	});

	it("begins no thread beside one that asks people something", async () => {
		const ask = script(
			`return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });`,
		);
		const model = await modelAnswering(world, [ask, "I asked.", QUIET, "None."]);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, when: DAILY });
		await isDue(tea, id);
		await notesOf(world, world.owner, tea, ([note]) => note?.asking === true, "it asking");
		await isDue(tea, id);
		assert.deepEqual(await queueOf(world, world.owner, tea, () => true, "it"), []);
		const [one, ...more] = await threadsOf(tea);
		assert.deepEqual(more, []);
		// It has nothing new to say, but still waits for an answer.
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread: one!.thread, message: "Any news?" }, ctx));
		const said = await notesOf(world, world.owner, tea, ([note]) => note?.line === "None.", "its answer");
		assert.deepEqual([said[0]!.asking, said[0]!.resolved], [true, false]);
	});

	it("has done with a run that only read and found nothing new, but with nothing its thread does later", async () => {
		const model = await modelAnswering(world, [QUIET, "All fresh.", QUIET, "Still fresh."]);
		const writes = await modelAnswering(world, [QUIET, "All swept."]);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, readOnly: true, when: DAILY });
		await isDue(tea, id);
		const noted = async (line: string) => {
			const notes = await notesOf(world, world.owner, tea, (all) => all.some((one) => one.line === line), line);
			return notes.find((one) => one.line === line)!;
		};
		const { session: thread, resolved } = await noted("All fresh.");
		assert.equal(resolved, true);
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Look again" }, ctx));
		assert.equal((await noted("Still fresh.")).resolved, false);
		const other = await set(tea, { title: "Sweep", brief: "Sweep", model: writes, when: DAILY });
		await isDue(tea, other.id);
		assert.equal((await noted("All swept.")).resolved, false);
	});

	it("begins no thread beside one the pause stopped, and none once it is off or deleted", async () => {
		const model = await modelAnswering(world, [callAnswer("bash", { command: "sleep 60" }), "Went on."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, when: DAILY });
		await isDue(tea, id);
		const names = await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		const thread = names.get("Leaves")!;
		await saidIn(world, thread, (text) => text.includes("sleep 60"), "it at work");
		await pauseAll(world, tea, true);
		await isDue(tea, id);
		const waiting = async (count: number) =>
			(await queueOf(world, world.owner, tea, ({ length }) => length === count, `${count} that wait`)).map(
				(item) => item.thread,
			);
		assert.deepEqual(await waiting(1), [thread]);
		const others: string[] = [];
		for (const title of ["Off", "Deleted"]) {
			const other = await set(tea, { title, brief: "Look", model, when: DAILY });
			await isDue(tea, other.id);
			others.push(other.id);
		}
		assert.deepEqual(await waiting(3), [thread, "", ""]);
		// What waits is as its schedule is now.
		await set(tea, { id: others[0]!, title: "Cups", brief: "Look at the cups", readOnly: true });
		const isRenamed = (all: readonly QueuedWork[]) => all.some(({ title }) => title === "Cups");
		const renamed = await queueOf(world, world.owner, tea, isRenamed, "its new name");
		assert.match(renamed.find(({ title }) => title === "Cups")!.id, /^reads-/);
		await set(tea, { id: others[0]!, on: false });
		await coordinatingAs(world, tea, (ref, ctx) => ref.unschedule({ id: others[1]! }, ctx));
		assert.deepEqual(await waiting(1), [thread]);
		await pauseAll(world, tea, false);
		await saidIn(world, thread, (text) => text.includes("Went on."), "it going on");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
		assert.equal((await threadsOf(tea)).length, 1);
	});

	it("runs once for all it missed while the server was off", async () => {
		const model = await modelAnswering(world, ["Fresh.", "Fresh."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, when: { every: "hours", hours: 1 } });
		await dueSince(tea, id, Date.now() - 5 * 3_600_000);
		world = { ...world, t: await world.t.restart(context) };
		await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
		const [one] = await schedulesOf(tea, ([now]) => now!.next > Date.now(), "the next run");
		assert.ok(one!.next > Date.now() + 3_000_000);
		assert.equal((await threadsOf(tea)).length, 1);
	});

	it("waits while all work is paused, and once only", async () => {
		const model = await modelAnswering(world, ["Fresh."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		await pauseAll(world, tea, true);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, readOnly: true, when: DAILY });
		for (let times = 0; times < 2; times++) {
			await dueSince(tea, id, Date.now() - 1_000);
			await set(tea, { id, title: "Leaves" });
			await schedulesOf(tea, ([now]) => now!.next > Date.now(), "the next run");
		}
		const waits = await queueOf(world, world.owner, tea, ({ length }) => length > 0, "the run");
		assert.deepEqual(
			waits.map(({ title }) => title),
			["Leaves"],
		);
		await pauseAll(world, tea, false);
		await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		await eventually(async () => (await threadsOf(tea))[0]?.readOnly === true, "that it only reads");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
	});

	it("waits for a coordinator that is archived, and has done with a run that needs nothing", async () => {
		const model = await modelAnswering(world, [QUIET, "Fresh."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, readOnly: true, when: DAILY });
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived }, ctx));
		await archive(true);
		const was = Date.now() - 1_000;
		await dueSince(tea, id, was);
		await set(tea, { id, title: "Check" });
		await sleep(1_000, context);
		const [away] = await schedulesOf(tea, () => true, "it");
		assert.deepEqual([away!.title, away!.next], ["Check", was]);
		await archive(false);
		await set(tea, { id, title: "Leaves" });
		await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		await notesOf(world, world.owner, tea, ([note]) => note?.resolved === true, "it done with");
	});

	it("has done with a run that needs nothing also where a pause stopped it in between", async () => {
		const sleeps = callAnswer("bash", { command: "sleep 60" });
		const model = await modelAnswering(world, [sleeps, QUIET, "Fresh."]);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, readOnly: true, when: DAILY });
		await isDue(tea, id);
		const names = await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		await saidIn(world, names.get("Leaves")!, (text) => text.includes("sleep 60"), "it at work");
		await pauseAll(world, tea, true);
		await pauseAll(world, tea, false);
		const [note] = await notesOf(world, world.owner, tea, ([one]) => one?.line === "Fresh.", "its answer");
		assert.equal(note!.resolved, true);
	});

	it("begins no thread beside one whose folder couldn't be made", async () => {
		const model = await modelAnswering(world, ["Written."]);
		const { root } = await testRepo(world.t.home);
		const tea = await coordinatorAnswering(world, ["Broken."], { folder: root });
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.setWork({ base: "release" }, ctx),
		);
		const { id } = await set(tea, { title: "Leaves", brief: "Look", model, when: DAILY });
		await isDue(tea, id);
		await saidIn(world, tea.session, (text) => text.includes("Broken."), "the failure");
		await isDue(tea, id);
		assert.deepEqual(await queueOf(world, world.owner, tea, () => true, "it"), []);
		assert.equal((await threadsOf(tea)).length, 1);
	});

	it("goes away after its one time, and rests while it is off", async () => {
		const model = await modelAnswering(world, ["Fresh."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const { id } = await set(tea, {
			title: "Once",
			brief: "Look",
			model,
			when: { every: "once", date: "2099-01-02", at: "10:15" },
			zone: "UTC",
		});
		const { id: rests } = await set(tea, { title: "Rests", brief: "Look", model, when: DAILY });
		await set(tea, { id: rests, on: false });
		await schedulesOf(tea, (all) => all.some(({ next }) => next === NO_TIME), "one off");
		await dueSince(tea, id, Date.now() - 1_000);
		await set(tea, { id, title: "Once" });
		await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "its thread");
		const [left, ...more] = await schedulesOf(tea, ({ length }) => length === 1, "the other");
		assert.deepEqual([left!.title, left!.next, more], ["Rests", NO_TIME, []]);
		const { next } = await set(tea, { id: rests, on: true });
		assert.ok(next > Date.now());
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
	});
});

describe("who sets a schedule", () => {
	it("is whoever configures the workspace and its coordinator, not a thread, a participant or a guest", async () => {
		const model = await modelAnswering(world, ["Done."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const made = await set(tea, { title: "Leaves", brief: "Look into it", when: DAILY });
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		// A thread's agents hold the same tick, so the server says no.
		await assert.rejects(
			coordinatingAs(world, { ...tea, session: thread! }, (ref, ctx) =>
				ref.schedule({ id: made.id, on: false }, ctx),
			),
			/only the workspace's coordinator/,
		);
		const helper = await person(world.t, { name: "Pa", in: [tea.place], role: "participant" }, context);
		await coordinating(world, helper, tea, async (ref, ctx) => {
			assert.equal(withTicks(ref, "configure"), undefined);
			assert.equal((await withTicks(ref, "read")!.scheduled({ id: made.id }, ctx)).brief, "Look into it");
		});
		const guest = await person(world.t, { name: "Gu", in: [thread!], role: "editor" }, context);
		await coordinating(world, guest, { ...tea, place: thread! }, async (ref, ctx) => {
			const read = withTicks(ref, "read")!;
			assert.deepEqual(await until(read.schedules, () => true, ctx), []);
			await assert.rejects(read.scheduled({ id: made.id }, ctx), /isn't yours/);
			const configure = withTicks(ref, "configure");
			if (configure !== undefined) {
				await assert.rejects(configure.schedule({ id: made.id, on: false }, ctx), /workspace/);
				await assert.rejects(configure.unschedule({ id: made.id }, ctx), /workspace/);
			}
		});
		await coordinatingAs(world, tea, async (ref, ctx) => {
			await ref.unschedule({ id: made.id }, ctx);
			await assert.rejects(ref.unschedule({ id: made.id }, ctx), /no schedule/);
		});
	});

	it("is told what is wrong with it", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const whole = { title: "Leaves", brief: "Look", when: DAILY };
		await assert.rejects(set(tea, { title: "Leaves", when: DAILY }), /brief/);
		await assert.rejects(set(tea, { ...whole, zone: "Bucharest" }), /time zone/);
		await assert.rejects(
			set(tea, { ...whole, when: { every: "once", date: "2020-01-02", at: "10:15" } }),
			/no such time ahead/,
		);
		await assert.rejects(set(tea, { id: "gone", title: "Cups" }), /no schedule/);
		const days = { every: "week", on: [5, 1, 5], at: "09:00" } as const;
		assert.deepEqual((await set(tea, { ...whole, when: { ...days, on: [...days.on] } })).when, {
			...days,
			on: [1, 5],
		});
		// One that stays as it is keeps its time; another time moves it.
		const { id, next } = await set(tea, { ...whole, zone: "UTC" });
		assert.equal((await set(tea, { id, brief: "Look closely" })).next, next);
		const { id: hourly, next: then } = await set(tea, { ...whole, when: { hours: 5, every: "hours" } });
		assert.equal((await set(tea, { id: hourly, when: { every: "hours", hours: 5 } })).next, then);
		assert.equal((await set(tea, { id: hourly, on: true })).next, then);
		assert.notEqual((await set(tea, { id, zone: "Asia/Tokyo" })).next, next);
	});
});
