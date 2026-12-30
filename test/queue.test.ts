// Work beyond the limit, on a real server: it waits in the order it came, starts by itself, also after a restart, and
// people and the coordinator put it first or take it out.

import assert from "node:assert/strict";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	callAnswer,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, type QueuedWork } from "../contract.ts";
import { QueueStore } from "../queue-store.ts";
import { testRepo } from "./repo.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	limitTo,
	modelAnswering,
	moving,
	newSession,
	pluginCopy,
	queueOf,
	saidIn,
	say,
	script,
	sessionsIn,
	steering,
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

const titles = (queue: readonly QueuedWork[]) => queue.map(({ title }) => title);

/** Puts what waits as `title` first or out, as `who`. */
async function arrange(tea: Tea, title: string, to: "first" | "out", who: PagePerson = world.owner): Promise<void> {
	const { id } = (await queueOf(world, world.owner, tea, (all) => titles(all).includes(title), title)).find(
		(one) => one.title === title,
	)!;
	await coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "mark")!.arrange({ id, to }, ctx));
}

/** A script that starts a thread for each of `names`, each with its own of `models` or all with the one. */
const starts = (names: readonly string[], ...models: ModelChoice[]) =>
	script(
		`const all = [];\nconst models = ${JSON.stringify(models)};\n` +
			`for (const [at, title] of ${JSON.stringify(names)}.entries()) ` +
			`all.push(await ${TOOLS}start({ title, brief: 'Do ' + title, model: models[at] ?? models[0] }));\nreturn all;`,
	);

/** A command that goes on until file `name` is there, in the server's home. */
const waitFor = (name: string) =>
	callAnswer("bash", { command: `while [ ! -e '${join(world.t.home, name)}' ]; do sleep 0.1; done` });
const open = (name: string) => writeFile(join(world.t.home, name), "");

/** The threads there are, by name, once there are `count`. */
const threads = (tea: Tea, count: number) =>
	sessionsIn(world, world.owner, tea.place, (names) => names.length === count + 1, `${count} threads`);

describe("work beyond the limit", () => {
	it("waits in order and is all done, a restart between", async () => {
		const model = await modelAnswering(world, [waitFor("go"), waitFor("go"), ...Array(6).fill("Done.")]);
		const names = ["One", "Two", "Three", "Four", "Five", "Six"];
		const tea = await coordinatorAnswering(world, [starts(names, model), "All given.", ...Array(6).fill("Heard.")]);
		await limitTo(world, tea, 2);
		await say(world, tea.session, "Do all six");
		const given = await saidIn(world, tea.session, (text) => text.includes("All given."), "the starts");
		assert.equal(given.split('"queued"').length, 5, given);
		assert.deepEqual(
			titles(await queueOf(world, world.owner, tea, (all) => all.length === 4, "four")),
			names.slice(2),
		);
		world = { ...world, t: await world.t.restart(context) };
		assert.deepEqual(titles(await queueOf(world, world.owner, tea, () => true, "it")), names.slice(2));
		await open("go");
		const all = await threads(tea, 6);
		assert.deepEqual([...all.keys()].sort(), ["Coordinator", ...names].sort());
		for (const name of names) {
			const said = await saidIn(world, all.get(name)!, (text) => text.includes("Done."), name);
			assert.equal(said.split(`Do ${name}`).length, 2, said);
		}
		await queueOf(world, world.owner, tea, (left) => left.length === 0, "nothing left");
	});

	it("goes first or out as a person or the coordinator says, never for who may only read", async () => {
		const models = [
			await modelAnswering(world, [waitFor("go"), "Done."]),
			await modelAnswering(world, ["Done."]),
			await modelAnswering(world, ["Done."]),
			await modelAnswering(world, [waitFor("two"), "Done."]),
		];
		const tea = await coordinatorAnswering(world, [
			starts(["One", "Two", "Three", "Four"], ...models),
			"All given.",
			script(
				`const { queue } = await ${TOOLS}look({});\nconst { id } = queue.find((one) => one.title === 'Four');\n` +
					`await ${TOOLS}queue({ id, to: 'first' });\nreturn (await ${TOOLS}look({})).queue.map((one) => one.title);`,
			),
			"Changed.",
			...Array(3).fill("Heard."),
		]);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Do all four");
		await saidIn(world, tea.session, (text) => text.includes("All given."), "the starts");
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "participant" }, context);
		const leo = await person(world.t, { name: "Leo", in: [tea.place], role: "viewer" }, context);
		assert.equal((await queueOf(world, leo, tea, () => true, "it for Leo")).length, 3);
		assert.equal(await coordinating(world, leo, tea, async (ref) => withTicks(ref, "mark")), undefined);
		await arrange(tea, "Two", "out", ann);
		assert.deepEqual(titles(await queueOf(world, world.owner, tea, (all) => all.length === 2, "two")), [
			"Three",
			"Four",
		]);
		await say(world, tea.session, "Four first");
		assert.match(
			await saidIn(world, tea.session, (text) => text.includes("Changed."), "the change"),
			/\["Four","Three"\]/,
		);
		await open("go");
		assert.deepEqual([...(await threads(tea, 2)).keys()].sort(), ["Coordinator", "Four", "One"]);
		await open("two");
		assert.ok((await threads(tea, 3)).has("Three"));
	});

	it("is told an idle thread once there is room, all that came for it at once", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello.", "In blue then."]);
		const tea = await coordinatorAnswering(world, [
			starts(["Slow"], slow),
			"Given.",
			script(
				`const { threads } = await ${TOOLS}look({});\nconst { thread } = threads.find((one) => one.name === 'Idle');\n` +
					`return [await ${TOOLS}tell({ thread, message: 'Write it.' }), await ${TOOLS}tell({ thread, message: 'In blue.' })];`,
			),
			"Told.",
			"Heard.",
			"Heard.",
		]);
		await limitTo(world, tea, 1);
		const idle = await newSession(world, tea.place, "Idle", { model });
		await say(world, idle, "Hi");
		await saidIn(world, idle, (text) => text.includes("Hello."), "its answer");
		await say(world, tea.session, "Do it");
		await saidIn(world, tea.session, (text) => text.includes("Given."), "the start");
		await say(world, tea.session, "Now the other");
		await saidIn(world, tea.session, (text) => text.includes("Told."), "it told");
		assert.deepEqual(
			(await queueOf(world, world.owner, tea, () => true, "it")).map(({ title, thread }) => [title, thread]),
			[["Idle", idle]],
		);
		await open("go");
		const said = await saidIn(world, idle, (text) => text.includes("In blue then."), "both heard");
		assert.match(said, /Write it\.\s+In blue\./);
	});

	it("waits for a thread that was archived, and goes with one deleted, holding up nothing else", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello.", "Written."]);
		const tea = await coordinatorAnswering(world, [
			starts(["Slow"], slow),
			"Given.",
			script(
				`const { threads } = await ${TOOLS}look({});\n` +
					"for (const { thread, name } of threads) if (name !== 'Slow') " +
					`await ${TOOLS}tell({ thread, message: 'Write ' + name });\n` +
					`return await ${TOOLS}start({ title: 'Last', brief: 'Do it', model: ${JSON.stringify(slow)} });`,
			),
			"Told.",
			"Heard.",
			"Heard.",
			"Heard.",
		]);
		await limitTo(world, tea, 1);
		const [away, gone] = [await idleOne(tea, "Away", model), await idleOne(tea, "Gone", model)];
		await say(world, tea.session, "Do it");
		await saidIn(world, tea.session, (text) => text.includes("Given."), "the start");
		await say(world, tea.session, "Now the others");
		await queueOf(world, world.owner, tea, (all) => all.length === 3, "three");
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: away, archived }, ctx));
		await archive(true);
		await moving(world, tea.place, (at, ctx) => at.removeWorkspace({ workspace: gone }, ctx));
		await queueOf(world, world.owner, tea, (all) => titles(all).join() === "Last", "the last alone shown");
		await open("go");
		await queueOf(world, world.owner, tea, (all) => all.length === 0, "it started");
		assert.deepEqual(await kept(tea), [away]);
		// It holds up nothing else: there is room once the last is done.
		await saidIn(world, tea.session, (text) => text.split("finished a run").length === 3, "both reports");
		await eventually(
			async () => (await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).working === 0,
			"the last shown as done",
		);
		const more = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "More", brief: "Do it", model: slow }, ctx),
		);
		assert.deepEqual([more.queued, typeof more.thread], [undefined, "string"]);
		await archive(false);
		assert.match(await saidIn(world, away, (text) => text.includes("Written."), "its work"), /Write Away/);
		// The deleted one's went with it, with no word of it.
		assert.deepEqual(await kept(tea), []);
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "all"), /could not start/);
	});

	it("starts in the place of a thread that was resolved while its folder was made ready", async () => {
		const repo = await testRepo(world.t.home);
		const model = await modelAnswering(world, ["Done."]);
		const tea = await coordinatorAnswering(world, ["Heard."], { folder: repo.root });
		await limitTo(world, tea, 1);
		const setup = `while [ ! -e '${join(world.t.home, "go")}' ]; do sleep 0.1; done`;
		await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setWork({ setup }, ctx));
		const start = (title: string) =>
			coordinatingAs(world, tea, (ref, ctx) => ref.start({ title, brief: `Do ${title}`, model }, ctx));
		const { thread } = await start("One");
		assert.equal((await start("Two")).queued?.before, 0);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread: thread!, resolved: true }, ctx),
		);
		await open("go");
		await saidIn(world, (await threads(tea, 2)).get("Two")!, (text) => text.includes("Done."), "the second's work");
	});

	it("waits with the coordinator that told it: one who has the thread now tells it itself", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello.", "In blue then."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const other = await coordinatorAnswering(world, ["Heard."]);
		await limitTo(world, tea, 1);
		const thread = await idleOne(tea, "Moved", model);
		await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Slow", brief: "Do it", model: slow }, ctx));
		const told = await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "In red." }, ctx));
		assert.equal(told.queued?.before, 0);
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: thread, to: other.place }, ctx));
		await queueOf(world, world.owner, tea, (all) => all.length === 0, "nothing of it shown");
		const now = await coordinatingAs(world, other, (ref, ctx) => ref.tell({ thread, message: "In blue." }, ctx));
		assert.deepEqual(now, {});
		const said = await saidIn(world, thread, (text) => text.includes("In blue then."), "the thread");
		assert.doesNotMatch(said, /In red/);
	});

	it("waits behind what a person has the thread do, also when that is stopped or steered", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello.", waitFor("never"), "And that."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		await limitTo(world, tea, 1);
		const thread = await idleOne(tea, "Woken", model);
		await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Slow", brief: "Do it", model: slow }, ctx));
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Then the table." }, ctx));
		await say(world, thread, "Go on");
		await saidIn(world, thread, (text) => text.includes("sleep 0.1"), "it at work");
		const now = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.tell({ thread, message: "Another branch.", steer: true }, ctx),
		);
		assert.deepEqual(now, {});
		// There is room, but a Stop would drop what is sent behind the run.
		await open("go");
		await eventually(
			async () => (await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx))).working === 1,
			"the slow one done",
		);
		await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Last", brief: "Do it", model: slow }, ctx));
		assert.deepEqual(titles(await queueOf(world, world.owner, tea, () => true, "it")), ["Woken", "Last"]);
		await steering(world, world.owner, thread, ({ feed }, ctx) => withTicks(feed, "stop")!.abort(ctx));
		assert.match(await saidIn(world, thread, (text) => text.includes("And that."), "it"), /Then the table\./);
		await queueOf(world, world.owner, tea, (all) => all.length === 0, "the last started, too");
	});

	it("goes with a thread marked resolved, which stays so", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello.", "Written."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		await limitTo(world, tea, 1);
		const thread = await idleOne(tea, "Closed", model);
		await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Slow", brief: "Do it", model: slow }, ctx));
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Write it." }, ctx));
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		await queueOf(world, world.owner, tea, (all) => all.length === 0, "nothing left");
		await open("go");
		await saidIn(world, tea.session, (text) => text.includes("finished a run"), "the slow one's report");
		const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.equal(threads.find((one) => one.thread === thread)?.resolved, true);
		assert.doesNotMatch(await saidIn(world, thread, () => true, "all"), /Write it/);
	});

	it("goes on with a thread it made before a stop, following it from when it was", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello.", "Written."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard.", "Heard."]);
		await limitTo(world, tea, 1);
		await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Slow", brief: "Do it", model: slow }, ctx));
		const { queued } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "Made", brief: "Write it.", model }, ctx),
		);
		// As if it was made, and the server stopped before it heard its brief: people went on there.
		const thread = await idleOne(tea, "Made", model);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: false }, ctx),
		);
		await world.t.host.root(
			async (ctx) => (await ctx.get(QueueStore, {})).made({ id: queued!.id, thread, folder: "" }, ctx),
			context,
		);
		await open("go");
		assert.match(await saidIn(world, thread, (text) => text.includes("Written."), "its work"), /Write it\./);
		const told = await saidIn(world, tea.session, (text) => text.includes("Written."), "its report");
		assert.doesNotMatch(told, /did something unseen/);
	});

	it("is off with a stop of its thread, and left alone by who has a role in one thread only", async () => {
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const model = await modelAnswering(world, ["Hello."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		await limitTo(world, tea, 1);
		const thread = await idleOne(tea, "Idle", model);
		await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Slow", brief: "Do it", model: slow }, ctx));
		const { queued } = await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "More." }, ctx));
		const leo = await person(world.t, { name: "Leo", in: [tea.place], role: "viewer" }, context);
		await as(world, world.owner, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: thread }), "share")!;
			await share.setRole({ party: { kind: "person", person: leo.person }, role: "participant" }, ctx);
		});
		await as(world, leo, async (ctx) => {
			const at = { workspace: thread, thing: tea.coordinator };
			const mark = withTicks(await ctx.get(CoordinatorKind.contract, at), "mark")!;
			await assert.rejects(mark.arrange({ id: queued!.id, to: "out" }, ctx), /in its workspace/);
		});
		assert.equal((await queueOf(world, leo, tea, () => true, "it")).length, 1);
		const stopped = await coordinatingAs(world, tea, (ref, ctx) => ref.stop({ thread }, ctx));
		assert.deepEqual(stopped, { stopped: true });
		await queueOf(world, world.owner, tea, (all) => all.length === 0, "nothing left");
	});

	it("stays with why where it can't start, told once, and starts when that is seen to", async () => {
		const repo = await testRepo(world.t.home);
		const model = await modelAnswering(world, ["Done."]);
		const slow = await modelAnswering(world, [waitFor("go"), "Slow done."]);
		const tea = await coordinatorAnswering(
			world,
			[
				script(
					`await ${TOOLS}start({ title: 'Slow', brief: 'Do it', code: false, model: ${JSON.stringify(slow)} });\n` +
						`return await ${TOOLS}start({ title: 'Next', brief: 'Do it', model: ${JSON.stringify(model)} });`,
				),
				"Given.",
				...Array(4).fill("Heard."),
			],
			{ folder: repo.root },
		);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Do both");
		await queueOf(world, world.owner, tea, (all) => all.length === 1, "it waits");
		const config = join(repo.root, ".git", "config");
		await rename(config, `${config}.kept`);
		await writeFile(config, "[broken\n");
		await open("go");
		const [next] = await queueOf(world, world.owner, tea, ([one]) => one !== undefined && one.why !== "", "why");
		assert.match(next!.why, /config/);
		const heard = await saidIn(world, tea.session, (text) => text.includes("could not start"), "word of it");
		assert.match(heard, /"Next" could not start, though there is room \(queue id \w+\): [^\n]*config/);
		await rename(`${config}.kept`, config);
		await arrange(tea, "Next", "first");
		const said = await saidIn(world, (await threads(tea, 2)).get("Next")!, (text) => text.includes("Done."), "it");
		assert.match(said, /Do it/);
		assert.equal((await saidIn(world, tea.session, () => true, "all")).split("could not start").length, 2);
	});
});

/** A person's own thread that said hello and rests. */
async function idleOne(tea: Tea, name: string, model: ModelChoice): Promise<SessionId> {
	const session = await newSession(world, tea.place, name, { model });
	await say(world, session, "Hi");
	await saidIn(world, session, (text) => text.includes("Hello."), "its answer");
	// Its answer is there a moment before it is shown at rest: until then it takes up room.
	await eventually(async () => {
		const { threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		return threads.find(({ thread }) => thread === session)?.state === "idle";
	}, "it at rest");
	return session;
}

/** Whose work the store keeps for `tea`, shown or not. */
const kept = ({ coordinator }: Tea) =>
	world.t.host.root(async (ctx) => {
		const { items } = await (await ctx.get(QueueStore, {})).items.of.page({ coordinator }, 100, ctx);
		return items.map(({ thread }) => thread);
	}, context);
