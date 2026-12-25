import { type Commenter } from "../../../shared/schema/comments.ts";
import { type Route } from "../route.ts";

export const comments: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/commenter",
    answer: (): Commenter => ({ account: "sample-owner", audience: "public" }),
  },
];
