import { designLabel, needsReview } from "../shared/designs.ts";
import { firstOf } from "../shared/launch.ts";
import { hasStarted, isOver, withoutLeft } from "../shared/roadmaps.ts";
import { type Design } from "../shared/schema/designs.ts";
import {
  type Roadmap,
  type Step,
  type StepState,
  type Until,
} from "../shared/schema/roadmaps.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { pausedReason } from "../shared/services.ts";
import { codeOf } from "../services/index.ts";
import { finalAnswer } from "../shared/workflows-runs.ts";
import { endOf } from "./completions.ts";
import { type DesignEngine } from "./designs.ts";
import { accessTo } from "./linked.ts";
import { unanswered } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Preparing } from "./roadmaps-prepare.ts";
import { digest } from "./roadmaps-shape.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type createWorkflows } from "./workflows.ts";

// Follows an approved plan, and starts each step when its turn comes.
export function createFollowing(
  services: Services,
  stores: Stores,
  {
    returns,
    turnOf,
    viewDesign,
  }: Pick<ReturnType<typeof createWorkflows>, "returns" | "turnOf"> & {
    viewDesign: DesignEngine["view"];
  },
  preparing: Preparing,
) {
  const { completions, designs, projects, roadmaps, workflows } = stores;
  const { isDue, renew } = preparing;

  // The pull request from the branch of a step. Throws when the code service does not
  // answer.
  async function pullOf(step: Step, repository: string, fresh?: "fresh") {
    const { requestId } = step.launch;
    const known = step.pull ?? workflows.run(requestId)?.pull;
    const read = (item: string | number) =>
      services.readOutcomes(repository, [item], fresh).get(item)!;
    const found = known ? await read(known.number) : [];
    // The agent or the owner can open another one from the same branch.
    if (found.every((p) => p.state === "CLOSED"))
      found.push(
        ...(await read("ducky/" + requestId)).filter(
          (p) => !p.isCrossRepository,
        ),
      );
    return (
      found.find((p) => p.state === "OPEN") ??
      found.find((p) => p.state === "MERGED") ??
      found.toSorted((a, b) => b.number - a.number).at(0)
    );
  }

  // What a step does until its builder starts.
  async function designOf(
    { end, id }: Design,
    catalog: Catalog,
  ): Promise<StepState | undefined> {
    if (end?.kind === "stopped")
      return { kind: "held", reason: "The design of its task was stopped." };
    const shown = await viewDesign(id, catalog).catch(() => undefined);
    if (!shown) return;
    const { decides, note, state } = shown;
    if (needsReview(shown))
      return {
        ...{ kind: "held", told: true },
        reason: designLabel(shown).detail ?? "Its design waits for you.",
      };
    return {
      kind: "working",
      note:
        note ??
        (state.kind === "working"
          ? "Its Architect writes the design."
          : decides === "lead"
            ? "The Chief of Staff reads its design."
            : undefined),
    };
  }

  // What became of a step that started. Undefined while something does not answer, so
  // that nothing is decided from half of the facts.
  async function follow(
    { projectId, steps }: Roadmap,
    step: Step,
    catalog: Catalog,
  ): Promise<Pick<Step, "finished" | "pull" | "state"> | undefined> {
    const { requestId } = step.launch;
    const record = projects.assignment(requestId);
    const held = (reason: string, told?: true): StepState => ({
      ...{ kind: "held", reason, told },
    });
    const known = { finished: step.finished, pull: step.pull };
    const design = record ? undefined : designs.ofWork(requestId);
    // The code comes after its design, so nothing that waits for this step can start.
    if (design) {
      const state = await designOf(design, catalog);
      return state && { ...known, state };
    }
    if (!record)
      return {
        ...known,
        state: held(
          "Ducky has no record of its start any more. Check its agent.",
        ),
      };
    const access = accessTo(projects, catalog, projectId);
    if (access.kind === "gone") return { ...known, state: held(access.reason) };
    if (access.kind !== "ready") return;
    // Its builder ended, but not its code: the design changes first.
    const back = step.finished
      ? undefined
      : await returns.holds(requestId, catalog, turnOf);
    if (back)
      return {
        ...known,
        state:
          "note" in back
            ? { kind: "working", note: back.note }
            : held(back.you, true),
      };
    const run = workflows.run(requestId);
    const turn = await turnOf(record, catalog, step.finished);
    // What its agent said itself. An agent that ended with a question did not finish.
    const ending = endOf(stores, requestId);
    const wasAsked = completions.wasAsked(requestId);
    const ended =
      step.finished ||
      run?.done?.includes("code") ||
      ending?.kind === "finished" ||
      undefined;
    let finished = ended || (!wasAsked && turn.kind === "done") || undefined;
    // Without a code service, the owner merges the branch and the workflow sees it.
    const here = run?.next.local?.stays && (run.local?.done ? "done" : "open");
    const isWaitedFor = (until: Until) =>
      withoutLeft(steps).some(
        (s) =>
          !hasStarted(s.state) &&
          s.after.some((a) => a.step === step.key && a.until === until),
      );
    // A step that starts from its code, or that did, needs its merge later.
    const isAwaited = (until: "finished" | "merged") =>
      isWaitedFor(until) ||
      (until === "merged" &&
        (isWaitedFor("code") ||
          steps.some(({ after, launch }) => {
            // Reads the runs of only those that could.
            if (!after.some((a) => a.step === step.key && a.until === "code"))
              return false;
            const { early } = workflows.run(launch.requestId) ?? {};
            return !early?.end && early?.from.some((f) => f.id === requestId);
          })));
    const paused = pausedReason(access.project, "code");
    if (paused)
      return {
        ...{ finished, pull: step.pull },
        state:
          step.state.kind === "working" || step.state.kind === "review"
            ? { ...step.state, note: paused }
            : step.state,
      };
    let outcome: Awaited<ReturnType<typeof pullOf>>;
    if (
      !here &&
      (finished || step.pull || run?.pull || turn.kind !== "working")
    )
      try {
        outcome = await pullOf(
          step,
          access.project.repository,
          // An older answer would start the next step one check later.
          isAwaited("merged") ? "fresh" : undefined,
        );
      } catch {
        // The end of its agent is certain, also without the code service.
        const { state } = step;
        return {
          ...{ finished, pull: step.pull },
          state:
            services.limits.held(codeOf(access.project.repository)) &&
            (state.kind === "working" || state.kind === "review")
              ? {
                  ...state,
                  note: unanswered(services, codeOf(access.project.repository)),
                }
              : state,
        };
      }
    // Its pull request is an answer too.
    if (outcome && turn.kind === "done" && ending?.kind !== "needsYou")
      finished = true;
    const pull = outcome
      ? { number: outcome.number, url: outcome.url }
      : step.pull;
    const decide = (): StepState => {
      if (outcome?.state === "MERGED" || here === "done")
        return { kind: "done" };
      if (outcome?.state === "CLOSED")
        return held(`#${outcome.number} was closed without a merge.`);
      if (ending?.kind === "needsYou") return held(ending.reason, true);
      if (
        ending?.kind === "finished" &&
        (!isAwaited("merged") ||
          // It changed nothing, so there is no code to start from.
          (!run?.local?.commit && !isWaitedFor("merged")))
      )
        return { kind: "done" };
      if (run && !run.dismissed) {
        const { state } = run;
        if (state.kind === "stopped") return held(state.reason, true);
        if (state.kind === "waiting") {
          const { note, step, you } = state;
          if (you || state.project === "missing")
            return held(note ?? "Its workflow waits for you.", true);
          return {
            kind: step === "code" || step === "open" ? "working" : "review",
            note,
          };
        }
        const answer = finalAnswer(run);
        if (answer?.kind === "asks")
          return held(answer.question ?? answer.reason, true);
        if (here) return { kind: "ready", here: true };
      }
      // The check sent the work back, or its answer did not come yet.
      if (ending?.kind === "open") return { kind: "working" };
      if (turn.kind === "none") return { kind: "working" };
      if (turn.kind === "working") return { kind: "working", note: turn.note };
      if (turn.kind === "lost" && turn.hidden)
        return { kind: "working", note: turn.reason };
      // Its agent ended badly, so its end never comes for the step that waits for it.
      if (outcome && (finished || !isAwaited("finished")))
        return { kind: "ready" };
      if (turn.kind === "lost") return held(turn.reason);
      // The code service can show a new pull request late.
      if (!turn.rested) return { kind: "working" };
      if (turn.kind === "unsure") return held(turn.note);
      if (here && !finished)
        return held(
          "Its workflow was stopped before the end of the work. Read the answer of its agent.",
        );
      if (isAwaited("merged"))
        return held(
          here
            ? "Its workflow was stopped, and another step waits for the merge of its branch. Read the answer of its agent."
            : "Its agent opened no pull request, and another step waits for its merge. Read its answer, then open the pull request.",
        );
      return finished
        ? { kind: "done" }
        : held(
            "Its agent opened no pull request, and did not say that it finished. Read its answer.",
          );
    };
    return {
      // Nothing is left to wait for after its merge, however its agent ended.
      finished:
        finished || outcome?.state === "MERGED" || here === "done" || undefined,
      ...{ pull, state: decide() },
    };
  }

  // What a step that needs the owner is now, just before it starts again.
  async function catchUp(value: Roadmap, step: Step, catalog: Catalog) {
    if (hasStarted(step.state)) return follow(value, step, catalog);
    const project = accessTo(projects, catalog, value.projectId);
    if (project.kind !== "ready") return;
    const { state } = step;
    // Nobody knows if it started. A pull request from its branch says that it did.
    const outcome = await pullOf(step, project.project.repository).catch(
      () => null,
    );
    if (outcome === null) return;
    return outcome ? { state: { kind: "working" as const } } : { state };
  }

  // The start of an agent can end after the owner stopped the plan. Its launch record
  // says that there is one.
  function settle({ id, steps }: Roadmap) {
    for (const { launch, state } of steps) {
      const record = projects.assignment(firstOf(launch).requestId);
      if (!record || !["waiting", "stopped"].includes(state.kind)) continue;
      roadmaps.changeStep(id, launch.requestId, {
        state:
          record.status === "started"
            ? { kind: "working" }
            : {
                kind: "unconfirmed",
                reason: `The start was not confirmed. Check ${orchestratorNames[launch.orchestrator]}.`,
              },
      });
    }
  }

  // A merge is final, and after a stop nothing waits for an agent that ended.
  const canChange = (value: Roadmap, { pull, state }: Step) =>
    hasStarted(state) &&
    !(state.kind === "done" && (pull || value.state.kind === "stopped"));

  // Whether a check of this plan needs the agents that the tools list now.
  function needsAgents(value: Roadmap) {
    if (value.state.kind === "proposed") return isDue(value.id);
    return value.steps.some((s) => {
      const record = projects.assignment(firstOf(s.launch).requestId);
      return (
        canChange(value, s) ||
        // A tool can list its agent late.
        (!!record && record.status !== "started" && !isOver(s.state))
      );
    });
  }

  // Without a catalog, no plan needed one.
  async function advance(id: string, catalog?: Catalog) {
    const known = roadmaps.get(id);
    if (!known) return;
    // Nobody sees a plan without its project, and its steps would keep their places.
    if (
      known.state.kind === "running" &&
      !projects.list().some((p) => p.id === known.projectId)
    )
      roadmaps.save({
        ...known,
        state: { kind: "stopped", at: new Date().toISOString() },
      });
    if (known.state.kind === "stopped") settle(known);
    const value = roadmaps.get(id)!;
    if (value.state.kind === "proposed") {
      if (catalog && isDue(id)) await renew(value, catalog).catch(() => {});
      return;
    }
    if (value.state.kind !== "running" && value.state.kind !== "stopped")
      return;
    // It ran in a release that did not keep when its last step was over.
    if (
      value.state.kind === "running" &&
      !value.movedAt &&
      value.steps.some((s) => isOver(s.state))
    )
      roadmaps.save({ ...value, movedAt: new Date().toISOString() });
    const followed = catalog
      ? value.steps.filter((s) => canChange(value, s))
      : [];
    await Promise.all(
      followed.map(async (step) => {
        const next = await follow(value, step, catalog!).catch(() => undefined);
        const now = roadmaps
          .get(id)
          ?.steps.find((s) => s.launch.requestId === step.launch.requestId);
        if (!next || !now || !hasStarted(now.state)) return;
        const { finished, pull, state } = now;
        if (digest(next) !== digest({ finished, pull, state }))
          roadmaps.changeStep(id, step.launch.requestId, next);
      }),
    );
    const now = roadmaps.get(id);
    if (
      now?.state.kind === "running" &&
      now.steps.every((s) => isOver(s.state))
    )
      roadmaps.save({
        ...now,
        state: { kind: "done", at: new Date().toISOString() },
      });
  }
  return { advance, catchUp, needsAgents };
}

export type Following = ReturnType<typeof createFollowing>;
