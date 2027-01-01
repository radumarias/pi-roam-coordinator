// What is asked of GitHub about one pull request in detail, and what its answers mean (`github-details.ts`): which checks
// failed, and whose words count.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	asksAbout,
	asksChecks,
	asksDetails,
	asksJobLog,
	asksLog,
	asksMay,
	asksWords,
	checksIn,
	checksSaid,
	detailsIn,
	mayIn,
	placeOf,
	type Remark,
	UNKNOWN,
} from "../github-details.ts";

const URL = "https://github.com/ann/tea/pull/12";
const COMMIT = "abc1234def5678";
const NOW = Date.parse("2026-12-02T12:00:00Z");

const run = (over: object = {}) => ({
	__typename: "CheckRun",
	name: "build",
	databaseId: 7,
	status: "COMPLETED",
	conclusion: "FAILURE",
	startedAt: "2026-12-02T11:50:00Z",
	completedAt: "2026-12-02T11:59:00Z",
	detailsUrl: "https://github.com/ann/tea/actions/runs/1/job/7",
	checkSuite: { id: "s0", app: { slug: "github-actions" }, workflowRun: { event: "push", workflow: { name: "CI" } } },
	commit: COMMIT,
	...over,
});
const status = (over: object = {}) => ({
	__typename: "StatusContext",
	context: "deploy",
	state: "FAILURE",
	description: "No room",
	targetUrl: "https://ci.example.com/1",
	createdAt: "2026-12-02T11:59:00Z",
	commit: COMMIT,
	...over,
});
const PUSHED = { commit: COMMIT, at: "2026-12-02T11:59:00Z" };
const checks = (...all: readonly object[]) => checksIn(lines(all), PUSHED, NOW)!;
let count = 0;
const comment = (body: string, over: object = {}) => ({
	id: `C${count++}`,
	author: { __typename: "User", login: "ann" },
	authorAssociation: "OWNER",
	viewerDidAuthor: false,
	isMinimized: false,
	body,
	publishedAt: "2026-12-02T10:00:00Z",
	url: `${URL}#c1`,
	isOwn: false,
	...over,
});
/** What is said of a line, as each comes by itself. */
const onLine = (path: string, line: number | null, body: string, over: object = {}) => ({
	...comment(body, over),
	path,
	line,
});
const lines = (all: readonly object[]) => all.map((one) => `${JSON.stringify(one)}\n`).join("");
type Nodes = { readonly nodes: readonly object[] };
const LAST = { nodes: [{ commit: { committedDate: "2026-12-02T11:59:00Z" } }] };
const answer = (over: object = {}) =>
	JSON.stringify({ baseRefName: "main", headRefOid: COMMIT, mergeable: "MERGEABLE", commits: LAST, ...over });
const read = (
	{ comments, reviews, ...over }: { readonly comments?: Nodes; readonly reviews?: Nodes; readonly mergeable?: string },
	threads: readonly object[] = [],
) => detailsIn(answer(over), lines([...(comments?.nodes ?? []), ...(reviews?.nodes ?? []), ...threads]))!;
const whose = (remarks: readonly Remark[]) => Object.fromEntries(remarks.map(({ text, may }) => [text, may]));

it("asks about one pull request, where it is, and for what one of its checks says", () => {
	const at = placeOf("github.com", URL)!;
	for (const argv of [asksDetails(at), ...asksWords(at), asksChecks(at)]) {
		assert.deepEqual(argv.slice(0, 5), ["gh", "api", "graphql", "--hostname", "github.com"]);
		for (const part of ["owner=ann", "name=tea", "number=12"]) assert.ok(argv.includes(part), part);
	}
	// All pages of them: a large project has hundreds.
	for (const argv of [...asksWords(at), asksChecks(at)]) assert.ok(argv.includes("--paginate"));
	assert.equal(placeOf("github.com", "https://github.com/ann/tea"), undefined);
	assert.equal(placeOf("github.com", "https://github.com/--x/tea/pull/1"), undefined);
	const log = ["gh", "run", "view", "--job", "7", "--repo", "github.com/ann/tea", "--log-failed"];
	assert.deepEqual(asksLog(at, "7"), log);
	assert.ok(asksJobLog(at, "7").includes("repos/ann/tea/actions/jobs/7/logs"));
	assert.ok(asksAbout(at, "7").includes("repos/ann/tea/check-runs/7"));
	assert.ok(asksMay(at, "bea")!.includes("repos/ann/tea/collaborators/bea/permission"));
	assert.equal(asksMay(at, "../bea"), undefined);
	const ran = (code: number, out: string, err = "") => ({ code, out, err });
	const said = ["admin\n", "write\n", "read\n", "none\n"].map((out) => mayIn(ran(0, out)));
	assert.deepEqual(said, [true, true, false, false]);
	// Of a project that isn't yours it isn't told; what went wrong for a moment is asked again.
	const refused = "gh: Must have push access to view collaborator permission. (HTTP 403)";
	assert.equal(mayIn(ran(1, `{"status":"403"}`, refused)), false);
	assert.equal(mayIn(ran(1, "", "gh: Not Found (HTTP 404)")), false);
	assert.equal(mayIn(ran(1, "", "gh: API rate limit exceeded (HTTP 403)")), undefined);
	assert.equal(mayIn(ran(-1, "")), undefined);
});

describe("the checks", () => {
	it("are those that failed by themselves, with how to read why", () => {
		const { failed, passes, any } = checks(
			run(),
			run({ name: "lint", databaseId: 8, checkSuite: { app: { slug: "linter" } } }),
			run({ name: "fine", conclusion: "SUCCESS" }),
			// Ended by someone, or waiting for one: nothing the thread could mend.
			run({ name: "old", conclusion: "CANCELLED" }),
			run({ name: "asks", conclusion: "ACTION_REQUIRED" }),
			status(),
			status({ context: "ok", state: "SUCCESS" }),
		);
		assert.deepEqual([passes, any], [false, true]);
		assert.deepEqual(
			failed.map(({ name, id, isJob, about }) => [name, id, isJob, about]),
			[
				["build", "7", true, ""],
				["lint", "8", false, ""],
				["deploy", "", false, "No room"],
			],
		);
	});

	it("are waited for until all ended, but not for one that never does", () => {
		const waits = run({ name: "slow", status: "IN_PROGRESS", conclusion: null, completedAt: null });
		assert.deepEqual(checks(run(), waits), { ...UNKNOWN, isHeldBack: true });
		assert.equal(checks(waits).isHeldBack, false);
		assert.deepEqual(checks(run(), status({ state: "PENDING" })).failed, []);
		assert.equal(checks(run({ completedAt: "2026-12-02T11:30:00Z" }), waits).failed.length, 1);
		// It waits for a person to let it go on.
		assert.equal(checks(run(), run({ name: "asks", status: "WAITING", conclusion: null })).failed.length, 1);
	});

	it("pass once all of them ended well, and only then", () => {
		const fine = run({ conclusion: "SUCCESS" });
		const skipped = run({ name: "skipped", conclusion: "SKIPPED" });
		assert.equal(checks(fine, skipped, status({ state: "SUCCESS" })).passes, true);
		assert.equal(checks(fine, run({ name: "old", conclusion: "CANCELLED" })).passes, false);
		// One that waits for a person says nothing of the code.
		const asks = run({ name: "asks", status: "WAITING", conclusion: null });
		assert.equal(checks(fine, asks, run({ name: "asks 2", conclusion: "ACTION_REQUIRED" })).passes, true);
		assert.equal(checks(asks).passes, false);
		// Nor does it keep the others from having ended.
		const long = "2026-12-02T10:00:00Z";
		assert.equal(checks(run({ conclusion: "SUCCESS", startedAt: long, completedAt: long }), asks).isLong, true);
		assert.equal(checks(fine).isLong, false);
		assert.equal(checks(run({ conclusion: "SUCCESS", completedAt: "2026-12-02T11:30:00Z" })).isLong, true);
		assert.equal(checks(fine, run({ name: "slow", status: "QUEUED", conclusion: null })).passes, false);
		assert.deepEqual(checks(), { ...UNKNOWN, any: false });
	});

	it("count by their newest run on the commit alone", () => {
		const again = run({
			databaseId: 9,
			conclusion: "SUCCESS",
			startedAt: "2026-12-02T11:55:00Z",
			checkSuite: { ...run().checkSuite, id: "s9" },
		});
		for (const both of [
			[run(), again],
			[again, run()],
		])
			assert.deepEqual([checks(...both).failed, checks(...both).passes], [[], true]);
		// As are two of one run that have the same name.
		const suite = { id: "s1", app: { slug: "github-actions" } };
		const [linux, windows] = [run({ checkSuite: suite }), { ...again, checkSuite: suite }];
		assert.deepEqual([checks(linux, windows).failed.length, checks(linux, windows).passes], [1, false]);
		// But not one that was run again in it, as GitHub does the failed ones of a run.
		const later = { ...linux, databaseId: 10, conclusion: "SUCCESS", startedAt: "2026-12-02T11:59:00Z" };
		assert.equal(checks(linux, { ...later, completedAt: "2026-12-02T11:59:30Z" }).passes, true);
		assert.equal(checks(linux, { ...later, conclusion: "SKIPPED" }).failed.length, 1);
		// Of the same name in another workflow it is another one.
		const other = run({
			checkSuite: { app: { slug: "github-actions" }, workflowRun: { event: "push", workflow: { name: "X" } } },
		});
		const both = checks(run(), other);
		assert.equal(checks(again, other).failed.length, 1);
		assert.equal(new Set(both.failed.map(({ key }) => key)).size, 2);
		assert.deepEqual(checks(again, other).fine, [checks(run()).failed[0]!.key]);
		// Pushed to between the questions: nothing is known of these.
		assert.deepEqual(checks(run({ commit: "c9" })), { ...UNKNOWN, isHeldBack: true });
	});

	it("are unknown where who asks may not read them, and nothing where an answer can't be read", () => {
		const ran = (code: number, err: string) => ({ code, out: "", err });
		const refused = "gh: Resource not accessible by personal access token";
		assert.deepEqual(checksSaid(ran(1, refused), PUSHED, NOW), { ...UNKNOWN, any: false });
		assert.equal(checksSaid(ran(1, "gh: HTTP 502"), PUSHED, NOW), undefined);
		assert.equal(checksSaid(ran(0, ""), PUSHED, NOW)?.any, false);
		// None began: after a while none will.
		assert.equal(checksSaid(ran(0, ""), PUSHED, NOW)?.isLong, false);
		assert.equal(checksSaid(ran(0, ""), { ...PUSHED, at: "2026-12-02T11:00:00Z" }, NOW)?.isLong, true);
		assert.equal(checksIn("{", PUSHED, NOW), undefined);
		assert.equal(checksIn(`{"__typename":"CheckRun","name":3}\n`, PUSHED, NOW), undefined);
	});
});

describe("the words", () => {
	const by = (login: string, authorAssociation: string, over: object = {}) => ({
		author: { __typename: "User", login },
		authorAssociation,
		...over,
	});

	it("are all that is open, wherever it was written, the oldest first", () => {
		const { remarks, commit, base } = read(
			{
				comments: {
					nodes: [
						comment("Second"),
						comment("Hidden", { isMinimized: true }),
						comment("Mine", { viewerDidAuthor: true, isOwn: true }),
						comment(""),
					],
				},
				reviews: {
					nodes: [
						comment("Third", { publishedAt: "2026-12-02T10:30:00Z" }),
						// Still being written.
						comment("Draft", { viewerDidAuthor: true, publishedAt: null }),
					],
				},
			},
			[
				onLine("tea.md", 3, "First", { publishedAt: "2026-12-02T09:00:00Z" }),
				onLine("all.md", null, "Fourth", { publishedAt: "2026-12-02T11:00:00Z" }),
			],
		);
		assert.deepEqual([commit, base], [COMMIT, "main"]);
		assert.deepEqual(
			remarks.map(({ text, where }) => [text, where]),
			[
				["First", "tea.md:3"],
				["Second", ""],
				["Third", ""],
				["Fourth", "all.md"],
			],
		);
	});

	it("count by who may push, which GitHub is asked where its answer leaves that open", () => {
		const { remarks } = read(
			{
				comments: {
					nodes: [
						comment("owner"),
						comment("member", by("bea", "MEMBER")),
						comment("contributor", by("cy", "CONTRIBUTOR")),
						comment("stranger", by("eve", "NONE")),
						comment("me", by("me", "NONE", { viewerDidAuthor: true })),
						// A program passes on what others write, whatever it may do.
						comment("bot", { ...by("helper", "MEMBER"), author: { __typename: "Bot", login: "helper" } }),
						// Told of in their reviews, also in one without words.
						comment("reads", by("rae", "MEMBER")),
						comment("pushes", by("pat", "CONTRIBUTOR")),
						comment("also", by("lou", "CONTRIBUTOR")),
					],
				},
				reviews: {
					nodes: [
						comment("", by("pat", "CONTRIBUTOR", { authorCanPushToRepository: true })),
						comment("", by("rae", "MEMBER", { authorCanPushToRepository: false })),
					],
				},
			},
			[
				onLine(
					"tea.md",
					1,
					"",
					by("lou", "CONTRIBUTOR", { pullRequestReview: { authorCanPushToRepository: true } }),
				),
			],
		);
		assert.deepEqual(whose(remarks), {
			owner: true,
			member: null,
			contributor: null,
			stranger: false,
			me: true,
			bot: false,
			reads: false,
			pushes: true,
			also: true,
		});
	});

	it("are none where the answer isn't GitHub's, or leaves the pull request out", () => {
		assert.equal(detailsIn("", ""), undefined);
		assert.equal(detailsIn("{", ""), undefined);
		assert.equal(detailsIn("null", ""), undefined);
		assert.equal(detailsIn(answer(), lines([comment("Fine"), { body: 3 }])), undefined);
		assert.equal(detailsIn(answer(), "{}\n"), undefined);
	});
});

it("knows a conflict, and that there is none, from GitHub not having looked yet", () => {
	const both = (mergeable: string) => [read({ mergeable }).isConflict, read({ mergeable }).merges];
	assert.deepEqual(both("CONFLICTING"), [true, false]);
	assert.deepEqual(both("MERGEABLE"), [false, true]);
	assert.deepEqual(both("UNKNOWN"), [false, false]);
});
