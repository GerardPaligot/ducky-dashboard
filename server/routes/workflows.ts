import { workflowRequest } from "../../shared/schema/workflows.ts";
import { refuse, type Routes } from "../route.ts";

export const workflows: Routes = ({ workflowEngine }) => [
  {
    method: "POST",
    path: "/api/workflows",
    answer({ value }) {
      const parsed = workflowRequest.safeParse(value);
      return parsed.success
        ? workflowEngine.handle(parsed.data)
        : refuse(400, "Check the bots of this workflow, then save again.");
    },
  },
];
