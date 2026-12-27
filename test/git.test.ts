// What the server does with git (`git.ts`), on real repositories: finding one, a branch and a folder for a thread, and
// taking the folder away without losing anything.

import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { addFolder, baseOf, fetched, isFolderOf, removeFolder, repositoryOf } from "../git.ts";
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
const add = async (base = "origin/main") => addFolder(run, { root: repo.root, folder, branch, base });
const remove = () => removeFolder(run, { root: repo.root, folder, branch, base: "origin/main" });

describe("finding a repository", () => {
	it("knows its top folder and where in it a folder is", async () => {
		assert.deepEqual(await repositoryOf(run, repo.root), { root: repo.root, inside: "" });
		assert.deepEqual(await repositoryOf(run, join(repo.root, "shop")), { root: repo.root, inside: "shop/" });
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

describe("the branch a thread starts from", () => {
	it("is the remote's default branch, as it is there now", async () => {
		const other = join(repo.own, "other");
		await git(repo.own, "clone", "-q", repo.origin, other);
		await commit(other, "news.md", "New\n");
		await git(other, "push", "-q");
		// Commits on the person's own branch are theirs.
		await git(repo.root, "checkout", "-qb", "mine");
		await commit(repo.root, "mine.md", "Mine\n");
		assert.equal(await fetched(run, repo.root), "fetched");
		assert.equal(await baseOf(run, repo.root, ""), "origin/main");
		await add();
		assert.equal(await there(join(folder, "news.md")), true);
		assert.equal(await there(join(folder, "mine.md")), false);
	});

	it("is found without the remote's mark, and without a remote", async () => {
		await git(repo.root, "remote", "set-head", "origin", "--delete");
		assert.equal(await baseOf(run, repo.root, ""), "origin/main");
		await git(repo.root, "remote", "remove", "origin");
		assert.equal(await fetched(run, repo.root), "none");
		assert.equal(await baseOf(run, repo.root, ""), "main");
	});

	it("is the one people set, the remote's before their own, and refused when there is none", async () => {
		await git(repo.root, "branch", "local");
		await git(repo.root, "push", "-q", "origin", "main:release");
		await fetched(run, repo.root);
		assert.equal(await baseOf(run, repo.root, "release"), "origin/release");
		assert.equal(await baseOf(run, repo.root, "origin/release"), "origin/release");
		assert.equal(await baseOf(run, repo.root, "local"), "local");
		await assert.rejects(baseOf(run, repo.root, "gone"), /no branch "gone"/);
	});

	it("is the last known one when the remote can't be reached", async () => {
		await rm(repo.origin, { recursive: true });
		assert.equal(await fetched(run, repo.root), "failed");
		assert.equal(await baseOf(run, repo.root, ""), "origin/main");
	});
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
		assert.deepEqual(await remove(), { kind: "removed", branch: "kept" });
		await add();
		assert.equal(await there(join(folder, "green.md")), true);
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
		assert.deepEqual(await remove(), { kind: "kept", why: "changed" });
		await rm(join(folder, "new.md"));
		await writeFile(join(folder, "tea.md"), "Changed\n");
		assert.deepEqual(await remove(), { kind: "kept", why: "changed" });
		assert.equal(await there(join(folder, "tea.md")), true);
	});

	it("keeps it while it has commits on no branch", async () => {
		await git(folder, "checkout", "-q", "--detach");
		await commit(folder, "loose.md", "Loose\n");
		assert.deepEqual(await remove(), { kind: "kept", why: "commits" });
	});

	it("takes the folder and keeps the branch when its commits are nowhere else", async () => {
		await commit(folder, "green.md", "Green\n");
		assert.deepEqual(await remove(), { kind: "removed", branch: "kept" });
		assert.equal(await there(folder), false);
		assert.deepEqual(await branches(), ["main", branch]);
	});

	it("takes the branch too once its commits are in the base, or when it has none", async () => {
		await commit(folder, "green.md", "Green\n");
		await git(folder, "push", "-q", "origin", "HEAD:main");
		await fetched(run, repo.root);
		assert.deepEqual(await remove(), { kind: "removed", branch: "deleted" });
		assert.deepEqual(await branches(), ["main"]);
		await add();
		assert.deepEqual(await remove(), { kind: "removed", branch: "deleted" });
	});

	it("keeps a branch the thread left for another one", async () => {
		await commit(folder, "green.md", "Green\n");
		await git(folder, "checkout", "-qb", "better-name");
		assert.deepEqual(await remove(), { kind: "removed", branch: "kept" });
		assert.deepEqual(await branches(), ["better-name", "main", branch]);
	});

	it("is done with one deleted by hand", async () => {
		await commit(folder, "green.md", "Green\n");
		await rm(folder, { recursive: true });
		assert.deepEqual(await remove(), { kind: "removed", branch: "kept" });
		assert.doesNotMatch(await git(repo.root, "worktree", "list"), /green-1/);
	});

	it("keeps what it can't read", async () => {
		await rm(join(folder, ".git"));
		assert.equal((await remove()).kind, "kept");
		assert.equal(await there(join(folder, "tea.md")), true);
	});
});
