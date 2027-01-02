import { createHash } from "node:crypto";
import { approvedLaunch } from "../shared/schema/launch.ts";
import { computerOf } from "../shared/places.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { pausedReason, toolOff, usesTool } from "../shared/services.ts";
import { chooseAccount, validateModel } from "./launch-accounts.ts";
import { hasCode } from "../shared/tasks.ts";
import { lacksSkills, nameIn, notSetUp } from "./elsewhere.ts";
import { createRechecks } from "./launch-again.ts";
import { error, type Launching, ok, type Planning } from "./launch-planning.ts";
import { checkPrompt } from "./launch-prompt.ts";
import { jobOf, refuseRequest, refuseTarget } from "./launch-request.ts";
import { startAgent } from "./launch-start.ts";
import { refuseSteps } from "./launch-steps.ts";
import { readSubject } from "./launch-subject.ts";
import { findLinked, seenBy } from "./linked.ts";
import { checkoutAt, whereOfWork } from "./located.ts";
import { unknownProject } from "./messages.ts";
import {
  sourceRef,
  type Catalog,
  type Directory,
} from "./orchestrators/index.ts";
import { type Projects, type Services } from "./services.ts";
import { type Bots } from "./storage/bots.ts";
import { type Designs } from "./storage/designs.ts";
import { type Workflows } from "./storage/workflows.ts";

export async function launch(
  services: Services,
  projects: Projects,
  bots: Bots,
  workflows: Workflows,
  designs: Pick<Designs, "all" | "ofWork">,
  everything: Catalog,
  everyAnswer: Directory,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  value: unknown,
  planning: Planning = {},
) {
  const parsed = approvedLaunch.safeParse(value);
  if (!parsed.success)
    return error(400, "Check the launch options and instructions.");

  const { existingAgentId } = parsed.data;
  // Here for every message, so that none of its senders can forget where its agent is.
  const computer =
    parsed.data.computer ?? (existingAgentId && computerOf(existingAgentId));
  const request = { ...parsed.data, computer };
  const { requestId, projectId, taskId, prNumber, repair } = request;
  const job = jobOf(request, planning);
  const notAsked = refuseRequest(request, planning, job);
  if (notAsked) return notAsked;
  const { applied, learns, tests } = job;
  const { talk } = planning;

  const project = findLinked(projects, everything, projectId, "act", request);
  if ("status" in project) return project;

  const catalog = seenBy(project, everything);
  // An agent of any tool can work in the checkout or on the branch of this launch.
  const directory = async () => seenBy(project, await everyAnswer("every"));
  const source = catalog.sources.find((d) => d.project.id === project.root)!;
  const digest = createHash("sha256")
    .update(JSON.stringify(request))
    .digest("hex");
  const replay = () => {
    const previous = projects.previous(requestId, digest);
    if (previous === null)
      return error(409, "This launch ID was already used.");
    if (previous) return ok(previous);
  };
  const existing = replay();
  if (existing) return existing;
  if (!request.existingAgentId && !usesTool(project, request.orchestrator))
    return error(409, toolOff(request.orchestrator, project));
  const work = planning.workflow ?? planning.design?.branchOf ?? requestId;
  const { worktreeId } = request;
  const place = existingAgentId ?? worktreeId;
  const known = place
    ? { computer: computerOf(place) }
    : whereOfWork({ designs, projects }, work);
  if (known && known.computer !== computer)
    return error(
      409,
      `This work is on ${nameIn(services, known.computer)}, and what follows it stays there.`,
    );
  const unready = notSetUp(services, request.orchestrator, computer);
  if (unready) return error(409, unready);
  const lacks = existingAgentId
    ? undefined
    : await services.checks?.problem(computer, {
        code: hasCode(project),
        folder: checkoutAt(projects, project, { computer })?.root,
        tool: request.orchestrator,
      });
  if (lacks) return error(planning.planned ? 502 : 409, lacks);

  const paused = pausedReason(
    project,
    ...(taskId ? (["tasks"] as const) : []),
    ...(prNumber ||
    planning.local ||
    [repair, learns, applied, talk, tests].some(Boolean)
      ? (["code"] as const)
      : []),
  );
  if (paused) return error(502, paused);

  const undecided = applied && planning.gate?.();
  if (undecided) return error(409, undecided);
  const launching: Launching = {
    ...{ services, projects, bots, workflows, designs, projectSnapshot },
    ...{ request, planning, job, project, catalog, directory, source },
    ...{ digest, replay },
  };
  const refused = refuseTarget(launching) ?? (await refuseSteps(launching));
  if (refused) return refused;
  const subject = await readSubject(launching);
  if ("status" in subject) return subject;
  const { title } = subject;
  const prompt = await checkPrompt(launching, subject);
  if ("status" in prompt) return prompt;

  const orchestrator = services.orchestrators.find(
    (o) => o.id === request.orchestrator,
  );
  const ref = sourceRef(source, request.orchestrator);
  if (!orchestrator || !ref)
    return error(409, unknownProject(request.orchestrator, catalog));

  let account: string | undefined;
  if (!existingAgentId) {
    const chosen = await chooseAccount(
      services,
      orchestrator,
      projects,
      project.sourceId,
      request,
      {
        planned: planning.planned,
        bot: bots.list().find(({ id }) => id === request.bot?.id)?.name,
      },
    );
    if (typeof chosen !== "string") return chosen;
    account = chosen;
    const lacking = await lacksSkills(
      ...([services, request, account, project] as const),
      {
        planned: planning.planned,
        // Its prompt is not compared with the one of now.
        kept: !!(
          planning.workflow ||
          planning.asApproved ||
          planning.split ||
          planning.own
        ),
      },
    );
    if (lacking) return lacking;
  }

  const problem = await validateModel(orchestrator, request, account);
  if (problem) return problem;
  if (planning.check || planning.look)
    return { status: 200, body: { title, account } };
  const rechecks = createRechecks(launching, subject, prompt);
  return startAgent(launching, subject, prompt, rechecks, {
    orchestrator,
    ref,
    account,
  });
}
