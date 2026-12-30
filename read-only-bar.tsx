// Says above a thread that it only reads (`ReadOnlyBar`), with the button that lets it change files for who may.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import { messages } from "./messages.ts";
import type { Resolve } from "./overview.tsx";

/** The line above `thread`, which only reads. */
export function ReadOnlyBar({ thread, mark }: { readonly thread: SessionId; readonly mark: Resolve | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction(mark);
	return (
		<div className={styles.branch} data-coordinator-reads="">
			<span>{t("onlyReadsText")}</span>
			{mark === undefined ? null : (
				<Button
					data-coordinator-may-write=""
					density="compact"
					hierarchy="tertiary"
					onClick={() => void action.run((ctx) => mark.setReadOnly({ thread, readOnly: false }, ctx))}
					pending={action.pending}
				>
					{t("mayWrite")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
