// What the coordinator suggests, and threads that only read, on a real server with faux models: nothing starts before
// someone says so, what they start goes through the queue, and one that only reads changes no file until it may.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import {
	callAnswer,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { Suggestion } from "../contract.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	limitTo,
	modelAnswering,
	moving,
	pluginCopy,
	queueOf,
	saidIn,
	say,
	script,
	sessionsIn,
	type Tea,
	TOOLS,
	toldIn,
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

/** What is suggested in `tea` as `who` reads it, once `test` holds. */
const suggestedOf = (tea: Tea, test: (all: readonly Suggestion[]) => boolean, what: string, who = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => until(withTicks(ref, "read")!.suggested, test, within(what, ctx)));

const decide = (tea: Tea, who: PagePerson, ids: string[], to: "start" | "dismiss") =>
	coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "mark")!.decide({ ids, to }, ctx));

const letWrite = (tea: Tea, thread: Parameters<typeof saidIn>[1], who = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "mark")!.letWrite({ thread }, ctx));

describe("what the coordinator suggests", () => {
	it("starts once someone who may says so, through the queue, or goes away", async () => {
		const model = await modelAnswering(world, ["Done one.", "Done two."]);
		const suggests = script(
			`const threads = ['Green', 'Black', 'White'].map((title) => ({ title, brief: 'Write about ' + title, model: ${JSON.stringify(model)} }));\n` +
				`return await ${TOOLS}suggest({ threads });`,
		);
		const looks = script(`return await ${TOOLS}look({});`);
		const tea = await coordinatorAnswering(world, [suggests, "Pick some.", looks, "Seen.", "Heard.", "Heard."]);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "What could we write about tea? Propose first.");
		const all = await suggestedOf(tea, ({ length }) => length === 3, "the suggestions");
		assert.deepEqual(
			all.map(({ title, line, readOnly }) => [title, line, readOnly]),
			["Green", "Black", "White"].map((title) => [title, `Write about ${title}`, false]),
		);
		assert.equal((await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).threads.length, 0);
		await say(world, tea.session, "How is everything?");
		assert.match(await saidIn(world, tea.session, (text) => text.includes("Seen."), "its look"), /"suggested":\[/);

		const viewer = await person(world.t, { name: "Vi", in: [tea.place], role: "viewer" }, context);
		await coordinating(world, viewer, tea, async (ref) => assert.equal(withTicks(ref, "mark"), undefined));
		const helper = await person(world.t, { name: "Pa", in: [tea.place], role: "participant" }, context);
		const [green, black, white] = all.map(({ id }) => id);
		await decide(tea, helper, [white!], "dismiss");
		await decide(tea, helper, [green!, black!, white!], "start");
		await suggestedOf(tea, ({ length }) => length === 0, "nothing left");
		await assert.rejects(decide(tea, helper, [green!], "start"), /started or dismissed/);
		const names = await sessionsIn(world, world.owner, tea.place, (now) => now.length === 3, "both threads");
		assert.deepEqual([...names.keys()].filter((name) => name !== "Coordinator").sort(), ["Black", "Green"]);
		for (const name of ["Green", "Black"])
			await saidIn(world, names.get(name)!, (text) => text.includes(`Write about ${name}`), `${name}'s brief`);
	});

	it("is nobody's to decide on who has a role in one thread only", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const model = await modelAnswering(world, ["Done."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		const { suggested } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.suggest({ threads: [{ title: "Two", brief: "Do Two" }] }, ctx),
		);
		const other = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "Reads", brief: "Look", model, readOnly: true }, ctx),
		);
		const guest = await person(world.t, { name: "Gu", in: [thread!], role: "editor" }, context);
		await coordinating(world, guest, { ...tea, place: thread! }, async (ref, ctx) => {
			assert.deepEqual(await until(withTicks(ref, "read")!.suggested, () => true, ctx), []);
			const mark = withTicks(ref, "mark")!;
			await assert.rejects(mark.decide({ ids: [suggested[0]!.id], to: "start" }, ctx), /workspace/);
			for (const one of [other.thread!, thread!])
				await assert.rejects(mark.letWrite({ thread: one }, ctx), /workspace/);
		});
		const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.equal(threads.find(({ name }) => name === "Reads")?.readOnly, true);
		assert.equal((await suggestedOf(tea, () => true, "it")).length, 1);
	});
});

describe("a thread that only reads", () => {
	it("runs commands but writes no file, nor does a subagent, until it may", async () => {
		const file = join(world.t.home, "tea.txt");
		const write = callAnswer("write", { path: file, content: "Tea" });
		const helper = await modelAnswering(world, [write, "Couldn't."]);
		const spawn = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(helper)}, wait: true });`;
		const model = await modelAnswering(world, [
			callAnswer("bash", { command: "echo looked" }),
			write,
			script(spawn),
			"Only read.",
			write,
			"Written.",
		]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "Look", brief: "Look into tea", model, readOnly: true }, ctx),
		);
		const said = await saidIn(world, thread!, (text) => text.includes("Only read."), "its report");
		assert.match(said, /looked/);
		assert.match(said, /only reads/);
		assert.match(said, /Couldn't/);
		assert.equal(existsSync(file), false);
		assert.match(await toldIn(world, thread!), /only reads/);
		const look = async () => (await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).threads[0]!;
		assert.equal((await look()).readOnly, true);
		await assert.rejects(
			coordinatingAs(world, tea, (ref, ctx) => ref.letWrite({ thread: thread! }, ctx)),
			/people say/,
		);
		// Nor does someone who doesn't see it.
		const stranger = await person(world.t, { name: "Pa", in: [tea.place], role: "participant" }, context);
		const setPrivate = (isPrivate: boolean) =>
			as(world, world.owner, async (ctx) => {
				const at = await ctx.get(Workspace, { workspace: thread! });
				await withTicks(at, "share")!.setPrivate({ private: isPrivate }, ctx);
			});
		await setPrivate(true);
		await assert.rejects(letWrite(tea, thread!, stranger), /no thread/);
		await setPrivate(false);
		assert.equal((await look()).readOnly, true);
		await letWrite(tea, thread!);
		await eventually(async () => (await look()).readOnly === undefined, "it may write");
		await say(world, thread!, "Now write it");
		await saidIn(world, thread!, (text) => text.includes("Written."), "its work");
		assert.equal(existsSync(file), true);
	});

	it("is none any more in another coordinator's workspace, where nobody would see why", async () => {
		const file = join(world.t.home, "tea.txt");
		const model = await modelAnswering(world, [
			"Looked.",
			callAnswer("write", { path: file, content: "Tea" }),
			"Written.",
		]);
		const from = await coordinatorAnswering(world, ["Heard."]);
		const to = await coordinatorAnswering(world, ["Heard."]);
		const { thread } = await coordinatingAs(world, from, (ref, ctx) =>
			ref.start({ title: "Look", brief: "Look into tea", model, readOnly: true }, ctx),
		);
		await saidIn(world, thread!, (text) => text.includes("Looked."), "its report");
		await moving(world, from.place, (at, ctx) => at.moveWorkspace({ workspace: thread!, to: to.place }, ctx));
		const { threads } = await coordinatingAs(world, to, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual(
			threads.map(({ name, readOnly }) => [name, readOnly]),
			[["Look", undefined]],
		);
		await say(world, thread!, "Now write it");
		await saidIn(world, thread!, (text) => text.includes("Written."), "its work");
		assert.equal(existsSync(file), true);
	});

	it("is one too that waited in the queue or was suggested, and none of its own accord", async () => {
		const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 3" }), "Slow done."]);
		const model = await modelAnswering(world, ["Read.", "Read."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard.", "Heard."]);
		await limitTo(world, tea, 1);
		await coordinatingAs(world, tea, async (ref, ctx) => {
			await ref.start({ title: "Slow", brief: "Do it", model: slow }, ctx);
			await ref.start({ title: "Waits", brief: "Look", model, readOnly: true }, ctx);
			const { suggested } = await ref.suggest(
				{ threads: [{ title: "Suggested", brief: "Look too", model, readOnly: true }] },
				ctx,
			);
			await ref.decide({ ids: [suggested[0]!.id], to: "start" }, ctx);
		});
		assert.equal((await queueOf(world, world.owner, tea, () => true, "it")).length, 2);
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 4, "all threads");
		await saidIn(world, names.get("Suggested")!, (text) => text.includes("Read."), "the last");
		const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual(
			new Map(threads.map(({ name, readOnly }) => [name, readOnly])),
			new Map([
				["Suggested", true],
				["Waits", true],
				["Slow", undefined],
			]),
		);
	});
});
