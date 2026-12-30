// What the parts of the Coordinator's settings share that open what is kept in a sheet (`memory.tsx`, `schedule-part.tsx`).

import type { Context } from "@earendil-works/pi-roam/v1";
import { type Owned, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";

/** What `read` gives of `from`, read once as it is opened: what someone changes meanwhile doesn't touch what is typed. */
export function useReadOnce<T>(
	from: Owned,
	read: (ctx: Context) => Promise<T>,
): { readonly value: T | undefined; readonly error: string | undefined } {
	const action = useAction(from);
	const [value, setValue] = useState<T>();
	const load = useEffectEvent(async () => {
		const got = await action.run(read);
		if (got.kind === "done") setValue(() => got.value);
	});
	useEffect(() => void load(), []);
	return { value, error: action.error };
}

/** `close`, but nothing once the reader left: an answer that comes later closes no sheet they opened since. */
export function useCloseWhileShown(close: () => void): () => void {
	const shown = useRef(false);
	useEffect(() => {
		shown.current = true;
		return () => {
			shown.current = false;
		};
	}, []);
	return () => {
		if (shown.current) close();
	};
}
