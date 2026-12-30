import { confirmRequest } from "../../shared/schema/outside.ts";
import { taskId } from "../../shared/schema/tasks.ts";
import { ok, refuse, type Routes } from "../route.ts";

// The text of a task from outside, and the confirmation of the owner. Only the page has
// access. No key of an agent opens them.
export const outside: Routes = ({ outside }) => [
  {
    method: "GET",
    path: "/api/outside",
    async answer({ query }) {
      const { data } = taskId.safeParse(query.get("task"));
      return data
        ? ok(await outside.text(data))
        : refuse(400, "Refresh the page, then open the task again.");
    },
  },
  {
    method: "POST",
    path: "/api/outside",
    // Only the confirmation is saved.
    touches: "ducky",
    async answer({ value }) {
      const { data } = confirmRequest.safeParse(value);
      if (!data) return refuse(400, "Open the text again.");
      await outside.confirm(data);
      return ok();
    },
  },
];
