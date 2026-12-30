import { z } from "zod";
import { gardenPath } from "../../shared/garden.ts";
import { gardenAnswer, gardenRequest } from "../../shared/schema/garden.ts";
import { type Access } from "../access.ts";
import { howToPropose } from "../garden.ts";
import { refuse, type Routes } from "../route.ts";

const access: Access = { only: "garden" };

export const garden: Routes = ({ gardenEngine }) => [
  // The open work of a project, which the page compares with the cleanups.
  {
    method: "GET",
    path: "/api/garden",
    answer({ query }) {
      const { data } = z.uuid().safeParse(query.get("project"));
      return data ? gardenEngine.view(data) : refuse(400, "Choose a project.");
    },
  },
  {
    method: "POST",
    path: "/api/garden",
    answer({ value }) {
      const { data } = gardenRequest.safeParse(value);
      return data
        ? gardenEngine.handle(data)
        : refuse(400, "Check the text, then try again.");
    },
  },
  // All that the Gardener can do in Ducky. A new right is a new line here, and needs a
  // decision of the owner.
  {
    method: "GET",
    path: gardenPath,
    access,
    answer: ({ garden }) => gardenEngine.describe(garden!),
  },
  {
    method: "POST",
    path: gardenPath,
    access,
    answer({ garden, value }) {
      const { data, error } = gardenAnswer.safeParse(value);
      if (data) return gardenEngine.receive(garden!, data);
      return {
        status: 400,
        body: {
          error:
            "Ducky cannot read these proposals. Correct them and send them again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToPropose,
        },
      };
    },
  },
];
