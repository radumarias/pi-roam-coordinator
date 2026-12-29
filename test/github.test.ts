// What `gh` is asked of a thread's branch and what its answers say (`github.ts`): broken ones, too.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { askFor, hostIn, isGitHub, nextAsk, type Pull, pullsIn, pullText, repositoryAt, troubleIn } from "../github.ts";

const TEA = { host: "github.com", owner: "ann", name: "tea", ssh: false };

describe("the repository a remote names", () => {
	it("is read of every way GitHub writes one, with no password kept", () => {
		for (const url of [
			"https://github.com/ann/tea.git",
			"https://github.com/ann/tea",
			"https://ann:secret@github.com/ann/tea.git/",
			"git://github.com/ann/tea.git",
			"https://GitHub.com/ann/tea.git",
		])
			assert.deepEqual(repositoryAt(url), TEA, url);
		for (const url of [
			"git@github.com:ann/tea.git",
			"ssh://git@github.com/ann/tea.git",
			"ssh://git@github.com:22/ann/tea",
		])
			assert.deepEqual(repositoryAt(url), { ...TEA, ssh: true }, url);
		assert.deepEqual(repositoryAt("git@git.example.com:ann/tea.js"), {
			host: "git.example.com",
			owner: "ann",
			name: "tea.js",
			ssh: true,
		});
		assert.equal(repositoryAt("https://github.com/ann/.github.git")?.name, ".github");
	});

	it("is none for a folder, or what could be read as something else", () => {
		for (const url of [
			"/home/ann/tea.git",
			"../tea.git",
			"file:///home/ann/tea.git",
			"C:\\tea",
			"https://github.com/tea",
			"https://github.com/a/b/c",
			"git@github.com:-x/tea",
			"https://github.com/ann/..",
			"git@-host:ann/tea",
			"",
		])
			assert.equal(repositoryAt(url), undefined, url);
	});
});

it("knows a server as GitHub by its name, also behind a name of ssh's own", () => {
	for (const host of ["github.com", "github.example.com", "tea.ghe.com"]) assert.equal(isGitHub(host), true, host);
	for (const host of ["gitlab.com", "codeberg.org", "notgithub.com"]) assert.equal(isGitHub(host), false, host);
	assert.equal(hostIn("user git\nhostname github.com\nport 22\n"), "github.com");
	assert.equal(hostIn("hostname ssh.github.com\n"), "github.com");
	assert.equal(hostIn(""), undefined);
	// Its settings tell large letters from small; what they stand for is the same either way.
	assert.equal(repositoryAt("git@GitHub-Work:ann/tea.git")?.host, "GitHub-Work");
	assert.equal(repositoryAt("https://GitHub.com/ann/tea.git")?.host, "github.com");
	assert.equal(hostIn("hostname GitHub.com\n"), "github.com");
});

it("asks about branches in one question, their names never part of its own text", () => {
	const argv = askFor(TEA, ['thread/a"b', "thread/c"]);
	assert.deepEqual(argv.slice(0, 5), ["gh", "api", "graphql", "--hostname", "github.com"]);
	assert.ok(argv.includes('b0=thread/a"b') && argv.includes("b1=thread/c"));
	assert.ok(!argv.find((one) => one.startsWith("query="))!.includes("thread/"));
	// Text as it is: `-F` would read a file for `@…` and take a number for one.
	assert.ok(!argv.includes("-F"));
});

/** A pull request as GitHub answers it, all well and open unless `over` says otherwise. */
const node = (over: object = {}) => ({
	number: 12,
	url: "https://github.com/ann/tea/pull/12",
	title: "Green tea",
	createdAt: "2026-12-01T10:00:00Z",
	state: "OPEN",
	isDraft: false,
	mergeable: "MERGEABLE",
	reviewDecision: null,
	isInMergeQueue: false,
	autoMergeRequest: null,
	headRepository: { nameWithOwner: "ann/tea" },
	statusCheckRollup: null,
	...over,
});
const answer = (nodes: readonly object[], parent: readonly object[] | null = null) =>
	JSON.stringify({
		data: {
			repository: {
				nameWithOwner: "ann/tea",
				b0: { nodes },
				parent: parent === null ? null : { b0: { nodes: parent } },
			},
		},
	});
const said = (out: string, code = 0, err = "") => ({ code, out, err });
/** The pull request of the one branch asked about; `undefined` where that isn't told. */
const pullIn = (out: string): Pull | null | undefined => pullsIn(said(out), TEA, ["green"]).pulls.get("green");
const checks = (state: string, runs: readonly object[] = [], statuses: readonly object[] = []) => ({
	statusCheckRollup: { state, contexts: { checkRunCountsByState: runs, statusContextCountsByState: statuses } },
});
const stateOf = (over: object) => {
	const pull = pullIn(answer([node(over)]));
	return [pull?.state, pull?.failed];
};

describe("a branch's pull request", () => {
	it("says the one thing that matters most", () => {
		assert.deepEqual(stateOf({}), ["open", 0]);
		assert.deepEqual(stateOf(checks("SUCCESS")), ["open", 0]);
		assert.deepEqual(stateOf(checks("PENDING")), ["running", 0]);
		assert.deepEqual(stateOf(checks("EXPECTED")), ["running", 0]);
		const runs = [
			{ state: "FAILURE", count: 1 },
			{ state: "TIMED_OUT", count: 1 },
			{ state: "SUCCESS", count: 7 },
		];
		assert.deepEqual(stateOf(checks("FAILURE", runs, [{ state: "ERROR", count: 1 }])), ["failed", 3]);
		assert.deepEqual(stateOf(checks("ERROR")), ["failed", 1]);
		assert.deepEqual(stateOf({ reviewDecision: "CHANGES_REQUESTED", ...checks("PENDING") }), ["changes", 0]);
		assert.deepEqual(stateOf({ reviewDecision: "APPROVED" }), ["approved", 0]);
		assert.deepEqual(stateOf({ reviewDecision: "APPROVED", mergeable: "CONFLICTING" }), ["conflict", 0]);
		assert.deepEqual(stateOf({ isDraft: true, ...checks("PENDING") }), ["draft", 0]);
		assert.deepEqual(stateOf({ state: "MERGED", isDraft: true }), ["merged", 0]);
		assert.deepEqual(stateOf({ state: "CLOSED" }), ["closed", 0]);
	});

	it("lands in the merge queue, or by itself once nothing but time is in the way", () => {
		const auto = { autoMergeRequest: { enabledAt: "2026-12-01T10:00:00Z" } };
		assert.deepEqual(stateOf({ isInMergeQueue: true }), ["landing", 0]);
		assert.deepEqual(stateOf({ ...auto, reviewDecision: "APPROVED", ...checks("PENDING") }), ["landing", 0]);
		assert.deepEqual(stateOf(auto), ["landing", 0]);
		assert.deepEqual(stateOf({ ...auto, reviewDecision: "REVIEW_REQUIRED" }), ["open", 0]);
		assert.deepEqual(stateOf({ ...auto, ...checks("FAILURE") }), ["failed", 1]);
		assert.deepEqual(stateOf({ ...auto, mergeable: "CONFLICTING" }), ["conflict", 0]);
	});

	it("is the open one, else the newest, of the repository or the one it was forked from", () => {
		const old = node({ number: 3, state: "MERGED", createdAt: "2026-11-01T10:00:00Z" });
		const newer = node({ number: 4, state: "CLOSED", createdAt: "2026-11-02T10:00:00Z" });
		assert.equal(pullIn(answer([old, newer]))?.number, 4);
		assert.equal(pullIn(answer([newer], [node({ createdAt: "2026-10-01T10:00:00Z" })]))?.number, 12);
	});

	it("is never someone else's from a branch with the same name", () => {
		const theirs = { headRepository: { nameWithOwner: "eve/tea" }, state: "MERGED" };
		assert.equal(pullIn(answer([node(theirs), node({ headRepository: null })])), null);
		assert.equal(pullIn(answer([node({ headRepository: { nameWithOwner: "Ann/Tea" } })]))?.number, 12);
	});

	it("is told apart from the other branches' asked about with it", () => {
		const text = JSON.stringify({
			data: {
				repository: {
					nameWithOwner: "ann/tea",
					b0: { nodes: [node({ number: 3 })] },
					b1: { nodes: [] },
					b2: { nodes: [node({ number: 5, state: "MERGED" })] },
					parent: null,
				},
			},
		});
		const { pulls, trouble } = pullsIn(said(text), TEA, ["green", "black", "white", "mint"]);
		assert.deepEqual(
			[...pulls].map(([name, pull]) => [name, pull && [pull.number, pull.state]]),
			[
				["green", [3, "open"]],
				["black", null],
				["white", [5, "merged"]],
			],
		);
		// What isn't told of one says nothing against the others.
		assert.match(trouble, /^ann\/tea: GitHub's answer/);
	});

	it("is not taken for none where the repository it was forked from can't be read", () => {
		const refused = "gh: Something went wrong while executing your query";
		const partly = (nodes: readonly object[], parent: object | null, errors: readonly object[] = []) => {
			const repository = { nameWithOwner: "ann/tea", b0: { nodes }, parent };
			return pullsIn(said(JSON.stringify({ data: { repository }, errors }), 1, refused), TEA, ["green"]);
		};
		const away = [{ type: "FORBIDDEN", path: ["repository", "parent"] }];
		for (const heard of [partly([], { b0: null }), partly([], null, away)])
			assert.deepEqual([heard.pulls.has("green"), heard.trouble], [false, `ann/tea: ${refused}`]);
		assert.equal(partly([node()], null, away).pulls.get("green")?.number, 12);
		assert.equal(partly([], null).pulls.get("green"), null);
	});

	it("is read as far as GitHub tells of it: some may read it, but not its checks", () => {
		const refused = said(answer([node()]), 1, "gh: Resource not accessible by personal access token");
		const read = pullsIn(refused, TEA, ["green"]);
		assert.deepEqual([read.pulls.get("green")?.state, read.trouble], ["open", ""]);
		const none = said('{"data":{"repository":null}}', 1, "gh: Could not resolve to a Repository");
		const heard = (ran: typeof none) => [
			pullsIn(ran, TEA, ["green"]).pulls.size,
			pullsIn(ran, TEA, ["green"]).trouble,
		];
		assert.deepEqual(heard(none), [0, "ann/tea: gh: Could not resolve to a Repository"]);
		assert.deepEqual(heard(said("", 127)), [0, "missing"]);
	});

	it("is refused where the answer is broken, and none where there is none", () => {
		assert.equal(pullIn(answer([])), null);
		for (const text of [
			"",
			"<html>",
			"null",
			"{}",
			'{"data":{"repository":null}}',
			answer([{ number: "12" }]),
			answer([node({ url: "javascript:alert(1)" })]),
			answer([node({ state: "SOMETHING" })]),
		]) {
			const { pulls, trouble } = pullsIn(said(text), TEA, ["green"]);
			assert.deepEqual([pulls.size, /GitHub's answer/.test(trouble)], [0, true], text);
		}
	});
});

describe("when to ask next", () => {
	const NOW = epochOf(100_000_000);
	const after = (state: Pull["state"] | undefined, quiet = 3_600_000) =>
		nextAsk(state, epochOf(NOW - quiet), NOW) - NOW;

	it("is soon while something runs, else later the longer nothing happened", () => {
		for (const state of ["running", "landing"] as const) assert.equal(after(state, 36_000_000), 60_000);
		// Someone may open one by hand, or open a closed one again.
		for (const state of [
			"draft",
			"failed",
			"conflict",
			"changes",
			"approved",
			"open",
			"closed",
			"merged",
			undefined,
		] as const) {
			assert.equal(after(state), 360_000);
			assert.equal(after(state, 36_000_000), 1_800_000);
		}
	});

	it("is not once its thread is resolved without an open one", () => {
		for (const state of ["closed", "merged", undefined] as const)
			assert.equal(nextAsk(state, NOW, NOW, true), NO_TIME);
		assert.notEqual(nextAsk("open", NOW, NOW, true), NO_TIME);
	});

	it("is soon right after its thread did something: GitHub takes a moment to start checks and see conflicts", () => {
		for (const state of ["open", "approved", undefined] as const) assert.equal(after(state, 60_000), 60_000);
	});
});

it("tells what keeps `gh` from answering, a missing or signed out one apart", () => {
	assert.equal(troubleIn({ code: 0, out: "{}", err: "" }), "");
	assert.equal(troubleIn({ code: 127, out: "", err: "spawn gh ENOENT" }), "missing");
	assert.equal(
		troubleIn({ code: 4, out: "", err: "To get started with GitHub CLI, please run:  gh auth login" }),
		"signedOut",
	);
	assert.equal(troubleIn({ code: 1, out: "", err: "gh: Bad credentials (HTTP 401)\n" }), "signedOut");
	assert.equal(troubleIn({ code: 1, out: "", err: "\ngh: Something went wrong\nmore\n" }), "gh: Something went wrong");
	assert.equal(troubleIn({ code: -1, out: "", err: "" }), "gh did not answer");
});

it("has a thread open its pull request, as a draft where that is set, and merge none", () => {
	const text = (drafts: boolean, base: string, remote = "origin") => pullText({ drafts, base, remote });
	// So that it isn't told its own words as someone else's.
	assert.match(text(false, "main"), /<!-- by a thread -->/);
	assert.match(text(false, ""), /`git push -u origin HEAD`.*`gh pr create`/);
	assert.match(text(true, "develop", "up"), /`git push -u up HEAD`.*`gh pr create --draft --base develop`/);
	assert.match(text(false, "it's/$(new)"), /--base 'it'\\''s\/\$\(new\)'`/);
	assert.match(text(false, ""), /[Nn]ever merge/);
	// Without `gh` nothing leaves the machine that didn't before.
	assert.match(text(false, ""), /only where `gh auth status`/);
});
