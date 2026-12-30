// Threads that work on code, on a real server with a real repository: each on a branch and in a folder of its own, made
// ready before it hears its task, taken away once it is archived without losing anything, and back when it goes on.

import assert from "node:assert/strict";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatedWorkspace, CoordinatorKind, type ThreadFolder } from "../contract.ts";
import { ownOf, sessionsAt, standing } from "../standing.ts";
import { CoordinatorStore } from "../store.ts";
import { Turns } from "../turns.ts";
import { WorkStore } from "../work-store.ts";
import { commit, git, type TestRepo, testRepo } from "./repo.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	folderIt,
	foldersOf,
	limitTo,
	makePlace,
	modelAnswering,
	moveTo,
	moving,
	newSession,
	notesOf,
	noticesFor,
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
let repo: TestRepo;

beforeEach(async () => {
	plugin = await pluginCopy();
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
	repo = await testRepo(world.t.home);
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

/** Waits until nothing is at `path`. */
async function goneFrom(path: string): Promise<void> {
	while (await there(path)) await new Promise((done) => setTimeout(done, 100));
}

/** A command in a thread. */
const bash = (command: string) => callAnswer("bash", { command });

/** Commits everything, wherever this machine has no name set for git. */
const COMMIT = "git add -A && git -c user.name=Tea -c user.email=tea@example.com commit -qm";

/** One start of a thread `title` on `model`, in a script. */
const start = (title: string, model: ModelChoice, more = "") =>
	`${TOOLS}start({ title: ${JSON.stringify(title)}, brief: 'Write the note.', model: ${JSON.stringify(model)}${more} })`;

/** Tells the newest thread `message`, and gives how it stood before. */
const retell = (message: string) =>
	`const { threads } = await ${TOOLS}look({});\nawait ${TOOLS}tell({ thread: threads[0].thread, message: ${message} });\nreturn threads[0].state;`;

/** Sets how threads work on code, as the owner. */
const setWork = (tea: Tea, work: { readonly base?: string; readonly prefix?: string; readonly setup?: string }) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setWork(work, ctx));

/** The only thread's folder once it is in `state`. */
const folderIn = async (tea: Tea, state: ThreadFolder["state"]): Promise<ThreadFolder> =>
	(await foldersOf(world, world.owner, tea, ([one]) => one?.state === state, `the folder ${state}`))[0]!;

/** Waits until there is nothing left to do about any folder: all are gone, which the list doesn't show of threads away. */
const allGone = () => eventually(async () => (await stored()) === undefined, "the folders gone");

/** The first folder there may be something to do about, as the store has it. */
const stored = () =>
	world.t.host.root(async (ctx) => {
		const { folders } = await ctx.get(WorkStore, {});
		return (await folders.standing.page({}, 1, ctx)).items[0];
	}, context);

/** Archives or brings back a thread. */
const archive = (tea: Tea, thread: WorkspaceId, archived = true) =>
	moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: thread, archived }, ctx));

/** A coordinator over the repository with one thread, "Green", stopped before it heard its task. */
async function calledOff() {
	const model = await modelAnswering(world, [bash("ls"), bash("echo mine > mine.md"), "Done so.", "Written."]);
	const first = `const { thread } = await ${start("Green", model)};\nreturn await ${TOOLS}stop({ thread });`;
	const answers = [script(first), "Stopped.", script(retell("'Now.'")), "Told.", "Heard."];
	const tea = await coordinatorAnswering(world, answers, { folder: repo.root });
	await say(world, tea.session, "Write it");
	await saidIn(world, tea.session, (text) => text.includes("Stopped."), "the stop");
	const { session, folder } = await folderIn(tea, "ready");
	return { tea, session: session as SessionId, folder };
}

/** A coordinator over the repository with one thread, "Green", that ran `commands` and then answered. */
async function oneThread(commands: readonly string[], more: readonly string[] = []) {
	const model = await modelAnswering(world, [...commands.map(bash), "Written.", ...more]);
	const tea = await coordinatorAnswering(
		world,
		[script(`return await ${start("Green", model)};`), "Started.", "Heard."],
		{
			folder: repo.root,
		},
	);
	await say(world, tea.session, "Write it");
	await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
	const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.length === 2, "the thread");
	return { tea, thread: sessions.get("Green")!, folder: await folderIn(tea, "ready") };
}

describe("threads that work on code", () => {
	it("change the same file on a branch each, and leave the person's own folder alone", async () => {
		await writeFile(join(repo.root, "tea.md"), "Half written by hand\n");
		const writing = (what: string) =>
			modelAnswering(world, [bash(`echo ${what} > tea.md && ${COMMIT} ${what}`), `${what} is written.`]);
		const [green, black] = [await writing("green"), await writing("black")];
		const tea = await coordinatorAnswering(
			world,
			[
				script(`return await Promise.all([${start("Green tea", green)}, ${start("Black tea", black)}]);`),
				"Both run.",
				"Heard.",
				"Heard.",
			],
			{ folder: repo.root },
		);
		await say(world, tea.session, "Write both");
		const both = await foldersOf(
			world,
			world.owner,
			tea,
			(all) => all.length === 2 && all.every(({ state }) => state === "ready"),
			"both folders",
		);
		await notesOf(
			world,
			world.owner,
			tea,
			(all) => all.filter(({ line }) => /is written/.test(line)).length === 2,
			"both",
		);
		const said = await saidIn(world, tea.session, (text) => text.includes("Both run."), "the starts");
		for (const name of ["green", "black"]) {
			const own = both.find(({ branch }) => branch.startsWith(`thread/${name}-tea-`))!;
			assert.ok(own.folder.startsWith(join(world.t.home, ".pi-coordinator")), own.folder);
			assert.equal(own.base, "origin/main");
			assert.equal(await git(repo.root, "show", `${own.branch}:tea.md`), name);
			assert.ok(said.includes(own.branch), "the coordinator knows the branch");
			const thread = await saidIn(world, own.session as SessionId, () => true, "the thread");
			assert.ok(thread.includes(own.folder) && thread.includes(own.branch), thread);
			assert.match(thread, /Write the note\./);
		}
		assert.equal(await readFile(join(repo.root, "tea.md"), "utf8"), "Half written by hand\n");
		assert.equal(await git(repo.root, "branch", "--show-current"), "main");
	});

	it("work in the same place inside the repository as the workspace does", async () => {
		const model = await modelAnswering(world, [bash("cat prices.txt"), "Read."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Read", model)};`), "Started."], {
			folder: join(repo.root, "shop"),
		});
		await say(world, tea.session, "Read it");
		const { session } = await folderIn(tea, "ready");
		assert.match(await saidIn(world, session as SessionId, (text) => text.includes("Read."), "it"), /green 3/);
	});

	it("share the folder when they change no code, or when it is no repository", async () => {
		const model = await modelAnswering(world, [bash("pwd"), "Looked."]);
		const looking = [script(`return await ${start("Look", model, ", code: false")};`), "Started.", "Heard."];
		const tea = await coordinatorAnswering(world, looking, { folder: repo.root });
		await say(world, tea.session, "Look");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.length === 2, "the thread");
		assert.ok((await saidIn(world, sessions.get("Look")!, () => true, "it")).includes(`toolResult: ${repo.root}`));
		assert.deepEqual(await foldersOf(world, world.owner, tea, () => true, "no folder"), []);
	});

	it("are made ready first, counting as at work, and hear how the set-up command went", async () => {
		const model = await modelAnswering(world, [bash("cat ready.txt"), "Written."]);
		const [one, two] = [start("Green", model), start("Black", model)];
		const both = `await ${one};\nreturn await ${two};`;
		const tea = await coordinatorAnswering(world, [script(both), "One runs.", "Heard.", "Heard."], {
			folder: repo.root,
		});
		await setWork(tea, { setup: 'sleep 3; cat "$PI_MAIN_FOLDER/tea.md" > ready.txt; echo all set; exit 3' });
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Write both");
		const { session } = await folderIn(tea, "preparing");
		assert.match(await saidIn(world, tea.session, (text) => text.includes("One runs."), "both"), /"queued"/);
		const said = await saidIn(world, session as SessionId, (text) => text.includes("Written."), "the thread");
		assert.match(said, /failed \(exit code 3\)[\s\S]*all set[\s\S]*toolResult: Tea/);
	});

	it("go on being made ready after a restart, and hear their task once", async () => {
		const model = await modelAnswering(world, ["Written.", "Again?"]);
		const tea = await coordinatorAnswering(
			world,
			[script(`return await ${start("Green", model)};`), "Started.", "Heard."],
			{
				folder: repo.root,
			},
		);
		await setWork(tea, { setup: "test -e again || { touch again; sleep 30; }" });
		await say(world, tea.session, "Write it");
		const { session, folder } = await folderIn(tea, "preparing");
		while (!(await there(join(folder, "again")))) await new Promise((done) => setTimeout(done, 100));
		await saidIn(world, tea.session, (text) => text.includes("Started."), "the start");
		world = { ...world, t: await world.t.restart(context) };
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		const said = await saidIn(world, session as SessionId, () => true, "the thread");
		assert.equal(said.split("Write the note.").length, 2, said);
	});

	it("are not taken for missed while their folder is made ready", async () => {
		const model = await modelAnswering(world, ["Written."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Green", model)};`), "Started."], {
			folder: repo.root,
		});
		await setWork(tea, { setup: "sleep 30" });
		await say(world, tea.session, "Write it");
		await folderIn(tea, "preparing");
		await saidIn(world, tea.session, (text) => text.includes("Started."), "the start");
		const waiting = await world.t.host.root(async (ctx) => {
			const { coordinator } = tea;
			const { threads } = await ctx.get(CoordinatorStore, {});
			const known = { store: await ctx.get(CoordinatorStore, {}), coordinator, turns: new Turns() };
			const [live] = await sessionsAt(await ownOf(known, ctx), ctx);
			const [row] = (await threads.here.page({ coordinator }, 1, ctx)).items;
			return { live: live!.touchedAt, seen: row!.touchedAt };
		}, context);
		assert.ok(waiting.live <= waiting.seen, JSON.stringify(waiting));
	});

	it("wait for a stop's end: told more, they go on with their task and that", async () => {
		const model = await modelAnswering(world, [bash("ls"), bash("ls"), "A file.", bash("cat ready.txt"), "Written."]);
		const tea = await coordinatorAnswering(
			world,
			[
				script(
					`const { thread } = await ${start("Green", model)};\nconst stopped = await ${TOOLS}stop({ thread });\n` +
						`const { threads } = await ${TOOLS}look({});\nreturn [stopped, threads[0].state];`,
				),
				"Stopped.",
				script(`${retell(`'In blue.'`)}`),
				"Told.",
				"Heard.",
			],
			{ folder: repo.root },
		);
		await setWork(tea, { setup: "sleep 1; echo all set > ready.txt" });
		await say(world, tea.session, "Write it");
		await eventually(async () => (await stored())?.due === false && (await stored())!.texts.length > 0, "the stop");
		const { session } = (await stored())!;
		assert.match(
			await saidIn(world, tea.session, (text) => text.includes("Stopped."), "it"),
			/"stopped":true.*"stopped"/,
		);
		// A person does something else there meanwhile: that is no word to begin.
		await say(world, session as SessionId, "What is here?");
		const other = await saidIn(world, session as SessionId, (text) => text.includes("A file."), "what is there");
		assert.match(other, /set-up command ran without an error[\s\S]*toolResult: [\s\S]*ready\.txt/);
		assert.doesNotMatch(other, /Write the note\./);
		await say(world, tea.session, "Go on after all");
		const said = await saidIn(world, session as SessionId, (text) => text.includes("Written."), "the thread");
		assert.match(said, /Write the note\.[\s\S]*In blue\.[\s\S]*toolResult: all set/);
	});

	it("made Private before their task work for their person, and hear it once they are shared again", async () => {
		const model = await modelAnswering(world, [bash("ls"), bash("ls"), "A file.", "Written."]);
		const tea = await coordinatorAnswering(
			world,
			[script(`return await ${start("Green", model)};`), "Started.", "Heard."],
			{ folder: repo.root },
		);
		await setWork(tea, { setup: "sleep 12; echo all set > ready.txt" });
		await say(world, tea.session, "Write it");
		const session = (await folderIn(tea, "preparing")).session as SessionId;
		const setPrivate = (to: boolean) =>
			as(world, world.owner, async (ctx) => {
				await withTicks(await ctx.get(Workspace, { workspace: session }), "share")!.setPrivate(
					{ private: to },
					ctx,
				);
			});
		await setPrivate(true);
		// Known at once, not only when the set-up is done: deleted now, it must stay hidden.
		await eventually(async () => (await stored())?.private === true, "it known as Private");
		assert.equal((await stored())?.state, "preparing");
		await say(world, session, "What is here?");
		const own = await saidIn(world, session, (text) => text.includes("A file."), "what is there");
		assert.match(own, /toolResult: [\s\S]*ready\.txt/);
		assert.doesNotMatch(own, /Write the note\./);
		await setPrivate(false);
		const said = await saidIn(world, session, (text) => text.includes("Written."), "its task");
		assert.equal(said.split("Write the note.").length, 2, said);
		assert.doesNotMatch(await saidIn(world, tea.session, () => true, "the coordinator"), /could not be made ready/);
	});

	it("hear their task after what a person had them do first, also when that is stopped", async () => {
		const model = await modelAnswering(world, [bash("ls"), bash("touch begun; sleep 60"), "Written."]);
		const tea = await coordinatorAnswering(
			world,
			[script(`return await ${start("Green", model)};`), "Started.", "Heard."],
			{ folder: repo.root },
		);
		await setWork(tea, { setup: "sleep 2" });
		await say(world, tea.session, "Write it");
		const { session, folder } = await folderIn(tea, "preparing");
		await say(world, session as SessionId, "What is here?");
		while (!(await there(join(folder, "begun")))) await new Promise((done) => setTimeout(done, 100));
		await world.t.host.root(async (ctx) => {
			await (await ctx.get(SessionControl, { session: session as SessionId })).stop({}, ctx);
		}, context);
		const said = await saidIn(world, session as SessionId, (text) => text.includes("Written."), "its task");
		assert.equal(said.split("Write the note.").length, 2, said);
	});

	it("leave their place to others once resolved before they heard their task", async () => {
		const model = await modelAnswering(world, ["Written."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Green", model)};`), "Started."], {
			folder: repo.root,
		});
		await setWork(tea, { setup: "sleep 2" });
		await say(world, tea.session, "Write it");
		const { session } = await folderIn(tea, "preparing");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread: session as SessionId, resolved: true }, ctx),
		);
		await folderIn(tea, "ready");
		assert.equal((await stored())?.due, true);
		const working = await world.t.host.root(async (ctx) => {
			const known = { store: await ctx.get(CoordinatorStore, {}), coordinator: tea.coordinator, turns: new Turns() };
			return (await standing(known, await ownOf(known, ctx), ctx)).working.size;
		}, context);
		assert.equal(working, 0);
	});

	it("work where they moved themselves to, whatever became of their folder", async () => {
		const elsewhere = join(world.t.home, "elsewhere");
		await mkdir(elsewhere);
		const move = script(
			`const { location } = await tools.pi__sessions__session__config({});\n` +
				`return await tools.pi__sessions__session__configure({ location: { ...location, folder: ${JSON.stringify(elsewhere)} } });`,
		);
		const model = await modelAnswering(world, [bash("ls"), move, bash("echo here > here.txt"), "Moved."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Green", model)};`), "Started."], {
			folder: repo.root,
		});
		await setWork(tea, { base: "release" });
		await say(world, tea.session, "Write it");
		const { session } = await folderIn(tea, "failed");
		await say(world, session as SessionId, "Work elsewhere");
		const said = await saidIn(world, session as SessionId, (text) => text.includes("Moved."), "its answer");
		assert.equal(said.split("no branch").length, 2, said);
		assert.equal(await readFile(join(elsewhere, "here.txt"), "utf8"), "here\n");
	});

	it("run no set-up command that was set only after they had their folder", async () => {
		const { tea, session, folder } = await calledOff();
		await say(world, session, "Do it differently");
		await saidIn(world, session, (text) => text.includes("Done so."), "it");
		await setWork(tea, { setup: "rm -f mine.md" });
		await say(world, tea.session, "Go on after all");
		await saidIn(world, session, (text) => text.includes("Written."), "the task");
		assert.equal(await there(join(folder, "mine.md")), true);
	});

	it("hear what another workspace's coordinator tells them once they moved there", async () => {
		const { tea, thread, folder } = await oneThread([], ["In blue now."]);
		const next = await coordinatorAnswering(world, [script(retell("'In blue.'")), "Told.", "Heard there."]);
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: thread, to: next.place }, ctx));
		assert.equal((await folderIn(next, "ready")).folder, folder.folder);
		await foldersOf(world, world.owner, tea, (all) => all.length === 0, "it listed there alone");
		await archive(next, thread);
		await allGone();
		await archive(next, thread, false);
		await say(world, next.session, "Go on");
		const said = await saidIn(world, thread, (text) => text.includes("In blue now."), "the thread");
		assert.match(said, /In blue\./);
		assert.equal((await folderIn(next, "ready")).folder, folder.folder);
	});

	it("say to the coordinator why no folder could be made, and try again when told", async () => {
		const model = await modelAnswering(world, ["Written."]);
		const tea = await coordinatorAnswering(
			world,
			[
				script(`return await ${start("Green", model)};`),
				"Started.",
				"Broken.",
				script(retell("'Now.'")),
				"Told.",
				"Heard.",
			],
			{ folder: repo.root },
		);
		await setWork(tea, { base: "release" });
		await say(world, tea.session, "Write it");
		const heard = await saidIn(world, tea.session, (text) => text.includes("Broken."), "the failure");
		assert.match(heard, /Thread "Green" [^\n]*failed\.[\s\S]*no branch "release"/);
		await git(repo.root, "push", "-q", "origin", "main:release");
		await say(world, tea.session, "It is there now");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.equal((await folderIn(tea, "ready")).base, "origin/release");
		assert.match(await saidIn(world, tea.session, () => true, "the coordinator"), /Output:\nfailed\n/);
	});

	it("can still say and ask what needs no folder while there is none, but touch no file", async () => {
		const note = script(`return await ${TOOLS}note({ line: 'No folder yet' });`);
		const model = await modelAnswering(world, [note, bash("echo touched > touched.txt"), "I can't."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Green", model)};`), "Started."], {
			folder: repo.root,
		});
		await setWork(tea, { base: "release" });
		await say(world, tea.session, "Write it");
		const { session, folder } = await folderIn(tea, "failed");
		const [notice] = await noticesFor(world, world.owner, tea, ({ length }) => length === 1, "people told");
		assert.deepEqual([notice!.event, notice!.session, notice!.name], ["fails", session, "Green"]);
		assert.match(notice!.text, /no branch "release"/);
		await say(world, session as SessionId, "What holds you up?");
		const said = await saidIn(world, session as SessionId, (text) => text.includes("I can't."), "its answer");
		assert.match(said, /no branch "release"/);
		// Its note was taken: only the command was refused.
		assert.equal(said.split("no branch").length, 2, said);
		assert.equal(await there(join(folder, "touched.txt")), false);
	});
});

describe("a session with no folder of its own", () => {
	it("runs its commands also where its agents may not report to the coordinator", async () => {
		const model = await modelAnswering(world, [bash("cat tea.md"), "Read."]);
		const tea = await coordinatorAnswering(world, ["Hi."], { folder: repo.root });
		const own = await newSession(world, tea.place, "Mine", { model });
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: own }), "share")!;
			await place.setRole({ party: { kind: "agent", session: own }, role: "viewer" }, ctx);
		});
		await say(world, own, "Read it");
		assert.match(await saidIn(world, own, (text) => text.includes("Read."), "it"), /toolResult: Tea/);
	});
});

describe("a thread's folder once it is archived", () => {
	it("goes, its commits staying on the branch, and is back when a person writes there again", async () => {
		const { tea, thread, folder } = await oneThread(
			[`echo green > green.md && ${COMMIT} green`],
			[bash("cat green.md"), bash("cat green.md && echo more > more.md"), "More."],
		);
		await archive(tea, thread);
		await allGone();
		assert.equal(await there(folder.folder), false);
		assert.equal(await git(repo.root, "show", `${folder.branch}:green.md`), "green");
		// Its branch is here: nothing of the remote is waited for.
		await rm(repo.origin, { recursive: true });
		await archive(tea, thread, false);
		await say(world, thread, "Go on");
		const said = await saidIn(world, thread, (text) => text.includes("More."), "its answer");
		assert.doesNotMatch(said, /out of date/);
		// Its first command tells it that the folder is new, in place of running.
		assert.match(said, /made anew on your branch[\s\S]*toolResult: green/);
		assert.equal(await there(join(folder.folder, "more.md")), true);
		assert.equal((await folderIn(tea, "ready")).branch, folder.branch);
	});

	it("takes a branch along whose commits are merged", async () => {
		const { tea, thread, folder } = await oneThread([
			`echo green > green.md && ${COMMIT} green && git push -q origin HEAD:main`,
		]);
		await archive(tea, thread);
		await allGone();
		assert.equal(await git(repo.root, "branch", "--list", folder.branch), "");
	});

	it("stays with a change that isn't committed, listed with why, and goes once that is seen to", async () => {
		const { tea, thread, folder } = await oneThread(["echo green > green.md"]);
		await archive(tea, thread);
		const kept = await folderIn(tea, "kept");
		assert.deepEqual([kept.why, kept.name], ["changed", "Green"]);
		assert.equal(await readFile(join(folder.folder, "green.md"), "utf8"), "green\n");
		// A thread brought back works on in it.
		await archive(tea, thread, false);
		await folderIn(tea, "ready");
		await rm(join(folder.folder, "green.md"));
		await archive(tea, thread);
		await allGone();
	});

	it("goes with the whole workspace archived, too", async () => {
		const { tea, folder } = await oneThread([]);
		await moving(world, world.pi, (at, ctx) => at.archiveWorkspace({ workspace: tea.place, archived: true }, ctx));
		await allGone();
		assert.equal(await there(folder.folder), false);
	});

	it("is made again where someone deleted it by hand", async () => {
		const { tea, thread, folder } = await oneThread(
			[`echo green > green.md && ${COMMIT} green`],
			[
				bash("cat green.md"),
				bash("cat green.md"),
				"Read.",
				script(`try { await tools.bash({ command: "cat green.md" }); } catch {}\nreturn await ${TOOLS}quiet({});`),
				"No idea what it says.",
			],
		);
		await rm(folder.folder, { recursive: true });
		await say(world, thread, "Read it again");
		const said = await saidIn(world, thread, (text) => text.includes("Read."), "it");
		assert.match(said, /made anew on your branch[\s\S]*toolResult: green/);
		// A command that was refused wasn't run: the coordinator hears of it, whatever the thread says beside it.
		await rm(folder.folder, { recursive: true });
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Read it once more" }, ctx));
		const heard = await saidIn(world, tea.session, (text) => text.includes("No idea what it says."), "the report");
		assert.doesNotMatch(heard, /this needs nothing of you/);
	});

	it("stays listed with what is in it where its repository was made anew", async () => {
		const { tea, thread, folder } = await oneThread(["echo half > half.md"], [bash("echo x > x.md"), "I can't."]);
		await rm(join(repo.root, ".git", "worktrees"), { recursive: true });
		await archive(tea, thread);
		assert.match((await folderIn(tea, "kept")).why, /no longer/);
		assert.equal(await there(join(folder.folder, "half.md")), true);
		// Brought back, its thread isn't put to work in what is no working copy any more.
		await archive(tea, thread, false);
		await say(world, thread, "Go on");
		const said = await saidIn(world, thread, (text) => text.includes("I can't."), "its answer");
		assert.match(said, /no folder to work in/);
		assert.equal(await there(join(folder.folder, "x.md")), false);
	});

	it("stays with a thread archived in a place without a coordinator it had moved to", async () => {
		const { tea, thread, folder } = await oneThread([]);
		const place = await makePlace(world, world.pi, Project.name, "Shed", { folder: world.t.home });
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: thread, to: place }, ctx));
		await eventually(async () => (await stored())?.place === place, "the folder followed");
		await moving(world, place, (at, ctx) => at.archiveWorkspace({ workspace: thread, archived: true }, ctx));
		// Longer than the loop rests.
		await new Promise((done) => setTimeout(done, 12_000));
		assert.equal(await there(folder.folder), true);
	});

	it("keeps its own branch where it was never made, in a home that is a repository itself", async () => {
		await git(world.t.home, "init", "-q", "-b", "main");
		await writeFile(join(world.t.home, ".gitignore"), "*\n!.gitignore\n");
		await git(world.t.home, "add", ".gitignore");
		await git(world.t.home, "commit", "-qm", "Home");
		const model = await modelAnswering(world, ["Written."]);
		const tea = await coordinatorAnswering(
			world,
			[script(`return await ${start("Green", model)};`), "Started.", "Broken.", script(retell("'Now.'")), "Told."],
			{ folder: repo.root },
		);
		await setWork(tea, { base: "release" });
		await say(world, tea.session, "Write it");
		const { session, branch } = await folderIn(tea, "failed");
		await saidIn(world, tea.session, (text) => text.includes("Broken."), "the failure");
		await archive(tea, session as SessionId);
		await allGone();
		await archive(tea, session as SessionId, false);
		await setWork(tea, { base: "" });
		await say(world, tea.session, "Go on");
		assert.equal((await folderIn(tea, "ready")).branch, branch);
	});

	it("is off the list once it was deleted by hand, also with the repository gone", async () => {
		const { tea, thread, folder } = await oneThread([]);
		await rm(repo.root, { recursive: true });
		await rm(folder.folder, { recursive: true });
		await archive(tea, thread);
		await allGone();
	});

	it("goes with a workspace deleted while it is made ready", async () => {
		const model = await modelAnswering(world, ["Written."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Green", model)};`), "Started."], {
			folder: repo.root,
		});
		await setWork(tea, { setup: "sleep 3" });
		await say(world, tea.session, "Write it");
		const { folder } = await folderIn(tea, "preparing");
		while (!(await there(join(folder, "tea.md")))) await new Promise((done) => setTimeout(done, 100));
		await moving(world, world.pi, (at, ctx) => at.removeWorkspace({ workspace: tea.place }, ctx));
		await allGone();
		assert.equal(await there(folder), false);
	});

	it("goes with a thread deleted for good, and with the whole workspace", async () => {
		const { tea, thread, folder } = await oneThread([]);
		await moving(world, tea.place, (at, ctx) => at.removeWorkspace({ workspace: thread }, ctx));
		await goneFrom(folder.folder);
		await foldersOf(world, world.owner, tea, (all) => all.length === 0, "nothing left of it");
		await commit(repo.root, "more.md", "More\n");
		const model = await modelAnswering(world, [bash("sleep 60")]);
		const next = await coordinatorAnswering(world, [script(`return await ${start("Black", model)};`), "Started."], {
			folder: repo.root,
		});
		await say(world, next.session, "Write it");
		const own = await folderIn(next, "ready");
		await moving(world, world.pi, (at, ctx) => at.removeWorkspace({ workspace: next.place }, ctx));
		await goneFrom(own.folder);
	});
});

describe("threads of a workspace with no folder set", () => {
	it("get a branch and folder each where the coordinator itself works in a repository", async () => {
		const model = await modelAnswering(world, ["Done.", "Done."]);
		const both = `await ${start("Green", model)};\nreturn await ${start("Read", model, ", code: false")};`;
		const tea = await coordinatorAnswering(world, [script(both), "Started."]);
		await moveTo(world, tea.session, repo.root);
		await setWork(tea, { setup: "touch ready.txt" });
		await say(world, tea.session, "Write it");
		const { folder } = await folderIn(tea, "ready");
		assert.notEqual(folder, repo.root);
		assert.equal(await there(join(folder, "ready.txt")), true);
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 3, "both");
		assert.equal(await folderIt(world, names.get("Green")!), folder);
		assert.equal(await folderIt(world, names.get("Read")!), repo.root);
	});

	it("get none of a thread's folder where the coordinator was moved to that, but of the repository", async () => {
		const model = await modelAnswering(world, ["Done.", "Done."]);
		const one = (title: string) => script(`return await ${start(title, model)};`);
		const tea = await coordinatorAnswering(world, [one("Green"), "Started.", "Heard.", one("Black"), "Started."]);
		await moveTo(world, tea.session, repo.root);
		await say(world, tea.session, "Write it");
		const green = await folderIn(tea, "ready");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		await moveTo(world, tea.session, green.folder);
		await say(world, tea.session, "Write another");
		await foldersOf(
			world,
			world.owner,
			tea,
			(all) => all.length === 2 && all.every((it) => it.state === "ready"),
			"both",
		);
		const roots = await world.t.host.root(async (ctx) => {
			const { folders } = await ctx.get(WorkStore, {});
			return (await folders.standing.page({}, 10, ctx)).items.map(({ root }) => root);
		}, context);
		assert.deepEqual(roots, [repo.root, repo.root]);
	});

	it("start in no other folder while the repository the coordinator works in is away", async () => {
		const model = await modelAnswering(world, ["Done."]);
		const tea = await coordinatorAnswering(world, [script(`return await ${start("Green", model)};`), "No."]);
		await moveTo(world, tea.session, repo.root);
		await rename(repo.root, `${repo.root}-away`);
		await say(world, tea.session, "Write it");
		await saidIn(world, tea.session, (text) => /folder [^\n]*tea isn't there/.test(text), "why not");
	});
});

describe("how threads work on code", () => {
	it("is a person's to set who configures and may use the machine, never an agent's, and only as git takes it", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."], { folder: repo.root });
		await setWork(tea, { base: "main", prefix: "tea/", setup: "npm ci" });
		const work = await coordinating(world, world.owner, tea, async (ref) => withTicks(ref, "read")!.work.value);
		assert.deepEqual(work, {
			base: "main",
			prefix: "tea/",
			setup: "npm ci",
			setupOff: false,
			drafts: false,
			follows: true,
		});
		await setWork(tea, { setup: "" });
		await assert.rejects(setWork(tea, { base: "--upload-pack=x" }), /no name for a branch/);
		await assert.rejects(setWork(tea, { prefix: "a b/" }), /no beginning of a branch's name/);
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "participant" }, context);
		await coordinating(world, ann, tea, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));
		// An agent let in as Admin configures the rest, not what runs on the machine.
		const other = await newSession(world, tea.place, "Other");
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: tea.place }), "share")!;
			await place.setRole({ party: { kind: "agent", session: other }, role: "admin" }, ctx);
		});
		const agent = await world.t.client({ kind: "worker", session: other }, context);
		await agent.root(async (ctx) => {
			const at = { workspace: tea.place, thing: tea.coordinator };
			const configure = withTicks(await ctx.get(CoordinatorKind.contract, at), "configure")!;
			await configure.setGoal({ goal: "Good tea" }, ctx);
			await assert.rejects(configure.setWork({ setup: "rm -rf ~" }, ctx), /a person sets/);
		}, context);
	});

	it("says that a set-up command of another machine must be saved again", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."], { folder: repo.root });
		await setWork(tea, { setup: "npm ci" });
		const read = () => coordinating(world, world.owner, tea, async (ref) => withTicks(ref, "read")!.work.value);
		assert.equal((await read())?.setupOff, false);
		await world.t.host.root(async (ctx) => {
			await (await ctx.get(WorkStore, {})).set({ coordinator: tea.coordinator, setupMachine: "" }, ctx);
		}, context);
		assert.equal((await read())?.setupOff, true);
		await setWork(tea, { setup: "npm ci" });
		assert.equal((await read())?.setupOff, false);
	});

	it("shows a guest of one thread nothing, and no folder of a thread made Private", async () => {
		const { tea, thread, folder } = await oneThread([]);
		const leo = await person(world.t, { name: "Leo", in: [thread], role: "participant" }, context);
		await as(world, leo, async (ctx) => {
			const at = { workspace: thread, thing: tea.coordinator };
			const read = withTicks(await ctx.get(CoordinatorKind.contract, at), "read")!;
			assert.equal(read.work.value, null);
			assert.deepEqual((await until(read.folders, () => true, within("no folders", ctx))).rows, []);
		});
		const ann = await person(world.t, { name: "Ann", in: [tea.place], role: "editor" }, context);
		await foldersOf(world, ann, tea, (all) => all.length === 1, "it for Ann");
		await as(world, world.owner, async (ctx) => {
			await withTicks(await ctx.get(Workspace, { workspace: thread }), "share")!.setPrivate({ private: true }, ctx);
		});
		// Archived right after, and kept for what is in it: still nothing for Ann, but for who may bring it back.
		await writeFile(join(folder.folder, "secret.md"), "Hidden\n");
		await archive(tea, thread);
		await folderIn(tea, "kept");
		await foldersOf(world, ann, tea, (all) => all.length === 0, "nothing for Ann");
		// Still for its person when far more was archived since than Pi lists at once.
		for (let more = 0; more < 55; more++)
			await archive(tea, await makePlace(world, tea.place, CoordinatedWorkspace.name, `Old ${more}`));
		await folderIn(tea, "kept");
	});
});
