// The app at home: every coordinated workspace the reader sees, wherever it is, in one list: those with something
// waiting for them first, then the last active. A row says how many threads wait for the reader and how many work, and
// the place it is in where that isn't Pi itself. New makes one right below Pi, for someone who may.
//
// What waits comes from the reader's Inbox, one read for all rows. What works is each workspace's own sessions, held for
// the most recently active rows alone (`COUNTED`): work moves a workspace up the list, so further down none is going on.

import { Button, ButtonLink, Container, EmptyState } from "@earendil-works/elanor-react";
import { type RolePlaceRow, sessionOf, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	homePath,
	TitleRow,
	useHeldEach,
	useLinks,
	useMessages,
	useSheet,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import styles from "./app.module.css";
import { CoordinatedWorkspace } from "./contract.ts";
import { standsIn, useCoordinators, usePiToMakeIn } from "./coordinators.ts";
import { HoldState } from "./hold-state.tsx";
import { messages } from "./messages.ts";
import { StatusMark } from "./status-mark.tsx";
import { useWaiting } from "./waiting.ts";

/** How many rows, the last active ones, hold their sessions to count the working ones. */
const COUNTED = 20;

/** The list (see the file's head). */
export function CoordinatorsHome() {
	const { t } = useMessages(messages);
	const list = useCoordinators();
	const pi = usePiToMakeIn();
	const waiting = useWaitingByPlace();
	const sheet = useSheet();
	const rows = useMemo(() => (list.kind === "ready" ? sorted(list.rows, waiting) : []), [list, waiting]);
	const counted = useMemo(
		() =>
			new Set(
				[...rows]
					.sort(lastActive)
					.slice(0, COUNTED)
					.map(({ workspace }) => workspace),
			),
		[rows],
	);
	if (list.kind !== "ready") return <HoldState hold={list} />;
	return (
		<Container className={styles.page}>
			<div className={styles.home} data-coordinator-home="">
				<TitleRow
					actions={
						pi === undefined ? null : (
							<Button
								data-coordinator-make-new=""
								hierarchy="primary"
								iconStart={<AddIcon />}
								onClick={() => sheet.open(NEW)}
							>
								{t("newCoordinator")}
							</Button>
						)
					}
					level={2}
					name={t("coordinators")}
				/>
				{rows.length === 0 ? (
					<EmptyState.Root>
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={3}>{t("none")}</EmptyState.Title>
								<EmptyState.Description>
									{t(pi === undefined ? "noneShared" : "noneText")}
								</EmptyState.Description>
							</EmptyState.Copy>
							{pi === undefined ? (
								<EmptyState.Actions>
									<ButtonLink data-coordinator-to-coding="" href={homePath([], CodingApp)}>
										{t("openCoding")}
									</ButtonLink>
								</EmptyState.Actions>
							) : null}
						</EmptyState.Body>
					</EmptyState.Root>
				) : (
					<div className={styles.group}>
						{rows.map((row) => (
							<PlaceRow
								counted={counted.has(row.workspace)}
								key={row.workspace}
								row={row}
								waiting={waiting.get(row.workspace) ?? 0}
							/>
						))}
					</div>
				)}
			</div>
			{sheet.isOpen(NEW) && pi !== undefined ? (
				<AddThing
					onAdded={sheet.close}
					onClose={sheet.close}
					opens
					start={{ kind: CoordinatedWorkspace.name }}
					workspace={pi}
				/>
			) : null}
		</Container>
	);
}

const NEW = "new";

/** `rows` with those that have something waiting first, then the last active. */
function sorted(rows: readonly RolePlaceRow[], waiting: ReadonlyMap<WorkspaceId, number>): readonly RolePlaceRow[] {
	const waits = ({ workspace }: RolePlaceRow) => (waiting.has(workspace) ? 1 : 0);
	return [...rows].sort((a, b) => waits(b) - waits(a) || lastActive(a, b));
}

/** The last active first. */
function lastActive(a: RolePlaceRow, b: RolePlaceRow): number {
	return (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0);
}

/** How many threads wait for the reader in each place: the parents of the sessions that ask them something. */
function useWaitingByPlace(): ReadonlyMap<WorkspaceId, number> {
	const waiting = useWaiting();
	const sessions = useMemo(() => [...waiting.keys()].map((session) => ({ workspace: session })), [waiting]);
	const places = useHeldEach(Workspace, sessions, INFO);
	return useMemo(() => {
		const counts = new Map<WorkspaceId, number>();
		for (const place of places) {
			const parent = place.kind === "ready" ? place.held.data.info.parent : null;
			if (parent !== null) counts.set(parent, (counts.get(parent) ?? 0) + 1);
		}
		return counts;
	}, [places]);
}

const INFO = ["info"] as const;

/** One coordinated workspace. */
function PlaceRow({
	row,
	waiting,
	counted,
}: {
	readonly row: RolePlaceRow;
	readonly waiting: number;
	readonly counted: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const place = standsIn(row);
	return (
		<a
			className={styles.row}
			data-coordinator-place={row.workspace}
			href={links.href({ kind: "workspace", workspace: row.workspace })}
		>
			<span className={styles.words}>
				<span className={styles.name}>{row.name}</span>
				<span className={styles.line}>
					{place === undefined ? null : <span>{place}</span>}
					{waiting === 0 ? null : (
						<span className={styles.waits} data-coordinator-waits={waiting}>
							{t("waitCount", waiting)}
						</span>
					)}
					{counted ? <Working workspace={row.workspace} /> : null}
				</span>
			</span>
			{row.activity === undefined ? null : <TimeAgo at={row.activity.touchedAt} className={styles.time} />}
		</a>
	);
}

const SESSIONS = ["children", "activity"] as const;

/** How many of a workspace's threads work now; nothing while none does. */
function Working({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(workspace, SESSIONS);
	if (hold.kind !== "ready") return null;
	const { children, activity } = hold.held.data;
	// The coordinator's own session, which its summary names, is no thread.
	const own = activity.summary?.session;
	const working = children.rows.filter(
		(row) =>
			row.kind === SessionWorkspace.name &&
			row.presence.kind === "present" &&
			row.presence.attention === "working" &&
			sessionOf(row.workspace) !== own,
	).length;
	return working === 0 ? null : (
		<span className={styles.works} data-coordinator-works={working}>
			<StatusMark reason={undefined} status="working" /> {t("workCount", working)}
		</span>
	);
}
