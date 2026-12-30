// Pause and Resume above the threads (`PauseBar`): while all work is paused it says so to everyone, else it is only the
// button of who may pause it.

import { Button, Notice } from "@earendil-works/elanor-react";
import { type Access, ConfirmPopover, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { CoordinatorKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The bar (see the file's head); nothing for a reader while work goes on. */
export function PauseBar({
	paused,
	configure,
}: {
	readonly paused: boolean;
	/** The Coordinator as someone who may pause it holds it. */
	readonly configure: Access<typeof CoordinatorKind.contract, "configure"> | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	if (!paused)
		return configure === undefined ? null : (
			<div className={`${styles.pause} ${styles.acts}`}>
				<ConfirmPopover
					act={t("pause")}
					data={{ "data-coordinator-pauses": "" }}
					// By the bar, which stays: the paused state shows, and this goes, before all is stopped.
					onConfirm={async () => {
						void action.run((ctx) => configure.setPaused({ paused: true }, ctx));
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
		<div className={styles.pause} data-coordinator-paused="">
			<Notice.Root live={false} semantic="warning">
				<Notice.Icon />
				<Notice.Title>{t("pausedNow")}</Notice.Title>
				{configure === undefined ? null : (
					<Notice.Actions>
						<Button
							data-coordinator-resume=""
							density="compact"
							onClick={() => void action.run((ctx) => configure.setPaused({ paused: false }, ctx))}
							pending={action.pending}
						>
							{t("resume")}
						</Button>
					</Notice.Actions>
				)}
			</Notice.Root>
			<ErrorLine text={action.error} />
		</div>
	);
}
