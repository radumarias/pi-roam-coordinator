// A stand-in for `gh` for the tests: a command on the PATH that notes what it is asked and answers what a test set for a
// branch. It is first on the PATH from this file's import on, before a server reads that.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PullState } from "../contract.ts";

const FOLDER = mkdtempSync(join(tmpdir(), "coordinator-gh-"));
const [ANSWERS, ASKED] = [join(FOLDER, "answers.json"), join(FOLDER, "asked.log")];

mkdirSync(join(FOLDER, "bin"));
writeFileSync(
	join(FOLDER, "bin", "gh"),
	`#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const given = (key) => process.argv.find((one) => one.startsWith(key + "="))?.slice(key.length + 1);
const branches = process.argv.flatMap((one) => /^b\\d+=(.*)$/.exec(one)?.slice(1) ?? []);
appendFileSync(${JSON.stringify(ASKED)}, JSON.stringify(process.argv.slice(2).filter((one) => !one.startsWith("query="))) + "\\n");
const { signedOut, unreadable, renamed, fails, lent, pulls } = JSON.parse(readFileSync(${JSON.stringify(ANSWERS)}, "utf8"));
if (signedOut) { console.error("To get started with GitHub CLI, please run:  gh auth login"); process.exit(4); }
const nowNamed = (name) => renamed[name] ?? name;
const of = process.argv.find((one) => one.startsWith("repos/"));
if (of !== undefined) {
	console.log(nowNamed(of.slice("repos/".length)));
	process.exit(0);
}
if (process.argv[2] === "repo") {
	const [, , , , asked, folder] = process.argv;
	const whole = "github.com/" + nowNamed(asked.replace("github.com/", ""));
	const from = lent[whole.replace("github.com/", "")];
	const args = ["clone", "--quiet", from ?? "https://" + whole + ".git", folder];
	const git = (...words) => require("node:child_process").spawnSync("git", words, { stdio: "ignore" }).status;
	const status = git(...args);
	if (from !== undefined) git("-C", folder, "remote", "set-url", "origin", "https://" + whole + ".git");
	if (fails !== "") { console.error(fails); process.exit(1); }
	if (status !== 0) console.error("GraphQL: Could not resolve to a Repository with the name '" + whole.replace(/^[^/]+[/]/, "") + "'. (repository)");
	process.exit(status === 0 ? 0 : 1);
}
const nameWithOwner = given("owner") + "/" + given("name");
if (unreadable.includes(nameWithOwner)) {
	console.log(JSON.stringify({ data: { repository: null } }));
	console.error("gh: Could not resolve to a Repository with the name '" + nameWithOwner + "'.");
	process.exit(1);
}
const found = Object.fromEntries(branches.map((branch, at) => ["b" + at, { nodes: pulls[branch] ?? [] }]));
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
		unreadable = [],
		renamed = {},
		fails = "",
		lent = {},
	}: {
		readonly signedOut?: boolean;
		readonly unreadable?: readonly string[];
		/** What GitHub calls a project by now, by a name it had. */
		readonly renamed?: Readonly<Record<string, string>>;
		/** What it says of any clone, after it was made. */
		readonly fails?: string;
		/** Private projects by where they are found with `gh`'s sign-in, which it lends git for the clone alone. */
		readonly lent?: Readonly<Record<string, string>>;
	} = {},
): void {
	writeFileSync(ANSWERS, JSON.stringify({ signedOut, unreadable, renamed, fails, lent, pulls }));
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
