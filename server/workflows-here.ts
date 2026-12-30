import { shownFiles, type LocalWork } from "../shared/schema/local.ts";
import { existsSync } from "node:fs";
import { lastCheck } from "../shared/final.ts";
import { launchBranch } from "../shared/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { endedAs } from "../shared/workflows-words.ts";
import { type StackEngine } from "./early-stacks.ts";
import { type EarlyReader } from "./early-updates.ts";
import { hiddenIn } from "./linked.ts";
import {
  isBehind,
  readReady,
  readTree,
  unsentIn,
  type LocalFacts,
} from "./local.ts";
import {
  type Catalog,
  branchHere,
  countBeyondAll,
  forkHere,
} from "./orchestrators/index.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { byKey } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { hasEnded, isAtWork, isStarted, stop } from "./turns.ts";
import { type Pulls } from "./workflows-pulls.ts";
import { endTask, goneFrom, withTime } from "./workflows-states.ts";
import { type Facts, type Pull } from "./workflows-types.ts";

const branches = "refs/heads/";

// The work that is only on this Mac.
export function createHere(
  services: Services,
  stores: Stores,
  { branchesFor, openingByHand }: Pick<Pulls, "branchesFor" | "openingByHand">,
  { readEarlier, readUpdate }: Pick<EarlyReader, "readEarlier" | "readUpdate">,
  { readStack }: Pick<StackEngine, "readStack">,
) {
  const { projects, workflows } = stores;

  // The last answer of the agents that were asked for a commit. The owner can be asked for
  // days, and nothing changes while its agent does nothing.
  const said = new Map<string, { at: string; text?: string }>();

  // What only a review in Ducky needs, and only once it does.
  async function localFacts(
    run: Run,
    facts: Facts,
    project: DuckyProject,
    catalog: Catalog,
  ): Promise<LocalFacts> {
    const { repository, sourceId } = project;
    const { git } = services;
    const { early, late, local, next, result } = run;
    const { branch, reviewed, turns } = facts;
    const code = projects.assignment(run.id);
    const findings = stores.local.findings(run.id);
    const found: LocalFacts = { findings };
    const pull = facts.pull as Exclude<Facts["pull"], "unread">;
    const { stays } = next.local!;
    if (stays) found.stays = true;
    if (pull && pull.state !== "OPEN") return found;
    const agents = [
      ...Object.values(turns),
      ...facts.reviews.map((r) => r.turn),
    ];
    if (early && !early.end && !agents.some(isAtWork))
      found.early = {
        below: await readEarlier({ id: run.id, early }, project),
      };
    const place = { git, sourceId, path: code?.workspaceId, branch };
    const agent = catalog.agents.find((a) => a.id === code?.agentId);
    // It was seen to end well, so its turn does not say it.
    if (
      code &&
      !agent &&
      hasEnded(turns.code) &&
      !hiddenIn(projects, catalog, code)
    )
      found.gone = goneFrom(orchestratorNames[code.orchestrator]);
    const isAsked = hasEnded(turns.commit!);
    const isLate = !!local?.commit && !!late && !reviewed;
    if (isLate || (!local?.commit && (isAsked || pull)))
      found.ready = await readReady(place, {
        ...{ isLate, pull, stays, early: run.early },
        answer:
          isAsked && agent
            ? async () => {
                const known = said.get(agent.id);
                if (known?.at === agent.updatedAt) return known.text;
                const { text } = await services.orchestrators
                  .find((o) => o.id === agent.orchestrator)!
                  .answer(agent.id);
                said.set(agent.id, { at: agent.updatedAt, text });
                return text;
              }
            : undefined,
      });
    const works = [turns.fix, ...facts.reviews.map((r) => r.turn)];
    if (
      !local?.commit ||
      works.some(isAtWork) ||
      !facts.reviews.every(isStarted)
    )
      return found;
    const unsent = unsentIn(run, findings);
    const below = found.early?.below;
    const isMerged = typeof below === "object" && below.kind === "merged";
    if (isMerged && !pull && !unsent.length)
      found.early!.update = await readUpdate(run, below, project, branch!);
    if (
      typeof below === "object" &&
      (below.kind === "open" || (below.kind === "merged" && early!.stack)) &&
      !unsent.length
    )
      found.early!.stack = await readStack(
        ...([run, below, pull, branch!, catalog] as const),
      );
    const { update } = found.early ?? {};
    // Once it is solved, Git does not tell any more.
    if (
      typeof update === "object" &&
      update.hadConflict.length > (early!.conflicts?.length ?? 0)
    )
      workflows.change(run.id, {
        early: { ...early!, conflicts: update.hadConflict },
      });
    const last = local.sends?.at(-1);
    if (!pull && !stays)
      found.opening = await openingByHand(run, code, catalog);
    if (
      unsent.length ||
      (last && turns.fix.kind === "none") ||
      (stays && !result) ||
      update ||
      // While the owner is asked, nothing changes what Ducky does.
      (!pull && next.open && turns.open.kind === "none")
    )
      found.tree = await readTree(
        ...([place, run, pull] as const),
        typeof update === "object" && update.isDone,
      );
    if (pull && !result && !unsent.length)
      found.behind = await isBehind(
        ...([place, run, findings, pull.head!] as const),
        async (commit) =>
          (
            await services.readBranch(
              ...([repository, pull.branch!, commit, "fresh"] as const),
            )
          ).pushed,
      );
    return found;
  }

  // The branches of the agents in a folder without a code service, and the commits of its
  // default branch.
  async function readFolder(sourceId: string) {
    const { git } = services;
    const [refs, main] = await Promise.all([
      git.refs(sourceId, [branches + launchBranch("")]),
      branchHere(git, sourceId),
    ]);
    return {
      commits: main?.commits ?? [],
      heads: new Map(
        [...refs].map(([ref, { commit }]) => [
          ref.slice(branches.length),
          commit,
        ]),
      ),
    };
  }

  // Whether a default branch has a commit. The key holds the commits of both, so the answer
  // never changes.
  const isIn = byKey(
    async (key) => {
      const [root, head, commits] = JSON.parse(key) as [
        string,
        string,
        string[],
      ];
      return !(await countBeyondAll(services.git, root, head, commits));
    },
    Infinity,
    undefined,
    1024,
  );

  // The last commit of work that stays on this Mac. Once its branch is gone, the last one
  // that Ducky saw.
  async function readHere(
    run: Run,
    sourceId: string,
    branch: string,
    { commits, heads }: Awaited<ReturnType<typeof readFolder>>,
  ): Promise<Exclude<Facts["here"], "unread">> {
    const { base, commit, end } = run.local!;
    const head =
      heads.get(branch) ?? end?.commit ?? lastCheck(run)?.head ?? commit!;
    return {
      pull: {
        ...{ number: 0, url: "", state: "OPEN", branch, head, into: base },
        ...{ conflicts: false, draft: false },
      },
      merged:
        commits.length > 0 &&
        (await isIn(JSON.stringify([sourceId, head, commits]))),
    };
  }

  // Undefined for other work, and before its first commit.
  async function hereOf(run: Run, branch?: string): Promise<Facts["here"]> {
    const project = projects.list().find((p) => p.id === run.projectId);
    if (!project || !run.next.local?.stays || !run.local?.commit || !branch)
      return;
    const { sourceId } = project;
    return readFolder(sourceId)
      .then((folder) => readHere(run, sourceId, branch, folder))
      .catch(() => "unread");
  }

  // What the owner finds at the end of such work.
  async function noteEnd(
    run: Run,
    sourceId: string,
    { branch = "", head = "" }: Pull,
  ) {
    if (run.local!.end?.commit === head) return;
    const { git } = services;
    const fork = await forkHere(git, sourceId, head);
    const files = await git.statusSince(
      sourceId,
      fork?.beyond ? fork.start : run.local!.start!,
      head,
    );
    const path = projects.assignment(run.id)?.workspaceId;
    workflows.change(run.id, {
      local: {
        ...workflows.run(run.id)!.local,
        end: {
          ...{ branch, commit: head, count: files.length },
          path: path && existsSync(path) ? path : undefined,
          files: files.slice(0, shownFiles).map((f) => f.path),
        },
      },
    });
  }

  // The end of work that stays on this Mac. A second one changes nothing.
  function endHere(
    { id, local, next, state }: Run,
    by: NonNullable<LocalWork["done"]>["by"],
  ) {
    if (!next.local?.stays)
      return refuse(409, "The end of this task is its pull request.");
    const run = workflows.run(id)!;
    if (local?.done) return ok();
    const step = "step" in state ? state.step : next.final ? "final" : "commit";
    workflows.change(id, {
      state: withTime(stop(step, endedAs[by])),
      local: { ...local, done: { at: new Date().toISOString(), by } },
      ...{ dismissed: true, seen: undefined },
    });
    endTask(stores, run);
    return ok();
  }

  // What Git says about work that stays on this Mac, without a question to a tool. One check
  // of all tasks reads each folder once, because finished work can wait for days.
  function lookingHere() {
    const folders = new Map<string, ReturnType<typeof readFolder>>();
    return async (run: Run) => {
      const project = projects.list().find((p) => p.id === run.projectId);
      if (!project || !run.local?.commit) return;
      const { sourceId } = project;
      const reading = folders.get(sourceId) ?? readFolder(sourceId);
      folders.set(sourceId, reading);
      const folder = await reading;
      const names = await branchesFor(run, sourceId, [...folder.heads.keys()]);
      if (names.length !== 1) return;
      return readHere(run, sourceId, names[0], folder);
    };
  }
  return { endHere, lookingHere, noteEnd, hereOf, localFacts };
}

export type Here = ReturnType<typeof createHere>;
