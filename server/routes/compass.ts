import { z } from "zod";
import { compassAgentPath } from "../../shared/compass.ts";
import { compassRequest } from "../../shared/schema/compass.ts";
import { type Access } from "../access.ts";
import { refuse, type Routes } from "../route.ts";

const access: Access = { only: "compass" };

export const compass: Routes = ({ compassEngine }) => [
  {
    method: "GET",
    path: "/api/compass",
    answer({ query }) {
      const { data } = z.uuid().safeParse(query.get("project"));
      return data ? compassEngine.view(data) : refuse(400, "Choose a project.");
    },
  },
  {
    method: "POST",
    path: "/api/compass",
    answer({ value }) {
      const { data, error } = compassRequest.safeParse(value);
      if (data) return compassEngine.handle(data);
      // The schema says what is wrong with a path.
      const path = error.issues.find((i) => i.code !== "invalid_union");
      const isPath = (value as { type?: unknown } | null)?.type === "paths";
      return refuse(
        400,
        (isPath && path?.message) || "Check the text, then try again.",
      );
    },
  },
  // All that these agents can do in Ducky. A new right is a new line here, and needs a
  // decision of the owner.
  {
    method: "GET",
    path: compassAgentPath,
    access,
    answer: ({ compass }) => compassEngine.describe(compass!),
  },
  {
    method: "POST",
    path: compassAgentPath,
    access,
    answer: ({ compass, value }) => compassEngine.receive(compass!, value),
  },
];
