// What waits for room, under the threads at work: each new thread to be, or thread to be told more, in the order they
// go, and for who may, putting one first or taking it out.

import { IconButton } from "@earendil-works/elanor-react";
import { CloseIcon, MoveUpIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { QueuedWork } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Resolve } from "./overview.tsx";

/** The queue; nothing where nothing waits. */
export function QueueList({
	queue,
	arrange,
}: {
	readonly queue: readonly QueuedWork[];
	/** What a reader who may change it does it with. */
	readonly arrange: Resolve | undefined;
}) {
	const { t } = useMessages(messages);
	if (queue.length === 0) return null;
	return (
		<section className={styles.group} data-coordinator-queue="">
			<h3 className={styles.heading}>
				{t("queued")} <span className={styles.count}>{queue.length}</span>
			</h3>
			{queue.map((work, at) => (
				<div className={styles.queued} data-coordinator-queued={work.id} key={work.id}>
					<span aria-hidden="true" className={styles.mark} />
					<span className={styles.words}>
						<span className={styles.name}>{work.title || t("queuedThread")}</span>
						{work.why === "" && work.thread === "" ? null : (
							<span className={styles.why}>{work.why === "" ? t("queuedTell") : t("queuedHeld", work.why)}</span>
						)}
					</span>
					{arrange === undefined ? null : <Arrange arrange={arrange} isFirst={at === 0} work={work} />}
				</div>
			))}
		</section>
	);
}

/** Start next, and Remove. */
function Arrange({
	work: { id, title },
	isFirst,
	arrange,
}: {
	readonly work: QueuedWork;
	readonly isFirst: boolean;
	readonly arrange: Resolve;
}) {
	const { t } = useMessages(messages);
	const action = useAction(arrange);
	const go = (to: "first" | "out") => () => action.run((ctx) => arrange.arrange({ id, to }, ctx));
	return (
		<>
			{isFirst ? null : (
				<IconButton
					aria-label={`${t("queueFirst")}: ${title}`}
					data-coordinator-queue-first={id}
					density="compact"
					disabled={action.pending}
					hierarchy="tertiary"
					onClick={go("first")}
					title={action.error ?? t("queueFirst")}
				>
					<MoveUpIcon />
				</IconButton>
			)}
			<IconButton
				aria-label={`${t("queueOut")}: ${title}`}
				data-coordinator-queue-out={id}
				density="compact"
				disabled={action.pending}
				hierarchy="tertiary"
				onClick={go("out")}
				title={action.error ?? t("queueOut")}
			>
				<CloseIcon />
			</IconButton>
		</>
	);
}
