// The agents' tools: the coordinator's for its threads (start, tell, look, answers, stop, resolve) and a thread's one
// (note). Each is behind code mode in the Coordinator's namespace, only in the main conversation, and opens the
// Coordinator for its call as the agents; the server decides who may do what.

import { bool, type Ctx, int, obj, opt, type PiRoamPrincipal, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ControlAnswer } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, type HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Brief,
	type CoordinatorId,
	CoordinatorKind,
	EntryText,
	Line,
	MessagesFrom,
	Started,
	TextFrom,
	Threads,
	ThreadWords,
} from "./contract.ts";
import { toolName } from "./tool-names.ts";

/** Where a thread's id comes from, as the tools' descriptions say it. */
const THREAD_FROM = `\`thread\` from ${toolName("start")}'s answer, ${toolName("look")} or a report`;

/** The Coordinator `coordinator` with Coordinate, for one call. */
const coordinating = (coordinator: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) =>
	getThingWith(CoordinatorKind, coordinator, "coordinate", ctx);

/** The coordinator's tools over `coordinator`'s threads. */
export function coordinatorTools(coordinator: CoordinatorId): readonly HarnessTool[] {
	return [start(coordinator), tell(coordinator), ...reading(coordinator), stop(coordinator), resolve(coordinator)];
}

function start(coordinator: CoordinatorId) {
	return defineTool({
		name: toolName("start"),
		description:
			"Starts a thread: a session of its own in this workspace that works on `brief`, beside the others. `title` a " +
			"short name people recognize the work by; `brief` what to do, what it needs to know and what the result should " +
			"be (it sees none of this conversation); `words` the person's own words, unchanged, only when all of what they wrote is this one thread's; leave it out when you split a message; `model` only " +
			"when a person asked for one (ids from pi__providers__model_provider__models). Its report comes to you by " +
			"itself when its run ends. Refused while as many threads work as the workspace allows, and remembered: you hear when there is room. Answers `{ thread, branch }`, `branch` its own where it gets one.",
		parameters: obj(Brief),
		structuredOutputSchema: Started,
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
			"Waking an idle one is refused while as many threads work as the workspace allows; then tell it again later, " +
			"never start another for the same work. " +
			"Answers `{}`.",
		parameters: obj({ thread: SessionId, message: str({ min: 1, max: 100_000 }), steer: opt(bool()) }),
		structuredOutputSchema: obj({}),
		scope: "main",
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await coordinating(coordinator, ctx)).tell(args, ctx), context);
			return answered({});
		},
	});
}

/** The tools that only read. */
function reading(coordinator: CoordinatorId): readonly HarnessTool[] {
	return [
		defineTool({
			name: toolName("look"),
			description:
				"The workspace's threads as they stand, the last active first: `state` preparing (its folder is being made ready), working, asking (it waits for a person's answer), idle, failed or stopped, " +
				"`line` where each says it stands, `branch` its own git branch, `resolved`, who started it (people start threads too); and `limit`, how " +
				"many may work at once, with `working`, how many do. Sessions people made Private are not among them.",
			parameters: obj({}),
			structuredOutputSchema: Threads,
			scope: "main",
			replay: "safe",
			execute: async (_args, _api, context) =>
				answered(await chord(async (ctx) => (await coordinating(coordinator, ctx)).look({}, ctx), context)),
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
			"Answers `{ stopped }`: false when it did nothing.",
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
			await chord(
				async (ctx) => (await getThingWith(CoordinatorKind, coordinator, "report", ctx)).note({ line }, ctx),
				context,
			);
			return answered({});
		},
	});
}
