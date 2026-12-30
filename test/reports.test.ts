// How threads' work reaches the coordinator whatever happens in between (`reports.ts`): each run's report comes once,
// also when the plugin was off or applied while the thread worked, or the coordinator's session was archived or
// elsewhere; with what people said, whole. And what holds a start back, and what follows. One server per case.

import assert from "node:assert/strict";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	epochNow,
	epochOf,
	Request,
	type SessionId,
	sleep,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, person, within } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatedWorkspace, CoordinatorKind, FIRST_LIMIT } from "../contract.ts";
import { QuietStore } from "../quiet-store.ts";
import { deliver, type Looks, sweep } from "../reports.ts";
import { ownOf, sessionsAt } from "../standing.ts";
import { CoordinatorStore } from "../store.ts";
import { Turns } from "../turns.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	installedServer,
	limitTo,
	makePlace,
	modelAnswering,
	moving,
	newSession,
	notesOf,
	noticesFor,
	questionsFor,
	saidIn,
	say,
	script,
	sessionsIn,
	steering,
	switchPlugin,
	type Tea,
	TOOLS,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let plugin: string;

beforeEach(async () => {
	const installed = await installedServer();
	plugin = installed.plugin;
	world = await worldOf(installed.t);
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	assert.deepEqual(errors, []);
});

/** A script starting a thread `title` on `model` with `brief`, answering its id or why not. */
function starting(title: string, model: ModelChoice): string {
	const args = `{ title: ${JSON.stringify(title)}, brief: 'Write the note.', model: ${JSON.stringify(model)} }`;
	return script(`try { return await ${TOOLS}start(${args}); } catch (error) { return error.message; }`);
}

/** The session named `name` at `tea`, once it is there. */
async function threadNamed(tea: Tea, name: string): Promise<SessionId> {
	const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.includes(name), name);
	return sessions.get(name)!;
}

/**
 * A sweep to which what was said by now counts as told or missed. The clock stays as it is: Roam takes one that jumps
 * for a worker that fell silent, and closes its link.
 */
function agedSweep(): Promise<void> {
	return sweeping({ ...freshLooks(), arrivesMs: -1_000 });
}

/** What a plugin's first sweep has. */
function freshLooks(): Looks {
	const workers = () => world.t.workers(context);
	return { workers, started: new Map(), unread: new Map(), arrivesMs: 30_000, longPastMs: 1e9 };
}

/** One sweep, as each minute has one. */
function sweeping(looks: Looks = freshLooks()): Promise<void> {
	return world.t.host.root((ctx) => sweep(world.t.host, new Turns(), looks, ctx), context);
}

/** How many reports of a finished run the coordinator has read. */
async function reportsHeard(tea: Tea): Promise<number> {
	return (await saidIn(world, tea.session, () => true, "the conversation")).split("finished a run").length - 1;
}

/** A thread that works for three seconds, long enough for something to happen meanwhile, then answers. */
const WORKING = [callAnswer("bash", { command: "sleep 3" }), "The note is written."];

/** The workspace with its thread "Green tea" at work. */
async function atWork(): Promise<{ readonly tea: Tea; readonly thread: SessionId }> {
	const threads = await modelAnswering(world, WORKING);
	const tea = await coordinatorAnswering(world, [starting("Green tea", threads), "Started.", "Heard."]);
	await say(world, tea.session, "Write a note");
	await saidIn(world, tea.session, (text) => text.includes("Started."), "the start");
	const thread = await threadNamed(tea, "Green tea");
	await saidIn(world, thread, (text) => text.includes("sleep 3"), "the thread at work");
	return { tea, thread };
}

/** Waits for the thread's answer. */
async function answeredBy(thread: SessionId): Promise<void> {
	await saidIn(world, thread, (text) => text.includes("assistant: The note is written."), "its answer");
}

/** Waits until the coordinator heard the thread's answer. */
async function heardAt(tea: Tea): Promise<void> {
	const heard = await saidIn(world, tea.session, (text) => text.includes("assistant: Heard."), "the report");
	assert.match(heard, /Thread "Green tea" [^\n]*finished a run\.\n\nThe note is written\./);
}

/** Gives thread `thread` more, as the coordinator's agent. */
async function tellAs(tea: Tea, thread: SessionId, message: string): Promise<void> {
	await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message }, ctx));
}

/** Gives thread `thread` work as another session's agent would, whatever the coordinator's session does. */
function giveTo(thread: SessionId): Promise<void> {
	return world.t.host.root(async (ctx) => {
		const author = { kind: "agent", session: thread, name: "Someone" } as const;
		const control = await ctx.get(SessionControl, { session: thread });
		await control.send({ text: "Go on", author, requestId: "go-on" }, ctx);
	}, context);
}

/** How many reports wait to be delivered. */
async function pending(tea: Tea): Promise<number> {
	return (await waiting(tea)).length;
}

/**
 * Waits until the report on the run in which `thread` answered `text` went to the coordinator: before it is kept, none
 * waits either.
 */
async function handedOver(tea: Tea, thread: SessionId, text: string): Promise<void> {
	await eventually(async () => {
		const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		const isKept = threads.some((one) => one.thread === thread && one.line === text);
		return isKept && (await pending(tea)) === 0;
	}, "the report handed over");
}

/** The reports that wait for the coordinator's session. */
function waiting({ coordinator }: Tea) {
	return world.t.host.root(async (ctx) => {
		const { reports } = await ctx.get(CoordinatorStore, {});
		return (await reports.ofCoordinator.page({ coordinator }, 100, ctx)).items;
	}, context);
}

/** Sets up to when thread `session` was seen. */
function seenUpTo({ coordinator }: Tea, session: SessionId, at: number): Promise<unknown> {
	return world.t.host.root(async (ctx) => {
		const store = await ctx.get(CoordinatorStore, {});
		return store.setThread({ coordinator, session, touchedAt: epochOf(at) }, ctx);
	}, context);
}

async function setPrivate(workspace: SessionId, isPrivate: boolean): Promise<void> {
	await as(world, world.owner, async (ctx) => {
		await withTicks(await ctx.get(Workspace, { workspace }), "share")!.setPrivate({ private: isPrivate }, ctx);
	});
}

/** Making a thousand sessions takes a while. */
const LARGE = { timeout: 180_000 };

describe("a report", () => {
	it("comes once of a run the plugin was applied in", async () => {
		const { tea, thread } = await atWork();
		for (const file of ["worker.ts", "server.ts"]) await appendFile(join(plugin, file), "\n// Changed.\n");
		await world.t.apply(context);
		await answeredBy(thread);
		await heardAt(tea);
		await sweeping();
		assert.equal(await reportsHeard(tea), 1);
	});

	it("waits for a coordinator's session that was archived", async () => {
		const { tea, thread } = await atWork();
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived }, ctx));
		await archive(true);
		await answeredBy(thread);
		await sweeping();
		await archive(false);
		await sweeping();
		await heardAt(tea);
		assert.equal(await reportsHeard(tea), 1);
	});

	it("goes to no session outside the workspace: it waits until the coordinator's is back", async () => {
		const { tea, thread } = await atWork();
		const other = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Elsewhere");
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: tea.session, to: other }, ctx));
		await answeredBy(thread);
		await sweeping();
		assert.equal(await reportsHeard(tea), 0);
		await moving(world, other, (at, ctx) => at.moveWorkspace({ workspace: tea.session, to: tea.place }, ctx));
		await sweeping();
		await heardAt(tea);
	});

	it("comes of each of two messages, one queued behind the other's run", async () => {
		const threads = await modelAnswering(world, [WORKING[0]!, "First done.", "Second done."]);
		const tea = await coordinatorAnswering(world, ["Heard one.", "Heard two."]);
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		await tellAs(tea, thread, "Do the first");
		await saidIn(world, thread, (text) => text.includes("sleep 3"), "the thread at work");
		await tellAs(tea, thread, "Do the second");
		const heard = await saidIn(world, tea.session, (text) => text.includes("Second done."), "the second report");
		assert.match(heard, /First done\./);
	});

	it("waits while its thread is Private, and comes once that is shared", async () => {
		const { tea, thread } = await atWork();
		await setPrivate(thread, true);
		await answeredBy(thread);
		await sweeping();
		assert.equal(await reportsHeard(tea), 0);
		await setPrivate(thread, false);
		await sweeping();
		await heardAt(tea);
	});

	it("stays when its thread is made Private while the coordinator's session still starts", async () => {
		const model = await modelAnswering(world, ["The note is written."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await giveTo(thread);
		await eventually(async () => (await pending(tea)) === 1, "the report kept");
		await setPrivate(thread, true);
		await sleep(3_000, context);
		assert.equal(await pending(tea), 1);
		assert.equal(await reportsHeard(tea), 0);
		await setPrivate(thread, false);
		await sweeping();
		await heardAt(tea);
	});

	it("starts nobody's session while it can't go", async () => {
		const model = await modelAnswering(world, ["The note is written."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await setPrivate(thread, true);
		await giveTo(thread);
		await eventually(async () => (await pending(tea)) === 1, "the report kept");
		for (let round = 0; round < 3; round += 1) await sweeping();
		assert.equal((await world.t.workers(context))[tea.session], undefined);
	});

	it("goes in the order things happened, a gap before the work after it", async () => {
		const model = await modelAnswering(world, ["Unseen.", "The note is written."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const first = await newSession(world, tea.place, "Green tea", { model });
		await tellAs(tea, first, "Write the note");
		await saidIn(world, tea.session, (text) => text.includes("Unseen."), "the first report");
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived }, ctx));
		await archive(true);
		await seenUpTo(tea, first, 1);
		await agedSweep();
		assert.equal(await pending(tea), 1);
		await giveTo(first);
		await answeredBy(first);
		await eventually(async () => (await pending(tea)) === 2, "both kept");
		await archive(false);
		await sweeping();
		const heard = await saidIn(world, tea.session, (text) => text.includes("The note is written."), "the last");
		assert.match(heard, /did something unseen[\s\S]*The note is written\./);
	});

	it("is kept through a Stop of the coordinator it waited for", async () => {
		const threads = await modelAnswering(world, ["The note is written."]);
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 60" })]);
		const waits = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(slow)}, wait: true });`;
		const tea = await coordinatorAnswering(world, [script(waits), "Heard."]);
		await say(world, tea.session, "Work a while");
		await saidIn(world, tea.session, (text) => text.includes("spawn"), "the coordinator at work");
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		await tellAs(tea, thread, "Write the note");
		await answeredBy(thread);
		await handedOver(tea, thread, "The note is written.");
		const busy = await saidIn(world, tea.session, () => true, "the coordinator still at work");
		assert.doesNotMatch(busy, /assistant: Heard\./);
		await steering(world, world.owner, tea.session, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await say(world, tea.session, "Go on");
		const heard = await saidIn(world, tea.session, (text) => text.includes("assistant: Heard."), "the report");
		assert.match(heard, /The note is written\./);
	});

	it("goes nowhere else when the coordinator's session is moved between two of them", async () => {
		// It works on: the end of its run would have the app deliver what waits, beside what is tried here.
		const tea = await coordinatorAnswering(world, [callAnswer("bash", { command: "sleep 60" })]);
		const other = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Elsewhere");
		const move = (from: WorkspaceId, to: WorkspaceId) =>
			moving(world, from, (at, ctx) => at.moveWorkspace({ workspace: tea.session, to }, ctx));
		// Kept as after a run, but with none: at a run's end the app delivers by itself, at a time of its own.
		for (const name of ["Green tea", "Black tea"]) {
			const session = await newSession(world, tea.place, name);
			const report = {
				run: 1,
				at: epochNow(),
				outcome: "answered",
				text: "The note is written.",
				said: "",
			} as const;
			await world.t.host.root(async (ctx) => {
				const store = await ctx.get(CoordinatorStore, {});
				await store.record({ coordinator: tea.coordinator, session, reports: [report] }, ctx);
			}, context);
		}
		assert.equal(await pending(tea), 2);
		await world.t.host.root(async (ctx) => {
			const store = await ctx.get(CoordinatorStore, {});
			// The store as it is, but the session is moved right after the first report went.
			const moved = new Proxy(store, {
				get: (target, name) =>
					name === "delivered"
						? async (...args: Parameters<typeof store.delivered>) => {
								await store.delivered(...args);
								await move(tea.place, other);
							}
						: Reflect.get(target, name),
			});
			await deliver({ store: moved, coordinator: tea.coordinator, turns: new Turns() }, ctx);
		}, context);
		assert.equal(await pending(tea), 1);
		assert.equal(await reportsHeard(tea), 1);
	});

	it("comes of each new thread while sweeps go over the workspace", async () => {
		const model = await modelAnswering(world, ["The note is written."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived }, ctx));
		await archive(true);
		let made = false;
		const sweeps = (async () => {
			while (!made) {
				await sweeping();
				await sleep(5, context);
			}
		})();
		try {
			for (const name of ["One", "Two", "Three", "Four"]) {
				const thread = await newSession(world, tea.place, name, { model });
				await giveTo(thread);
				await answeredBy(thread);
			}
			await eventually(async () => (await pending(tea)) === 4, "four reports kept");
		} finally {
			made = true;
			await sweeps;
		}
		assert.equal(await pending(tea), 4);
	});

	it("carries the whole question a person answered, however long", async () => {
		const question = `May I delete ${"this and ".repeat(100)}that?`;
		const ask = `return await tools.pi__things__workspace__ask({ question: ${JSON.stringify(question)}, choices: ['Yes', 'No'] });`;
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const model = await modelAnswering(world, [script(ask), "I asked.", "Deleted."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Clean up");
		const [asked] = await questionsFor(world, world.owner);
		await as(world, world.owner, async (ctx) => {
			const ref = withTicks(await ctx.get(Request, { request: asked!.request }), "respond")!;
			await ref.answer({ answer: { text: "Yes" } }, ctx);
		});
		const heard = await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.ok(heard.includes(`answered the thread's question "${question} [Yes / No]": Yes`), heard.slice(-3_000));
	});

	it("comes of a run that took its question back itself", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const both =
			"const { request } = await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });\n" +
			"return await tools.pi__things__workspace__withdraw({ request });";
		const model = await modelAnswering(world, [script(both), "Planted the oak."]);
		await giveTo(await newSession(world, tea.place, "Green tea", { model }));
		const heard = await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.match(heard, /Planted the oak\./);
	});

	it("says how to read a person's message too long to repeat, and the coordinator reads it whole", async () => {
		const long = `Start ${"of a long list ".repeat(2_000)}but never delete anything ${"of a long list ".repeat(2_000)}end`;
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const model = await modelAnswering(world, ["Read."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, long);
		// Work of an agent's makes the run worth a report; the person's words come along.
		await giveTo(thread);
		const heard = await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.doesNotMatch(heard, /never delete/);
		const entry = Number(/__message with `entry: (\d+)`/.exec(heard)?.[1]);
		const { text } = await coordinatingAs(world, tea, (ref, ctx) => ref.message({ thread, entry }, ctx));
		assert.equal(text, long.slice(0, 50_000));
	});
});

describe("a report that needs nothing", () => {
	/** A thread that says before `answers` that nothing is needed of the coordinator. */
	const quietly = (...answers: readonly string[]) =>
		modelAnswering(world, [script(`return await ${TOOLS}quiet({});`), ...answers]);

	it("stands in the chat at once, and is read with what a person writes next", async () => {
		const threads = await quietly("The note is written.", "One more line.");
		const tea = await coordinatorAnswering(world, ["Heard.", "Both heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		await tellAs(tea, thread, "Write the note");
		const chat = await saidIn(world, tea.session, (text) => text.includes("The note is written."), "the report");
		assert.match(chat, /Thread "Green tea" [^\n]*finished a run\.\n\nThe note is written\./);
		assert.match(chat, /needs nothing of you/);
		await eventually(async () => (await pending(tea)) === 0, "it delivered");
		await sweeping();
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "the chat"), /assistant:/);
		// The mark holds for the one run alone.
		await tellAs(tea, thread, "Add a line");
		await saidIn(world, tea.session, (text) => text.includes("assistant: Heard."), "the next report");
		assert.equal(await reportsHeard(tea), 2);
		await say(world, tea.session, "And?");
		await saidIn(world, tea.session, (text) => text.includes("assistant: Both heard."), "an answer");
	});

	it("is read by the coordinator at work with what it does next, in order", async () => {
		const threads = await modelAnswering(world, [
			script(`return await ${TOOLS}quiet({});`),
			"The note is written.",
			script(`return await ${TOOLS}quiet({});`),
			"A title, too.",
			"One more line.",
		]);
		const wait = callAnswer("bash", { command: "sleep 8" });
		const slow = await modelAnswering(world, [wait, "Slept."]);
		const waits = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(slow)}, wait: true });`;
		const tea = await coordinatorAnswering(world, [script(waits), "Worked.", "Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		await say(world, tea.session, "Work a while");
		await saidIn(world, tea.session, (text) => text.includes("spawn"), "the coordinator at work");
		await tellAs(tea, thread, "Write the note");
		await answeredBy(thread);
		await tellAs(tea, thread, "Give it a title");
		await saidIn(world, thread, (text) => text.includes("assistant: A title, too."), "its second answer");
		const chat = await saidIn(world, tea.session, (text) => text.includes("assistant: Worked."), "both reports");
		const at = ["The note is written.", "A title, too.", "assistant: Worked."].map((text) => chat.indexOf(text));
		assert.deepEqual(
			at,
			at.toSorted((a, b) => a - b),
		);
		assert.doesNotMatch(chat, /assistant: Heard\./);
		await tellAs(tea, thread, "Add a line");
		await saidIn(world, tea.session, (text) => text.includes("assistant: Heard."), "the next report");
	});

	it("keeps its place between the thread's other reports, and is there once", async () => {
		const quiet = script(`return await ${TOOLS}quiet({});`);
		const answers = [quiet, "The note is written.", "One more line.", quiet, "A title, too."];
		const threads = await modelAnswering(world, answers);
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 60" })]);
		const waits = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(slow)}, wait: true });`;
		const tea = await coordinatorAnswering(world, [script(waits), "Heard.", "Heard more."]);
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		await say(world, tea.session, "Work a while");
		await saidIn(world, tea.session, (text) => text.includes("spawn"), "the coordinator at work");
		await tellAs(tea, thread, "Write the note");
		await answeredBy(thread);
		await tellAs(tea, thread, "Add a line");
		await saidIn(world, thread, (text) => text.includes("assistant: One more line."), "its second answer");
		await tellAs(tea, thread, "Give it a title");
		await saidIn(world, thread, (text) => text.includes("assistant: A title, too."), "its third answer");
		// Not before the one that waits for the coordinator to be done.
		await eventually(async () => (await waiting(tea)).map(({ text }) => text).join() === "A title, too.", "the last");
		const [last] = await waiting(tea);
		await steering(world, world.owner, tea.session, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await say(world, tea.session, "Go on");
		const chat = await saidIn(world, tea.session, (text) => text.includes("A title, too."), "all read");
		const at = ["The note is written.", "One more line.", "A title, too."].map((text) => chat.indexOf(text));
		assert.ok(at[0]! > 0);
		assert.deepEqual(
			at,
			at.toSorted((a, b) => a - b),
		);
		// The server may stop before it noted that one went: tried again, it isn't there twice.
		await eventually(async () => (await pending(tea)) === 0, "all handed over");
		await world.t.host.root(async (ctx) => {
			const { coordinator } = tea;
			const { run, at, outcome, text, said } = last!;
			await (await ctx.get(QuietStore, {})).mark({ coordinator, session: thread, run }, ctx);
			const store = await ctx.get(CoordinatorStore, {});
			await store.record({ coordinator, session: thread, reports: [{ run, at, outcome, text, said }] }, ctx);
		}, context);
		await sweeping();
		await eventually(async () => (await pending(tea)) === 0, "it handed over again");
		assert.equal((await saidIn(world, tea.session, () => true, "the chat")).split("A title, too.").length, 2);
	});

	it("doesn't undo a Stop of the coordinator, whatever waits for that", async () => {
		const loud = await modelAnswering(world, ["The price list is done."]);
		const threads = await quietly("The note is written.");
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 60" })]);
		const waits = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(slow)}, wait: true });`;
		const tea = await coordinatorAnswering(world, [script(waits), "Heard."]);
		const [first, second] = [
			await newSession(world, tea.place, "Prices", { model: loud }),
			await newSession(world, tea.place, "Green tea", { model: threads }),
		];
		await say(world, tea.session, "Work a while");
		await saidIn(world, tea.session, (text) => text.includes("spawn"), "the coordinator at work");
		await tellAs(tea, first, "Compare the prices");
		await saidIn(world, first, (text) => text.includes("assistant: The price list is done."), "its answer");
		await handedOver(tea, first, "The price list is done.");
		await steering(world, world.owner, tea.session, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await tellAs(tea, second, "Write the note");
		await answeredBy(second);
		await sweeping();
		await sleep(2_000, context);
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "the chat"), /assistant: Heard\./);
		await say(world, tea.session, "Go on");
		await saidIn(world, tea.session, (text) => text.includes("The note is written."), "the report after that");
	});

	it("wakes the coordinator with what a person said there", async () => {
		const threads = await modelAnswering(world, [
			"Metric it is.",
			script(`return await ${TOOLS}quiet({});`),
			"The note is written.",
		]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		await say(world, thread, "Metric units in all the notes");
		await saidIn(world, thread, (text) => text.includes("Metric it is."), "its answer");
		await tellAs(tea, thread, "Write the note");
		const heard = await saidIn(world, tea.session, (text) => text.includes("assistant: Heard."), "the report");
		assert.match(heard, /Metric units in all the notes/);
	});

	it("waits for a coordinator's session that was archived, and still starts nothing", async () => {
		const threads = await quietly("The note is written.");
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model: threads });
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: tea.session, archived }, ctx));
		await archive(true);
		await giveTo(thread);
		await answeredBy(thread);
		await sweeping();
		await archive(false);
		await sweeping();
		await saidIn(world, tea.session, (text) => text.includes("The note is written."), "the report");
		await sweeping();
		assert.equal(await reportsHeard(tea), 1);
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "the chat"), /assistant:/);
	});
});

describe("what happened unseen", () => {
	/** What the coordinator hears of it: when, and where to read it, and nothing of what was said. */
	const missedAt = async (tea: Tea) => {
		const said = () => saidIn(world, tea.session, () => true, "the chat");
		// A sweep passes over a thread whose row still says that it is busy, a moment after its run is over.
		await eventually(async () => {
			await agedSweep();
			return (await said()).includes("did something unseen");
		}, "the line");
		const heard = await said();
		assert.match(
			heard,
			/Thread "Green tea" [^\n]*did something unseen\.\n\nWhat happened in this thread [^\n]*__read/,
		);
		await agedSweep();
		assert.equal((await said()).split("did something unseen").length, 2);
		assert.equal(await reportsHeard(tea), 0);
		return heard;
	};

	it("is told in one line, not pieced together, when a run ended while the plugin was off", async () => {
		const { tea, thread } = await atWork();
		await switchPlugin(world, false);
		await answeredBy(thread);
		await switchPlugin(world, true);
		await missedAt(tea);
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "The note is written.", "its line");
		// People, too: it may have asked them something.
		const [notice] = await noticesFor(world, world.owner, tea, ({ length }) => length === 1, "the notice");
		assert.deepEqual([notice!.event, notice!.session], ["fails", thread]);
		assert.match(notice!.text, /nobody heard of/);
	});

	it("is told of the first work given to a thread a person made", async () => {
		const model = await modelAnswering(world, WORKING);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await tellAs(tea, thread, "Write the note");
		await saidIn(world, thread, (text) => text.includes("sleep 3"), "the thread at work");
		await switchPlugin(world, false);
		await answeredBy(thread);
		await switchPlugin(world, true);
		await missedAt(tea);
	});

	it("never takes an answer to a person for the result of work that was stopped", async () => {
		const model = await modelAnswering(world, [callAnswer("bash", { command: "sleep 60" }), "x", "Only to you."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await tellAs(tea, thread, "Write the note");
		await saidIn(world, thread, (text) => text.includes("sleep 60"), "the thread at work");
		await switchPlugin(world, false);
		await steering(world, world.owner, thread, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await say(world, thread, "Just tell me something");
		await saidIn(world, thread, (text) => /assistant: (x|Only)/.test(text), "the direct answer");
		await switchPlugin(world, true);
		assert.doesNotMatch(await missedAt(tea), /assistant: x|Only to you/);
	});

	it("names the question a person answered unseen, asked before or meanwhile", async () => {
		const ask = (question: string) =>
			script(`return await tools.pi__things__workspace__ask({ question: '${question}', choices: ['Yes', 'No'] });`);
		const long = `Remove the copies? ${"They are old. ".repeat(20)}`;
		const model = await modelAnswering(world, [
			ask("Keep the original?"),
			"Asked.",
			ask(long),
			"Asked again.",
			"Done.",
		]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		const answer = async (text: string, before?: string) => {
			let asked: string | undefined;
			await eventually(async () => {
				asked = (await questionsFor(world, world.owner)).find(({ request }) => request !== before)?.request;
				return asked !== undefined;
			}, "a question");
			await as(world, world.owner, async (ctx) => {
				const request = asked as Parameters<typeof ctx.get<typeof Request>>[1]["request"];
				await withTicks(await ctx.get(Request, { request }), "respond")!.answer({ answer: { text } }, ctx);
			});
			return asked;
		};
		await tellAs(tea, thread, "Clean up");
		await saidIn(world, thread, (text) => text.includes("Asked."), "the question");
		await switchPlugin(world, false);
		const first = await answer("Yes");
		await saidIn(world, thread, (text) => text.includes("Asked again."), "the next question");
		await answer("No", first);
		await saidIn(world, thread, (text) => text.includes("Done."), "the end");
		await switchPlugin(world, true);
		await missedAt(tea);
		const { messages } = await coordinatingAs(world, tea, (ref, ctx) => ref.messages({ thread }, ctx));
		const texts = messages.map(({ text }) => text).join("\n");
		assert.match(texts, /the question "Keep the original\? \[Yes \/ No\]" was answered: Yes/);
		assert.match(texts, /the question "Remove the copies\? [^\n]*not known whole[^\n]*was answered: No/);
		const entry = Number(/"Remove[^\n]*`entry: (\d+)`\) was answered/.exec(texts)?.[1]);
		const { text } = await coordinatingAs(world, tea, (ref, ctx) => ref.message({ thread, entry }, ctx));
		assert.ok(text.includes(long), text);
	});

	it("is told of a thread whose worker died as it worked, and which holds no place for ever", async () => {
		const { tea, thread } = await atWork();
		const worker = (await world.t.workers(context))[thread];
		assert.ok(worker !== undefined && "pid" in worker);
		process.kill(worker.pid, "SIGKILL");
		await eventually(async () => {
			const now = (await world.t.workers(context))[thread];
			return now === undefined || now.status === "failed";
		}, "the worker gone");
		await agedSweep();
		await eventually(async () => {
			await agedSweep();
			return !(await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).threads.some(
				({ state }) => state === "working",
			);
		}, "the place free again");
		await saidIn(world, tea.session, (text) => /Thread "Green tea"/.test(text), "a word of it");
	});

	it("is asked of a session that seems busy again, when it could not be started at first", async () => {
		const { thread } = await atWork();
		const looks = freshLooks();
		const { host } = world.t;
		let tries = 0;
		// Every session's worker seems gone, and the first start fails.
		const failing: Pick<typeof host, "root"> = {
			root: (act, ctx) =>
				host.root((root) => {
					const get = root.get.bind(root) as typeof root.get;
					const once = (...args: Parameters<typeof root.get>) => {
						const params: { readonly session?: string } = args[1];
						if ((args[0] as unknown) !== SessionControl || params.session !== thread) return get(...args);
						tries += 1;
						return tries === 1 ? Promise.reject(new Error("no worker")) : get(...args);
					};
					Object.defineProperty(root, "get", { value: once });
					return act(root);
				}, ctx),
		};
		const gone = { ...looks, workers: async () => ({}) };
		const round = () => host.root((ctx) => sweep(failing, new Turns(), gone, ctx), context);
		// Its row says that it is busy a moment after its conversation does.
		await eventually(async () => {
			await round();
			return tries === 2;
		}, "a second try");
		await round();
		assert.equal(tries, 2);
	});

	it("is not told of what a thread did before it was moved in and resolved", async () => {
		const model = await modelAnswering(world, ["Done elsewhere."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, world.pi, "Green tea", { model });
		await say(world, thread, "Hello");
		await saidIn(world, thread, (text) => text.includes("Done elsewhere."), "its answer");
		await moving(world, world.pi, (at, ctx) => at.moveWorkspace({ workspace: thread, to: tea.place }, ctx));
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		await agedSweep();
		assert.equal(await pending(tea), 0);
		await notesOf(world, world.owner, tea, ([note]) => note?.resolved === true, "still resolved");
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "the chat"), /unseen/);
	});

	it("is said once after an update from a version that didn't note what it saw", async () => {
		const model = await modelAnswering(world, ["Unseen."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Do not publish");
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Unseen.", "its line");
		await seenUpTo(tea, thread, 0);
		await missedAt(tea);
	});

	it("is told at the next run already, before that run's report", async () => {
		const model = await modelAnswering(world, ["First.", "Unseen.", "The note is written."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Hello");
		// Heard of by the server, too: of what came before that it knows nothing.
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "First.", "the first answer");
		await switchPlugin(world, false);
		await say(world, thread, "Do not publish");
		await saidIn(world, thread, (text) => text.includes("Unseen."), "the unseen answer");
		await switchPlugin(world, true);
		await tellAs(tea, thread, "Write the note");
		const heard = await saidIn(world, tea.session, (text) => text.includes("The note is written."), "the report");
		assert.match(heard, /did something unseen[\s\S]*finished a run/);
		// It reads there what it missed.
		const after = Number(/`after: (\d+)`/.exec(heard)?.[1]);
		const { messages } = await coordinatingAs(world, tea, (ref, ctx) => ref.messages({ thread, after }, ctx));
		assert.deepEqual(
			messages.slice(0, 2).map(({ by, text }) => [by, text]),
			[
				[`person ${world.owner.name}`, "Do not publish"],
				["the thread", "Unseen."],
			],
		);
	});

	it("is told of a session whose worker died as it worked, before anything else is known of it", async () => {
		const model = await modelAnswering(world, ["First.", ...WORKING]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await newSession(world, world.pi, "Green tea", { model });
		await say(world, session, "Hello");
		await saidIn(world, session, (text) => text.includes("assistant: First."), "its answer");
		await say(world, session, "Wait");
		await saidIn(world, session, (text) => text.includes("sleep 3"), "it at work");
		const worker = (await world.t.workers(context))[session];
		assert.ok(worker !== undefined && "pid" in worker);
		process.kill(worker.pid, "SIGKILL");
		await eventually(async () => {
			const now = (await world.t.workers(context))[session];
			return now === undefined || now.status === "failed";
		}, "the worker gone");
		await moving(world, world.pi, (at, ctx) => at.moveWorkspace({ workspace: session, to: tea.place }, ctx));
		await eventually(async () => {
			await agedSweep();
			return (await saidIn(world, tea.session, () => true, "the chat")).includes("> First.");
		}, "the first report");
	});

	it("is told of a thread that worked elsewhere and came back", async () => {
		const model = await modelAnswering(world, ["First.", "The note is written."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const other = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Elsewhere");
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Hello");
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "First.", "its line");
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: thread, to: other }, ctx));
		await say(world, thread, "Go on");
		await answeredBy(thread);
		await moving(world, other, (at, ctx) => at.moveWorkspace({ workspace: thread, to: tea.place }, ctx));
		await missedAt(tea);
	});
});

describe("the limit", () => {
	it("counts a thread it started that someone made Private, and starts the next once there is room", async () => {
		const threads = await modelAnswering(world, [callAnswer("bash", { command: "sleep 8" }), "The note is written."]);
		const other = await modelAnswering(world, ["Other done."]);
		const tea = await coordinatorAnswering(world, [
			starting("Green tea", threads),
			"Started.",
			starting("Black tea", other),
			"It waits.",
			"Good to know.",
		]);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Write about green tea");
		await saidIn(world, tea.session, (text) => text.includes("Started."), "the start");
		const thread = await threadNamed(tea, "Green tea");
		await setPrivate(thread, true);

		await say(world, tea.session, "Now black tea");
		const waits = await saidIn(world, tea.session, (text) => text.includes("It waits."), "the queue");
		assert.match(waits, /"queued":\{"id":"[^"]+","before":0\}/);
		assert.doesNotMatch(waits, /Other done/);
		const heard = await saidIn(world, tea.session, (text) => text.includes("Good to know."), "the other's report");
		assert.match(heard, /Other done/);
		assert.doesNotMatch(heard, /The note is written/);
	});

	it("has room when the thread that held it was stopped, not by a word to it", async () => {
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 60" })]);
		const other = await modelAnswering(world, ["Other done."]);
		const tea = await coordinatorAnswering(world, ["Good to know."]);
		await limitTo(world, tea, 1);
		const thread = await newSession(world, tea.place, "Green tea", { model: slow });
		await tellAs(tea, thread, "Write the note");
		await saidIn(world, thread, (text) => text.includes("sleep 60"), "the thread at work");
		const { queued } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "Black tea", brief: "Write it", model: other }, ctx),
		);
		assert.equal(queued?.before, 0);
		await tellAs(tea, thread, "Call it Sencha");
		assert.equal((await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).queue.length, 1);
		await steering(world, world.owner, thread, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await saidIn(world, tea.session, (text) => text.includes("Other done."), "the other's report");
		assert.deepEqual((await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).queue, []);
	});

	it("counts a thread whose own agent is done while a subagent of its still works", async () => {
		const helper = await modelAnswering(world, [callAnswer("bash", { command: "sleep 9" }), "Helped."]);
		const spawn = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(helper)} });`;
		const threads = await modelAnswering(world, [script(spawn), "The helper is at it.", "The note is written."]);
		const other = await modelAnswering(world, ["Other done."]);
		const tea = await coordinatorAnswering(world, [
			starting("Green tea", threads),
			"Started.",
			"Heard.",
			starting("Black tea", other),
			"It waits.",
			"Heard the end.",
			"Heard the other.",
		]);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Write about green tea");
		await saidIn(world, tea.session, (text) => text.includes("assistant: Heard."), "the first run's report");
		await say(world, tea.session, "Now black tea");
		const waits = await saidIn(world, tea.session, (text) => text.includes("It waits."), "the queue");
		assert.match(waits, /"queued"/);
		assert.doesNotMatch(waits, /The note is written/);
		const heard = await saidIn(world, tea.session, (text) => text.includes("Heard the other."), "the other's report");
		assert.match(heard, /The note is written[\s\S]*Other done/);
	});
});

describe("a workspace with a thousand threads", () => {
	it("is looked after in a moment, no quiet thread woken, and a report still comes at once", LARGE, async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		await manyThreads(tea, 1_000);
		const before = Object.keys(await world.t.workers(context)).length;
		const took: number[] = [];
		for (let round = 0; round < 3; round += 1) {
			const from = performance.now();
			await sweeping();
			took.push(Math.round(performance.now() - from));
		}
		assert.equal(Object.keys(await world.t.workers(context)).length, before);
		assert.ok(Math.min(...took) < 1_000, took.join(", "));
		const model = await modelAnswering(world, ["The note is written."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await tellAs(tea, thread, "Write the note");
		await heardAt(tea);
	});
});

/** Threads with an earlier run each, all quiet: every tenth archived. */
async function manyThreads({ place, coordinator }: Tea, count: number): Promise<void> {
	const made: SessionId[] = [];
	for (let at = 0; at < count; at += 50)
		made.push(
			...(await Promise.all(Array.from({ length: 50 }, (_, i) => newSession(world, place, `Tea ${at + i}`)))),
		);
	await moving(world, place, async (ref, ctx) => {
		for (const [at, workspace] of made.entries())
			if (at % 10 === 0) await ref.archiveWorkspace({ workspace, archived: true }, ctx);
	});
	await world.t.host.root(async (ctx) => {
		const store = await ctx.get(CoordinatorStore, {});
		const own = await ownOf({ store, coordinator, turns: new Turns() }, ctx);
		const touchedAt = new Map((await sessionsAt(own, ctx)).map((live) => [live.session, live.touchedAt]));
		for (const session of made) {
			const row = { line: "Done", taken: 1, touchedAt: touchedAt.get(session) ?? epochOf(1) };
			await store.setThread({ coordinator, session, ...row }, ctx);
		}
	}, context);
}

describe("the coordinator's session", () => {
	it("is made anew when it was deleted for good while the plugin was off", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await switchPlugin(world, false);
		await moving(world, tea.place, (at, ctx) => at.removeWorkspace({ workspace: tea.session }, ctx));
		await switchPlugin(world, true);
		const next = await coordinating(world, world.owner, tea, (ref, ctx) =>
			until(
				withTicks(ref, "read")!.session,
				(id) => id !== null && id !== tea.session,
				within("a new session", ctx),
			),
		);
		await say(world, next!, "Hello");
		await saidIn(world, next!, (text) => text.includes("Hi."), "its answer");
	});
});

it("tells a guest of one thread neither what the work is for nor how much of it there may be", async () => {
	const tea = await coordinatorAnswering(world, ["Hi."], { goal: "Secret tea" });
	const thread = await newSession(world, tea.place, "Green tea");
	const guest = await person(world.t, { name: "Gil", in: [thread], role: "participant" }, context);
	const member = await person(world.t, { name: "Ann", in: [tea.place], role: "viewer" }, context);
	const goalOf = (who: typeof guest) =>
		as(world, who, async (ctx) => {
			const ref = withTicks(
				await ctx.get(CoordinatorKind.contract, { workspace: thread, thing: tea.coordinator }),
				"read",
			)!;
			const goal = await until(ref.goal, () => true, within("the goal", ctx));
			const limit = await until(ref.limit, () => true, within("the limit", ctx));
			return { goal, limit };
		});
	assert.deepEqual(await goalOf(guest), { goal: null, limit: null });
	assert.deepEqual(await goalOf(member), { goal: "Secret tea", limit: FIRST_LIMIT });
});
