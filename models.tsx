// Which models work here, in the Coordinator's settings: the coordinator's own, which is its session's as chosen under
// the chat, and the one new threads begin with, which is the place's Session defaults'. Both are Roam's; nothing of
// them is kept here.

import { type Context, idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	type Owned,
	RowList,
	useAction,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { startTransition, useOptimistic } from "react";
import { messages } from "./messages.ts";
import { Part } from "./part.tsx";

const AGENT = { kind: AgentKind, from: "here" } as const;
const DEFAULTS = { kind: SessionDefaultsKind, from: "here" } as const;

/** The two models, each changed at the pick by who may. */
export function ModelsPart({
	workspace,
	session,
}: {
	readonly workspace: WorkspaceId;
	readonly session: SessionId | null;
}) {
	return (
		<>
			{session === null ? null : <OwnModel session={session} />}
			<ThreadsModel workspace={workspace} />
		</>
	);
}

/** The model of the coordinator's own session, its main conversation's; nothing for who doesn't see it. */
function OwnModel({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const agents = useThings(session, AGENT);
	const row = agents.kind === "ready" ? agents.rows[0] : undefined;
	const hold = useThing(AgentKind, session, row && idOf(AgentKind, row), ["settings", "model", "main"]);
	if (hold.kind !== "ready") return null;
	const { settings, model, main } = hold.held.data;
	const chosen = settings.rows.find(({ conversation }) => conversation === main)?.model ?? model;
	const configure = hold.held.can.configure;
	return (
		<Part title={t("modelOwn")} use={t("modelOwnUse")}>
			<Picker
				agents="own"
				at={session}
				change={
					configure &&
					((choice, ctx) =>
						configure.setModel({ ...(main === null ? {} : { conversation: main }), model: choice }, ctx))
				}
				may={configure}
				part="own"
				value={chosen}
			/>
		</Part>
	);
}

/** The model new threads begin with: what the place's Session defaults say. */
function ThreadsModel({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const defaults = useThings(workspace, DEFAULTS);
	const row = defaults.kind === "ready" ? defaults.rows[0] : undefined;
	const hold = useThing(SessionDefaultsKind, workspace, row && idOf(SessionDefaultsKind, row), ["defaults"]);
	if (hold.kind !== "ready") return null;
	const { edit } = hold.held.can;
	return (
		<Part title={t("modelThreads")} use={t("modelThreadsUse")}>
			<Picker
				agents="new"
				at={workspace}
				change={edit && ((model, ctx) => edit.setFields({ model }, ctx))}
				may={edit}
				none
				part="threads"
				value={hold.held.data.defaults.model}
			/>
		</Part>
	);
}

/** Roam's picker over the models `agents` at `at` may use; a pick shows at once, and goes with `change`. */
function Picker({
	part,
	at,
	agents,
	value,
	none = false,
	may,
	change,
}: {
	readonly part: "own" | "threads";
	readonly at: WorkspaceId;
	readonly agents: "own" | "new";
	readonly value: ModelChoice | null;
	/** Whether it may be set to none. */
	readonly none?: boolean;
	readonly may: Owned | undefined;
	readonly change: ((model: ModelChoice | null, ctx: Context) => Promise<unknown>) | undefined;
}) {
	const models = useSessionModels(at, agents);
	const action = useAction(may);
	const [shown, show] = useOptimistic(value);
	const pick =
		change &&
		((model: ModelChoice | null) =>
			startTransition(async () => {
				show(model);
				await action.overlap((ctx) => change(model, ctx));
			}));
	const missing = models.kind === "failed" ? models.error : models.kind === "unavailable" ? models.why : undefined;
	return (
		<div data-coordinator-model={part}>
			<RowList>
				<ModelPicker
					models={models.kind === "ready" ? models.rows : undefined}
					{...(pick === undefined ? {} : { onChange: pick })}
					{...(pick === undefined || !none ? {} : { onNone: () => pick(null) })}
					value={shown}
					variant="rows"
				/>
			</RowList>
			<ErrorLine text={missing ?? action.error} />
		</div>
	);
}
