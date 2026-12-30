// A coordinated workspace for someone in it: its title row (name, goal, Share, Set up), the chat with its coordinator
// and, beside it on a desktop, the panel (`panel.tsx`): Threads and Context, a thread, a new one's start, or what else
// the address names. On a phone Chat, Threads and Context are three tabs, and what one opens fills the screen. The
// Settings face of the workspace or of a thing in it shows in the app too, under its way back.

import { Button, IconButton, Tabs } from "@earendil-works/elanor-react";
import type { ViewId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionView } from "@earendil-works/pi-roam/v1/transcript";
import {
	Apps,
	ArrowBackIcon,
	CallSplitIcon,
	HostedView,
	homePath,
	ManageDialog,
	NotAvailable,
	PersonAddIcon,
	Settings,
	SettingsIcon,
	type Target,
	TitleRow,
	useLinks,
	useMessages,
	useNarrowViewport,
	useRegistry,
	useSheet,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useMemo } from "react";
import styles from "./app.module.css";
import { CoordinatorApp, type CoordinatorId, CoordinatorKind } from "./contract.ts";
import { useOwnCoordinator } from "./coordinators.ts";
import { HoldState } from "./hold-state.tsx";
import { messages } from "./messages.ts";
import { COORDINATOR_READ, type CoordinatorHeld, Panel, PanelTabs } from "./panel.tsx";
import { appRoute, CHAT, type Focus, type Route, type Shown, shownAt } from "./route.ts";
import { useThreads } from "./threads-held.ts";

/** What the screen takes: the workspace, what its address names (`focus`, `target`) and the app's piece. */
export type WorkspaceScreenProps = {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly focus: Focus;
	readonly target: Target | null;
	readonly route: Route;
};

/** The screen (see the file's head). */
export function WorkspaceScreen(props: WorkspaceScreenProps) {
	const { workspace, route, target } = props;
	const { things, coordinator } = useOwnCoordinator(workspace);
	const hold = useThing(CoordinatorKind, workspace, coordinator, COORDINATOR_READ);
	if (route.value.kind === "settings")
		return (
			<SettingsScreen name={props.name} target={target ?? { kind: "workspace", workspace }} workspace={workspace} />
		);
	if (things.kind !== "ready") return <HoldState hold={things} />;
	if (coordinator === undefined) return null;
	if (hold.kind !== "ready") return <HoldState hold={hold} />;
	return <Ready {...props} coordinator={coordinator} held={hold.held} />;
}

/** The screen once its Coordinator is held. */
function Ready({
	workspace,
	name,
	focus,
	route,
	held,
	coordinator,
}: WorkspaceScreenProps & { readonly held: CoordinatorHeld; readonly coordinator: CoordinatorId }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const own = held.data.session;
	const shown = useMemo(() => shownAt(route.value, focus, own), [route.value, focus, own]);
	const threads = useThreads(workspace, held);
	const links = useLinks();
	const settings =
		held.can.configure === undefined
			? undefined
			: links.href({ kind: "thing", workspace, thing: coordinator }, { kind: "settings" });
	const title = <Title goal={held.data.goal ?? ""} name={name} settings={settings} workspace={workspace} />;
	const panel = <Panel held={held} route={route} shown={shown} threads={threads} workspace={workspace} />;
	const chat = <Chat held={held} route={route} />;
	// Nothing said yet, by anyone: what this place is for.
	const fresh = threads.kind === "ready" && threads.fresh;
	const waiting = threads.kind === "ready" ? threads.groups.get("waiting")!.length : 0;
	if (!narrow)
		return (
			<div className={styles.screen} data-coordinator-screen={workspace}>
				{title}
				<div className={styles.columns}>
					<div className={styles.main}>
						<h3 className={styles.chatHead}>{t("coordinator")}</h3>
						<div className={styles.chat}>
							{fresh ? <FirstWords /> : null}
							{chat}
						</div>
					</div>
					<div className={styles.side}>{panel}</div>
				</div>
			</div>
		);
	if (!isTab(shown))
		return (
			<div className={styles.screen} data-coordinator-screen={workspace}>
				{panel}
			</div>
		);
	return (
		<div className={styles.screen} data-coordinator-screen={workspace}>
			{title}
			<Tabs.Root className={styles.phone} value={shown.kind}>
				<PanelTabs tabs={PHONE_TABS} waiting={waiting} workspace={workspace} />
				{/* One panel, its content the tab's: a panel per tab lingers a frame beside the next, which jumps. */}
				<Tabs.Panel className={shown.kind === "chat" ? styles.chat : styles.body} value={shown.kind}>
					{shown.kind === "chat" && fresh ? <FirstWords /> : null}
					{shown.kind === "chat" ? chat : panel}
				</Tabs.Panel>
			</Tabs.Root>
		</div>
	);
}

const PHONE_TABS = ["chat", "threads", "context"] as const;

/** Whether `shown` is one of a phone's tabs; anything else fills the screen. */
function isTab(shown: Shown): boolean {
	return shown.kind === "chat" || shown.kind === "threads" || shown.kind === "context";
}

/** The chat with the coordinator: its session's own view, without a session's header and side views. */
function Chat({ held, route }: { readonly held: CoordinatorHeld; readonly route: Route }) {
	const { t } = useMessages(messages);
	const { session } = held.data;
	const chat = route.value.kind === "chat";
	if (session === null) return <p className={styles.quiet}>{t("preparing")}</p>;
	return (
		<HostedView
			onPiece={(piece, how) => {
				// Its view keeps no piece of its own; one it moved to is the chat's, never the panel's.
				if (chat && how === "push") route.go(CHAT, piece);
			}}
			piece={chat ? route.inner : NO_PIECE}
			target={{ kind: "workspace", workspace: session }}
			view={SessionView}
		/>
	);
}

const NO_PIECE: readonly string[] = [];

/** What someone new here reads above the empty chat. */
function FirstWords() {
	const { t } = useMessages(messages);
	return (
		<p className={styles.first} data-coordinator-first="">
			{t("firstWords")}
		</p>
	);
}

/** The title row: the name, the goal, Share and Set up. */
function Title({
	workspace,
	name,
	goal,
	settings,
}: {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly goal: string;
	/** The Coordinator's Settings (its goal, its limit), for someone who may change them. */
	readonly settings: string | undefined;
}) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const setUp = useSetUp(workspace);
	return (
		<div className={styles.title}>
			<TitleRow
				actions={
					<>
						<IconButton
							aria-label={t("share")}
							data-coordinator-share=""
							hierarchy="tertiary"
							onClick={() => sheet.open(SHARE)}
						>
							<PersonAddIcon />
						</IconButton>
						<IconButton aria-label={t("setUp")} data-coordinator-set-up="" hierarchy="tertiary" onClick={setUp}>
							<SettingsIcon />
						</IconButton>
					</>
				}
				data={{ "data-coordinator-title": "" }}
				level={2}
				line={
					settings !== undefined ? (
						<a className={styles.goal} data-coordinator-goal-link="" href={settings}>
							{goal === "" ? t("goalAdd") : goal}
						</a>
					) : goal === "" ? undefined : (
						<span className={styles.goal}>{goal}</span>
					)
				}
				mark={
					<a
						aria-label={t("all")}
						className={styles.all}
						data-coordinator-all=""
						href={homePath([], CoordinatorApp)}
						title={t("all")}
					>
						<CallSplitIcon />
					</a>
				}
				name={name}
			/>
			{sheet.isOpen(SHARE) ? <ManageDialog onClose={sheet.close} workspace={workspace} /> : null}
		</div>
	);
}

const SHARE = "share";

/** The Map plugin's app, by its id: where it is installed, a place's things are arranged there. */
const MAP_APP = "badlogic.map.app" as ViewId;

/** Opens where `workspace` is set up: on the Map where that app is installed, else its Settings. */
function useSetUp(workspace: WorkspaceId): () => void {
	const links = useLinks();
	const map = useRegistry(Apps)?.byId.has(MAP_APP) === true;
	return useCallback(() => {
		links.open({ kind: "workspace", workspace }, map ? { kind: "app", app: MAP_APP } : { kind: "settings" });
	}, [links, workspace, map]);
}

/** The Settings face of `target`, under its way back to the workspace, named by it. */
function SettingsScreen({
	workspace,
	name,
	target,
}: {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly target: Target;
}) {
	const links = useLinks();
	if (target.kind !== "workspace" && target.kind !== "thing") return <NotAvailable />;
	const back = () => links.replace({ kind: "workspace", workspace }, { kind: "piece", piece: appRoute.format(CHAT) });
	return (
		<div className={styles.screen} data-coordinator-settings-screen="">
			<div className={styles.bar}>
				<Button data-coordinator-back="" hierarchy="tertiary" iconStart={<ArrowBackIcon />} onClick={back}>
					{name}
				</Button>
			</div>
			<div className={styles.settings}>
				<Settings target={target} />
			</div>
		</div>
	);
}
