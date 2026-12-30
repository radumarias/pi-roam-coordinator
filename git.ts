// What the server does with git for a thread's own branch and folder (a git worktree), by running it where the
// repository is: finding the repository, the branch to begin at, adding the folder, and removing it. Removing never
// loses work: git itself refuses a folder with changes, and commits on no branch keep it. Files git ignores go with it.

/** How a command ended and what it said: its exit code, 127 where there is no such, -1 where it was cut off. */
export type Ran = { readonly code: number; readonly out: string; readonly err: string };

/** Runs a program with its arguments, no shell between, in folder `cwd`. */
export type Run = (argv: readonly string[], cwd: string) => Promise<Ran>;

/**
 * A repository's working copy: its top folder, and where in it the folder asked about is (`""`, else ends in `/`);
 * `common`: where git keeps what all of the repository's working copies share, as its branches.
 */
export type Repository = { readonly root: string; readonly common: string; readonly inside: string };

/** A thread's branch and folder in the repository whose working copy is `root`; `base`: what the branch begins at. */
export type Place = {
	readonly root: string;
	readonly folder: string;
	readonly branch: string;
	readonly base: string;
};

/** New files count as changes, whatever people set for themselves; and no hook of theirs runs, or fails, here. */
const SETTINGS = ["-c", "status.showUntrackedFiles=normal", "-c", "core.hooksPath=/dev/null"];

/** Git in folder `at`, run from `cwd`, which is there whatever became of `at`. */
const git = (run: Run, cwd: string, args: readonly string[], at = cwd) =>
	run(["git", ...SETTINGS, "-C", at, ...args], cwd);

/** What git said to `args`, trimmed; refused with its own words where it fails. */
async function said(run: Run, cwd: string, args: readonly string[]): Promise<string> {
	const ran = await git(run, cwd, args);
	if (ran.code !== 0) throw new Error(`git ${args[0]}: ${wordsOf(ran)}`);
	return ran.out.trim();
}

/** What git answers to `args`, also with a no; throws where it was cut off, which is no answer. */
async function answered(run: Run, cwd: string, args: readonly string[], at = cwd): Promise<Ran> {
	const ran = await git(run, cwd, args, at);
	if (ran.code === -1) throw new Error(`git ${args[0]}: ${wordsOf(ran)}`);
	return ran;
}

/** Why a command failed: its last line that says so, or the last there is. */
function wordsOf({ code, out, err }: Ran): string {
	const lines = `${err.trim()}\n${out.trim()}`.split("\n").filter((line) => line.trim() !== "");
	return lines.findLast((line) => /^(fatal|error):/.test(line)) ?? lines.at(-1) ?? `it failed (${code})`;
}

/** What git says of a folder that is in no repository, or in one that is gone. */
const NO_REPOSITORY = /not a git repository|gitfile does not point to a valid repository/i;

/**
 * The repository `folder` is in; none for a folder in none, a bare repository, one without a commit or that has nothing
 * of the folder, or where git is missing. Where git can't tell it is refused with why.
 */
export async function repositoryOf(run: Run, folder: string): Promise<Repository | undefined> {
	const asked = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--show-prefix"];
	const ran = await git(run, folder, asked);
	const none = ran.code === 127 || NO_REPOSITORY.test(ran.err) || /must be run in a work tree/.test(ran.err);
	if (none) return undefined;
	if (ran.code !== 0) throw new Error(wordsOf(ran));
	const [root = "", common = "", inside = ""] = ran.out.split("\n");
	if (root.startsWith("--")) throw new Error("git here is older than 2.31");
	if ((await commitOf(run, root, "HEAD")) === undefined) return undefined;
	const kept = inside === "" || (await said(run, root, ["ls-tree", "HEAD", "--", inside.slice(0, -1)])) !== "";
	return kept ? { root, common, inside } : undefined;
}

/** Whether `folder` is the top of a repository's working copy, also of one without a commit. */
export async function isTop(run: Run, folder: string): Promise<boolean> {
	const ran = await git(run, folder, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
	if (ran.code !== 0 && !NO_REPOSITORY.test(ran.err)) throw new Error(wordsOf(ran));
	return ran.out.trim() === "true";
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

/**
 * The remotes there are, or that the settings `where` have: those with an address. `git remote` names others, too, that
 * someone's own settings only say how to use.
 */
async function remotesOf(run: Run, root: string, where: readonly string[] = []): Promise<readonly string[]> {
	const ran = await answered(run, root, ["config", ...where, "--name-only", "--get-regexp", "^remote\\..*\\.url$"]);
	// 1: there is none.
	if (ran.code > 1) throw new Error(`git config: ${wordsOf(ran)}`);
	const names = ran.out.split("\n").filter((line) => line !== "");
	return [...new Set(names.map((name) => name.slice("remote.".length, -".url".length)))].toSorted();
}

/** What `name`, a remote's branch as git names it here, is called there; `""` for one that is only here. */
export async function atRemote(run: Run, root: string, name: string): Promise<string> {
	const short = name.replace(/^refs\/remotes\//, "");
	// The longest that fits: a remote's name may begin as another's does.
	const remotes = (await remotesOf(run, root)).filter((remote) => short.startsWith(`${remote}/`));
	const remote = remotes.toSorted((a, b) => b.length - a.length)[0];
	return remote === undefined ? "" : short.slice(remote.length + 1);
}

/** The remote work goes to: the one branch `wanted` names, else `origin`, else the first; none without one. */
export async function remoteOf(run: Run, root: string, wanted: string): Promise<string | undefined> {
	const remotes = await remotesOf(run, root);
	return remotes.find((name) => wanted.startsWith(`${name}/`)) ?? mainOf(remotes);
}

const mainOf = (remotes: readonly string[]) => (remotes.includes("origin") ? "origin" : remotes[0]);

/** A branch and where it is pushed: `remote` as set for it (`""`: none is), and its names there, its own first. */
export type Pushed = { readonly name: string; readonly remote: string; readonly heads: readonly string[] };

/**
 * Where branches `names` are pushed, in their order, also ones that aren't here any more. One that was pushed from here
 * to more remotes than the one set for it, as to a copy of one's own, comes again for each.
 */
export async function pushedAs(run: Run, root: string, names: readonly string[]): Promise<readonly Pushed[]> {
	const fields = ["refname", "push:remotename", "push:remoteref", "upstream:remoteref"];
	const format = `--format=${fields.map((field) => `%(${field})`).join("%09")}`;
	const remotes = await remotesOf(run, root);
	const refs = names.flatMap((name) => [`refs/heads/${name}`, ...remotes.map((remote) => trackedAs(remote, name))]);
	const out = await said(run, root, ["for-each-ref", format, ...refs]);
	const known = new Map(out.split("\n").map((line) => [line.split("\t")[0], line.split("\t").slice(1)]));
	const pushed = names.map(async (name): Promise<readonly Pushed[]> => {
		const [remote = "", ...refs] = known.get(`refs/heads/${name}`) ?? [];
		// A pull request's own, `refs/pull/…`, is no branch.
		const there = refs.flatMap((ref) => (ref.startsWith("refs/heads/") ? [ref.slice("refs/heads/".length)] : []));
		// `.` is the repository itself: it follows another one here.
		const set = { name, remote: remote === "." ? "" : remote, heads: [...new Set([name, ...there])] };
		const others = remotes.filter((other) => other !== (set.remote || mainOf(remotes)));
		const alsoAt = await Promise.all(
			others.map(async (other) => {
				const ref = trackedAs(other, name);
				return known.has(ref) && (await beganBy(run, root, ref)).how === PUSHED;
			}),
		);
		return [set, ...others.filter((_, at) => alsoAt[at]).map((other) => ({ name, remote: other, heads: [name] }))];
	});
	return (await Promise.all(pushed)).flat();
}

/** What git keeps here of `remote`'s branch `head`. */
const trackedAs = (remote: string, head: string) => `refs/remotes/${remote}/${head}`;

/** How git's log of a remote's branch says that it was pushed from here. */
const PUSHED = "update by push";

/** How `ref` came to be, and when in seconds, as git's log of it says; none for one that isn't here or has no log. */
async function beganBy(run: Run, root: string, ref: string): Promise<{ readonly how: string; readonly at: number }> {
	const { out } = await answered(run, root, ["reflog", "show", "--date=unix", "--format=%gd%x09%gs", ref]);
	const [, at, how] = /@\{(\d+)\}\t(.*)$/.exec(out.trim().split("\n").at(-1)!) ?? [];
	return { how: how ?? "", at: Number(at ?? 0) };
}

/** When branch `name` began, in seconds; 0 where git doesn't tell. */
export async function beganAt(run: Run, root: string, name: string): Promise<number> {
	return (await beganBy(run, root, `refs/heads/${name}`)).at;
}

/**
 * Whether what a branch is pushed as, `head`, is someone else's: the branch was taken over from there, or merely follows
 * one that wasn't first pushed from here. All here share one repository: what began before `since`, when the branch its
 * thread was given did (`beganAt`), isn't that thread's either. So it says also where git doesn't tell.
 */
export async function isTaken(
	run: Run,
	root: string,
	{ name, remote, since }: Pick<Pushed, "name" | "remote"> & { readonly since: number },
	head: string,
): Promise<boolean> {
	if (head !== name) {
		const { how, at } = await beganBy(run, root, trackedAs(remote || (await remoteOf(run, root, ""))!, head));
		return how !== PUSHED || at < since;
	}
	const { how, at } = await beganBy(run, root, `refs/heads/${name}`);
	const from = /^branch: Created from (.+)$/.exec(how)?.[1];
	if (from === undefined || from === "FETCH_HEAD" || at < since) return true;
	return (await atRemote(run, root, from)) === head;
}

/** A pull request's last commit, the branch it is of (`head`, at `remote`: `""` is the one work goes to), and where that began. */
export type Merged = Pick<Pushed, "remote"> & {
	readonly commit: string;
	readonly head: string;
	readonly base: string;
};

/**
 * Whether branch `name` goes on from a pull request: with commits that neither its last one nor `base` has. Where that
 * one isn't here, as someone added to it at GitHub, what was last pushed of it counts. So it says also where git can't
 * tell: nobody's work is taken for merged.
 */
export async function goesOn(
	run: Run,
	root: string,
	name: string,
	{ commit, remote, head, base }: Merged,
): Promise<boolean> {
	const isHere = async (ref: string) => (await answered(run, root, ["cat-file", "-e", `${ref}^{commit}`])).code === 0;
	const own = `refs/heads/${name}`;
	if (!(await isHere(own))) return false;
	const last =
		commit !== "" && (await isHere(commit)) ? commit : trackedAs(remote || (await remoteOf(run, root, ""))!, head);
	const done = [...((await isHere(last)) ? [last] : []), ...((await isHere(base)) ? [base] : [])];
	const range = [own, ...done.map((ref) => `^${ref}`), "--"];
	const { code, out } = await answered(run, root, ["rev-list", "--max-count=1", ...range]);
	return code !== 0 || out.trim() !== "";
}

/**
 * The addresses of `remote`, as git reaches it and as people wrote it: they may have git take one address for another,
 * and give a branch an address in place of a remote. Where none is set, those of the one work goes to.
 */
export async function addressesOf(run: Run, root: string, wanted: string): Promise<readonly string[]> {
	const remote = wanted === "" ? await remoteOf(run, root, "") : wanted;
	if (remote === undefined) return [];
	const asked = [
		["remote", "get-url", "--push", remote],
		["config", "--get", `remote.${remote}.url`],
	];
	const answers = await Promise.all(asked.map((args) => answered(run, root, args)));
	const found = answers.flatMap(({ code, out }) => (code === 0 ? [out.trim()] : []));
	if (found.length > 0 || !remote.includes(":")) return found;
	return [await said(run, root, ["ls-remote", "--get-url", remote]), remote];
}

/** What git, or ssh under it, says to someone it doesn't know, or can't ask. */
const NO_SIGN_IN =
	/could not read (Username|Password)|Authentication failed|Permission denied \(|Host key verification failed|Repository not found/i;

/** Why a clone failed, in git's words or ssh's; `isUnknown`: for want of a sign-in, also where there is no such one. */
export type Unclonable = { readonly why: string; readonly isUnknown: boolean };

/**
 * Clones `address` into `folder`, with `settings` set there from the start; gives why it couldn't, and throws where it
 * was cut off.
 */
export async function cloneInto(
	run: Run,
	cwd: string,
	address: string,
	folder: string,
	settings: readonly string[],
): Promise<Unclonable | undefined> {
	const ran = await answered(run, cwd, ["clone", "--quiet", ...settings, "--", address, folder]);
	if (ran.code === 0) return undefined;
	const unknown = ran.err.split("\n").find((line) => NO_SIGN_IN.test(line));
	return { why: unknown ?? wordsOf(ran), isUnknown: unknown !== undefined };
}

/**
 * What has `git clone` set the clone to sign in to `host` as `gh` does, which lends that only the git it runs itself:
 * `alone`, or after what else signs git in on that machine.
 */
export function asGh(host: string, alone: boolean): readonly string[] {
	// The empty one drops those set elsewhere, as `gh auth setup-git` has it.
	const helpers = [...(alone ? [""] : []), "!gh auth git-credential"];
	return helpers.flatMap((helper) => ["-c", `credential.https://${host}.helper=${helper}`]);
}

/** Drops the remote `gh` adds to the clone of a fork, for what that was forked from: pull requests would go there. */
export async function withoutUpstream(run: Run, root: string): Promise<void> {
	const remotes = await remotesOf(run, root, ["--local"]);
	// Git may be set to call the one it cloned from like that.
	if (remotes.length > 1 && remotes.includes("upstream")) await said(run, root, ["remote", "remove", "upstream"]);
}

/** Whether a remote has the branch wanted: `there` (also with none wanted), `gone`, or `away`: it can't be reached now. */
export type Fetched = "there" | "gone" | "away";

/**
 * Gets what new branches may begin at from `remote`: its default branch, also which that is now, and the one `wanted`.
 * `ask` runs what needs only an answer, `run` what may take long.
 */
export async function fetched(ask: Run, run: Run, root: string, remote: string, wanted: string): Promise<Fetched> {
	const own = wanted.startsWith(`${remote}/`) ? wanted.slice(remote.length + 1) : wanted;
	const refs = ["HEAD", ...(own === "" ? [] : [`refs/heads/${own}`])];
	const asked = await git(ask, root, ["ls-remote", "--symref", remote, ...refs]);
	if (asked.code !== 0) return "away";
	const has = (ref: string) => asked.out.split("\n").some((line) => /^\w+\t/.test(line) && line.endsWith(`\t${ref}`));
	// A default branch without a commit is named, but isn't there.
	const main = has("HEAD") ? /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(asked.out)?.[1] : undefined;
	const gone = own !== "" && !has(`refs/heads/${own}`);
	const names = new Set([...(main === undefined ? [] : [main]), ...(own === "" || gone ? [] : [own])]);
	// Named one by one: a clone of one branch follows no other by itself, and the rest is nobody's business here. A
	// remote that names no default branch gives all it has.
	const refspecs = [...names].map((name) => `+refs/heads/${name}:refs/remotes/${remote}/${name}`);
	if ((await git(run, root, ["fetch", "--quiet", remote, ...refspecs])).code !== 0) return "away";
	if (main !== undefined) await git(run, root, ["remote", "set-head", remote, main]);
	return gone ? "gone" : "there";
}

/**
 * What new branches begin at: `wanted`, the remote's before one here; with `""` the remote's default branch, else the
 * one checked out. Refused for a branch there isn't, also where the remote has it no more (`remotes`, by `fetched`).
 */
export async function baseOf(run: Run, root: string, wanted: string, remotes: Fetched = "there"): Promise<string> {
	const remote = await remoteOf(run, root, wanted);
	if (wanted !== "") {
		for (const [ref, name] of [
			...(remote === undefined ? [] : [[`refs/remotes/${remote}/${wanted}`, `${remote}/${wanted}`] as const]),
			[`refs/heads/${wanted}`, wanted] as const,
			[`refs/remotes/${wanted}`, wanted] as const,
		])
			if ((await commitOf(run, root, ref)) !== undefined) {
				if (remotes === "gone" && ref === `refs/remotes/${name}`)
					throw new Error(`there is no branch "${name.slice(remote!.length + 1)}" on ${remote} any more`);
				return name;
			}
		throw new Error(`there is no branch "${wanted}"`);
	}
	if (remote !== undefined) {
		const head = await git(run, root, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`]);
		for (const name of [head.code === 0 ? head.out.trim() : "", `${remote}/main`, `${remote}/master`])
			if (name !== "" && (await commitOf(run, root, `refs/remotes/${name}`)) !== undefined) return name;
	}
	return (await branchAt(run, root, root)) || said(run, root, ["rev-parse", "HEAD"]);
}

/** What git says of a folder that isn't there. */
const NO_FOLDER = /cannot change to .*(No such file|Not a directory)/i;

/**
 * Whether `folder` is a working copy of the repository at `root`, not merely inside one around it. Throws git's words
 * where that can't be told now: one taken for none would be made anew over what is in it.
 */
export async function isFolderOf(run: Run, root: string, folder: string): Promise<boolean> {
	const asked = ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-prefix"];
	const [own, its] = await Promise.all([said(run, root, asked), git(run, root, asked, folder)]);
	if (its.code !== 0) {
		if (its.code > 0 && (NO_REPOSITORY.test(its.err) || NO_FOLDER.test(its.err))) return false;
		throw new Error(wordsOf(its));
	}
	const [common, inside] = its.out.split("\n");
	return inside === "" && common === own.split("\n")[0];
}

/** Whether there is a branch `name` here. */
export async function hasBranch(run: Run, root: string, name: string): Promise<boolean> {
	return (await commitOf(run, root, `refs/heads/${name}`)) !== undefined;
}

/** The branch checked out in `folder`; `""` for none, or where that isn't there. */
export async function branchAt(run: Run, root: string, folder: string): Promise<string> {
	const { code, out } = await answered(run, root, ["symbolic-ref", "--quiet", "--short", "HEAD"], folder);
	return code === 0 ? out.trim() : "";
}

/** The commit a base is at, as `baseOf` named it: the branch, not a tag of that name. */
async function commitAt(run: Run, root: string, base: string): Promise<string | undefined> {
	return (
		(await commitOf(run, root, `refs/remotes/${base}`)) ??
		(await commitOf(run, root, `refs/heads/${base}`)) ??
		commitOf(run, root, base)
	);
}

/** Whether git has `folder` on its list of working copies, there or not. On Windows it writes paths with `/`. */
async function isListed(run: Run, { root, folder }: Place): Promise<boolean> {
	const plain = (path: string) => path.replaceAll("\\", "/");
	const lines = (await said(run, root, ["worktree", "list", "--porcelain"])).split("\n");
	return lines.some((line) => plain(line) === `worktree ${plain(folder)}`);
}

/**
 * Makes a thread's folder, there as an empty one or not, on its branch: a new one, or the one an earlier folder left.
 * `partial`: making it may have been cut off, before the thread did anything in it. Gives the branch it is on: a new one
 * from the thread's while someone has that checked out.
 */
export async function addFolder(run: Run, place: Place, partial: boolean): Promise<string> {
	const { root, folder, branch, base } = place;
	// Deleted by hand, or half made: git would refuse to make it again. (Twice: one half made is locked.)
	if (await isListed(run, place))
		await said(run, root, ["worktree", "remove", ...(partial ? ["--force", "--force"] : []), folder]);
	const add = (...how: readonly string[]) => git(run, root, ["worktree", "add", "--quiet", ...how]);
	const begun = async (name: string, from: string) => {
		const made = await add("--no-track", "-b", name, folder, from);
		if (made.code !== 0) throw new Error(wordsOf(made));
		return name;
	};
	if (!(await hasBranch(run, root, branch))) return begun(branch, (await commitAt(run, root, base)) ?? base);
	const back = await add(folder, branch);
	if (back.code === 0) return branch;
	if (!/already (used by worktree|checked out)/.test(back.err)) throw new Error(wordsOf(back));
	let next = 2;
	while (await hasBranch(run, root, `${branch}-${next}`)) next++;
	return begun(`${branch}-${next}`, `refs/heads/${branch}`);
}

/**
 * Says something where a repository inside a folder has commits, stashed ones too, that no remote has: a submodule's,
 * which is in the folder's part of the repository and goes with it, also when its branch has that no more; or one made
 * right in the folder and added as a link. A git alias, so git's own shell runs it, on Windows as well.
 */
const LOOSE =
	`!look() { find "$1" -type f -name config -exec sh -c 'for c; do g=\${c%/config}; [ ! -f "$g/HEAD" ] || ` +
	`git --git-dir="$g" rev-list -n1 --all HEAD --not --remotes --tags || echo unknown; done' sh {} +; }; ` +
	`d="$(git rev-parse --absolute-git-dir)/modules"; [ ! -d "$d" ] || look "$d"; ` +
	"git -c core.quotePath=false ls-files --stage | grep ^160000 | cut -f2- | " +
	`while IFS= read -r p; do case "$p" in '"'*) echo unknown;; *) [ ! -d "$p" ] || look "./$p";; esac; done`;
const looseIn = (run: Run, root: string, folder: string) =>
	run(["git", "-C", folder, "-c", `alias.loose=${LOOSE}`, "loose"], root);

/**
 * What a thread's folder holds that is nowhere else: `changed`, `commits`, or what git said where it couldn't tell;
 * `undefined` for nothing.
 */
export async function heldIn(run: Run, { root, folder }: Place): Promise<string | undefined> {
	if (!(await isFolderOf(run, root, folder))) return undefined;
	const status = await git(run, root, ["status", "--porcelain", "--ignore-submodules=none"], folder);
	if (status.code !== 0) return wordsOf(status);
	if (status.out.trim() !== "") return "changed";
	const none = ["rev-list", "-n1", "HEAD", "--not", "--branches", "--remotes", "--tags"];
	const own = await git(run, root, none, folder);
	const loose = own.code === 0 && own.out.trim() === "" ? await looseIn(run, root, folder) : own;
	if (loose.code !== 0) return wordsOf(loose);
	return loose.out.trim() === "" ? undefined : "commits";
}

/**
 * Removes a thread's folder unless it holds what is nowhere else (see the file's head); its branch goes along only when
 * the base has all its commits. Gives why it was kept, as `heldIn`.
 */
export async function removeFolder(run: Run, place: Place): Promise<string | undefined> {
	const { root, folder, branch } = place;
	const held = await heldIn(run, place);
	if (held !== undefined) return held;
	if (await isListed(run, place)) {
		// Without force: git looks again itself, and refuses one it can't read.
		let removed = await git(run, root, ["worktree", "remove", folder]);
		// It never removes these without; they were looked through.
		if (/containing submodules/.test(removed.err))
			removed = await git(run, root, ["worktree", "remove", "--force", folder]);
		if (removed.code !== 0) return wordsOf(removed);
	}
	// Its commits are elsewhere; git keeps one checked out in another folder.
	if (await isMerged(run, place)) await git(run, root, ["branch", "--quiet", "-D", "--", branch]);
	return undefined;
}

/** Whether the base has every commit of the branch; not for a branch that is gone. */
async function isMerged(run: Run, { root, branch, base }: Place): Promise<boolean> {
	const ref = `refs/heads/${branch}`;
	if (base === "" || (await commitOf(run, root, ref)) === undefined) return false;
	const at = await commitAt(run, root, base);
	if (at === undefined) return false;
	const { code, out } = await git(run, root, ["rev-list", "-n1", ref, "--not", at]);
	return code === 0 && out.trim() === "";
}
