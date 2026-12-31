import { type ComputerId } from "../../shared/places.ts";
import { type Account } from "../../shared/schema/accounts.ts";
import { type AccountRef } from "../../shared/schema/quotas.ts";
import { type SetupAnswer } from "../../shared/schema/stand-ins.ts";
import { orchestratorNames, type ToolRef } from "../../shared/schema/tools.ts";
import { goneTool, toolName } from "../../shared/tool-names.ts";
import * as sample from "./data/computers.ts";
import { read } from "./state.ts";

// By the computer and the ID on the Mac. Every computer starts with the same ones.
const allowed = new Map<string, string | null>();

const keyOf = (computer: ComputerId, account: string) =>
  computer + " " + account;

export const allowThere = (
  computer: ComputerId,
  account: string,
  other: string | null,
) => void allowed.set(keyOf(computer, account), other);

export function allowedOn(computer: ComputerId, account: string) {
  const other = allowed.get(keyOf(computer, account));
  return other === undefined
    ? sample.allowedThere[account]
    : (other ?? undefined);
}

export const accountsOn = ({ provider }: ToolRef): Account[] =>
  sample.accountsThere[provider] ?? [];

type Found = { answer: SetupAnswer; account?: Account };

// What a start on this computer finds for an account of the Mac.
export function findOn(
  computer: ComputerId,
  ref: ToolRef & Partial<AccountRef>,
  bot?: string | null,
): Found {
  const { bots, computers } = read();
  const there = computers?.find((c) => c.id === computer);
  const name = there?.name ?? "another computer";
  if (there && !there.tools.includes(ref.orchestrator))
    return {
      answer: {
        state: "noTool",
        problem: `${orchestratorNames[ref.orchestrator]} is not set up on ${name}.`,
      },
    };
  if (there?.state !== "ready") return { answer: { state: "away" } };
  if (!sample.toolsThere.some((t) => t.id === ref.provider))
    return { answer: { state: "noTool", problem: goneTool(ref) } };
  const { account = "active" } = ref;
  const known = accountsOn(ref);
  for (const [state, id] of [
    ["same", sample.sameThere[account]],
    ["allowed", allowedOn(computer, account)],
  ] as const) {
    const found = known.find((a) => a.id === id);
    if (found) return { answer: { state, name: found.name }, account: found };
  }
  const own = bots?.find((b) => b.id === bot)?.name;
  const of = own ? " of " + own : "";
  // Paseo says it only for Claude.
  const isUnknown =
    ref.orchestrator === "paseo" && ref.provider !== "claude" && !!ref.account;
  return {
    answer: {
      state: "missing",
      problem: isUnknown
        ? `Paseo does not say whose the ${toolName(ref)} account${of} is, so Ducky cannot find it on ${name}. Allow one in Settings, under Computers.`
        : `The ${toolName(ref)} account${of} is not on ${name}. Sign in to it there, or allow another one in Settings, under Computers.`,
    },
  };
}
