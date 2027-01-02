// The coordinator plugin on the server: its store, the coordinated workspace (opening with the app, made with its
// Coordinator and session defaults), the Coordinator (its session made right after it) and the list of what a workspace
// and its threads made.

import {
	ArchivedList,
	BACKGROUND_CONTEXT,
	type Ctx,
	defineFacet,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	callerOf,
	Gives,
	type Requirement,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	machineTick,
	placedLocation,
} from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { nearestDefaults, SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	type LocationChoiceOrNull,
	type SessionDefaults,
	SessionDefaultsKind,
} from "@earendil-works/pi-roam/v1/sessions";
import { askToExplore, explore, propose, settle } from "./advice.ts";
import { AdviceStore, serveAdviceStore } from "./advice-store.ts";
import { checkOffered } from "./beginning.ts";
import { Bell } from "./bell.ts";
import { cloned, cloneTarget, serveCloner, thisMachine } from "./cloning.ts";
import {
	ADVICE_MAX,
	COORDINATOR_SWITCHES,
	CoordinatedWorkspace,
	CoordinatorApp,
	CoordinatorKind,
	CoordinatorToolsKind,
	FILES_MAX,
	FIRST_LIMIT,
	LETTERS_MAX,
	LIMITED_MAX,
	LINKS_MAX,
	MEMORY_MAX,
	NOTICES_MAX,
	REPOSITORIES_MAX,
	Results,
	SCHEDULES_MAX,
	SPENDERS_MAX,
	SUGGESTED_MAX,
	type ThreadNote,
	type ThreadPull,
} from "./contract.ts";
import { FileStore, serveFileStore } from "./file-store.ts";
import { addFile, describeFile, dropFile } from "./files.ts";
import { FollowStore, serveFollowStore, standsAt } from "./follow-store.ts";
import { followsSet } from "./following.ts";
import { JoinedStore, serveJoinedStore } from "./joined-store.ts";
import { LetterStore, serveLetterStore } from "./letter-store.ts";
import { decideLetter, dropLink, isElsewhere, serveLetters, write } from "./letters.ts";
import { LimitStore, serveLimitStore } from "./limit-store.ts";
import { serveLimits } from "./limits.ts";
import { forget, recall, remember } from "./memory.ts";
import { MemoryStore, serveMemoryStore } from "./memory-store.ts";
import { messages } from "./messages.ts";
import { NoticeStore, serveNoticeStore } from "./notice-store.ts";
import { serveNotices, setAlerts, shownAlerts, testAlert } from "./notices.ts";
import { keepOwnSession, ownSessionRemoved } from "./own-session.ts";
import { PauseStore, servePauseStore } from "./pause-store.ts";
import { servePauses, setPaused } from "./pausing.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { PullStore, servePullStore } from "./pull-store.ts";
import { servePulls } from "./pulls.ts";
import { arrange, serveQueue } from "./queue.ts";
import { QueueStore, serveQueueStore } from "./queue-store.ts";
import { QuietStore, serveQuietStore } from "./quiet-store.ts";
import { ReadOnlyStore, serveReadOnlyStore } from "./read-only-store.ts";
import { deliver, ended, serveReports } from "./reports.ts";
import { addRepository, dropRepository, setRepository } from "./repositories.ts";
import { RepositoryStore, serveRepositoryStore } from "./repository-store.ts";
import { QUEUE_MAX, shownQueue } from "./room.ts";
import { schedule, scheduled, serveSchedules, unschedule } from "./schedules.ts";
import { spentNow, usageSeen } from "./spend.ts";
import { SpendStore, serveSpendStore } from "./spend-store.ts";
import { NOTHING_SPENT } from "./spent.ts";
import { type Known, ownOf } from "./standing.ts";
import { CoordinatorStore, serveStore } from "./store.ts";
import { decide, suggest } from "./suggest.ts";
import { answers, letWrite, look, note, read, resolve, send, start, stop, tell } from "./threads.ts";
import { Turns } from "./turns.ts";
import { serveWorkStore, WorkStore } from "./work-store.ts";
import { askSoon, ready, serveWork, setWork, shownFolders, shownWork } from "./worktrees.ts";

/** Which of the agents' tools are switched off, per thing. */
const CoordinatorSwitches = coordinatorPlugin.thingValue(
	CoordinatorToolsKind,
	"switches",
	switchesValue(COORDINATOR_SWITCHES),
);

/** The most threads a list shows notes on: its live ones, the newest. */
const NOTES_MAX = 5_000;

/** The most threads' folders a list shows. */
const FOLDERS_MAX = 1_000;

export default defineFacet((host, self) => {
	const turns = new Turns();
	const bell = new Bell();
	/** Rung when a queued thread may have room. */
	const next = new Bell();
	/** Rung when there is a pull request to ask about. */
	const pulls = new Bell();
	/** Rung when a schedule may be due earlier. */
	const due = new Bell();
	/** Rung when a session may be to go on after its usage limit. */
	const resets = new Bell();
	serveStore(host);
	serveCloner(host);
	serveQueueStore(host);
	serveWorkStore(host);
	servePullStore(host);
	serveFollowStore(host);
	serveQuietStore(host);
	serveMemoryStore(host);
	servePauseStore(host);
	serveReadOnlyStore(host);
	serveNoticeStore(host);
	serveFileStore(host);
	serveAdviceStore(host);
	serveRepositoryStore(host);
	serveLetterStore(host);
	serveSpendStore(host);
	serveLimitStore(host);
	serveJoinedStore(host);
	serveSelections(host, [Results]);
	const removed = ownSessionRemoved(turns);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await removed(session, ctx);
		await (await ctx.get(WorkStore, {})).forget({ session }, ctx);
		await (await ctx.get(QueueStore, {})).forget({ thread: session }, ctx);
		await (await ctx.get(PullStore, {})).forget({ session }, ctx);
		await (await ctx.get(FollowStore, {})).forget({ session }, ctx);
		await (await ctx.get(QuietStore, {})).forget({ session }, ctx);
		await (await ctx.get(ReadOnlyStore, {})).forget({ session }, ctx);
		await (await ctx.get(NoticeStore, {})).forget({ session }, ctx);
		await (await ctx.get(AdviceStore, {})).forget({ session }, ctx);
		await (await ctx.get(SpendStore, {})).forget({ session }, ctx);
		await (await ctx.get(LimitStore, {})).forget({ session }, ctx);
	});
	serveReports(host, turns);
	serveWork(host, { turns, bell, deliver, send });
	serveQueue(host, { turns, bell, next });
	serveLetters(host, turns);
	servePauses(host, { turns, bell, next });
	servePulls(host, { turns, bell, next, pulls });
	serveSchedules(host, { turns, next, due });
	serveLimits(host, { turns, next, resets });
	serveNotices(host, turns);
	serveToolSwitches(host, CoordinatorToolsKind, COORDINATOR_SWITCHES, CoordinatorSwitches);

	workspaceServer(host, CoordinatedWorkspace, {
		making: async ({ parent, input, by }, ctx) => {
			const above = await nearestDefaults(parent, ctx);
			const caller = callerOf(by);
			const requires: Requirement[] = [];
			let location: LocationChoiceOrNull = above.location;
			const { clone } = input;
			if (clone !== undefined && input.location !== undefined)
				throw invalid("args", "coordinator: name a project to clone or a location, not both");
			// None stays none: its coordinator's session takes the first one offered, and its threads that one's.
			const model = input.model ?? above.model;
			if (model !== null) {
				// Before a project is cloned for nothing; one that was chosen also at the commit.
				await checkOffered(parent, model, ctx, input.model !== undefined);
				if (input.model !== undefined)
					requires.push({ kind: "check", check: (ctx) => checkOffered(parent, model, ctx) });
			}
			const chosen = clone === undefined ? input.location : await cloneTarget(clone, ctx);
			if (chosen !== undefined) {
				const machine: MachineId = chosen.kind === "folder" ? chosen.location.machine : chosen.machine;
				// A person or agent must pass the machine rule there, now and at the commit.
				if (caller.kind !== "server")
					checkMachine(
						machine,
						caller,
						await machineAnswer(await ctx.get(Things, {}), parent, machine, caller, ctx),
					);
				const tick = machineTick(caller);
				if (tick !== undefined) requires.push({ kind: "answer", workspace: parent, thing: machine, caller, tick });
				if (clone !== undefined) location = await cloned(parent, clone.repository, chosen, ctx);
				else if (chosen.kind === "scratch") location = chosen;
				else location = { kind: "folder", location: await placedLocation(parent, chosen.location, ctx) };
			}
			if (location === null && (await thisMachine(ctx)) === undefined)
				throw forbidden("coordinator: no machine to work on", { message: messages.message("noMachine") });
			// Shared: everyone in the workspace sees its sessions; one person's own can still be made Private.
			const defaults: SessionDefaults = { model, location, shared: true, opensWith: above.opensWith };
			return {
				private: input.private ?? false,
				opensWith: { kind: "app", app: CoordinatorApp },
				requires,
				things: [
					{ kind: SessionDefaultsKind, name: "Session defaults", input: { defaults }, fixed: true },
					{
						kind: CoordinatorKind,
						name: "Coordinator",
						input: { goal: input.goal ?? "", explore: input.explore ?? false },
						fixed: true,
					},
				],
			};
		},
	});

	thingServer(host, CoordinatorKind, {
		implement: ({ thing: coordinator, workspace, caller, self }) => {
			const store = self.get(CoordinatorStore, {});
			const runtime = self.registry(ServerRuntime);
			const work = self.get(WorkStore, {});
			const connections = self.registry(MachineConnections);
			const known: Known = { store, coordinator, turns };
			const host = () => runtime.value.host;
			const queue = self.get(QueueStore, {});
			const pullStore = self.get(PullStore, {});
			const followStore = self.get(FollowStore, {});
			const memory = self.get(MemoryStore, {});
			const pauses = self.get(PauseStore, {});
			const readers = self.get(ReadOnlyStore, {});
			const notices = self.get(NoticeStore, {});
			const files = self.get(FileStore, {});
			const advice = self.get(AdviceStore, {});
			const repositories = self.get(RepositoryStore, {});
			const letters = self.get(LetterStore, {});
			const spend = self.get(SpendStore, {});
			const limits = self.get(LimitStore, {});
			const acting = { ...known, host, caller, work, queue, bell, next, keep: () => connections.value };
			const readRow = () => {
				const row = self.liveQuery(store.coordinators.one, { coordinator }, { first: 1 });
				if (caller.kind !== "person") return self.derive([row], ([{ rows }]) => rows[0] ?? null);
				// A guest of one thread holds the Coordinator through that: `null` for them. `above`: where else they are.
				const key = callerKey({ kind: "person", person: caller.person, name: "" });
				const { answers } = self.get(Gives, { workspace, callerKey: key });
				return self.derive([row, answers], ([{ rows }, given]) => {
					const own = rows[0];
					if (own === undefined) return null;
					return own.place === workspace || given[workspace]?.above?.includes(own.place) === true ? own : null;
				});
			};
			let row: ReturnType<typeof readRow> | undefined;
			/** The row, read once for the members below. */
			const theRow = () => {
				row ??= readRow();
				return row;
			};
			/** The sessions here that the caller sees, as one text: a turn in a thread, which changes its row, changes nothing. */
			const readSessions = () =>
				self.derive([self.get(Workspace, { workspace }).children], ([{ rows }]) =>
					rows.flatMap((row) => (row.presence.kind === "present" ? [row.workspace] : [])).join(" "),
				);
			let sessions: ReturnType<typeof readSessions> | undefined;
			/** The same, read once for the members below. */
			const seenSessions = () => {
				sessions ??= readSessions();
				return sessions;
			};
			/** Of what is `kept` for sessions, that of those the caller sees. */
			const seenRows = <R extends { readonly session: SessionId }>(
				kept: ReturnType<typeof self.liveQuery<R, never>>,
			) =>
				self.derive([theRow(), kept, seenSessions()], ([own, { rows }, sessions]) => {
					const visible = new Set(sessions.split(" "));
					return own === null ? [] : rows.filter(({ session }) => visible.has(session));
				});
			/** Refuses a guest of one thread (see `theRow`). */
			const mayRead = async (ctx: Ctx<PiRoamPrincipal>) => {
				if ((await until(theRow(), () => true, ctx)) === null)
					throw forbidden("coordinator: what this workspace keeps isn't yours to read");
			};
			return {
				goal: () => self.derive([theRow()], ([own]) => own?.goal ?? null),
				// Cast: `""` until made, else the id the store was given.
				session: () => self.derive([theRow()], ([own]) => (own?.session || null) as SessionId | null),
				limit: () => self.derive([theRow()], ([own]) => own?.limit ?? null),
				threads: () => {
					// The caller's own children list: nobody reads a note on a session they don't see (one made Private).
					const list = self.list("threads", [[store.threads.here, { coordinator }]], { first: NOTES_MAX });
					return self.derive([list.value, seenSessions()], ([{ rows, moreAfter }, sessions]) => {
						const visible = new Set(sessions.split(" "));
						return {
							rows: rows
								.filter(({ session }) => visible.has(session))
								.map(
									({ session, line, resolved, asking }): ThreadNote => ({ session, line, resolved, asking }),
								),
							moreAfter,
						};
					});
				},
				work: () => {
					const kept = self.liveQuery(work.settings.one, { coordinator }, { first: 1 });
					const pulls = self.liveQuery(pullStore.settings.one, { coordinator }, { first: 1 });
					const follows = self.liveQuery(followStore.settings.one, { coordinator }, { first: 1 });
					return self.derive(
						[theRow(), kept, pulls, follows],
						([own, { rows }, { rows: set }, { rows: followed }]) =>
							own === null ? null : shownWork(rows[0], set[0], followed[0]),
					);
				},
				gh: () =>
					self.derive(
						[
							theRow(),
							self.liveQuery(pullStore.pulls.troubled, { coordinator }, { first: FOLDERS_MAX }),
							seenSessions(),
						],
						([own, { rows }, sessions]) => {
							if (own === null) return "";
							const visible = new Set(sessions.split(" "));
							return rows.find(({ session }) => visible.has(session))?.trouble ?? "";
						},
					),
				folders: () => {
					const kept = self.list("folders", [[work.folders.shown, { coordinator }]], {
						first: FOLDERS_MAX,
					});
					// The caller's own archive list: one made Private stays hidden there.
					const away = self.get(ArchivedList, { workspace, screen: "coordinator-folders" });
					// It comes in pages: more while a folder's thread isn't among them.
					const missing = self.derive([kept.value, away.list], ([{ rows }, { rows: some, moreAfter }]) => {
						const known = new Set<string>(some.map((row) => row.workspace));
						const lacks = rows.some((row) => row.archived && !row.deleted && !known.has(row.session));
						return moreAfter && lacks ? some.length : 0;
					});
					self.on(missing, async ({ value }, ctx) => {
						if (value > 0) await away.more(ctx);
					});
					return self.derive(
						[theRow(), kept.value, seenSessions(), away.list],
						([own, { rows, moreAfter }, here, archived]) => {
							const back = new Set<string>(archived.rows.map((row) => row.workspace));
							return {
								rows: own === null ? [] : shownFolders(rows, new Set(here.split(" ")), back),
								moreAfter,
							};
						},
					);
				},
				pulls: () => {
					const kept = self.list("pulls", [[pullStore.pulls.of, { coordinator }]], { first: FOLDERS_MAX });
					const follows = self.liveQuery(followStore.follows.of, { coordinator }, { first: FOLDERS_MAX });
					return self.derive(
						[theRow(), kept.value, follows, seenSessions()],
						([own, { rows, moreAfter }, { rows: followed }, sessions]) => {
							const visible = new Set(sessions.split(" "));
							const told = Map.groupBy(followed, (row) => row.session);
							const shown = own === null ? [] : rows.filter(({ session }) => visible.has(session));
							return {
								rows: shown.map(({ session, number, url, title, state, failed }): ThreadPull => {
									return {
										session,
										number,
										url,
										title,
										state,
										failed,
										...standsAt({ url, state }, told.get(session)),
									};
								}),
								moreAfter,
							};
						},
					);
				},
				queue: () => {
					const kept = self.list("queue", [[queue.items.of, { coordinator }]], { first: QUEUE_MAX });
					const { children } = self.get(Workspace, { workspace });
					return self.derive([theRow(), kept.value, children], ([own, { rows, moreAfter }, live]) => {
						// A thread's name only for who sees it.
						const names = new Map(
							live.rows.flatMap((row): [string, string][] =>
								row.presence.kind === "present" ? [[row.workspace, row.name]] : [],
							),
						);
						return { rows: own === null ? [] : shownQueue(rows, names), moreAfter };
					});
				},
				suggested: () => {
					const kept = self.liveQuery(queue.suggested.of, { coordinator }, { first: SUGGESTED_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				schedules: () => {
					const kept = self.liveQuery(queue.schedules.of, { coordinator }, { first: SCHEDULES_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				notices: () => seenRows(self.liveQuery(notices.notices.of, { coordinator }, { first: NOTICES_MAX })),
				alerts: () => {
					const kept = self.liveQuery(notices.settings.one, { coordinator }, { first: 1 });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? null : shownAlerts(rows[0])));
				},
				readOnly: () => {
					const kept = self.liveQuery(readers.marks.of, { coordinator }, { first: NOTES_MAX });
					return self.derive([theRow(), kept, seenSessions()], ([own, { rows }, sessions]) => {
						const visible = new Set(sessions.split(" "));
						return own === null ? [] : rows.flatMap(({ session }) => (visible.has(session) ? [session] : []));
					});
				},
				onlyReads: () => {
					const sessions = caller.kind === "agent" ? [caller.session] : [];
					const kept = self.liveQuery(readers.marks.ofSessions, { coordinator, sessions }, { first: 1 });
					return self.derive([kept], ([{ rows }]) => rows.length > 0);
				},
				advice: () => {
					const kept = self.liveQuery(advice.advice.of, { coordinator }, { first: ADVICE_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				explores: () => {
					if (caller.kind !== "agent") return self.derive([], () => false);
					const sessions = [caller.session];
					const kept = self.liveQuery(advice.explorers.ofSessions, { sessions }, { first: 1 });
					return self.derive([kept], ([{ rows }]) => rows.length > 0);
				},
				paused: () => {
					const kept = self.liveQuery(pauses.pauses.of, { coordinator }, { first: 1 });
					return self.derive([theRow(), kept], ([own, { rows }]) => own !== null && rows.length > 0);
				},
				memory: () => {
					const kept = self.liveQuery(memory.heads.of, { coordinator }, { first: MEMORY_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				files: () => {
					const kept = self.liveQuery(files.files.of, { coordinator }, { first: FILES_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				repositories: () => {
					const kept = self.liveQuery(repositories.repositories.of, { coordinator }, { first: REPOSITORIES_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				letters: () => {
					const kept = self.liveQuery(letters.letters.waiting, { coordinator }, { first: LETTERS_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) => (own === null ? [] : rows));
				},
				limits: () => seenRows(self.liveQuery(limits.limits.of, { coordinator }, { first: LIMITED_MAX })),
				usage: () => {
					const kept = self.liveQuery(spend.spend.of, { coordinator }, { first: SPENDERS_MAX });
					const total = self.liveQuery(spend.totals.of, { coordinator }, { first: 1 });
					return self.derive(
						[theRow(), kept, total, seenSessions()],
						([own, { rows }, { rows: all }, sessions]) =>
							own === null ? null : usageSeen(rows, all[0] ?? NOTHING_SPENT, new Set(sessions.split(" "))),
					);
				},
				links: () => {
					const kept = self.liveQuery(letters.links.of, { coordinator }, { first: LINKS_MAX });
					return self.derive([theRow(), kept], ([own, { rows }]) =>
						own === null ? [] : rows.map(({ to, name }) => ({ to, name })),
					);
				},
				write: (args) => write(acting, args),
				decideLetter: (args) => decideLetter(acting, workspace, args),
				dropLink: ({ to }, ctx) => dropLink(acting, workspace, to, ctx),
				isElsewhere: ({ session }, ctx) => isElsewhere(acting, session, ctx),
				addRepository: (args, ctx) => addRepository(acting, workspace, args, ctx),
				setRepository: (args, ctx) => setRepository(acting, workspace, args, ctx),
				dropRepository: ({ id }, ctx) => dropRepository(acting, workspace, id, ctx),
				recall: async ({ name }, ctx) => {
					await mayRead(ctx);
					return recall(acting, name, ctx);
				},
				remember: (args, ctx) => remember(acting, args, ctx),
				forget: (args, ctx) => forget(acting, args, ctx),
				addFile: (args, ctx) => addFile(acting, workspace, args, ctx),
				describeFile: (args, ctx) => describeFile(acting, workspace, args, ctx),
				dropFile: ({ id }, ctx) => dropFile(acting, workspace, id, ctx),
				explore: (_args, ctx) => explore(acting, workspace, ctx),
				propose: (args, ctx) => propose(acting, args, ctx),
				settle: (args, ctx) => settle({ ...acting, due }, workspace, args, ctx),
				arrange: (args, ctx) => arrange(acting, workspace, args, ctx),
				suggest: (args, ctx) => suggest(acting, args, ctx),
				decide: (args, ctx) => decide(acting, workspace, args, ctx),
				scheduled: async ({ id }, ctx) => {
					await mayRead(ctx);
					return scheduled(acting, id, ctx);
				},
				schedule: (args, ctx) => schedule({ ...acting, due }, workspace, args, ctx),
				unschedule: ({ id }, ctx) => unschedule(acting, workspace, id, ctx),
				setAlerts: (changes, ctx) => setAlerts(acting, workspace, changes, ctx),
				testAlert: (_args, ctx) => testAlert(acting, workspace, ctx),
				letWrite: async ({ thread }, ctx) => {
					const seen = (await until(seenSessions(), () => true, ctx)).split(" ");
					return letWrite(acting, workspace, thread, seen.includes(thread), ctx);
				},
				setWork: (changes, ctx) =>
					host().root(
						async (root) => setWork({ coordinator, work, caller }, await ownOf(known, root), changes, root),
						ctx,
					),
				setGoal: ({ goal }, ctx) => store.set({ coordinator, goal }, ctx),
				setLimit: async ({ limit }, ctx) => {
					await store.set({ coordinator, limit }, ctx);
					// There may be room now for what waits.
					next.ring();
					return null;
				},
				setPaused: ({ paused }) => setPaused(acting, paused),
				setResolved: async (args, ctx) => {
					await resolve(acting, args, ctx);
					// One resolved before it began leaves its place.
					next.ring();
					// Done with, it wasn't asked about any more.
					if (!args.resolved && (await host().root((root) => askSoon(args.thread, root, true), ctx))) pulls.ring();
					return null;
				},
				start: (args, ctx) => start(acting, args, ctx),
				tell: (args, ctx) => tell(acting, args, ctx),
				stop: ({ thread }, ctx) => stop(acting, thread, ctx),
				look: (what, ctx) => look(acting, what, ctx),
				answers: (args, ctx) => answers(acting, args, ctx),
				messages: ({ thread, ...from }, ctx) =>
					read(acting, thread, (messages, root) => messages.since(from, root), ctx),
				message: ({ thread, ...from }, ctx) =>
					read(acting, thread, (messages, root) => messages.text(from, root), ctx),
				note: ({ line }, ctx) => note(acting, line, ctx),
				ready: async ({ at }, ctx) =>
					caller.kind === "agent" ? host().root((root) => ready(acting, caller.session, at, root), ctx) : "",
				ended: async (run) => {
					if (caller.kind !== "agent") return null;
					try {
						await ended(host(), known, caller.session, run);
					} finally {
						next.ring();
						resets.ring();
						// Also where the report couldn't be told, or the caller's worker stopped meanwhile.
						const isAsked = await host().root((root) => askSoon(caller.session, root), BACKGROUND_CONTEXT);
						if (isAsked) pulls.ring();
					}
					return null;
				},
				spent: (all) =>
					caller.kind === "agent" ? spentNow(host(), known, caller.session, all) : Promise.resolve(false),
			};
		},
		making: async ({ thing: coordinator, workspace, input }, ctx) => {
			await (await ctx.get(CoordinatorStore, {})).put(
				{ coordinator, place: workspace, goal: input.goal ?? "", limit: FIRST_LIMIT },
				ctx,
			);
			await (await ctx.get(JoinedStore, {})).begin({ coordinator }, ctx);
			await followsSet(coordinator, ctx);
			// Waits until its own session is there.
			if (input.explore === true) await askToExplore(coordinator, ctx);
		},
		/** Its session, made once: safe to repeat after a stop between the make and its record. */
		made: async ({ thing: coordinator }, ctx) => {
			await keepOwnSession({ store: await ctx.get(CoordinatorStore, {}), coordinator, turns }, ctx);
			next.ring();
		},
		deleted: async (coordinator, ctx) => {
			await (await ctx.get(CoordinatorStore, {})).clear({ coordinator }, ctx);
			// The folders of its threads stay known until they are seen to.
			await (await ctx.get(WorkStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(QueueStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(PullStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(FollowStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(QuietStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(MemoryStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(PauseStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(ReadOnlyStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(NoticeStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(FileStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(AdviceStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(RepositoryStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(LetterStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(SpendStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(LimitStore, {})).clear({ coordinator }, ctx);
			await (await ctx.get(JoinedStore, {})).clear({ coordinator }, ctx);
			bell.ring();
		},
	});
});
