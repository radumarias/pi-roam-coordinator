// Pause and Resume above the threads (`PauseBar`): while all work is paused it says so to everyone, else it is only the
// button of who may pause it.

import { Button } from "@earendil-works/elanor-react";
import { type Access, ConfirmPopover, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { CoordinatorKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The Coordinator as someone who may pause it holds it. */
export type Pauses = Access<typeof CoordinatorKind.contract, "configure">;

/** The bar (see the file's head); nothing for a reader while work goes on. */
export function PauseBar({ paused, configure }: { readonly paused: boolean; readonly configure: Pauses | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	if (!paused)
		return configure === undefined ? null : (
			<div className={styles.pause}>
				<ConfirmPopover
					act={t("pause")}
					data={{ "data-coordinator-pauses": "" }}
					onConfirm={async (ctx) => {
						await configure.setPaused({ paused: true }, ctx);
					}}
					text={t("pauseText")}
					title={t("pauseTitle")}
					trigger={
						<Button data-coordinator-pause="" density="compact" hierarchy="tertiary">
							{t("pause")}
						</Button>
					}
				/>
			</div>
		);
	return (
		<div className={styles.paused} data-coordinator-paused="">
			<span className={styles.words}>
				<span className={styles.name}>{t("pausedNow")}</span>
				<span className={styles.why}>{t("pausedText")}</span>
			</span>
			{configure === undefined ? null : (
				<Button
					data-coordinator-resume=""
					onClick={() => void action.run((ctx) => configure.setPaused({ paused: false }, ctx))}
					pending={action.pending}
				>
					{t("resume")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
