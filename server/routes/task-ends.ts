import { type Routes } from "../route.ts";
import { onlyHere } from "./task-commands.ts";

export const taskEnds: Routes = ({ endEngine }) => [
  {
    method: "POST",
    path: "/api/task-ends",
    access: onlyHere,
    answer: ({ value }) => endEngine.answer(value),
  },
];
