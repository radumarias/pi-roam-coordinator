// The agents' tools: the coordinator's for its threads (start, tell, look, answers, stop, queue, suggest, decide,
// schedule, unschedule, resolve) and for other projects' coordinators (write), a thread's
// (note, quiet) and both's for what the workspace remembers (recall, remember, forget). Each is only in the main conversation and opens the Coordinator for its call as the agents; the server decides
// who may do what. Those that hand work out (start, tell) are offered to the model itself, as the tools that read and
// write files are: what it had to look up first was passed over for those. The rest is behind code mode in the
// Coordinator's namespace.

import { arr, bool, type Ctx, int, obj, opt, type PiRoamPrincipal, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ControlAnswer } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, type HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Arrange,
	Brief,
	type CoordinatorId,
	CoordinatorKind,
	Decide,
	EntryText,
	Line,
	Looking,
	MemoryChange,
	MemoryNamed,
	MemoryNote,
	MemoryRead,
	MessagesFrom,
	Proposal,
	SCHEDULES_MAX,
	ScheduleNamed,
	ScheduleTold,
	SetSchedule,
	Started,
	SUGGESTED_MAX,
	Suggest,
	Suggested,
	TextFrom,
	Threads,
	ThreadWords,
	Told,
	Write,
	Written,
} from "./contract.ts";
import { lookOfSchedule } from "./schedule.ts";
import { toolName } from "./tool-names.ts";

/** Where a thread's id comes from, as the tools' descriptions say it. */
const THREAD_FROM = `\`thread\` from ${toolName("start")}'s answer, ${toolName("look")} or a report`;

/** The Coordinator `coordinator` with Coordinate, for one call. */
const coordinating = (coordinator: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) =>
	getThingWith(CoordinatorKind, coordinator, "coordinate", ctx);

/** The Coordinator `coordinator` with Report, for one call. */
const reporting = (coordinator: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) =>
	getThingWith(CoordinatorKind, coordinator, "report", ctx);

/** The tool that reads what the workspace remembers. */
export const recallTool = (coordinator: CoordinatorId): HarnessTool =>
	defineTool({
		name: toolName("recall"),
		description:
			"One of the workspace's notes whole, by its `name` from the list you were given. Answers " +
			"`{ name, summary, text, by, at, version }`: `by` who kept it, a person, the coordinator or a thread.",
		parameters: MemoryNamed,
		structuredOutputSchema: MemoryNote,
		scope: "main",
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await reporting(coordinator, ctx)).recall(args, ctx), context)),
	});

/** The tools for what the workspace remembers, the coordinator's and every thread's. */
export function memoryTools(coordinator: CoordinatorId): readonly HarnessTool[] {
	const held = (ctx: Ctx<PiRoamPrincipal>) => reporting(coordinator, ctx);
	return [
		recallTool(coordinator),
		defineTool({
			name: toolName("remember"),
			description:
				"Keeps a note for all sessions of this workspace, also later ones: `name` a short name, `summary` in one line what " +
				"it tells and when to read it, `text` what it says, in full. To correct or add to one that is there, " +
				`${toolName("recall")} it first and give its \`version\` back with the whole new text. Answers \`{}\`.`,
			parameters: MemoryChange,
			structuredOutputSchema: obj({}),
			scope: "main",
			execute: async (args, _api, context) => {
				await chord(async (ctx) => (await held(ctx)).remember(args, ctx), context);
				return answered({});
			},
		}),
		defineTool({
			name: toolName("forget"),
			description:
				"Drops one of the workspace's notes that is wrong or no longer so: its `name`, and the `version` " +
				`${toolName("recall")} gave you. Answers \`{}\`.`,
			parameters: MemoryRead,
			structuredOutputSchema: obj({}),
			scope: "main",
			execute: async (args, _api, context) => {
				await chord(async (ctx) => (await held(ctx)).forget(args, ctx), context);
				return answered({});
			},
		}),
	];
}

/** The coordinator's tools over `coordinator`'s threads. */
export function coordinatorTools(coordinator: CoordinatorId): readonly HarnessTool[] {
	return [
		start(coordinator),
		tell(coordinator),
		...reading(coordinator),
		stop(coordinator),
		resolve(coordinator),
		queue(coordinator),
		suggest(coordinator),
		decide(coordinator),
		schedule(coordinator),
		unschedule(coordinator),
		write(coordinator),
	];
}

function start(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("start"),
		description:
			"Starts a thread: a session of its own in this workspace that works on `brief`, beside the others. `title` a " +
			"short name people recognize the work by; `brief` what to do, what it needs to know and what the result should " +
			"be (it sees none of this conversation); `words` the person's own words, unchanged, only when all of what they wrote is this one thread's; leave it out when you split a message; `model` only " +
			"when a person asked for one (ids from pi__providers__model_provider__models); `readOnly: true` for one that only looks something up, checks or plans: it can't change files; `repositories` the names of those it needs, where your list has any, the one it mostly works in first: left out, it works in the workspace's own alone. Its report comes to you by " +
			"itself when its run ends, or, when it says that it needs nothing of you, with whatever wakes you next: so say in `brief` when you go on with its result. While as many threads work as the workspace allows, it waits in the queue and starts by itself: then the answer is `{ queued: { id, before } }`, `before` how much goes first, and `paused: true` in it when people paused all work. Else `{ thread, branch, shared }`: `branch` its own where it gets one, `shared` where it works in one folder with others.",
		parameters: obj(Brief),
		structuredOutputSchema: Started,
		direct: true,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).start(args, ctx), context)),
	});
}

function tell(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("tell"),
		description:
			`Gives a thread more to do or to know (${THREAD_FROM}), also an idle or resolved one, which goes on with what ` +
			"it knows. While it works, the message waits for the run's end; `steer: true` puts it into the run under way. " +
			"Waking an idle one while as many threads work as the workspace allows waits in the queue and goes by itself: " +
			"then the answer is `{ queued: { id, before } }`, with `paused: true` in it when people paused all work, else `{}`.",
		parameters: obj({ thread: SessionId, message: str({ min: 1, max: 100_000 }), steer: opt(bool()) }),
		structuredOutputSchema: Told,
		direct: true,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).tell(args, ctx), context)),
	});
}

/** The tools that only read. */
function reading(coordinator: CoordinatorId): readonly HarnessTool[] {
	return [
		defineTool({
			name: toolName("look"),
			description:
				"The workspace's threads as they stand, the last active first: `state` preparing (its folder is being made ready), working, asking (it waits for a person's answer), idle, failed or stopped, " +
				"`line` where each says it stands, `branch` its own git branch (of that name in each of `repositories`, where it works in several), `pulls` its pull requests, `goesOnAt` when one that reached its model's usage limit goes on by itself (`stop` or resolve it to keep it from that), `readOnly` one that changes no files, `resolved` (`more`: how many older resolved ones aren't listed, `look({ all: true })` lists them, too), who started it (people start threads too); and `limit`, how " +
				"many may work at once, with `working`, how many do; `queue` what waits for room, the next one first, `why` what keeps one from starting; `suggested` what you suggested and nobody decided on yet; `schedules` the threads that start by themselves, with when each does next. With `usage: true` also what was spent, in dollars at list prices, which is counted as they work and may lag a little: `usage` of each thread (one without isn't counted yet), and of `all` that ever were together, the `coordinator`'s own among it. Sessions people made Private are not among them.",
			parameters: Looking,
			structuredOutputSchema: Threads,
			scope: "main",
			replay: "safe",
			execute: async (args, _api, context) =>
				answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).look(args, ctx), context)),
		}),
		defineTool({
			name: toolName("answers"),
			description:
				`A thread's newest final answers, whole (${THREAD_FROM}), oldest first, each with whom it answered, among ` +
				"its newest `entries` entries (1 when left out, at most 100: each message and tool result is one). Answers " +
				"`{ state, answers }`.",
			parameters: obj({ thread: SessionId, entries: opt(int({ min: 1, max: 100 })) }),
			structuredOutputSchema: ControlAnswer,
			scope: "main",
			replay: "safe",
			execute: async (args, _api, context) =>
				answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).answers(args, ctx), context)),
		}),
		defineTool({
			name: toolName("read"),
			description:
				`What was said in a thread (${THREAD_FROM}), by people, agents and itself, the oldest first: \`after\` an entry ` +
				"(from its start when left out). Answers `{ messages: [{ entry, by, text, cut }], more }`: with `more`, read " +
				"on after the last one; `cut`: only its start.",
			parameters: obj({ thread: SessionId, ...MessagesFrom }),
			structuredOutputSchema: ThreadWords,
			scope: "main",
			replay: "safe",
			execute: async (args, _api, context) =>
				answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).messages(args, ctx), context)),
		}),
		defineTool({
			name: toolName("message"),
			description:
				`One message in a thread whole (${THREAD_FROM}; \`entry\` from ${toolName("read")} or a report), from ` +
				"character `from` on (0 when left out), at most 50,000 characters. Answers `{ text, more }`: `more` how many " +
				"characters follow.",
			parameters: obj({ thread: SessionId, ...TextFrom }),
			structuredOutputSchema: EntryText,
			scope: "main",
			replay: "safe",
			execute: async (args, _api, context) =>
				answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).message(args, ctx), context)),
		}),
	];
}

function stop(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("stop"),
		description:
			`Stops what a thread does now (${THREAD_FROM}); it keeps what it has and takes more with ${toolName("tell")}. ` +
			"What it was told and hasn't heard yet is off: what waited for room is gone, so say it again if it still " +
			"counts; what waited for its folder it hears with what you tell it next. " +
			"Answers `{ stopped }`: false when there was nothing to stop.",
		parameters: obj({ thread: SessionId }),
		structuredOutputSchema: obj({ stopped: bool() }),
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).stop(args, ctx), context)),
	});
}

function resolve(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("resolve"),
		description:
			`Marks a thread resolved (${THREAD_FROM}): its work is done and accepted, and it moves out of people's way in ` +
			"the overview. `resolved: false` opens it again. Answers `{}`.",
		parameters: obj({ thread: SessionId, resolved: opt(bool()) }),
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async ({ thread, resolved }, _api, context) => {
			const args = { thread, resolved: resolved ?? true };
			await chord(async (ctx) => (await coordinating(coordinator, ctx)).setResolved(args, ctx), context);
			return answered({});
		},
	});
}

function queue(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("queue"),
		description:
			`Changes what waits for room (\`id\` from ${toolName("start")}'s or ${toolName("tell")}'s answer, or ` +
			`${toolName("look")}): \`to\` "first" has it go next, "out" takes it out, to start again as something else, say. ` +
			"Answers `{}`.",
		parameters: obj(Arrange),
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await coordinating(coordinator, ctx)).arrange(args, ctx), context);
			return answered({});
		},
	});
}

function suggest(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("suggest"),
		description:
			"Suggests threads instead of starting them: they stand in the list beside this conversation, where people start or " +
			`dismiss each. \`threads\`: each as ${toolName("start")} takes it, with its whole \`brief\`, in the order you would ` +
			`do them, at most ${SUGGESTED_MAX} at once. Answers \`{ suggested: [{ id, title }] }\`.`,
		parameters: Suggest,
		structuredOutputSchema: Suggested,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).suggest(args, ctx), context)),
	});
}

function decide(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("decide"),
		description:
			`Starts or dismisses what you suggested, only when a person says so: \`ids\` from ${toolName("suggest")}'s answer or ` +
			`${toolName("look")}, \`to\` "start" or "dismiss". They start by themselves, in order, once there is room. Answers \`{}\`.`,
		parameters: obj(Decide),
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await coordinating(coordinator, ctx)).decide(args, ctx), context);
			return answered({});
		},
	});
}

function write(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("write"),
		description:
			"Writes `message` to the coordinator of another project, which sees nothing else of this one: say who you are and all " +
			"it needs. `project`: the project's name as people say it; or `answers`: the id of a message from another project, to " +
			'answer that one, once. Answers `{ as: "sent" }`, or `{ as: "waits" }` until a person here read it and lets it go: then ' +
			"it is sent by itself, never write it again. What the other one answers comes to you by itself.",
		parameters: Write,
		structuredOutputSchema: Written,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).write(args, ctx), context)),
	});
}

function schedule(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("schedule"),
		description:
			`Has a thread start by itself at set times, however long this conversation rests: \`title\`, \`brief\`, \`model\`, \`readOnly\`, \`code\` and \`repositories\` as ${toolName("start")} takes them, each run a new thread that knows only that brief. ` +
			'`when`: `{ every: "week", on: [1, 2, 3, 4, 5], at: "09:00" }` (1 Monday to 7 Sunday), `{ every: "month", day: 1, at: "09:00" }`, ' +
			'`{ every: "hours", hours: 6 }` or `{ every: "once", date: "2027-01-31", at: "09:00" }`; `zone` the time zone people mean, like "Europe/Berlin", ' +
			`this computer's when left out. With \`id\` (from ${toolName("look")}) it changes what you give of that one; \`on: false\` rests it, \`model: null\` takes a model back. At most ${SCHEDULES_MAX}. ` +
			"Answers `{ id, title, when, next, brief, readOnly, repositories }`: tell people when it runs first, with the time zone. Its `id` alone changes nothing: " +
			"read its `brief` that way before you write another, which takes the place of the whole.",
		parameters: SetSchedule,
		structuredOutputSchema: ScheduleTold,
		scope: "main",
		execute: async (args, _api, context) => {
			const kept = await chord(async (ctx) => (await coordinating(coordinator, ctx)).schedule(args, ctx), context);
			const { brief, readOnly, repositories } = kept;
			return answered({ ...lookOfSchedule(kept), brief, readOnly, repositories });
		},
	});
}

function unschedule(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("unschedule"),
		description: `Drops a schedule for good (\`id\` from ${toolName("look")}); the threads it started stay. Answers \`{}\`.`,
		parameters: ScheduleNamed,
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await coordinating(coordinator, ctx)).unschedule(args, ctx), context);
			return answered({});
		},
	});
}

/** Has a thread say that its report needs nothing of the coordinator: that it was called is all of it (`run-end.ts`). */
export function quietTool(): HarnessTool {
	return defineTool({
		name: toolName("quiet"),
		description:
			"Says that this run's report needs nothing of the coordinator, right before your final answer: the work is done as " +
			"asked, and nothing is to decide, missing or uncertain. Call it by itself, and nothing after it. People see the report at once; the coordinator reads it " +
			"when it is next at work. Never when your task says that it goes on with your result. Answers `{}`.",
		parameters: obj({}),
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async () => answered({}),
	});
}

/** The most files one list holds. */
const LISTED_MAX = 2_000;

/** Lists the project's files: of the thread asked for a setup, which runs no commands (`own-work.ts`). */
export function listTool(): HarnessTool {
	return defineTool({
		name: toolName("list"),
		description:
			"Lists the files and folders (`/` at their end) in your folder and all below, without what git ignores; `path` a folder in it. " +
			`Answers \`{ files, cut }\`, \`cut: true\` where not all below are there, only what is right in the folder and the first below: ask for a folder in it then.`,
		parameters: obj({ path: opt(str({ max: 4_096 })) }),
		structuredOutputSchema: obj({ files: arr(str()), cut: opt(bool()) }),
		direct: true,
		execute: async ({ path = "." }, { env }, context) => {
			const at = env === undefined ? undefined : await env.absolutePath(path, context);
			if (env === undefined || at === undefined || !at.ok) throw new Error(`coordinator: can't list ${path}`);
			const options = { exclude: ["node_modules"], maxEntries: LISTED_MAX };
			let below: string[] = [];
			const all = await env.listFiles?.(at.value, options, context);
			if (all?.ok) {
				below = all.value.entries.map(({ path, kind }) => (kind === "directory" ? `${path}/` : path));
				if (!all.value.truncated) return answered({ files: below });
			}
			// Cut in the middle of a large folder, or on a machine that can't list all below: first what is right in it.
			const here = await env.listDir(at.value, context);
			if (!here.ok) throw new Error(`coordinator: can't list ${path}: ${here.error.message}`);
			const right = here.value
				.filter(({ name }) => name !== ".git")
				.map(({ name, kind }) => (kind === "directory" ? `${name}/` : name));
			return answered({ files: [...new Set([...right.toSorted(), ...below])].slice(0, LISTED_MAX), cut: true });
		},
	});
}

/** Proposes a setup for the workspace: of the thread that was asked to (`advice.ts`). */
export function proposeTool(coordinator: CoordinatorId): HarnessTool {
	return defineTool({
		name: toolName("propose"),
		description:
			"Proposes a setup for this workspace, for people to accept or dismiss part by part; give only what you are sure " +
			"helps, all in one call. `command` a shell command that makes a fresh copy of the repository ready to work in, run in " +
			"each new thread's folder (`npm ci`); `instructions` what every session here should know and can't easily find out: how to build, " +
			"test and check, and which conventions hold, in a few lines; `schedules` what should be done again and again, each " +
			'`{ title, brief, when, zone, readOnly }`, `when` like `{ every: "week", on: [1, 2, 3, 4, 5], at: "09:00" }` (1 Monday) or ' +
			'`{ every: "month", day: 1, at: "09:00" }`; `tasks` what to do first, each `{ title, brief, readOnly }`. Every brief stands alone: its thread knows nothing ' +
			"else. Called again, it takes the place of what you proposed before and nobody decided on. Answers `{}`.",
		parameters: Proposal,
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await reporting(coordinator, ctx)).propose(args, ctx), context);
			return answered({});
		},
	});
}

/** A thread's own line in the overview. */
export function noteTool(coordinator: CoordinatorId): HarnessTool {
	return defineTool({
		name: toolName("note"),
		description:
			"Says in one short line where your work stands, for the people and the coordinator looking at the workspace's " +
			'threads ("3 of 5 files converted, tests next"). For long work, at its milestones; your final answer sets the ' +
			"line by itself. Answers `{}`.",
		parameters: obj({ line: Line }),
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async ({ line }, _api, context) => {
			await chord(async (ctx) => (await reporting(coordinator, ctx)).note({ line }, ctx), context);
			return answered({});
		},
	});
}
