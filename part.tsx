// A titled part of the Coordinator's settings (`Part`).

import { RowHeading, RowNote } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";

/** A titled part of the settings with what it is for. */
export function Part({
	title,
	use,
	children,
}: {
	readonly title: string;
	readonly use: string;
	readonly children: ReactNode;
}) {
	return (
		<section>
			<RowHeading>{title}</RowHeading>
			<RowNote>{use}</RowNote>
			{children}
		</section>
	);
}
