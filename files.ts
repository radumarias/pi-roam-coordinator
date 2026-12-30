// The files and folders people add to a coordinated workspace, on the server (`file-store.ts`). Whoever holds Configure
// may, but only what they reach themselves on that machine, looked at from the coordinator's own session, from which the
// page opens them, too: all of it for who may use the machine, else what the session itself holds. What is kept is where
// the machine says it is, links followed; the file stays there, and nobody gets more access to it by this.

import {
	type Ctx,
	forbidden,
	invalid,
	lastName,
	type PiRoamPrincipal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { messages as filesMessages } from "@earendil-works/pi-roam/v1/files";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { placeReachNow, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { type AddFile, type DescribeFile, FILES_MAX } from "./contract.ts";
import { FileStore } from "./file-store.ts";
import { messages } from "./messages.ts";
import { type Acting, asPerson } from "./threads.ts";
import { reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

const ONLY_PEOPLE = "only people add files; keep a note instead";

/** Adds a file or folder (see `CoordinatorKind.addFile`). */
export function addFile(acting: Acting, opened: WorkspaceId, file: AddFile, ctx: Root): Promise<null> {
	const { coordinator, caller } = acting;
	const { machine } = file;
	return asPerson(
		acting,
		opened,
		ONLY_PEOPLE,
		async ({ session }, root) => {
			const reach = await placeReachNow(await root.get(Things, {}), { workspace: session, machine }, caller, root);
			if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
			const at = await reached(acting.keep(), session, machine, root);
			if (at === undefined)
				throw invalid("args", `coordinator: machine ${machine} can't be reached now`, {
					message: filesMessages.message("unreachable"),
				});
			const found = await at.env.fileInfo(await reachablePath(at, reach, session, file.path, root), root);
			if (!found.ok)
				throw invalid("args", `coordinator: ${found.error.message}`, {
					message: filesMessages.message("failed", found.error.message),
				});
			const { path } = found.value;
			// Each is one line of what the agents are told.
			if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(path))
				throw invalid("args", "coordinator: a file's name can't hold a line break", {
					message: messages.message("fileName"),
				});
			const kind = found.value.kind === "directory" ? "folder" : "file";
			const name = file.name?.trim() || lastName(path) || path;
			const added = await (await root.get(FileStore, {})).add({ coordinator, machine, path, kind, name }, root);
			if (added === "full")
				throw invalid("args", `coordinator: ${FILES_MAX} files are named, the most there may be`, {
					message: messages.message("filesFull", FILES_MAX),
				});
		},
		ctx,
	);
}

/** Says what a file is for (see `CoordinatorKind.describeFile`). */
export function describeFile(acting: Acting, opened: WorkspaceId, said: DescribeFile, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	return asPerson(
		acting,
		opened,
		ONLY_PEOPLE,
		async (_own, root) => {
			switch (await (await root.get(FileStore, {})).describe({ coordinator, ...said }, root)) {
				case "gone":
					throw gone();
				case "changed":
					throw invalid("args", "coordinator: someone else said what this file is for meanwhile", {
						message: messages.message("fileChanged"),
					});
				case "kept":
			}
		},
		ctx,
	);
}

/** Drops a file from the list (see `CoordinatorKind.dropFile`). */
export function dropFile(acting: Acting, opened: WorkspaceId, id: string, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	return asPerson(
		acting,
		opened,
		ONLY_PEOPLE,
		async (_own, root) => {
			if (!(await (await root.get(FileStore, {})).drop({ coordinator, id }, root))) throw gone();
		},
		ctx,
	);
}

/** The refusal where someone dropped the file. */
const gone = () =>
	invalid("args", "coordinator: there is no such file in the list", { message: messages.message("fileGone") });
