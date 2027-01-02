import { promptsRequest } from "../../shared/schema/prompts.ts";
import { promptsFor } from "../prompts.ts";
import { ok, refuse, type Routes } from "../route.ts";

// A read, although it is sent as a change: what the owner wrote is too long for an address.
export const prompts: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/prompts",
    reads: true,
    async answer(call) {
      call.failure = "Ducky could not write the prompts. Nothing was sent.";
      const { data } = promptsRequest.safeParse(call.value);
      return data
        ? ok(await promptsFor(ducky, data))
        : refuse(400, "Check the launch options and instructions.");
    },
  },
];
