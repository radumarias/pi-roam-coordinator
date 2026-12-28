// A new coordinated workspace's make form: what the work is for, where its threads work (the place's own default until
// picked) and Private. Its name is the make step's own field.

import { Field, TextArea } from "@earendil-works/elanor-react";
import type { LocationChoice, LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import {
	type MakeProps,
	PrivateChoice,
	RowList,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import styles from "./app.module.css";
import { GOAL_MAX } from "./contract.ts";
import { messages } from "./messages.ts";

/** A new coordinated workspace's make input, as the form gives it. */
export type CoordinatorInput = { goal?: string; location?: LocationChoiceInput; private?: boolean };

/** The make form (see the file's head). */
export function CoordinatorMake({ workspace, onState }: MakeProps<CoordinatorInput>) {
	const { t } = useMessages(messages);
	const nearest = useNearestDefaults(workspace);
	const [goal, setGoal] = useState("");
	const [location, setLocation] = useState<LocationChoice>();
	const [hidden, setHidden] = useState(false);
	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				...(goal.trim() === "" ? {} : { goal: goal.trim() }),
				...(location === undefined ? {} : { location }),
				...(hidden ? { private: true } : {}),
			},
		}),
		[goal, location, hidden],
	);
	const inherited = nearest.kind === "ready" ? (nearest.defaults?.location ?? null) : null;
	const nothingSet = nearest.kind === "ready" && location === undefined && inherited === null;
	return (
		<div className={styles.make} data-coordinator-make="">
			<Field.Root>
				<Field.Label>{t("goal")}</Field.Label>
				<TextArea data-coordinator-goal="" maxLength={GOAL_MAX} onValueChange={setGoal} rows={3} value={goal} />
				<Field.Description>{t("goalHint")}</Field.Description>
			</Field.Root>
			<RowList>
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
				<PrivateChoice checked={hidden} onChange={setHidden} />
			</RowList>
		</div>
	);
}
