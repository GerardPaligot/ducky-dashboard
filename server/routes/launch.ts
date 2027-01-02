import { z } from "zod";
import { type Directory } from "../orchestrators/index.ts";
import { computerId } from "../../shared/places.ts";
import { accountId } from "../../shared/schema/accounts.ts";
import { always } from "../../shared/schema/launch.ts";
import { orchestratorId, provider } from "../../shared/schema/tools.ts";
import { type Context } from "../context.ts";
import { type Planning } from "../launch-planning.ts";
import { launch as start } from "../launch.ts";
import { ok, refuse, type Routes } from "../route.ts";

// `launch` checks the rest.
const withChoices = z.looseObject({ always, byHand: always });

const withLessons = z.looseObject({ lessons: z.uuid(), requestId: z.uuid() });

// Starts an agent for a click of the owner. With `look`, it only says if the same click would
// start one.
export async function launchAsked(
  {
    bots,
    compassEngine,
    designs,
    directory,
    fillReview,
    fillEnd,
    fillName,
    fillReport,
    gardenEngine,
    lessonEngine,
    projectSnapshot,
    projects,
    services,
    workflows,
  }: Context,
  value: unknown,
  { look }: Pick<Planning, "look"> = {},
) {
  const askedAt = new Date().toISOString();
  const parsed = withChoices.safeParse(value);
  if (!parsed.success)
    return refuse(400, "Check the launch options and instructions.");
  const { always, byHand, ...request } = parsed.data;
  const { data: rules } = withLessons.safeParse(request);
  const ids = rules && ([rules.lessons, rules.requestId] as const);
  const lessons = ids && lessonEngine.applying(...ids);
  const cleanup = ids && gardenEngine.applying(...ids);
  // A project that is only on this Mac asks nothing of another computer.
  const project = projects.all().find((p) => p.id === request.projectId);
  const only =
    request.computer || !project || projects.checkoutsOf(project.sourceId)[0]
      ? undefined
      : "mac";
  const near: Directory = (tools) => directory(tools, only);
  return start(
    services,
    projects,
    bots,
    workflows,
    designs,
    await near(),
    near,
    projectSnapshot,
    request,
    {
      ...{
        askedAt,
        look,
        always,
        byHand,
        fillReview,
        fillEnd,
        fillName,
        fillReport,
      },
      // An accepted cleanup, and the accepted lines of a file about principles, use the
      // same form.
      ...(ids && !lessons?.lesson && !cleanup?.lesson
        ? await compassEngine.applying(...ids)
        : cleanup?.lesson
          ? cleanup
          : lessons),
    },
  );
}

export const launch: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/models",
    async answer({ query }) {
      const choice = provider.safeParse(query.get("provider"));
      if (!choice.success) return refuse(400, "Choose a tool.");
      const wanted = orchestratorId.safeParse(query.get("orchestrator"));
      const orchestrator = ducky.services.orchestrators.find(
        (o) => o.id === wanted.data,
      );
      if (!orchestrator)
        return refuse(400, "Choose a configured orchestrator.");
      const { data: account } = accountId
        .optional()
        .safeParse(query.get("account") ?? undefined);
      const { data: computer } = computerId.safeParse(query.get("computer"));
      return ok(await orchestrator.models(choice.data, account, computer));
    },
  },
  {
    method: "POST",
    path: "/api/launch",
    answer: ({ value }) => launchAsked(ducky, value),
  },
];
