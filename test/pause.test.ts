// All work paused and gone on with, on a real server with faux models: threads at work stop, what is given meanwhile
// waits, also over a restart, and once it goes on each takes up its work again.

import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { PauseStore } from "../pause-store.ts";
import { testRepo } from "./repo.ts";
import {
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	foldersOf,
	modelAnswering,
	moving,
	pluginCopy,
	queueOf,
	saidIn,
	say,
	script,
	sessionsIn,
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

/** Pauses all work of `tea`, or has it go on, as the owner. */
const pause = (tea: Tea, paused: boolean) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setPaused({ paused }, ctx));

const look = (tea: Tea) => coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));

describe("all work paused", () => {
	it("stops, holds what is given and goes on where it was, a restart between", async () => {
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 120" }), "Went on.", "And that."]);
		const model = await modelAnswering(world, ["Done."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard.", "Heard."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model: slow }, ctx),
		);
		await saidIn(world, thread!, (text) => text.includes("sleep 120"), "it at work");
		// Heard at the run's end, which a stop would drop.
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread: thread!, message: "The docs, too." }, ctx));
		await world.t.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: thread! });
			const author = { kind: "agent", session: thread!, name: "Another" } as const;
			await control.send({ text: "Mind the tests.", author, requestId: "other" }, ctx);
		}, context);
		await pause(tea, true);
		await eventually(async () => (await look(tea)).working === 0, "it stopped");
		assert.equal((await look(tea)).paused, true);
		const two = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "Two", brief: "Do Two", model }, ctx),
		);
		assert.deepEqual([two.thread, two.queued?.paused], [undefined, true]);
		const told = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.tell({ thread: thread!, message: "In green, too." }, ctx),
		);
		assert.equal(told.queued?.paused, true);
		world = { ...world, t: await world.t.restart(context) };
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			until(withTicks(ref, "read")!.paused, (paused) => paused, within("still paused", ctx)),
		);
		// Longer than the queue takes to give what may go.
		await new Promise((done) => setTimeout(done, 1_500));
		assert.equal((await queueOf(world, world.owner, tea, () => true, "it")).length, 2);
		assert.equal((await look(tea)).working, 0);

		await pause(tea, false);
		const said = await saidIn(world, thread!, (text) => text.includes("Went on."), "it going on");
		assert.match(said, /In green, too\./);
		assert.match(said, /goes on[\s\S]*The docs, too\.[\s\S]*Another[\s\S]*Mind the tests\./);
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 3, "the second");
		await saidIn(world, names.get("Two")!, (text) => text.includes("Done."), "the second's work");
		await queueOf(world, world.owner, tea, (all) => all.length === 0, "nothing left");
		assert.equal((await look(tea)).paused, undefined);
		// The coordinator hears of what came of the work, not of the pause.
		assert.doesNotMatch(
			await saidIn(world, tea.session, (text) => text.includes("Went on."), "its report"),
			/stopped/,
		);
	});

	it("stops subagents, too, and the agent their end wakes", async () => {
		const slow = callAnswer("bash", { command: "sleep 120" });
		const helper = await modelAnswering(world, [slow, "Helped."]);
		const spawn = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(helper)} });`;
		const model = await modelAnswering(world, [script(spawn), "The helper is at it.", slow, "Went on."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard.", "Heard."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		await saidIn(world, tea.session, (text) => text.includes("The helper is at it."), "its own run's end");
		await eventually(async () => (await look(tea)).working === 1, "the helper at work");
		await pause(tea, true);
		await eventually(async () => (await look(tea)).working === 0, "all quiet");
		await new Promise((done) => setTimeout(done, 1_500));
		assert.equal((await look(tea)).working, 0);
		assert.doesNotMatch(await saidIn(world, thread!, () => true, "nothing"), /Went on/);
		await pause(tea, false);
		await saidIn(world, thread!, (text) => text.includes("Went on."), "it going on");
	});

	it("holds the brief of a thread opened again meanwhile", async () => {
		const repo = await testRepo(world.t.home);
		const model = await modelAnswering(world, ["Done."]);
		const tea = await coordinatorAnswering(world, ["Heard."], { folder: repo.root });
		const go = join(world.t.home, "go");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.setWork({ setup: `while [ ! -e '${go}' ]; do sleep 0.1; done` }, ctx),
		);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		const resolve = (resolved: boolean) =>
			coordinating(world, world.owner, tea, (ref, ctx) =>
				withTicks(ref, "mark")!.setResolved({ thread: thread!, resolved }, ctx),
			);
		await resolve(true);
		await writeFile(go, "");
		await foldersOf(world, world.owner, tea, ([folder]) => folder?.state === "ready", "its folder");
		await pause(tea, true);
		await resolve(false);
		await new Promise((done) => setTimeout(done, 1_500));
		assert.doesNotMatch(await saidIn(world, thread!, () => true, "nothing"), /Do One/);
		await pause(tea, false);
		assert.match(await saidIn(world, thread!, (text) => text.includes("Done."), "its work"), /Do One/);
	});

	it("holds the brief of a thread whose folder was being made ready", async () => {
		const repo = await testRepo(world.t.home);
		const model = await modelAnswering(world, ["Done."]);
		const tea = await coordinatorAnswering(world, ["Heard."], { folder: repo.root });
		const go = join(world.t.home, "go");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.setWork({ setup: `while [ ! -e '${go}' ]; do sleep 0.1; done` }, ctx),
		);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		await pause(tea, true);
		await writeFile(go, "");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			until(
				withTicks(ref, "read")!.folders,
				({ rows }) => rows.length === 1 && rows[0]!.state !== "preparing",
				within("its folder", ctx),
			),
		);
		assert.doesNotMatch(await saidIn(world, thread!, () => true, "nothing"), /Do One/);
		await pause(tea, false);
		assert.match(await saidIn(world, thread!, (text) => text.includes("Done."), "its work"), /Do One/);
	});

	it("finishes a pause that a restart cut off", async () => {
		const slow = callAnswer("bash", { command: "sleep 120" });
		const model = await modelAnswering(world, [slow, "Went on.", "And that."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		await saidIn(world, thread!, (text) => text.includes("sleep 120"), "it at work");
		// As if the server stopped before the thread did.
		await world.t.host.root(
			async (ctx) => (await ctx.get(PauseStore, {})).pause({ coordinator: tea.coordinator }, ctx),
			context,
		);
		world = { ...world, t: await world.t.restart(context) };
		await queueOf(world, world.owner, tea, ([one]) => one?.thread === thread, "its word to go on");
		await eventually(async () => (await look(tea)).working === 0, "it stopped");
		await pause(tea, false);
		await saidIn(world, thread!, (text) => text.includes("Went on."), "it going on");
	});

	it("has one go on that a person wrote in after it was resolved, once the coordinator is back", async () => {
		const slow = callAnswer("bash", { command: "sleep 120" });
		const model = await modelAnswering(world, ["Done.", slow, "Went on.", "And that."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "its report");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread: thread!, resolved: true }, ctx),
		);
		await say(world, thread!, "The docs, too");
		await saidIn(world, thread!, (text) => text.includes("sleep 120"), "at work for a person");
		await pause(tea, true);
		assert.equal((await queueOf(world, world.owner, tea, () => true, "it")).length, 1);
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived }, ctx));
		await archive(true);
		await assert.rejects(pause(tea, false), /archived or elsewhere/);
		await archive(false);
		await pause(tea, false);
		await saidIn(world, thread!, (text) => text.includes("Went on."), "it going on");
	});

	it("leaves what is resolved so, and asked again stops what a person began, once told to go on", async () => {
		const repo = await testRepo(world.t.home);
		const slow = callAnswer("bash", { command: "sleep 120" });
		const model = await modelAnswering(world, [slow, slow, "Went on.", "And that."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."], { folder: repo.root });
		const start = (title: string) =>
			coordinatingAs(world, tea, (ref, ctx) => ref.start({ title, brief: `Do ${title}`, model }, ctx));
		const { thread } = await start("One");
		await saidIn(world, thread!, (text) => text.includes("sleep 120"), "it at work");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.setWork({ setup: "sleep 5" }, ctx),
		);
		const { thread: done } = await start("Two");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread: done!, resolved: true }, ctx),
		);
		await pause(tea, true);
		const waits = await queueOf(world, world.owner, tea, () => true, "it");
		assert.deepEqual(
			waits.map((one) => one.thread),
			[thread],
		);
		await say(world, thread!, "Look at this first");
		await saidIn(world, thread!, (text) => text.split("sleep 120").length === 3, "at work for a person");
		await pause(tea, true);
		await eventually(async () => (await look(tea)).working === 0, "it stopped again");
		await pause(tea, false);
		const said = await saidIn(world, thread!, (text) => text.includes("Went on."), "it going on");
		assert.equal(said.split("goes on now").length, 2);
		await foldersOf(
			world,
			world.owner,
			tea,
			(all) => all.every(({ state }) => state !== "preparing"),
			"both folders",
		);
		assert.equal((await look(tea)).threads.find((one) => one.thread === done)?.resolved, true);
		assert.doesNotMatch(await saidIn(world, done!, () => true, "nothing"), /Do Two/);
	});

	it("is an Editor's to do, never an agent's", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		for (const role of ["viewer", "participant"] as const) {
			const who = await person(world.t, { name: role, in: [tea.place], role }, context);
			await coordinating(world, who, tea, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));
		}
		// Coordinate gives it no such call: tried all the same, it is refused.
		type Pauses = { setPaused(args: { paused: boolean }, ctx: Ctx<PiRoamPrincipal>): Promise<null> };
		await assert.rejects(
			coordinatingAs(world, tea, (ref, ctx) => (ref as unknown as Pauses).setPaused({ paused: true }, ctx)),
		);
		assert.equal((await look(tea)).paused, undefined);
	});
});
