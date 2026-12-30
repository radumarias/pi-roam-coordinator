// What a project spends, on a real server with faux models: counted as runs end, those of subagents too, shown to who
// may see it and to the coordinator's agent, and still counted once a thread is archived or deleted.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import { type PagePerson, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { UsageShown } from "../contract.ts";
import { NOTHING_SPENT } from "../spent.ts";
import {
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	modelAnswering,
	moving,
	newSession,
	pluginCopy,
	reportingAs,
	saidIn,
	say,
	script,
	setPrivate,
	type Tea,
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

/** What `tea` spent as `who` reads it, once `test` holds. */
const usageOf = (who: PagePerson, tea: Tea, test: (usage: UsageShown | null) => boolean, what: string) =>
	coordinating(world, who, tea, (ref, ctx) => until(withTicks(ref, "read")!.usage, test, within(what, ctx)));

const isCounted = (usage: UsageShown | null, session: SessionId) =>
	usage?.rows.some((row) => row.session === session) === true;

/** What is counted for `session`. */
const spentBy = (usage: UsageShown | null, session: SessionId) =>
	usage?.rows.find((row) => row.session === session) ?? NOTHING_SPENT;

const spent = (cost: number) => ({ cost, input: 10, output: 1 });

describe("what a project spends", () => {
	it("is counted as each run ends, and stays over a restart", async () => {
		const model = await modelAnswering(world, ["Done.", "Done again."]);
		const tea = await coordinatorAnswering(world, ["Heard.", "Heard.", "Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Begin");
		await saidIn(world, thread, (text) => text.includes("Done."), "the first run");
		const first = await usageOf(world.owner, tea, (all) => isCounted(all, thread), "the first run counted");
		const { output } = spentBy(first, thread);
		assert.ok(output > 0, "tokens are counted");
		await say(world, tea.session, "Hello");
		await usageOf(world.owner, tea, (all) => isCounted(all, tea.session), "the coordinator's own run counted");
		await say(world, thread, "Again");
		await saidIn(world, thread, (text) => text.includes("Done again."), "the second run");
		await usageOf(world.owner, tea, (all) => spentBy(all, thread).output > output, "the second run on top");
		world = { ...world, t: await world.t.restart(context) };
		await usageOf(world.owner, tea, (all) => spentBy(all, thread).output > output, "it after a restart");
	});

	it("counts what subagents spent", async () => {
		const words = "word ".repeat(400);
		const helper = await modelAnswering(world, [words]);
		const spawn = `return await tools.pi__subagents__tools__spawn({ name: 'helper', task: 'Help', model: ${JSON.stringify(helper)}, wait: true });`;
		const model = await modelAnswering(world, [script(spawn), "Done."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Begin");
		await saidIn(world, thread, (text) => text.includes("Done."), "the run");
		await usageOf(world.owner, tea, (all) => spentBy(all, thread).output > 300, "the helper's answer counted");
	});

	it("counts a thread while it still works, as a person may archive it then", async () => {
		const wait = script("await new Promise((done) => setTimeout(done, 60_000));");
		const model = await modelAnswering(world, [script("return 1;"), wait]);
		const tea = await coordinatorAnswering(world, []);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Begin");
		await usageOf(world.owner, tea, (all) => isCounted(all, thread), "its first round counted");
		await moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: thread, archived: true }, ctx));
		const all = await usageOf(world.owner, tea, (all) => all?.rows.length === 0, "it once archived");
		assert.ok((all?.all.output ?? 0) > 0);
	});

	it("counts a thread that archives itself once it is done", async () => {
		const archive = script("return await tools.pi__sessions__session__archive({});");
		const model = await modelAnswering(world, [archive, "word ".repeat(400)]);
		const tea = await coordinatorAnswering(world, []);
		const thread = await newSession(world, tea.place, "Green tea", { model });
		await say(world, thread, "Do it, and archive yourself");
		const isGone = (all: UsageShown | null) => all?.rows.length === 0 && all.all.output > 300;
		await usageOf(world.owner, tea, isGone, "its last answer once it archived itself");
	});

	it("shows each thread only to who sees it, and none to a guest of one", async () => {
		const tea = await coordinatorAnswering(world, []);
		const [open, hidden] = [await newSession(world, tea.place, "Open"), await newSession(world, tea.place, "Hidden")];
		await reportingAs(world, tea, open, (ref, ctx) => ref.spent(spent(1), ctx));
		await reportingAs(world, tea, hidden, (ref, ctx) => ref.spent(spent(2), ctx));
		await setPrivate(world, hidden, true);
		// A Private one's is nobody's to know from here on.
		await reportingAs(world, tea, hidden, (ref, ctx) => ref.spent(spent(50), ctx));
		const viewer = await person(world.t, { name: "Vi", in: [tea.place], role: "viewer" }, context);
		const guest = await person(world.t, { name: "Gu", in: [open], role: "viewer" }, context);
		const seen = await usageOf(viewer, tea, (all) => all?.all.cost === 3, "what the viewer sees");
		assert.deepEqual(seen?.rows, [{ session: open, ...spent(1) }]);
		assert.equal(await usageOf(guest, { ...tea, place: open }, () => true, "what the guest sees"), null);
	});

	it("still counts a thread that was archived, deleted or moved elsewhere", async () => {
		const tea = await coordinatorAnswering(world, []);
		const thread = await newSession(world, tea.place, "Green tea");
		await reportingAs(world, tea, thread, (ref, ctx) => ref.spent(spent(3), ctx));
		await usageOf(world.owner, tea, (all) => isCounted(all, thread), "it");
		await moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: thread, archived: true }, ctx));
		const isGone = (all: UsageShown | null) => all?.rows.length === 0 && all.all.cost === 3;
		await usageOf(world.owner, tea, isGone, "it once archived");
		await moving(world, tea.place, (at, ctx) => at.removeWorkspace({ workspace: thread }, ctx));
		await usageOf(world.owner, tea, isGone, "it once deleted");
	});

	it("is told to the coordinator's agent when it asks", async () => {
		const tea = await coordinatorAnswering(world, []);
		const thread = await newSession(world, tea.place, "Green tea");
		await reportingAs(world, tea, thread, (ref, ctx) => ref.spent(spent(2_500_000), ctx));
		await reportingAs(world, tea, tea.session, (ref, ctx) => ref.spent(spent(1_000_000), ctx));
		const plain = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual([plain.usage, plain.threads[0]?.usage], [undefined, undefined]);
		const { usage, threads } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({ usage: true }, ctx));
		assert.deepEqual(threads[0]?.usage, { cost: 2.5, read: 10, written: 1 });
		assert.deepEqual(usage, {
			all: { cost: 3.5, read: 20, written: 2 },
			coordinator: { cost: 1, read: 10, written: 1 },
		});
	});
});
