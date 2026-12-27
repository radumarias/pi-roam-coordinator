// Work beyond the limit, on a real server: it waits in the order it came, starts by itself, also after a restart, and
// people and the coordinator put it first or take it out.

import assert from "node:assert/strict";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	callAnswer,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { QueuedWork } from "../contract.ts";
import { testRepo } from "./repo.ts";
import {
	coordinating,
	coordinatorAnswering,
	modelAnswering,
	moving,
	newSession,
	pluginCopy,
	saidIn,
	say,
	script,
	sessionsIn,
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

const limitTo = (tea: Tea, limit: number) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setLimit({ limit }, ctx));

/** What waits, as `who` reads it, once `test` holds. */
const queueOf = (tea: Tea, test: (queue: readonly QueuedWork[]) => boolean, what: string, who = world.owner) =>
	coordinating(
		world,
		who,
		tea,
		async (ref, ctx) =>
			(await until(withTicks(ref, "read")!.queue, ({ rows }) => test(rows), within(what, ctx))).rows,
	);
const titles = (queue: readonly QueuedWork[]) => queue.map(({ title }) => title);

/** Puts what waits as `title` first or out, as `who`. */
async function arrange(tea: Tea, title: string, to: "first" | "out", who: PagePerson = world.owner): Promise<void> {
	const { id } = (await queueOf(tea, (all) => titles(all).includes(title), title)).find((one) => one.title === title)!;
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
		await limitTo(tea, 2);
		await say(world, tea.session, "Do all six");
		const given = await saidIn(world, tea.session, (text) => text.includes("All given."), "the starts");
		assert.equal(given.split('"queued"').length, 5, given);
		assert.deepEqual(titles(await queueOf(tea, (all) => all.length === 4, "four")), names.slice(2));
		world = { ...world, t: await world.t.restart(context) };
		assert.deepEqual(titles(await queueOf(tea, () => true, "it")), names.slice(2));
		await open("go");
		const all = await threads(tea, 6);
		assert.deepEqual([...all.keys()].sort(), ["Coordinator", ...names].sort());
		for (const name of names) {
			const said = await saidIn(world, all.get(name)!, (text) => text.includes("Done."), name);
			assert.equal(said.split(`Do ${name}`).length, 2, said);
		}
		await queueOf(tea, (left) => left.length === 0, "nothing left");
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
		await limitTo(tea, 1);
		await say(world, tea.session, "Do all four");
		await saidIn(world, tea.session, (text) => text.includes("All given."), "the starts");
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "participant" }, context);
		const leo = await person(world.t, { name: "Leo", in: [tea.place], role: "viewer" }, context);
		assert.equal((await queueOf(tea, () => true, "it for Leo", leo)).length, 3);
		assert.equal(await coordinating(world, leo, tea, async (ref) => withTicks(ref, "mark")), undefined);
		await arrange(tea, "Two", "out", ann);
		assert.deepEqual(titles(await queueOf(tea, (all) => all.length === 2, "two")), ["Three", "Four"]);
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
		await limitTo(tea, 1);
		const idle = await newSession(world, tea.place, "Idle", { model });
		await say(world, idle, "Hi");
		await saidIn(world, idle, (text) => text.includes("Hello."), "its answer");
		await say(world, tea.session, "Do it");
		await saidIn(world, tea.session, (text) => text.includes("Given."), "the start");
		await say(world, tea.session, "Now the other");
		await saidIn(world, tea.session, (text) => text.includes("Told."), "it told");
		assert.deepEqual(
			(await queueOf(tea, () => true, "it")).map(({ title, thread }) => [title, thread]),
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
		await limitTo(tea, 1);
		const [away, gone] = [await idleOne(tea, "Away", model), await idleOne(tea, "Gone", model)];
		await say(world, tea.session, "Do it");
		await saidIn(world, tea.session, (text) => text.includes("Given."), "the start");
		await say(world, tea.session, "Now the others");
		await queueOf(tea, (all) => all.length === 3, "three");
		const archive = (archived: boolean) =>
			moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: away, archived }, ctx));
		await archive(true);
		await moving(world, tea.place, (at, ctx) => at.removeWorkspace({ workspace: gone }, ctx));
		await queueOf(tea, (all) => titles(all).join() === "Last", "the last alone shown");
		await open("go");
		await queueOf(tea, (all) => all.length === 0, "it started");
		await archive(false);
		assert.match(await saidIn(world, away, (text) => text.includes("Written."), "its work"), /Write Away/);
		// The deleted one's went with it, with no word of it.
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "all"), /could not start/);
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
		await limitTo(tea, 1);
		await say(world, tea.session, "Do both");
		await queueOf(tea, (all) => all.length === 1, "it waits");
		const config = join(repo.root, ".git", "config");
		await rename(config, `${config}.kept`);
		await writeFile(config, "[broken\n");
		await open("go");
		const [next] = await queueOf(tea, ([one]) => one !== undefined && one.why !== "", "why");
		assert.match(next!.why, /config/);
		const heard = await saidIn(world, tea.session, (text) => text.includes("could not start"), "word of it");
		assert.match(heard, /"Next" could not start, though there is room: [^\n]*config/);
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
	return session;
}
