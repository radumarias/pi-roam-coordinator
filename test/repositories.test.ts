// Threads that work in several repositories, on a real server with real ones: an Editor lists them, a thread gets a
// folder and a branch in each it names, made ready together and taken away each without losing anything, and is done with
// once the pull requests in all of them are merged.

import assert from "node:assert/strict";
import { access, mkdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	epochNow,
	epochOf,
	type FolderPath,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	callAnswer,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ProjectRepository, ThreadFolder, ThreadPull } from "../contract.ts";
import { PullStore } from "../pull-store.ts";
import { WorkStore } from "../work-store.ts";
import { ghAnswers, pullNode } from "./gh.ts";
import { git, type TestRepo, testRepo } from "./repo.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	folderIt,
	foldersOf,
	modelAnswering,
	moving,
	newSession,
	notesOf,
	pluginCopy,
	saidIn,
	say,
	script,
	sessionsIn,
	type Tea,
	TOOLS,
	thisMachine,
	toldIn,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let plugin: string;
let machine: MachineId;
let tea: TestRepo;
let shop: TestRepo;

beforeEach(async () => {
	ghAnswers({});
	plugin = await pluginCopy();
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
	machine = await thisMachine(world);
	tea = await testRepo(world.t.home);
	shop = await testRepo(world.t.home, "store");
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

const there = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);

const bash = (command: string) => callAnswer("bash", { command });
/** Commits everything where it is, wherever this machine has no name set for git. */
const COMMIT = "git add -A && git -c user.name=Tea -c user.email=tea@example.com commit -qm";

/** One start of thread "Both", in a script. */
const start = (model: ModelChoice, repositories: readonly string[], more = "") =>
	`${TOOLS}start({ title: "Both", brief: "Write the note.", model: ${JSON.stringify(model)}, repositories: ${JSON.stringify(repositories)}${more} })`;

/** Adds the repository in `folder` to the list at `at` as `who`. */
const add = (at: Tea, folder: string, who: PagePerson = world.owner) =>
	coordinating(world, who, at, (ref, ctx) =>
		// Cast: a full path.
		withTicks(ref, "configure")!.addRepository({ folder: { machine, folder: folder as FolderPath } }, ctx),
	);

/** The repositories as `who` reads them, once `test` holds. */
const listed = (
	at: Tea,
	test: (all: readonly ProjectRepository[]) => boolean = () => true,
	who: PagePerson = world.owner,
) =>
	coordinating(world, who, at, (ref, ctx) =>
		until(withTicks(ref, "read")!.repositories, (all) => test(all), within("the repositories", ctx)),
	);

/** The folder of a thread in repository `name`, once its folders are all in `state`. */
async function foldersIn(at: Tea, state: ThreadFolder["state"], many = 2) {
	const all = await foldersOf(
		world,
		world.owner,
		at,
		(rows) => rows.length === many && rows.every((row) => row.state === state),
		`the folders ${state}`,
	);
	return (name: string) => all.find(({ repository }) => repository === name)!;
}

/** Waits until nothing is left to do about any folder. */
const allGone = () =>
	eventually(
		() =>
			world.t.host.root(
				async (ctx) => (await (await ctx.get(WorkStore, {})).folders.standing.page({}, 1, ctx)).items.length === 0,
				context,
			),
		"the folders gone",
	);

const archive = (at: Tea, thread: WorkspaceId, archived = true) =>
	moving(world, at.place, (place, ctx) => place.archiveWorkspace({ workspace: thread, archived }, ctx));

/** A coordinator over `tea` with `store` in its list, whose thread "Both" worked in both: it ran `commands`. */
async function bothWorked(commands: readonly string[], more: readonly string[] = [], answers: readonly string[] = []) {
	const model = await modelAnswering(world, [...commands.map(bash), "Written.", ...more]);
	const script1 = script(`return await ${start(model, ["own", "store"])};`);
	const at = await coordinatorAnswering(world, [script1, "Started.", "Heard.", ...answers], { folder: tea.root });
	await add(at, shop.root);
	await say(world, at.session, "Write both");
	await saidIn(world, at.session, (text) => text.includes("Heard."), "the report");
	const thread = (await sessionsIn(world, world.owner, at.place, (names) => names.length === 2, "it")).get("Both")!;
	const folder = await foldersIn(at, "ready");
	return { at, thread, own: folder("tea"), store: folder("store") };
}

/** Where a thread's folder in `store` is, as its commands find it. */
const inStore = () => `cd "${world.t.home}"/.pi-coordinator/store/*`;

/** Has the folder of `thread` that couldn't be made be due to be tried again, as it is after a while. */
const tryAgain = (thread: WorkspaceId) =>
	world.t.host.root(async (ctx) => {
		const work = await ctx.get(WorkStore, {});
		const { items } = await work.folders.ofSessions.page({ sessions: [thread] }, 9, ctx);
		const { id } = items.find(({ state }) => state === "failed")!;
		await work.move({ id, from: "failed", to: "failed", at: epochOf(1) }, ctx);
	}, context);

/** Has all pull requests due to be asked about now, as they are after a while. */
const dueNow = () =>
	world.t.host.root(async (ctx) => {
		const { folders } = await ctx.get(WorkStore, {});
		const pulls = await ctx.get(PullStore, {});
		for (const { id, coordinator, session } of (await folders.standing.page({}, 9, ctx)).items)
			await pulls.ask({ id, coordinator, session: session as SessionId, at: epochNow(), opened: false }, ctx);
	}, context);

describe("a thread that works in several repositories", () => {
	it("gets a folder and a branch in each, and is told of all with its task", async () => {
		const { at, thread, own, store } = await bothWorked([
			`echo green > green.md && ${COMMIT} green`,
			`${inStore()} && echo black > black.md && ${COMMIT} black`,
		]);
		assert.equal(own.branch, store.branch);
		assert.equal(await git(tea.root, "show", `${own.branch}:green.md`), "green");
		assert.equal(await git(shop.root, "show", `${store.branch}:black.md`), "black");
		assert.equal(await folderIt(world, thread), own.folder);
		const said = await saidIn(world, thread, () => true, "the thread");
		for (const { folder } of [own, store]) assert.ok(said.includes(folder), said);
		// Its task and all of its folders in one message, before it does anything.
		assert.equal(said.split("Write the note.").length, 2, said);
		assert.ok(said.indexOf(store.folder) < said.indexOf("toolResult"), said);
		const { threads } = await coordinatingAs(world, at, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual([threads[0]!.branch, threads[0]!.repositories], [own.branch, ["own", "store"]]);
		await archive(at, thread);
		await allGone();
		assert.deepEqual([await there(own.folder), await there(store.folder)], [false, false]);
	});

	it("keeps the one with something left in it alone, and gets the other back when it goes on", async () => {
		const { at, thread, own, store } = await bothWorked(
			["echo green > green.md", `${inStore()} && echo black > black.md && ${COMMIT} black`],
			[bash("cat green.md"), bash(`cat green.md && ${inStore()} && cat black.md`), "More."],
		);
		await archive(at, thread);
		const kept = (await foldersIn(at, "kept", 1))("tea");
		assert.equal(kept.why, "changed");
		await eventually(async () => !(await there(store.folder)), "the other gone");
		await archive(at, thread, false);
		await say(world, thread, "Go on");
		const said = await saidIn(world, thread, (text) => text.includes("More."), "its answer");
		assert.match(said, /repository store[^\n]*made anew[\s\S]*Nothing was run yet[\s\S]*toolResult: green\nblack/);
		assert.equal((await foldersIn(at, "ready"))("store").branch, store.branch);
		assert.equal((await foldersIn(at, "ready"))("tea").folder, own.folder);
	});

	it("goes on in the one it works in while another repository is gone, is told, and has it back later", async () => {
		const { at, thread, own } = await bothWorked(
			[`echo green > green.md && ${COMMIT} green`, `${inStore()} && echo black > black.md && ${COMMIT} black`],
			[
				bash("cat green.md"),
				bash("cat green.md"),
				"More.",
				bash("pwd"),
				bash(`${inStore()} && cat black.md`),
				"Back.",
			],
		);
		await archive(at, thread);
		await allGone();
		const away = join(world.t.home, "away");
		await rename(shop.root, away);
		await archive(at, thread, false);
		await say(world, thread, "Go on");
		const said = await saidIn(world, thread, (text) => text.includes("More."), "its answer");
		assert.match(said, /folder in the repository store can't be made[\s\S]*toolResult: green/);
		const all = await foldersOf(world, world.owner, at, (rows) => rows.length === 2, "both");
		const states = all.map(({ repository, state }) => [repository, state]).toSorted();
		assert.deepEqual(states, [
			["store", "failed"],
			["tea", "ready"],
		]);
		assert.equal(await there(own.folder), true);
		// Tried again after a while, not at each step.
		await rename(away, shop.root);
		await tryAgain(thread);
		await say(world, thread, "And there?");
		assert.match(await saidIn(world, thread, (text) => text.includes("Back."), "it back"), /toolResult: black/);
	});

	it("goes on without one that is gone, too, when nobody but people told it anything", async () => {
		const model = await modelAnswering(world, [
			bash("pwd"),
			bash(`echo green > green.md && ${COMMIT} green`),
			"Seen.",
			...[bash("cat green.md"), bash("cat green.md"), "More."],
		]);
		const stop = `const { thread } = await ${start(model, ["own", "store"])};
return await ${TOOLS}stop({ thread });`;
		const at = await coordinatorAnswering(world, [script(stop), "Stopped."], { folder: tea.root });
		await add(at, shop.root);
		await say(world, at.session, "Write both");
		await saidIn(world, at.session, (text) => text.includes("Stopped."), "the stop");
		const thread = (await foldersIn(at, "ready"))("tea").session as SessionId;
		await say(world, thread, "Look");
		await saidIn(world, thread, (text) => text.includes("Seen."), "its first answer");
		await archive(at, thread);
		await allGone();
		await rename(shop.root, join(world.t.home, "away"));
		await archive(at, thread, false);
		await say(world, thread, "Go on");
		const said = await saidIn(world, thread, (text) => text.includes("More."), "its answer");
		assert.match(said, /folder in the repository store can't be made[\s\S]*toolResult: green/);
	});

	it("hears that it has a folder back that was there all the while", async () => {
		const { at, thread, store } = await bothWorked(
			[`echo green > green.md && ${COMMIT} green`, `${inStore()} && echo black > black.md`],
			[
				bash("pwd"),
				"Without.",
				bash("pwd"),
				bash(`cat "${world.t.home}"/.pi-coordinator/store/*/black.md`),
				"Back.",
			],
		);
		await rename(shop.root, join(world.t.home, "away"));
		await archive(at, thread);
		await eventually(
			async () => (await foldersOf(world, world.owner, at, () => true, "them")).length < 2,
			"one gone",
		);
		await archive(at, thread, false);
		await say(world, thread, "Go on");
		await saidIn(world, thread, (text) => text.includes("Without."), "its answer");
		await rename(join(world.t.home, "away"), shop.root);
		await tryAgain(thread);
		await say(world, thread, "And there?");
		const said = await saidIn(world, thread, (text) => text.includes("Back."), "it back");
		assert.match(
			said,
			/folder in the repository store can't be made[\s\S]*have your folder in the repository store again/,
		);
		assert.ok(said.split("again:")[1]!.includes(store.folder), said);
	});

	it("says in which of them something is wrong, and goes on once that is seen to", async () => {
		const model = await modelAnswering(world, [bash(`${inStore()} && cat ready.txt`), "Written."]);
		const tell =
			`const { threads } = await ${TOOLS}look({});\n` +
			`return await ${TOOLS}tell({ thread: threads[0].thread, message: 'Now.' });`;
		const at = await coordinatorAnswering(
			world,
			[
				script(`return await ${start(model, ["own", "store"])};`),
				"Started.",
				"Broken.",
				script(tell),
				"Told.",
				"Heard.",
			],
			{ folder: tea.root },
		);
		await add(at, shop.root);
		const [{ id }] = (await listed(at, (all) => all.length === 1)) as [ProjectRepository];
		const set = (changes: { readonly base?: string; readonly setup?: string }) =>
			coordinating(world, world.owner, at, (ref, ctx) =>
				withTicks(ref, "configure")!.setRepository({ id, ...changes }, ctx),
			);
		await set({ base: "release", setup: 'cat "$PI_MAIN_FOLDER/tea.md" > ready.txt' });
		// The workspace's own is no business of another repository.
		await coordinating(world, world.owner, at, (ref, ctx) =>
			withTicks(ref, "configure")!.setWork({ setup: "echo own > own.txt" }, ctx),
		);
		await say(world, at.session, "Write both");
		const heard = await saidIn(world, at.session, (text) => text.includes("Broken."), "the failure");
		assert.match(heard, /Thread "Both" [^\n]*failed\.[\s\S]*store: there is no branch "release"/);
		await set({ setup: "false" });
		// Taken off and added anew: it isn't stuck with what was set before.
		await coordinating(world, world.owner, at, (ref, ctx) =>
			withTicks(ref, "configure")!.dropRepository({ id }, ctx),
		);
		await add(at, shop.root);
		const [again] = await listed(at, (all) => all.length === 1 && all[0]!.setup === "");
		await coordinating(world, world.owner, at, (ref, ctx) =>
			withTicks(ref, "configure")!.setRepository(
				{ id: again!.id, setup: 'cat "$PI_MAIN_FOLDER/tea.md" > ready.txt' },
				ctx,
			),
		);
		await say(world, at.session, "Now");
		await saidIn(world, at.session, (text) => text.includes("Heard."), "the report");
		const folder = await foldersIn(at, "ready");
		assert.match(
			await saidIn(world, folder("tea").session as SessionId, () => true, "the thread"),
			/Write the note\.[\s\S]*Now\.[\s\S]*toolResult: Tea/,
		);
		assert.equal(await there(join(folder("tea").folder, "own.txt")), true);
		assert.equal(await there(join(folder("store").folder, "own.txt")), false);
	});

	it("is done with once its pull requests in all of them are merged, and hears of each", async () => {
		for (const [name, repo] of [
			["tea", tea],
			["store", shop],
		] as const) {
			await git(repo.root, "remote", "set-url", "origin", `https://github.com/ann/${name}.git`);
			await git(repo.root, "config", `url.${repo.origin}.insteadOf`, `https://github.com/ann/${name}.git`);
		}
		const push = `${COMMIT} it && git push -q origin HEAD`;
		const { at, thread, own, store } = await bothWorked(
			[`echo green > green.md && ${push}`, `${inStore()} && echo black > black.md && ${push}`],
			["Mended.", "More."],
		);
		const failing = {
			statusCheckRollup: { state: "FAILURE", contexts: { checkRunCountsByState: [{ state: "FAILURE", count: 1 }] } },
		};
		const node = (name: string, state: ThreadPull["state"], number: number, over: object = {}) =>
			pullNode(state, number, {
				url: `https://github.com/ann/${name}/pull/${number}`,
				headRepository: { nameWithOwner: `ann/${name}` },
				...over,
			});
		const answers = (inTea: object, inStore: object, more = {}) =>
			ghAnswers({ [`ann/tea:${own.branch}`]: [inTea], [`ann/store:${store.branch}`]: [inStore] }, more);
		answers(node("tea", "open", 12), node("store", "failed", 7, { ...failing, headRefOid: "c1" }), {
			details: { 7: { headRefOid: "c1", mergeable: "CONFLICTING" } },
		});
		const shown = (test: (pulls: readonly ThreadPull[]) => boolean, what: string) =>
			coordinating(world, world.owner, at, async (ref, ctx) => {
				const { pulls } = withTicks(ref, "read")!;
				return (await until(pulls, ({ rows }) => test(rows), within(what, ctx))).rows;
			});
		await dueNow();
		const both = await shown((pulls) => pulls.length === 2, "both");
		assert.deepEqual(new Set(both.map(({ url }) => url.split("/ann/")[1])), new Set(["tea/pull/12", "store/pull/7"]));
		// It hears of the one that needs something.
		const said = await saidIn(world, thread, (text) => text.includes("Mended."), "it told");
		assert.match(said, /ann\/store\/pull\/7/);
		assert.doesNotMatch(said, /ann\/tea\/pull\/12/);
		answers(node("tea", "merged", 12), node("store", "open", 7));
		await dueNow();
		await shown(
			(pulls) => pulls.some(({ state }) => state === "merged") && pulls.some(({ state }) => state === "open"),
			"one merged",
		);
		await new Promise((done) => setTimeout(done, 1_000));
		assert.equal((await notesOf(world, world.owner, at, () => true, "the note"))[0]!.resolved, false);
		assert.deepEqual([await there(own.folder), await there(store.folder)], [true, true]);
		// Merged as one commit, and GitHub took their branches away: what was in them is known by their last commits.
		const last = async (repo: TestRepo, branch: string) => {
			await git(repo.root, "update-ref", "-d", `refs/remotes/origin/${branch}`);
			return { headRefOid: await git(repo.root, "rev-parse", branch) };
		};
		answers(
			node("tea", "merged", 12, await last(tea, own.branch)),
			node("store", "merged", 7, await last(shop, store.branch)),
		);
		await dueNow();
		await notesOf(world, world.owner, at, ([note]) => note?.resolved === true, "resolved");
		await allGone();
	});

	it("merged in one, stays open for what it did in another without a pull request yet", async () => {
		await git(tea.root, "remote", "set-url", "origin", "https://github.com/ann/tea.git");
		await git(tea.root, "config", `url.${tea.origin}.insteadOf`, "https://github.com/ann/tea.git");
		const { at, own } = await bothWorked([
			`echo green > green.md && ${COMMIT} it && git push -q origin HEAD`,
			`${inStore()} && echo black > black.md && ${COMMIT} it`,
		]);
		ghAnswers({ [`ann/tea:${own.branch}`]: [pullNode("merged")] });
		await dueNow();
		await coordinating(world, world.owner, at, (ref, ctx) =>
			until(withTicks(ref, "read")!.pulls, ({ rows }) => rows[0]?.state === "merged", within("it merged", ctx)),
		);
		await new Promise((done) => setTimeout(done, 1_000));
		const isOpen = async () => (await notesOf(world, world.owner, at, () => true, "the note"))[0]!.resolved === false;
		assert.equal(await isOpen(), true);
		// Nor is it done with while nobody can tell.
		await rename(shop.root, join(world.t.home, "away"));
		await dueNow();
		await new Promise((done) => setTimeout(done, 3_000));
		assert.equal(await isOpen(), true);
	});
});

describe("a thread that names repositories", () => {
	it("works in the one it names alone, and one that only reads in the people's own copy of it", async () => {
		const model = await modelAnswering(world, [bash("pwd"), "Written."]);
		const reader = await modelAnswering(world, [callAnswer("read", { path: "tea.md" }), "Read."]);
		const at = await coordinatorAnswering(world, ["Hi."], { folder: tea.root });
		await add(at, shop.root);
		const brief = { brief: "Look.", repositories: ["store"] };
		const [{ thread }, { thread: reads, branch }] = await coordinatingAs(world, at, async (ref, ctx) => [
			await ref.start({ title: "Writes", model, ...brief }, ctx),
			await ref.start({ title: "Reads", model: reader, readOnly: true, ...brief }, ctx),
		]);
		const store = (await foldersIn(at, "ready", 1))("store");
		await saidIn(world, thread!, (text) => text.includes(`toolResult: ${store.folder}`), "where it works");
		assert.equal(branch, undefined);
		assert.equal(await folderIt(world, reads!), shop.root);
		await saidIn(world, reads!, (text) => text.includes("toolResult: Tea"), "what it reads");
	});

	it("waits, suggested or for room, and runs again and again with them", async () => {
		const at = await coordinatorAnswering(world, ["Hi."], { folder: tea.root });
		await add(at, shop.root);
		const model = await modelAnswering(world, ["Done."]);
		const thread = { title: "Later", brief: "Do it.", repositories: ["store"], model };
		await coordinatingAs(world, at, async (ref, ctx) => {
			const { suggested } = await ref.suggest({ threads: [thread] }, ctx);
			await ref.decide({ ids: suggested.map(({ id }) => id), to: "start" }, ctx);
		});
		await foldersIn(at, "ready", 1);
		const kept = await coordinatingAs(world, at, (ref, ctx) =>
			ref.schedule({ ...thread, title: "Nightly", when: { every: "hours", hours: 6 } }, ctx),
		);
		assert.deepEqual(kept.repositories, ["store"]);
	});

	it("is refused for one that isn't in the list, by any way", async () => {
		const at = await coordinatorAnswering(world, ["Hi."], { folder: tea.root });
		await add(at, shop.root);
		const thread = { title: "Lost", brief: "Do it.", repositories: ["own", "tea"] };
		await coordinatingAs(world, at, async (ref, ctx) => {
			const none = /no repository "tea" here: own, store/;
			await assert.rejects(ref.start(thread, ctx), none);
			await assert.rejects(ref.suggest({ threads: [thread] }, ctx), none);
			await assert.rejects(ref.schedule({ ...thread, when: { every: "hours", hours: 6 } }, ctx), none);
		});
	});

	it("has the workspace's own among them only where that is a repository", async () => {
		const plain = join(world.t.home, "plain");
		await mkdir(plain);
		const at = await coordinatorAnswering(world, ["Hi."], { folder: plain });
		await add(at, shop.root);
		await coordinatingAs(world, at, async (ref, ctx) => {
			await assert.rejects(
				ref.start({ title: "Both", brief: "Do it.", repositories: ["own", "store"] }, ctx),
				/own folder[^\n]* is in no git repository/,
			);
			const { thread } = await ref.start({ title: "One", brief: "Do it.", repositories: ["store"] }, ctx);
			assert.ok(thread);
		});
	});
});

describe("the list of repositories", () => {
	it("is an Editor's to change, and told to the coordinator and its threads", async () => {
		const at = await coordinatorAnswering(world, ["Hi."], { folder: tea.root });
		const ann = await person(world.t, { name: "Ann", in: [at.place], role: "editor" }, context);
		const bob = await person(world.t, { name: "Bob", in: [at.place], role: "participant" }, context);
		await add(at, shop.root);
		await add(at, join(shop.root, "shop"));
		await add(at, shop.root);
		const all = await listed(at, (all) => all.length === 2, bob);
		assert.deepEqual(
			all.map(({ name, folder }) => [name, folder]),
			[
				["store", shop.root],
				["shop", join(shop.root, "shop")],
			],
		);
		await coordinating(world, bob, at, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));
		const thread = await newSession(world, at.place, "Green", { model: await modelAnswering(world, ["Done."]) });
		for (const session of [at.session, thread]) {
			await say(world, session, "Hello");
			const told = await toldIn(world, session, "workspace_repositories");
			assert.ok(told.includes(`- store: ${shop.root}\n`), told);
		}
		const guest = await person(world.t, { name: "Gus", in: [thread], role: "editor" }, context);
		const held = await coordinating(world, guest, { ...at, place: thread }, (ref, ctx) =>
			until(withTicks(ref, "read")!.repositories, () => true, ctx),
		);
		assert.deepEqual(held, []);
		// Threads run its set-up command on that computer: for who may use that alone.
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: at.place }), "hide")!;
			await place.hideThing({ thing: machine, shown: false }, ctx);
		});
		await assert.rejects(add(at, tea.root, ann));
		await assert.rejects(
			coordinating(world, ann, at, (ref, ctx) =>
				withTicks(ref, "configure")!.setRepository({ id: all[0]!.id, setup: "env" }, ctx),
			),
		);
	});

	it("takes a thread's folder for the people's own copy, and gives a thread one copy of a project alone", async () => {
		const { at, own, store } = await bothWorked([], [], ["Heard."]);
		await add(at, join(store.folder, "shop"));
		const release = join(world.t.home, "release");
		await git(tea.root, "worktree", "add", "-q", "-b", "release", release);
		await add(at, release);
		const all = await listed(at, (all) => all.length === 2);
		assert.deepEqual(
			all.map(({ folder }) => folder),
			[shop.root, release],
		);
		// Two clones of one project at GitHub are one, too: a branch of one name in both would be one pull request.
		await git(shop.root, "remote", "set-url", "origin", "https://github.com/ann/store.git");
		const again = join(world.t.home, "again");
		await git(world.t.home, "clone", "-q", shop.origin, again);
		await git(again, "remote", "set-url", "origin", "git@github.com:Ann/store.git");
		await add(at, again);
		await coordinatingAs(world, at, async (ref, ctx) => {
			for (const [one, other] of [
				["own", "release"],
				["store", "again"],
			] as const)
				await assert.rejects(
					ref.start({ title: "Twice", brief: "Do it.", repositories: [one, other] }, ctx),
					new RegExp(`"${one}" and "${other}" are copies of one project`),
				);
		});
		assert.notEqual(own.folder, store.folder);
	});

	it("has a thread work in a folder's whole repository once, though that is named, too", async () => {
		const at = await coordinatorAnswering(world, ["Hi."], { folder: shop.root });
		await add(at, join(shop.root, "shop"));
		const model = await modelAnswering(world, ["Done."]);
		await coordinatingAs(world, at, (ref, ctx) =>
			ref.start({ title: "Once", brief: "Do it.", model, repositories: ["own", "shop"] }, ctx),
		);
		await foldersIn(at, "ready", 1);
	});

	it("takes only what is in a git repository, and drops one without touching it or its threads", async () => {
		const at = await coordinatorAnswering(world, ["Hi."], { folder: tea.root });
		const plain = join(world.t.home, "plain");
		await mkdir(plain);
		await assert.rejects(add(at, plain), /no git repository/);
		await assert.rejects(add(at, join(world.t.home, "none")));
		await add(at, shop.root);
		const [{ id }] = (await listed(at, (all) => all.length === 1)) as [ProjectRepository];
		await coordinating(world, world.owner, at, async (ref, ctx) => {
			const configure = withTicks(ref, "configure")!;
			await assert.rejects(configure.setRepository({ id, base: "-f" }, ctx), /no name for a branch/);
			await assert.rejects(configure.addRepository({}, ctx), /folder or a project/);
			await configure.dropRepository({ id }, ctx);
			await assert.rejects(configure.dropRepository({ id }, ctx), /no such repository/);
			await assert.rejects(configure.setRepository({ id, base: "" }, ctx), /no such repository/);
		});
		assert.deepEqual(await listed(at, (all) => all.length === 0), []);
		assert.equal(await readFile(join(shop.root, "tea.md"), "utf8"), "Tea\n");
	});
});
