import { type ToolRef } from "../../../shared/schema/tools.ts";
import { findOn } from "../accounts-there.ts";
import { type Route } from "../route.ts";

export const setups: Route[] = [
  {
    method: "GET",
    path: "/api/setups",
    answer: ({ query }) =>
      findOn(
        query.get("computer")!,
        Object.fromEntries(query) as unknown as ToolRef,
        query.get("bot"),
      ).answer,
  },
];
