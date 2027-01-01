import { type Routes } from "../route.ts";

// Never for a paired device, another computer or the key of a bot.
export const onlyHere = {
  only: "mac",
  refusal: "Only the page on the computer of Ducky can use these commands.",
} as const;

export const taskCommands: Routes = ({ listEngine }) => [
  {
    method: "GET",
    path: "/api/task-commands",
    access: onlyHere,
    answer: ({ query }) => listEngine.show(query.get("id")),
  },
  {
    method: "POST",
    path: "/api/task-commands",
    access: onlyHere,
    touches: "everything",
    answer: ({ value }) => listEngine.save(value),
  },
  {
    method: "POST",
    path: "/api/task-commands/try",
    access: onlyHere,
    touches: "ducky",
    answer: ({ value }) => listEngine.try(value),
  },
];
