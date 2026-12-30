// The Coordinator's Settings part: its goal and how threads work on code, each saved with its Save, how many threads may
// work at once and what they do about pull requests, saved at the pick; read only for a reader who doesn't configure it.

import { Button, Field, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import {
	type Access,
	ActionRow,
	ErrorLine,
	PickRow,
	RowList,
	RowNote,
	SearchIcon,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { AlertsPart } from "./alert-part.tsx";
import styles from "./app.module.css";
import { type CoordinatorKind, GOAL_MAX, LIMIT_MAX, SETUP_MAX, type WorkShown } from "./contract.ts";
import { InstructionsPart, MemoryPart } from "./memory.tsx";
import { messages } from "./messages.ts";
import { ModelsPart } from "./models.tsx";
import { RepositoriesPart } from "./repositories-part.tsx";
import { SchedulesPart } from "./schedule-part.tsx";

/** What the part reads. */
export const SETTINGS_READ = [
	"goal",
	"limit",
	"work",
	"gh",
	"memory",
	"schedules",
	"alerts",
	"session",
	"repositories",
] as const;

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The limits offered: each up to ten, then in steps; the one in effect is always among them. */
const LIMITS = [1, 2, 3, 4, 5, 6, 8, 10, 15, LIMIT_MAX];

/** The Settings part (see the file's head). */
export function CoordinatorSettings({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof CoordinatorKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { goal, limit, work, gh } = held.data;
	if (goal === null || limit === null || work === null)
		return <RowNote data={{ "data-coordinator-settings": "" }}>{t("guestNote")}</RowNote>;
	const configure = readOnly ? undefined : held.can.configure;
	const { read } = held.can;
	const kept =
		read === undefined ? null : (
			<>
				<MemoryPart configure={configure} notes={held.data.memory} read={read} />
				<SchedulesPart configure={configure} read={read} schedules={held.data.schedules} />
				<RepositoriesPart configure={configure} repositories={held.data.repositories} workspace={workspace} />
				{held.data.alerts === null ? null : <AlertsPart alerts={held.data.alerts} configure={configure} />}
			</>
		);
	// `readOnly`: shown at a place below, whose own instructions are others.
	const instructions = readOnly ? null : <InstructionsPart workspace={workspace} />;
	if (configure === undefined)
		return (
			<Stack align="stretch" data-coordinator-settings="" gap="medium">
				<RowList>
					<TextRow empty={t("goalNone")} text={goal} whole />
					<ValueRow label={t("limit")} value={`${limit}`} />
					<ValueRow label={t("workBase")} value={work.base === "" ? t("workBaseNone") : work.base} />
					<ValueRow label={t("workPrefix")} value={work.prefix} />
					<TextRow empty={t("workSetupNone")} text={work.setup} whole />
					<SwitchRow checked={work.drafts} label={t("workDrafts")} />
					<SwitchRow checked={work.follows} label={t("workFollows")} />
					<GhNote gh={gh} />
				</RowList>
				{kept}
				{instructions}
			</Stack>
		);
	return (
		<Stack align="stretch" data-coordinator-settings="" gap="medium">
			<GoalField configure={configure} goal={goal} />
			{kept}
			<LimitPick configure={configure} limit={limit} />
			<WorkFields configure={configure} work={work} />
			<PullFields configure={configure} gh={gh} work={work} />
			<Explore configure={configure} />
			{/* Last: they load later than the rest, and would move what is under them away from a click. */}
			{instructions}
			<ModelsPart session={held.data.session} workspace={workspace} />
		</Stack>
	);
}

/** The goal: what is typed stays until it is saved, also when a save is refused. */
function GoalField({ goal, configure }: { readonly goal: string; readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState<string>();
	const save = async () => {
		if (draft === undefined) return;
		const saved = await action.run((ctx) => configure.setGoal({ goal: draft.trim() }, ctx));
		if (saved.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<div className={styles.goalField}>
			<Field.Root>
				<Field.Label>{t("goalLabel")}</Field.Label>
				<TextArea
					data-coordinator-goal=""
					maxLength={GOAL_MAX}
					onValueChange={setDraft}
					rows={4}
					value={draft ?? goal}
				/>
				<Field.Description>{t("goalUse")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
			{draft === undefined || draft.trim() === goal ? null : (
				<Button data-coordinator-save="" onClick={() => void save()} pending={action.pending}>
					{t("save")}
				</Button>
			)}
		</div>
	);
}

/** How threads work on code, saved together; what is typed stays until then, also when a save is refused. */
function WorkFields({ work, configure }: { readonly work: WorkShown; readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState<Partial<Record<WorkField, string>>>({});
	const now = { ...work, ...draft };
	const changed = WORK_FIELDS.some((field) => now[field].trim() !== work[field]);
	const save = async () => {
		// Nothing typed: the command is saved again for the machine threads work on now.
		const all = changed ? draft : { setup: work.setup };
		const typed = Object.fromEntries(Object.entries(all).map(([field, text]) => [field, text.trim()]));
		const saved = await action.run((ctx) => configure.setWork(typed, ctx));
		if (saved.kind === "done") setDraft((later) => (later === draft ? {} : later));
	};
	const typing = (field: WorkField) => ({
		"data-coordinator-work": field,
		onValueChange: (text: string) => setDraft((before) => ({ ...before, [field]: text })),
		value: now[field],
	});
	return (
		<div className={styles.goalField}>
			<Field.Root>
				<Field.Label>{t("workBase")}</Field.Label>
				<Input {...typing("base")} placeholder={t("workBaseNone")} />
				<Field.Description>{t("workBaseUse")}</Field.Description>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("workPrefix")}</Field.Label>
				<Input {...typing("prefix")} />
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("workSetup")}</Field.Label>
				<TextArea {...typing("setup")} maxLength={SETUP_MAX} placeholder="npm ci" rows={2} />
				<Field.Description>{t(work.setupOff ? "workSetupOff" : "workSetupUse")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
			{changed || work.setupOff ? (
				<Button data-coordinator-work-save="" onClick={() => void save()} pending={action.pending}>
					{t("save")}
				</Button>
			) : null}
		</div>
	);
}

/** Asks for a setup: a thread looks through the project and proposes one in the list. */
function Explore({ configure }: { readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [isAsked, setAsked] = useState(false);
	const ask = async () => {
		if ((await action.run((ctx) => configure.explore({}, ctx))).kind === "done") setAsked(true);
	};
	return (
		<div>
			<RowList>
				<ActionRow
					data={{ "data-coordinator-explores": "" }}
					disabled={action.pending || isAsked}
					Icon={SearchIcon}
					label={t("explore")}
					onChoose={() => void ask()}
				/>
				<RowNote>{t(isAsked ? "exploreAsked" : "exploreUse")}</RowNote>
			</RowList>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** What `PullFields` takes. */
type PullFieldsProps = { readonly work: WorkShown; readonly gh: string; readonly configure: Configure };

/** How threads open pull requests and see to them, saved at the switch, and what keeps them from showing. */
function PullFields({ work, gh, configure }: PullFieldsProps) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	return (
		<div>
			<RowList>
				<SwitchRow
					checked={work.drafts}
					data={{ "data-coordinator-drafts": "" }}
					description={t("workDraftsUse")}
					label={t("workDrafts")}
					onChange={(on) => void action.run((ctx) => configure.setWork({ drafts: on }, ctx))}
					disabled={action.pending}
				/>
				<SwitchRow
					checked={work.follows}
					data={{ "data-coordinator-follows": "" }}
					description={t("workFollowsUse")}
					label={t("workFollows")}
					onChange={(on) => void action.run((ctx) => configure.setWork({ follows: on }, ctx))}
					disabled={action.pending}
				/>
				<GhNote gh={gh} />
			</RowList>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** What keeps pull requests from showing (`Coordinator.gh`), and what to do about it; nothing where nothing does. */
function GhNote({ gh }: { readonly gh: string }) {
	const { t } = useMessages(messages);
	if (gh === "") return null;
	const text = gh === "missing" ? t("ghMissing") : gh === "signedOut" ? t("ghSignedOut") : t("ghTrouble", gh);
	return <RowNote data={{ "data-coordinator-gh": "" }}>{text}</RowNote>;
}

const WORK_FIELDS = ["base", "prefix", "setup"] as const;
type WorkField = (typeof WORK_FIELDS)[number];

/** How many threads may work at once. */
function LimitPick({ limit, configure }: { readonly limit: number; readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const offered = [...new Set([...LIMITS, limit])].sort((a, b) => a - b);
	return (
		<div>
			<RowList>
				<PickRow
					data={{ "data-coordinator-limit": "" }}
					description={t("limitUse")}
					label={t("limit")}
					onPick={(value) => void action.run((ctx) => configure.setLimit({ limit: Number(value) }, ctx))}
					options={offered.map((value) => ({ value: `${value}`, label: `${value}` }))}
					pending={action.pending}
					presentation="dropdown"
					value={`${limit}`}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</div>
	);
}
