// What sessions spent on models (`Spent`): summed from what Pi Durable keeps of a session (`spentIn`, on its worker), added
// up (`sumOf`) and in words (`costText`, `tokensText`). Pure.

import { formatNumber, int, num, obj, type Static } from "@earendil-works/pi-roam/v1";

/** What was spent: `cost` in millionths of a dollar, tokens read (`input`, those kept from before among them) and written. */
export const SPENT = { cost: int(), input: int(), output: int() };

const Spent = obj(SPENT);

/** What was spent (see `SPENT`). */
export type Spent = Static<typeof Spent>;

/** Nothing spent. */
export const NOTHING_SPENT: Spent = { cost: 0, input: 0, output: 0 };

/** What was spent as agents read it: `cost` in dollars, tokens `read` and `written`. */
export const SpentLook = obj({ cost: num(), read: int(), written: int() });

const MILLION = 1_000_000;

/** What of a model's usage counts here, as Pi Durable keeps it. */
type Usage = {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly cost: { readonly total: number };
};

/** What a session spent, by model and by tool (Pi Durable's `UsageState`). */
type Ledger = { readonly models: Readonly<Record<string, Usage>>; readonly tools: Readonly<Record<string, Usage>> };

/** What the session with `ledger` spent. */
export function spentIn({ models, tools }: Ledger): Spent {
	const all = [...Object.values(models), ...Object.values(tools)];
	return sumOf(
		all.map(({ cost, input, output, cacheRead, cacheWrite }) => ({
			cost: Math.round(cost.total * MILLION),
			input: input + cacheRead + cacheWrite,
			output,
		})),
	);
}

/** `one` with `other` put to it, or taken off it, never below nothing. */
export function withSpent(one: Spent, other: Spent, way: "on" | "off" = "on"): Spent {
	const sign = way === "on" ? 1 : -1;
	return {
		cost: Math.max(0, one.cost + sign * other.cost),
		input: Math.max(0, one.input + sign * other.input),
		output: Math.max(0, one.output + sign * other.output),
	};
}

/** `all` together. */
export const sumOf = (all: readonly Spent[]): Spent => all.reduce((sum, one) => withSpent(sum, one), NOTHING_SPENT);

/** How numbers are written, each once: a formatter is kept for each of these. */
const CENTS = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;
const DOLLARS = { ...CENTS, minimumFractionDigits: 0, maximumFractionDigits: 0 } as const;
const SHORT = { notation: "compact", maximumFractionDigits: 1 } as const;

/** `cost` in dollars, as people read money: whole ones from a hundred on, and what is less than a cent as that. */
export function costText(cost: number): string {
	const dollars = cost / MILLION;
	if (cost > 0 && dollars < 0.01) return `<${costText(MILLION / 100)}`;
	return formatNumber(dollars, dollars >= 99.995 ? DOLLARS : CENTS);
}

/** `tokens` in short, such as 1.2M. */
export const tokensText = (tokens: number): string => formatNumber(tokens, SHORT);

/** `spent` as agents read it, to a hundredth of a cent. */
export const lookOfSpent = ({ cost, input, output }: Spent): Static<typeof SpentLook> => ({
	cost: Math.round(cost / 100) / 10_000,
	read: input,
	written: output,
});
