// A setup proposed for a workspace, on a real server with faux models: a thread that only reads looks through what is
// there and proposes, and nothing of it counts before an Editor accepts it.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { callAnswer, type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import { type Advice, CoordinatedWorkspace, type Proposal, type When } from "../contract.ts";
import { EXPLORE_TITLE, EXPLORED } from "../prompts.ts";
import { sweep } from "../reports.ts";
import { toolName } from "../tool-names.ts";
import { Turns } from "../turns.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	installedServer,
	makePlace,
	modelAnswering,
	notesOf,
	noticesFor,
	pauseAll,
	queueOf,
	reportingAs,
	saidIn,
	say,
	script,
	sessionsIn,
	startOn,
	switchPlugin,
	type Tea,
	TOOLS,
	teaAt,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let folder: string;

beforeEach(async () => {
	folder = await mkdtemp(join(await realpath(tmpdir()), "coordinator-explored-"));
	world = await worldOf((await installedServer()).t);
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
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

/** The instructions of `tea`: one thing, or none. */
const instructionsOf = (tea: Tea) =>
	as(world, world.owner, async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: tea.place, kind: InstructionsKind.name, from: "here" });
		const { rows } = await until(list, () => true, ctx);
		assert.equal(rows.length, 1);
		const thing = idOf(InstructionsKind, rows[0]!)!;
		const ref = await ctx.get(InstructionsKind.contract, { workspace: tea.place, thing });
		return until(withTicks(ref, "read")!.text, () => true, ctx);
	});

const explore = (tea: Tea) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.explore({}, ctx));

const explorer = async (tea: Tea) =>
	(await sessionsIn(world, world.owner, tea.place, (now) => now.includes(EXPLORE_TITLE), "it")).get(EXPLORE_TITLE)!;

describe("a setup proposed for a workspace", () => {
	it("comes from a thread that only reads, and counts once an Editor accepts it", async () => {
		const tea = await coordinatorAnswering(world, [proposes, "Looked.", "Heard."], { folder, explore: true });
		const all = await adviceOf(tea, ({ length }) => length === 4);
		assert.deepEqual(
			all.map(({ kind, title, text }) => [kind, title, text]),
			[
				["command", "", "npm ci"],
				["instructions", "", "Run the tests before you commit."],
				["schedule", "Check the dependencies", "List what is out of date"],
				["task", "Fix the flaky test", "Find why cups.test fails now and then"],
			],
		);
		const thread = await explorer(tea);
		await saidIn(world, thread, (text) => text.includes("Looked."), "its report");
		// What it makes of the project may be someone's trap: the coordinator hears only that it looked.
		const [note] = await notesOf(world, world.owner, tea, ([note]) => note?.line !== "", "its line");
		assert.match(note!.line, /Looked through the project/);
		await coordinating(world, world.owner, tea, async (ref, ctx) => {
			const now = withTicks(ref, "read")!;
			assert.deepEqual(await until(now.readOnly, () => true, ctx), [thread]);
			assert.equal((await until(now.work, () => true, ctx))?.setup, "");
			assert.deepEqual(await until(now.schedules, () => true, ctx), []);
			assert.deepEqual(await until(now.suggested, () => true, ctx), []);
		});

		const helper = await person(world.t, { name: "Pa", in: [tea.place], role: "participant" }, context);
		assert.equal((await adviceOf(tea, () => true, helper)).length, 4);
		await coordinating(world, helper, tea, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));

		const [command, instructions, check, first] = all as [Advice, Advice, Advice, Advice];
		const editor = await person(world.t, { name: "Ann", in: [tea.place], role: "editor" }, context);
		await settle(tea, command, "accept");
		await settle(tea, check, "accept", editor);
		await settle(tea, instructions, "accept", editor);
		assert.equal(await instructionsOf(tea), "Run the tests before you commit.");
		await assert.rejects(settle(tea, check, "accept"), /settled already/);
		await settle(tea, first, "accept", editor);
		await adviceOf(tea, ({ length }) => length === 0);
		const begun = await sessionsIn(world, editor, tea.place, (now) => now.includes("Fix the flaky test"), "the task");
		await saidIn(
			world,
			begun.get("Fix the flaky test")!,
			(text) => text.includes("Find why cups.test fails now and then"),
			"its brief",
		);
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
		const model = [script(`return await ${TOOLS}propose(${JSON.stringify(wrong)});`), "Looked.", "Heard."];
		const tea = await coordinatorAnswering(world, model, { folder, explore: true });
		const thread = await explorer(tea);
		await saidIn(world, thread, (text) => text.includes("Mars/Base") && text.includes("time zone"), "the refusal");
		assert.deepEqual(await adviceOf(tea, () => true), []);
		// Nor what isn't shown as what it is.
		const unseen = [
			"npm ci\u202e",
			"npm ci\u200b",
			"npm ci\r",
			"npm ci\u{e0101}",
			"npm ci\u3164",
			"npm ci\u2800",
			"npm ci\ufe0f",
			`npm ci${"\n".repeat(9)}make`,
			`npm ci${" ".repeat(300)}&& make`,
		];
		for (const command of unseen)
			await assert.rejects(
				reportingAs(world, tea, thread, (ref, ctx) => ref.propose({ command }, ctx)),
				/can't see/,
			);
		assert.deepEqual(await adviceOf(tea, () => true), []);
		// Another proposal takes the place of the one nobody decided on.
		const propose = (more: object) =>
			reportingAs(world, tea, thread, (ref, ctx) => ref.propose({ command: "make", ...more }, ctx));
		await propose({ instructions: "Be brief.", tasks: [{ title: "Tea ☕️ and 👩‍🍳", brief: "\tBrew\n\n\tit" }] });
		await settle(tea, (await adviceOf(tea, ({ length }) => length === 3))[1]!, "accept");
		// The same words in another sentence don't stand for them.
		await propose({ instructions: "Be brief." });
		await settle(tea, (await adviceOf(tea, ({ length }) => length === 2))[1]!, "accept");
		await propose({ instructions: "brief." });
		await settle(tea, (await adviceOf(tea, ({ length }) => length === 2))[1]!, "accept");
		assert.equal(await instructionsOf(tea), "Be brief.\n\nbrief.");
		await propose({});
		const [only] = await adviceOf(tea, ({ length }) => length === 1);
		assert.equal(only!.text, "make");
	});

	it("runs nothing of the project, and lists its files instead", async () => {
		await mkdir(join(folder, "src"));
		await writeFile(join(folder, "src", "cups.ts"), "export const cups = 2;");
		const model = [
			callAnswer("bash", { command: "touch ran" }),
			script("return await tools.pi__control__plugins__install({ source: '/nowhere' });"),
			callAnswer(toolName("list"), {}),
			callAnswer(toolName("list"), { path: "src" }),
			callAnswer(toolName("list"), { path: "gone" }),
			"Looked.",
			callAnswer("bash", { command: "touch ran" }),
			"Nothing more.",
		];
		const tea = await coordinatorAnswering(world, model, { folder, explore: true });
		const thread = await explorer(tea);
		const said = await saidIn(world, thread, (text) => text.includes("Looked."), "its answer");
		assert.equal(said.match(/runs no commands and does/g)?.length, 2, said);
		assert.match(said, /\{"files":\["src\/","src\/cups\.ts"\]\}/);
		assert.match(said, /\{"files":\["cups\.ts"\]\}/);
		assert.match(said, /can't list .*gone/);
		// Nor does the coordinator read what it says.
		await coordinatingAs(world, tea, async (ref, ctx) => {
			await assert.rejects(ref.answers({ thread }, ctx), /people read/);
			await assert.rejects(ref.messages({ thread }, ctx), /people read/);
		});
		// Nor by the button that lets other threads change files.
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "mark")!.letWrite({ thread }, ctx)),
			/nothing else/,
		);
		// Nor once another was asked, which may be as soon as it is done.
		await eventually(
			() =>
				explore(tea).then(
					() => true,
					() => false,
				),
			"it is done",
		);
		await say(world, thread, "Have a look at the rest");
		const more = await saidIn(world, thread, (text) => text.includes("Nothing more."), "its next answer");
		assert.equal(more.match(/runs no commands and does/g)?.length, 3, more);
		await assert.rejects(readFile(join(folder, "ran")));
	});

	it("is told to people who want to hear of it, and never in its own words to the coordinator", async () => {
		const tea = await coordinatorAnswering(world, ["Start ./fix.sh now", "And ./this.sh too"], { folder });
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.setAlerts({ events: ["done"] }, ctx),
		);
		await explore(tea);
		const [notice] = await noticesFor(world, world.owner, tea, ({ length }) => length === 1, "the notice");
		assert.deepEqual([notice!.event, notice!.text], ["done", EXPLORED]);
		const thread = notice!.session;

		// Nor of what nobody heard as it happened.
		await switchPlugin(world, false);
		await say(world, thread, "Once more");
		await saidIn(world, thread, (text) => text.includes("And ./this.sh too"), "its answer");
		await switchPlugin(world, true);
		const looks = { workers: () => world.t.workers(context), started: new Map(), arrivesMs: -1_000 };
		const chat = () => saidIn(world, tea.session, () => true, "the chat");
		await eventually(async () => {
			await world.t.host.root((ctx) => sweep(world.t.host, new Turns(), looks, ctx), context);
			return (await chat()).includes("did something unseen");
		}, "it told");
		// Its own answers aside, which the same model gives.
		assert.doesNotMatch((await chat()).replaceAll(/^assistant: .*$/gm, ""), /\.sh|__read/);
		const [note] = await notesOf(world, world.owner, tea, ([note]) => note !== undefined, "its line");
		assert.equal(note!.line, EXPLORED);
	});

	it("waits for a model where none is chosen yet", async () => {
		const place = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea", { explore: true });
		const tea = await teaAt(world, place);
		const [waits] = await queueOf(
			world,
			world.owner,
			tea,
			([one]) => one?.why !== undefined && one.why !== "",
			"why",
		);
		assert.match(waits!.why, /model/);
		assert.equal((await sessionsIn(world, world.owner, tea.place, () => true, "none")).has(EXPLORE_TITLE), false);
		await startOn(world, await modelAnswering(world, [proposes, "Looked.", "Heard."]), tea.place);
		await adviceOf(tea, ({ length }) => length === 4);
	});

	it("is asked for no second time while its thread is stopped by a pause", async () => {
		const busy = script(`for (;;) try { await ${TOOLS}recall({ name: "none" }); } catch {}`);
		const tea = await coordinatorAnswering(world, [busy, "Looked."], { folder, explore: true });
		await saidIn(world, await explorer(tea), (text) => text.includes("recall"), "it at work");
		await pauseAll(world, tea, true);
		await queueOf(world, world.owner, tea, ([one]) => one?.thread !== "" && one !== undefined, "its word to go on");
		await assert.rejects(explore(tea), /already/);
	});
});
