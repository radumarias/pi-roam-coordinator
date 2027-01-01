// What the server does with git (`git.ts`), on real repositories: finding one, a branch and a folder for a thread, and
// taking the folder away without losing anything.

import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	addFolder,
	addressesOf,
	atRemote,
	baseOf,
	beganAt,
	branchAt,
	fetched,
	goesOn,
	isFolderOf,
	isTaken,
	pushedAs,
	type Run,
	remoteOf,
	removeFolder,
	repositoryOf,
} from "../git.ts";
import { commit, git, run, type TestRepo, testRepo } from "./repo.ts";

let repo: TestRepo;
let folder: string;
const branch = "thread/green-1";

beforeEach(async () => {
	repo = await testRepo();
	folder = join(repo.own, "green-1");
});

afterEach(() => rm(repo.own, { recursive: true, force: true }));

const there = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);
const branches = async () => (await git(repo.root, "branch", "--format=%(refname:short)")).split("\n");
const add = async (base = "origin/main", partial = false) =>
	addFolder(run, { root: repo.root, folder, branch, base }, partial);
const remove = () => removeFolder(run, { root: repo.root, folder, branch, base: "origin/main" });

describe("finding a repository", () => {
	it("knows its top folder and where in it a folder is", async () => {
		const common = join(repo.root, ".git");
		assert.deepEqual(await repositoryOf(run, repo.root), { root: repo.root, common, inside: "" });
		assert.deepEqual(await repositoryOf(run, join(repo.root, "shop")), { root: repo.root, common, inside: "shop/" });
		// Another working copy of it has another top folder, and the same branches.
		await add();
		assert.deepEqual(await repositoryOf(run, folder), { root: folder, common, inside: "" });
	});

	it("finds none in a plain folder, a missing one, a bare repository, or one without a commit", async () => {
		const plain = await realpath(await mkdtemp(join(tmpdir(), "coordinator-plain-")));
		try {
			assert.equal(await repositoryOf(run, plain), undefined);
			assert.equal(await repositoryOf(run, repo.origin), undefined);
			await git(plain, "init", "-q");
			assert.equal(await repositoryOf(run, plain), undefined);
		} finally {
			await rm(plain, { recursive: true, force: true });
		}
		assert.equal(await repositoryOf(run, plain), undefined);
	});
});

describe("a repository that can't be told", () => {
	it("is refused with git's words, never taken for none: threads would share the people's folder", async () => {
		const says = (code: number, err: string) => async () => ({ code, out: "", err });
		await assert.rejects(repositoryOf(says(128, "fatal: detected dubious ownership in repository"), "/x"), /dubious/);
		await assert.rejects(repositoryOf(says(-1, "The command took too long"), "/x"), /too long/);
		assert.equal(await repositoryOf(says(127, "git: not found"), "/x"), undefined);
		// Before 2.31 it gives the option back.
		const old = async () => ({ code: 0, out: "--path-format=absolute\n/x\n\n", err: "" });
		await assert.rejects(repositoryOf(old, "/x"), /2\.31/);
	});

	it("is none for a folder the one around it keeps nothing of", async () => {
		await mkdir(join(repo.root, "own"));
		await writeFile(join(repo.root, "own", "a.txt"), "A\n");
		assert.equal(await repositoryOf(run, join(repo.root, "own")), undefined);
	});
});

describe("the branch a thread starts from", () => {
	it("is the remote's default branch, as it is there now", async () => {
		const other = join(repo.own, "other");
		await git(repo.own, "clone", "-q", repo.origin, other);
		await commit(other, "news.md", "New\n");
		await git(other, "push", "-q");
		// Commits on the person's own branch are theirs.
		await git(repo.root, "checkout", "-qb", "mine");
		await commit(repo.root, "mine.md", "Mine\n");
		assert.equal(await fetched(run, run, repo.root, "origin", ""), "there");
		assert.equal(await baseOf(run, repo.root, ""), "origin/main");
		await add();
		assert.equal(await there(join(folder, "news.md")), true);
		assert.equal(await there(join(folder, "mine.md")), false);
	});

	it("is found without the remote's mark, and without a remote", async () => {
		await git(repo.root, "remote", "set-head", "origin", "--delete");
		assert.equal(await baseOf(run, repo.root, ""), "origin/main");
		await git(repo.root, "remote", "remove", "origin");
		assert.equal(await remoteOf(run, repo.root, ""), undefined);
		assert.equal(await baseOf(run, repo.root, ""), "main");
	});

	it("is the one people set, the remote's before their own, and refused when there is none", async () => {
		await git(repo.root, "branch", "local");
		await git(repo.root, "push", "-q", "origin", "main:release");
		assert.equal(await fetched(run, run, repo.root, "origin", "origin/release"), "there");
		assert.equal(await baseOf(run, repo.root, "release"), "origin/release");
		assert.equal(await baseOf(run, repo.root, "origin/release"), "origin/release");
		assert.equal(await baseOf(run, repo.root, "local"), "local");
		await assert.rejects(baseOf(run, repo.root, "gone"), /no branch "gone"/);
	});

	it("is the remote's new default branch once that was renamed, and never one deleted there", async () => {
		await git(repo.root, "push", "-q", "origin", "main:trunk");
		await git(repo.origin, "symbolic-ref", "HEAD", "refs/heads/trunk");
		await git(repo.origin, "branch", "-D", "main");
		assert.equal(await fetched(run, run, repo.root, "origin", "main"), "gone");
		assert.equal(await baseOf(run, repo.root, "", "gone"), "origin/trunk");
		await assert.rejects(baseOf(run, repo.root, "main", "gone"), /no branch "main" on origin any more/);
		// Not known of a remote that can't be reached now.
		assert.equal(await baseOf(run, repo.root, "main", "away"), "origin/main");
	});

	it("is the remote's default branch, or the one wanted, also in a clone of one other branch", async () => {
		await git(repo.root, "push", "-q", "origin", "main:develop", "main:release");
		const alone = join(repo.own, "alone");
		await git(repo.own, "clone", "-q", "--single-branch", "-b", "develop", repo.origin, alone);
		assert.equal(await fetched(run, run, alone, "origin", "release"), "there");
		assert.equal(await baseOf(run, alone, ""), "origin/main");
		assert.equal(await baseOf(run, alone, "release"), "origin/release");
		// Not only the first time.
		await commit(repo.root, "later.md", "Later\n");
		await git(repo.root, "push", "-q", "origin", "main");
		assert.equal(await fetched(run, run, alone, "origin", "gone"), "gone");
		assert.equal(await git(alone, "rev-parse", "origin/main"), await git(repo.root, "rev-parse", "main"));
		await assert.rejects(baseOf(run, alone, "gone"), /no branch "gone"/);
	});

	it("is had whatever became of the remote's other branches, which are left alone", async () => {
		await git(repo.root, "push", "-q", "origin", "main:old");
		await git(repo.origin, "branch", "-D", "old");
		await git(repo.origin, "branch", "old/one", "main");
		await commit(repo.root, "later.md", "Later\n");
		await git(repo.root, "push", "-q", "origin", "main");
		await git(repo.root, "update-ref", "refs/remotes/origin/main", "main~1");
		// Git can't have both `old` and `old/one`.
		assert.equal(await fetched(run, run, repo.root, "origin", ""), "there");
		assert.equal(await git(repo.root, "rev-parse", "origin/main"), await git(repo.root, "rev-parse", "main"));
	});

	it("is fetched from the remote it names", async () => {
		const upstream = join(repo.own, "upstream.git");
		await git(repo.own, "clone", "-q", "--bare", repo.origin, upstream);
		await git(repo.root, "remote", "add", "upstream", upstream);
		assert.equal(await remoteOf(run, repo.root, "upstream/main"), "upstream");
		assert.equal(await fetched(run, run, repo.root, "upstream", "upstream/main"), "there");
		assert.equal(await baseOf(run, repo.root, "upstream/main"), "upstream/main");
		await rm(upstream, { recursive: true });
		assert.equal(await fetched(run, run, repo.root, "upstream", "upstream/main"), "away");
	});

	it("is the branch, not a tag of the same name", async () => {
		await commit(repo.root, "tag.md", "Tag\n");
		await git(repo.root, "tag", "origin/main");
		assert.equal(await add(), branch);
		assert.equal(await there(join(folder, "tag.md")), false);
		assert.equal(await remove(), undefined);
		assert.deepEqual(await branches(), ["main"]);
	});

	it("is the last known one when the remote can't be reached", async () => {
		await rm(repo.origin, { recursive: true });
		assert.equal(await fetched(run, run, repo.root, "origin", ""), "away");
		assert.equal(await baseOf(run, repo.root, ""), "origin/main");
	});
});

describe("where a branch is pushed", () => {
	const at = async (name: string) => {
		const [{ remote }] = await pushedAs(run, repo.root, [name]);
		return addressesOf(run, repo.root, remote);
	};

	it("is the remote set for it, else the one work goes to, by the address people wrote and what git makes of it", async () => {
		await git(repo.root, "branch", "--no-track", "green");
		assert.deepEqual(await at("green"), [repo.origin, repo.origin]);
		await git(repo.root, "remote", "add", "mine", "short:ann/tea.git");
		await git(repo.root, "config", "url.https://github.com/.insteadOf", "short:");
		await git(repo.root, "config", "branch.green.pushRemote", "mine");
		assert.deepEqual(await at("green"), ["https://github.com/ann/tea.git", "short:ann/tea.git"]);
		// Where someone's copy is no remote here, `gh pr checkout` sets its address itself.
		await git(repo.root, "config", "branch.green.pushRemote", "short:bob/tea.git");
		assert.deepEqual(await at("green"), ["https://github.com/bob/tea.git", "short:bob/tea.git"]);
		await git(repo.root, "config", "branch.green.pushRemote", ".");
		assert.equal((await pushedAs(run, repo.root, ["green"]))[0]!.remote, "");
		assert.deepEqual(await at("green"), [repo.origin, repo.origin]);
		await git(repo.root, "remote", "remove", "mine");
		await git(repo.root, "remote", "remove", "origin");
		assert.deepEqual(await at("green"), []);
	});

	it("has the name it was pushed as beside its own, also for one that isn't here any more", async () => {
		await git(repo.root, "branch", "--no-track", "green");
		await git(repo.root, "branch", "--no-track", "gone/tea");
		await git(repo.root, "push", "-q", "-u", "origin", "green:feature/tea");
		assert.deepEqual(await pushedAs(run, repo.root, ["green", "gone"]), [
			{ name: "green", remote: "origin", heads: ["green", "feature/tea"] },
			{ name: "gone", remote: "", heads: ["gone"] },
		]);
	});

	it("is also where it was pushed beside the remote it follows, as to a copy of one's own", async () => {
		await git(repo.root, "remote", "add", "fork", repo.origin);
		await git(repo.root, "checkout", "-q", "-b", "green", "origin/main");
		await git(repo.root, "push", "-q", "fork", "HEAD");
		// One got from there wasn't pushed from here.
		await git(repo.origin, "branch", "theirs", "main");
		await git(repo.root, "fetch", "-q", "fork");
		assert.deepEqual(await pushedAs(run, repo.root, ["green", "theirs"]), [
			{ name: "green", remote: "origin", heads: ["green", "main"] },
			{ name: "green", remote: "fork", heads: ["green"] },
			{ name: "theirs", remote: "", heads: ["theirs"] },
		]);
	});

	it("is someone else's where it was taken over from a remote, not where it was begun here", async () => {
		const theirs = (name: string, head = name) => isTaken(run, repo.root, { name, remote: "", since: 0 }, head);
		for (const name of ["ann/other", "ann/more"]) await git(repo.origin, "branch", name, "main");
		await git(repo.root, "fetch", "-q");
		await git(repo.root, "checkout", "-q", "-b", "green");
		await git(repo.root, "checkout", "-q", "ann/other");
		await git(repo.root, "checkout", "-q", "-b", "next");
		await git(repo.root, "checkout", "-q", "-b", "mine", "origin/ann/more");
		await git(repo.root, "fetch", "-q", "origin", "refs/heads/ann/more:refs/heads/fetched");
		assert.deepEqual(await Promise.all([theirs("green"), theirs("next"), theirs("mine")]), [false, false, false]);
		// One here may end in the same words.
		await git(repo.root, "branch", "--no-track", "thread/tea", "main");
		await git(repo.root, "branch", "tea", "thread/tea");
		assert.equal(await theirs("tea"), false);
		// `mine` goes on from someone's work under a name of its own; what it follows is theirs still.
		assert.deepEqual(
			await Promise.all([theirs("ann/other"), theirs("fetched"), theirs("mine", "ann/more"), theirs("gone")]),
			[true, true, true, true],
		);
		await git(repo.root, "fetch", "-q", "origin", "ann/more");
		await git(repo.root, "checkout", "-q", "-b", "looked", "FETCH_HEAD");
		assert.equal(await theirs("looked"), true);
	});

	it("is its own under another name only where it was first pushed from here", async () => {
		const theirs = (head: string) => isTaken(run, repo.root, { name: "green", remote: "origin", since: 0 }, head);
		await git(repo.origin, "branch", "develop", "main");
		await git(repo.root, "fetch", "-q");
		await git(repo.root, "checkout", "-q", "-b", "green");
		await git(repo.root, "push", "-q", "origin", "HEAD:feature/tea");
		// What a branch merely follows, also once it was pushed to from here.
		await git(repo.root, "branch", "-q", "-u", "origin/develop");
		await commit(repo.root, "more.md", "More\n");
		await git(repo.root, "push", "-q", "origin", "HEAD:develop");
		assert.deepEqual(await Promise.all([theirs("feature/tea"), theirs("develop"), theirs("nowhere")]), [
			false,
			true,
			true,
		]);
	});
});

it("is someone else's where it was begun, or pushed, before the thread's own branch was", async () => {
	await git(repo.root, "branch", "--no-track", "feature", "main");
	await git(repo.root, "push", "-q", "origin", "main:shared");
	// Git's log counts in seconds.
	await new Promise((done) => setTimeout(done, 1_100));
	await git(repo.root, "checkout", "-q", "--no-track", "-b", "thread/green", "main");
	await git(repo.root, "branch", "--no-track", "better");
	await git(repo.root, "push", "-q", "origin", "main:mine");
	const taken = async (name: string, head = name) => {
		const since = await beganAt(run, repo.root, "thread/green");
		return isTaken(run, repo.root, { name, remote: "origin", since }, head);
	};
	assert.deepEqual(
		await Promise.all([taken("feature"), taken("better", "shared"), taken("better"), taken("better", "mine")]),
		[true, true, false, false],
	);
	// Its own branch gone, there is nothing to go by but how each began.
	await git(repo.root, "checkout", "-q", "better");
	await git(repo.root, "branch", "-q", "-D", "thread/green");
	assert.equal(await taken("feature"), false);
});

it("goes on from a merged pull request with commits that neither that nor what it began at has", async () => {
	await git(repo.root, "checkout", "-q", "--no-track", "-b", "green", "origin/main");
	await commit(repo.root, "green.md", "Green\n");
	const merged = await git(repo.root, "rev-parse", "HEAD");
	const goes = (name = "green", commit = merged, base = "origin/main") =>
		goesOn(run, repo.root, name, { commit, remote: "", head: "green", base });
	assert.equal(await goes(), false);
	// The same work, brought up to what is new at the base.
	await git(repo.root, "branch", "-q", "behind", "green~1");
	assert.equal(await goes("behind"), false);
	await commit(repo.root, "more.md", "More\n");
	assert.equal(await goes(), true);
	assert.equal(await goes("gone"), false);
	// Someone added to it at GitHub: what was pushed of it from here is in it. Without that, nobody can tell.
	const elsewhere = "0123456789012345678901234567890123456789";
	assert.equal(await goes("green", elsewhere), true);
	await git(repo.root, "push", "-q", "origin", "green");
	assert.equal(await goes("green", elsewhere), false);
	await commit(repo.root, "still.md", "Still more\n");
	assert.equal(await goes("green", elsewhere), true);
	// What it began at was deleted there.
	assert.deepEqual(
		[await goes("green", elsewhere, "origin/gone"), await goes("green", "green", "origin/gone")],
		[true, false],
	);
	await git(repo.root, "push", "-q", "origin", "green:main");
	assert.equal(await goes(), false);
	const slow: Run = async (argv, cwd) =>
		argv.includes("rev-list") ? { code: -1, out: "", err: "took too long" } : run(argv, cwd);
	const pull = { commit: merged, remote: "", head: "green", base: "origin/main" };
	await assert.rejects(goesOn(slow, repo.root, "green", pull), /took too long/);
});

it("says no word of where branches are pushed when git was cut off: that is no answer", async () => {
	const slow =
		(what: string): Run =>
		async (argv, cwd) =>
			argv.includes(what) ? { code: -1, out: "", err: "took too long" } : run(argv, cwd);
	await assert.rejects(addressesOf(slow("get-url"), repo.root, "origin"), /took too long/);
	await assert.rejects(addressesOf(slow("--get"), repo.root, "origin"), /took too long/);
	await assert.rejects(pushedAs(slow("for-each-ref"), repo.root, ["main"]), /took too long/);
	await assert.rejects(
		isTaken(slow("reflog"), repo.root, { name: "main", remote: "", since: 0 }, "main"),
		/took too long/,
	);
	await assert.rejects(branchAt(slow("symbolic-ref"), repo.root, repo.root), /took too long/);
});

it("takes for a remote only what has an address, not what settings only say how to use", async () => {
	await git(repo.root, "remote", "rename", "origin", "tea");
	await git(repo.root, "config", "remote.origin.prune", "true");
	assert.equal(await remoteOf(run, repo.root, ""), "tea");
	assert.deepEqual(await addressesOf(run, repo.root, ""), [repo.origin, repo.origin]);
});

it("names what a branch began at as its remote does, and nothing for one that is only here", async () => {
	assert.equal(await atRemote(run, repo.root, "origin/main"), "main");
	assert.equal(await atRemote(run, repo.root, "main"), "");
	// By hand: git 2.56 makes no remote whose name begins as another's does, but works with one there is.
	await git(repo.root, "config", "remote.origin/more.url", repo.origin);
	assert.equal(await atRemote(run, repo.root, "origin/more/feature/tea"), "feature/tea");
});

describe("a thread's folder", () => {
	it("has a branch of its own, in an empty folder there is too, and leaves the person's folder alone", async () => {
		await writeFile(join(repo.root, "tea.md"), "Changed by hand\n");
		await mkdir(folder);
		assert.equal(await isFolderOf(run, repo.root, folder), false);
		await add();
		assert.equal(await isFolderOf(run, repo.root, folder), true);
		assert.equal(await git(folder, "branch", "--show-current"), branch);
		// A push must name its branch: nothing of the thread's goes to the base by accident.
		assert.notEqual((await run(["git", "rev-parse", "@{upstream}"], folder)).code, 0);
		assert.equal(await git(repo.root, "branch", "--show-current"), "main");
		assert.match(await git(repo.root, "status", "--porcelain"), /M tea\.md/);
	});

	it("says what git said when it can't be made", async () => {
		await mkdir(folder);
		await writeFile(join(folder, "here.txt"), "Here\n");
		await assert.rejects(add(), /already exists/);
	});

	it("comes back with its commits after it was removed, or deleted by hand", async () => {
		await add();
		await commit(folder, "green.md", "Green\n");
		await rm(folder, { recursive: true });
		await add();
		assert.equal(await there(join(folder, "green.md")), true);
		assert.equal(await remove(), undefined);
		await add();
		assert.equal(await there(join(folder, "green.md")), true);
	});

	it("stays for commits in a repository someone made inside it, added as a mere link", async () => {
		await add();
		await git(folder, "init", "-q", "-b", "main", "my lib");
		await commit(join(folder, "my lib"), "lib.md", "Lib\n");
		await git(folder, "add", "my lib");
		await git(folder, "commit", "-qm", "my lib");
		assert.equal(await remove(), "commits");
		assert.equal(await there(join(folder, "my lib", "lib.md")), true);
	});

	it("is not taken for none where git could not tell", async () => {
		await add();
		assert.equal(await isFolderOf(run, repo.root, folder), true);
		assert.equal(await isFolderOf(run, repo.root, join(repo.root, "nowhere")), false);
		assert.equal(await isFolderOf(run, repo.root, repo.origin), false);
		// As git 2.56 says it of one whose repository was made anew.
		const newer: Run = async (argv, cwd) =>
			argv.includes(folder)
				? { code: 128, out: "", err: `fatal: gitfile does not point to a valid repository: ${folder}/.git` }
				: run(argv, cwd);
		assert.equal(await isFolderOf(newer, repo.root, folder), false);
		const slow: Run = async (argv, cwd) =>
			argv.includes(folder) ? { code: -1, out: "", err: "took too long" } : run(argv, cwd);
		await assert.rejects(isFolderOf(slow, repo.root, folder), /took too long/);
		assert.equal(
			await removeFolder(slow, { root: repo.root, folder, branch, base: "origin/main" }).catch(() => "kept"),
			"kept",
		);
		assert.equal(await there(folder), true);
	});

	it("is made also where the repository's hook for it fails", async () => {
		const hooks = join(repo.root, ".git", "hooks");
		await mkdir(hooks, { recursive: true });
		await writeFile(join(hooks, "post-checkout"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
		assert.equal(await add(), branch);
		assert.equal(await there(join(folder, "tea.md")), true);
	});

	it("is made again whole where making it was cut off", async () => {
		await add();
		await rm(join(folder, "tea.md"));
		// Git keeps it locked until it is whole.
		await git(repo.root, "worktree", "lock", "--reason", "initializing", folder);
		assert.equal(await add("origin/main", true), branch);
		assert.equal(await there(join(folder, "tea.md")), true);
		assert.equal(await git(folder, "status", "--porcelain"), "");
	});

	it("goes on from its branch on a new one while someone has that checked out", async () => {
		await add();
		await commit(folder, "green.md", "Green\n");
		await remove();
		await git(repo.root, "checkout", "-q", branch);
		assert.equal(await add(), `${branch}-2`);
		assert.equal(await there(join(folder, "green.md")), true);
		assert.equal(await branchAt(run, repo.root, folder), `${branch}-2`);
	});

	it("is not mistaken for a folder of another repository around it", async () => {
		await git(repo.own, "init", "-q");
		await mkdir(folder);
		assert.equal(await isFolderOf(run, repo.root, folder), false);
	});
});

describe("removing a thread's folder", () => {
	beforeEach(() => add());

	it("keeps it while a file is changed or new", async () => {
		await writeFile(join(folder, "new.md"), "New\n");
		assert.equal(await remove(), "changed");
		await rm(join(folder, "new.md"));
		await writeFile(join(folder, "tea.md"), "Changed\n");
		assert.equal(await remove(), "changed");
		assert.equal(await there(join(folder, "tea.md")), true);
	});

	it("keeps a new file also where git is set not to show those", async () => {
		await git(repo.root, "config", "status.showUntrackedFiles", "no");
		await writeFile(join(folder, "new.md"), "New\n");
		assert.equal(await remove(), "changed");
		assert.equal(await there(join(folder, "new.md")), true);
	});

	it("takes one with a submodule, unless that holds what is nowhere else", async () => {
		const lib = join(repo.own, "lib.git");
		await git(repo.own, "clone", "-q", "--bare", repo.origin, lib);
		const allow = ["-c", "protocol.file.allow=always"];
		await git(folder, ...allow, "submodule", "--quiet", "add", lib, "lib");
		await git(folder, "commit", "-qm", "lib");
		await commit(join(folder, "lib"), "more.md", "More\n");
		await git(folder, "commit", "-qam", "lib moved");
		assert.equal(await remove(), "commits");
		await git(join(folder, "lib"), "push", "-q", "origin", "HEAD:main");
		await writeFile(join(folder, "lib", "tea.md"), "Half done\n");
		await git(join(folder, "lib"), "stash", "-q");
		assert.equal(await remove(), "commits", "stashed");
		await git(join(folder, "lib"), "stash", "drop", "-q");
		// One the folder's branch has no more: its repository is still in the folder's.
		await git(join(folder, "lib"), "commit", "-q", "--allow-empty", "-m", "Nowhere else");
		await git(folder, "commit", "-qam", "lib moved again");
		await git(folder, "rm", "-qf", "lib");
		await git(folder, "commit", "-qm", "no lib");
		assert.equal(await remove(), "commits", "taken out");
		await git(folder, "reset", "-q", "--hard", "HEAD~1");
		await git(folder, "submodule", "--quiet", "update", "--init");
		await git(join(folder, "lib"), "push", "-q", "origin", "HEAD:main");
		assert.equal(await remove(), undefined);
		assert.equal(await there(folder), false);
	});

	it("keeps it while it has commits on no branch", async () => {
		await git(folder, "checkout", "-q", "--detach");
		await commit(folder, "loose.md", "Loose\n");
		assert.equal(await remove(), "commits");
	});

	it("takes the folder and keeps the branch when its commits are nowhere else", async () => {
		await commit(folder, "green.md", "Green\n");
		assert.equal(await remove(), undefined);
		assert.equal(await there(folder), false);
		assert.deepEqual(await branches(), ["main", branch]);
	});

	it("takes the branch too once its commits are in the base, or when it has none", async () => {
		await commit(folder, "green.md", "Green\n");
		await git(folder, "push", "-q", "origin", "HEAD:main");
		await fetched(run, run, repo.root, "origin", "");
		assert.equal(await remove(), undefined);
		assert.deepEqual(await branches(), ["main"]);
		await add();
		assert.equal(await remove(), undefined);
		assert.deepEqual(await branches(), ["main"]);
	});

	it("keeps a branch the thread left for another one", async () => {
		await commit(folder, "green.md", "Green\n");
		await git(folder, "checkout", "-qb", "better-name");
		assert.equal(await branchAt(run, folder, folder), "better-name");
		assert.equal(await remove(), undefined);
		assert.deepEqual(await branches(), ["better-name", "main", branch]);
		assert.equal(await branchAt(run, folder, folder), "");
	});

	it("is done with one deleted by hand", async () => {
		await commit(folder, "green.md", "Green\n");
		await rm(folder, { recursive: true });
		assert.equal(await remove(), undefined);
		assert.doesNotMatch(await git(repo.root, "worktree", "list"), /green-1/);
		assert.deepEqual(await branches(), ["main", branch]);
	});

	it("keeps what it can't read", async () => {
		await rm(join(folder, ".git"));
		assert.match((await remove()) ?? "", /./);
		assert.equal(await there(join(folder, "tea.md")), true);
	});
});
