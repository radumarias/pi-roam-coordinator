// The overview: the threads by what they need from the reader, each group under its name and count, the resolved ones
// folded. A row is a link to its thread: its status, its name, where it stands in a sentence, a lock for a Private one
// and when it was last active. What a thread asks the reader shows under its row, answered there without opening it.

import { Collapsible, EmptyState, IconButton } from "@earendil-works/elanor-react";
import { NO_TIME, type RequestView, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ExpandLessIcon,
	ExpandMoreIcon,
	LockIcon,
	RequestCard,
	RestartAltIcon,
	TaskAltIcon,
	useAction,
	useLinks,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { reasonOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { Fragment, useEffect, useRef } from "react";
import { AdviceList } from "./advice-list.tsx";
import styles from "./app.module.css";
import type { Advice, CoordinatorKind, Letter, Limited, QueuedWork, Suggestion, ThreadFolder } from "./contract.ts";
import { KeptFolders } from "./folders.tsx";
import { GROUPS, type Group, type Thread } from "./groups.ts";
import { HoldState } from "./hold-state.tsx";
import { LetterList } from "./letter-list.tsx";
import { messages } from "./messages.ts";
import { PullLink } from "./pull-link.tsx";
import { QueueList } from "./queue-list.tsx";
import { ClosedThread, ResolvedOpen } from "./slots.ts";
import { StatusMark } from "./status-mark.tsx";
import { SuggestList } from "./suggest-list.tsx";
import type { ThreadsHeld } from "./threads-held.ts";

/** The Coordinator as someone who marks threads resolved holds it. */
export type Resolve = Access<typeof CoordinatorKind.contract, "mark">;

/** The overview of `workspace`'s `threads` (see the file's head). */
export function Overview({
	threads,
	folders,
	queue,
	suggested,
	advice,
	letters,
	limits,
	own,
	workspace,
	resolve,
	configure,
}: {
	readonly threads: ThreadsHeld;
	/** The threads' own folders: the ones kept show under the threads. */
	readonly folders: readonly ThreadFolder[];
	/** What waits for room: shown under the threads at work. */
	readonly queue: readonly QueuedWork[];
	/** What the coordinator suggests: shown above the threads. */
	readonly suggested: readonly Suggestion[];
	/** The setup a thread proposes: shown above all. */
	readonly advice: readonly Advice[];
	/** What it would write to other projects: shown above all, too. */
	readonly letters: readonly Letter[];
	/** What waits for a usage limit: that the coordinator's own session, `own`, does shows above all. */
	readonly limits: readonly Limited[];
	readonly own: SessionId | null;
	readonly workspace: WorkspaceId;
	/** What a reader who may resolve does it with. */
	readonly resolve: Resolve | undefined;
	/** What a reader who may settle the setup, or let a message go, does it with. */
	readonly configure: Access<typeof CoordinatorKind.contract, "configure"> | undefined;
}) {
	const { t } = useMessages(messages);
	if (threads.kind !== "ready") return <HoldState hold={threads} />;
	const nothing = threads.count + queue.length + suggested.length + advice.length + letters.length === 0;
	const goesOnAt = limits.find(({ session }) => session === own)?.at ?? NO_TIME;
	const isEmpty = nothing && !folders.some(({ state }) => state === "kept");
	return (
		<div className={styles.groups} data-coordinator-overview="">
			{goesOnAt === NO_TIME ? null : (
				<p className={styles.goesOn} data-coordinator-own-goes-on="">
					{t("ownGoesOnAt", goesOnAt)}
				</p>
			)}
			{/* Also without any: the sheet of one just settled is still open. */}
			<LetterList configure={configure} letters={letters} workspace={workspace} />
			<AdviceList advice={advice} configure={configure} />
			{isEmpty ? (
				<EmptyState.Root data-coordinator-no-threads="">
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Title level={3}>{t("noThreads")}</EmptyState.Title>
							<EmptyState.Description>{t("noThreadsText")}</EmptyState.Description>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : null}
			<SuggestList decide={resolve} suggested={suggested} />
			{GROUPS.map((group) => {
				const rows = threads.groups.get(group)!;
				const list = rows.map((thread) => (
					<Row key={thread.session} resolve={resolve} thread={thread} workspace={workspace} />
				));
				return (
					<Fragment key={group}>
						{rows.length === 0 ? null : group === "resolved" ? (
							<Folded
								count={rows.length}
								group={group}
								unread={rows.some(({ mark }) => mark === "unread")}
								workspace={workspace}
							>
								{list}
							</Folded>
						) : (
							<section className={styles.group} data-coordinator-group={group}>
								<h3 className={styles.heading}>
									{t(group)} <span className={styles.count}>{rows.length}</span>
								</h3>
								{list}
							</section>
						)}
						{group === "working" ? <QueueList arrange={resolve} queue={queue} /> : null}
					</Fragment>
				);
			})}
			<KeptFolders folders={folders} />
		</div>
	);
}

/** A group folded until the reader opens it; how they left it stays, per workspace. */
function Folded({
	group,
	count,
	unread,
	workspace,
	children,
}: {
	readonly group: Group;
	readonly count: number;
	/** Whether one of them has an answer the reader hasn't seen: said on the fold. */
	readonly unread: boolean;
	readonly workspace: WorkspaceId;
	readonly children: readonly React.ReactNode[];
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(ResolvedOpen, workspace);
	return (
		<Collapsible.Root
			className={styles.group}
			data-coordinator-group={group}
			onOpenChange={(next: boolean) => setOpen(next)}
			open={open}
			render={<section />}
		>
			<h3 className={styles.heading}>
				<Collapsible.Trigger className={styles.fold} data-coordinator-fold="">
					{t(group)} <span className={styles.count}>{count}</span>
					{unread && !open ? <StatusMark reason={undefined} status="unread" /> : null}
					{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
				</Collapsible.Trigger>
			</h3>
			<Collapsible.Panel>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** A thread's row, and what it asks the reader. */
function Row({
	thread,
	workspace,
	resolve,
}: {
	readonly thread: Thread<RequestView>;
	readonly workspace: WorkspaceId;
	readonly resolve: Resolve | undefined;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const link = useRef<HTMLAnchorElement>(null);
	// Back from this thread by its bar or its Close: the focus returns to where it was opened.
	const [closed, setClosed] = usePageSlot(ClosedThread, workspace);
	useEffect(() => {
		if (closed !== thread.session) return;
		link.current?.focus();
		setClosed(undefined);
	}, [closed, thread.session, setClosed]);
	// A person's Stop: its mark says nothing of it. The summary is an open map, so its run is compared as a value.
	const stopped = thread.status.summary?.run === "stopped";
	// A question someone else is to answer: the reader's own stands under the row.
	const waits = thread.asking && thread.requests.length === 0;
	const { goesOnAt = NO_TIME } = thread;
	const state = thread.preparing ? "preparing" : waits ? "waitsForAnswer" : stopped ? "stopped" : undefined;
	return (
		<div className={styles.thread} data-coordinator-thread-row={thread.session}>
			<a
				className={styles.row}
				data-unread={thread.mark === "unread" ? "" : undefined}
				href={links.href({ kind: "workspace", workspace: thread.session })}
				ref={link}
			>
				<span className={styles.mark}>
					<StatusMark reason={reasonOf(thread.status)} status={thread.mark} />
				</span>
				<span className={styles.words}>
					<span className={styles.nameLine}>
						<span className={styles.name}>{thread.name}</span>
						{thread.private ? (
							<span
								aria-label={t("privateThread")}
								className={styles.lock}
								role="img"
								title={t("privateThread")}
							>
								<LockIcon />
							</span>
						) : null}
					</span>
					{state !== undefined || goesOnAt !== NO_TIME || thread.readOnly || thread.line !== "" ? (
						<span className={styles.line}>
							{state === undefined ? null : (
								<span data-coordinator-state={state}>
									{t(state === "preparing" ? "preparingFolder" : state)}
								</span>
							)}
							{goesOnAt === NO_TIME ? null : <span data-coordinator-goes-on="">{t("goesOnAt", goesOnAt)}</span>}
							{thread.readOnly ? <span data-coordinator-only-reads="">{t("onlyReads")}</span> : null}
							{thread.line === "" ? null : <span>{thread.line}</span>}
						</span>
					) : null}
				</span>
				<TimeAgo at={thread.touchedAt} className={styles.time} />
			</a>
			{thread.pulls.map((pull) => (
				<p className={styles.pullLine} key={pull.url}>
					<PullLink isOneOfSeveral={thread.pulls.length > 1} pull={pull} />
				</p>
			))}
			{resolve === undefined ? null : <ResolveInRow resolve={resolve} thread={thread} />}
			{thread.requests.map((request) => (
				<Asked key={request.request} request={request} />
			))}
		</div>
	);
}

/** Resolve or Reopen at a row's end, for a pointer or the keyboard; on a touch screen the thread itself has it. */
function ResolveInRow({ thread, resolve }: { readonly thread: Thread; readonly resolve: Resolve }) {
	const { t } = useMessages(messages);
	const action = useAction(resolve);
	const { session, resolved } = thread;
	return (
		<IconButton
			aria-label={`${t(resolved ? "reopen" : "resolve")}: ${thread.name}`}
			className={styles.rowAct}
			data-coordinator-row-resolve={session}
			density="compact"
			hierarchy="tertiary"
			onClick={() => action.run((ctx) => resolve.setResolved({ thread: session, resolved: !resolved }, ctx))}
			disabled={action.pending}
			title={action.error ?? t(resolved ? "reopen" : "resolve")}
		>
			{resolved ? <RestartAltIcon /> : <TaskAltIcon />}
		</IconButton>
	);
}

/** One request, its form in the row; one with no place in the thread's transcript yet is answered in the thread. */
function Asked({ request }: { readonly request: RequestView }) {
	const from = request.conversation;
	if (from?.entry === undefined) return <p className={styles.asked}>{request.description}</p>;
	return (
		<div className={styles.card} data-coordinator-request={request.request}>
			<RequestCard
				at={{ session: from.session, conversation: from.key, entry: from.entry }}
				request={request.request}
			/>
		</div>
	);
}
