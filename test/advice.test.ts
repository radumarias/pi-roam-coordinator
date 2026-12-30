// A setup proposed for a workspace, on a real server with faux models: a thread that only reads looks through what is
// there and proposes, and nothing of it counts before an Editor accepts it.

import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until, withTicks } from "@earendil-works/pi-roam/v1";
import {
	callAnswer,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { Advice, Proposal, When } from "../contract.ts";
import { EXPLORE_TITLE } from "../prompts.ts";
import {
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	modelAnswering,
	pauseAll,
	pluginCopy,
	queueOf,
	reportingAs,
	saidIn,
	script,
	sessionsIn,
	type Tea,
	TOOLS,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let plugin: string;
let folder: string;

beforeEach(async () => {
	plugin = await pluginCopy();
	folder = await mkdtemp(join(await realpath(tmpdir()), "coordinator-explored-"));
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	await rm(folder, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

const WHEN: When = { every: "week", on: [1], at: "09:00" };
const PROPOSAL: Proposal = {
	command: "npm ci",
	instructions: "Run the tests before you commit.",
	schedules: [
		{ title: "Check the dependencies", brief: "List what is out of date", when: WHEN, zone: "UTC", readOnly: true },
	],
	tasks: [{ title: "Fix the flaky test", brief: "Find why cups.test fails now and then" }],
};
const proposes = script(`return await ${TOOLS}propose(${JSON.stringify(PROPOSAL)});`);

/** What is proposed in `tea` as `who` reads it, once `test` holds. */
const adviceOf = (tea: Tea, test: (all: readonly Advice[]) => boolean, who: PagePerson = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) =>
		until(withTicks(ref, "read")!.advice, (all) => test(all), within("the advice", ctx)),
	);

const settle = (tea: Tea, { id }: { readonly id: string }, to: "accept" | "dismiss", who: PagePerson = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "configure")!.settle({ id, to }, ctx));

const explore = (tea: Tea) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.explore({}, ctx));

const explorer = async (tea: Tea) =>
	(await sessionsIn(world, world.owner, tea.place, (now) => now.includes(EXPLORE_TITLE), "it")).get(EXPLORE_TITLE)!;

describe("a setup proposed for a workspace", () => {
	it("comes from a thread that only reads, and counts once an Editor accepts it", async () => {
		const tea = await coordinatorAnswering(world, [proposes, "Looked.", "Heard."], { folder, explore: true });
		const all = await adviceOf(tea, ({ length }) => length === 3);
		assert.deepEqual(
			all.map(({ kind, title, text }) => [kind, title, text]),
			[
				["command", "", "npm ci"],
				["instructions", "", "Run the tests before you commit."],
				["schedule", "Check the dependencies", "List what is out of date"],
			],
		);
		const thread = await explorer(tea);
		await saidIn(world, thread, (text) => text.includes("Looked."), "its report");
		await coordinating(world, world.owner, tea, async (ref, ctx) => {
			const now = withTicks(ref, "read")!;
			assert.deepEqual(await until(now.readOnly, () => true, ctx), [thread]);
			assert.equal((await until(now.work, () => true, ctx))?.setup, "");
			assert.deepEqual(await until(now.schedules, () => true, ctx), []);
			const tasks = await until(now.suggested, () => true, ctx);
			assert.deepEqual(
				tasks.map(({ title }) => title),
				["Fix the flaky test"],
			);
		});

		const helper = await person(world.t, { name: "Pa", in: [tea.place], role: "participant" }, context);
		assert.equal((await adviceOf(tea, () => true, helper)).length, 3);
		await coordinating(world, helper, tea, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));

		const [command, instructions, check] = all as [Advice, Advice, Advice];
		const editor = await person(world.t, { name: "Ann", in: [tea.place], role: "editor" }, context);
		await settle(tea, command, "accept");
		await settle(tea, check, "accept", editor);
		await settle(tea, instructions, "dismiss", editor);
		await assert.rejects(settle(tea, check, "accept"), /settled already/);
		await adviceOf(tea, ({ length }) => length === 0);
		await coordinating(world, world.owner, tea, async (ref, ctx) => {
			const now = withTicks(ref, "read")!;
			await until(now.work, (work) => work?.setup === "npm ci", within("the command", ctx));
			const schedules = await until(now.schedules, ({ length }) => length === 1, within("the schedule", ctx));
			assert.deepEqual(
				[schedules[0]!.title, schedules[0]!.when, schedules[0]!.zone],
				["Check the dependencies", WHEN, "UTC"],
			);
			assert.equal((await now.scheduled({ id: schedules[0]!.id }, ctx)).readOnly, true);
		});
	});

	it("is asked for one at a time, and proposed by the thread that was asked alone", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."], { folder });
		const model = await modelAnswering(world, [proposes, "Couldn't."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		// It has no such tool, and may not propose without it either.
		assert.doesNotMatch(
			await saidIn(world, thread!, (text) => text.includes("Couldn't."), "it"),
			/"command":"npm ci".*\{\}/,
		);
		await assert.rejects(
			reportingAs(world, tea, thread!, (ref, ctx) => ref.propose(PROPOSAL, ctx)),
			/asked/,
		);
		assert.deepEqual(await adviceOf(tea, () => true), []);

		await pauseAll(world, tea, true);
		await explore(tea);
		const [waits] = await queueOf(world, world.owner, tea, ({ length }) => length === 1, "it waits");
		assert.equal(waits!.title, EXPLORE_TITLE);
		await assert.rejects(explore(tea), /already/);
	});

	it("is refused where it can't be, and nothing of it is kept", async () => {
		const wrong = { ...PROPOSAL, schedules: [{ ...PROPOSAL.schedules![0]!, zone: "Mars/Base" }] };
		const model = [
			script(`return await ${TOOLS}propose(${JSON.stringify(wrong)});`),
			callAnswer("bash", { command: "sleep 30" }),
			"Looked.",
			"Heard.",
		];
		const tea = await coordinatorAnswering(world, model, { folder, explore: true });
		const thread = await explorer(tea);
		await saidIn(world, thread, (text) => text.includes("Mars/Base") && text.includes("time zone"), "the refusal");
		assert.deepEqual(await adviceOf(tea, () => true), []);
		await assert.rejects(explore(tea), /already/);
		// Another proposal takes the place of the one nobody decided on.
		const propose = (more: object) =>
			reportingAs(world, tea, thread, (ref, ctx) => ref.propose({ command: "make", ...more }, ctx));
		await propose({ instructions: "Be brief." });
		await propose({});
		const [only] = await adviceOf(tea, ({ length }) => length === 1);
		assert.equal(only!.text, "make");
	});
});
