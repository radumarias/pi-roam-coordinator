// What GitHub knows of one pull request in detail, for who follows it (`follow.ts`): the questions for `gh`, and what the
// answers mean. Pure, as `github.ts` is for all pull requests at once.
//
// Anyone may comment on a public repository, and a thread does as it is told: of each comment it is said whether its
// author may push there, as far as the answer tells; for the others there is a question of its own (`asksMay`).

import {
	arr,
	bool,
	checkValue,
	int,
	oneOf,
	openObject,
	type Schema,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import type { Ran } from "./git.ts";
import { graphql, maybe, OWN_MARK, type Repository, repositoryAt } from "./github.ts";

/** How long checks that failed wait for the others to end. */
const WAITS_MS = 15 * 60_000;

/**
 * A check that failed: `key` tells it from others of its name, `id` its number (`""`: it has none), `isJob` whether GitHub
 * Actions ran it, which keeps its log; `about` what else it says.
 */
export type Check = {
	readonly key: string;
	readonly name: string;
	readonly url: string;
	readonly id: string;
	readonly isJob: boolean;
	readonly about: string;
};

/**
 * What someone wrote at a pull request; `where`: the line it is about (`""`: none); `may`: whether they may push there,
 * `null` where that is still to be asked; `isMine`: it was written with the sign-in `gh` has, as a thread's own words are.
 */
export type Remark = {
	readonly id: string;
	readonly by: string;
	readonly at: string;
	readonly text: string;
	readonly where: string;
	readonly url: string;
	readonly may: boolean | null;
	readonly isMine: boolean;
};

/** A pull request; that it `merges` without a conflict, or not, GitHub finds out only a while after a push. */
export type Details = {
	readonly commit: string;
	/** When that was made. */
	readonly at: string;
	readonly base: string;
	readonly isConflict: boolean;
	readonly merges: boolean;
	readonly remarks: readonly Remark[];
};

/**
 * A commit's checks, `any` where it has some: those that `failed`, none while others go on (`isHeldBack`) unless that
 * takes long; `passes`: all ended well, or wait for a person; `fine`: the keys of those that did;
 * `isLong`: the last ended, or the commit without any was made, a while ago, so no more are to be expected.
 */
export type Checks = {
	readonly failed: readonly Check[];
	readonly isHeldBack: boolean;
	readonly passes: boolean;
	readonly any: boolean;
	readonly fine: readonly string[];
	readonly isLong: boolean;
};

/** The checks of a commit nothing is known of. */
export const UNKNOWN: Checks = { failed: [], isHeldBack: false, passes: false, any: true, fine: [], isLong: false };

/** How much of a comment is read, which is more than is passed on. */
const BODY_MAX = 4_100;

const PAGE = /^(https:\/\/[^/]+\/[^/]+\/[^/]+)\/pull\/(\d+)$/;

/** A pull request by its number in a repository, as `gh` is asked for it. */
export type Place = Pick<Repository, "host" | "owner" | "name"> & { readonly number: string };

/** Where the pull request at `url` is, `gh` being asked at `host`; none for what is no pull request's address. */
export function placeOf(host: string, url: string): Place | undefined {
	const [, home, number] = PAGE.exec(url) ?? [];
	const repository = home === undefined ? undefined : repositoryAt(home);
	return repository === undefined ? undefined : { ...repository, host, number: number! };
}

const WORDS = "id author { __typename login } authorAssociation viewerDidAuthor isMinimized body publishedAt url";
const pullRequest = (given: string, asked: string) => `query($owner: String!, $name: String!, $number: Int!${given}) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    ${asked}
  } }
}`;
const DETAILS = pullRequest(
	"",
	"baseRefName headRefOid mergeable commits(last: 1) { nodes { commit { committedDate } } }",
);
/** What `of` a pull request, a page of `nodes` at a time. */
const paged = (of: string, nodes: string) =>
	pullRequest(
		", $endCursor: String",
		`${of}(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { ${nodes} } }`,
	);
const COMMENTS = paged("comments", WORDS);
const REVIEWS = paged("reviews", `authorCanPushToRepository ${WORDS}`);
const THREADS = paged(
	"reviewThreads",
	`isResolved path line
      comments(last: 20) { nodes { pullRequestReview { authorCanPushToRepository } ${WORDS} } }`,
);
const CHECKS = pullRequest(
	", $endCursor: String",
	`commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        __typename
        ... on CheckRun {
          name databaseId status conclusion startedAt completedAt detailsUrl
          checkSuite { id app { slug } workflowRun { event workflow { name } } }
        }
        ... on StatusContext { context state description targetUrl createdAt }
      }
    } } } } }`,
);

/** The command that asks `query` of a pull request. */
function asks(query: string, { host, owner, name, number }: Place): readonly string[] {
	// `-F`: as a number, which digits are.
	return [...graphql(host, [`query=${query}`, `owner=${owner}`, `name=${name}`]), "-F", `number=${number}`];
}

const PULL = ".data.repository.pullRequest";

/** The command that asks about a pull request, without its checks and what was written there. */
export const asksDetails = (place: Place) => [...asks(DETAILS, place), "--jq", `${PULL} | tojson`];

/** Cuts a comment, as tables of programs are long, and says first whether a thread wrote it. */
const CUT = `(.isOwn = (.body | contains(${JSON.stringify(OWN_MARK)})) | .body |= .[0:${BODY_MAX}])`;

/** Those of a pull request's lines that are open still, each with the line. */
const OPEN = "reviewThreads.nodes[] | select(.isResolved | not) | { path, line } as $at | .comments.nodes[] | . + $at";

/** The commands that ask for all that was written there, a comment a line: to it, in reviews and of its lines. */
export function asksWords(place: Place): readonly (readonly string[])[] {
	const all = [
		[COMMENTS, "comments.nodes[]"],
		[REVIEWS, "reviews.nodes[]"],
		[THREADS, OPEN],
	] as const;
	return all.map(([query, each]) => [
		...asks(query, place),
		"--paginate",
		"--jq",
		`${PULL}.${each} | ${CUT} | tojson`,
	]);
}

/** Each check as a line, with the commit it is of. */
const EACH_CHECK =
	`${PULL}.commits.nodes[0].commit | .oid as $commit | ` +
	".statusCheckRollup.contexts.nodes[]? | . + { commit: $commit } | tojson";

/** The command that asks for the checks of a pull request's last commit, all pages of them. */
export const asksChecks = (place: Place) => [...asks(CHECKS, place), "--paginate", "--jq", EACH_CHECK];

/** The command that asks for what the failed steps of `job` said, one of a pull request's checks. */
export function asksLog({ host, owner, name }: Place, job: string): readonly string[] {
	return ["gh", "run", "view", "--job", job, "--repo", `${host}/${owner}/${name}`, "--log-failed"];
}

/** The command that asks for all `job` said, while others of its run go on: only then does `gh run view` answer. */
export function asksJobLog({ host, owner, name }: Place, job: string): readonly string[] {
	return ["gh", "api", "--hostname", host, `repos/${owner}/${name}/actions/jobs/${job}/logs`];
}

/** The command that asks for what check `id` says of itself. */
export function asksAbout({ host, owner, name }: Place, id: string): readonly string[] {
	const words = '.output | [.title, .summary] | map(select(. != null)) | join("\\n")';
	return ["gh", "api", "--hostname", host, `repos/${owner}/${name}/check-runs/${id}`, "--jq", words];
}

/** The command that asks what `login` may do in a repository; none for what is no name there. */
export function asksMay({ host, owner, name }: Place, login: string): readonly string[] | undefined {
	if (!/^\w[\w-]*$/.test(login)) return undefined;
	const path = `repos/${owner}/${name}/collaborators/${login}/permission`;
	return ["gh", "api", "--hostname", host, path, "--jq", ".permission"];
}

/**
 * Whether someone may push by what was answered to `asksMay`: not where GitHub refuses to tell, as it does of what one
 * can't push to oneself; nothing where it couldn't be asked now.
 */
export function mayIn({ code, out, err }: Ran): boolean | undefined {
	if (code === 0) return ["admin", "write"].includes(out.trim());
	return /HTTP 40[34]/.test(err) && !/rate limit/i.test(err) ? false : undefined;
}

const Pushes = { authorCanPushToRepository: maybe(bool()) };
const WORD = {
	id: str(),
	author: maybe(openObject({ __typename: maybe(str()), login: str() })),
	authorAssociation: str(),
	viewerDidAuthor: maybe(bool()),
	...Pushes,
	pullRequestReview: maybe(openObject(Pushes)),
	isMinimized: maybe(bool()),
	body: str(),
	isOwn: bool(),
	publishedAt: maybe(str()),
	url: str(),
	path: maybe(str()),
	line: maybe(int()),
};
const Words = openObject(WORD);
type Words = Static<typeof Words>;
const Answer = openObject({
	baseRefName: str(),
	headRefOid: str(),
	mergeable: str(),
	commits: openObject({ nodes: arr(openObject({ commit: openObject({ committedDate: str() }) })) }),
});
const Workflow = openObject({ event: maybe(str()), workflow: maybe(openObject({ name: str() })) });
const Context = openObject({
	__typename: oneOf("CheckRun", "StatusContext"),
	commit: str(),
	name: maybe(str()),
	databaseId: maybe(int()),
	status: maybe(str()),
	conclusion: maybe(str()),
	startedAt: maybe(str()),
	completedAt: maybe(str()),
	detailsUrl: maybe(str()),
	checkSuite: maybe(
		openObject({ id: maybe(str()), app: maybe(openObject({ slug: str() })), workflowRun: maybe(Workflow) }),
	),
	context: maybe(str()),
	state: maybe(str()),
	description: maybe(str()),
	targetUrl: maybe(str()),
	createdAt: maybe(str()),
});
type Context = Static<typeof Context>;

/** `said` read as `schema`; nothing where it isn't that. */
function readAs<S extends Schema>(schema: S, said: string): Static<S> | undefined {
	try {
		const value: unknown = JSON.parse(said);
		// Cast: checked here.
		return checkValue(schema, value) === undefined ? (value as Static<S>) : undefined;
	} catch {
		return undefined;
	}
}

/** The lines of `out`, each read as `schema`; nothing where one isn't that. */
function linesAs<S extends Schema>(schema: S, out: string): readonly Static<S>[] | undefined {
	const lines = out.split("\n").filter((line) => line.trim() !== "");
	const all = lines.flatMap((line) => readAs(schema, line) ?? []);
	return all.length === lines.length ? all : undefined;
}

/** What GitHub answered `asksDetails`, and all that `asksWords` gave; nothing where that isn't all there. */
export function detailsIn(out: string, words: string): Details | undefined {
	const pull = readAs(Answer, out);
	const all = linesAs(Words, words);
	if (pull === undefined || all === undefined) return undefined;
	const { headRefOid: commit, baseRefName: base, mergeable, commits } = pull;
	const at = commits.nodes[0]?.commit.committedDate ?? "";
	// Said of reviews alone, it holds for what else they wrote.
	const pushers = new Map<string, boolean>();
	for (const { author, authorCanPushToRepository, pullRequestReview } of all) {
		const pushes = authorCanPushToRepository ?? pullRequestReview?.authorCanPushToRepository;
		if (author && typeof pushes === "boolean") pushers.set(author.login, pushes);
	}
	// Without a time it is no more than begun: its author alone sees it, and may change it still.
	const isOpen = ({ body, isMinimized, publishedAt, viewerDidAuthor, isOwn }: Words) =>
		body.trim() !== "" && isMinimized !== true && !!publishedAt && !(viewerDidAuthor && isOwn);
	const remarks = all
		.filter(isOpen)
		.map((one) => ({
			id: one.id,
			by: one.author?.login ?? "someone",
			at: one.publishedAt ?? "",
			text: one.body.trim(),
			where: !one.path ? "" : one.line ? `${one.path}:${one.line}` : one.path,
			url: one.url,
			may: mayPush(one, pushers),
			isMine: one.viewerDidAuthor === true,
		}))
		.toSorted((a, b) => a.at.localeCompare(b.at));
	return { commit, at, base, isConflict: mergeable === "CONFLICTING", merges: mergeable === "MERGEABLE", remarks };
}

/**
 * Whether who wrote something may push, `null` where the answer doesn't tell. A member may be one who only reads, and
 * GitHub calls one whose membership is hidden a contributor.
 */
function mayPush(one: Words, pushers: ReadonlyMap<string, boolean>): boolean | null {
	const { author, authorAssociation: is, viewerDidAuthor } = one;
	if (viewerDidAuthor === true) return true;
	// A program may pass on what anyone wrote.
	if (!author || author.__typename === "Bot") return false;
	if (is === "OWNER") return true;
	return pushers.get(author.login) ?? (["MEMBER", "COLLABORATOR", "CONTRIBUTOR"].includes(is) ? null : false);
}

type Pushed = Pick<Details, "commit" | "at">;

/** What came of `asksChecks` of what was `pushed`, at `now`: for who may not read them there are none. */
export function checksSaid({ code, out, err }: Ran, pushed: Pushed, now: number): Checks | undefined {
	if (code === 0) return checksIn(out, pushed, now);
	return /not accessible/i.test(err) ? checksIn("", pushed, now) : undefined;
}

/** What GitHub answered `asksChecks` of what was pushed, at `now`; nothing where that can't be read. */
export function checksIn(out: string, { commit, at }: Pushed, now: number): Checks | undefined {
	const all = linesAs(Context, out);
	if (all === undefined) return undefined;
	const any = all.length > 0;
	// Pushed to since it was asked about: that is asked again.
	if (all.some((one) => one.commit !== commit)) return { ...UNKNOWN, isHeldBack: true };
	const newest = newestOf(all);
	const failed = newest.filter(hasFailed);
	const fine = newest.filter(isFine).map(keyOf);
	const endOf = (one: Context) => Date.parse(one.completedAt ?? one.createdAt ?? "") || now;
	const first = Math.min(...failed.map(endOf));
	const ended = newest.filter((one) => !waitsForPerson(one)).map(endOf);
	const last = any ? Math.max(...ended) : Date.parse(at) || now;
	const isLong = !newest.some(isUnderWay) && now - last >= WAITS_MS;
	const isHeldBack = failed.length > 0 && newest.some(isUnderWay) && now - first < WAITS_MS;
	const passes = fine.length > 0 && newest.every((one) => isFine(one) || waitsForPerson(one));
	return { failed: isHeldBack ? [] : failed.map(checkOf), isHeldBack, passes, any, fine, isLong };
}

/** What tells a check from others of its name: who ran it, in which workflow, and what had it run. */
function keyOf({ __typename: kind, name, context, checkSuite }: Context): string {
	const { app, workflowRun: run } = checkSuite ?? {};
	return JSON.stringify([kind, name ?? context, app?.slug, run?.workflow?.name, run?.event]);
}

/** The newest run of each check: GitHub lists older ones on a commit, too. One run may have several of one name. */
function newestOf(all: readonly Context[]): readonly Context[] {
	// One that didn't begin yet is the newest.
	const at = ({ startedAt, createdAt }: Context) => startedAt ?? createdAt ?? "9";
	return [...Map.groupBy(all, keyOf).values()].flatMap((some) => {
		const newest = some.reduce((one, other) => (at(other) >= at(one) ? other : one));
		const run = newest.checkSuite?.id;
		if (!run) return [newest];
		const its = some.filter(({ checkSuite }) => checkSuite?.id === run);
		// Run again, which it is only once it ended, the one before counts no more.
		const isAgain = (one: Context) =>
			its.some(
				(other) => wordOf(other) !== "SKIPPED" && at(other) > at(one) && at(other) >= (one.completedAt ?? "z"),
			);
		return its.filter((one) => !isAgain(one));
	});
}

/** How a check stands: a status says so in one word, a run in one once it ended. */
const wordOf = ({ __typename: kind, status, conclusion, state }: Context) =>
	(kind === "CheckRun" ? conclusion || status : state) ?? "";

/** Whether a check failed by itself: one that was ended, or waits for a person, nobody mends in the code. */
const hasFailed = (one: Context) => ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ERROR"].includes(wordOf(one));

/** Whether a check is still to end by itself. */
const isUnderWay = (one: Context) =>
	["QUEUED", "IN_PROGRESS", "PENDING", "REQUESTED", "EXPECTED"].includes(wordOf(one));

/** Whether a check waits for a person to let it go on. */
const waitsForPerson = (one: Context) => ["WAITING", "ACTION_REQUIRED"].includes(wordOf(one));

const isFine = (one: Context) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(wordOf(one));

function checkOf(one: Context): Check {
	const { name, context, detailsUrl, targetUrl, databaseId, checkSuite, description } = one;
	return {
		key: keyOf(one),
		name: name ?? context ?? "a check",
		url: detailsUrl ?? targetUrl ?? "",
		id: databaseId ? `${databaseId}` : "",
		isJob: checkSuite?.app?.slug === "github-actions",
		about: description ?? "",
	};
}
