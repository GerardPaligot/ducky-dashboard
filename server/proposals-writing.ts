// The half of a proposal that begins once the owner accepted something: the launch that
// writes it, and the one pull request that has it.
import { codeName } from "../services/index.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ProposalState } from "../shared/schema/proposals.ts";
import { type Planning } from "./launch-planning.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Proposing } from "./proposals.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { explain } from "./sources/problems.ts";
import { rootOfWork } from "./located.ts";

const now = () => new Date().toISOString();

export type Item = {
  id: string;
  projectId: string;
  createdAt: string;
};

export type Writing<T extends Item, Refused extends { id: string }> = {
  store: {
    get(id: string): T | undefined;
    // Changes nothing when it is not in one of these states any more.
    change(
      id: string,
      from: ProposalState["kind"][],
      value: Partial<Omit<T, "id">>,
      more?: { refused?: Refused[]; forget?: string[] },
    ): boolean;
    refusedOf(projectId: string): Refused[];
  };
  // What the store keeps once the owner decided: the refusals, and those to forget.
  decided: (value: T) => { refused: Refused[]; forget: string[] };
  // The refusals that only Apply kept.
  undone: (value: T) => string[];
  // Everything that the owner decides about. Apply refuses it once it changed.
  parts: (value: T) => { id: string }[];
  // Why it cannot be applied yet.
  problem: (value: T | undefined) => string | undefined;
  // What the launch that writes it gets.
  written: (value: T) => {
    value: Lesson;
    fill?: (prompt: string) => string;
  };
  texts: {
    gone: string;
    // Another one would hide what the owner accepted.
    works: string;
    left: string;
    unchecked: string;
    writing: string;
    changed: string;
    has: (pull: number) => string;
  };
};

export function createWriting<
  T extends Item & { state: ProposalState<Refused> },
  Refused extends { id: string },
>(
  { directory, services, stores, turnOf }: Proposing,
  kind: Writing<T, Refused>,
) {
  const { projects, workflows } = stores;
  const { store, texts } = kind;

  const stateOf = (state: ProposalState<Refused>) =>
    ({ state }) as Partial<Omit<T, "id">>;

  // The pull request that has what the owner accepted, unless it was closed without a merge.
  // "fresh" is for a decision that must not rest on an old answer, and "paced" for one that
  // is asked again and again.
  async function pullWith(
    launch: string,
    project: DuckyProject,
    read: "fresh" | "paced" = "fresh",
  ) {
    const branch = launchBranch(launch);
    const known = workflows.run(launch)?.pull;
    try {
      const items = known
        ? [known.number]
        : // The tool can add a number to the name.
          [
            branch,
            ...(await services.git.branchesOf(
              rootOfWork(projects, project, launch),
              branch,
            )),
          ];
      const found = await Promise.all(
        services
          .readOutcomes(
            ...([project.repository, items] as const),
            read === "fresh" ? read : undefined,
          )
          .values(),
      );
      return found.flat().find((p) => p.state !== "CLOSED");
    } catch (error) {
      throw new Refusal(
        502,
        texts.unchecked + " " + explain(codeName(project.repository), error),
      );
    }
  }

  // Whether an agent goes on with what the owner accepted.
  async function isWriting(launch: string, catalog: Catalog) {
    const { kind } = await turnOf(projects.assignment(launch), catalog);
    return (
      kind === "working" || workflows.run(launch)?.state.kind === "waiting"
    );
  }

  // Why another one would hide what no pull request has yet.
  async function unwritten(
    { state }: Pick<T, "state">,
    project: DuckyProject,
    catalog: Catalog,
    read?: "fresh" | "paced",
  ) {
    if (state.kind !== "applied") return;
    if (await pullWith(state.launch, project, read)) return;
    return (await isWriting(state.launch, catalog)) ? texts.works : texts.left;
  }

  // Shows the proposals again after the agent that wrote them stopped.
  async function reopen(id: string): Promise<Answer> {
    const value = store.get(id);
    const project = projects.list().find((p) => p.id === value?.projectId);
    if (value?.state.kind !== "applied" || !project)
      return refuse(409, texts.gone);
    const { at, launch, refused } = value.state;
    if (await isWriting(launch, await directory()))
      return refuse(409, texts.writing);
    const pull = await pullWith(launch, project);
    if (pull) return refuse(409, texts.has(pull.number));
    const { state } = store.get(id) ?? {};
    if (state?.kind !== "applied" || state.launch !== launch)
      return refuse(409, texts.gone);
    store.change(id, ["applied"], stateOf({ kind: "proposed", at }), {
      refused,
      forget: kind.undone(value),
    });
    // Nobody can resume it beside the next one.
    workflows.dismiss(launch);
    return ok();
  }

  // What the launch of the agent that writes what the owner accepted needs.
  function applying(
    id: string,
    launchId: string,
  ): Pick<Planning, "gate" | "lesson"> {
    const value = store.get(id);
    if (!value) return {};
    const parts = JSON.stringify(kind.parts(value));
    return {
      gate() {
        const known = store.get(id);
        const state = known?.state;
        // A tool can ask a second time.
        if (state?.kind === "applied" && state.launch === launchId) return;
        return (
          kind.problem(known) ??
          (JSON.stringify(kind.parts(known!)) === parts
            ? undefined
            : texts.changed)
        );
      },
      lesson: {
        ...kind.written(value),
        keep() {
          const own = new Set(kind.parts(value).map((part) => part.id));
          const refused = store
            .refusedOf(value.projectId)
            .filter((r) => own.has(r.id));
          store.change(
            id,
            ["proposed"],
            stateOf({
              ...{ kind: "applied", at: now(), launch: launchId },
              refused,
            }),
            kind.decided(value),
          );
          return () =>
            void store.change(id, ["applied"], stateOf(value.state), {
              refused,
              forget: kind.undone(value),
            });
        },
      },
    };
  }

  return { applying, isWriting, pullWith, reopen, unwritten };
}
