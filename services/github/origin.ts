import { z } from "zod";
import { type Origin } from "../../shared/schema/outside.ts";
import { type Read } from "../../server/sources/run.ts";
import { graphql } from "./api.ts";
import { issueDigest } from "./closings.ts";
import {
  isOpenTo,
  isRepository,
  issueReferences,
  partsOf,
  standingOf,
} from "./index.ts";
import { issueNotThere, notResolved } from "./issues.ts";

// Who wrote an issue, and its text as it is now. `gh issue view` does not know what the
// author is for the repository.

const answer = z.object({
  data: z.object({
    repository: z.object({
      visibility: z.string().nullish(),
      issue: z
        .object({
          url: z.string(),
          title: z.string(),
          body: z.string(),
          lastEditedAt: z.string().nullish(),
          authorAssociation: z.string().nullish(),
          // GitHub has none when the account was deleted.
          author: z
            .object({ __typename: z.string(), login: z.string() })
            .nullish(),
        })
        .nullable(),
    }),
  }),
});

// Never cached, because an agent starts on this answer.
export async function readOrigin(
  read: Read,
  id: string,
  // The account of the owner, or nothing when it cannot be read.
  me: () => Promise<string | undefined>,
): Promise<Origin> {
  const { number, repository } = partsOf(id);
  if (!isRepository(repository) || !/^\d+$/.test(number ?? ""))
    throw Error("Invalid issue");
  const [found, login] = await Promise.all([
    graphql(
      read,
      repository,
      `repository(owner: $owner, name: $name) { visibility issue(number: ${number}) { url title body lastEditedAt authorAssociation author { __typename login } } }`,
      "Origin",
    ).catch((error: unknown) => {
      throw notResolved(error) ? issueNotThere() : error;
    }),
    me().catch(() => undefined),
  ]);
  const { issue, visibility } = answer.parse(found).data.repository;
  // GitHub follows a moved issue to another address.
  if (!issue || issueReferences(issue.url)[0] !== id.toLowerCase())
    throw issueNotThere();
  const { author, authorAssociation: association, body, title } = issue;
  const open = isOpenTo(visibility);
  return {
    ...{ title, body, author: author?.login || "ghost" },
    standing: standingOf(
      {
        association,
        author: author && { login: author.login, type: author.__typename },
      },
      login,
    ),
    ...(open !== undefined && { open }),
    digest: issueDigest(title, body),
    ...(issue.lastEditedAt && { editedAt: issue.lastEditedAt }),
  };
}
