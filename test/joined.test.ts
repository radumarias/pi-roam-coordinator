// Sessions that worked before they became threads, on a real server with faux models: the coordinator hears once what was
// done in them, and isn't woken for it.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { CoordinatedWorkspace } from "../contract.ts";
import { sweep } from "../reports.ts";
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
	type Tea,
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

/** One sweep to which all that was said counts as told or missed. */
function swept(): Promise<void> {
	const looks = { workers: () => world.t.workers(context), started: new Map(), arrivesMs: -1_000 };
	return world.t.host.root((ctx) => sweep(world.t.host, new Turns(), looks, ctx), context);
}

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
		await swept();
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
		await swept();
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread: session, message: "Make a table" }, ctx));
		const after = await chatOf(tea, (text) => text.includes("assistant: Heard."), "its report");
		assert.match(after, /is new here[\s\S]*finished a run[\s\S]*A table, too\./);
		assert.doesNotMatch(after, /unseen/);
		assert.deepEqual([isNew(after), after.split("assistant:").length], [1, 2]);
	});

	it("is reported at its next run's end where that comes first, with what was before that alone", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const other = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Elsewhere");
		const session = await worked(other, "Three shops.", "Prices are in.");
		await answered(session, "Three shops.");
		await movedTo(tea, session, other);
		await say(world, session, "Add prices");
		const chat = await chatOf(tea, (text) => isNew(text) > 0, "the first report");
		assert.match(chat, /> Compare the shops[\s\S]*> Three shops\./);
		assert.doesNotMatch(chat, /Add prices|Prices are in/);
		await swept();
		assert.equal(isNew(await chatOf(tea)), 1);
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

	it("is told of only once it is shared, when it was Private", async () => {
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await worked(world.pi, "Three shops.");
		await answered(session, "Three shops.");
		await setPrivate(world, session, true);
		await movedTo(tea, session);
		await swept();
		await swept();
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
		await swept();
		await say(world, session, "Compare the shops");
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Three shops.", "its line");
		await swept();
		assert.equal(await chatOf(tea), "");
	});
});
