// What GitHub says of a thread's branch, asked through `gh`, which is signed in on the computer the work is on: the
// question, and what its answer means. Pure functions, apart from doing it (`pulls.ts`).

import { type EpochMs, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { ThreadPull } from "./contract.ts";
import type { Ran } from "./git.ts";

/** A repository at GitHub, or at a server of its kind. */
export type Repository = { readonly host: string; readonly owner: string; readonly name: string };

/** A branch's pull request, `state` the one thing about it that matters most (see `PullState`). */
export type Pull = Omit<ThreadPull, "session">;

/** The repository that a remote's `url` names; `undefined` for a folder, or anything GitHub doesn't write. */
export function repositoryAt(url: string): Repository | undefined {
	const at =
		/^(?:https?|ssh|git):\/\/(?:[^@/\s]*@)?([^@:/\s]+)(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url) ??
		/^(?:[^@/\s]+@)?([^@:/\s]{2,}):([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url);
	if (at === null) return undefined;
	const [host, owner, name] = [at[1]!, at[2]!, at[3]!];
	// Each goes to `gh` as a word of its own: none may look like an option.
	return [host, owner, name].every((word) => /^[\w][\w.-]*$/.test(word)) ? { host, owner, name } : undefined;
}

const QUESTION = `query($owner: String!, $name: String!, $branch: String!) {
  repository(owner: $owner, name: $name) { nameWithOwner ...Pulls parent { ...Pulls } }
}
fragment Pulls on Repository {
  pullRequests(headRefName: $branch, first: 10, orderBy: { field: CREATED_AT, direction: DESC }) {
    nodes {
      number url title createdAt state isDraft mergeable reviewDecision isInMergeQueue
      autoMergeRequest { enabledAt }
      headRepository { nameWithOwner }
      statusCheckRollup {
        state
        contexts { checkRunCountsByState { state count } statusContextCountsByState { state count } }
      }
    }
  }
}`;

/** The command that asks about `branch`: one question for all there is to know. */
export function askFor({ host, owner, name }: Repository, branch: string): readonly string[] {
	const fields = [`query=${QUESTION}`, `owner=${owner}`, `name=${name}`, `branch=${branch}`];
	return ["gh", "api", "graphql", "--hostname", host, ...fields.flatMap((field) => ["-f", field])];
}
