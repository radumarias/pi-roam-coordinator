// A coordinator made with a project from GitHub, on a real server with real git and a stand-in for `gh`: cloned onto the
// computer its threads work on before anything is made, and nothing left of a clone that fails.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer, TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { CoordinatedWorkspace } from "../contract.ts";
import { ghAnswers, ghAsked } from "./gh.ts";
import { commit, git, run, testRepo } from "./repo.ts";
import {
	as,
	coordinatorAnswering,
	folderIt,
	makePlace,
	modelAnswering,
	pluginCopy,
	saidIn,
	say,
	script,
	TOOLS,
	thisMachine,
	type World,
	worldOf,
} from "./world.ts";

/** Where git finds what is at github.com: the folder every test's repositories are in. */
const GITHUB = await mkdtemp(join(tmpdir(), "coordinator-github-"));
/** GitHub as it is to someone without a sign-in, for what is private there. */
const locked = createServer((_, answer) => answer.writeHead(401, { "www-authenticate": 'Basic realm="GitHub"' }).end());
await new Promise<void>((done) => locked.listen(0, "127.0.0.1", done));
after(() => locked.close());
/** `ssh` without a key for anyone, in whose settings `work` is GitHub. */
await mkdir(join(GITHUB, "bin"));
await writeFile(
	join(GITHUB, "bin", "ssh"),
	`#!/bin/sh
if [ "$1" = -G ]; then echo "hostname $(echo "$2" | sed s/^work$/github.com/)"; exit 0; fi
echo "git@github.com: Permission denied (publickey)." >&2
exit 255
`,
	{ mode: 0o755 },
);
/** What an editor's terminal leaves in the environment: a program that would ask for a password in a window. */
const ASKED = join(GITHUB, "asked");
await writeFile(join(GITHUB, "ask"), `#!/bin/sh\necho "$1" >> "${ASKED}"\n`, { mode: 0o755 });
Object.assign(process.env, {
	GIT_ASKPASS: join(GITHUB, "ask"),
	PATH: `${GITHUB}/bin:${process.env.PATH}`,
	GIT_CONFIG_COUNT: "2",
	GIT_CONFIG_KEY_1: `url.http://127.0.0.1:${(locked.address() as AddressInfo).port}/.insteadOf`,
	GIT_CONFIG_VALUE_1: "https://github.com/locked/",
	GIT_CONFIG_KEY_0: `url.${GITHUB}/.insteadOf`,
	GIT_CONFIG_VALUE_0: "https://github.com/",
});

let world: World;
let plugin: string;
/** The folder clones go to where nobody chose one. */
let dev: string;

beforeEach(async () => {
	plugin = await pluginCopy();
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
	dev = join(world.t.home, "dev");
	await mkdir(join(GITHUB, "ann"));
	const { origin } = await testRepo(await mkdtemp(join(GITHUB, "made-")));
	await git(GITHUB, "clone", "-q", "--bare", origin, join(GITHUB, "ann", "tea.git"));
	ghAnswers({});
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	await rm(join(GITHUB, "ann"), { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

/** Makes a coordinator with `input` alone, no session of it waited for. */
const make = (input: object) => makePlace(world, world.pi, CoordinatedWorkspace.name, "Tea", input);

const cloneOf = (repository: string) => ({ clone: { repository } });

describe("a coordinator made with a project from GitHub", () => {
	it("has it cloned with gh first, and its threads work on branches of it", async () => {
		const model = await modelAnswering(world, [callAnswer("bash", { command: "cat tea.md" }), "Read."]);
		const start = `return await ${TOOLS}start({ title: 'Green', brief: 'Read it', model: ${JSON.stringify(model)} });`;
		const tea = await coordinatorAnswering(world, [script(start), "Started.", "Heard."], cloneOf("ann/tea"));
		const folder = join(dev, "tea");
		assert.equal(await folderIt(world, tea.session), folder);
		assert.equal(await readFile(join(folder, "tea.md"), "utf8"), "Tea\n");
		assert.equal(await git(folder, "config", "--get", "remote.origin.url"), "https://github.com/ann/tea.git");
		assert.deepEqual(await readdir(dev), ["tea"]);
		assert.match(ghAsked().at(-1)!, /"repo","clone","github\.com\/ann\/tea"/);
		await say(world, tea.session, "Read it");
		const said = await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		assert.match(said, /"branch":\s*"thread\/green-/);
	});

	it("has it cloned with git alone where gh isn't signed in, into the folder chosen", async () => {
		ghAnswers({}, { signedOut: true });
		const into = join(world.t.home, "work");
		await mkdir(into);
		const location = { machine: await thisMachine(world), folder: into };
		const tea = await coordinatorAnswering(world, ["Hi."], {
			clone: { repository: "https://github.com/ann/tea/pull/3", into: location },
		});
		assert.equal(await folderIt(world, tea.session), join(into, "tea"));
		assert.equal(await git(join(into, "tea"), "branch", "--show-current"), "main");
	});

	it("goes on in the clone that is there, with what is in it", async () => {
		await make(cloneOf("ann/tea"));
		await writeFile(join(dev, "tea", "mine.md"), "Mine\n");
		const asked = ghAsked().length;
		const tea = await coordinatorAnswering(world, ["Hi."], cloneOf("https://github.com/Ann/tea.git"));
		assert.equal(await folderIt(world, tea.session), join(dev, "tea"));
		assert.equal(await readFile(join(dev, "tea", "mine.md"), "utf8"), "Mine\n");
		assert.equal(ghAsked().length, asked);
		// The same one, reached through ssh.
		await git(join(dev, "tea"), "remote", "set-url", "origin", "git@github.com:ann/tea.git");
		await make(cloneOf("ann/tea"));
		await git(join(dev, "tea"), "remote", "set-url", "origin", "git@git.example.com:ann/tea.git");
		await assert.rejects(make(cloneOf("ann/tea")), /something else/);
	});

	it("goes on in the clone of a project without a commit, and of one that has another name by now", async () => {
		await git(GITHUB, "init", "-q", "--bare", "-b", "main", join(GITHUB, "ann", "new.git"));
		await make(cloneOf("ann/new"));
		await make(cloneOf("ann/new"));
		ghAnswers({}, { renamed: { "ann/pot": "ann/tea" } });
		await make(cloneOf("ann/pot"));
		await make(cloneOf("ann/pot"));
		assert.deepEqual((await readdir(dev)).sort(), ["new", "pot"]);
		// Moved after it was cloned: what is there still has the old name.
		await make(cloneOf("ann/tea"));
		ghAnswers({}, { renamed: { "ann/tea": "leo/tea" } });
		await make(cloneOf("leo/tea"));
		assert.deepEqual((await readdir(dev)).sort(), ["new", "pot", "tea"]);
	});

	it("is cloned with gh where ssh lets nobody in, whatever ssh calls GitHub", async () => {
		await make(cloneOf("git@github.com:ann/tea.git"));
		await rm(join(dev, "tea"), { recursive: true });
		await make(cloneOf("git@work:ann/tea.git"));
		assert.deepEqual(await readdir(dev), ["tea"]);
		// Nothing of GitHub's helps elsewhere.
		const asked = ghAsked().length;
		await assert.rejects(make(cloneOf("git@git.example.com:ann/black.git")), /Permission denied \(publickey\)/);
		assert.equal(ghAsked().length, asked);
		ghAnswers({}, { signedOut: true });
		await assert.rejects(make(cloneOf("git@work:ann/black.git")), /gh auth login/);
	});

	it("is the folder chosen where that is the project already, with no clone inside it", async () => {
		await make(cloneOf("ann/tea"));
		const folder = join(dev, "tea");
		const into = { machine: await thisMachine(world), folder };
		const tea = await coordinatorAnswering(world, ["Hi."], { clone: { repository: "ann/tea", into } });
		assert.equal(await folderIt(world, tea.session), folder);
		assert.equal((await readdir(folder)).includes("tea"), false);
	});

	it("is cloned with git where gh can't, though it is signed in, and says gh's reason where neither can", async () => {
		const fails = "Host key verification failed.";
		ghAnswers({}, { fails });
		await make(cloneOf("ann/tea"));
		assert.equal(await git(join(dev, "tea"), "branch", "--show-current"), "main");
		await assert.rejects(make(cloneOf("ann/black")), /Host key verification failed/);
		assert.deepEqual(await readdir(dev), ["tea"]);
	});

	it("has git sign in as gh does in what that cloned, and knows no project it was forked from", async () => {
		await make(cloneOf("ann/tea"));
		const folder = join(dev, "tea");
		const { out } = await run(["git", "config", "--local", "--get-regexp", "^credential"], folder);
		const key = "credential.https://github.com.helper";
		assert.equal(out, `${key} \n${key} !gh auth git-credential\n`);
		assert.equal(await git(folder, "remote"), "origin");
	});

	it("is not made over a folder with something else in it", async () => {
		await mkdir(join(dev, "tea"), { recursive: true });
		await writeFile(join(dev, "tea", "mine.md"), "Mine\n");
		await assert.rejects(make(cloneOf("ann/tea")), /something else/);
		const other = await testRepo(await mkdtemp(join(GITHUB, "made-")));
		await git(dev, "clone", "-q", other.root, "black");
		await assert.rejects(make(cloneOf("ann/black")), /something else/);
		assert.deepEqual((await readdir(dev)).sort(), ["black", "tea"]);
		assert.deepEqual(await readdir(join(dev, "tea")), ["mine.md"]);
	});

	it("is not made where the project can't be had, which leaves nothing behind", async () => {
		await assert.rejects(make(cloneOf("ann/black")), /ann\/black/);
		ghAnswers({}, { signedOut: true });
		await assert.rejects(make(cloneOf("ann/black")), /could not be cloned/);
		await assert.rejects(make(cloneOf("locked/tea")), /gh auth login/);
		await assert.rejects(readFile(ASKED), { code: "ENOENT" });
		assert.deepEqual(await readdir(dev), []);
		await assert.rejects(make(cloneOf("gitlab.com/ann/tea")), /owner\/repository/);
		await assert.rejects(make({ ...cloneOf("ann/tea"), location: { kind: "scratch", machine: "x" } }), /location/);
	});

	it("is no way onto a computer that isn't to be used there", async () => {
		const outer = await make({});
		const machine = await thisMachine(world);
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: outer }), "hide")!;
			await place.hideThing({ thing: machine, shown: false }, ctx);
		});
		const inside = (input: object) => makePlace(world, outer, CoordinatedWorkspace.name, "Tea", input);
		await assert.rejects(inside(cloneOf("ann/tea")));
		await assert.rejects(inside({ clone: { repository: "ann/tea", into: { machine, folder: world.t.home } } }));
		await assert.rejects(readdir(dev));
		assert.equal((await readdir(world.t.home)).includes("tea"), false);
	});

	it("can be made twice at once for one project", async () => {
		await Promise.all([make(cloneOf("ann/tea")), make(cloneOf("ann/tea"))]);
		assert.deepEqual(await readdir(dev), ["tea"]);
		await commit(join(dev, "tea"), "more.md", "More\n");
	});
});
