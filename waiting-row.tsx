// A row for something that waits for people, above the threads: its name, how it begins, and a button that opens it
// whole, as that is where it is decided on; what else can be done right away follows as `children`.

import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import styles from "./app.module.css";
import { messages } from "./messages.ts";

/** Attributes that name an element. */
type Named = Readonly<Record<`data-${string}`, string>>;

/** The row (see the file's head); `open` opens it whole, `data` and `openData` name the row and its button. */
export function WaitingRow({
	name,
	line,
	open,
	data,
	openData,
	children,
}: {
	readonly name: string;
	readonly line: string;
	readonly open: () => void;
	readonly data: Named;
	readonly openData: Named;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.queued} {...data}>
			<span aria-hidden="true" className={styles.mark} />
			<span className={styles.words}>
				<span className={styles.name}>{name}</span>
				<span className={styles.line}>{line}</span>
			</span>
			<Button
				aria-label={`${t("adviceOpen")}: ${name}`}
				{...openData}
				density="compact"
				hierarchy="secondary"
				onClick={open}
			>
				{t("adviceOpen")}
			</Button>
			{children}
		</div>
	);
}
