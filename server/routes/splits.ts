import { splitRequest } from "../../shared/schema/splits.ts";
import { type Context } from "../context.ts";
import { refuse, type Routes } from "../route.ts";

// The next agent starts now, and not at the next check. The answer does not wait for it.
export function lookNow(ducky: Context, projectId?: string) {
  void ducky.planner
    .tick(ducky.directory)
    .then(() =>
      ducky.changed(ducky.touchOf({ path: "" }, { value: { projectId } })),
    )
    // The check of each minute does the same.
    .catch(() => {});
}

const starts = [
  ...["again", "answer", "approve", "goOn", "leave", "retry", "start"],
  "whole",
];

export const splits: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/splits",
    async answer({ value }) {
      const { data } = splitRequest.safeParse(value);
      if (!data) return refuse(400, "Check the split, then try again.");
      const answer = await ducky.splitEngine.handle(data);
      const projectId =
        data.type === "start"
          ? data.launch.projectId
          : ducky.splits.get(data.id)?.projectId;
      if (answer.status === 200 && starts.includes(data.type))
        lookNow(ducky, projectId);
      return answer;
    },
  },
];
