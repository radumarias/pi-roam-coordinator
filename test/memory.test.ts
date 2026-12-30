// What a workspace remembers, on a real server with faux models: every thread and the coordinator read the list and open,
// add, correct and forget notes; people do in the settings, by their role; a Private session keeps none. And the
// instructions people write at the place, which Roam gives all sessions there.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, type MemoryHead } from "../contract.ts";
import {
	as,
	coordinating,
	coordinatorAnswering,
	modelAnswering,
	newSession,
	pluginCopy,
	saidIn,
	say,
	script,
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

const LEAVES = { name: "Leaves", summary: "Where the tea is from", text: "From Assam, second flush." };

/** A call of `verb` with `args` in a script. */
const calls = (verb: string, args: object) => script(`return await ${TOOLS}${verb}(${JSON.stringify(args)});`);

/** The notes' list as the owner reads it, once `test` holds. */
const listed = (tea: Tea, test: (list: readonly MemoryHead[]) => boolean, what: string) =>
	coordinating(world, world.owner, tea, async (ref, ctx) =>
		until(withTicks(ref, "read")!.memory, (list) => test(list), within(what, ctx)),
	);

/** Runs `fn` on the Coordinator of `tea` as the agent of `session`. */
async function reportingAs<T>(
	tea: Tea,
	session: SessionId,
	fn: (ref: Awaited<ReturnType<typeof reportAt>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await world.t.client({ kind: "worker", session }, context);
	return client.root(async (ctx) => fn(await reportAt(tea, session, ctx), ctx), context);
}

const reportAt = async ({ coordinator }: Tea, workspace: SessionId, ctx: Ctx<PiRoamPrincipal>) =>
	withTicks(await ctx.get(CoordinatorKind.contract, { workspace, thing: coordinator }), "report")!;

describe("what a workspace remembers", () => {
	it("is noted by one thread, read by the next and by the coordinator, corrected and forgotten", async () => {
		const tea = await coordinatorAnswering(world, [calls("recall", { name: "leaves" }), "From Assam."]);
		const first = await newSession(world, tea.place, "First", {
			model: await modelAnswering(world, [calls("remember", LEAVES), "Noted."]),
		});
		await say(world, first, "Find out where it is from");
		await saidIn(world, first, (text) => text.includes("Noted."), "its answer");
		assert.deepEqual(
			(await listed(tea, (list) => list.length === 1, "the note")).map(({ name, summary, by }) => [
				name,
				summary,
				by,
			]),
			[["Leaves", LEAVES.summary, "thread"]],
		);
		await say(world, tea.session, "Where is it from?");
		const said = await saidIn(world, tea.session, (text) => text.includes("assistant: From Assam."), "the note read");
		assert.match(said, /second flush/);
		assert.match(await toldIn(world, tea.session, "workspace_memory"), /Leaves: Where the tea is from/);

		const corrects =
			`const { version } = await ${TOOLS}recall({ name: "Leaves" });\n` +
			`return await ${TOOLS}remember({ ...${JSON.stringify({ ...LEAVES, text: "From Darjeeling." })}, version });`;
		const second = await newSession(world, tea.place, "Second", {
			model: await modelAnswering(world, [
				calls("remember", { ...LEAVES, text: "Mine." }),
				script(corrects),
				calls("forget", { name: "Cups" }),
				"Corrected.",
			]),
		});
		await say(world, second, "Check that");
		const told = await saidIn(world, second, (text) => text.includes("Corrected."), "the correction");
		assert.match(await toldIn(world, second, "workspace_memory"), /Leaves: Where the tea is from/);
		assert.match(told, /there is a note named \\?"Leaves\\?" already/);
		assert.match(told, /no note named/);
		const { text, by } = await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "read")!.recall({ name: "Leaves" }, ctx),
		);
		assert.deepEqual([text, by], ["From Darjeeling.", "thread"]);
		await reportingAs(tea, second, (ref, ctx) => ref.forget({ name: "Leaves" }, ctx));
		await listed(tea, (list) => list.length === 0, "it forgotten");
	});

	it("is a Viewer's to read, an Editor's to change, and nothing of a guest's", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const thread = await newSession(world, tea.place, "Green tea");
		await reportingAs(tea, thread, (ref, ctx) => ref.remember(LEAVES, ctx));
		const may = async (role: "viewer" | "participant" | "editor") => {
			const who = await person(world.t, { name: role, in: [tea.place], role }, context);
			return coordinating(world, who, tea, async (ref, ctx) => {
				const { version } = await withTicks(ref, "read")!.recall({ name: "Leaves" }, ctx);
				const configure = withTicks(ref, "configure");
				await configure?.remember({ ...LEAVES, version }, ctx);
				return configure !== undefined;
			});
		};
		assert.deepEqual([await may("viewer"), await may("participant"), await may("editor")], [false, false, true]);
		assert.equal((await listed(tea, () => true, "the list"))[0]?.by, "person");
		const leo = await person(world.t, { name: "Leo", in: [thread], role: "editor" }, context);
		await as(world, leo, async (ctx) => {
			const ref = await ctx.get(CoordinatorKind.contract, { workspace: thread, thing: tea.coordinator });
			const read = withTicks(ref, "read")!;
			assert.deepEqual(await until(read.memory, () => true, within("nothing", ctx)), []);
			await assert.rejects(read.recall({ name: "Leaves" }, ctx), /isn't yours to read/);
			assert.equal(withTicks(ref, "configure"), undefined);
		});
	});

	it("takes nothing from a session made Private, which has no tools for it", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const thread = await newSession(world, tea.place, "Mine");
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: thread }), "share")!;
			await place.setPrivate({ private: true }, ctx);
		});
		await assert.rejects(
			reportingAs(tea, thread, (ref, ctx) => ref.remember(LEAVES, ctx)),
			/Private/,
		);
		await assert.rejects(
			reportingAs(tea, thread, (ref, ctx) => ref.forget({ name: "Leaves" }, ctx)),
			/Private/,
		);
	});
});

it("gives the coordinator and its threads the instructions written at the place", async () => {
	const tea = await coordinatorAnswering(world, ["Hi."]);
	await as(world, world.owner, async (ctx) => {
		const at = withTicks(await ctx.get(Workspace, { workspace: tea.place }), "make")!;
		await at.makeThing({ kind: InstructionsKind.name, name: "Instructions", input: { text: "Tests first." } }, ctx);
	});
	const thread = await newSession(world, tea.place, "Green tea", { model: await modelAnswering(world, ["Done."]) });
	for (const session of [tea.session, thread]) {
		await say(world, session, "Hello");
		assert.match(await toldIn(world, session, "workspace_instructions"), /Tests first\./);
	}
});
