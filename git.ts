// What the server does with git for a thread's own branch and folder (a git worktree), by running it where the
// repository is: finding the repository, the branch to begin at, adding the folder, and removing it. Removing never
// loses work: git itself refuses a folder with changes, and commits on no branch keep it. Files git ignores go with it.

/** How a command ended: its exit code (-1: it didn't start or took too long) and what it said. */
export type Ran = { readonly code: number; readonly out: string; readonly err: string };

/** Runs a program with its arguments, no shell between, in folder `cwd`. */
export type Run = (argv: readonly string[], cwd: string) => Promise<Ran>;

/** A repository's working copy: its top folder, and where in it the folder asked about is (`""`, else ends in `/`). */
export type Repository = { readonly root: string; readonly inside: string };

/** A thread's branch and folder in the repository whose working copy is `root`; `base`: what the branch begins at. */
export type Place = {
	readonly root: string;
	readonly folder: string;
	readonly branch: string;
	readonly base: string;
};

/** What became of a folder that was to be removed; `unknown`: git couldn't say, in its words. */
export type Removal =
	| { readonly kind: "removed"; readonly branch: "kept" | "deleted" }
	| { readonly kind: "kept"; readonly why: "changed" | "commits" }
	| { readonly kind: "kept"; readonly why: "unknown"; readonly said: string };

/** Git in folder `at`, run from `cwd`, which is there whatever became of `at`. */
const git = (run: Run, cwd: string, args: readonly string[], at = cwd) => run(["git", "-C", at, ...args], cwd);

/** What git said to `args`, trimmed; refused with its own words where it fails. */
async function said(run: Run, cwd: string, args: readonly string[], at = cwd): Promise<string> {
	const ran = await git(run, cwd, args, at);
	if (ran.code !== 0) throw new Error(`git ${args[0]}: ${wordsOf(ran)}`);
	return ran.out.trim();
}

/** Why a command failed: its last line that says so, or the last there is. */
function wordsOf({ code, out, err }: Ran): string {
	const lines = `${err.trim()}\n${out.trim()}`.split("\n").filter((line) => line.trim() !== "");
	return lines.findLast((line) => /^(fatal|error):/.test(line)) ?? lines.at(-1) ?? `it failed (${code})`;
}

/**
 * The repository `folder` is in; none for a folder in none, a bare repository, one without a commit, or where git is
 * missing (or older than 2.31, which knows no `--path-format`).
 */
export async function repositoryOf(run: Run, folder: string): Promise<Repository | undefined> {
	const asked = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--show-prefix"];
	const { code, out } = await git(run, folder, asked);
	const [root = "", inside = ""] = out.split("\n");
	if (code !== 0 || root === "") return undefined;
	return (await commitOf(run, folder, "HEAD")) === undefined ? undefined : { root, inside };
}

/** The commit `name` names; none where there is no such. */
async function commitOf(run: Run, root: string, name: string): Promise<string | undefined> {
	const { code, out } = await git(run, root, [
		"rev-parse",
		"--verify",
		"--quiet",
		"--end-of-options",
		`${name}^{commit}`,
	]);
	return code === 0 ? out.trim() : undefined;
}

/** The remote work goes to: `origin`, else the first; none without one. */
async function remoteOf(run: Run, root: string): Promise<string | undefined> {
	const remotes = (await said(run, root, ["remote"])).split("\n").filter((name) => name !== "");
	return remotes.includes("origin") ? "origin" : remotes[0];
}

/** Gets what is new on the remote; `failed`: it can't be reached now, `none`: there is no remote. */
export async function fetched(run: Run, root: string): Promise<"fetched" | "failed" | "none"> {
	const remote = await remoteOf(run, root);
	if (remote === undefined) return "none";
	return (await git(run, root, ["fetch", "--quiet", remote])).code === 0 ? "fetched" : "failed";
}

/**
 * What new branches begin at: `wanted`, the remote's before one here; with `""` the remote's default branch, else the
 * one checked out. Refused for a branch there isn't.
 */
export async function baseOf(run: Run, root: string, wanted: string): Promise<string> {
	const remote = await remoteOf(run, root);
	if (wanted !== "") {
		for (const [ref, name] of [
			...(remote === undefined ? [] : [[`refs/remotes/${remote}/${wanted}`, `${remote}/${wanted}`] as const]),
			[`refs/heads/${wanted}`, wanted] as const,
			[`refs/remotes/${wanted}`, wanted] as const,
		])
			if ((await commitOf(run, root, ref)) !== undefined) return name;
		throw new Error(`there is no branch "${wanted}"`);
	}
	if (remote !== undefined) {
		const head = await git(run, root, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`]);
		for (const name of [head.code === 0 ? head.out.trim() : "", `${remote}/main`, `${remote}/master`])
			if (name !== "" && (await commitOf(run, root, `refs/remotes/${name}`)) !== undefined) return name;
	}
	const here = await git(run, root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	return here.code === 0 ? here.out.trim() : said(run, root, ["rev-parse", "HEAD"]);
}

/** Whether `folder` is a working copy of the repository at `root`, not merely inside one around it. */
export async function isFolderOf(run: Run, root: string, folder: string): Promise<boolean> {
	const asked = ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-prefix"];
	const [own, its] = await Promise.all([git(run, root, asked), git(run, root, asked, folder)]);
	const [common, inside] = its.out.split("\n");
	return own.code === 0 && its.code === 0 && inside === "" && common === own.out.split("\n")[0];
}

/** Whether git has `folder` on its list of working copies, there or not. */
async function isListed(run: Run, { root, folder }: Place): Promise<boolean> {
	return (await said(run, root, ["worktree", "list", "--porcelain"])).split("\n").includes(`worktree ${folder}`);
}

/** Makes a thread's folder, there as an empty one or not, on its branch: a new one, or the one an earlier folder left. */
export async function addFolder(run: Run, place: Place): Promise<void> {
	const { root, folder, branch, base } = place;
	// Deleted by hand: git would refuse to make it again.
	if (await isListed(run, place)) await said(run, root, ["worktree", "remove", folder]);
	const old = (await commitOf(run, root, `refs/heads/${branch}`)) !== undefined;
	const how = old ? [folder, branch] : ["--no-track", "-b", branch, folder, base];
	await said(run, root, ["worktree", "add", "--quiet", ...how]);
}

/**
 * Removes a thread's folder unless it holds what is nowhere else (see the file's head); its branch goes along only when
 * the base has all its commits.
 */
export async function removeFolder(run: Run, place: Place): Promise<Removal> {
	const { root, folder, branch } = place;
	const unknown = (ran: Ran): Removal => ({ kind: "kept", why: "unknown", said: wordsOf(ran) });
	if (await isFolderOf(run, root, folder)) {
		const status = await git(run, root, ["status", "--porcelain"], folder);
		if (status.code !== 0) return unknown(status);
		if (status.out.trim() !== "") return { kind: "kept", why: "changed" };
		const loose = await git(
			run,
			root,
			["rev-list", "-n1", "HEAD", "--not", "--branches", "--remotes", "--tags"],
			folder,
		);
		if (loose.code !== 0) return unknown(loose);
		if (loose.out.trim() !== "") return { kind: "kept", why: "commits" };
	}
	// Without force: git looks again itself, and refuses one it can't read.
	if (await isListed(run, place)) {
		const removed = await git(run, root, ["worktree", "remove", folder]);
		if (removed.code !== 0) return unknown(removed);
	}
	return { kind: "removed", branch: (await isMerged(run, place)) ? await deleted(run, root, branch) : "kept" };
}

/** Whether the base has every commit of the branch; not for a branch that is gone. */
async function isMerged(run: Run, { root, branch, base }: Place): Promise<boolean> {
	const ref = `refs/heads/${branch}`;
	if (base === "" || (await commitOf(run, root, ref)) === undefined) return false;
	const { code, out } = await git(run, root, ["rev-list", "-n1", ref, "--not", base]);
	return code === 0 && out.trim() === "";
}

/** Deletes a branch whose commits are elsewhere; git keeps one checked out in another folder. */
async function deleted(run: Run, root: string, branch: string): Promise<"kept" | "deleted"> {
	return (await git(run, root, ["branch", "--quiet", "-D", "--", branch])).code === 0 ? "deleted" : "kept";
}
