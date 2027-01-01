import {
  agentOn,
  computerOf,
  type ComputerId,
  idOf,
  pathOf,
  placeOn,
} from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type SavedComputer, toolsOn } from "../../shared/schema/computers.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import {
  ComputerAway,
  ComputerSlow,
  isAway,
  isSlow,
} from "../computers/away.ts";
import { type Computers } from "../computers/index.ts";
import { type Link } from "../computers/link.ts";
import { listing, type Part, reportSlow } from "../computers/slow-log.ts";
import { type Asked } from "../computers/tool-states.ts";
import { noAnswer } from "../computers/words.ts";
import { Refusal } from "../refusal.ts";
import { isPage, patience, waits } from "../sources/cache.ts";
import { explain, ranTooLong } from "../sources/problems.ts";
import { type Orchestrator, type SourceRef } from "./index.ts";
import { type Away, type Inventory } from "./inventory.ts";
import { OpenedTerminal } from "./tools.ts";

// One tool on this Mac and on the other computers, as one tool. Each computer has its own
// adapter, which knows its paths and IDs without the name of the computer.

// How long the list of agents waits for one computer. A page waits less, so that a slow
// computer does not make it show older agents of this Mac.
const mostWait = 5000;
const pageWait = patience - 500;
// A check without a page can wait longer, or a computer that always needs some seconds would
// never start planned work. Only the first time, because one check asks several times.
const patientWait = 15_000;

// The ID of an agent, or the place of a workspace or a project.
const own = (computer: ComputerId, name: string) => {
  if (computerOf(name) !== computer)
    throw Error("This is on another computer than its tool.");
  return name.startsWith(computer + ":") ? pathOf(name) : idOf(name);
};

const named = (computer: ComputerId, name: string) =>
  name.startsWith("/") ? placeOn(computer, name) : agentOn(computer, name);

// What a computer says can be anything, and one path that Ducky refuses must not hide the rest.
function flat<T, U>(rows: T[], change: (row: T) => U): U[] {
  return rows.flatMap((row) => {
    try {
      return [change(row)];
    } catch {
      return [];
    }
  });
}

function placed(computer: ComputerId, found: Inventory): Inventory {
  const place = (path: string) => placeOn(computer, path);
  return {
    projects: flat(found.projects, (p) => ({ ...p, root: place(p.root) })),
    workspaces: flat(found.workspaces, (w) => ({
      ...w,
      ...{ path: place(w.path), root: place(w.root) },
      handle: named(computer, w.handle),
    })),
    agents: flat(found.agents, (a) => ({
      ...a,
      id: agentOn(computer, a.id),
      ...{ path: place(a.path), cwd: place(a.cwd) },
    })),
    ambiguous: flat(found.ambiguous ?? [], place),
    busy: flat(found.busy, ({ agentId, path }) => ({
      path: place(path),
      ...(agentId && { agentId: agentOn(computer, agentId) }),
    })),
  };
}

// The same tool, whose paths and IDs have the name of the computer.
export function onComputer(
  tool: Orchestrator,
  computer: ComputerId,
): Orchestrator {
  const id = (name: string) => own(computer, name);
  const agentThere = (agent: Agent): Agent => ({
    ...agent,
    id: id(agent.id),
    ...(agent.cwd && { cwd: pathOf(agent.cwd) }),
    ...(agent.workspace && {
      workspace: { ...agent.workspace, id: id(agent.workspace.id) },
    }),
  });
  const there = (source: SourceRef) => ({ ...source, root: id(source.root) });
  // A start can open a terminal in a worktree that Ducky then has to know.
  const starting = <T>(start: Promise<T>) =>
    start.catch((error: unknown) => {
      throw error instanceof OpenedTerminal && error.workspaceId
        ? new OpenedTerminal(error.why, placeOn(computer, error.workspaceId))
        : error;
    });
  const { addProject, asker, asking, firstRequests, open, openCheckout } = tool;
  const { openFile, parentOf, records, skills, stop } = tool;
  return {
    id: tool.id,
    async inventory() {
      const found = await tool.inventory();
      return found && placed(computer, found);
    },
    glance: async () =>
      flat(await tool.glance(), (g) => ({
        ...g,
        id: agentOn(computer, g.id),
      })),
    tools: () => tool.tools(),
    accounts: (provider) => tool.accounts(provider),
    models: (provider, account) => tool.models(provider, account),
    ...(skills && {
      skills: (asked) => skills({ ...asked, root: id(asked.root) }),
    }),
    async createWorkspace(source, ...more) {
      const made = await tool.createWorkspace(there(source), ...more);
      return { ...made, id: placeOn(computer, made.id) };
    },
    async launch(source, ...more) {
      const made = await starting(tool.launch(there(source), ...more));
      return {
        ...made,
        agentId: agentOn(computer, made.agentId),
        workspaceId: placeOn(computer, made.workspaceId),
      };
    },
    async launchIn(workspace, ...more) {
      const made = await starting(tool.launchIn(id(workspace), ...more));
      return { ...made, agentId: agentOn(computer, made.agentId) };
    },
    send: (agent, ...more) => tool.send(agentThere(agent), ...more),
    rename: (agentId, name) => tool.rename(id(agentId), name),
    ...(tool.namesAtStart && { namesAtStart: true }),
    completed: (agentId) => tool.completed(id(agentId)),
    answer: (agentId) => tool.answer(id(agentId)),
    worktrees: async (root) =>
      (await tool.worktrees(id(root))).map((path) => placeOn(computer, path)),
    removeWorktree: (path) => tool.removeWorktree(id(path)),
    ...(addProject && { addProject: (root) => addProject(id(root)) }),
    ...(openCheckout && {
      async openCheckout(source) {
        const opened = await openCheckout(there(source));
        return { ...opened, id: placeOn(computer, opened.id) };
      },
    }),
    ...(firstRequests && {
      async firstRequests(agentIds) {
        const found = await firstRequests(agentIds.map(id));
        return new Map(
          [...found].map(([agentId, text]) => [
            agentOn(computer, agentId),
            text,
          ]),
        );
      },
    }),
    ...(asker && { asker: (agentId) => asker(id(agentId)) }),
    ...(asking && { asking: (agentId) => asking(id(agentId)) }),
    ...(parentOf && {
      async parentOf(agentId) {
        const parent = await parentOf(id(agentId));
        return parent && agentOn(computer, parent);
      },
    }),
    ...(tool.reply && {
      reply: (agentId, ...more) => tool.reply!(id(agentId), ...more),
    }),
    ...(records && {
      records: async (agentIds) =>
        (await records(agentIds.map(id))).map(({ parentId, ...found }) => ({
          ...found,
          agentId: agentOn(computer, found.agentId),
          ...(parentId && { parentId: agentOn(computer, parentId) }),
        })),
    }),
    ...(stop && { stop: (agent) => stop(agentThere(agent)) }),
    ...(open && { open: (agent) => open(agentThere(agent)) }),
    ...(openFile && {
      openFile: (workspace, file) => openFile(id(workspace), file),
    }),
  };
}

// The same tool, whose command that ran too long is a late answer and not a failure. Each
// other error stays the same object.
const timely = (tool: Orchestrator, computer: ComputerId) =>
  Object.fromEntries(
    Object.entries(tool).map(([name, part]) => [
      name,
      typeof part !== "function"
        ? part
        : (...args: unknown[]) => {
            const answer: unknown = (part as (...a: unknown[]) => unknown)(
              ...args,
            );
            return answer instanceof Promise
              ? answer.catch((error: unknown) => {
                  throw ranTooLong(error) ? new ComputerSlow(computer) : error;
                })
              : answer;
          },
    ]),
  ) as unknown as Orchestrator;

export type Make = (saved: SavedComputer, link: Link) => Orchestrator;

export function together(
  here: Orchestrator,
  computers: Computers | undefined,
  make: Make,
): Orchestrator {
  if (!computers) return here;
  const { id: tool } = here;
  const name = orchestratorNames[tool];
  // One adapter for each connection, because it remembers what its computer said.
  const made = new WeakMap<Link, { key: string; tool: Orchestrator }>();
  const all = () =>
    computers.on().flatMap((saved) => {
      const link = computers.link(saved.id);
      if (!link || !toolsOn(saved).includes(tool)) return [];
      const key = JSON.stringify(saved);
      let known = made.get(link);
      if (known?.key !== key) {
        known = {
          key,
          tool: timely(onComputer(make(saved, link), saved.id), saved.id),
        };
        made.set(link, known);
      }
      return [{ computer: saved.id, tool: known.tool }];
    });
  const at = (computer: ComputerId | undefined) => {
    if (!computer) return here;
    const found = all().find((c) => c.computer === computer);
    if (!found) throw new ComputerAway(computer);
    return found.tool;
  };
  const of = (name: string) => at(computerOf(name));

  // The one that has these agents, for a question about several of them.
  const byComputer = (agentIds: string[]) => [
    ...Map.groupBy(agentIds, computerOf),
  ];

  const isReady = (computer: ComputerId) =>
    computers.link(computer)?.state().kind === "ready";
  const { nameOf, tools: states } = computers;

  // The list of one computer, which can come long after somebody waited for it.
  type Question = {
    of: Orchestrator;
    asked: Asked;
    start: number;
    // What it asks over the connection now.
    open: Set<{ part: Part }>;
    answer: Promise<Inventory>;
    // The log has it already.
    isReported?: boolean;
  };

  // The newest list that was saved of each computer, because a slow one can end after a later
  // one.
  const read = new Map<ComputerId, number>();
  async function inventoryOf(
    computer: ComputerId,
    there: Orchestrator,
    { asked, open }: Pick<Question, "asked" | "open">,
  ) {
    const at = new Date().toISOString();
    try {
      // A page stops waiting before the list comes, and its answer still counts then.
      const found = await waits.exit(() =>
        listing.run(open, () => there.inventory()),
      );
      if (!found) throw new Refusal(409, `${name} is not installed there.`);
      states.heard(tool, computer, asked);
      if (asked.step > (read.get(computer) ?? 0)) {
        read.set(computer, asked.step);
        computers!.saveLast(tool, computer, at, found);
      }
      return found;
    } catch (error) {
      if (!isReady(computer)) {
        states.forget(tool, computer);
        throw new ComputerAway(computer);
      }
      if (isSlow(error)) states.late(tool, computer, asked);
      else if (isAway(error)) states.forget(tool, computer);
      else
        states.failed(
          ...([tool, computer, asked] as const),
          // The help is written for the tool of this Mac.
          `${nameOf(computer)}: ${explain(name, error).replace("Check the local ", "Check the ")}`,
        );
      throw error;
    }
  }

  // The pages share the question that is open. An action, a check and a page after a click
  // need an answer from now.
  const forPages = new Map<ComputerId, Question>();
  function askFor(computer: ComputerId, of: Orchestrator): Question {
    const isShared = isPage() && !waits.getStore()?.touched;
    const known = forPages.get(computer);
    if (isShared && known?.of === of) return known;
    const about = {
      ...{ asked: states.begin(), start: Date.now() },
      open: new Set<{ part: Part }>(),
    };
    const question: Question = {
      ...{ ...about, of },
      answer: inventoryOf(computer, of, about),
    };
    if (isShared) forPages.set(computer, question);
    const end = () => {
      if (forPages.get(computer) === question) forPages.delete(computer);
    };
    // A late failure is not a failure of Ducky.
    question.answer.then(end, end);
    return question;
  }

  function mostFor(computer: ComputerId) {
    if (isPage()) return pageWait;
    return waits.getStore()?.patient &&
      states.of(tool, computer).kind === "answers"
      ? patientWait
      : mostWait;
  }

  async function inTime(computer: ComputerId, there: Orchestrator) {
    // A tool that does not use the connection of Ducky can take long to say it.
    if (!isReady(computer)) {
      states.forget(tool, computer);
      throw new ComputerAway(computer);
    }
    const limit = mostFor(computer);
    const question = askFor(computer, there);
    const { answer, asked, open, start } = question;
    return new Promise<Inventory>((resolve, reject) => {
      const timer = setTimeout(() => {
        states.late(tool, computer, asked);
        reject(new ComputerSlow(computer));
        if (question.isReported) return;
        question.isReported = true;
        // `open` is empty while nothing waits on the connection, such as between two questions.
        const [first] = open;
        const answered = reportSlow(
          (question) => computers!.noteSlow(computer, question),
          { part: first?.part ?? "agent tool", start, limit },
          async () => computers!.link(computer)?.pulse(),
        );
        answer.then(answered, (error) => {
          // Neither a lost connection nor a command that was stopped at its limit is an answer.
          if (!isAway(error)) answered();
        });
      }, limit);
      answer.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  // Why there is no list of this computer now.
  function rowOf(computer: ComputerId): Away {
    const name = nameOf(computer);
    if (!isReady(computer)) return { computer, reason: noAnswer(name) };
    const state = states.of(tool, computer);
    if (state.kind === "silent") return { computer, reason: state.reason };
    const reason = noAnswer(name, new ComputerSlow(computer));
    return { computer, reason, slow: true };
  }

  async function inventory(only?: "mac"): Promise<Inventory | null> {
    // Nobody may think that the agents there are gone.
    const turnedOff = computers!.saved().filter((c) => !c.on);
    const off = turnedOff.map(({ id, name }) => ({
      ...{ computer: id, reason: `${name} is turned off in Settings.` },
    }));
    const skipped = only
      ? all().map(({ computer }) => ({
          ...{
            computer,
            reason: `Ducky did not ask ${computers!.nameOf(computer)}.`,
          },
        }))
      : [];
    const unasked = [...off, ...skipped];
    const others = only ? [] : all();
    const [mac, ...answers] = await Promise.all([
      here.inventory(),
      ...others.map(async ({ computer, tool: there }) => {
        try {
          return await inTime(computer, there);
        } catch {
          return rowOf(computer);
        }
      }),
    ]);
    // Without this tool on this Mac, a computer that is off can still be where it is.
    const isOnlyOff =
      !mac && turnedOff.some((saved) => toolsOn(saved).includes(tool));
    if (!others.length && !isOnlyOff)
      return mac && unasked.length ? { ...mac, away: unasked } : mac;
    const found = answers.filter((a) => "projects" in a);
    const away = [...unasked, ...answers.filter((a) => "computer" in a)];
    const parts = [...(mac ? [mac] : []), ...found];
    return {
      ...(!mac && { missing: true }),
      projects: parts.flatMap((p) => p.projects),
      workspaces: parts.flatMap((p) => p.workspaces),
      agents: parts.flatMap((p) => p.agents),
      ambiguous: parts.flatMap((p) => p.ambiguous ?? []),
      busy: parts.flatMap((p) => p.busy),
      away,
    };
  }

  // A part of the contract that a tool can lack. `make` never gives less than this Mac has.
  const has = (part: keyof Orchestrator) => !!here[part] || all().length > 0;
  const part = <K extends keyof Orchestrator>(tool: Orchestrator, name: K) => {
    const found = tool[name];
    if (!found)
      throw new Refusal(
        409,
        `${orchestratorNames[tool.id]} cannot do this on this computer.`,
      );
    return found as NonNullable<Orchestrator[K]>;
  };

  const { asker, asking, open, openCheckout, openFile } = here;
  const { parentOf, records, stop } = here;
  return {
    id: tool,
    inventory: (_late, only) => inventory(only),
    glance: async (computer) => at(computer).glance(),
    // These three can be asked of a computer that is off, which rejects.
    tools: async (computer) => at(computer).tools(),
    accounts: async (provider, computer) => at(computer).accounts(provider),
    models: async (provider, account, computer) =>
      at(computer).models(provider, account),
    skills: async (asked, computer) =>
      part(at(computer), "skills")(asked, computer),
    createWorkspace: async (source, ...more) =>
      of(source.root).createWorkspace(source, ...more),
    launch: async (source, ...more) => of(source.root).launch(source, ...more),
    launchIn: async (workspace, ...more) =>
      of(workspace).launchIn(workspace, ...more),
    send: async (agent, ...more) => of(agent.id).send(agent, ...more),
    rename: async (agentId, name) => of(agentId).rename(agentId, name),
    ...(here.namesAtStart && { namesAtStart: true }),
    completed: async (agentId) => of(agentId).completed(agentId),
    answer: async (agentId) => of(agentId).answer(agentId),
    worktrees: async (root) => of(root).worktrees(root),
    removeWorktree: async (path) => of(path).removeWorktree(path),
    // The limits of an account are only those of this Mac, also when another computer has an
    // account with the same ID.
    ...(here.quotas && { quotas: here.quotas }),
    get addProject() {
      return has("addProject")
        ? async (root: string) => part(of(root), "addProject")(root)
        : undefined;
    },
    get firstRequests() {
      if (!has("firstRequests")) return undefined;
      return async (agentIds: string[]) => {
        const found = await Promise.all(
          byComputer(agentIds)
            .map(async ([computer, ids]) => {
              const { firstRequests } = at(computer);
              // One computer without an answer only loses its own references.
              return (await firstRequests?.(ids)) ?? new Map<string, string>();
            })
            .map((asked) => asked.catch(() => new Map<string, string>())),
        );
        return new Map(found.flatMap((map) => [...map]));
      };
    },
    ...(openCheckout && {
      openCheckout: async (source) =>
        part(of(source.root), "openCheckout")(source),
    }),
    ...(asker && {
      asker: async (agentId) => part(of(agentId), "asker")(agentId),
    }),
    ...(asking && {
      asking: async (agentId) => part(of(agentId), "asking")(agentId),
    }),
    ...(parentOf && {
      parentOf: async (agentId) => part(of(agentId), "parentOf")(agentId),
    }),
    ...(here.reply && {
      reply: async (agentId, ...more) =>
        part(of(agentId), "reply")(agentId, ...more),
    }),
    // It rejects when one of them is away, because a missing agent is gone.
    ...(records && {
      records: async (agentIds) =>
        (
          await Promise.all(
            byComputer(agentIds).map(async ([computer, ids]) =>
              part(at(computer), "records")(ids),
            ),
          )
        ).flat(),
    }),
    ...(stop && { stop: async (agent) => part(of(agent.id), "stop")(agent) }),
    ...(open && { open: async (agent) => part(of(agent.id), "open")(agent) }),
    ...(openFile && {
      openFile: async (workspace, file) =>
        part(of(workspace), "openFile")(workspace, file),
    }),
  };
}
