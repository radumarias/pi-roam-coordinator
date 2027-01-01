// The Context tab: the files people added (`files-part.tsx`), and the documents, widgets and boards made in the workspace
// and its threads, the newest first, each a link opening it in the panel, and Add for someone who may make one; and what
// all that cost (`usage-part.tsx`).

import { Button, EmptyState } from "@earendil-works/elanor-react";
import type { SelectionRow, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	AddIcon,
	AddThing,
	ErrorLine,
	useAction,
	useKindIcon,
	useLinks,
	useMessages,
	useSelection,
	useSheet,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import styles from "./app.module.css";
import { Results } from "./contract.ts";
import { FilesPart } from "./files-part.tsx";
import { HoldState } from "./hold-state.tsx";
import { useMayMakeIn } from "./makes.ts";
import { messages } from "./messages.ts";
import type { CoordinatorHeld } from "./panel.tsx";
import { UsagePart } from "./usage-part.tsx";

/** The files people added and what was made in `workspace` and its threads (see the file's head). */
export function ContextTab({ workspace, held }: { readonly workspace: WorkspaceId; readonly held: CoordinatorHeld }) {
	return (
		<div className={styles.groups} data-coordinator-context="">
			<FilesPart configure={held.can.configure} session={held.data.session} workspace={workspace} />
			<MadePart workspace={workspace} />
			<UsagePart own={held.data.session} workspace={workspace} />
		</div>
	);
}

/** What was made there, the newest first, and Add. */
function MadePart({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const results = useSelection(Results, { workspace });
	const names = useTargetNames({
		workspaces: results.kind === "ready" ? results.rows.map(({ parent }) => parent) : [],
	});
	const action = useAction();
	if (results.kind !== "ready") return <HoldState hold={results} />;
	return (
		<>
			{results.rows.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Title level={3}>{t("noResults")}</EmptyState.Title>
							<EmptyState.Description>{t("noResultsText")}</EmptyState.Description>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : (
				<div className={styles.group}>
					<h3 className={styles.heading}>{t("made")}</h3>
					{results.rows.map((row) => (
						<ResultRow
							from={row.parent === workspace ? undefined : names.workspaces.get(row.parent)?.name}
							key={row.row}
							row={row}
						/>
					))}
				</div>
			)}
			{results.moreAfter ? (
				<Button
					hierarchy="tertiary"
					onClick={() => action.run((ctx) => results.more(ctx))}
					pending={action.pending}
				>
					{t("more")}
				</Button>
			) : null}
			<ErrorLine text={action.error} />
			<Add workspace={workspace} />
		</>
	);
}

/** One result: its kind's icon, its name, the thread it is from and when it was made. */
function ResultRow({ row, from }: { readonly row: SelectionRow<ThingId>; readonly from: string | undefined }) {
	const links = useLinks();
	const Icon = useKindIcon()(row.kind);
	return (
		<a
			className={styles.row}
			data-coordinator-result={row.row}
			href={links.href({ kind: "thing", workspace: row.parent, thing: row.row })}
		>
			<span className={styles.mark}>
				<Icon />
			</span>
			<span className={styles.words}>
				<span className={styles.name}>{row.name}</span>
				{from === undefined ? null : <span className={styles.line}>{from}</span>}
			</span>
			<TimeAgo at={row.touchedAt} className={styles.time} />
		</a>
	);
}

/** Add, for someone who may put something here. */
function Add({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	if (!useMayMakeIn(workspace, DocumentKind)) return null;
	return (
		<div className={styles.add}>
			<Button data-coordinator-add="" hierarchy="secondary" iconStart={<AddIcon />} onClick={() => sheet.open(ADD)}>
				{t("add")}
			</Button>
			{sheet.isOpen(ADD) ? (
				<AddThing onAdded={sheet.close} onClose={sheet.close} opens workspace={workspace} />
			) : null}
		</div>
	);
}

const ADD = "add";
