// The coordinator's names, as data every facet imports: the app, the coordinated workspace (opening with the app and
// made with a Coordinator), the Coordinator thing (its goal, its session, how many threads may work at once and what it
// keeps of each thread) and what the page shows of what they made. A thread is an ordinary session right below the workspace, whoever made it: what people may do with it,
// who sees it and where it works are the session's own.

import {
	admin,
	arr,
	bool,
	defineSummary,
	EpochMs,
	editor,
	type IdOf,
	int,
	type KindName,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	type ThingId,
	union,
	viewer,
	type WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { Location, LocationInput, ModelChoice, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { ControlAnswer, LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { Run, RunOutcome } from "./run.ts";
import { SPENT, SpentLook } from "./spent.ts";

/** The app: the coordinator's conversation beside the workspace's threads. */
export const CoordinatorApp = coordinatorPlugin.app("app");

/** The longest goal: a paragraph or a page, not a document. */
export const GOAL_MAX = 8_000;

/** The longest a project's name or address may be. */
export const CLONE_MAX = 500;

/**
 * A project from GitHub to clone for a new workspace's threads: `repository` as someone names it (`wantedIn`), `into`
 * the folder its own goes in (`dev` in the home on This device when left out).
 */
export const CloneInput = obj({ repository: str({ min: 1, max: CLONE_MAX }), into: opt(LocationInput) });

/** A project from GitHub to clone (see `CloneInput`). */
export type CloneInput = Static<typeof CloneInput>;

/** The longest line a thread shows of where it stands. */
export const LINE_MAX = 200;

/** The most threads that may be allowed to work at once. */
export const LIMIT_MAX = 20;

/** How many threads work at once in a new workspace. */
export const FIRST_LIMIT = 4;

/** The longest text handed to a thread or back to the coordinator. */
export const TEXT_MAX = 100_000;

/** What the work is for, as its people wrote it. */
export const Goal = str({ max: GOAL_MAX });

/** A thread's line, as its agent gives it. */
export const Line = str({ max: LINE_MAX });

const Text = str({ min: 1, max: TEXT_MAX });

/**
 * What the Coordinator keeps of a thread beyond its session: the line it shows (where it stands, in a sentence; `""`
 * none yet), whether it is resolved, and whether it waits for a person's answer.
 */
export const ThreadNote = obj({ session: SessionId, line: str(), resolved: bool(), asking: bool() });

/** What the Coordinator keeps of a thread (see `ThreadNote`). */
export type ThreadNote = Static<typeof ThreadNote>;

/**
 * How a thread's own folder stands: `making` before its session is, `preparing` while git and the set-up command run,
 * `ready`, `failed` (it couldn't be made), `removing`, `kept` (its thread is done, but it holds what is nowhere else)
 * and `gone` (made again when the thread goes on).
 */
export const FolderState = oneOf("making", "preparing", "ready", "failed", "removing", "kept", "gone");

/** How a thread's own folder stands (see `FolderState`). */
export type FolderState = Static<typeof FolderState>;

/**
 * A thread's own branch and folder: the thread as it was named (`session` `""` for one its reader can't open: archived
 * or deleted), what the branch began at, and `why` a folder was kept (`changed`, `commits`, or git's words) or failed.
 * `repository`: what it is of, as its folder is called; `beside`: it is one more, beside the one the thread works in.
 */
export const ThreadFolder = obj({
	session: str(),
	name: str(),
	branch: str(),
	base: str(),
	folder: str(),
	state: FolderState,
	why: str(),
	repository: str(),
	beside: bool(),
});

/** A thread's own branch and folder (see `ThreadFolder`). */
export type ThreadFolder = Static<typeof ThreadFolder>;

/**
 * How a thread's pull request stands, the one thing that matters most: `merged` or `closed`; `landing` (in the merge
 * queue, or merged by itself once its checks pass); a `draft`; what someone has to see to (`conflict`, checks that
 * `failed`, `changes` a reviewer wants); checks `running`; `approved`; else `open`.
 */
export const PullState = oneOf(
	"merged",
	"closed",
	"landing",
	"draft",
	"conflict",
	"failed",
	"changes",
	"running",
	"approved",
	"open",
);

/** How a thread's pull request stands (see `PullState`). */
export type PullState = Static<typeof PullState>;

/** Whether nothing more comes of a pull request in `state`. */
export const isOver = (state: PullState) => state === "merged" || state === "closed";

/** Whether nothing but people keeps a pull request in this state back. */
export const isReady = (state: PullState) => state === "open" || state === "approved";

/** What is known of a pull request, `failed` how many of its checks did. */
export const PullFacts = { number: int(), url: str(), title: str(), state: PullState, failed: int() };

/**
 * The pull request of a thread's own branch (see `PullFacts`); `stuck`: its thread tried several times to have its checks
 * pass or its conflicts gone, so a person has to see to it; `others`: how many comments there it wasn't told of, being by
 * people who may not change the repository.
 */
export const ThreadPull = obj({ session: SessionId, ...PullFacts, stuck: bool(), others: int() });

/** The pull request of a thread's own branch (see `ThreadPull`). */
export type ThreadPull = Static<typeof ThreadPull>;

const RefText = str({ max: 200 });

/** The longest command that sets a thread's folder up. */
export const SETUP_MAX = 2_000;

/**
 * How threads work on code: the branch theirs begin at (`""`: the remote's default one), how their branches' names
 * begin, and the command that sets a new folder up before the thread begins (`""`: none).
 */
export const WorkSettings = obj({ base: RefText, prefix: RefText, setup: str({ max: SETUP_MAX }) });

/** How threads work on code (see `WorkSettings`). */
export type WorkSettings = Static<typeof WorkSettings>;

/**
 * What the settings show; `setupOff`: the set-up command was set for another machine, and runs once saved again.
 * `drafts`: threads open their pull requests as drafts; `follows`: they see to their failed checks, conflicts and comments
 * by themselves.
 */
export const WorkShown = obj({
	base: str(),
	prefix: str(),
	setup: str(),
	setupOff: bool(),
	drafts: bool(),
	follows: bool(),
});

/** How threads work on code as the settings show it (see `WorkShown`). */
export type WorkShown = Static<typeof WorkShown>;

/** The most sessions that wait for a usage limit shown at once: those that go on next. */
export const LIMITED_MAX = 1000;

/** A session whose last run ended at its model's usage limit, and when it goes on by itself, `NO_TIME` once there is room. */
export const Limited = obj({ session: SessionId, at: EpochMs });

/** A session that waits for a usage limit (see `Limited`). */
export type Limited = Static<typeof Limited>;

/** The most sessions whose usage is shown each by itself: those that spent the most. */
export const SPENDERS_MAX = 1000;

/** What the sessions of a workspace spent: each the reader sees, the costliest first, and all together. */
export const UsageShown = obj({
	rows: arr(obj({ session: SessionId, ...SPENT })),
	all: obj(SPENT),
});

/** What the sessions of a workspace spent (see `UsageShown`). */
export type UsageShown = Static<typeof UsageShown>;

/** A thread as the coordinator's agent sees it. */
export const ThreadLook = obj({
	thread: SessionId,
	name: str(),
	state: oneOf("preparing", "working", "asking", "idle", "failed", "stopped"),
	line: str(),
	/** Its own branch, where it has one. */
	branch: opt(str()),
	/** Its last run ended at its model's usage limit: when it goes on by itself. */
	goesOnAt: opt(EpochMs),
	/** It changes no files. */
	readOnly: opt(bool()),
	/** Where it has one in several: what the repositories are called, the one it works in first. */
	repositories: opt(arr(str())),
	/** The pull requests of that. */
	pulls: opt(arr(obj({ number: int(), url: str(), state: PullState, stuck: opt(bool()) }))),
	resolved: bool(),
	startedBy: oneOf("coordinator", "person"),
	lastActivityAt: EpochMs,
	/** What it spent, where that was asked for and is known. */
	usage: opt(SpentLook),
});

/** A thread as the coordinator's agent sees it (see `ThreadLook`). */
export type ThreadLook = Static<typeof ThreadLook>;

/** Where to read what was said in a thread on from: after an entry, or from the start. */
export const MessagesFrom = { after: opt(int({ min: 0 })) };

/** One message of a thread's history: its entry, by whom, and its text, `cut` when only its start. */
export const ThreadMessage = obj({ entry: int(), by: str(), text: str(), cut: bool() });

/** One message of a thread's history (see `ThreadMessage`). */
export type ThreadMessage = Static<typeof ThreadMessage>;

/** What was said in a thread, the oldest first, `cut` where only a message's start fits; `more`: read on after the last. */
export const ThreadWords = obj({
	messages: arr(ThreadMessage),
	more: bool(),
});

/** What was said in a thread (see `ThreadWords`). */
export type ThreadWords = Static<typeof ThreadWords>;

/** One message by its entry, from a character on. */
export const TextFrom = { entry: int({ min: 1 }), from: opt(int({ min: 0 })) };

/** A part of a message, and how many characters follow it. */
export const EntryText = obj({ text: str(), more: int() });

/** The most repositories a workspace names beside its own folder. */
export const REPOSITORIES_MAX = 20;

/** The most of them a thread works in. */
export const REPOSITORIES_EACH = 10;

/** What the repository the workspace's own folder is in is called among the others. */
export const OWN_REPOSITORY = "own";

/**
 * What is known of a repository threads may work in: where people's copy of it is on which machine, what it is called,
 * the branch theirs begin at there (`""`: the remote's default one) and the command that sets a new folder up (`""`: none).
 */
export const RepositoryFacts = {
	id: str(),
	machine: MachineId,
	folder: str(),
	name: str(),
	base: str(),
	setup: str(),
};

/** A repository threads may work in (see `RepositoryFacts`). */
export const ProjectRepository = obj(RepositoryFacts);

/** A repository threads may work in (see `ProjectRepository`). */
export type ProjectRepository = Static<typeof ProjectRepository>;

/** A repository to add: people's copy in `folder`, or a project to `clone`. */
export const AddRepository = obj({ folder: opt(LocationInput), clone: opt(CloneInput) });

/** A repository to add (see `AddRepository`). */
export type AddRepository = Static<typeof AddRepository>;

/** Changes to how threads work in a repository. */
export const SetRepository = obj({ id: str(), base: opt(RefText), setup: opt(str({ max: SETUP_MAX })) });

/** Changes to how threads work in a repository (see `SetRepository`). */
export type SetRepository = Static<typeof SetRepository>;

/** What a new thread is started with: its name, what to do, the person's own words and, when asked for, its model. */
export const Brief = {
	title: str({ min: 1, max: 200 }),
	brief: Text,
	words: opt(str({ max: TEXT_MAX })),
	model: opt(ModelChoice),
	/** Whether it changes code: then it gets a branch and a folder of its own where the workspace's is a repository. */
	code: opt(bool()),
	/** Whether it only reads: the tools that change files are refused to it, and it gets no branch. */
	readOnly: opt(bool()),
	/** The names of the repositories it works in, the main one first; left out: the workspace's own alone. */
	repositories: opt(arr(str({ min: 1, max: 255 }), { max: REPOSITORIES_EACH })),
};

/** The most suggestions that wait for people at once. */
export const SUGGESTED_MAX = 20;

/** New threads to suggest. */
export const Suggest = obj({ threads: arr(obj(Brief), { min: 1, max: SUGGESTED_MAX }) });

/** What was suggested, by the ids to start or dismiss it with. */
export const Suggested = obj({ suggested: arr(obj({ id: str(), title: str() })) });

/** A new thread the coordinator suggests: its title and what it is to do, in a line. */
export const Suggestion = obj({ id: str(), title: str(), line: str(), readOnly: bool() });

/** A new thread the coordinator suggests (see `Suggestion`). */
export type Suggestion = Static<typeof Suggestion>;

/** What becomes of suggestions. */
export const Decide = { ids: arr(str(), { min: 1, max: SUGGESTED_MAX }), to: oneOf("start", "dismiss") };

/** The most messages to other projects that wait for people at once. */
export const LETTERS_MAX = 20;

/** The most projects people always let a coordinator write to. */
export const LINKS_MAX = 50;

/** The longest message to another project: people read it whole before it goes. */
export const LETTER_MAX = 10_000;

/** A project's name, as people or agents write it. */
const ProjectName = str({ min: 1, max: 200 });

/**
 * What a coordinator writes to another project's: to the one called `project`, or in answer to the message with the id
 * `answers`.
 */
export const Write = obj({
	project: opt(ProjectName),
	answers: opt(str({ min: 1, max: 100 })),
	message: str({ min: 1, max: LETTER_MAX }),
});

/** What a coordinator writes to another project's (see `Write`). */
export type Write = Static<typeof Write>;

/** What became of that: it went, or waits for people to let it go. */
export const Written = obj({ as: oneOf("sent", "waits") });

/** What `Letter` holds. */
export const LetterFacts = { id: str(), project: str(), text: str() };

/**
 * A message that waits for people to let it go, whole: for the one the coordinator calls `project`; `isMaybeThere`: it
 * went before, and nobody knows whether it arrived.
 */
export const Letter = obj({ ...LetterFacts, isMaybeThere: bool() });

/** A message that waits for people to let it go (see `Letter`). */
export type Letter = Static<typeof Letter>;

/** What becomes of such a message, and in which workspace it is heard, by the name people saw. */
export const DecideLetter = obj({
	id: str(),
	to: oneOf("once", "always", "deny"),
	place: opt(str<WorkspaceId>()),
	name: opt(str()),
});

/** What becomes of such a message (see `DecideLetter`). */
export type DecideLetter = Static<typeof DecideLetter>;

/** The most schedules a workspace has. */
export const SCHEDULES_MAX = 20;

/** A time of day, as clocks show it. */
const TimeOfDay = str({ pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" });

/**
 * When a schedule runs: on days of the `week` (1 Monday to 7 Sunday), on a day of every `month` (its last one where it
 * has no such day), every so many `hours`, or `once`; `at` by the clocks of the schedule's time zone.
 */
export const When = union([
	obj({ every: lit("week"), on: arr(int({ min: 1, max: 7 }), { min: 1, max: 7 }), at: TimeOfDay }),
	obj({ every: lit("month"), day: int({ min: 1, max: 31 }), at: TimeOfDay }),
	obj({ every: lit("hours"), hours: int({ min: 1, max: 1_000 }) }),
	obj({ every: lit("once"), date: str({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }), at: TimeOfDay }),
]);

/** When a schedule runs (see `When`). */
export type When = Static<typeof When>;

/** A schedule by its id. */
export const ScheduleNamed = obj({ id: str() });

const Scheduled = {
	id: str(),
	title: Brief.title,
	when: When,
	zone: str(),
	next: EpochMs,
};

/** A schedule as lists show it: a thread that starts `when` says, `next` when that is (`NO_TIME`: it is off). */
export const Schedule = obj(Scheduled);

/** A schedule as lists show it (see `Schedule`). */
export type Schedule = Static<typeof Schedule>;

/** A schedule whole: with what its threads are to do, and whether they only read. */
export const ScheduleWhole = obj({ ...Scheduled, brief: str(), readOnly: bool(), repositories: arr(str()) });

/** A schedule whole (see `ScheduleWhole`). */
export type ScheduleWhole = Static<typeof ScheduleWhole>;

/**
 * A schedule to set: a new one, with a `title`, a `brief` and `when`, or changes to the one with `id`. `zone`: the server's
 * own where a new one leaves it out.
 */
export const SetSchedule = obj({
	id: opt(str()),
	title: opt(Brief.title),
	brief: opt(Brief.brief),
	when: opt(When),
	zone: opt(str({ max: 100 })),
	on: opt(bool()),
	/** `null`: the one new threads begin with. */
	model: opt(union([ModelChoice, nul()])),
	code: Brief.code,
	readOnly: Brief.readOnly,
	repositories: Brief.repositories,
});

/** A schedule to set (see `SetSchedule`). */
export type SetSchedule = Static<typeof SetSchedule>;

/** The longest text a setup proposed for a workspace has: every page of it holds them all. */
export const ADVICE_LONGEST = 8_000;

/** The most schedules and first tasks proposed at once. */
export const ADVICE_SCHEDULES = 5;
export const ADVICE_TASKS = 5;

/** The most parts a proposed setup has: with a command and instructions. */
export const ADVICE_MAX = ADVICE_SCHEDULES + ADVICE_TASKS + 2;

/** What is known of a part of a workspace's setup that a thread proposes: `when` and `zone` of a schedule; `text` is its brief or a task's. */
export const AdviceFacts = {
	id: str(),
	kind: oneOf("command", "instructions", "schedule", "task"),
	title: str(),
	text: str(),
	when: union([When, nul()]),
	zone: str(),
	readOnly: bool(),
};

/** A part of a workspace's setup that a thread proposes (see `AdviceFacts`). */
export const Advice = obj(AdviceFacts);

/** A part of a workspace's setup that a thread proposes (see `Advice`). */
export type Advice = Static<typeof Advice>;

const ProposedThread = { title: Brief.title, brief: str({ min: 1, max: ADVICE_LONGEST }), readOnly: Brief.readOnly };

/** A setup a thread proposes: what each new folder needs, what every session should know, what to do again and again, and first. */
export const Proposal = obj({
	command: opt(str({ min: 1, max: SETUP_MAX })),
	instructions: opt(str({ min: 1, max: ADVICE_LONGEST })),
	schedules: opt(arr(obj({ ...ProposedThread, when: When, zone: opt(str({ max: 100 })) }), { max: ADVICE_SCHEDULES })),
	tasks: opt(arr(obj(ProposedThread), { max: ADVICE_TASKS })),
});

/** A setup a thread proposes (see `Proposal`). */
export type Proposal = Static<typeof Proposal>;

/** What becomes of a part of a proposed setup. */
export const Settle = obj({ id: str(), to: oneOf("accept", "dismiss") });

const Looked = { id: str(), title: str(), when: str(), next: str() };

/** A schedule as the coordinator's agent reads it: `when` and `next` in words. */
export const ScheduleLook = obj(Looked);

/** A schedule as the coordinator's agent reads it (see `ScheduleLook`). */
export type ScheduleLook = Static<typeof ScheduleLook>;

/** A schedule as its agent reads it once it is set: whole. */
export const ScheduleTold = obj({ ...Looked, brief: str(), readOnly: bool(), repositories: arr(str()) });

/** Work that waits for room: its id in the queue, how much is before it, and whether people paused all work. */
export const Waits = obj({ id: str(), before: int(), paused: opt(bool()) });

/**
 * What came of a start: the thread, and its own branch where it gets one, or `shared` where it works in one folder with
 * others; or `queued`, where there was no room yet.
 */
export const Started = obj({ thread: opt(SessionId), branch: opt(str()), shared: opt(bool()), queued: opt(Waits) });

/** What came of telling a thread something: said, or `queued`. */
export const Told = obj({ queued: opt(Waits) });

/**
 * Work that waits for room, in the order it goes: a new thread's title, or the `thread` (else `""`) it is to be told;
 * `why`: what keeps it from starting though there is room (`""`: nothing).
 */
export const QueuedWork = obj({ id: str(), title: str(), thread: str(), why: str() });

/** Work that waits for room (see `QueuedWork`). */
export type QueuedWork = Static<typeof QueuedWork>;

/**
 * What people may be told of: a question (`asks`), work that can't go on without them (`fails`), a pull request ready for
 * `review`, and a thread that is `done`.
 */
export const ALERT_EVENTS = ["asks", "fails", "review", "done"] as const;

/** What people may be told of (see `ALERT_EVENTS`). */
export const AlertEvent = oneOf(...ALERT_EVENTS);

/** What people may be told of (see `AlertEvent`). */
export type AlertEvent = Static<typeof AlertEvent>;

/** What people are told of until they choose. */
export const FIRST_ALERTS: readonly AlertEvent[] = ["asks", "fails", "review"];

/** How a service takes alerts: as ntfy does, as Slack does, or as JSON (`title`, `text`, `link`). */
export const ALERT_FORMS = ["ntfy", "slack", "json"] as const;

/** How a service takes alerts (see `ALERT_FORMS`). */
export const AlertForm = oneOf(...ALERT_FORMS);

/** How a service takes alerts (see `AlertForm`). */
export type AlertForm = Static<typeof AlertForm>;

/** The most notices a page is given: the newest. */
export const NOTICES_MAX = 20;

/** What is known of a notice: in which `session` it was, called `name` then, its words, its pull request's `url` (else `""`). */
export const NoticeFacts = {
	id: str(),
	event: AlertEvent,
	session: SessionId,
	name: str(),
	text: str(),
	url: str(),
	at: EpochMs,
};

/** Something people are told of (see `NoticeFacts`). */
export const Notice = obj(NoticeFacts);

/** Something people are told of (see `Notice`). */
export type Notice = Static<typeof Notice>;

/**
 * What people are told of, and where: `to` the server of the address (`""`: none), whose rest is as good as a password;
 * `trouble`: what keeps alerts from arriving there, the status it answered or `away` (`""`: nothing).
 */
export const AlertsShown = obj({ events: arr(AlertEvent), to: str(), trouble: str() });

/** What people are told of, and where (see `AlertsShown`). */
export type AlertsShown = Static<typeof AlertsShown>;

/** Changes to what people are told of; `address` `""` for none, `base` the address the page is open at, for links where Pi has no public one. */
export const SetAlerts = obj({
	events: opt(arr(AlertEvent, { max: ALERT_EVENTS.length })),
	address: opt(str({ max: 2_000 })),
	form: opt(AlertForm),
	base: opt(str({ max: 500 })),
});

/** Changes to what people are told of (see `SetAlerts`). */
export type SetAlerts = Static<typeof SetAlerts>;

/** The most notes a workspace remembers: every session reads their list. */
export const MEMORY_MAX = 50;

/** How long what is kept of a note may be. */
export const MEMORY_LONGEST = { name: 80, summary: 160, text: 8_000 };

/** A note as it is kept: found by its `name`, `summary` says in a line what it tells, `text` is what it says. */
export const MemoryInput = {
	name: str({ min: 1, max: MEMORY_LONGEST.name }),
	summary: str({ min: 1, max: MEMORY_LONGEST.summary }),
	text: str({ min: 1, max: MEMORY_LONGEST.text }),
};

/** Names a note. */
export const MemoryNamed = obj({ name: MemoryInput.name });

/** A note to keep: a new one, or in place of the one of its name whose `version` is given. */
export const MemoryChange = obj({ ...MemoryInput, version: opt(str()) });

/** A note to keep (see `MemoryChange`). */
export type MemoryChange = Static<typeof MemoryChange>;

/** Names a note to drop, as it was read. */
export const MemoryRead = obj({ name: MemoryInput.name, version: str() });

/** Names a note to drop (see `MemoryRead`). */
export type MemoryRead = Static<typeof MemoryRead>;

/** Who kept a note as it is now. */
export const MemoryBy = oneOf("person", "coordinator", "thread");

const Head = { name: str(), summary: str(), by: MemoryBy, at: EpochMs };

/** What a list shows of a note: who kept it as it is, and when. */
export const MemoryHead = obj(Head);

/** What a list shows of a note (see `MemoryHead`). */
export type MemoryHead = Static<typeof MemoryHead>;

/** A note whole; who gives its `version` back may replace it, unless someone else did meanwhile. */
export const MemoryNote = obj({ ...Head, text: str(), version: str() });

/** A note whole (see `MemoryNote`). */
export type MemoryNote = Static<typeof MemoryNote>;

/** The most files and folders a workspace names: every session reads where they are. */
export const FILES_MAX = 50;

/** The longest a file's name may be, and what is said of it. */
export const FILE_LONGEST = { name: 255, about: 160 };

/** What is known of a file or folder: where it is on which machine, what people call it and what it is for (`""`: not said). */
export const FileFacts = {
	id: str(),
	machine: MachineId,
	path: str(),
	kind: oneOf("file", "folder"),
	name: str(),
	about: str(),
};

/** A file or folder people added for all sessions here (see `FileFacts`). */
export const ProjectFile = obj(FileFacts);

/** A file or folder people added (see `ProjectFile`). */
export type ProjectFile = Static<typeof ProjectFile>;

/** A file or folder to add: `name` where it isn't to be called as it is named there. */
export const AddFile = obj({
	machine: MachineId,
	path: FilePath,
	name: opt(str({ min: 1, max: FILE_LONGEST.name })),
});

/** A file or folder to add (see `AddFile`). */
export type AddFile = Static<typeof AddFile>;

/** What a file is for, in a line, in place of what it `was` said to be for: as it was read. */
export const DescribeFile = obj({
	id: str(),
	was: str({ max: FILE_LONGEST.about }),
	about: str({ max: FILE_LONGEST.about }),
});

/** What a file is for (see `DescribeFile`). */
export type DescribeFile = Static<typeof DescribeFile>;

/** Where queued work goes: before all others, or out. */
export const Arrange = { id: str(), to: oneOf("first", "out") };

/** What to look at: `all` with the older resolved threads, too, `usage` with what was spent. */
export const Looking = obj({ all: opt(bool()), usage: opt(bool()) });

/**
 * The threads as the coordinator's agent looks at them: how many may work at once, how many do, each, and what waits
 * for room.
 */
export const Threads = obj({
	limit: int(),
	working: int(),
	paused: opt(bool()),
	threads: arr(ThreadLook),
	/** How many more there are, all resolved before those listed. */
	more: opt(int()),
	queue: arr(QueuedWork),
	/** What it suggested and nobody decided on yet. */
	suggested: opt(arr(Suggestion)),
	/** The threads that start by themselves again and again. */
	schedules: opt(arr(ScheduleLook)),
	/** What it wrote to other projects and nobody let go yet, each in a line. */
	letters: opt(arr(obj({ project: str(), line: str() }))),
	/** What all sessions there ever were spent together, and the coordinator's own of that, where it was asked for. */
	usage: opt(obj({ all: SpentLook, coordinator: SpentLook })),
});

/** What `Link` holds. */
export const LinkFacts = { to: str(), name: str() };

/** A project the coordinator may write to by itself: its Coordinator's id and its name as it was then. */
export const Link = obj(LinkFacts);

/** A project the coordinator may write to by itself (see `Link`). */
export type Link = Static<typeof Link>;

/**
 * What a report is of: a run and how it ended, something that happened unseen (`missed`), or what a session did before it
 * became a thread here (`joined`).
 */
export const Outcome = union([RunOutcome, lit("missed"), lit("joined")]);

/** What a report is of (see `Outcome`). */
export type Outcome = Static<typeof Outcome>;

/**
 * A Coordinator: one per coordinated workspace, made with it and fixed there; the sessions right below the workspace
 * are its threads. `goal` what the work is for, `session` the coordinator's own session (`null` until it is made),
 * `limit` how many threads may work at once (kept by the server, not a request to the agent), `threads` its notes on
 * those the caller sees. A person who only has one of its threads reads `null` and nothing of all this: the thread is
 * theirs, the workspace isn't.
 *
 * Who may do what follows the roles at the place: a Viewer reads, a Participant marks threads resolved (and, by the
 * sessions' own rules, writes to the coordinator and the threads and answers their questions), an Editor configures.
 * Coordinate and Report are the agents': the server lets only the coordinator's own session coordinate and lets a
 * session report only for itself.
 */
export const CoordinatorKind = coordinatorPlugin.thing("coordinator", {
	version: 1,
	override: true,
	state: {
		goal: union([Goal, nul()]),
		session: union([SessionId, nul()]),
		limit: union([int({ min: 1, max: LIMIT_MAX }), nul()]),
		threads: listOf(ThreadNote),
		/** Whether all work is paused. */
		paused: bool(),
		/** What the workspace remembers, by name. */
		memory: arr(MemoryHead),
		/** The files and folders people added, by when they did. */
		files: arr(ProjectFile),
		/** The repositories threads may work in beside the workspace's own, by when they were added. */
		repositories: arr(ProjectRepository),
		/** How threads work on code. */
		work: union([WorkShown, nul()]),
		/** The threads' own folders: those of threads the caller sees, and of ones archived since. */
		folders: listOf(ThreadFolder),
		/** The pull requests of threads the caller sees, one of each repository a thread works in. */
		pulls: listOf(ThreadPull),
		/**
		 * What keeps GitHub's command `gh` from telling of the pull requests of threads the caller sees: `missing` or
		 * `signedOut` on the threads' machine, or its own words, which name a repository (`""`: nothing).
		 */
		gh: whileFollowed(str()),
		/** What waits for room. */
		queue: listOf(QueuedWork),
		/** What the coordinator suggests to start. */
		suggested: whileFollowed(arr(Suggestion)),
		/** The schedules, by when they were made. */
		schedules: whileFollowed(arr(Schedule)),
		/** The newest of what people are told of, in threads the caller sees. */
		notices: whileFollowed(arr(Notice)),
		/** What people are told of, and where. */
		alerts: whileFollowed(union([AlertsShown, nul()])),
		/** The threads that only read. */
		readOnly: whileFollowed(arr(SessionId)),
		/** Whether the calling session is one of those. */
		onlyReads: bool(),
		/** The setup a thread proposes, until people settle it. */
		advice: whileFollowed(arr(Advice)),
		/** Whether the calling session is a thread that was asked for one. */
		explores: bool(),
		/** What waits to go to other projects. */
		letters: whileFollowed(arr(Letter)),
		/** The projects the coordinator may write to by itself. */
		links: whileFollowed(arr(Link)),
		/** What the sessions here spent. */
		usage: whileFollowed(union([UsageShown, nul()])),
		/** The sessions that wait for a usage limit. */
		limits: whileFollowed(arr(Limited)),
	},
	methods: {
		setGoal: method(obj({ goal: Goal }), nul()),
		setLimit: method(obj({ limit: int({ min: 1, max: LIMIT_MAX }) }), nul()),
		/** Stops the threads at work and holds what is to begin, or has it all go on: a person's to do. */
		setPaused: method(obj({ paused: bool() }), nul()),
		/** Changes how threads work on code, a person's alone: the set-up command runs on the machine. */
		setWork: method(
			obj({
				base: opt(RefText),
				prefix: opt(RefText),
				setup: opt(str({ max: SETUP_MAX })),
				drafts: opt(bool()),
				follows: opt(bool()),
			}),
			nul(),
		),
		/** A note whole, by its name. */
		recall: method(MemoryNamed, MemoryNote),
		/** Keeps a note. */
		remember: method(MemoryChange, nul()),
		/** Drops a note, unless someone changed it since it was read. */
		forget: method(MemoryRead, nul()),
		/** Names a file or folder to all sessions here; one that is named already stays as it is. */
		addFile: method(AddFile, nul()),
		/** Says what a file is for. */
		describeFile: method(DescribeFile, nul()),
		/** Names a file to nobody any more; it stays where it is. */
		dropFile: method(obj({ id: str() }), nul()),
		/** Names a repository threads may work in; a person's to do, who may use its computer. */
		addRepository: method(AddRepository, nul()),
		/** Changes how threads work in one: that person's to do, too. */
		setRepository: method(SetRepository, nul()),
		/** Drops one from the list; it stays where it is, and threads that work in it go on. */
		dropRepository: method(obj({ id: str() }), nul()),
		/** Marks a thread resolved, or opens it again. */
		setResolved: method(obj({ thread: SessionId, resolved: bool() }), nul()),
		/** Puts queued work before all others, or takes it out. */
		arrange: method(obj(Arrange), nul()),
		/** Suggests threads, which people start or dismiss. */
		suggest: method(Suggest, Suggested),
		/** Starts or dismisses what was suggested. */
		decide: method(obj(Decide), nul()),
		/** A schedule whole. */
		scheduled: method(ScheduleNamed, ScheduleWhole),
		/** Makes a schedule, or changes one; gives it as it is then. */
		schedule: method(SetSchedule, ScheduleWhole),
		/** Drops a schedule; what it started stays. */
		unschedule: method(ScheduleNamed, nul()),
		/** Changes what people are told of, and where: a person's to do. */
		setAlerts: method(SetAlerts, nul()),
		/** Sends an alert that says it is a test; refused with what is in the way. */
		testAlert: method(obj({}), nul()),
		/** Has a thread that only read change files from now on: a person's to do. */
		letWrite: method(obj({ thread: SessionId }), nul()),
		/** Has a thread look through the workspace's project and propose a setup: a person's to do. */
		explore: method(obj({}), nul()),
		/** Proposes a setup: that thread's to do, in place of what it proposed before; its tasks are suggestions. */
		propose: method(Proposal, nul()),
		/** Accepts or dismisses a part of it: a person's to do. */
		settle: method(Settle, nul()),
		/** Writes to another project's coordinator, once people let it go. */
		write: method(Write, Written),
		/** Lets such a message go, once or from now on, or turns it down: a person's to do, who may write there. */
		decideLetter: method(DecideLetter, nul()),
		/** Has what goes to a project wait for people again. */
		dropLink: method(obj({ to: str() }), nul()),
		/** Whether a session is of another project: Roam's own messages don't go there. */
		isElsewhere: method(obj({ session: SessionId }), bool()),
		/** Starts a thread: a new session in the workspace with `brief` as its first input, `words` the person's own. */
		start: method(obj(Brief), Started),
		/** Gives a thread more to do or to know; `steer`: into the run under way. */
		tell: method(obj({ thread: SessionId, message: Text, steer: opt(bool()) }), Told),
		/** Stops what a thread does now. */
		stop: method(obj({ thread: SessionId }), obj({ stopped: bool() })),
		/** The threads as they stand. */
		look: method(Looking, Threads),
		/** A thread's newest answers. */
		answers: method(obj({ thread: SessionId, entries: opt(int({ min: 1, max: 100 })) }), ControlAnswer),
		/** What was said in a thread after an entry, by whom. */
		messages: method(obj({ thread: SessionId, ...MessagesFrom }), ThreadWords),
		/** One message in a thread whole. */
		message: method(obj({ thread: SessionId, ...TextFrom }), EntryText),
		/** The calling thread's own line. */
		note: method(obj({ line: Line }), nul()),
		/**
		 * Waits until the calling thread's own folder is ready, made again where it was taken away; gives what the thread
		 * should know of that before it goes on (`""`: nothing). `at`: where the thread works now, elsewhere maybe.
		 */
		ready: method(obj({ at: opt(union([Location, nul()])) }), str()),
		/** A run of the calling session ended. */
		ended: method(Run, nul()),
		/** All that the calling session spent so far; whether that was kept. */
		spent: method(obj(SPENT), bool()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"goal",
				"session",
				"limit",
				"threads",
				"work",
				"gh",
				"folders",
				"pulls",
				"queue",
				"suggested",
				"schedules",
				"scheduled",
				"notices",
				"alerts",
				"readOnly",
				"onlyReads",
				"advice",
				"explores",
				"paused",
				"memory",
				"recall",
				"files",
				"repositories",
				"letters",
				"links",
				"isElsewhere",
				"usage",
				"limits",
			],
			atLeast: viewer,
		},
		mark: {
			label: messages.message("tickMark"),
			gives: ["read", "setResolved", "arrange", "decide", "letWrite"],
			atLeast: participant,
		},
		coordinate: {
			label: messages.message("tickCoordinate"),
			for: "agents",
			gives: [
				"mark",
				"start",
				"suggest",
				"schedule",
				"unschedule",
				"write",
				"tell",
				"stop",
				"look",
				"answers",
				"messages",
				"message",
			],
			atLeast: participant,
		},
		report: {
			label: messages.message("tickReport"),
			for: "agents",
			gives: ["read", "note", "propose", "ready", "ended", "spent", "remember", "forget"],
			atLeast: participant,
		},
		configure: {
			label: messages.message("tickConfigure"),
			gives: [
				"mark",
				"setGoal",
				"setLimit",
				"setPaused",
				"setWork",
				"remember",
				"forget",
				"schedule",
				"unschedule",
				"setAlerts",
				"testAlert",
				"addFile",
				"describeFile",
				"dropFile",
				"addRepository",
				"setRepository",
				"dropRepository",
				"explore",
				"settle",
				"decideLetter",
				"dropLink",
			],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({ goal: opt(Goal), explore: opt(bool()) }),
});

/** A Coordinator's id. */
export type CoordinatorId = IdOf<typeof CoordinatorKind>;

/** A Coordinator's id as a schema. */
export const CoordinatorId = str<CoordinatorId>();

/**
 * What lists show of a coordinated workspace beside its name: its coordinator's own session (`""` until it is made),
 * which is no thread. Its row's `touchedAt` is when something was last said or done in it.
 */
export const CoordinatedSummary = defineSummary({ version: 1, schema: obj({ session: str() }), fields: [] });

/**
 * A coordinated workspace: opens with the app, wherever it is made or moved; made with its Coordinator, its session
 * defaults (where its sessions work: `location`, or the clone of the project `clone` names, the nearest defaults' when
 * both are left out) and, right after, its
 * coordinator's session. The threads are the other sessions right below it.
 */
export const CoordinatedWorkspace = coordinatorPlugin.workspace("workspace", {
	leaf: false,
	make: { atLeast: editor },
	input: obj({
		goal: opt(Goal),
		location: opt(LocationChoiceInput),
		clone: opt(CloneInput),
		/** Whether a thread looks through the project first and proposes a setup. */
		explore: opt(bool()),
		/** What its coordinator and its threads begin with; left out, the nearest defaults' (see `modelOffered` for none). */
		model: opt(ModelChoice),
		private: opt(bool()),
	}),
	showsThings: true,
	summary: CoordinatedSummary,
});

/** What agents make for people to read, use or draw on. */
export const RESULT_KINDS = [DocumentKind, WidgetKind, BoardKind];

/** What a workspace and its threads made for people: documents, widgets and boards, the newest first. */
export const Results = coordinatorPlugin.selection("results", {
	kinds: RESULT_KINDS,
	depth: "everything",
	sort: [{ by: "madeAt", dir: "desc" }],
});

/** The agents' tool that makes a coordinated workspace, as its switch. */
export const COORDINATOR_SWITCHES = ["make"] as const;

/** The agents' tools over coordinated workspaces: a switch per tool, so a place can keep them from its agents. */
export const CoordinatorToolsKind = coordinatorPlugin.thing(
	"tools",
	toolSwitches(COORDINATOR_SWITCHES, "Project coordinator tools"),
);

/** Something for people that lives in a thread: a document, a widget or a board. */
export type Made = { readonly thing: ThingId; readonly kind: KindName; readonly name: string };

/** A thread's report as its entry holds it (see `ReportEntry`); `made`: what is there to look at in the thread. */
export type ReportData = {
	readonly thread: SessionId;
	readonly outcome: Outcome;
	readonly text: string;
	readonly made?: Made[];
	/** The thread said that nothing is needed of the coordinator, which was not woken for it. */
	readonly quiet?: boolean;
};

/**
 * A thread's report in the coordinator's transcript: which thread, how its run ended and its words, drawn under the
 * thread's name (a changed shape is a new entry kind; the agent reads the text `reportText` makes of it).
 */
export const ReportEntry = coordinatorPlugin.entry<ReportData>("report");
