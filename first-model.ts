// The model a new coordinated workspace's make form begins with, so that its coordinator can answer at once.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { firstOffered } from "@earendil-works/pi-roam/v1/web/providers";

/**
 * The model `set` for new sessions where it is among the `offered`, else the one Roam begins a session with where none is
 * set: the first offered; `null` with none.
 */
export function firstModel(offered: readonly ProviderRows[], set: ModelChoice | null): ModelChoice | null {
	const row = offered.find(({ provider }) => provider === set?.provider);
	return row?.models.some(({ model }) => model === set?.model) ? set : firstOffered(offered);
}
