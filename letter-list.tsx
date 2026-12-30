// What the coordinator wrote to other projects and nobody let go yet, above the threads (`letters.ts`): each in a line,
// opening whole, as only what was read whole can be let go there.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { foldName, type RolePlaceRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ErrorLine,
	PickRow,
	RowList,
	SheetFrame,
	useAction,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./app.module.css";
import type { CoordinatorKind, DecideLetter, Letter } from "./contract.ts";
import { standsIn, useCoordinators } from "./coordinators.ts";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";
import { WaitingRow } from "./waiting-row.tsx";

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The sheet of one whole. */
const WHOLE = "letter";

/** What it takes; without `configure` it only shows. */
type LetterListProps = {
	readonly workspace: WorkspaceId;
	readonly letters: readonly Letter[];
	readonly configure: Configure | undefined;
};

/** What waits; nothing where there is none. */
export function LetterList({ workspace, letters, configure }: LetterListProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	// The one opened last: its sheet stays when someone else decides on it.
	const [opened, setOpened] = useState<Letter>();
	const isOpen = opened !== undefined && sheet.isOpen(WHOLE);
	// As it is now: it may have been tried since.
	const now = letters.find(({ id }) => id === opened?.id);
	if (letters.length === 0 && !isOpen) return null;
	return (
		<section className={styles.group} data-coordinator-letters="">
			<h3 className={styles.heading}>
				{t("letters")} <span className={styles.count}>{letters.length}</span>
			</h3>
			{letters.map((one) => (
				<WaitingRow
					data={{ "data-coordinator-letter": one.project }}
					key={one.id}
					line={one.text}
					name={t("letterTo", one.project)}
					open={() => {
						setOpened(one);
						sheet.open(WHOLE);
					}}
					openData={{ "data-coordinator-letter-open": "" }}
				/>
			))}
			{isOpen ? (
				<SheetFrame onClose={sheet.close} title={t("letterTo", opened.project)}>
					<Whole
						close={sheet.close}
						configure={configure}
						isThere={now !== undefined}
						key={opened.id}
						letter={now ?? opened}
						workspace={workspace}
					/>
				</SheetFrame>
			) : null}
		</section>
	);
}

/** One whole: its text, where it goes, and what becomes of it. */
function Whole({
	workspace,
	letter,
	isThere,
	configure,
	close,
}: {
	readonly workspace: WorkspaceId;
	readonly letter: Letter;
	/** Whether nobody decided on it yet. */
	readonly isThere: boolean;
	readonly configure: Configure | undefined;
	readonly close: () => void;
}) {
	return (
		<Stack align="stretch" gap="medium">
			<pre className={styles.advised} data-coordinator-letter-text="">
				{letter.text}
			</pre>
			{configure === undefined ? null : (
				<Decision close={close} configure={configure} isThere={isThere} letter={letter} workspace={workspace} />
			)}
		</Stack>
	);
}

/** Where it goes, found by its name where one project alone is called so, and whether it does. */
function Decision({
	workspace,
	letter: { id, project, isMaybeThere },
	isThere,
	configure,
	close,
}: {
	readonly workspace: WorkspaceId;
	readonly letter: Letter;
	readonly isThere: boolean;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const [picked, setPicked] = useState<string>();
	const all = useCoordinators(false);
	const others = all.kind === "ready" ? all.rows.filter((row) => row.workspace !== workspace) : [];
	const alike = (called: string) => others.filter(({ name }) => foldName(name) === foldName(called));
	const named = alike(project);
	// Found once: what is picked stays, whatever becomes of it or of its name, and is nothing once that is gone.
	if (picked === undefined && named.length === 1) setPicked(named[0]!.workspace);
	const place = others.find((row) => row.workspace === picked);
	/** What a project is called, with where it is where another is called the same, and by its address where that doesn't tell. */
	const labelOf = (row: RolePlaceRow) => {
		const same = alike(row.name);
		if (same.length < 2) return row.name;
		const above = standsIn(row);
		const isOnly = same.filter((other) => standsIn(other) === above).length === 1;
		return `${row.name} (${isOnly && above !== undefined ? above : row.workspace.slice(-6)})`;
	};
	if (!isThere && !action.pending) return <Text>{t("adviceGone")}</Text>;
	const decide = async (to: DecideLetter["to"]) => {
		const goes = to === "deny" || place === undefined ? {} : { place: place.workspace, name: place.name };
		if ((await action.run((ctx) => configure.decideLetter({ id, to, ...goes }, ctx))).kind === "done") done();
	};
	return (
		<>
			<Text>{t("letterUse")}</Text>
			{isMaybeThere ? <Text data-coordinator-letter-tried="">{t("letterTried")}</Text> : null}
			<RowList>
				<PickRow
					data={{ "data-coordinator-letter-to": "" }}
					label={t("letterPick")}
					onPick={setPicked}
					options={others.map((row) => ({ value: row.workspace, label: labelOf(row) }))}
					pending={action.pending}
					placeholder={t("letterPickNone")}
					presentation="dropdown"
					value={place?.workspace ?? ""}
				/>
			</RowList>
			<ErrorLine text={all.kind === "failed" ? all.error : action.error} />
			<div className={styles.acts}>
				<Button
					data-coordinator-letter-deny=""
					disabled={action.pending}
					hierarchy="tertiary"
					onClick={() => void decide("deny")}
				>
					{t("letterDeny")}
				</Button>
				<Button
					data-coordinator-letter-always=""
					disabled={place === undefined || action.pending}
					hierarchy="secondary"
					onClick={() => void decide("always")}
				>
					{t("letterAlways")}
				</Button>
				<Button
					data-coordinator-letter-once=""
					disabled={place === undefined || action.pending}
					onClick={() => void decide("once")}
				>
					{t("letterOnce")}
				</Button>
			</div>
			<Text>{t("letterAlwaysHint")}</Text>
		</>
	);
}
