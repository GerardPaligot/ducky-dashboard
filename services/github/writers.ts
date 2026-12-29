import { z } from "zod";
import { graphql, nodesOf } from "./api.ts";
import { isRepository, partsOf } from "./index.ts";
import { wrote } from "../../server/sources/roles.ts";
import { type Read } from "../../server/sources/run.ts";

// Whether the owner wrote everything that an agent reads there. A bot is somebody else too.

const written = z.object({
  viewerDidAuthor: z.boolean(),
  lastEditedAt: z.string().nullable(),
  // GitHub has none when nobody edited it, and when that account is gone.
  editor: z.object({ login: z.string() }).nullable(),
});

const writtenFields = "viewerDidAuthor lastEditedAt editor { login }";

const pageInfo = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});

// Only a review has comments of its own.
const list = z.object({
  nodes: z.array(
    written.extend({
      comments: nodesOf(written).extend({ totalCount: z.number() }).optional(),
    }),
  ),
  pageInfo,
});

const answer = z.object({
  data: z.object({
    viewer: z.object({ login: z.string() }),
    repository: z.object({
      about: written.extend({
        comments: list.optional(),
        reviews: list.optional(),
      }),
    }),
  }),
});

const listFields = {
  comments: writtenFields,
  reviews: `${writtenFields} comments(first: 100) { totalCount nodes { ${writtenFields} } }`,
};

type List = keyof typeof listFields;

async function wroteAll(
  read: Read,
  repository: string,
  about: "issue" | "pullRequest",
  number: number,
) {
  if (!isRepository(repository)) throw Error("Invalid repository");
  // The lists that have more, and where the next page of each one starts.
  let left: [List, string?][] =
    about === "issue" ? [["comments"]] : [["comments"], ["reviews"]];
  while (left.length) {
    const lists = left.map(
      ([name, after]) =>
        `${name}(first: 100${after ? ", after: " + JSON.stringify(after) : ""}) { nodes { ${listFields[name]} } pageInfo { hasNextPage endCursor } }`,
    );
    const { repository: found, viewer } = answer.parse(
      await graphql(
        read,
        repository,
        `viewer { login } repository(owner: $owner, name: $name) { about: ${about}(number: ${number}) { ${writtenFields} ${lists.join(" ")} } }`,
        "Writers",
      ),
    ).data;
    const isOwn = (text: z.infer<typeof written>) =>
      text.viewerDidAuthor &&
      (!text.lastEditedAt || !!wrote(text.editor?.login, viewer.login));
    if (!isOwn(found.about)) return false;
    const next: typeof left = [];
    for (const [name] of left) {
      const page = found.about[name];
      if (!page) throw Error("GitHub left out a list");
      for (const { comments, ...text } of page.nodes) {
        if (!isOwn(text) || !(comments?.nodes ?? []).every(isOwn)) return false;
        if (comments && comments.totalCount > comments.nodes.length)
          throw Error("Incomplete review");
      }
      const { endCursor, hasNextPage } = page.pageInfo;
      if (!hasNextPage) continue;
      if (!endCursor) throw Error("Incomplete list");
      next.push([name, endCursor]);
    }
    left = next;
  }
  return true;
}

// Never cached, because a merge without a click can follow. Each one throws when it cannot
// tell.
export const createWriters = (reads: { code: Read; issues: Read }) => ({
  wrotePull: (repository: string, number: number) =>
    wroteAll(reads.code, repository, "pullRequest", number),
  async wroteIssue(id: string) {
    const { number, repository } = partsOf(id);
    return wroteAll(reads.issues, repository, "issue", Number(number));
  },
});
