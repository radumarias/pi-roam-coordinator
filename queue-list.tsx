// What waits for room, under the threads at work: each new thread to be, or thread to be told more, in the order they
// go, and for who may, putting one first or taking it out.

import { IconButton } from "@earendil-works/elanor-react";
import { CloseIcon, ErrorLine, MoveUpIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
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
				<Queued arrange={arrange} isNext={at === 0 && work.why === ""} key={work.id} work={work} />
			))}
		</section>
	);
}

/** One of them, with Start next and Remove for who may. */
function Queued({
	work,
	isNext,
	arrange,
}: {
	readonly work: QueuedWork;
	/** It goes next anyway. */
	readonly isNext: boolean;
	readonly arrange: Resolve | undefined;
}) {
	const { t } = useMessages(messages);
	const { id, thread, why } = work;
	const title = work.title || t("queuedThread");
	return (
		<div className={styles.queued} data-coordinator-queued={id}>
			<span aria-hidden="true" className={styles.mark} />
			<span className={styles.words}>
				<span className={styles.name}>{title}</span>
				{why === "" && thread === "" ? null : (
					<span className={styles.why}>{why === "" ? t("queuedTell") : t("queuedHeld", why)}</span>
				)}
			</span>
			{arrange === undefined ? null : <Arrange arrange={arrange} id={id} isNext={isNext} title={title} />}
		</div>
	);
}

/** Start next, and Remove; why one was refused under them. */
function Arrange({
	id,
	title,
	isNext,
	arrange,
}: {
	readonly id: string;
	readonly title: string;
	/** It goes next anyway. */
	readonly isNext: boolean;
	readonly arrange: Resolve;
}) {
	const { t } = useMessages(messages);
	const action = useAction(arrange);
	const button = (to: "first" | "out") => ({
		"aria-label": `${t(to === "first" ? "queueFirst" : "queueOut")}: ${title}`,
		density: "compact" as const,
		disabled: action.pending,
		hierarchy: "tertiary" as const,
		onClick: () => action.run((ctx) => arrange.arrange({ id, to }, ctx)),
		title: t(to === "first" ? "queueFirst" : "queueOut"),
	});
	return (
		<>
			{isNext ? null : (
				<IconButton {...button("first")} data-coordinator-queue-first={id}>
					<MoveUpIcon />
				</IconButton>
			)}
			<IconButton {...button("out")} data-coordinator-queue-out={id}>
				<CloseIcon />
			</IconButton>
			<ErrorLine text={action.error} />
		</>
	);
}
