// The setup a thread proposes, above the threads (`advice.ts`): each part in a line, opening whole, as only what was
// read whole can be accepted there; or dismissed right away.

import { Button, IconButton, Stack, Text } from "@earendil-works/elanor-react";
import {
	type Access,
	CloseIcon,
	ErrorLine,
	SheetFrame,
	useAction,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./app.module.css";
import type { Advice, CoordinatorKind } from "./contract.ts";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";
import { useRepeatText } from "./schedule-part.tsx";

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The sheet of one part whole. */
const WHOLE = "advice";

/** What it takes; without `configure` it only shows. */
type AdviceListProps = {
	readonly advice: readonly Advice[];
	readonly configure: Configure | undefined;
};

/** The parts proposed; nothing where there are none. */
export function AdviceList({ advice, configure }: AdviceListProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const nameOf = useAdviceName();
	// The one opened last: its sheet stays when someone else settles it.
	const [opened, setOpened] = useState<Advice>();
	const isThere = advice.some(({ id }) => id === opened?.id);
	const isOpen = opened !== undefined && sheet.isOpen(WHOLE);
	if (advice.length === 0 && !isOpen) return null;
	return (
		<section className={styles.group} data-coordinator-advice="">
			<h3 className={styles.heading}>
				{t("advice")} <span className={styles.count}>{advice.length}</span>
			</h3>
			{advice.map((one) => (
				<Proposed
					configure={configure}
					key={one.id}
					one={one}
					open={() => {
						setOpened(one);
						sheet.open(WHOLE);
					}}
				/>
			))}
			{isOpen ? (
				<SheetFrame onClose={sheet.close} title={nameOf(opened)}>
					<Whole close={sheet.close} configure={configure} isThere={isThere} one={opened} />
				</SheetFrame>
			) : null}
		</section>
	);
}

/** What a part is called: what it sets, or the title of the schedule or the task. */
function useAdviceName(): (one: Advice) => string {
	const { t } = useMessages(messages);
	return ({ kind, title }) =>
		kind === "command" ? t("workSetup") : kind === "instructions" ? t("instructions") : title;
}

/** When a schedule would run; `undefined` for all else. */
function useAdviceTime(): (one: Advice) => string | undefined {
	const repeats = useRepeatText();
	return ({ when, zone }) =>
		when === null
			? undefined
			: [repeats(when), ...(when.every === "once" ? [`${when.date} ${when.at}`] : []), zone].join(" · ");
}

/** One part: its name and how it begins, or when it would run. */
function Proposed({
	one,
	open,
	configure,
}: {
	readonly one: Advice;
	readonly open: () => void;
	readonly configure: Configure | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const name = useAdviceName()(one);
	const time = useAdviceTime()(one);
	return (
		<div className={styles.queued} data-coordinator-advised={one.kind}>
			<span aria-hidden="true" className={styles.mark} />
			<span className={styles.words}>
				<span className={styles.name}>{name}</span>
				<span className={styles.line}>{time ?? one.text}</span>
			</span>
			<Button
				aria-label={`${t("adviceOpen")}: ${name}`}
				data-coordinator-advice-open=""
				density="compact"
				hierarchy="secondary"
				onClick={open}
			>
				{t("adviceOpen")}
			</Button>
			{configure === undefined ? null : (
				<IconButton
					aria-label={`${t("suggestDismiss")}: ${name}`}
					density="compact"
					disabled={action.pending}
					hierarchy="tertiary"
					onClick={() => void action.run((ctx) => configure.settle({ id: one.id, to: "dismiss" }, ctx))}
					title={t("suggestDismiss")}
				>
					<CloseIcon />
				</IconButton>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

/** One part whole, with what accepting it does. */
function Whole({
	one,
	isThere,
	configure,
	close,
}: {
	readonly one: Advice;
	/** Whether nobody settled it yet. */
	readonly isThere: boolean;
	readonly configure: Configure | undefined;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const time = useAdviceTime()(one);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const accept = async (configure: Configure) => {
		const accepted = await action.run((ctx) => configure.settle({ id: one.id, to: "accept" }, ctx));
		if (accepted.kind === "done") done();
	};
	const uses = {
		command: "adviceCommand",
		instructions: "adviceInstructions",
		schedule: "adviceSchedule",
		task: "adviceTask",
	} as const;
	return (
		<Stack align="stretch" gap="medium">
			<Text>{t(uses[one.kind])}</Text>
			{time === undefined ? null : <Text>{time}</Text>}
			<pre className={styles.advised} data-coordinator-advice-text="">
				{one.text}
			</pre>
			{one.readOnly ? <Text>{t("onlyReads")}</Text> : null}
			<ErrorLine text={action.error} />
			{configure === undefined ? null : isThere || action.pending ? (
				<Button data-coordinator-advice-accept="" onClick={() => void accept(configure)} pending={action.pending}>
					{t("adviceAccept")}
				</Button>
			) : (
				<Text>{t("adviceGone")}</Text>
			)}
		</Stack>
	);
}
