// The fields for how threads work in a repository, as the settings have them for the place's own (`settings.tsx`) and for
// each other one (`repositories-part.tsx`).

import { Field, Input, TextArea } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { SETUP_MAX } from "./contract.ts";
import { messages } from "./messages.ts";

/** What each takes; `data`: the attributes a test finds it by. */
type WorkFieldProps = {
	readonly value: string;
	readonly onValueChange: (text: string) => void;
	readonly data: Readonly<Record<`data-${string}`, string>>;
	readonly disabled?: boolean;
};

/** The branch threads begin at. */
export function BaseField({ data, ...input }: WorkFieldProps) {
	const { t } = useMessages(messages);
	return (
		<Field.Root>
			<Field.Label>{t("workBase")}</Field.Label>
			<Input {...data} {...input} placeholder={t("workBaseNone")} />
			<Field.Description>{t("workBaseUse")}</Field.Description>
		</Field.Root>
	);
}

/** The command that sets a new folder up; `isOff`: it was set for another machine and runs nowhere. */
export function SetupField({ data, isOff = false, ...input }: WorkFieldProps & { readonly isOff?: boolean }) {
	const { t } = useMessages(messages);
	return (
		<Field.Root>
			<Field.Label>{t("workSetup")}</Field.Label>
			<TextArea {...data} {...input} maxLength={SETUP_MAX} placeholder="npm ci" rows={2} />
			<Field.Description>{t(isOff ? "workSetupOff" : "workSetupUse")}</Field.Description>
		</Field.Root>
	);
}
