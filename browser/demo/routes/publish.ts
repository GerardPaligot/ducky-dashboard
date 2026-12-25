import { type PublishRequest } from "../../../shared/schema/publish.ts";
import { ago } from "../data/basics.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";

export const publish: Route[] = [
  {
    method: "POST",
    path: "/api/publish",
    answer({ value: { requestId, agentId, draft } }: Call<PublishRequest>) {
      const agent = read().agents.find((a) => a.id === agentId);
      if (!agent?.unsent)
        throw new Refusal(409, "This agent has no work to send.");
      const { updatedAt, unsent } = agent;
      const { prNumber, repository } = unsent;
      const publication = {
        requestId,
        agentId,
        sourceId: repository,
        taskId: unsent.taskId,
        prNumber,
        draft: prNumber ? undefined : draft,
        status: "started" as const,
        createdAt: ago(0),
        previousUpdate: updatedAt,
      };
      change((old) => ({
        ...old,
        publications: [
          publication,
          ...(old.publications ?? []).filter((p) => p.agentId !== agentId),
        ],
        agents: old.agents.map((a) => ({
          ...a,
          ...(a.id === agentId && {
            status: "running",
            stage: "Running checks",
            unread: false,
            updatedAt: ago(0),
          }),
          // The project remembers the choice.
          unsent:
            a.unsent && !prNumber && a.unsent.repository === repository
              ? { ...a.unsent, draft }
              : a.unsent,
        })),
      }));
      return { publication };
    },
  },
];
