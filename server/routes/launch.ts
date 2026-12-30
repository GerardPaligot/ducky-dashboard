import { z } from "zod";
import { accountId } from "../../shared/schema/accounts.ts";
import { always } from "../../shared/schema/launch.ts";
import { orchestratorId, provider } from "../../shared/schema/tools.ts";
import { launch as start } from "../launch.ts";
import { ok, refuse, type Routes } from "../route.ts";

// `launch` checks the rest.
const withChoices = z.looseObject({ always, byHand: always });

const withLessons = z.looseObject({ lessons: z.uuid(), requestId: z.uuid() });

export const launch: Routes = ({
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
}) => [
  {
    method: "GET",
    path: "/api/models",
    async answer({ query }) {
      const choice = provider.safeParse(query.get("provider"));
      if (!choice.success) return refuse(400, "Choose Claude Code or Codex.");
      const wanted = orchestratorId.safeParse(query.get("orchestrator"));
      const orchestrator = services.orchestrators.find(
        (o) => o.id === wanted.data,
      );
      if (!orchestrator)
        return refuse(400, "Choose a configured orchestrator.");
      const { data: account } = accountId
        .optional()
        .safeParse(query.get("account") ?? undefined);
      return ok(await orchestrator.models(choice.data, account));
    },
  },
  {
    method: "POST",
    path: "/api/launch",
    async answer({ value }) {
      const askedAt = new Date().toISOString();
      const parsed = withChoices.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Check the launch options and instructions.");
      const { always, byHand, ...request } = parsed.data;
      const { data: rules } = withLessons.safeParse(request);
      const ids = rules && ([rules.lessons, rules.requestId] as const);
      const lessons = ids && lessonEngine.applying(...ids);
      const cleanup = ids && gardenEngine.applying(...ids);
      return start(
        services,
        projects,
        bots,
        workflows,
        designs,
        await directory(),
        directory,
        projectSnapshot,
        request,
        {
          ...{
            askedAt,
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
    },
  },
];
