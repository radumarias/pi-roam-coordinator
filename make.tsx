// A new coordinated workspace's make form: what the work is for, the project from GitHub it is about, where its threads
// work (the place's own default until picked; for such a project where it is cloned into), the model it all begins with
// and Private. Its name is the make step's own field, and the project's until someone writes one.

import { Field, Input, TextArea } from "@earendil-works/elanor-react";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice, LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	type MakeProps,
	PrivateChoice,
	RowList,
	SwitchRow,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo, useState } from "react";
import styles from "./app.module.css";
import { PROJECTS, wantedIn } from "./clone.ts";
import { CLONE_MAX, type CloneInput, GOAL_MAX } from "./contract.ts";
import { firstModel } from "./first-model.ts";
import { messages } from "./messages.ts";

/** A new coordinated workspace's make input, as the form gives it. */
export type CoordinatorInput = {
	goal?: string;
	location?: LocationChoiceInput;
	clone?: CloneInput;
	explore?: boolean;
	model?: ModelChoice;
	private?: boolean;
};

/** The make form (see the file's head). */
export function CoordinatorMake({ workspace, onState, blocked }: MakeProps<CoordinatorInput>) {
	const { t } = useMessages(messages);
	const nearest = useNearestDefaults(workspace);
	const offered = useSessionModels(workspace, "new");
	const [goal, setGoal] = useState("");
	const [location, setLocation] = useState<LocationChoice>();
	const [project, setProject] = useState("");
	const [into, setInto] = useState<Location | null>(null);
	const [hidden, setHidden] = useState(false);
	const [asked, setAsked] = useState<boolean>();
	const [picked, setPicked] = useState<ModelChoice>();
	const models = offered.kind === "ready" ? offered.rows : undefined;
	// Shown before it is made, and what is shown is what is sent. Where what is set can't be read, the server takes that.
	// The same one while nothing changes: the state below is told anew for another.
	const first = useMemo(
		() =>
			models === undefined || nearest.kind !== "ready" ? null : firstModel(models, nearest.defaults?.model ?? null),
		[models, nearest],
	);
	const model = picked ?? first;
	const isLoading = picked === undefined && (offered.kind === "loading" || nearest.kind === "loading");
	const notice = useModelNotice(models, model);
	const missing = offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : notice;
	const clones = project.trim() !== "";
	// A project from GitHub is new here; what a folder holds isn't known.
	const explores = asked ?? clones;
	const name = wantedIn(project)?.repository.name;
	useMakeState(onState, () => {
		if (clones && name === undefined) return { kind: "missing", line: t("cloneAddress") };
		if (isLoading) return { kind: "waiting" };
		const clone = { repository: project.trim(), ...(into === null ? {} : { into }) };
		const where = clones ? { clone } : location === undefined ? {} : { location };
		return {
			kind: "ready",
			...(name === undefined ? {} : { name }),
			input: {
				...(goal.trim() === "" ? {} : { goal: goal.trim() }),
				...where,
				...(explores ? { explore: true } : {}),
				...(model === null ? {} : { model }),
				...(hidden ? { private: true } : {}),
			},
		};
	}, [goal, project, clones, name, into, location, explores, model, isLoading, hidden, t]);
	const inherited = nearest.kind === "ready" ? (nearest.defaults?.location ?? null) : null;
	const nothingSet = nearest.kind === "ready" && location === undefined && inherited === null;
	// While it is made, also while its project is cloned, nothing changes what was handed over.
	return (
		<div className={styles.make} data-coordinator-make="" inert={blocked}>
			<Field.Root>
				<Field.Label>{t("goal")}</Field.Label>
				<TextArea data-coordinator-goal="" maxLength={GOAL_MAX} onValueChange={setGoal} rows={3} value={goal} />
				<Field.Description>{t("goalHint")}</Field.Description>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("clone")}</Field.Label>
				<Input
					data-coordinator-clone=""
					maxLength={CLONE_MAX}
					onValueChange={setProject}
					placeholder="owner/repository"
					value={project}
				/>
				<Field.Description>{name === undefined ? t("cloneHint") : t("cloneUse", name)}</Field.Description>
			</Field.Root>
			<RowList>
				{clones ? (
					<ValueRow
						control={
							<LocationPicker
								empty={messages.message("cloneFolder", `~/${PROJECTS}`)}
								look="row"
								onChange={setInto}
								value={into}
								workspace={workspace}
							/>
						}
						data={{ "data-coordinator-into": "" }}
						label={t("cloneInto")}
					/>
				) : (
					<ValueRow
						control={
							<LocationPicker
								look="row"
								onChange={setLocation}
								takes="choice"
								value={location ?? inherited}
								workspace={workspace}
							/>
						}
						data={{ "data-coordinator-where": "" }}
						description={nothingSet ? t("whereNone") : undefined}
						label={t("where")}
					/>
				)}
				<ModelPicker models={models} onChange={setPicked} value={model} variant="rows" />
				<SwitchRow
					checked={explores}
					data={{ "data-coordinator-explore": "" }}
					description={t("exploreUse")}
					label={t("explore")}
					onChange={setAsked}
				/>
				<PrivateChoice checked={hidden} onChange={setHidden} />
			</RowList>
			<ErrorLine text={missing} />
		</div>
	);
}
