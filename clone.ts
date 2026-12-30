// The project from GitHub a new coordinated workspace is made with, as someone types or pastes it into the make form:
// its name, its page's address, or what GitHub gives to clone it with. Pure: the form and the server read it alike.

import { isGitHub, type Repository, repositoryAt } from "./github.ts";

/** The folder in a person's home that projects go in where nobody chose one. */
export const PROJECTS = "dev";

/** A project to clone, and the address git takes it from: one made here, or of ssh as it was written. */
export type Wanted = { readonly repository: Repository; readonly address: string };

/** The project `typed` names; `undefined` for anything else. */
export function wantedIn(typed: string): Wanted | undefined {
	const text = typed.trim().replace(/^(gh repo|git) clone\s+/, "");
	const address = /^[\w-]+\/[\w.-]+$/.test(text) ? `https://github.com/${text}` : text;
	const web = /^(?:https?:\/\/)?(?:[^@/\s]*@)?(?:www\.)?([\w.-]+)\/([^/\s]+)\/([^/\s?#]+)(?:[/?#]\S*)?$/.exec(address);
	const repository = repositoryAt(web === null ? address : `https://${web[1]}/${web[2]}/${web[3]}`);
	if (repository === undefined || repository.name.toLowerCase() === ".git") return undefined;
	const { host, owner, name, ssh } = repository;
	// The name before the @ goes to ssh: no option, and no password.
	if (ssh) return /^(ssh:\/\/)?\w[\w.-]*@/.test(address) ? { repository, address } : undefined;
	return web !== null && isGitHub(host) ? { repository, address: `https://${host}/${owner}/${name}.git` } : undefined;
}
