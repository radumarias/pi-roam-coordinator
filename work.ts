// The rules of threads' own branches and folders, apart from doing it: the names, what people may set, when a folder
// goes, and what a thread is told of its own. Pure functions; English where the agents read them.

import { type EpochMs, foldName, lastName, type SessionId } from "@earendil-works/pi-roam/v1";
import type { FolderState, WorkSettings } from "./contract.ts";

/** Whether `folder` is the empty one Roam made for session `session`, which it names like that. */
export function isMadeFor(session: SessionId | null, folder: string | undefined): boolean {
	return folder !== undefined && lastName(folder) === session;
}

/** How threads work on code where nobody set anything: from the remote's default branch, with nothing to run first. */
export const FIRST_WORK: WorkSettings = { base: "", prefix: "thread/", setup: "" };

/** The most of a title a branch's name takes. */
const SLUG_MAX = 40;

/** A new thread's branch: `prefix`, its title in plain letters, and `id`, so no two are the same. */
export function branchFor(prefix: string, title: string, id: string): string {
	return `${prefix}${slugOf(title)}-${id}`;
}

/** `title` in plain small letters, digits and dashes; `work` where it has none. */
export function slugOf(title: string): string {
	const words = foldName(title)
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+/, "");
	return words.slice(0, SLUG_MAX).replace(/-+$/, "") || "work";
}

/** Whether `text` can name a branch: what git takes, but nothing it could read as an option or a revision's grammar. */
export function isRefText(text: string): boolean {
	return (
		/^[\p{L}\p{N}_][\p{L}\p{N}_./+-]*$/u.test(text) &&
		!/\.\.|\/\/|\/\.|[./]$/.test(text) &&
		!text.split("/").some((part) => part.endsWith(".lock"))
	);
}

/** How long a resolved thread's folder stays after its last word: someone may have one more. */
export const QUIET_FOLDER_MS = 3_600_000;

/** How long a folder may be without its session, which is made right after it. */
export const MAKING_MS = 300_000;

/** How often a folder kept for what is in it is looked at again. */
export const RETRY_MS = 600_000;

/** A folder's thread as it is now; `here`: still right below its workspace. */
export type ThreadNow = {
	readonly here: boolean;
	readonly resolved: boolean;
	readonly busy: boolean;
	readonly touchedAt: EpochMs;
	/** Its pull request was merged and nothing was said since: nobody is waited for. */
	readonly merged?: boolean;
};

/**
 * Whether a folder may go now, `at` when that was last looked at; no `thread`: that is archived or deleted. `moved`: it
 * was so where no coordinator is, so nobody would make its folder again once it is brought back.
 */
export function isDue(
	{ state, at, moved = false }: { readonly state: FolderState; readonly at: EpochMs; readonly moved?: boolean },
	thread: ThreadNow | undefined,
	now: number,
): boolean {
	if (state === "preparing" || state === "gone") return false;
	if ((state === "making" && at >= now - MAKING_MS) || (state === "kept" && at >= now - RETRY_MS)) return false;
	if (thread === undefined) return !moved;
	const isQuiet = thread.merged === true || thread.touchedAt < now - QUIET_FOLDER_MS;
	return thread.here && thread.resolved && !thread.busy && isQuiet;
}

/** How the set-up command ended (-1: it didn't start or took too long) and the end of what it said. */
export type SetUp = { readonly code: number; readonly out: string };

/**
 * Whether tool `name` may work in its thread's folder: all but Roam's own ones, a script's (each of its calls is asked
 * about by itself) and the one a subagent answers with.
 */
export function needsFolder(name: string): boolean {
	return name !== "codemode" && name !== "reply" && !name.includes("__");
}

/**
 * What a thread reads of its folder after its task; `stale`: what is new on the remote couldn't be had;
 * `back`: it had one before, taken away meanwhile; `instead`: its branch, where someone has that checked out;
 * `isBeside`: it is one more, in another repository than the thread works in.
 */
export function folderText(
	{
		folder,
		root,
		branch,
		base,
	}: { readonly folder: string; readonly root: string; readonly branch: string; readonly base: string },
	{
		stale,
		back,
		instead,
		isBeside = false,
	}: {
		readonly stale: boolean;
		readonly back: boolean;
		readonly instead: string;
		readonly isBeside?: boolean;
	},
): string {
	const it = `repository ${lastName(root)}`;
	const made = isBeside
		? back
			? `Your folder in the ${it} was made anew on your branch ${branch}, with all that was committed there:`
			: `You have one in the ${it}, too, on the branch ${branch}, begun at ${base}:`
		: back
			? `Your folder was made anew on your branch ${branch}, with all that was committed there:`
			: `You have a folder and a git branch of your own for this. The branch is ${branch}, begun at ${base}. The folder:`;
	const old = stale ? `\n- What is new on the remote could not be had, so ${base} may be out of date.` : "";
	const taken =
		instead === ""
			? ""
			: `\n- Your branch ${instead} is checked out in another folder, so yours is a new one that goes on from it. To add ` +
				`to that one on the remote, push HEAD:${instead}.`;
	if (isBeside)
		return `${made}

    ${folder}

- Change and commit there what belongs to that repository; the people's own copy is ${root}: change nothing in it.${taken}${old}`;
	return `${made}

    ${folder}

- You are in it already. Work there and commit to that branch; other threads have folders of their own.
- The people's own copy is ${root}: read there what you need, change nothing in it.
- Commit before you finish: the folder is removed once this thread is resolved or archived, the branch stays.${taken}${old}`;
}

/** How the set-up command went, as it follows `folderText`. */
export function setupText({ code, out }: SetUp): string {
	if (code === 0) return "\n- The set-up command ran without an error there.";
	const how = code === -1 ? "did not finish" : `failed (exit code ${code})`;
	const end = out.trim() === "" ? "" : ` The end of what it said:\n\n${out.trim().replace(/^/gm, "    ")}`;
	return `\n- The set-up command there ${how}: see to what is missing yourself.${end}`;
}
