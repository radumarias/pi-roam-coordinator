// The panel beside the chat (on a phone the screen under its tabs): the threads (`overview.tsx`) and what was made
// (`context.tsx`) as two tabs, and what they open in their place, each under a bar with its way back: a thread with its
// session's own header, a new thread's start, a document, a widget or whatever else the address names.

import { Button, IconButton, Tabs } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArrowBackIcon,
	ErrorLine,
	type Held,
	HostedView,
	type Target,
	useAction,
	useLinks,
	useLocate,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame, StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { type ReactNode, useMemo } from "react";
import styles from "./app.module.css";
import { ContextTab } from "./context.tsx";
import type { CoordinatorKind } from "./contract.ts";
import { useFiles } from "./files-part.tsx";
import { Branch } from "./folders.tsx";
import { isAnyAtWork } from "./groups.ts";
import { useMayMakeIn } from "./makes.ts";
import { messages } from "./messages.ts";
import { OpenedFile } from "./opened-file.tsx";
import { Overview } from "./overview.tsx";
import { PauseBar } from "./pause-bar.tsx";
import { ReadOnlyBar } from "./read-only-bar.tsx";
import { type AppRoute, appRoute, CHAT, type FileRoute, nameAt, type Route, type Shown } from "./route.ts";
import { ClosedThread } from "./slots.ts";
import { type ThreadActs, ThreadHead } from "./thread-head.tsx";
import type { ThreadsHeld } from "./threads-held.ts";

/** What the app reads of the Coordinator. */
export const COORDINATOR_READ = [
	"goal",
	"session",
	"threads",
	"folders",
	"pulls",
	"queue",
	"suggested",
	"advice",
	"letters",
	"readOnly",
	"limits",
	"paused",
] as const;

/** The Coordinator as the app holds it. */
export type CoordinatorHeld = Held<typeof CoordinatorKind.contract, typeof COORDINATOR_READ>;

/** What the panel takes. */
export type PanelProps = {
	readonly workspace: WorkspaceId;
	readonly held: CoordinatorHeld;
	readonly threads: ThreadsHeld;
	readonly shown: Shown;
	readonly route: Route;
};

/** The panel (see the file's head). */
export function Panel(props: PanelProps) {
	const { t } = useMessages(messages);
	const { workspace, held, shown, route } = props;
	const links = useLinks();
	switch (shown.kind) {
		case "chat":
		case "threads":
		case "context":
			return <Lists {...props} />;
		case "new":
			return (
				<Opened name={t("newThread")} to={THREADS} workspace={workspace}>
					<div className={styles.start}>
						<StartComposer
							onStarted={(session) => links.replace({ kind: "workspace", workspace: session })}
							place={workspace}
						/>
					</div>
				</Opened>
			);
		case "file":
		case "folder": {
			const { session } = held.data;
			return (
				<Opened name={<FileName spot={shown.spot} workspace={workspace} />} to={CONTEXT} workspace={workspace}>
					{session === null ? null : (
						<OpenedFile route={route} session={session} shown={shown} workspace={workspace} />
					)}
				</Opened>
			);
		}
		case "thread":
			return <OpenedThread {...props} session={shown.session} />;
		case "target":
			return (
				<Opened name={<TargetName target={shown.target} />} to={CONTEXT} workspace={workspace}>
					<div className={styles.hosted}>
						<HostedView
							onPiece={(piece, how) => (how === "push" ? route.go(CHAT, piece) : route.replace(CHAT, piece))}
							piece={route.inner}
							target={shown.target}
						/>
					</div>
				</Opened>
			);
	}
}

const THREADS: AppRoute = { kind: "threads" };
const CONTEXT: AppRoute = { kind: "context" };

/** The two lists: on a desktop under tabs of their own, on a phone under the screen's. */
function Lists({ workspace, held, threads, shown }: PanelProps) {
	const narrow = useNarrowViewport();
	const context = shown.kind === "context";
	const { paused, queue } = held.data;
	// Where nothing is at work there is nothing to pause.
	const isIdle = threads.kind !== "ready" || (threads.count === 0 && queue.rows.length === 0);
	const atWork = threads.kind === "ready" && isAnyAtWork(threads.groups);
	const list = context ? (
		<ContextTab held={held} workspace={workspace} />
	) : (
		<>
			{isIdle && !paused ? null : <PauseBar atWork={atWork} configure={held.can.configure} paused={paused} />}
			<Overview
				folders={held.data.folders.rows}
				queue={queue.rows}
				suggested={held.data.suggested}
				advice={held.data.advice}
				letters={held.data.letters}
				limits={held.data.limits}
				own={held.data.session}
				configure={held.can.configure}
				resolve={held.can.mark}
				threads={threads}
				workspace={workspace}
			/>
		</>
	);
	if (narrow) return list;
	const tab = context ? "context" : "threads";
	const waiting = threads.kind === "ready" ? threads.groups.get("waiting")!.length : 0;
	return (
		<Tabs.Root className={styles.panel} value={tab}>
			<PanelTabs tabs={DESKTOP_TABS} waiting={waiting} workspace={workspace} />
			<Tabs.Panel className={styles.body} value={tab}>
				{list}
			</Tabs.Panel>
		</Tabs.Root>
	);
}

const DESKTOP_TABS = ["threads", "context"] as const;

/** A tab: the chat (on a phone), the threads with how many wait for the reader, what was made. */
export type TabName = "chat" | "threads" | "context";

/** The tabs, each a step of its own, and New thread at their end for someone who may start one. */
export function PanelTabs({
	tabs,
	waiting,
	workspace,
}: {
	readonly tabs: readonly TabName[];
	readonly waiting: number;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const narrow = useNarrowViewport();
	const starts = useMayMakeIn(workspace, SessionWorkspace);
	const open = (route: AppRoute) =>
		links.open({ kind: "workspace", workspace }, { kind: "piece", piece: appRoute.format(route) });
	return (
		<div className={styles.tabs}>
			<Tabs.List>
				{tabs.map((tab) => (
					<Tabs.Tab data-coordinator-tab={tab} key={tab} onClick={() => open({ kind: tab })} value={tab}>
						{t(tab)}
						{tab === "threads" && waiting > 0 ? (
							<span
								aria-label={t("waitCount", waiting)}
								className={styles.badge}
								data-coordinator-waiting={waiting}
								role="img"
							>
								{waiting}
							</span>
						) : null}
					</Tabs.Tab>
				))}
				<Tabs.Indicator />
			</Tabs.List>
			{!starts ? null : narrow ? (
				<IconButton
					aria-label={t("newThread")}
					data-coordinator-new=""
					hierarchy="tertiary"
					onClick={() => open(NEW)}
				>
					<AddIcon />
				</IconButton>
			) : (
				<Button data-coordinator-new="" hierarchy="tertiary" iconStart={<AddIcon />} onClick={() => open(NEW)}>
					{t("newThread")}
				</Button>
			)}
		</div>
	);
}

const NEW: AppRoute = { kind: "new" };

/** What the file or folder at `spot` is called here. */
function FileName({ workspace, spot }: { readonly workspace: WorkspaceId; readonly spot: FileRoute["spot"] }) {
	const files = useFiles(workspace);
	return nameAt(files.kind === "ready" ? files.held.data.files : [], spot);
}

/** What one of the lists opened, under its bar: back to the list `to`, and its name. */
function Opened({
	workspace,
	to,
	name,
	children,
}: {
	readonly workspace: WorkspaceId;
	readonly to: AppRoute;
	readonly name: ReactNode;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	// Up to its list, in place: the entry below is the list where it was opened from there, and the browser's Back never
	// returns to what was left.
	const back = () => links.replace({ kind: "workspace", workspace }, { kind: "piece", piece: appRoute.format(to) });
	return (
		<div className={styles.panel}>
			<div className={styles.bar}>
				<IconButton aria-label={t("back")} data-coordinator-back="" hierarchy="tertiary" onClick={back}>
					<ArrowBackIcon />
				</IconButton>
				<span className={styles.barName}>{name}</span>
			</div>
			{children}
		</div>
	);
}

/** The name of what is opened, once known. */
function TargetName({ target }: { readonly target: Target }) {
	const located = useLocate(target);
	if (located.kind !== "ready") return null;
	return located.placement === "workspace" ? located.path.at(-1)?.name : located.row.name;
}

/**
 * A thread: its session as Coding shows it, its buttons in the session's own header (`thread-head.tsx`). The bar above
 * names the list it goes back to, not the thread, whose name that header has.
 */
function OpenedThread({ workspace, held, session }: PanelProps & { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const mark = held.can.mark;
	const action = useAction(held);
	const [, setClosed] = usePageSlot(ClosedThread, workspace);
	const resolved = held.data.threads.rows.some((note) => note.session === session && note.resolved);
	const { run, pending } = action;
	const acts = useMemo<ThreadActs>(
		() => ({
			resolve:
				mark === undefined
					? undefined
					: {
							resolved,
							pending,
							toggle: () => void run((ctx) => mark.setResolved({ thread: session, resolved: !resolved }, ctx)),
						},
			openInCoding: () => links.open({ kind: "workspace", workspace: session }, { kind: "app", app: CodingApp }),
			close: () => {
				setClosed(session);
				links.replace({ kind: "workspace", workspace }, { kind: "piece", piece: appRoute.format(THREADS) });
			},
		}),
		[mark, resolved, pending, run, session, links, setClosed, workspace],
	);
	return (
		<ThreadHead.Provider value={acts}>
			<div className={styles.frame} data-coordinator-thread={session}>
				<div className={styles.bar}>
					<Button
						aria-label={t("closeThread")}
						data-coordinator-back=""
						hierarchy="tertiary"
						iconStart={<ArrowBackIcon />}
						onClick={acts.close}
					>
						{t("threads")}
					</Button>
				</div>
				<ErrorLine text={action.error} />
				<Branch
					folders={held.data.folders.rows.filter((folder) => folder.session === session)}
					pulls={held.data.pulls.rows.filter((pull) => pull.session === session)}
				/>
				{held.data.readOnly.includes(session) ? <ReadOnlyBar mark={mark} thread={session} /> : null}
				<SessionFrame session={session} />
			</div>
		</ThreadHead.Provider>
	);
}
