// The plugin end to end: a real Pi Roam server with this plugin and faux models. A workspace comes with its coordinator's
// session; the coordinator starts threads that anybody in it uses and nobody owns, their reports
// come back to it, and what people write in a thread themselves stays there. The limit holds, only the coordinator's
// session coordinates, a Private session is nobody's business, and each role does what it may. One server per case.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	agentTool,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	type SessionId,
	ShareList,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { workPlace } from "../beginning.ts";
import { CoordinatedWorkspace, type CoordinatorId, CoordinatorKind, CoordinatorToolsKind } from "../contract.ts";
import { keepOwnSession } from "../own-session.ts";
import { type Own, ownOf } from "../standing.ts";
import { CoordinatorStore } from "../store.ts";
import { toolName } from "../tool-names.ts";
import { Turns } from "../turns.ts";
import { besideOwn, repositoryFor } from "../worktrees.ts";
import {
	as,
	coordinating,
	coordinatorAnswering,
	folderIt,
	limitTo,
	listedFor,
	makePlace,
	modelAnswering,
	modelOf,
	moving,
	newSession,
	notesOf,
	pluginCopy,
	questionsFor,
	saidIn,
	say,
	script,
	sessionsIn,
	startOn,
	steering,
	type Tea,
	TOOLS,
	teaAt,
	thisMachine,
	toldIn,
	type World,
	worldOf,
} from "./world.ts";

/** The tool that makes a coordinator, in a script. */
const MAKE = `tools.${agentTool(CoordinatedWorkspace.name, "make")}`;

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

/** The Coordinator as an agent with Coordinate holds it. */
type AgentCoordinator = Awaited<ReturnType<typeof asAgent>>;

/** The Coordinator `thing` with Coordinate, held in session `session` as its agents. */
async function asAgent(session: SessionId, thing: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) {
	return withTicks(await ctx.get(CoordinatorKind.contract, { workspace: session, thing }), "coordinate")!;
}

/** A script starting a thread `title` on `model`. */
function starting(title: string, model: ModelChoice, more = ""): string {
	return script(
		`return await ${TOOLS}start({ title: ${JSON.stringify(title)}, brief: 'Write the note.', ` +
			`words: 'Do not restrict it to green tea!', model: ${JSON.stringify(model)} });${more}`,
	);
}

describe("a coordinated workspace", () => {
	it("starts a shared thread with the brief and the person's words, and hears its report", async () => {
		const threads = await modelAnswering(world, ["## The note is written\n\nIt is in **tea.md**."]);
		const tea = await coordinatorAnswering(world, [starting("Green tea", threads), "Started.", "It is done."], {
			goal: "Good tea",
		});
		await say(world, tea.session, "Write a note about tea. Do not restrict it to green tea!");
		const heard = await saidIn(world, tea.session, (text) => text.includes("It is done."), "the last answer");
		assert.match(heard, /Thread "Green tea" \([^)]+\) finished a run\.\n\n## The note is written/);
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "viewer" }, context);
		const sessions = await sessionsIn(world, ann, tea.place, (names) => names.length === 2, "both sessions");
		const thread = sessions.get("Green tea")!;
		const brief = await saidIn(world, thread, () => true, "the thread");
		assert.match(
			brief,
			/A person wrote:\n\n> Do not restrict it to green tea!\n\n[^\n]*nothing more:\n\nWrite the note\./,
		);
		assert.deepEqual(await notesOf(world, ann, tea, ([note]) => (note?.line ?? "") !== "", "the line"), [
			{ session: thread, line: "The note is written", resolved: false, asking: false },
		]);
		// Made by the plugin: nobody has a role of their own there but the session's agents, who always have.
		const rows = await as(world, world.owner, async (ctx) => {
			// `""`: the workspace itself, no thing in it.
			const share = await ctx.get(ShareList, { workspace: thread, thing: "" as ThingId });
			return (await until(share.list, () => true, within("who has access", ctx))).rows;
		});
		assert.deepEqual(
			rows.filter(({ rowHere }) => rowHere).map(({ party }) => party.kind),
			["agent"],
		);
	});

	it("hands work on: it may not write a file itself, a thread it calls for directly may", async () => {
		const folder = await mkdtemp(join(tmpdir(), "coordinator-tea-"));
		const path = join(folder, "green.md");
		const write = (content: string) => callAnswer("write", { path, content });
		const model = await modelAnswering(world, [write("By a thread"), "Written."]);
		const brief = { title: "Green tea", brief: "Write the note.", model };
		const tea = await coordinatorAnswering(
			world,
			// No script: the model is offered the tool itself, as it is those that write files.
			[
				write("By itself"),
				callAnswer("bash", { command: `echo Itself > ${path}` }),
				script(`return await tools.bash({ command: "echo Itself > ${path}" });`),
				callAnswer(toolName("start"), brief),
				"Started.",
				"Heard.",
			],
			{ folder },
		);
		await say(world, tea.session, "Write a note on green tea");
		const said = await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.match(said, /you run no commands and change no files/i);
		assert.equal(await readFile(path, "utf8"), "By a thread");
		await rm(folder, { recursive: true });
	});

	it("starts threads on the coordinator's own model where the workspace has none set", async () => {
		const place = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea");
		const tea = await teaAt(world, place);
		const start = script(`return await ${TOOLS}start({ title: "Green tea", brief: "Write the note." });`);
		const model = await modelAnswering(world, [start, "Started.", "Written.", "Heard."]);
		// As people choose it under the chat's message box.
		await steering(world, world.owner, tea.session, async ({ agent }, ctx) => {
			const conversation = agent.main.value!;
			await withTicks(agent, "configure")!.setModel({ conversation, model }, ctx);
		});
		await say(world, tea.session, "Write a note on green tea");
		const thread = (await sessionsIn(world, world.owner, place, (names) => names.length === 2, "it")).get(
			"Green tea",
		)!;
		assert.deepEqual(await modelOf(world, thread), model);
	});

	it("begins with the model it is made with, and so do its threads, whatever is set above", async () => {
		const start = script(`return await ${TOOLS}start({ title: "Green tea", brief: "Write the note." });`);
		// Each conversation answers from the top: the thread has no such tool, and says "Started.", too.
		const model = await modelAnswering(world, [start, "Started.", "Heard."]);
		const tea = await coordinatorAnswering(world, ["Nobody asks me."], { model });
		await say(world, tea.session, "Write a note on green tea");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 2, "it");
		for (const session of [tea.session, names.get("Green tea")!])
			assert.deepEqual(await modelOf(world, session), model);
	});

	it("gets a model at the next look where none was offered as it was made, and keeps the one it has", async () => {
		const tea = await teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea"));
		const looked = () =>
			world.t.host.root(
				async (ctx) =>
					keepOwnSession({ store: await ctx.get(CoordinatorStore, {}), ...tea, turns: new Turns() }, ctx),
				context,
			);
		await looked();
		assert.equal(await modelOf(world, tea.session), null);
		const first = await modelAnswering(world, ["Hi."]);
		await looked();
		assert.deepEqual(await modelOf(world, tea.session), { ...first, thinking: "medium" });
		await startOn(world, await modelAnswering(world, ["Hi."]));
		await looked();
		assert.equal((await modelOf(world, tea.session))?.provider, first.provider);
	});

	it("isn't made with a model that isn't offered there", async () => {
		const tea = await teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea"));
		// Only the coordinator's own session of another place has it.
		const model = await modelAnswering({ ...world, pi: tea.session }, ["Hi."]);
		await assert.rejects(makePlace(world, world.pi, CoordinatedWorkspace.name, "Black", { model }), /not offered/);
		assert.deepEqual(await listedFor(world, world.owner), ["Root/Tea"]);
	});

	it("has threads work in the coordinator's folder where the workspace has none set", async () => {
		const threads = await modelAnswering(world, [
			callAnswer("write", { path: "green.md", content: "Green" }),
			"Written.",
		]);
		const read = callAnswer("read", { path: "green.md" });
		const tea = await coordinatorAnswering(world, [starting("Green tea", threads), "Started.", read, "Heard."]);
		await say(world, tea.session, "Write a note on green tea");
		const said = await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.match(said, /toolResult: Green/);
		assert.match(said, /"shared":true/);
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 2, "it");
		const own = await folderIt(world, tea.session);
		assert.notEqual(own, undefined);
		// What its Files show.
		assert.equal(await folderIt(world, names.get("Green tea")!), own);
		assert.match(await toldIn(world, names.get("Green tea")!), /in a subfolder/);
	});

	it("has each thread in a folder of its own where the workspace is set to that, or the coordinator's is gone", async () => {
		const threads = await modelAnswering(world, ["Read."]);
		const answers = [starting("Green tea", threads), "Started."];
		const machine = await thisMachine(world);
		const chosen = await coordinatorAnswering(world, answers, { location: { kind: "scratch", machine } });
		const gone = await coordinatorAnswering(world, answers);
		await rm((await folderIt(world, gone.session))!, { recursive: true });
		for (const tea of [chosen, gone]) {
			await say(world, tea.session, "Read about green tea");
			const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 2, "it");
			const own = await folderIt(world, names.get("Green tea")!);
			assert.notEqual(own, undefined);
			assert.notEqual(own, await folderIt(world, tea.session));
			assert.doesNotMatch(await toldIn(world, names.get("Green tea")!), /subfolder/);
			assert.doesNotMatch(await saidIn(world, tea.session, (text) => text.includes("Started."), "it"), /"shared"/);
		}
	});

	it("gives threads no model that only the coordinator's own session has", async () => {
		const tea = await teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea"));
		const start = script(`return await ${TOOLS}start({ title: "Green tea", brief: "Write the note." });`);
		const own = { ...world, pi: tea.session };
		const model = await modelAnswering(own, [start, "Started.", "Heard."]);
		await steering(world, world.owner, tea.session, async ({ agent }, ctx) => {
			await withTicks(agent, "configure")!.setModel({ conversation: agent.main.value!, model }, ctx);
		});
		await say(world, tea.session, "Write a note on green tea");
		// It is there, for a person to choose one.
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 2, "it");
		assert.equal(await modelOf(world, names.get("Green tea")!), null);
	});

	/** Asks as the server where threads of `tea` work. */
	const asked = <T>(tea: Tea, ask: (own: Own, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		world.t.host.root(
			async (ctx) =>
				ask(await ownOf({ store: await ctx.get(CoordinatorStore, {}), ...tea, turns: new Turns() }, ctx), ctx),
			context,
		);

	it("needs no machine to tell that threads work in the workspace's own folder", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."], { folder: world.t.home });
		const keep = () => {
			throw new Error("asked for a machine");
		};
		assert.deepEqual(await asked(tea, (own, ctx) => besideOwn({ keep }, own, ctx)), { shared: true });
	});

	it("has a thread that changes no code start in a folder of its own while the machine can't be reached", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		// Nothing keeps a connection there.
		const keep = () => ({}) as MachineKeep;
		assert.deepEqual(await asked(tea, (own, ctx) => besideOwn({ keep }, own, ctx)), { shared: false });
		// One asleep never answers: what else the coordinator starts isn't held up for long.
		const asleep = () => new Proxy({}, { get: () => () => new Promise(() => {}) }) as MachineKeep;
		assert.deepEqual(await asked(tea, (own, ctx) => besideOwn({ keep: asleep }, own, ctx)), { shared: false });
		await assert.rejects(
			asked(tea, (own, ctx) => repositoryFor({ keep }, own, ctx)),
			/can't be reached/,
		);
	});

	it("starts threads where git is there but doesn't work, as on a new Mac, unless people chose a folder", async () => {
		const threads = await modelAnswering(world, ["Written."]);
		const answers = [starting("Green tea", threads), "Started."];
		const chosen = await coordinatorAnswering(world, answers, { folder: world.t.home });
		const tea = await coordinatorAnswering(world, answers);
		const { PATH } = process.env;
		await writeFile(join(world.t.home, "git"), "#!/bin/sh\necho no developer tools were found >&2\nexit 1\n", {
			mode: 0o755,
		});
		process.env.PATH = `${world.t.home}:${PATH}`;
		try {
			for (const { session } of [chosen, tea]) await say(world, session, "Write a note on green tea");
			await sessionsIn(world, world.owner, tea.place, (all) => all.includes("Green tea"), "it");
			await saidIn(world, chosen.session, (text) => /git can't tell[^\n]*no developer tools/.test(text), "why not");
		} finally {
			process.env.PATH = PATH;
		}
	});

	it("keeps threads out of the folder of a coordinator's session made Private", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await as(world, world.owner, async (ctx) => {
			const own = withTicks(await ctx.get(Workspace, { workspace: tea.session }), "share")!;
			await own.setPrivate({ private: true }, ctx);
		});
		assert.equal(await asked(tea, workPlace), undefined);
	});

	it("tells a thread that began without a model also where it may not use the coordinator's", async () => {
		const tea = await teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea"));
		const thread = await newSession(world, tea.place, "Green tea");
		const tell = script(`return await ${TOOLS}tell({ thread: ${JSON.stringify(thread)}, message: "Go on" });`);
		const model = await modelAnswering(world, [tell, "Told.", "Heard."]);
		await as(world, world.owner, async (ctx) => {
			const at = withTicks(await ctx.get(Workspace, { workspace: thread }), "hide")!;
			await at.hideThing({ thing: model.provider, shown: false }, ctx);
		});
		await steering(world, world.owner, tea.session, ({ agent }, ctx) =>
			withTicks(agent, "configure")!.setModel({ conversation: agent.main.value!, model }, ctx),
		);
		await say(world, tea.session, "Have it go on");
		await saidIn(world, thread, (text) => text.includes("Go on"), "the message");
	});

	it("knows no folder for threads while the coordinator's session is archived", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived: true }, ctx));
		assert.equal(await asked(tea, workPlace), undefined);
	});

	it("has threads work beside the coordinator only on a machine the workspace may use", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const where = () => asked(tea, workPlace);
		const machine = await thisMachine(world);
		const folder = await folderIt(world, tea.session);
		assert.deepEqual(await where(), { location: { machine, folder }, own: true });
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: tea.place }), "hide")!;
			await place.hideThing({ thing: machine, shown: false }, ctx);
		});
		assert.equal(await where(), undefined);
	});

	it("gives a thread that began without a model one with its next message", async () => {
		const tea = await teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea"));
		const thread = await newSession(world, tea.place, "Green tea");
		const tell = script(`return await ${TOOLS}tell({ thread: ${JSON.stringify(thread)}, message: "Go on" });`);
		// It tried and failed, its worker still up.
		await say(world, thread, "Write it");
		await steering(world, world.owner, thread, ({ agent }, ctx) =>
			until(agent.conversations, ({ rows }) => rows[0]?.run.kind === "failed", within("its failure", ctx)),
		);
		const model = await modelAnswering(world, [tell, "Told.", "Written.", "Heard."]);
		await steering(world, world.owner, tea.session, ({ agent }, ctx) =>
			withTicks(agent, "configure")!.setModel({ conversation: agent.main.value!, model }, ctx),
		);
		await say(world, tea.session, "Have it go on");
		await saidIn(world, thread, (text) => text.includes("assistant: "), "its answer");
		assert.deepEqual(await modelOf(world, thread), model);
	});

	it("keeps what people write in a thread there, and hears of a question answered", async () => {
		const tea = await coordinatorAnswering(world, ["Noted."]);
		const own = await newSession(world, tea.place, "My own", {
			model: await modelAnswering(world, [
				"Hello yourself.",
				script(
					"return await tools.pi__things__workspace__ask({ question: 'Which one?', choices: ['Light', 'Strong'] });",
				),
				"I asked you which one.",
				"Light it is.",
			]),
		});
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "participant" }, context);
		await say(world, own, "Hello");
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Hello yourself.", "the direct answer's line");
		await say(world, own, "Write the note");
		await notesOf(
			world,
			world.owner,
			tea,
			([note]) => note?.line === "I asked you which one.",
			"the question's line",
		);
		const [question] = await questionsFor(world, ann);
		assert.equal(question?.conversation?.session, own);
		assert.notEqual(question?.conversation?.entry, undefined);
		await as(world, ann, async (ctx) => {
			const ref = withTicks(await ctx.get(Request, { request: question!.request }), "respond")!;
			await ref.answer({ answer: { text: "Light" } }, ctx);
		});
		const heard = await saidIn(world, tea.session, (text) => text.includes("Noted."), "the report");
		assert.match(heard, /Thread "My own" .*finished a run\.\n\nLight it is\./);
		// What people said there comes along as the app recorded it; the two quiet runs made no report of their own.
		const { name } = world.owner;
		assert.match(
			heard,
			new RegExp(`- \\[\\d+\\] ${name} wrote: Hello\\n- \\[\\d+\\] ${name} wrote: Write the note\\n`),
		);
		assert.match(heard, /- \[\d+\] Ann answered the thread's question "Which one\? \[Light \/ Strong\]": Light/);
		assert.equal(heard.split("finished a run").length, 2, heard);
		assert.doesNotMatch(heard, /Hello yourself/);
	});

	it("hears of work done after a person answered a question in words, its card left open", async () => {
		const ask =
			"return await tools.pi__things__workspace__ask({ question: 'Oak or birch?', choices: ['Oak', 'Birch'] });";
		const threads = await modelAnswering(world, [script(ask), "I asked which tree.", "Birch it is."]);
		const tea = await coordinatorAnswering(world, [starting("Plant a tree", threads), "Started.", "Noted."]);
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "participant" }, context);
		await say(world, tea.session, "Plant a tree");
		await notesOf(world, ann, tea, ([note]) => note?.asking === true, "the thread asking");
		const sessions = await sessionsIn(world, ann, tea.place, (names) => names.length === 2, "the thread");
		await say(world, sessions.get("Plant a tree")!, "Take the birch, please", ann);
		const heard = await saidIn(world, tea.session, (text) => text.includes("Noted."), "the report");
		assert.match(heard, /finished a run\.\n\nBirch it is\.[\s\S]*- \[\d+\] Ann wrote: Take the birch, please/);
		assert.equal(heard.split("finished a run").length, 2, heard);
	});

	it("makes no second report of a question the thread took back, and leaves the thread resolved", async () => {
		const ask =
			"return await tools.pi__things__workspace__ask({ question: 'Oak or birch?', choices: ['Oak', 'Birch'] });";
		const withdraw =
			"const { requests, rows } = await tools.pi__things__workspace__requests({}); " +
			"return await tools.pi__things__workspace__withdraw({ request: (requests ?? rows)[0].request });";
		const threads = await modelAnswering(world, [
			script(ask),
			"I asked.",
			script(withdraw),
			"Birch it is.",
			"All said.",
		]);
		const tea = await coordinatorAnswering(world, [
			starting("Plant a tree", threads),
			"Started.",
			"Noted.",
			"Again?",
		]);
		await say(world, tea.session, "Plant a tree");
		await notesOf(world, world.owner, tea, ([note]) => note?.asking === true, "the thread asking");
		const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.length === 2, "the thread");
		const thread = sessions.get("Plant a tree")!;
		await say(world, thread, "Take the birch, please");
		const said = await saidIn(
			world,
			thread,
			(text) => /assistant: (Birch it is|All said)\.$/.test(text),
			"its answer",
		);
		assert.match(said, /withdraw/);
		await saidIn(world, tea.session, (text) => text.includes("Noted."), "the report");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		await saidIn(world, thread, (text) => /Question status update[\s\S]*assistant:/.test(text), "the notice taken");
		await notesOf(world, world.owner, tea, ([note]) => note?.asking === false, "no question left");
		// Another thread's report comes after anything this one could still have said.
		const model = await modelAnswering(world, ["Hello."]);
		await say(world, await newSession(world, tea.place, "Later", { model }), "Hello");
		const notes = await notesOf(world, world.owner, tea, (all) => all.some(({ line }) => line === "Hello."), "later");
		assert.equal(notes.find(({ session }) => session === thread)?.resolved, true);
		const heard = await saidIn(world, tea.session, () => true, "the coordinator's conversation");
		assert.equal(heard.split("finished a run").length, 2, heard);
	});

	it("holds the limit, also for two starts at once, and starts the next one by itself when a thread is done", async () => {
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 5" }), "Slept."]);
		const both =
			`const starts = ['One', 'Two'].map((title) => ${TOOLS}start({ title, brief: 'Do it', model: ${JSON.stringify(slow)} }));\n` +
			"const done = await Promise.allSettled(starts);\n" +
			"return done.map((one) => one.value?.thread ? 'started' : 'queued behind ' + one.value.queued.before).join(' | ');";
		const tea = await coordinatorAnswering(world, [script(both), "One runs.", "One is done.", "Two is done."]);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Do both");
		const first = await saidIn(world, tea.session, (text) => text.includes("One runs."), "the first start");
		assert.match(first, /started \| queued behind 0/);
		await saidIn(world, tea.session, (text) => text.includes("Two is done."), "the second report");
		const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.length === 3, "both threads");
		assert.deepEqual([...sessions.keys()].sort(), ["Coordinator", "One", "Two"]);
	});

	it("lets only the coordinator's session coordinate, and no thread resolve another", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const other = await newSession(world, tea.place, "Other");
		const held = async <T>(
			session: SessionId,
			fn: (ref: AgentCoordinator, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		) =>
			(await world.t.client({ kind: "worker", session }, context)).root(
				async (ctx) => fn(await asAgent(session, tea.coordinator, ctx), ctx),
				context,
			);
		await assert.rejects(
			held(other, (ref, ctx) => ref.start({ title: "Mine", brief: "Do it" }, ctx)),
			/only the workspace's coordinator/,
		);
		await assert.rejects(
			held(other, (ref, ctx) => ref.setResolved({ thread: other, resolved: true }, ctx)),
			/only the workspace's coordinator/,
		);
		await held(tea.session, (ref, ctx) => ref.setResolved({ thread: other, resolved: true }, ctx));
		const look = await held(tea.session, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual(
			look.threads.map(({ name, resolved, startedBy, state }) => [name, resolved, startedBy, state]),
			[["Other", true, "person", "idle"]],
		);
	});

	it("keeps a Private session to those who see it: not listed, its line shown to nobody else", async () => {
		const tea = await coordinatorAnswering(world, [script(`return await ${TOOLS}look({});`), "Nothing there."]);
		const model = await modelAnswering(world, ["Open words.", "Secret words."]);
		const mine = await newSession(world, tea.place, "Mine", { model });
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "editor" }, context);
		await say(world, mine, "Hello");
		await notesOf(world, ann, tea, ([note]) => note?.line === "Open words.", "the line while shared");
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: mine }), "share")!;
			await place.setPrivate({ private: true }, ctx);
		});
		await notesOf(world, ann, tea, (notes) => notes.length === 0, "nothing of it for Ann");
		await say(world, mine, "Go on");
		await saidIn(world, mine, (text) => text.includes("Secret words."), "its answer");
		await say(world, tea.session, "How is everything?");
		const said = await saidIn(world, tea.session, (text) => text.includes("Nothing there."), "the look");
		assert.match(said, /"threads":\[\]/);
		assert.doesNotMatch(said, /Mine|words\./);
		// Reached for by its id, it is said to be Private, so nobody takes it for gone.
		await assert.rejects(
			(await world.t.client({ kind: "worker", session: tea.session }, context)).root(
				async (ctx) =>
					(await asAgent(tea.session, tea.coordinator, ctx)).tell({ thread: mine, message: "Go on" }, ctx),
				context,
			),
			/made thread [^ ]+ Private/,
		);
	});

	it("gives each role its own: a Viewer reads, a Participant resolves, an Editor configures", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."], { goal: "Good tea" });
		const thread = await newSession(world, tea.place, "Green tea");
		const may = async (role: "viewer" | "participant" | "editor") => {
			const who = await person(world.t, { name: role, in: [tea.place], role }, context);
			return coordinating(world, who, tea, async (ref, ctx) => {
				assert.equal(withTicks(ref, "read")!.goal.value, "Good tea");
				const mark = withTicks(ref, "mark");
				await mark?.setResolved({ thread, resolved: true }, ctx);
				const configure = withTicks(ref, "configure");
				await configure?.setGoal({ goal: "Good tea" }, ctx);
				return [mark !== undefined, configure !== undefined, withTicks(ref, "coordinate") !== undefined];
			});
		};
		assert.deepEqual(await may("viewer"), [false, false, false]);
		assert.deepEqual(await may("participant"), [true, false, false]);
		assert.deepEqual(await may("editor"), [true, true, false]);
		await notesOf(world, world.owner, tea, ([note]) => note?.resolved === true, "resolved");
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) =>
				withTicks(ref, "mark")!.setResolved({ thread: tea.session, resolved: true }, ctx),
			),
			/no thread of this workspace/,
		);
	});

	it("makes its session anew when that is deleted for good, and forgets a deleted thread", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const thread = await newSession(world, tea.place, "Green tea");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: tea.place }), "move")!;
			await place.removeWorkspace({ workspace: thread }, ctx);
			await place.removeWorkspace({ workspace: tea.session }, ctx);
		});
		const next = await coordinating(world, world.owner, tea, (ref, ctx) =>
			until(
				withTicks(ref, "read")!.session,
				(session) => session !== null && session !== tea.session,
				within("a new session", ctx),
			),
		);
		await say(world, next!, "Hello");
		await saidIn(world, next!, (text) => text.includes("Hi."), "its answer");
		// The whole workspace goes without leaving anything behind.
		await as(world, world.owner, async (ctx) => {
			const pi = withTicks(await ctx.get(Workspace, { workspace: world.pi }), "move")!;
			await pi.removeWorkspace({ workspace: tea.place }, ctx);
		});
		assert.deepEqual(await listedFor(world, world.owner), []);
	});

	it("is found by whoever sees it, also in a project they can't open; a guest of one thread sees that alone", async () => {
		const project = await makePlace(world, world.pi, Project.name, "Kitchen", { folder: world.t.home });
		const tea = await coordinatorAnswering(world, ["Hi."], { in: project });
		const thread = await newSession(world, tea.place, "Green tea");
		await newSession(world, tea.place, "Black tea");
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "participant" }, context);
		const leo = await person(world.t, { name: "Leo", in: [thread], role: "participant" }, context);
		assert.deepEqual(await listedFor(world, world.owner), ["Root/Kitchen/Tea"]);
		assert.deepEqual(await listedFor(world, ann), ["Root/Kitchen/Tea"]);
		assert.deepEqual(await listedFor(world, leo), []);
		const seen = await sessionsIn(world, leo, tea.place, (names) => names.length > 0, "Leo's one");
		assert.deepEqual([...seen.keys()], ["Green tea"]);
		// Through the thread he holds the Coordinator, with no note on any other session.
		await as(world, leo, async (ctx) => {
			const at = { workspace: thread, thing: tea.coordinator };
			const { threads } = withTicks(await ctx.get(CoordinatorKind.contract, at), "read")!;
			assert.deepEqual((await until(threads, () => true, within("no notes", ctx))).rows, []);
		});
	});

	it("is made by an agent asked to, where it may make places, and has a model at once", async () => {
		const asked = await modelAnswering(world, ["Hi."]);
		const input = { workspace: world.pi, goal: "Good tea" };
		const makes = [{ name: "Tea" }, { name: "Black", model: asked }].map(
			(more) => `await ${MAKE}(${JSON.stringify({ ...input, ...more })})`,
		);
		const maker = await modelAnswering(world, [script(`return [${makes.join(", ")}];`), "Made."]);
		const session = await newSession(world, world.pi, "Setup", { model: maker });
		await as(world, world.owner, async (ctx) => {
			const pi = withTicks(await ctx.get(Workspace, { workspace: world.pi }), "share")!;
			await pi.setRole({ party: { kind: "agent", session }, role: "editor" }, ctx);
		});
		await say(world, session, "Set up a coordinator for tea, and on that model one for black tea");
		const said = await saidIn(world, session, (text) => text.includes("Made."), "the answer");
		assert.deepEqual([...(await listedFor(world, world.owner))].sort(), ["Root/Black", "Root/Tea"]);
		const places = [...said.matchAll(/"workspace":\s*"([^"]+)"/g)].map(([, id]) => id!).slice(-2);
		const [tea, black] = await Promise.all(
			places.map(async (place) => {
				const made = await teaAt(world, ids.workspace(place));
				return modelOf(world, made.session);
			}),
		);
		assert.deepEqual(black, asked);
		// None is set for new sessions: the first one offered, as Roam begins with it.
		assert.equal(tea?.thinking, "medium");
	});

	it("is not made by agents where the tool for it is switched off", async () => {
		const typed = `return typeof ${MAKE};`;
		await startOn(world, await modelAnswering(world, [script(typed), "Before.", script(typed), "After."]));
		const session = await newSession(world, world.pi, "Setup");
		await say(world, session, "Is there a tool?");
		assert.match(await saidIn(world, session, (text) => text.includes("Before."), "the tool"), /\nfunction\n/);
		await as(world, world.owner, async (ctx) => {
			const things = await ctx.get(ThingsList, {
				workspace: world.pi,
				kind: CoordinatorToolsKind.name,
				from: "here",
			});
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the switches", ctx))).rows;
			const thing = idOf(CoordinatorToolsKind, row!)!;
			const set = withTicks(await ctx.get(CoordinatorToolsKind.contract, { workspace: world.pi, thing }), "edit")!;
			await set.switchTool({ tool: "make", on: false }, ctx);
		});
		await say(world, session, "And now?");
		assert.match(await saidIn(world, session, (text) => text.includes("After."), "no tool"), /make does not exist/);
	});

	it("lets a person write into a thread at work, stop it and change its model; a stop is nobody's report", async () => {
		const slow = callAnswer("bash", { command: "sleep 3" });
		const threads = await modelAnswering(world, [slow, "Steered.", callAnswer("bash", { command: "sleep 60" })]);
		const tea = await coordinatorAnswering(world, [starting("Green tea", threads), "Started.", "Heard."]);
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "editor" }, context);
		await say(world, tea.session, "Write the note");
		const sessions = await sessionsIn(world, ann, tea.place, (names) => names.length === 2, "the thread");
		const thread = sessions.get("Green tea")!;
		await saidIn(world, thread, (text) => text.includes("sleep 3"), "the thread at work");
		await say(world, thread, "Make it black tea", ann, "steer");
		const steered = await saidIn(world, thread, (text) => text.includes("Steered."), "its answer");
		assert.ok(steered.indexOf("Make it black tea") < steered.indexOf("Steered."), steered);
		// Work of the coordinator's all the same: it hears of it.
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		await say(world, thread, "Now wait", ann);
		await saidIn(world, thread, (text) => text.includes("sleep 60"), "the thread at work again");
		await steering(world, ann, thread, async ({ feed, agent }, ctx) => {
			await withTicks(feed, "stop")!.abort(ctx);
			const other = await modelAnswering(world, ["x", "x", "x", "On another model."]);
			await withTicks(agent, "configure")!.setModel({ conversation: ROOT_MAIN, model: other }, ctx);
		});
		await say(world, thread, "Go on", ann);
		await saidIn(world, thread, (text) => text.includes("On another model."), "the other model's answer");
		const heard = await saidIn(world, tea.session, () => true, "the coordinator's conversation");
		assert.equal(heard.split('Thread "Green tea"').length, 2, heard);
	});
});
