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
	obj,
	oneOf,
	openObject,
	opt,
	type Schema,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { isOver, PullFacts, type PullState } from "./contract.ts";
import type { Ran } from "./git.ts";

/** A repository at a server; `ssh`: reached through it, so `host` may be a name of its settings, kept as written. */
export type Repository = {
	readonly host: string;
	readonly owner: string;
	readonly name: string;
	readonly ssh: boolean;
};

/** A branch's pull request, `state` the one thing about it that matters most (see `PullState`). */
export type Pull = Static<typeof Pull>;
const Pull = obj(PullFacts);

/**
 * One as GitHub answers it, with when it was opened and last changed, and its last commit (`""`: not told). `isKnown`: also
 * whether it conflicts, which GitHub takes a while to find out. `stands`: all that changes when
 * something happens there, as one text.
 */
export type Found = Pull & {
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly isKnown: boolean;
	readonly commit: string;
	readonly stands: string;
};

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
	const ssh = how === "ssh" || how === "";
	return { host: ssh ? host : host.toLowerCase(), owner, name: name!, ssh };
}

/** Whether `host` is GitHub, or a server of its kind by its name: nobody else's is asked about pull requests. */
export function isGitHub(host: string): boolean {
	return /^github\.|\.ghe\.com$/.test(host);
}

/**
 * Whether GitHub itself runs server `host`. Any other may only be named like one of its kind, and `gh` would give it the
 * sign-in in `GH_ENTERPRISE_TOKEN`, whosever it is.
 */
export function isGitHubs(host: string): boolean {
	return /^github\.com$|\.ghe\.com$/.test(host);
}

/** The host `ssh -G` says a name stands for. */
export function hostIn(said: string): string | undefined {
	// GitHub's own, for networks that let no other port through.
	return /^hostname (\S+)$/m
		.exec(said)?.[1]
		?.toLowerCase()
		.replace(/^ssh\.github\.com$/, "github.com");
}

/**
 * How many of a branch's pull requests are read: strangers' copies may have it, too. GitHub counts what is asked for,
 * not what there is, against what the person signed in may ask in an hour.
 */
const PULLS_MAX = 30;

/** The question for `count` branches, each with an answer of its own, `b0` on. */
function question(count: number): string {
	const all = Array.from({ length: count }, (_, at) => `b${at}`);
	const orderBy = "orderBy: { field: CREATED_AT, direction: DESC }";
	return `query($owner: String!, $name: String!, ${all.map((one) => `$${one}: String!`).join(", ")}) {
  repository(owner: $owner, name: $name) { nameWithOwner ...Pulls parent { ...Pulls } }
}
fragment Pulls on Repository {
  ${all.map((one) => `${one}: pullRequests(headRefName: $${one}, first: ${PULLS_MAX}, ${orderBy}) { nodes { ...Pull } }`).join("\n  ")}
}
fragment Pull on PullRequest {
  number url title createdAt updatedAt headRefOid state isDraft mergeable reviewDecision isInMergeQueue
  autoMergeRequest { enabledAt }
  headRepository { nameWithOwner }
  comments { totalCount }
  reviews { totalCount }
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
	return graphql(host, fields);
}

/** What a thread ends its own comments with, so they aren't passed on to it. */
export const OWN_MARK = "<!-- by a thread -->";

/** The command that asks `host` a question in GitHub's own language, `fields` its text and what is put in there. */
export function graphql(host: string, fields: readonly string[]): readonly string[] {
	return ["gh", "api", "graphql", "--hostname", host, ...fields.flatMap((field) => ["-f", field])];
}

/** The command that asks what a repository is called now: GitHub answers to the names it had, too. */
export function nameOf({ host, owner, name }: Repository): readonly string[] {
	return ["gh", "api", "--hostname", host, `repos/${owner}/${name}`, "--jq", ".full_name"];
}

/** What may be missing: GitHub leaves out what someone may not read. */
export const maybe = <S extends Schema>(schema: S) => opt(union([schema, nul()]));
const Counts = maybe(arr(openObject({ state: str(), count: int() })));

/** What an answer has of a pull request, as far as it is read. Its address becomes a link, so it must be one. */
const Node = openObject({
	number: int(),
	url: str({ pattern: "^https://" }),
	title: str(),
	createdAt: str(),
	updatedAt: maybe(str()),
	headRefOid: maybe(str()),
	state: oneOf("OPEN", "MERGED", "CLOSED"),
	isDraft: maybe(bool()),
	mergeable: maybe(str()),
	reviewDecision: maybe(str()),
	isInMergeQueue: maybe(bool()),
	autoMergeRequest: maybe(openObject({})),
	headRepository: maybe(openObject({ nameWithOwner: str() })),
	comments: maybe(openObject({ totalCount: int() })),
	reviews: maybe(openObject({ totalCount: int() })),
	statusCheckRollup: maybe(
		openObject({
			state: maybe(str()),
			contexts: maybe(openObject({ checkRunCountsByState: Counts, statusContextCountsByState: Counts })),
		}),
	),
});
type Node = Static<typeof Node>;

/** What was heard of a repository: a branch's pull request, `null` for none, and what is in the way of others' (`""`). */
export type Heard = { readonly pulls: ReadonlyMap<string, Found | null>; readonly trouble: string };

/**
 * The pull requests of the `branches` asked about at `repository`, by what `gh` said: of each the open one, else the
 * newest. Only one from the repository asked about: anyone may name a branch of their own copy the same. What GitHub
 * refuses a part of is read as far as it goes. `trouble` is in the words the settings show (`Coordinator.gh`).
 */
export function pullsIn(ran: Ran, { owner, name }: Repository, branches: readonly string[]): Heard {
	const trouble = troubleIn(ran);
	const pulls = new Map<string, Found | null>();
	for (const [at, pull] of answersIn(trouble === "missing" ? "" : ran.out, branches.length).entries())
		if (pull !== undefined) pulls.set(branches[at]!, pull);
	if (pulls.size === branches.length) return { pulls, trouble: "" };
	if (trouble === "missing" || trouble === "signedOut") return { pulls, trouble };
	return { pulls, trouble: `${owner}/${name}: ${trouble || "GitHub's answer could not be understood"}` };
}

/** Each branch's pull request in GitHub's answer; `undefined` for one it doesn't tell of. */
function answersIn(said: string, count: number): readonly (Found | null | undefined)[] {
	let answer: Partial<Answer> | null = null;
	try {
		// Cast: each part is checked below.
		answer = JSON.parse(said) as Partial<Answer> | null;
	} catch {}
	const repository = answer?.data?.repository;
	const own = repository?.nameWithOwner;
	if (!repository || typeof own !== "string") return [];
	const { parent } = repository;
	const { errors } = answer!;
	const isAway = Array.isArray(errors) && errors.some(({ path }) => Array.isArray(path) && path[1] === "parent");
	return Array.from({ length: count }, (_, at) => {
		const nodes = nodesOf(repository, at);
		if (nodes === undefined) return undefined;
		// It has none where it was forked from nothing.
		const more = parent ? nodesOf(parent, at) : isAway ? undefined : [];
		const found = pullOf(
			[...nodes, ...(more ?? [])].filter((node) => isSame(node.headRepository?.nameWithOwner, own)),
		);
		return found === null && more === undefined ? undefined : found;
	});
}

/** GitHub's answer, no part of it checked yet. */
type Answer = {
	readonly data: { readonly repository?: (Asked & { readonly parent?: Asked | null }) | null } | null;
	readonly errors: readonly { readonly path?: readonly unknown[] }[];
};
type Asked = Readonly<Record<string, unknown>>;

/** The pull requests a repository has of branch `at`; `undefined` where one of them can't be read. */
function nodesOf(repository: Asked, at: number): readonly Node[] | undefined {
	const nodes = (repository[`b${at}`] as { readonly nodes?: unknown } | null | undefined)?.nodes;
	if (!Array.isArray(nodes) || nodes.some((node) => checkValue(Node, node) !== undefined)) return undefined;
	// Cast: checked above.
	return nodes as Node[];
}

/** The one of a branch's pull requests that counts. */
function pullOf(nodes: readonly Node[]): Found | null {
	const newest = nodes.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
	const node = newest.find(({ state }) => state === "OPEN") ?? newest[0];
	if (node === undefined) return null;
	const { number, url, title, createdAt, headRefOid } = node;
	const state = stateOf(node);
	const failed = state === "failed" ? failedIn(node) : 0;
	const { updatedAt, comments, reviews, mergeable, statusCheckRollup } = node;
	const stands = JSON.stringify([
		headRefOid,
		updatedAt,
		comments?.totalCount,
		reviews?.totalCount,
		mergeable,
		statusCheckRollup,
	]);
	return {
		number,
		url,
		title,
		state,
		failed,
		createdAt,
		updatedAt: updatedAt ?? createdAt,
		isKnown: mergeable !== "UNKNOWN",
		commit: headRefOid ?? "",
		stands,
	};
}

/** What tells the project at GitHub that `repository` is from others, however people write it. */
export const projectKey = ({ host, owner, name }: Repository) => [host, owner, name].join("/").toLowerCase();

/** Whether two names of repositories are the same: GitHub doesn't tell large letters from small. */
export const isSame = (one: string | undefined, other: string) => one?.toLowerCase() === other.toLowerCase();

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
	if (resolved && (state === undefined || isOver(state))) return NO_TIME;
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

/** `word` as a command takes it. */
const inShell = (word: string) => (/^[\w./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/** Where a thread's pull request goes: to branch `base` there (`""`: the repository's default one), by `remote` here. */
type PullTo = { readonly drafts: boolean; readonly base: string; readonly remote: string };

/** What a thread reads of its pull request, as it follows `folderText`. */
export function pullText({ drafts, base, remote }: PullTo): string {
	const command = `gh pr create${drafts ? " --draft" : ""}${base === "" ? "" : ` --base ${inShell(base)}`}`;
	return (
		"\n- Unless your task says otherwise, end work that changes the repository with a pull request, but only where " +
		`\`gh auth status\` says that you are signed in: push your branch (\`git push -u ${inShell(remote)} HEAD\`) and open ` +
		`one with \`${command}\`, its text saying what changed and why. Told more later, push to the same branch while it ` +
		`is open. End a comment you write there with \`${OWN_MARK}\`, so it doesn't come back to you as someone's. Put its ` +
		"address in your report. Never merge it, unless a person says so: this thread is resolved by " +
		"itself once it is merged."
	);
}
