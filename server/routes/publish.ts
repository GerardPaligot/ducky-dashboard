import { z } from "zod";
import { type Context } from "../context.ts";
import { publish as send } from "../publish.ts";
import { giveReport, workOf } from "../reports.ts";
import { type Routes } from "../route.ts";

const sent = z.looseObject({ requestId: z.uuid() });

// The author of a workflow says what it checked, also when the owner asks for the pull request.
function fillReport(ducky: Context, value: unknown, prompt: string) {
  const { requestId } = sent.parse(value);
  const work = workOf(ducky, requestId);
  if (!work) return prompt;
  const { profile, run } = work;
  return giveReport(
    ...([ducky, ducky.address(), prompt] as const),
    ...([{ requestId, runId: run.id, profile }] as const),
  );
}

export const publish: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/publish",
    answer: ({ value }) =>
      send(
        ducky.services,
        ducky.projects,
        async () => {
          const catalog = await ducky.directory("every");
          return { catalog, ...(await ducky.linkedAgents(catalog)) };
        },
        value,
        undefined,
        (prompt, launch) =>
          fillReport(
            ...([ducky, value] as const),
            launch ? ducky.fillName(launch, prompt) : prompt,
          ),
      ),
  },
];
