import { inOrder, topicOf, withoutLeft } from "../shared/roadmaps.ts";
import {
  shownRoadmap,
  type Roadmap,
  type RoadmapPrompts,
  type RoadmapRequest,
  type ShownRoadmap,
} from "../shared/schema/roadmaps.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Agents } from "./agents.ts";
import { type DesignEngine } from "./designs.ts";
import { type Directory } from "./orchestrators/index.ts";
import { changed, createAnswers } from "./roadmaps-answers.ts";
import { createFollowing } from "./roadmaps-follow.ts";
import { createPreparing } from "./roadmaps-prepare.ts";
import { promptsOf } from "./roadmaps-prompts.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type createWorkflows } from "./workflows.ts";

// The plans that the lead of a project proposes. The owner approves one once. Each of its
// steps is then a planned start with its workflow, so this only follows them.
export function createRoadmaps(
  services: Services,
  stores: Stores,
  linkedAgents: Agents["linkedAgents"],
  {
    returns,
    turnOf,
  }: Pick<ReturnType<typeof createWorkflows>, "returns" | "turnOf">,
  { view: viewDesign, start }: Pick<DesignEngine, "start" | "view">,
  directory: Directory,
) {
  const { bots, roadmaps } = stores;
  const preparing = createPreparing(services, stores, linkedAgents, start);
  const { fixedIn, renew, revisedBy } = preparing;
  const { isRead, loseWaits, losesOf } = preparing.between;
  const following = createFollowing(
    services,
    stores,
    { returns, turnOf, viewDesign },
    preparing,
  );
  const { advance, needsAgents } = following;
  const answers = createAnswers(stores, directory, start, preparing, following);
  const { approve, edit, failed, goOnWithout, inTurn, propose } = answers;
  const { rename, send, shownAs, solve } = answers;

  // `all` has every plan of its project.
  function show(roadmap: Roadmap, all: Roadmap[]): ShownRoadmap {
    const { message, steps, ...value } = roadmap;
    const loses =
      value.state.kind === "proposed"
        ? losesOf(roadmap, [...fixedIn(revisedBy(roadmap, all)), ...steps], all)
        : [];
    // What each step waits for now, also after the owner left another one out.
    const now = withoutLeft(steps);
    return shownRoadmap.parse({
      ...{ ...value, message },
      loses: loses.length ? loses : undefined,
      steps: inOrder(
        steps.map((s) => now.find((n) => n.key === s.key) ?? s),
      ).map((step) => ({
        ...step,
        use: step.launch.profile,
        // Only where its task would start with a design.
        without: step.launch.undesigned,
        launchId: step.launch.requestId,
        designerId: step.launch.designer?.bot?.id,
      })),
    });
  }

  return {
    // For the parts of a split, which go on in the same way.
    following,
    propose,
    shown(visible: Pick<DuckyProject, "id">[]) {
      const all = roadmaps.list();
      return all
        .filter(
          (r) => !r.dismissed && visible.some((p) => p.id === r.projectId),
        )
        .map((r) => show(r, all));
    },
    of(projectId: string) {
      const { answers, approved } = roadmaps.of(projectId);
      const all = [...approved, ...answers];
      const shown = (r: Roadmap) => show(r, all);
      return { approved: approved.map(shown), answers: answers.map(shown) };
    },
    async tick(listed: typeof directory) {
      const all = roadmaps.list();
      for (const projectId of new Set(all.map((r) => r.projectId)))
        loseWaits(projectId, undefined, all);
      for (const old of all)
        if (old.dismissed && !isRead(old, all)) roadmaps.remove(old.id);
      const list = all.filter(
        (r) =>
          !r.dismissed &&
          ["proposed", "running", "stopped"].includes(r.state.kind),
      );
      if (!list.length) return;
      const catalog = list.some(needsAgents) ? await listed() : undefined;
      // Also confirms the launches whose agent a tool lists late.
      if (catalog) await linkedAgents(catalog);
      await Promise.all(
        list.map(({ id, projectId }) =>
          inTurn(projectId, () => advance(id, catalog)),
        ),
      );
    },
    async prompts(id: string): Promise<Answer> {
      const value = roadmaps.get(id);
      if (!value) return refuse(404, "This plan is not there any more.");
      return inTurn(value.projectId, async () => {
        try {
          const now =
            value.state.kind === "proposed"
              ? await renew(value, await directory())
              : value;
          return ok({
            version: now.version,
            steps: now.steps.map(({ key, launch }) => ({
              key,
              prompts: promptsOf(launch, bots.list()),
            })),
            message: now.message?.launch.prompt,
          } satisfies RoadmapPrompts);
        } catch (error) {
          return failed(error);
        }
      });
    },
    async handle(request: RoadmapRequest): Promise<Answer> {
      const { id, type } = request;
      const known = roadmaps.get(id);
      if (!known)
        return type === "dismiss"
          ? ok()
          : refuse(404, "This plan is not there any more.");
      const at = new Date().toISOString();
      const { kind } = known.state;
      // These three wait for nothing, so a slow tool cannot hold a stop back.
      switch (type) {
        case "stop":
          if (kind === "running")
            roadmaps.save({ ...known, state: { kind: "stopped", at } });
          loseWaits(known.projectId);
          return ok();
        case "refuse": {
          if (!shownAs(id, request.version)) return refuse(409, changed);
          const reason = request.reason || undefined;
          roadmaps.save({
            ...{ ...known, topic: topicOf(known) },
            state: { kind: "refused", at, reason },
          });
          return ok();
        }
        case "dismiss":
          if (kind === "running" || kind === "proposed")
            return refuse(409, changed);
          // A step of another plan can still start from what this one did.
          if (kind !== "refused" && isRead(known))
            roadmaps.save({ ...known, dismissed: true });
          else roadmaps.remove(id);
          loseWaits(known.projectId, known);
          return ok();
      }
      // Whether this click approved it, and not an earlier one.
      let approved = false;
      const answer = await inTurn(known.projectId, async () => {
        try {
          if (type === "edit") return await edit(request);
          if (type === "rename") return rename(id, request.name);
          if (type === "without") return goOnWithout(id, request.launchId);
          if (type !== "approve")
            return await solve(type, id, request.launchId);
          const before = roadmaps.get(id)?.state.kind;
          const answer = await approve(id, request.version);
          approved = before === "proposed" && answer.status === 200;
          return answer;
        } catch (error) {
          return failed(error);
        }
      });
      // Out of its turn, because a tool can make a message wait.
      if (approved && known.message) await send(id);
      return answer;
    },
  };
}

export type RoadmapEngine = ReturnType<typeof createRoadmaps>;
