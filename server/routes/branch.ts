import { branchPath } from "../../shared/branches.ts";
import { sentName } from "../../shared/schema/branches.ts";
import { receiveName } from "../branches.ts";
import { type Routes } from "../route.ts";
import { unreadable } from "./review.ts";

const how = {
  name: "The name of the branch, such as fix/total.",
  author: "Only if the rule asks for the author: the part of the name with it.",
  taskId: "Only if the rule asks for the ID of the task: true.",
};

// All that a bot can do with the key of its branch.
export const branch: Routes = (ducky) => [
  {
    method: "POST",
    path: branchPath,
    access: { only: "name" },
    answer({ name, value }) {
      const { data, error } = sentName.safeParse(value);
      return data ? receiveName(ducky, name!, data) : unreadable(error, how);
    },
  },
];
