// What GitHub says of a thread's branch, asked through `gh`, which is signed in on the computer the work is on: the
// question, and what its answer means. Pure functions, apart from doing it (`pulls.ts`).

import {
	arr,
	bool,
	checkValue,
	type EpochMs,
	epochPlus,
	int,
	NO_TIME,
	nul,
	oneOf,
	openObject,
	opt,
	type Schema,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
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
	// `.github` is one.
	if (!isWord(host) || !isWord(owner) || !isWord(name?.replace(/^\./, ""))) return undefined;
	return { host: host.toLowerCase(), owner, name: name!, ssh: how === "ssh" || how === "" };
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

/** The question for `count` branches, each with an answer of its own, `b0` on. */
function question(count: number): string {
	const all = Array.from({ length: count }, (_, at) => `b${at}`);
	const orderBy = "orderBy: { field: CREATED_AT, direction: DESC }";
	return `query($owner: String!, $name: String!, ${all.map((one) => `$${one}: String!`).join(", ")}) {
  repository(owner: $owner, name: $name) { nameWithOwner ...Pulls parent { ...Pulls } }
}
fragment Pulls on Repository {
  ${all.map((one) => `${one}: pullRequests(headRefName: $${one}, first: 10, ${orderBy}) { nodes { ...Pull } }`).join("\n  ")}
}
fragment Pull on PullRequest {
  number url title createdAt state isDraft mergeable reviewDecision isInMergeQueue
  autoMergeRequest { enabledAt }
  headRepository { nameWithOwner }
  statusCheckRollup {
    state
    contexts { checkRunCountsByState { state count } statusContextCountsByState { state count } }
  }
}`;
}

/** The command that asks about `branches`: one question for all there is to know. */
export function askFor({ host, owner, name }: Repository, branches: readonly string[]): readonly string[] {
	const names = branches.map((branch, at) => `b${at}=${branch}`);
	const fields = [`query=${question(branches.length)}`, `owner=${owner}`, `name=${name}`, ...names];
	return ["gh", "api", "graphql", "--hostname", host, ...fields.flatMap((field) => ["-f", field])];
}

/** What may be missing: GitHub leaves out what someone may not read. */
const maybe = <S extends Schema>(schema: S) => opt(union([schema, nul()]));
const Counts = maybe(arr(openObject({ state: str(), count: int() })));

/** What an answer has of a pull request, as far as it is read. Its address becomes a link, so it must be one. */
const Node = openObject({
	number: int(),
	url: str({ pattern: "^https://" }),
	title: str(),
	createdAt: str(),
	state: oneOf("OPEN", "MERGED", "CLOSED"),
	isDraft: maybe(bool()),
	mergeable: maybe(str()),
	reviewDecision: maybe(str()),
	isInMergeQueue: maybe(bool()),
	autoMergeRequest: maybe(openObject({})),
	headRepository: maybe(openObject({ nameWithOwner: str() })),
	statusCheckRollup: maybe(
		openObject({
			state: maybe(str()),
			contexts: maybe(openObject({ checkRunCountsByState: Counts, statusContextCountsByState: Counts })),
		}),
	),
});
type Node = Static<typeof Node>;

/**
 * The pull requests of the `count` branches asked about at `repository`, in their order, by what `gh` said: of each the
 * open one, else the newest; `null` for none. Only one from the repository asked about: anyone may name a branch of
 * their own copy the same. What GitHub refuses a part of is read as far as it goes. Throws what is in the way, in the
 * words the settings show (`WorkShown.gh`).
 */
export function pullsIn(ran: Ran, { owner, name }: Repository, count: number): readonly (Pull | null)[] {
	const trouble = troubleIn(ran);
	const found = trouble === "missing" ? undefined : answerIn(ran.out, count);
	if (found !== undefined) return found;
	if (trouble === "missing" || trouble === "signedOut") throw new Error(trouble);
	throw new Error(`${owner}/${name}: ${trouble || "GitHub's answer could not be understood"}`);
}

/** Whether `trouble` is over now that `repository` was heard of: it is another one's, else. */
export function isOver(trouble: string, { owner, name }: Repository): boolean {
	return trouble === "missing" || trouble === "signedOut" || trouble.startsWith(`${owner}/${name}: `);
}

/** What `pullsIn` gives; `undefined` for no answer, or half of one. */
function answerIn(said: string, count: number): readonly (Pull | null)[] | undefined {
	let repository: Record<string, unknown> | null | undefined;
	try {
		// Cast: each part is checked below.
		repository = (JSON.parse(said) as { data?: { repository?: Record<string, unknown> | null } } | null)?.data
			?.repository;
	} catch {}
	const own = repository?.nameWithOwner;
	if (repository === undefined || repository === null || typeof own !== "string") return undefined;
	const { parent } = repository;
	const found: (Pull | null)[] = [];
	for (let at = 0; at < count; at++) {
		const nodes = nodesOf(repository, at);
		if (nodes === undefined) return undefined;
		const all = [...nodes, ...((parent ? nodesOf(parent as Record<string, unknown>, at) : undefined) ?? [])];
		found.push(pullOf(all.filter((node) => isSame(node.headRepository?.nameWithOwner, own))));
	}
	return found;
}

/** The pull requests a repository has of branch `at`; `undefined` where one of them can't be read. */
function nodesOf(repository: Record<string, unknown>, at: number): readonly Node[] | undefined {
	const nodes = (repository[`b${at}`] as { readonly nodes?: unknown } | null | undefined)?.nodes;
	if (!Array.isArray(nodes) || nodes.some((node) => checkValue(Node, node) !== undefined)) return undefined;
	// Cast: checked above.
	return nodes as Node[];
}

/** The one of a branch's pull requests that counts. */
function pullOf(nodes: readonly Node[]): Pull | null {
	const newest = nodes.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
	const node = newest.find(({ state }) => state === "OPEN") ?? newest[0];
	if (node === undefined) return null;
	const { number, url, title } = node;
	const state = stateOf(node);
	return { number, url, title, state, failed: state === "failed" ? failedIn(node) : 0 };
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
	const { checkRunCountsByState, statusContextCountsByState } = statusCheckRollup?.contexts ?? {};
	const counts = [...(checkRunCountsByState ?? []), ...(statusContextCountsByState ?? [])];
	return Math.max(
		1,
		counts.reduce((sum, { state, count }) => sum + (FAILURES.has(state) ? count : 0), 0),
	);
}

/** How soon to ask again at the soonest and the latest, and which part of the time nothing happened. */
const ASK_MS = { soonest: 60_000, latest: 1_800_000 };
const QUIET_PART = 10;

/**
 * When to ask next about a pull request in `state` (none: there is none), whose thread said something `at` last: soon
 * while something goes on, else the longer nothing did the later; not at all where its thread is `resolved` without one.
 */
export function nextAsk(state: PullState | undefined, at: EpochMs, now: EpochMs, resolved = false): EpochMs {
	if (resolved && (state === undefined || state === "closed")) return NO_TIME;
	const goesOn = state === "running" || state === "landing";
	const quiet = Math.floor((now - at) / QUIET_PART);
	return epochPlus(now, goesOn ? ASK_MS.soonest : Math.min(Math.max(quiet, ASK_MS.soonest), ASK_MS.latest));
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
