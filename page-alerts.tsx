// Alerts in the browser (`PageAlerts`), for the page's life: what the reader's coordinators have to tell, shown as the
// system's own notifications while nobody looks at the page, where the reader switched that on in this browser. What was
// there already as the page opened is no news.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { idOf } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages, usePageSlot, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef } from "react";
import { CoordinatorKind, type Notice } from "./contract.ts";
import { useCoordinators } from "./coordinators.ts";
import { messages } from "./messages.ts";
import { AlertsHere } from "./slots.ts";

const OWN = { kind: CoordinatorKind, from: "here" } as const;

const NOTICES = ["notices"] as const;

/** Shows alerts where the reader wants them here (see the file's head). */
export function PageAlerts() {
	const [isOn] = usePageSlot(AlertsHere);
	return isOn ? <Everywhere /> : null;
}

/** Those of all the reader's coordinators. */
function Everywhere() {
	const all = useCoordinators();
	if (all.kind !== "ready") return null;
	return all.rows.map(({ workspace, name }) => <Project key={workspace} name={name} workspace={workspace} />);
}

/** Those of the coordinator in `workspace`, called `name`. */
function Project({ workspace, name }: { readonly workspace: WorkspaceId; readonly name: string }) {
	const things = useThings(workspace, OWN);
	const rows = things.kind === "ready" ? things.rows : [];
	const coordinator = rows.map((row) => idOf(CoordinatorKind, row)).find((id) => id !== undefined);
	const hold = useThing(CoordinatorKind, workspace, coordinator, NOTICES);
	const notices = hold.kind === "ready" ? hold.held.data.notices : undefined;
	const { t } = useMessages(messages);
	const links = useLinks();
	const seen = useRef<ReadonlySet<string>>(undefined);
	const show = ({ id, event, session, name: thread, text, url }: Notice) => {
		if (!document.hidden && document.hasFocus()) return;
		try {
			// Another tab's of the same takes its place.
			const told = new Notification(t("alertTitle", event, name, thread, url !== ""), {
				body: text,
				tag: `${coordinator}:${id}`,
			});
			told.onclick = () => {
				window.focus();
				links.open({ kind: "workspace", workspace: session });
				told.close();
			};
		} catch {
			// Phones' browsers have none for a page; the switch says so where it is set.
		}
	};
	const look = useEffectEvent((now: readonly Notice[]) => {
		const before = seen.current;
		// The oldest first.
		if (before !== undefined) for (const one of now.toReversed()) if (!before.has(one.id)) show(one);
		seen.current = new Set([...(before ?? []), ...now.map(({ id }) => id)]);
	});
	useEffect(() => {
		if (notices !== undefined) look(notices);
	}, [notices]);
	return null;
}
