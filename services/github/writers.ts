import { z } from "zod";
import { graphql, nodesOf } from "./api.ts";
import { isOpenTo, isRepository, partsOf, standingOf } from "./index.ts";
import { fromOutside } from "../../shared/outside.ts";
import { wrote } from "../../server/sources/roles.ts";
import { type Read } from "../../server/sources/run.ts";

// Whether the owner wrote everything that an agent reads there, and whether somebody outside
// of the project wrote a part of it. A bot is somebody else too.

const account = z.object({
  __typename: z.string().optional(),
  login: z.string(),
});

const written = z.object({
  viewerDidAuthor: z.boolean(),
  lastEditedAt: z.string().nullable(),
  // GitHub has none when nobody edited it, and when that account is gone.
  editor: account.nullable(),
  // GitHub has none when the account was deleted.
  author: account.nullish(),
  authorAssociation: z.string().nullish(),
});

const writtenFields =
  "viewerDidAuthor lastEditedAt editor { __typename login } author { __typename login } authorAssociation";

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
      visibility: z.string().nullish(),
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

type Written = z.infer<typeof written>;

// What a text is, for the account of the owner.
type Facts = { me: string; open?: boolean };

type What = [
  read: Read,
  repository: string,
  about: "issue" | "pullRequest",
  number: number,
];

// Whether every text there passes. It throws when it cannot read one.
async function everyText(
  ...[read, repository, about, number, passes]: [
    ...What,
    passes: (text: Written, facts: Facts) => boolean,
  ]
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
        `viewer { login } repository(owner: $owner, name: $name) { visibility about: ${about}(number: ${number}) { ${writtenFields} ${lists.join(" ")} } }`,
        "Writers",
      ),
    ).data;
    const facts = { me: viewer.login, open: isOpenTo(found.visibility) };
    const isRight = (text: Written) => passes(text, facts);
    if (!isRight(found.about)) return false;
    const next: typeof left = [];
    for (const [name] of left) {
      const page = found.about[name];
      if (!page) throw Error("GitHub left out a list");
      for (const { comments, ...text } of page.nodes) {
        if (!isRight(text) || !(comments?.nodes ?? []).every(isRight))
          return false;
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

const isOwn = (text: Written, { me }: Facts) =>
  text.viewerDidAuthor &&
  (!text.lastEditedAt || !!wrote(text.editor?.login, me));

// GitHub does not say what an editor is for the repository, so another text of the same
// account has to.
async function hasOutside(...what: What) {
  const team = new Set<string>();
  const editors = new Set<string>();
  const isInside = await everyText(
    ...what,
    ({ author, authorAssociation, editor, lastEditedAt }, { me, open }) => {
      if (open === false) return true;
      const standing = standingOf(
        {
          association: authorAssociation,
          author: author && {
            login: author.login,
            type: author.__typename ?? "",
          },
        },
        me,
      );
      if (!author || fromOutside({ open, standing })) return false;
      team.add(author.login.toLowerCase());
      if (!lastEditedAt || wrote(editor?.login, me)) return true;
      if (!editor || editor.__typename === "Bot") return false;
      editors.add(editor.login.toLowerCase());
      return true;
    },
  );
  return !isInside || [...editors].some((login) => !team.has(login));
}

// Never cached, because a merge can follow. Each one throws when it cannot tell.
export const createWriters = (reads: { code: Read; issues: Read }) => ({
  wrotePull: (repository: string, number: number) =>
    everyText(reads.code, repository, "pullRequest", number, isOwn),
  pullHasOutside: (repository: string, number: number) =>
    hasOutside(reads.code, repository, "pullRequest", number),
  async wroteIssue(id: string) {
    const { number, repository } = partsOf(id);
    return everyText(
      ...([reads.issues, repository, "issue", Number(number)] as const),
      isOwn,
    );
  },
  async issueHasOutside(id: string) {
    const { number, repository } = partsOf(id);
    return hasOutside(reads.issues, repository, "issue", Number(number));
  },
});
