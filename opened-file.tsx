// A file people added, or a folder of theirs with what is in it, opened beside the chat (`OpenedFile`): shown by the Files
// plugin's own panes, looked at from the coordinator's session. What someone opens in a folder shows here, too.

import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { NotAvailable, useLinks, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FilePane, FilesPane } from "@earendil-works/pi-roam/v1/web/files";
import {
	type SessionPart,
	SessionParts,
	type SessionSide,
	SessionSideProvider,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import styles from "./app.module.css";
import { appRoute, type FileRoute, type Route } from "./route.ts";

/** The panes, by what they show. */
const PANES = { file: FilePane.part, folder: FilesPane.part } as const;
const KINDS = ["file", "folder"] as const;

/** What `shown` names, in `workspace`'s panel. */
export function OpenedFile({
	workspace,
	session,
	shown,
	route,
}: {
	readonly workspace: WorkspaceId;
	readonly session: SessionId;
	readonly shown: FileRoute;
	readonly route: Route;
}) {
	const links = useLinks();
	const parts = useRegistry(SessionParts);
	const side = useMemo<SessionSide>(
		() => ({
			area: `coordinator:${workspace}`,
			// Untyped, as it stands for each entry's own value; what isn't a file or folder has no place here.
			open: (entry: unknown, value?: unknown) => {
				// Cast: an entry's token, or the id of a thing.
				const { part } = entry as { readonly part?: string };
				const kind = KINDS.find((kind) => PANES[kind] === part);
				if (kind === undefined) return;
				const spot = paneOf(parts, kind)?.pieceOf(value) ?? [];
				const piece = appRoute.format({ kind, spot });
				links.open({ kind: "workspace", workspace }, { kind: "piece", piece });
			},
		}),
		[parts, links, workspace],
	);
	if (parts === undefined) return null;
	const Pane = paneOf(parts, shown.kind)?.component;
	if (Pane === undefined) return <NotAvailable />;
	const { kind } = shown;
	return (
		<SessionSideProvider value={side}>
			<div className={styles.hosted} data-coordinator-opened-file={kind}>
				<Pane
					conversation={ROOT_MAIN}
					onPiece={(spot, how) => (how === "push" ? route.go({ kind, spot }) : route.replace({ kind, spot }))}
					piece={shown.spot}
					session={session}
				/>
			</div>
		</SessionSideProvider>
	);
}

/** The pane that shows a `kind`. */
const paneOf = (parts: readonly SessionPart[] | undefined, kind: FileRoute["kind"]) =>
	parts?.filter((part) => part.slot === "side").find(({ part }) => part === PANES[kind]);
