// Real git repositories for the tests: a working copy cloned from a bare one beside it, with one commit on `main`.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ran, Run } from "../git.ts";

/** Runs a program as the server does, with nothing of this machine's own git settings. */
export const run: Run = (argv, cwd) =>
	new Promise<Ran>((done) => {
		const env = { ...process.env, ...ALONE };
		execFile(argv[0]!, argv.slice(1), { cwd, env }, (error, out, err) => {
			const failed = error?.code === "ENOENT" ? 127 : -1;
			const code = error === null ? 0 : typeof error.code === "number" ? error.code : failed;
			done({ code, out, err });
		});
	});

const ALONE = {
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_SYSTEM: "/dev/null",
	GIT_AUTHOR_NAME: "Ann",
	GIT_AUTHOR_EMAIL: "ann@example.com",
	GIT_COMMITTER_NAME: "Ann",
	GIT_COMMITTER_EMAIL: "ann@example.com",
};

/** Runs git in `cwd`, refusing where it fails; what it said, trimmed. */
export async function git(cwd: string, ...args: readonly string[]): Promise<string> {
	const { code, out, err } = await run(["git", ...args], cwd);
	if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err}`);
	return out.trim();
}

/** Writes `text` to file `name` in `cwd` and commits it. */
export async function commit(cwd: string, name: string, text: string): Promise<void> {
	await writeFile(join(cwd, name), text);
	await git(cwd, "add", name);
	await git(cwd, "commit", "-qm", `${name}: ${text}`);
}

/** A repository for a test: its folder, the bare one it was cloned from, and the folder both are in. */
export type TestRepo = { readonly own: string; readonly root: string; readonly origin: string };

/** A new repository `name` in `parent` (a folder of its own when left out). */
export async function testRepo(parent?: string, name = "tea"): Promise<TestRepo> {
	const own = await realpath(parent ?? (await mkdtemp(join(tmpdir(), "coordinator-repo-"))));
	const [root, origin] = [join(own, name), join(own, `${name}.git`)];
	await git(own, "init", "-q", "--bare", "-b", "main", origin);
	await git(own, "init", "-q", "-b", "main", root);
	await git(root, "remote", "add", "origin", origin);
	await mkdir(join(root, "shop"));
	await writeFile(join(root, ".gitignore"), "ignored.txt\n");
	await writeFile(join(root, "shop", "prices.txt"), "green 3\n");
	await git(root, "add", ".");
	await commit(root, "tea.md", "Tea\n");
	await git(root, "push", "-q", "-u", "origin", "main");
	await git(root, "remote", "set-head", "origin", "main");
	return { own, root, origin };
}
