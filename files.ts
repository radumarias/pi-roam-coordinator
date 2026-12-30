// The files and folders people add to a coordinated workspace, on the server (`file-store.ts`). Whoever holds Configure
// may, but only what they reach themselves on that machine, looked at from the coordinator's own session, from which the
// page opens them, too: all of it for who may use the machine, else what the session itself holds. What is kept is where
// the machine says it is, links followed; the file stays there, and nobody gets more access to it by this.

import { type Ctx, forbidden, invalid, lastName, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { placeReachNow, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { type AddFile, type DescribeFile, FILES_MAX } from "./contract.ts";
import { FileStore } from "./file-store.ts";
import { nameOf } from "./memory-store.ts";
import { messages } from "./messages.ts";
import { ownOf } from "./standing.ts";
import type { Acting } from "./threads.ts";
import { reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Adds a file or folder (see `CoordinatorKind.addFile`). */
export function addFile(acting: Acting, { machine, path, name }: AddFile, ctx: Root): Promise<null> {
	const { coordinator, caller } = acting;
	return byPerson(
		acting,
		async (root) => {
			const { session } = await ownOf(acting, root);
			const reach = await placeReachNow(await root.get(Things, {}), { workspace: session, machine }, caller, root);
			if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
			const at = await reached(acting.keep(), session, machine, root);
			if (at === undefined)
				throw invalid("args", `coordinator: machine ${machine} can't be reached now`, {
					message: messages.message("fileAway"),
				});
			const found = await at.env.fileInfo(await reachablePath(at, reach, session, path, root), root);
			if (!found.ok) throw missing(path);
			const { path: placed, kind } = found.value;
			// Each is one line of what the agents are told.
			if (/\p{Cc}/u.test(placed))
				throw invalid("args", "coordinator: a file's name can't hold a line break", {
					message: messages.message("fileName"),
				});
			const file = { machine, path: placed, kind: kind === "directory" ? "folder" : "file" } as const;
			const called = nameOf(name ?? lastName(placed)) || placed;
			const added = await (await root.get(FileStore, {})).add({ coordinator, ...file, name: called }, root);
			if (added === "full")
				throw invalid("args", `coordinator: ${FILES_MAX} files are named, the most there may be`, {
					message: messages.message("filesFull", FILES_MAX),
				});
			return null;
		},
		ctx,
	);
}

/** Says what a file is for (see `CoordinatorKind.describeFile`). */
export function describeFile(acting: Acting, said: DescribeFile, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	return byPerson(
		acting,
		async (root) => {
			if (!(await (await root.get(FileStore, {})).describe({ coordinator, ...said }, root))) throw gone();
			return null;
		},
		ctx,
	);
}

/** Drops a file from the list (see `CoordinatorKind.dropFile`). */
export function dropFile(acting: Acting, id: string, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	return byPerson(
		acting,
		async (root) => {
			if (!(await (await root.get(FileStore, {})).drop({ coordinator, id }, root))) throw gone();
			return null;
		},
		ctx,
	);
}

/** Runs `act` as the server for a person; refused for an agent, which names files in a note. */
function byPerson(acting: Acting, act: (root: Root) => Promise<null>, ctx: Root): Promise<null> {
	if (acting.caller.kind !== "person") throw forbidden("coordinator: only people add files; keep a note instead");
	return acting.host().root(act, ctx);
}

const gone = () =>
	invalid("args", "coordinator: there is no such file in the list", { message: messages.message("fileGone") });

const missing = (path: string) =>
	invalid("args", `coordinator: nothing is at ${path}`, { message: messages.message("fileMissing") });
