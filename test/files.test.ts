// The files and folders people add to a workspace, on a real server with faux models: an Editor adds them as the
// machine names them, every session is told where they are, and nobody else learns of them.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type PagePerson, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatorKind, type ProjectFile } from "../contract.ts";
import {
	as,
	coordinating,
	coordinatorAnswering,
	modelAnswering,
	newSession,
	pluginCopy,
	say,
	setPrivate,
	type Tea,
	thisMachine,
	toldIn,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let plugin: string;
let folder: string;
let machine: MachineId;

beforeEach(async () => {
	plugin = await pluginCopy();
	folder = await realpath(await mkdtemp(join(tmpdir(), "coordinator-added-")));
	await writeFile(join(folder, "spec.md"), "# The spec");
	await mkdir(join(folder, "api"));
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
	machine = await thisMachine(world);
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	await rm(folder, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

/** The files as `who` reads them, once `test` holds. */
const listed = (tea: Tea, test: (files: readonly ProjectFile[]) => boolean, who: PagePerson = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) =>
		until(withTicks(ref, "read")!.files, (files) => test(files), within("the files", ctx)),
	);

const add = (tea: Tea, file: { readonly path: string; readonly name?: string }, who: PagePerson = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "configure")!.addFile({ machine, ...file }, ctx));

describe("the files people add", () => {
	it("are named to the coordinator and its threads, as the machine has them, until someone drops them", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await symlink(join(folder, "spec.md"), join(folder, "newest"));
		await add(tea, { path: join(folder, "newest"), name: "The spec" });
		await add(tea, { path: `${folder}/x/../api/` });
		await add(tea, { path: join(folder, "spec.md") });
		const files = await listed(tea, (files) => files.length === 2);
		assert.deepEqual(
			files.map(({ path, name, kind, about }) => [path, name, kind, about]),
			[
				[join(folder, "spec.md"), "The spec", "file", ""],
				[join(folder, "api"), "api", "folder", ""],
			],
		);
		const [spec, api] = files;
		await coordinating(world, world.owner, tea, async (ref, ctx) => {
			const configure = withTicks(ref, "configure")!;
			await configure.describeFile({ id: spec!.id, was: "", about: "What to build" }, ctx);
			await assert.rejects(configure.describeFile({ id: spec!.id, was: "", about: "Mine" }, ctx), /meanwhile/);
			await configure.dropFile({ id: api!.id }, ctx);
			await assert.rejects(configure.dropFile({ id: api!.id }, ctx), /no such file/);
			await assert.rejects(configure.describeFile({ id: api!.id, was: "", about: "Gone" }, ctx), /no such file/);
		});
		const thread = await newSession(world, tea.place, "Green tea", { model: await modelAnswering(world, ["Done."]) });
		for (const session of [tea.session, thread]) {
			await say(world, session, "Hello");
			const told = await toldIn(world, session, "workspace_files");
			assert.ok(told.includes(`\n\n- ${join(folder, "spec.md")} ("The spec"): What to build\n</`), told);
		}
	});

	it("are there, and on a machine the one who adds them may use", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await assert.rejects(add(tea, { path: join(folder, "none.md") }), /not_found|no such|isn't there/i);
		for (const name of ["a\nb", "a\u2028b"]) {
			await writeFile(join(folder, name), "");
			await assert.rejects(add(tea, { path: join(folder, name) }), /line break/);
		}
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) =>
				// Cast: no machine at all.
				withTicks(ref, "configure")!.addFile({ machine: "nowhere" as MachineId, path: folder }, ctx),
			),
		);
		assert.deepEqual(await listed(tea, () => true), []);
	});

	it("are an Editor's to add, a Viewer's to see and nothing of a guest's", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const thread = await newSession(world, tea.place, "Green tea");
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "editor" }, context);
		await add(tea, { path: join(folder, "spec.md") }, ann);
		for (const role of ["viewer", "participant"] as const) {
			const who = await person(world.t, { name: role, in: [tea.place], role }, context);
			assert.equal((await listed(tea, (files) => files.length === 1, who))[0]?.name, "spec.md");
			const may = await coordinating(world, who, tea, async (ref) => withTicks(ref, "configure") !== undefined);
			assert.equal(may, false, role);
		}
		const leo = await person(world.t, { name: "Leo", in: [thread], role: "editor" }, context);
		await as(world, leo, async (ctx) => {
			const ref = await ctx.get(CoordinatorKind.contract, { workspace: thread, thing: tea.coordinator });
			const read = withTicks(ref, "read")!;
			assert.deepEqual(await until(read.files, () => true, within("nothing", ctx)), []);
		});
	});

	it("are told to a session made Private, too: it works beside the others", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await add(tea, { path: folder });
		const mine = await newSession(world, tea.place, "Mine", { model: await modelAnswering(world, ["Done."]) });
		await setPrivate(world, mine, true);
		await say(world, mine, "Hello");
		assert.ok((await toldIn(world, mine, "workspace_files")).includes(`- ${folder} (a folder)\n</`));
	});
});
