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
const branch = process.argv.find((one) => one.startsWith("branch="))?.slice(7);
appendFileSync(${JSON.stringify(ASKED)}, JSON.stringify(process.argv.slice(2).filter((one) => !one.startsWith("query="))) + "\\n");
const { signedOut, pulls } = JSON.parse(readFileSync(${JSON.stringify(ANSWERS)}, "utf8"));
if (signedOut) { console.error("To get started with GitHub CLI, please run:  gh auth login"); process.exit(4); }
const nodes = pulls[branch] ?? [];
console.log(JSON.stringify({ data: { repository: { nameWithOwner: "ann/tea", pullRequests: { nodes }, parent: null } } }));
`,
);
chmodSync(join(FOLDER, "bin", "gh"), 0o755);
process.env.PATH = `${join(FOLDER, "bin")}:${process.env.PATH}`;

/** What `gh` answers from now on: the pull requests of each branch, or that nobody is signed in. */
export function ghAnswers(pulls: Readonly<Record<string, readonly object[]>>, signedOut = false): void {
	writeFileSync(ANSWERS, JSON.stringify({ signedOut, pulls }));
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
		url: `https://github.com/ann/tea/pull/${number}`,
		title: "Green tea",
		createdAt: `2026-12-01T10:00:${number}Z`,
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
