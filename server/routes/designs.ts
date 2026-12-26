import { designRequest } from "../../shared/schema/designs.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const designs: Routes = ({ designEngine }) => [
  {
    method: "GET",
    path: "/api/designs/:id",
    answer: async ({ params }) => ok(await designEngine.read(params.id)),
  },
  {
    method: "POST",
    path: "/api/designs",
    answer({ value }) {
      const parsed = designRequest.safeParse(value);
      return parsed.success
        ? designEngine.handle(parsed.data)
        : refuse(400, "Check the designer and the builder, then try again.");
    },
  },
];
