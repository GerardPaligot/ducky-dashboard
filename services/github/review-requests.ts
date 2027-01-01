// The reviews asked from the owner, in all repositories, with one request. Checks and
// comments are read when the owner opens one.
import { z } from "zod";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Read } from "../../server/sources/run.ts";
import { nodesOf } from "./api.ts";

const row = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
  headRefName: z.string(),
  isCrossRepository: z.boolean(),
  isDraft: z.boolean(),
  updatedAt: z.string(),
});

const answer = z.object({
  data: z.object({
    search: nodesOf(row).extend({
      pageInfo: z.object({ hasNextPage: z.boolean() }),
    }),
  }),
});

const fields =
  "number title url headRefName isCrossRepository isDraft updatedAt";

export async function readReviewRequests(
  read: Read,
): Promise<{ prs: PR[]; more: boolean }> {
  const search = `search(type: ISSUE, first: 100, query: "is:pr is:open review-requested:@me sort:updated-desc") { pageInfo { hasNextPage } nodes { ... on PullRequest { ${fields} } } }`;
  const { data } = answer.parse(
    await read("gh", [
      ...["api", "graphql", "-f"],
      `query=query Reviews { rateLimit { cost } ${search} }`,
    ]),
  );
  return {
    more: data.search.pageInfo.hasNextPage,
    prs: data.search.nodes.map(({ headRefName, isDraft, ...pr }) => ({
      ...pr,
      branch: headRefName,
      draft: isDraft,
      review: "requested",
      reviewRequestedFromMe: true,
      mine: false,
    })),
  };
}
