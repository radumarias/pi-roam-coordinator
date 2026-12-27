// A host over one store file for the tests of the plugin's own stores: opened again, it is what a restart finds.

import assert from "node:assert/strict";
import { join } from "node:path";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type FacetHost,
	type Host,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";

/** Serves `serve` over the store in `folder`; `close` ends it. */
export async function storeHost(folder: string, serve: (host: FacetHost<PiRoamPrincipal>) => void) {
	const kept = await openStore(sqliteBackend(await openNodeSqliteDatabase(join(folder, "store.db"))), context);
	const host: Host<PiRoamPrincipal> = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store: kept,
		onError: (error) => assert.fail(error.kind),
	});
	await host.load([{ name: "store", facet: defineFacet((host) => serve(host)) }], context);
	const close = async () => {
		await host.close(context);
		await kept.close(context);
	};
	return { host, close };
}
