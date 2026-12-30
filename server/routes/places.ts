import { z } from "zod";
import { tasksIn, taskServices } from "../../services/index.ts";
import { Refusal } from "../refusal.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { explain } from "../sources/problems.ts";

const choice = z.strictObject({ tracker: z.string(), id: z.string().max(64) });

// The places of an account at a task service, such as the workspaces, when Ducky reads one.
export const places: Routes = ({ services }) => {
  const known = (tracker: string | null) =>
    taskServices().find((s) => s.lists?.places && s.tracker === tracker);
  const failed = (tracker: string) => (error: unknown) => {
    throw error instanceof Refusal
      ? error
      : new Refusal(502, explain(tasksIn({ tracker }).name, error));
  };
  return [
    {
      method: "GET",
      path: "/api/task-places",
      async answer({ query }) {
        const service = known(query.get("tracker"));
        if (!service) return refuse(400, "Choose a service.");
        const { tracker } = service;
        return ok(await services.readPlaces(tracker)!.catch(failed(tracker)));
      },
    },
    {
      method: "POST",
      path: "/api/task-places",
      touches: "everything",
      async answer({ value }) {
        const { data } = choice.safeParse(value);
        const service = data && known(data.tracker);
        if (!service) return refuse(400, "Choose a service.");
        const { tracker } = service;
        await services.choosePlace(tracker, data.id).catch(failed(tracker));
        return ok();
      },
    },
  ];
};
