// What the coordinator wrote to other projects and nobody let go yet, above the threads (`letters.ts`): each in a line,
// opening whole, as only what was read whole can be let go there.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { foldName, type WorkspaceId } from "@earendil-works/pi-roam/v1";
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
import { useCoordinators } from "./coordinators.ts";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";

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
	if (letters.length === 0 && !isOpen) return null;
	return (
		<section className={styles.group} data-coordinator-letters="">
			<h3 className={styles.heading}>
				{t("letters")} <span className={styles.count}>{letters.length}</span>
			</h3>
			{letters.map((one) => (
				<div className={styles.queued} data-coordinator-letter={one.project} key={one.id}>
					<span aria-hidden="true" className={styles.mark} />
					<span className={styles.words}>
						<span className={styles.name}>{t("letterTo", one.project)}</span>
						<span className={styles.line}>{one.text}</span>
					</span>
					<Button
						aria-label={`${t("adviceOpen")}: ${t("letterTo", one.project)}`}
						data-coordinator-letter-open=""
						density="compact"
						hierarchy="secondary"
						onClick={() => {
							setOpened(one);
							sheet.open(WHOLE);
						}}
					>
						{t("adviceOpen")}
					</Button>
				</div>
			))}
			{isOpen ? (
				<SheetFrame onClose={sheet.close} title={t("letterTo", opened.project)}>
					<Whole
						close={sheet.close}
						configure={configure}
						isThere={letters.some(({ id }) => id === opened.id)}
						key={opened.id}
						letter={opened}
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
	const { id, project, text } = letter;
	return (
		<Stack align="stretch" gap="medium">
			<pre className={styles.advised} data-coordinator-letter-text="">
				{text}
			</pre>
			{configure === undefined ? null : (
				<Decision
					close={close}
					configure={configure}
					id={id}
					isThere={isThere}
					project={project}
					workspace={workspace}
				/>
			)}
		</Stack>
	);
}

/** Where it goes, found by its name where one project alone is called so, and whether it does. */
function Decision({
	workspace,
	id,
	project,
	isThere,
	configure,
	close,
}: {
	readonly workspace: WorkspaceId;
	readonly id: string;
	readonly project: string;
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
	const named = others.filter(({ name }) => foldName(name) === foldName(project));
	const place = others.find((row) => row.workspace === picked) ?? (named.length === 1 ? named[0] : undefined);
	if (!isThere && !action.pending) return <Text>{t("letterGone")}</Text>;
	const decide = (to: DecideLetter["to"]) => async () => {
		const goes = to === "deny" || place === undefined ? {} : { place: place.workspace };
		if ((await action.run((ctx) => configure.decideLetter({ id, to, ...goes }, ctx))).kind === "done") done();
	};
	return (
		<>
			<Text>{t("letterUse")}</Text>
			<RowList>
				<PickRow
					data={{ "data-coordinator-letter-to": "" }}
					label={t("letterPick")}
					onPick={setPicked}
					options={others.map(({ workspace, name }) => ({ value: workspace, label: name }))}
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
					onClick={() => void decide("deny")()}
				>
					{t("letterDeny")}
				</Button>
				<Button
					data-coordinator-letter-always=""
					disabled={place === undefined || action.pending}
					hierarchy="secondary"
					onClick={() => void decide("always")()}
				>
					{t("letterAlways")}
				</Button>
				<Button
					data-coordinator-letter-once=""
					disabled={place === undefined || action.pending}
					onClick={() => void decide("once")()}
				>
					{t("letterOnce")}
				</Button>
			</div>
			<Text>{t("letterAlwaysHint")}</Text>
		</>
	);
}
