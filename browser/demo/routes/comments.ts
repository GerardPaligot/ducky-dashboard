import { type Commenter } from "../../../shared/schema/comments.ts";
import { owner } from "../data/basics.ts";
import { type Route } from "../route.ts";
import { projectOf } from "./projects.ts";

export const commenterOf = (repository: string): Commenter => ({
  account: owner,
  audience: repository.startsWith(owner + "/") ? "private" : "public",
});

export const comments: Route[] = [
  {
    call: "commenter",
    answer: ({ query }) => commenterOf(projectOf(query.get("id")!).repository),
  },
];
