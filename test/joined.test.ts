// Sessions that worked before they became threads, on a real server with faux models: the coordinator hears once what was
// done in them, and isn't woken for it.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, NO_TIME, type SessionId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { AdviceStore } from "../advice-store.ts";
import { CoordinatedWorkspace } from "../contract.ts";
import { keepFirst, SWEEPS_MAX } from "../joined.ts";
import { JoinedStore } from "../joined-store.ts";
import { ThreadMessages } from "../own.ts";
import { EXPLORED } from "../prompts.ts";
import { ownOf, sessionsAt } from "../standing.ts";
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
	reportingAs,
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

/** What is kept of thread `session`. */
const rowOf = ({ coordinator }: Tea, session: SessionId) =>
	world.t.host.root(async (ctx) => {
		const store = await ctx.get(CoordinatorStore, {});
		return (await store.whole.one.page({ coordinator, session }, 1, ctx)).items[0];
	}, context);

const isNew = (chat: string) => chat.split("is new here").length - 1;

/** Sweeps until the list says `line` of a thread. */
const notesUntil = (tea: Tea, line: string) =>
	eventually(async () => {
		await swept(world);
		return (await notesOf(world, world.owner, tea, () => true, "the list")).some((note) => note.line === line);
	}, "its line");

/** Sweeps until the coordinator's chat holds a first report: a session's row says a moment too long that it is busy. */
async function firstOf(tea: Tea): Promise<string> {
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
		const chat = await firstOf(tea);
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
		assert.doesNotMatch(await chatOf(tea), /assistant:|It says/);
	});

	it("is tried again when it can't be read at first, and said to be unread in the end", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const sessions = [await worked(world.pi, "Three shops."), await worked(world.pi, "Four shops.")];
		for (const session of sessions) {
			await saidIn(world, session, (said) => said.includes("shops."), "its answer");
			await movedTo(tea, session);
		}
		/** Keeps the first report of `session` where the first `fails` reads of it fail; how many were tried. */
		const kept = (session: SessionId, fails: number, unread?: Map<SessionId, number>) =>
			world.t.host.root(async (ctx) => {
				const store = await ctx.get(CoordinatorStore, {});
				const known = { store, coordinator: tea.coordinator, turns: new Turns() };
				const live = (await sessionsAt(await ownOf(known, ctx), ctx)).find((one) => one.session === session)!;
				const get = ctx.get.bind(ctx) as typeof ctx.get;
				let tries = 0;
				const failing = (...args: Parameters<typeof ctx.get>) => {
					if ((args[0] as unknown) !== ThreadMessages) return get(...args);
					tries += 1;
					return tries > fails ? get(...args) : Promise.reject(new Error("no worker"));
				};
				Object.defineProperty(ctx, "get", { value: failing });
				return (await keepFirst(known, live, ctx, unread)) ? tries : 0;
			}, context);
		await eventually(async () => (await kept(sessions[0]!, 1)) === 2, "the second try");
		// Sweeps leave it to the next one, but not for ever.
		const unread = new Map<SessionId, number>();
		await eventually(async () => (await kept(sessions[1]!, 9, unread)) === 3, "a sweep's tries");
		for (let sweeps = 2; sweeps < SWEEPS_MAX; sweeps += 1) await kept(sessions[1]!, 9, unread);
		assert.equal(await rowOf(tea, sessions[1]!), undefined);
		await kept(sessions[1]!, 9, unread);
		assert.ok(await rowOf(tea, sessions[1]!));
		await swept(world);
		const chat = await chatOf(tea);
		assert.match(chat, /> Three shops\./);
		assert.match(chat, /is new here[^\n]*\n\n[^\n]*can't be read now/);
		assert.equal(isNew(chat), 2);
	});

	it("hasn't done anything unseen when it was stopped in the middle of its work before", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, callAnswer("bash", { command: "sleep 60" }), "x", "A table.");
		await saidIn(world, session, (text) => text.includes("sleep 60"), "it at work");
		await steering(world, world.owner, session, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		await movedTo(tea, session);
		await firstOf(tea);
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread: session, message: "Go on" }, ctx));
		const chat = await chatOf(tea, (text) => text.includes("assistant: Heard."), "its report");
		assert.match(chat, /is new here[\s\S]*finished a run/);
		assert.doesNotMatch(chat, /unseen/);
	});

	it("is reported also where it noted where it stands and the end of that run was missed", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.");
		await answered(session, "Three shops.");
		await swept(world);
		await movedTo(tea, session);
		await reportingAs(world, tea, session, (ref, ctx) => ref.note({ line: "Halfway" }, ctx));
		const chat = await firstOf(tea);
		assert.doesNotMatch(chat, /unseen/);
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Halfway", "its own line");
		// What was said there before is known: a run that goes on with an old one doesn't tell it again.
		assert.ok((await rowOf(tea, session))!.taken > 0);
	});

	it("isn't told of where it rested here long before a version that tells it", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.");
		await answered(session, "Three shops.");
		await movedTo(tea, session);
		// One that an older version kept something of, too.
		const marked = await worked(world.pi, "Four shops.");
		await answered(marked, "Four shops.");
		await movedTo(tea, marked);
		await world.t.host.root(async (ctx) => {
			const store = await ctx.get(CoordinatorStore, {});
			await store.setThread({ coordinator: tea.coordinator, session: marked, resolved: true }, ctx);
			await (await ctx.get(JoinedStore, {})).clear({ coordinator: tea.coordinator }, ctx);
		}, context);
		await swept(world, -1_000, -1_000);
		await swept(world, -1_000, -1_000);
		assert.equal(await chatOf(tea), "");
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

	it("isn't quoted where it was asked for a setup, as nothing of that is", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Run ./this.sh first");
		await answered(session, "Run ./this.sh first");
		await world.t.host.root(async (ctx) => {
			const store = await ctx.get(AdviceStore, {});
			await store.explored({ session, coordinator: tea.coordinator }, ctx);
		}, context);
		await movedTo(tea, session);
		await notesUntil(tea, EXPLORED);
		assert.doesNotMatch(
			await chatOf(tea, (text) => text.includes(EXPLORED), "a word of it"),
			/this\.sh|the shops|__read/,
		);
	});

	it("shows that it waits for an answer", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const ask = "return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });";
		const session = await worked(world.pi, script(ask), "I asked.");
		await answered(session, "I asked.");
		await movedTo(tea, session);
		await firstOf(tea);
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
		assert.match(await firstOf(tea), /> Three shops\./);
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

	it("is followed from the first work it is given on: nothing went unseen before", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const model = await modelAnswering(world, [callAnswer("bash", { command: "sleep 3" }), "Three shops."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Compare the shops" }, ctx));
		const row = await rowOf(tea, thread);
		assert.ok(row !== undefined && row.touchedAt > NO_TIME);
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
