import { basename } from "node:path";
import { agentServices, codeServices } from "../../services/index.ts";
import { computerOf, pathOf, type ComputerId } from "../../shared/places.ts";
import {
  type CheckItem,
  type ComputerList,
  pairingOf,
  type SavedComputer,
  toolsOn,
  wayName,
} from "../../shared/schema/computers.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { adapters } from "../adapters.ts";
import { program } from "../git.ts";
import { waits } from "../sources/cache.ts";
import { notInstalled } from "../orchestrators/index.ts";
import { Refusal } from "../refusal.ts";
import { type Projects } from "../services.ts";
import { type Adapter } from "../sources/roles.ts";
import { ranTooLong } from "../sources/problems.ts";
import { ComputerAway, isAway, isSlow } from "./away.ts";
import { codeOf } from "./disk.ts";
import { type Computers } from "./index.ts";
import { type Link, settled } from "./link.ts";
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

type Item = CheckItem &
  Pick<Check, "code" | "tool"> & {
    // What is wrong with each of these folders. Nothing else needs them.
    closed?: Map<string, string>;
  };

class Closed extends Refusal {
  readonly folders: Map<string, string>;
  constructor(folders: Map<string, string>) {
    super(409, [...folders.values()][0]);
    this.folders = folders;
  }
}

// A command that reached its own limit, or one of several. That says nothing about what is
// missing there.
const isLate = (error: unknown): boolean =>
  error instanceof AggregateError
    ? error.errors.some(isLate)
    : ranTooLong(error);

// The folders of the projects of Ducky on a computer, without its name.
export const foldersIn =
  ({ checkoutsOf, list }: Pick<Projects, "checkoutsOf" | "list">) =>
  (computer: ComputerId) =>
    list()
      // A project that is only there has no checkout of its own.
      .flatMap(({ sourceId }) => [
        sourceId,
        ...checkoutsOf(sourceId).map((c) => c.root),
      ])
      .filter((place) => computerOf(place) === computer)
      .map(pathOf);

export function createChecks(
  computers: Computers,
  parts: ReadonlyMap<string, Pick<Adapter, "elsewhere">> = adapters,
  foldersOn: (computer: ComputerId) => string[] = () => [],
) {
  const partOf = (service: { folder: string }) =>
    parts.get(service.folder)?.elsewhere;

  // macOS asks on its screen before a program can read some folders, or refuses it.
  function foldersOf({ id, name }: SavedComputer, link: Link): Check[] {
    const folders = foldersOn(id);
    if (link.there()!.platform !== "darwin" || !folders.length) return [];
    const help = `Ducky cannot read the folder of a project on ${name}. Check that it is still there.`;
    const problemOf = async (folder: string) => {
      try {
        await link.disk.list(folder);
      } catch (error) {
        // Else it would count as a problem of the connection.
        if (isSlow(error))
          return `macOS can be waiting for an answer on the screen of ${name}. Answer there, then check again.`;
        if (isAway(error)) throw error;
        return ["EPERM", "EACCES"].includes(codeOf(error) ?? "")
          ? `macOS keeps Ducky out of ${basename(folder)}. On ${name}, move the project out of Documents, Desktop, Downloads and iCloud Drive, or allow node under Full Disk Access in System Settings.`
          : help;
      }
    };
    return [
      {
        what: "Folders",
        help,
        async run() {
          const closed = new Map<string, string>();
          await Promise.all(
            folders.map(async (folder) => {
              const problem = await problemOf(folder);
              if (problem) closed.set(folder, problem);
            }),
          );
          if (closed.size) throw new Closed(closed);
        },
      },
    ];
  }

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
      ...foldersOf(saved, link),
    ];
  }

  // The first two decide whether the others can be asked at all.
  function connection(saved: SavedComputer, link: Link): Item[] {
    const { name } = saved;
    const way = wayName(saved);
    const { kind, reason } = link.state();
    const help = reasonText(name, reason);
    if (kind === "missing")
      return [
        { what: way, ok: true },
        { what: "Python 3", ok: false, help },
      ];
    if (kind !== "ready") return [{ what: way, ok: false, help }];
    return [way, "Python 3"].map((what) => ({ what, ok: true }));
  }

  async function ask(saved: SavedComputer, link: Link): Promise<Item[]> {
    await settled(link);
    const first = connection(saved, link);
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
            return {
              ...{ ...item, ok: false, help: isLate(error) ? late : why },
              ...(error instanceof Closed && { closed: error.folders }),
            };
          }
        }),
      );
      return [...first, ...rest];
    } catch (error) {
      if (!isAway(error)) throw error;
      const help = isSlow(error)
        ? `${noAnswer(saved.name, error)} Check again.`
        : reasonText(saved.name, undefined);
      return [{ what: wayName(saved), ok: false, help }];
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
      {
        code,
        folder,
        tool,
        // The folder of the project, with or without its computer.
      }: { code: boolean; folder?: string; tool: OrchestratorId },
    ) {
      if (!id) return;
      const saved = computers.on().find((c) => c.id === id);
      const link = computers.link(id);
      if (!saved || link?.state().kind !== "ready") return;
      const own = folder ? pathOf(folder) : "";
      const blocking = (items: Item[] | undefined) =>
        items?.find(
          (item) =>
            !item.ok &&
            (!item.tool || item.tool === tool) &&
            (!item.code || code) &&
            (!item.closed || item.closed.has(own)),
        );
      const last = known.get(id);
      const isNow = last?.key === keyOf(saved, link);
      if (isNow && !blocking(await last.items)) return;
      const found = blocking(await check(id));
      return found?.closed?.get(own) ?? found?.help;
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
