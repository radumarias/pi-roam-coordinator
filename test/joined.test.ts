// Sessions that worked before they became threads, on a real server with faux models: the coordinator hears once what was
// done in them, and isn't woken for it.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatedWorkspace } from "../contract.ts";
import { keepFirst, TRIES_MAX } from "../joined.ts";
import { ThreadMessages } from "../own.ts";
import { ownOf, rowsOf, sessionsAt } from "../standing.ts";
import { CoordinatorStore } from "../store.ts";
import { Turns } from "../turns.ts";
import {
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	installedServer,
	makePlace,
	modelAnswering,
	moving,
	newSession,
	notesOf,
	noticesFor,
	saidIn,
	say,
	script,
	setPrivate,
	steering,
	swept,
	type Tea,
	TOOLS,
	type World,
	worldOf,
} from "./world.ts";

let world: World;

beforeEach(async () => {
	world = await worldOf((await installedServer()).t);
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	assert.deepEqual(errors, []);
});

/** A session "Green tea" at `place` whose model gives `answers`, the first of them given to "Compare the shops". */
async function worked(place: World["pi"], ...answers: readonly string[]): Promise<SessionId> {
	const model = await modelAnswering(world, answers);
	const session = await newSession(world, place, "Green tea", { model });
	await say(world, session, "Compare the shops");
	return session;
}

const answered = (session: SessionId, text: string) =>
	saidIn(world, session, (said) => said.includes(`assistant: ${text}`), "its answer");

const movedTo = (tea: Tea, session: SessionId, from = world.pi) =>
	moving(world, from, (at, ctx) => at.moveWorkspace({ workspace: session, to: tea.place }, ctx));

const chatOf = (tea: Tea, test: (text: string) => boolean = () => true, what = "the chat") =>
	saidIn(world, tea.session, test, what);

const isNew = (chat: string) => chat.split("is new here").length - 1;

/** Sweeps until the coordinator's chat holds a first report: a session's row says a moment too long that it is busy. */
async function firstReport(tea: Tea): Promise<string> {
	await eventually(async () => {
		await swept(world);
		return isNew(await chatOf(tea)) > 0;
	}, "the first report");
	return chatOf(tea);
}

describe("a session with work of before", () => {
	it("is reported once when it is moved in, and the coordinator isn't woken", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.", "Prices are in.", "A table, too.");
		await answered(session, "Three shops.");
		await say(world, session, "Add prices");
		await answered(session, "Prices are in.");
		await movedTo(tea, session);
		const chat = await firstReport(tea);
		assert.match(chat, /Thread "Green tea" [^\n]*is new here/);
		assert.match(chat, /> Compare the shops[\s\S]*Add prices[\s\S]*> Prices are in\./);
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Prices are in.", "its line");
		assert.equal((await noticesFor(world, world.owner, tea, () => true, "no alert")).length, 0);

		// From then on it is a thread like any other.
		await swept(world);
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread: session, message: "Make a table" }, ctx));
		const after = await chatOf(tea, (text) => text.includes("assistant: Heard."), "its report");
		assert.match(after, /is new here[\s\S]*finished a run[\s\S]*A table, too\./);
		assert.doesNotMatch(after, /unseen/);
		assert.deepEqual([isNew(after), after.split("assistant:").length], [1, 2]);
	});

	it("is reported at its next run's end where that comes first, and that run after it, both quietly", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const other = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Elsewhere");
		const session = await worked(other, "Three shops.", "Prices are in.");
		await answered(session, "Three shops.");
		await movedTo(tea, session, other);
		await say(world, session, "Add prices");
		const chat = await chatOf(tea, (text) => text.includes("finished a run"), "both reports");
		assert.match(chat, /> Compare the shops[\s\S]*> Three shops\.[\s\S]*finished a run[\s\S]*Prices are in\./);
		assert.doesNotMatch(chat.split("finished a run")[0]!, /Add prices|Prices are in/);
		await swept(world);
		assert.equal(isNew(await chatOf(tea)), 1);
		assert.doesNotMatch(await chatOf(tea), /assistant:/);
	});

	it("is tried again when it can't be read at first, and said to be unread in the end", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.");
		await answered(session, "Three shops.");
		await movedTo(tea, session);
		const store = { coordinator: tea.coordinator, turns: new Turns() };
		/** Tries the first report while no session can be read. */
		const failing = () =>
			world.t.host.root(async (ctx) => {
				const known = { ...store, store: await ctx.get(CoordinatorStore, {}) };
				const [live] = await sessionsAt(await ownOf(known, ctx), ctx);
				const get = ctx.get.bind(ctx) as typeof ctx.get;
				const broken = (...args: Parameters<typeof ctx.get>) =>
					(args[0] as unknown) === ThreadMessages ? Promise.reject(new Error("no worker")) : get(...args);
				Object.defineProperty(ctx, "get", { value: broken });
				await keepFirst(known, live!, true, ctx);
				return (await rowsOf(known, [session], ctx)).has(session);
			}, context);
		await eventually(async () => {
			const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
			return threads.every(({ state }) => state === "idle");
		}, "it idle");
		for (let tries = 1; tries < TRIES_MAX; tries += 1) assert.equal(await failing(), false);
		assert.equal(await failing(), true);
		await swept(world);
		assert.match(await chatOf(tea), /is new here[^\n]*\n\n[^\n]*can't be read now/);
	});

	it("is reported to a coordinator that gives it work right away", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.", "A table, too.");
		await answered(session, "Three shops.");
		await movedTo(tea, session);
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread: session, message: "Make a table" }, ctx));
		const chat = await chatOf(tea, (text) => text.includes("assistant: Heard."), "its report");
		assert.match(chat, /is new here[\s\S]*> Three shops\.[\s\S]*finished a run[\s\S]*A table, too\./);
		assert.equal(isNew(chat), 1);
	});

	it("shows that it waits for an answer", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const ask = "return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });";
		const session = await worked(world.pi, script(ask), "I asked.");
		await answered(session, "I asked.");
		await movedTo(tea, session);
		await firstReport(tea);
		await notesOf(world, world.owner, tea, ([note]) => note?.asking === true, "it asking");
	});

	it("is reported with the outcome when a person answers its question right away", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const ask = "return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });";
		const session = await worked(world.pi, script(ask), "I asked.", "Oak it is.");
		await answered(session, "I asked.");
		await movedTo(tea, session);
		await say(world, session, "Yes, oak");
		const chat = await chatOf(tea, (text) => text.includes("assistant: Heard."), "the outcome");
		assert.match(chat, /is new here[\s\S]*finished a run[\s\S]*Oak it is\./);
	});

	it("is reported also where its first run here notes where it stands, or is stopped", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const wait = callAnswer("bash", { command: "sleep 60" });
		const noting = script(`return await ${TOOLS}note({ line: "Halfway" });`);
		const noted = await worked(world.pi, "Three shops.", noting, "Prices are in.");
		await answered(noted, "Three shops.");
		await movedTo(tea, noted);
		await say(world, noted, "Add prices");
		await chatOf(tea, (text) => isNew(text) === 1, "the first report");

		const stopped = await worked(world.pi, "Four shops.", wait);
		await answered(stopped, "Four shops.");
		await movedTo(tea, stopped);
		await say(world, stopped, "Wait");
		await saidIn(world, stopped, (text) => text.includes("sleep 60"), "it at work");
		await steering(world, world.owner, stopped, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await chatOf(tea, (text) => isNew(text) === 2, "the other's");
		const lines = (notes: readonly { readonly line: string }[]) => notes.some(({ line }) => line === "Four shops.");
		await notesOf(world, world.owner, tea, lines, "its line");
	});

	it("is told of only once it is shared, when it was Private", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.");
		await answered(session, "Three shops.");
		await setPrivate(world, session, true);
		await movedTo(tea, session);
		await swept(world);
		await swept(world);
		assert.equal(isNew(await chatOf(tea)), 0);
		await setPrivate(world, session, false);
		assert.match(await firstReport(tea), /> Three shops\./);
	});
});

describe("a session without any", () => {
	it("is looked at by no one, and its first run is none of before", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const model = await modelAnswering(world, ["Three shops."]);
		const session = await newSession(world, tea.place, "Green tea", { model });
		await swept(world);
		await say(world, session, "Compare the shops");
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Three shops.", "its line");
		await swept(world);
		assert.equal(await chatOf(tea), "");
	});

	it("isn't new to a coordinator that tells it something as it works", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(tea.place, callAnswer("bash", { command: "sleep 3" }), "Three shops.", "Four.");
		await saidIn(world, session, (text) => text.includes("sleep 3"), "it at work");
		await coordinatingAs(world, tea, (ref, ctx) =>
			ref.tell({ thread: session, message: "Only tea", steer: true }, ctx),
		);
		const chat = await chatOf(tea, (text) => text.includes("assistant: Heard."), "its report");
		await swept(world);
		assert.equal(isNew(chat) + isNew(await chatOf(tea)), 0);
	});
});
