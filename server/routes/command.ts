import { ok, type Routes } from "../route.ts";

// The command asks here before a change. `access.ts` refuses a bot, so an answer says that who
// runs the command may go on.
export const command: Routes = ({ csrf }) => [
  {
    method: "GET",
    path: "/api/command",
    access: { only: "mac", refusal: "Use the command on your Mac." },
    answer: () => ok({ csrf }),
  },
];
