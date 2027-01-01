// A stand-in for `gh` for the tests: a command on the PATH that notes what it is asked and answers what a test set for a
// branch. It is first on the PATH from this file's import on, before a server reads that.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PullState } from "../contract.ts";

const FOLDER = mkdtempSync(join(tmpdir(), "coordinator-gh-"));
const [ANSWERS, ASKED] = [join(FOLDER, "answers.json"), join(FOLDER, "asked.log")];

mkdirSync(join(FOLDER, "bin"));
writeFileSync(
	join(FOLDER, "bin", "gh"),
	`#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const given = (key) => process.argv.find((one) => one.startsWith(key + "="))?.slice(key.length + 1);
const after = (option) => process.argv[process.argv.indexOf(option) + 1];
const branches = process.argv.flatMap((one) => /^b\\d+=(.*)$/.exec(one)?.slice(1) ?? []);
appendFileSync(${JSON.stringify(ASKED)}, JSON.stringify(process.argv.slice(2).filter((one) => !one.startsWith("query="))) + "\\n");
const { signedOut, signedInAt, unreadable, renamed, fails, fork, waitsFor, details, logs, mayPush, pulls } = JSON.parse(readFileSync(${JSON.stringify(ANSWERS)}, "utf8"));
if (signedOut) { console.error("To get started with GitHub CLI, please run:  gh auth login"); process.exit(4); }
if (process.argv[2] === "auth") {
	const host = process.argv.at(-1);
	// As where a second account's sign-in there ran out, or the server doesn't answer now.
	const known = host + "\\n  X Failed to log in to " + host + " account ann";
	console.error(signedInAt.includes(host) ? known : "You are not logged into any accounts on " + host);
	process.exit(1);
}
if (process.argv[2] === "run") {
	process.stdout.write(logs[after("--job")] ?? "");
	process.exit(0);
}
if (given("number") !== undefined) {
	const none = { nodes: [] };
	const { checks = [], threads = [], comments = none, reviews = none, ...found } = details[given("number")] ?? {};
	const asked = { reviewThreads: threads, comments: comments.nodes, reviews: reviews.nodes, commits: checks };
	const each = /\\{\\s*(reviewThreads|comments|reviews|commits)\\(/.exec(given("query").split("pullRequest(")[1]);
	if (each === null) console.log(JSON.stringify({ baseRefName: "main", headRefOid: "c1", mergeable: "MERGEABLE", commits: { nodes: [{ commit: { committedDate: new Date().toISOString() } }] }, ...found }));
	else for (const one of asked[each[1]]) console.log(JSON.stringify({ ...one, commit: found.headRefOid ?? "c1" }));
	process.exit(0);
}
const nowNamed = (name) => renamed[name] ?? name;
const of = process.argv.find((one) => one.startsWith("repos/"));
if (of?.endsWith("/permission")) {
	console.log(mayPush.includes(of.split("/").at(-2)) ? "write" : "read");
	process.exit(0);
}
if (of !== undefined) {
	console.log(nowNamed(of.slice("repos/".length)));
	process.exit(0);
}
if (process.argv[2] === "repo") {
	const [, , , , asked, folder, , ...more] = process.argv;
	while (waitsFor !== "" && !existsSync(waitsFor)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
	const host = asked.split("/")[0];
	const whole = host + "/" + nowNamed(asked.slice(host.length + 1));
	const args = ["clone", ...more, "https://" + whole + ".git", folder];
	const git = (...words) => require("node:child_process").spawnSync("git", words, { encoding: "utf8" });
	const { status, stderr } = git(...args);
	// As of a fork: what it was forked from.
	if (fork) git("-C", folder, "remote", "add", "upstream", "https://github.com/leo/tea.git");
	if (fails !== "") { console.error(fails); process.exit(1); }
	if (status !== 0) console.error(stderr.includes("filter") || stderr.includes("already exists") ? stderr : "GraphQL: Could not resolve to a Repository with the name '" + whole.replace(/^[^/]+[/]/, "") + "'. (repository)");
	process.exit(status === 0 ? 0 : 1);
}
const nameWithOwner = given("owner") + "/" + given("name");
if (unreadable.includes(nameWithOwner)) {
	console.log(JSON.stringify({ data: { repository: null } }));
	console.error("gh: Could not resolve to a Repository with the name '" + nameWithOwner + "'.");
	process.exit(1);
}
const found = Object.fromEntries(branches.map((branch, at) => ["b" + at, { nodes: pulls[nameWithOwner + ":" + branch] ?? pulls[branch] ?? [] }]));
console.log(JSON.stringify({ data: { repository: { nameWithOwner, ...found, parent: null } } }));
`,
);
chmodSync(join(FOLDER, "bin", "gh"), 0o755);
process.env.PATH = `${join(FOLDER, "bin")}:${process.env.PATH}`;

/** What `gh` answers from now on: the pull requests of each branch, or what is in its way. */
export function ghAnswers(
	pulls: Readonly<Record<string, readonly object[]>>,
	{
		signedOut = false,
		signedInAt = [],
		unreadable = [],
		renamed = {},
		fails = "",
		fork = true,
		waitsFor = "",
		details = {},
		logs = {},
		mayPush = [],
	}: {
		readonly signedOut?: boolean;
		/** The servers of GitHub's kind someone signed in to, besides its own; `gh` finds fault with one account there. */
		readonly signedInAt?: readonly string[];
		readonly unreadable?: readonly string[];
		/** What GitHub calls a project by now, by a name it had. */
		readonly renamed?: Readonly<Record<string, string>>;
		/** What it says of any clone, after it was made. */
		readonly fails?: string;
		/** Whether what it clones is a fork. */
		readonly fork?: boolean;
		/** A file there has to be before it clones anything. */
		readonly waitsFor?: string;
		/** What it says of a pull request in detail, by its number, over one all is well with; `checks` its checks, `threads` what was said of its lines. */
		readonly details?: Readonly<Record<number, object>>;
		/** What the failed steps of a job said, by its number. */
		readonly logs?: Readonly<Record<string, string>>;
		/** Who may push there, where it is asked that of someone. */
		readonly mayPush?: readonly string[];
	} = {},
): void {
	// Written whole beside it first: `gh` may be asked just now, and read half of it.
	writeFileSync(
		`${ANSWERS}.new`,
		JSON.stringify({
			signedOut,
			signedInAt,
			unreadable,
			renamed,
			fails,
			fork,
			waitsFor,
			details,
			logs,
			mayPush,
			pulls,
		}),
	);
	renameSync(`${ANSWERS}.new`, ANSWERS);
}

/** What `gh` was asked so far, its question's text left out. */
export function ghAsked(): readonly string[] {
	return existsSync(ASKED) ? readFileSync(ASKED, "utf8").trim().split("\n") : [];
}

/** A pull request as GitHub answers it. */
export function pullNode(state: PullState, number = 12, over: object = {}): object {
	const isOver = state === "merged" || state === "closed";
	return {
		number,
		headRefOid: "",
		url: `https://github.com/ann/tea/pull/${number}`,
		title: "Green tea",
		// After any thread of a test began.
		createdAt: `2099-12-01T10:00:${String(number).padStart(2, "0")}Z`,
		state: isOver ? state.toUpperCase() : "OPEN",
		isDraft: state === "draft",
		mergeable: "MERGEABLE",
		reviewDecision: null,
		isInMergeQueue: state === "landing",
		autoMergeRequest: null,
		headRepository: { nameWithOwner: "ann/tea" },
		statusCheckRollup: null,
		...over,
	};
}
