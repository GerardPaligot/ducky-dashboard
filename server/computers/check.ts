import { agentServices, codeServices } from "../../services/index.ts";
import { type ComputerId } from "../../shared/places.ts";
import {
  type CheckItem,
  type ComputerList,
  pairingOf,
  type SavedComputer,
  toolsOn,
} from "../../shared/schema/computers.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { adapters } from "../adapters.ts";
import { program } from "../git.ts";
import { waits } from "../sources/cache.ts";
import { notInstalled } from "../orchestrators/index.ts";
import { Refusal } from "../refusal.ts";
import { type Adapter } from "../sources/roles.ts";
import { ranTooLong } from "../sources/problems.ts";
import { ComputerAway, isAway, isSlow } from "./away.ts";
import { type Computers } from "./index.ts";
import { type Link } from "./link.ts";
import { askAccount, canAsk } from "./sign-in.ts";
import { noAnswer, reasonText } from "./words.ts";

// Whether another computer has what an agent needs there. Each answer says what to do.

type Check = {
  what: string;
  help: string;
  // Only for work with this tool, or for a project with a code service.
  tool?: OrchestratorId;
  code?: true;
  run(): Promise<unknown>;
};

type Item = CheckItem & Pick<Check, "code" | "tool">;

// The first connection takes a moment, with the login shell there.
async function settled(link: Link) {
  link.again();
  for (let i = 0; i < 300 && link.state().kind === "connecting"; i++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  return link.state();
}

// A command that reached its own limit, or one of several. That says nothing about what is
// missing there.
const isLate = (error: unknown): boolean =>
  error instanceof AggregateError
    ? error.errors.some(isLate)
    : ranTooLong(error);

export function createChecks(
  computers: Computers,
  parts: ReadonlyMap<string, Pick<Adapter, "elsewhere">> = adapters,
) {
  const partOf = (service: { folder: string }) =>
    parts.get(service.folder)?.elsewhere;

  function checksOf(saved: SavedComputer, link: Link): Check[] {
    const { name } = saved;
    const { disk, run } = link;
    const on = toolsOn(saved);
    const own = (
      service: { folder: string },
      rest: Pick<Check, "code" | "tool">,
    ): Check[] => {
      const { check } = partOf(service) ?? {};
      return check
        ? [
            {
              ...{ what: check.what, help: check.help(name), ...rest },
              run: () => check.run(saved, link),
            },
          ]
        : [];
    };
    return [
      ...agentServices()
        .filter((s) => on.includes(s.id))
        .flatMap((s) => own(s, { tool: s.id as OrchestratorId })),
      {
        what: "Git",
        help: `Git is missing on ${name}. Install it there.`,
        run: () => run({ argv: [program, "--version"], timeout: 10_000 }),
      },
      ...codeServices().flatMap((s) => own(s, { code: true })),
      {
        what: "Agent tools",
        help: `No agent tool is signed in on ${name}. Install Claude Code or Codex there, and sign in to it.`,
        run: () => Promise.any(canAsk.map((tool) => askAccount(run, tool))),
      },
      {
        what: "Files",
        help: `Ducky cannot read the home folder of ${name}. Check its permissions there.`,
        run: () => disk.list(link.there()!.home),
      },
    ];
  }

  // The first two decide whether the others can be asked at all.
  function connection(name: string, link: Link): Item[] {
    const { kind, reason } = link.state();
    const help = reasonText(name, reason);
    if (kind === "missing")
      return [
        { what: "SSH", ok: true },
        { what: "Python 3", ok: false, help },
      ];
    if (kind !== "ready") return [{ what: "SSH", ok: false, help }];
    return ["SSH", "Python 3"].map((what) => ({ what, ok: true }));
  }

  async function ask(saved: SavedComputer, link: Link): Promise<Item[]> {
    await settled(link);
    const first = connection(saved.name, link);
    if (link.state().kind !== "ready") return first;
    try {
      const rest = await Promise.all(
        checksOf(saved, link).map(async ({ run, help, ...item }) => {
          try {
            await run();
            return { ...item, ok: true };
          } catch (error) {
            if (link.state().kind !== "ready") throw new ComputerAway(saved.id);
            if (isAway(error)) throw error;
            const late = `${item.what} on ${saved.name} was too slow. Check again.`;
            // Some know better what is wrong.
            const why = error instanceof Refusal ? error.message : help;
            return { ...item, ok: false, help: isLate(error) ? late : why };
          }
        }),
      );
      return [...first, ...rest];
    } catch (error) {
      if (!isAway(error)) throw error;
      const help = isSlow(error)
        ? `${noAnswer(saved.name, error)} Check again.`
        : reasonText(saved.name, undefined);
      return [{ what: "SSH", ok: false, help }];
    }
  }

  type Known = { key: string; items: Promise<Item[]> };
  const known = new Map<ComputerId, Known>();
  const keyOf = (saved: SavedComputer, link: Link) =>
    JSON.stringify([saved, link.state().since]);

  async function check(id: ComputerId) {
    const saved = computers.on().find((c) => c.id === id);
    const link = computers.link(id);
    if (!saved || !link) return;
    // The time that a page waits is too short for this.
    const items = waits.exit(() => ask(saved, link));
    known.set(id, { key: keyOf(saved, link), items });
    const found = await items;
    // The connection perhaps began meanwhile.
    if (known.get(id)?.items === items)
      known.set(id, { key: keyOf(saved, link), items });
    return found;
  }

  const noted = new Map<ComputerId, CheckItem>();
  const plain = (items: Item[]): CheckItem[] =>
    items.map(({ what, ok, help }) => ({ what, ok, ...(help && { help }) }));

  return {
    // What the owner asked for. Undefined for a computer that is off.
    async check(id: ComputerId) {
      noted.delete(id);
      const items = await check(id);
      return items && plain(items);
    },
    // What was wrong after the check, which the page shows with it.
    note: (id: ComputerId, item: CheckItem) => void noted.set(id, item),
    // The last answer, without a question.
    async last(id: ComputerId) {
      const items = known.get(id)?.items;
      const last = noted.get(id);
      return items && [...plain(await items), ...(last ? [last] : [])];
    },
    // Whether the last answer about this connection found something missing.
    async lacks(saved: SavedComputer) {
      const link = computers.link(saved.id);
      const last = known.get(saved.id);
      return (
        !!link &&
        last?.key === keyOf(saved, link) &&
        (noted.has(saved.id) || (await last.items).some((i) => !i.ok))
      );
    },
    // Why nothing can start there now. It asks once for each connection, and again after a
    // failure. One that is away has its own words everywhere.
    async problem(
      id: ComputerId | undefined,
      { code, tool }: { code: boolean; tool: OrchestratorId },
    ) {
      if (!id) return;
      const saved = computers.on().find((c) => c.id === id);
      const link = computers.link(id);
      if (!saved || link?.state().kind !== "ready") return;
      const blocking = (items: Item[] | undefined) =>
        items?.find(
          (item) =>
            !item.ok &&
            (!item.tool || item.tool === tool) &&
            (!item.code || code),
        );
      const last = known.get(id);
      const isNow = last?.key === keyOf(saved, link);
      if (isNow && !blocking(await last.items)) return;
      return blocking(await check(id))?.help;
    },
    // The computers that a service knows and Ducky does not.
    async pairings(): Promise<Pick<ComputerList, "pairings" | "problem">> {
      const taken = new Set(
        computers.saved().flatMap((c) => pairingOf(c) ?? []),
      );
      let problem: string | undefined;
      const found = await Promise.all(
        [...parts.values()].map(async ({ elsewhere }) => {
          try {
            return (await elsewhere?.pairings?.()) ?? [];
          } catch (error) {
            if (!notInstalled(error))
              problem = `Ducky could not read the computers that ${elsewhere!.check.what} knows. Check that it is running.`;
            return [];
          }
        }),
      );
      return {
        pairings: found.flat().filter(({ id }) => !taken.has(id)),
        problem,
      };
    },
    partOf,
  };
}

export type Checks = ReturnType<typeof createChecks>;
