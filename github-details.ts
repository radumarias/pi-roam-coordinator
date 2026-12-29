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
import { graphql, maybe, OWN_MARK, type Repository, repositoryAt } from "./github.ts";

/** How long checks that failed wait for the others to end. */
const WAITS_MS = 15 * 60_000;

/**
 * A check that failed: `id` its number (`""`: it has none), `isJob` whether GitHub Actions ran it, which keeps its log;
 * `about` what else it says.
 */
export type Check = {
	readonly name: string;
	readonly url: string;
	readonly id: string;
	readonly isJob: boolean;
	readonly about: string;
};

/**
 * What someone wrote at a pull request; `where`: the line it is about (`""`: none); `may`: whether they may push there,
 * `null` where that is still to be asked.
 */
export type Remark = {
	readonly id: string;
	readonly by: string;
	readonly at: string;
	readonly text: string;
	readonly where: string;
	readonly url: string;
	readonly may: boolean | null;
};

/** A pull request; that it `merges` without a conflict, or not, GitHub finds out only a while after a push. */
export type Details = {
	readonly commit: string;
	readonly base: string;
	readonly isConflict: boolean;
	readonly merges: boolean;
	readonly remarks: readonly Remark[];
};

/**
 * A commit's checks, `any` where it has some: those that `failed`, none while others go on (`isHeldBack`) unless that
 * takes long; `passes`: all ended, and well.
 */
export type Checks = {
	readonly failed: readonly Check[];
	readonly isHeldBack: boolean;
	readonly passes: boolean;
	readonly any: boolean;
};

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
	`baseRefName headRefOid mergeable
    comments(last: 50) { nodes { ${WORDS} } }
    reviews(last: 30) { nodes { authorCanPushToRepository ${WORDS} } }
    reviewThreads(last: 50) { nodes { isResolved path line comments(last: 10) { nodes {
      pullRequestReview { authorCanPushToRepository } ${WORDS}
    } } } }`,
);
const CHECKS = pullRequest(
	", $endCursor: String",
	`commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        __typename
        ... on CheckRun {
          name databaseId status conclusion startedAt completedAt detailsUrl
          checkSuite { app { slug } workflowRun { event workflow { name } } }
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

/** The command that asks about a pull request, its checks left out. */
export const asksDetails = (place: Place) => asks(DETAILS, place);

/** Each check as a line, with the commit it is of. */
const EACH_CHECK =
	".data.repository.pullRequest.commits.nodes[0].commit | .oid as $commit | " +
	".statusCheckRollup.contexts.nodes[]? | . + { commit: $commit } | tojson";

/** The command that asks for the checks of a pull request's last commit, all pages of them. */
export const asksChecks = (place: Place) => [...asks(CHECKS, place), "--paginate", "--jq", EACH_CHECK];

/** The command that asks for what the failed steps of `job` said, one of a pull request's checks. */
export function asksLog({ host, owner, name }: Place, job: string): readonly string[] {
	return ["gh", "run", "view", "--job", job, "--repo", `${host}/${owner}/${name}`, "--log-failed"];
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

/** Whether someone may push by what was answered to `asksMay`. */
export const mayIn = (out: string) => ["admin", "write"].includes(out.trim());

const Pushes = { authorCanPushToRepository: maybe(bool()) };
const Words = openObject({
	id: str(),
	author: maybe(openObject({ __typename: maybe(str()), login: str() })),
	authorAssociation: str(),
	viewerDidAuthor: maybe(bool()),
	...Pushes,
	pullRequestReview: maybe(openObject(Pushes)),
	isMinimized: maybe(bool()),
	body: str(),
	publishedAt: maybe(str()),
	url: str(),
});
type Words = Static<typeof Words>;
const AllWords = openObject({ nodes: arr(Words) });
const Answer = openObject({
	data: openObject({
		repository: openObject({
			pullRequest: openObject({
				baseRefName: str(),
				headRefOid: str(),
				mergeable: str(),
				comments: AllWords,
				reviews: AllWords,
				reviewThreads: openObject({
					nodes: arr(openObject({ isResolved: bool(), path: str(), line: maybe(int()), comments: AllWords })),
				}),
			}),
		}),
	}),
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
	checkSuite: maybe(openObject({ app: maybe(openObject({ slug: str() })), workflowRun: maybe(Workflow) })),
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

/** What GitHub answered `asksDetails`; nothing where that isn't all there. */
export function detailsIn(out: string): Details | undefined {
	const pull = readAs(Answer, out)?.data.repository.pullRequest;
	if (pull === undefined) return undefined;
	const { comments, reviews, reviewThreads, headRefOid: commit, baseRefName: base, mergeable } = pull;
	const inThreads = reviewThreads.nodes.flatMap(({ isResolved, path, line, comments }) =>
		comments.nodes.map((one) => ({ ...one, isResolved, where: line ? `${path}:${line}` : path })),
	);
	const all = [
		...[...comments.nodes, ...reviews.nodes].map((one) => ({ ...one, isResolved: false, where: "" })),
		...inThreads,
	];
	// Said of reviews alone, it holds for what else they wrote.
	const pushers = new Map<string, boolean>();
	for (const { author, authorCanPushToRepository, pullRequestReview } of all) {
		const pushes = authorCanPushToRepository ?? pullRequestReview?.authorCanPushToRepository;
		if (author && typeof pushes === "boolean") pushers.set(author.login, pushes);
	}
	const isOpen = ({ body, isMinimized, isResolved, viewerDidAuthor }: (typeof all)[number]) =>
		body.trim() !== "" && isMinimized !== true && !isResolved && !(viewerDidAuthor && body.includes(OWN_MARK));
	const remarks = all
		.filter(isOpen)
		.map((one) => ({
			id: one.id,
			by: one.author?.login ?? "someone",
			at: one.publishedAt ?? "",
			text: one.body.trim(),
			where: one.where,
			url: one.url,
			may: mayPush(one, pushers),
		}))
		.toSorted((a, b) => a.at.localeCompare(b.at));
	return { commit, base, isConflict: mergeable === "CONFLICTING", merges: mergeable === "MERGEABLE", remarks };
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

/** What GitHub answered `asksChecks` of `commit`, at `now`; nothing where that can't be read. */
export function checksIn(out: string, commit: string, now: number): Checks | undefined {
	const all: Context[] = [];
	for (const line of out.split("\n").filter((one) => one.trim() !== "")) {
		const one = readAs(Context, line);
		if (one === undefined) return undefined;
		all.push(one);
	}
	const any = all.length > 0;
	// Pushed to since it was asked about: that is asked again.
	if (all.some((one) => one.commit !== commit)) return { failed: [], isHeldBack: true, passes: false, any };
	const newest = newestOf(all);
	const failed = newest.filter(hasFailed);
	const first = Math.min(...failed.map((one) => Date.parse(one.completedAt ?? one.createdAt ?? "") || now));
	const isHeldBack = failed.length > 0 && newest.some(isUnderWay) && now - first < WAITS_MS;
	return { failed: isHeldBack ? [] : failed.map(checkOf), isHeldBack, passes: any && newest.every(isFine), any };
}

/** The newest of each check: GitHub lists older runs on a commit, too. */
function newestOf(all: readonly Context[]): readonly Context[] {
	const newest = new Map<string, Context>();
	// One that didn't begin yet is the newest.
	const at = ({ startedAt, createdAt }: Context) => startedAt ?? createdAt ?? "9";
	for (const one of all) {
		const { app, workflowRun: run } = one.checkSuite ?? {};
		const key = JSON.stringify([one.__typename, one.name ?? one.context, app?.slug, run?.workflow?.name, run?.event]);
		const other = newest.get(key);
		if (other === undefined || at(one) >= at(other)) newest.set(key, one);
	}
	return [...newest.values()];
}

/** How a check stands: a status says so in one word, a run in one once it ended. */
const wordOf = ({ __typename: kind, status, conclusion, state }: Context) =>
	(kind === "CheckRun" ? conclusion || status : state) ?? "";

/** Whether a check failed by itself: one that was ended, or waits for a person, nobody mends in the code. */
const hasFailed = (one: Context) => ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ERROR"].includes(wordOf(one));

/** Whether a check is still to end by itself. */
const isUnderWay = (one: Context) =>
	["QUEUED", "IN_PROGRESS", "PENDING", "REQUESTED", "EXPECTED"].includes(wordOf(one));

const isFine = (one: Context) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(wordOf(one));

function checkOf({ name, context, detailsUrl, targetUrl, databaseId, checkSuite, description }: Context): Check {
	return {
		name: name ?? context ?? "a check",
		url: detailsUrl ?? targetUrl ?? "",
		id: databaseId ? `${databaseId}` : "",
		isJob: checkSuite?.app?.slug === "github-actions",
		about: description ?? "",
	};
}
