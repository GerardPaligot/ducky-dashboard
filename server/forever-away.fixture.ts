// The other computer of the small worlds, for the kinds that work there.
import { type Assignment } from "../shared/schema/launch.ts";
import { ComputerAway } from "./computers/away.ts";
import { computer, root, type Kind } from "./forever-team.fixture.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type ToolRef } from "../shared/schema/tools.ts";
import { type Where } from "./tools.ts";

type Known = {
  kind: Pick<Kind, "elsewhere">;
  now: number;
  outage?: string;
  backAt?: number;
};

const away: Catalog["away"] = [
  { computer, tool: "paseo", reason: "The computer does not answer." },
];

export function otherComputer(now: () => Known) {
  const elsewhere = () => (now().kind.elsewhere ? computer : undefined);
  const isAway = () => now().outage === "computer";
  const ask = () => {
    if (isAway()) throw new ComputerAway(computer);
  };
  const lacksPlugin = (_: ToolRef, { profile }: Where) =>
    now().outage === "plugin" && profile
      ? { name: "workbench", skill: "build", why: "missing" as const }
      : undefined;
  return {
    // The computer of the work, when that is not this Mac.
    elsewhere,
    isAway,
    // Throws while it does not answer.
    ask,
    // Everything that asks it fails then, and nothing says that a folder or a commit is gone.
    reached: <T extends object>(what: T) =>
      new Proxy(what, {
        get(target, key) {
          const found: unknown = Reflect.get(target, key);
          return typeof found === "function" && isAway()
            ? () => Promise.reject(new ComputerAway(computer))
            : found;
        },
      }),
    // What `createSlots` asks: the plugin of the harness is missing for each agent that starts,
    // and not for a message to one that works already.
    plugin: [
      (tool: ToolRef, where: Where) =>
        lacksPlugin(tool, where) && "The plugin is missing.",
      ...([undefined, undefined] as const),
      lacksPlugin,
    ] as const,
    // Its folder has the same path there.
    checkouts: () =>
      elsewhere()
        ? [{ home: root, computer, root, workspaceId: root, runs: true }]
        : [],
    // Whatever did not answer is back.
    ended: () => ({
      outage: undefined,
      ...(isAway() && { backAt: now().now }),
    }),
    silent: () => (isAway() ? away : []),
    // Whether Ducky may start this now.
    isWrong: (request: Pick<Assignment, "computer">) =>
      isAway() || request.computer !== elsewhere(),
    computers: {
      backAt: (id?: string) =>
        !id ? 0 : isAway() ? now().now : (now().backAt ?? 0),
      nameOf: () => "The computer",
      link: () => ({ state: () => ({ kind: isAway() ? "away" : "ready" }) }),
    },
  };
}
