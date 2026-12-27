// What GitHub says of a thread's branch, asked through `gh`, which is signed in on the computer the work is on: the
// question, and what its answer means. Pure functions, apart from doing it (`pulls.ts`).

import { type EpochMs, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { PullState, ThreadPull } from "./contract.ts";
import type { Ran } from "./git.ts";

/** A repository at a server; `ssh`: reached through it, so `host` may be a name of its settings. */
export type Repository = {
	readonly host: string;
	readonly owner: string;
	readonly name: string;
	readonly ssh: boolean;
};

/** A branch's pull request, `state` the one thing about it that matters most (see `PullState`). */
export type Pull = Omit<ThreadPull, "session">;

/** The repository that a remote's `url` names; `undefined` for a folder, or anything GitHub doesn't write. */
export function repositoryAt(url: string): Repository | undefined {
	const whole = /^(\w+):\/\/(?:[^@/\s]*@)?([^@:/\s]+)(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url);
	// `ann@host:path`; not `C:\path`.
	const short = /^()(?:[^@/\s]+@)?([^@:/\s]{2,}):([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url);
	const [, how, host, owner, name] = whole ?? short ?? [];
	if (how === undefined || !["http", "https", "ssh", "git", ""].includes(how)) return undefined;
	// Each goes to a command as a word of its own: none may look like an option.
	const isWord = (word: string | undefined): word is string => word !== undefined && /^\w[\w.-]*$/.test(word);
	if (!isWord(host) || !isWord(owner) || !isWord(name)) return undefined;
	return { host, owner, name, ssh: how === "ssh" || how === "" };
}

/** Whether `host` is GitHub, or a server of its kind by its name: nobody else's is asked about pull requests. */
export function isGitHub(host: string): boolean {
	return /^github\.|\.ghe\.com$/.test(host);
}

/** The host `ssh -G` says a name stands for. */
export function hostIn(said: string): string | undefined {
	// GitHub's own, for networks that let no other port through.
	return /^hostname (\S+)$/m.exec(said)?.[1]?.replace(/^ssh\.github\.com$/, "github.com");
}

const QUESTION = `query($owner: String!, $name: String!, $branch: String!) {
  repository(owner: $owner, name: $name) { nameWithOwner ...Pulls parent { ...Pulls } }
}
fragment Pulls on Repository {
  pullRequests(headRefName: $branch, first: 10, orderBy: { field: CREATED_AT, direction: DESC }) {
    nodes {
      number url title createdAt state isDraft mergeable reviewDecision isInMergeQueue
      autoMergeRequest { enabledAt }
      headRepository { nameWithOwner }
      statusCheckRollup {
        state
        contexts { checkRunCountsByState { state count } statusContextCountsByState { state count } }
      }
    }
  }
}`;

/** The command that asks about `branch`: one question for all there is to know. */
export function askFor({ host, owner, name }: Repository, branch: string): readonly string[] {
	const fields = [`query=${QUESTION}`, `owner=${owner}`, `name=${name}`, `branch=${branch}`];
	return ["gh", "api", "graphql", "--hostname", host, ...fields.flatMap((field) => ["-f", field])];
}

/** What an answer has of a pull request, as far as it is read. */
type Node = {
	readonly number: number;
	readonly url: string;
	readonly title: string;
	readonly createdAt: string;
	readonly state: "OPEN" | "MERGED" | "CLOSED";
	readonly isDraft?: boolean;
	readonly mergeable?: string;
	readonly reviewDecision?: string | null;
	readonly isInMergeQueue?: boolean;
	readonly autoMergeRequest?: object | null;
	readonly headRepository?: { readonly nameWithOwner?: string } | null;
	readonly statusCheckRollup?: { readonly state?: string; readonly contexts?: Record<string, Counts | null> } | null;
};
type Counts = readonly { readonly state: string; readonly count: number }[];
type Pulls = { readonly pullRequests: { readonly nodes: readonly unknown[] } };

/**
 * The pull request of the branch asked about, by what `gh` said: the open one, else the newest; `null` for none. Only
 * one from the repository asked about: anyone may name a branch of their own copy the same. Throws for what is no answer.
 */
export function pullIn(said: string): Pull | null {
	const { data } = parsed(said) as {
		data?: { repository?: (Pulls & { nameWithOwner: string; parent?: Pulls }) | null };
	};
	const repository = data?.repository;
	const nodes = [repository, repository?.parent].flatMap((one) => one?.pullRequests?.nodes ?? []);
	if (repository?.pullRequests === undefined || !nodes.every(isNode)) throw notUnderstood();
	const own = nodes.filter((node) => isSame(node.headRepository?.nameWithOwner, repository.nameWithOwner));
	const newest = own.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const node = newest.find(({ state }) => state === "OPEN") ?? newest[0];
	if (node === undefined) return null;
	const { number, url, title } = node;
	const state = stateOf(node);
	return { number, url, title, state, failed: state === "failed" ? failedIn(node) : 0 };
}

/** `said` as JSON; an object at least. */
function parsed(said: string): object {
	try {
		const value: unknown = JSON.parse(said);
		if (typeof value === "object" && value !== null) return value;
	} catch {}
	throw notUnderstood();
}

const notUnderstood = () => new Error("GitHub's answer could not be understood");

/** Whether a pull request has all that is always there; its address becomes a link, so it must be one. */
function isNode(node: unknown): node is Node {
	const { number, url, title, createdAt, state } = (node ?? {}) as Partial<Record<keyof Node, unknown>>;
	return (
		Number.isInteger(number) &&
		[url, title, createdAt].every((text) => typeof text === "string") &&
		/^https:\/\//.test(url as string) &&
		["OPEN", "MERGED", "CLOSED"].includes(state as string)
	);
}

/** Whether two names of repositories are the same: GitHub doesn't tell large letters from small. */
const isSame = (one: string | undefined, other: string) => one?.toLowerCase() === other.toLowerCase();

/** The one thing about a pull request that matters most now. */
function stateOf(node: Node): PullState {
	if (node.state !== "OPEN") return node.state === "MERGED" ? "merged" : "closed";
	const { isDraft, mergeable, reviewDecision, isInMergeQueue, autoMergeRequest, statusCheckRollup } = node;
	if (isInMergeQueue) return "landing";
	if (isDraft) return "draft";
	if (mergeable === "CONFLICTING") return "conflict";
	const checks = statusCheckRollup?.state;
	if (checks === "FAILURE" || checks === "ERROR") return "failed";
	if (reviewDecision === "CHANGES_REQUESTED") return "changes";
	// Merged by GitHub itself: nobody is waited for but the checks.
	if (autoMergeRequest && reviewDecision !== "REVIEW_REQUIRED") return "landing";
	if (checks === "PENDING" || checks === "EXPECTED") return "running";
	return reviewDecision === "APPROVED" ? "approved" : "open";
}

/** How a check ends that keeps a pull request back. */
const FAILURES = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);

/** How many of a pull request's checks failed; one at least, as it says that some did. */
function failedIn({ statusCheckRollup }: Node): number {
	const counts = Object.values(statusCheckRollup?.contexts ?? {}).flatMap((of) => of ?? []);
	return Math.max(
		1,
		counts.reduce((sum, { state, count }) => sum + (FAILURES.has(state) ? count : 0), 0),
	);
}

/** How soon to ask again while something goes on, while people are waited for, and where there is none. */
const ASK_MS = { soon: 60_000, waiting: 300_000, none: 1_800_000 };

/** How long after its thread's last word a pull request is asked about often: GitHub is a moment behind. */
const FRESH_MS = 600_000;

/** When to ask next about a pull request in `state` (none: there is none), whose thread said something `at` last. */
export function nextAsk(state: PullState | undefined, at: EpochMs, now: EpochMs): EpochMs {
	if (state === "closed") return NO_TIME;
	const goesOn = state === "running" || state === "landing" || state === "merged" || now - at < FRESH_MS;
	return epochOf(now + (goesOn ? ASK_MS.soon : state === undefined ? ASK_MS.none : ASK_MS.waiting));
}

/** What keeps `gh` from answering: `missing`, `signedOut`, or its own words; `""` for nothing. */
export function troubleIn({ code, out, err }: Ran): string {
	if (code === 0) return "";
	if (code === 127) return "missing";
	if (code === 4 || /HTTP 401|gh auth login/.test(err)) return "signedOut";
	return (
		`${err}\n${out}`
			.split("\n")
			.find((line) => line.trim() !== "")
			?.trim()
			.slice(0, TROUBLE_MAX) ?? "gh did not answer"
	);
}

/** The most kept of what `gh` says went wrong. */
const TROUBLE_MAX = 300;

/** What a thread reads of its pull request, as it follows `folderText`. */
export function pullText(drafts: boolean): string {
	return (
		"\n- Unless your task says otherwise, end work that changes the repository with a pull request: push your branch " +
		`(\`git push -u origin HEAD\`) and open one with \`gh pr create${drafts ? " --draft" : ""}\`, its text saying what ` +
		"changed and why. Told more later, push to the same branch while it is open. Put its address in your report. Never " +
		"merge it, unless a person says so: this thread is resolved by itself once it is merged."
	);
}
