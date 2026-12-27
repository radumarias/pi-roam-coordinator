// Work the plugin's loops do in a scope of its own.

import { type Ctx, type Host, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";

type Root = Ctx<PiRoamPrincipal>;

/**
 * Does `act` as the server in a scope of its own, as what it reaches would keep sessions' workers up; ends when that has
 * ended. The scope itself ends at once with the plugin's version, what runs in it a little later: a loop that waited for
 * the scope alone would leave its work beside the next version's. A failure is reported as one of `what`.
 */
export async function scoped(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	act: (root: Root) => Promise<void>,
	what: string,
	ctx: Root,
): Promise<void> {
	let running: Promise<void> | undefined;
	try {
		await host.root((root) => {
			running = act(root);
			return running;
		}, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted !== true) reportError(`coordinator: ${what}`, error, ctx);
	}
	await running?.catch(() => {});
}
