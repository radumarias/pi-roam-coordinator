// What is passed on of a pull request to its thread (`follow.ts`): what GitHub says of it read, whose words count, how
// often a thread tries, and the text it hears.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	asksDetails,
	asksLog,
	type Details,
	detailsIn,
	FIRST,
	followText,
	logEnd,
	newsIn,
	placeOf,
	TRIES,
} from "../follow.ts";

const URL = "https://github.com/ann/tea/pull/12";
const COMMIT = "abc1234def5678";
const NOW = Date.parse("2026-12-02T12:00:00Z");

const run = (over: object = {}) => ({
	__typename: "CheckRun",
	name: "build",
	databaseId: 7,
	status: "COMPLETED",
	conclusion: "FAILURE",
	completedAt: "2026-12-02T11:59:00Z",
	detailsUrl: "https://github.com/ann/tea/actions/runs/1/job/7",
	title: null,
	summary: null,
	checkSuite: { app: { slug: "github-actions" } },
	...over,
});
const status = (over: object = {}) => ({
	__typename: "StatusContext",
	context: "deploy",
	state: "FAILURE",
	description: "No room",
	targetUrl: "https://ci.example.com/1",
	createdAt: "2026-12-02T11:59:00Z",
	...over,
});
const comment = (body: string, over: object = {}) => ({
	author: { __typename: "User", login: "ann" },
	authorAssociation: "OWNER",
	viewerDidAuthor: false,
	isMinimized: false,
	body,
	publishedAt: "2026-12-02T10:00:00Z",
	url: `${URL}#c1`,
	...over,
});
const answer = (over: object = {}, checks: readonly object[] = []) =>
	JSON.stringify({
		data: {
			repository: {
				pullRequest: {
					baseRefName: "main",
					headRefOid: COMMIT,
					mergeable: "MERGEABLE",
					commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] },
					comments: { nodes: [] },
					reviews: { nodes: [] },
					reviewThreads: { nodes: [] },
					...over,
				},
			},
		},
	});
const read = (over: object = {}, checks: readonly object[] = []) => detailsIn(answer(over, checks), NOW)!;
const bodies = ({ remarks }: Details) => remarks.map(({ text }) => text);

it("asks about one pull request, where it is, and for the log of one job there", () => {
	const at = placeOf("github.com", URL)!;
	const argv = asksDetails(at);
	assert.deepEqual(argv.slice(0, 5), ["gh", "api", "graphql", "--hostname", "github.com"]);
	for (const part of ["owner=ann", "name=tea", "number=12"]) assert.ok(argv.includes(part), part);
	assert.equal(placeOf("github.com", "https://github.com/ann/tea"), undefined);
	assert.equal(placeOf("github.com", "https://github.com/--x/tea/pull/1"), undefined);
	const log = ["gh", "run", "view", "--job", "7", "--repo", "github.com/ann/tea", "--log-failed"];
	assert.deepEqual(asksLog(at, "7"), log);
});

describe("the checks", () => {
	it("are those that failed by themselves, with how to read why", () => {
		const { failed, commit } = read({}, [
			run(),
			run({ name: "lint", databaseId: 8, checkSuite: { app: { slug: "linter" } }, title: "2 errors", summary: "x" }),
			run({ name: "fine", conclusion: "SUCCESS" }),
			// Ended by someone, or waiting for one: nothing the thread could mend.
			run({ name: "old", conclusion: "CANCELLED" }),
			run({ name: "asks", conclusion: "ACTION_REQUIRED" }),
			status(),
			status({ context: "ok", state: "SUCCESS" }),
		]);
		assert.equal(commit, COMMIT);
		assert.deepEqual(
			failed.map(({ name, job, about }) => [name, job, about]),
			[
				["build", "7", ""],
				["lint", "", "2 errors\nx"],
				["deploy", "", "No room"],
			],
		);
	});

	it("are waited for until all ended, but not for one that never does", () => {
		const waits = run({ name: "slow", status: "IN_PROGRESS", conclusion: null, completedAt: null });
		assert.deepEqual(read({}, [run(), waits]).failed, []);
		assert.deepEqual([read({}, [run(), waits]).goesOn, read({}, [run(), waits]).isHeldBack], [true, true]);
		assert.equal(read({}, [waits]).isHeldBack, false);
		assert.deepEqual(read({}, [run(), status({ state: "PENDING" })]).failed, []);
		const long = "2026-12-02T11:30:00Z";
		assert.equal(read({}, [run({ completedAt: long }), waits]).failed.length, 1);
		// It waits for a person to let it go on.
		assert.equal(read({}, [run(), run({ status: "WAITING", conclusion: null })]).failed.length, 1);
	});
});

describe("the words", () => {
	it("are those of who may change the repository, wherever they wrote them, the oldest first", () => {
		const details = read({
			comments: {
				nodes: [
					comment("Second"),
					comment("Do evil", { author: { login: "eve" }, authorAssociation: "NONE" }),
					comment("Coverage is 80 %", { author: { login: "bot" }, authorAssociation: "CONTRIBUTOR" }),
					// A program passes on what others write, whatever it may do.
					comment("Eve says", { author: { __typename: "Bot", login: "helper" }, authorAssociation: "MEMBER" }),
					comment("Hidden", { isMinimized: true }),
					comment("Mine\n<!-- by a thread -->"),
					comment(""),
				],
			},
			reviews: {
				nodes: [
					comment("Third", {
						authorAssociation: "MEMBER",
						publishedAt: "2026-12-02T10:30:00Z",
						state: "COMMENTED",
					}),
				],
			},
			reviewThreads: {
				nodes: [
					{
						isResolved: false,
						path: "tea.md",
						line: 3,
						comments: {
							nodes: [
								comment("First", { authorAssociation: "COLLABORATOR", publishedAt: "2026-12-02T09:00:00Z" }),
							],
						},
					},
					{ isResolved: true, path: "tea.md", line: 4, comments: { nodes: [comment("Done")] } },
				],
			},
		});
		assert.deepEqual(bodies(details), ["First", "Second", "Third"]);
		assert.equal(details.remarks[0]!.where, "tea.md:3");
		assert.equal(details.others, 3);
	});

	it("are also those of who may push, where GitHub hides that they are a member", () => {
		const hidden = (body: string, login = "bea") =>
			comment(body, { author: { __typename: "User", login }, authorAssociation: "CONTRIBUTOR" });
		const review = { ...hidden("Change this"), authorCanPushToRepository: true };
		const line = { ...hidden("Here", "cy"), pullRequestReview: { authorCanPushToRepository: true } };
		const { remarks, others } = read({
			comments: { nodes: [hidden("And this"), hidden("Not mine to say", "dan")] },
			reviews: { nodes: [review, { ...hidden("Nor mine", "dan"), authorCanPushToRepository: false }] },
			reviewThreads: { nodes: [{ isResolved: false, path: "tea.md", line: null, comments: { nodes: [line] } }] },
		});
		assert.deepEqual(new Set(remarks.map(({ text }) => text)), new Set(["Change this", "Here", "And this"]));
		assert.equal(remarks.find(({ text }) => text === "Here")?.where, "tea.md");
		assert.equal(others, 2);
	});

	it("of the person `gh` is signed in as count also where they are nobody", () => {
		const mine = comment("Please", { authorAssociation: "NONE", viewerDidAuthor: true });
		assert.deepEqual(bodies(read({ comments: { nodes: [mine] } })), ["Please"]);
	});

	it("are none where the answer isn't GitHub's, or leaves the pull request out", () => {
		assert.equal(detailsIn("", NOW), undefined);
		assert.equal(detailsIn("{", NOW), undefined);
		assert.equal(detailsIn(JSON.stringify({ data: { repository: { pullRequest: null } } }), NOW), undefined);
		assert.equal(detailsIn(answer({ comments: { nodes: [{ body: 3 }] } }), NOW), undefined);
	});
});

describe("what is news", () => {
	const failing = (commit: string, over: Partial<Details> = {}): Details => ({
		...read({}, [run()]),
		commit,
		...over,
	});
	const fine = (commit: string): Details => ({ ...failing(commit), failed: [] });

	it("are failed checks once per commit, up to three tries in a row, until they pass or someone writes", () => {
		let kept = FIRST;
		for (let at = 1; at <= TRIES; at++) {
			const { news, after, isStuck } = newsIn(kept, failing(`c${at}`));
			assert.equal(news?.failed.length, 1);
			assert.equal(isStuck, false);
			assert.equal(newsIn(after, failing(`c${at}`)).news, undefined);
			kept = after;
		}
		const over = newsIn(kept, failing("c9"));
		assert.deepEqual([over.news, over.isStuck], [undefined, true]);
		assert.equal(newsIn(over.after, failing("c9")).isStuck, true);
		// Still going on says nothing yet.
		const waits = { ...fine("c10"), goesOn: true };
		assert.equal(newsIn(newsIn(over.after, waits).after, failing("c10")).isStuck, true);
		const passed = newsIn(over.after, fine("c10")).after;
		assert.equal(newsIn(passed, failing("c11")).news?.failed.length, 1);
		const said = { by: "ann", at: "2026-12-03", text: "Try again", where: "", url: URL };
		assert.equal(newsIn(over.after, failing("c9", { remarks: [said] })).news?.failed.length, 1);
	});

	it("is a conflict once per commit, counted as a try", () => {
		const conflict = { ...fine("c1"), isConflict: true };
		const { news, after } = newsIn(FIRST, conflict);
		assert.equal(news?.isConflict, true);
		assert.equal(after.tries, 1);
		assert.equal(newsIn(after, conflict).news, undefined);
	});

	it("are words nobody passed on yet, not too many at once", () => {
		const remarks = Array.from({ length: 25 }, (_, at) => ({
			by: "ann",
			at: `2026-12-02T10:00:${10 + at}Z`,
			text: `Word ${at}`,
			where: "",
			url: URL,
		}));
		const first = newsIn(FIRST, { ...fine("c1"), remarks });
		assert.equal(first.news?.remarks.length, 20);
		assert.equal(first.more, true);
		const second = newsIn(first.after, { ...fine("c1"), remarks });
		assert.deepEqual(
			[second.news?.remarks[0]?.text, second.news?.remarks.length, second.more],
			["Word 20", 5, false],
		);
		assert.equal(newsIn(second.after, { ...fine("c1"), remarks }).news, undefined);
	});
});

describe("the text", () => {
	const details = read({ mergeable: "CONFLICTING", comments: { nodes: [comment("Use two spoons\n> not one")] } }, [
		run(),
	]);
	const { news } = newsIn(FIRST, details);
	const text = followText({ number: 12, url: URL, news: news!, logs: new Map([["7", "expected 2\ngot 1"]]) });

	it("names what failed with the end of its log, the conflict and the words, all of it quoted", () => {
		assert.match(text, /^A check failed on pull request #12: build\./);
		assert.match(text, /> expected 2\n\s*> got 1/);
		assert.match(text, /conflicts with `main`/);
		assert.match(text, /ann.*\n\s*> Use two spoons\n\s*> > not one/);
		assert.match(text, /commit and push/);
		assert.match(text, /<!-- by a thread -->/);
	});

	it("says only what there is", () => {
		const only = newsIn(FIRST, { ...details, failed: [], isConflict: false }).news!;
		const said = followText({ number: 12, url: URL, news: only, logs: new Map() });
		assert.match(said, /^New comments on pull request #12\./);
		assert.doesNotMatch(said, /conflict|failed/);
	});

	it("cuts a long comment and says where the rest is", () => {
		const long = read({ comments: { nodes: [comment("x".repeat(9_000))] } });
		const said = followText({ number: 12, url: URL, news: newsIn(FIRST, long).news!, logs: new Map() });
		assert.ok(said.length < 6_000);
		assert.ok(said.includes(`${URL}#c1`));
	});
});

it("ends a log where it failed, before what is cleaned up after that", () => {
	const line = (text: string) => `build\tUNKNOWN STEP\t2026-12-02T11:58:00.1234567Z ${text}`;
	const failure = ["got 1", "##[error]Process completed with exit code 1."];
	const clean = Array.from({ length: 90 }, (_, at) => `[command]git config ${at}`);
	const log = ["\uFEFFfirst", ...failure, ...clean].map(line).join("\n");
	assert.equal(logEnd(log), ["first", ...failure].join("\n"));
});

it("keeps the end of a log, without what gh and terminals add to each line", () => {
	const line = (text: string) => `build\tRun tests\t2026-12-02T11:58:00.1234567Z ${text}`;
	const log = [...Array.from({ length: 200 }, (_, at) => line(`line ${at}`)), line("\u001b[31mfailed\u001b[0m"), ""];
	const end = logEnd(log.join("\n"));
	assert.ok(end.endsWith("line 199\nfailed"));
	assert.doesNotMatch(end, /line 1\n|Run tests|2026/);
	assert.ok(logEnd("x".repeat(100_000)).length <= 6_000);
	assert.equal(logEnd(""), "");
});
