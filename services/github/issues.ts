import { z } from "zod";
import { type Relation, type Task } from "../../shared/schema/tasks.ts";
import { shortName } from "../../shared/tasks.ts";
import { Refusal } from "../../server/refusal.ts";
import { graphql, nodesOf, notFoundAnswer } from "./api.ts";
import { gathered } from "../../server/sources/cache.ts";
import {
  isOpenTo,
  isRepository,
  issueId,
  issueReferences,
  partsOf,
  standingOf,
} from "./index.ts";
import { NotThere } from "../../server/sources/roles.ts";
import { fromOutside } from "../../shared/outside.ts";
import { explain } from "../../server/sources/problems.ts";
import { type Read } from "../../server/sources/run.ts";

export const openLimit = 200;

const closedLimit = 50;

const user = z.object({ login: z.string() });

const related = z
  .object({
    nodes: z.array(
      z.object({ title: z.string(), url: z.string(), state: z.string() }),
    ),
    totalCount: z.number(),
  })
  .nullish();

const issue = z.object({
  number: z.int().positive(),
  title: z.string(),
  url: z.string().regex(/^https:\/\/github\.com\//),
  state: z.enum(["OPEN", "CLOSED"]),
  stateReason: z.string().nullish(),
  // Empty when the account was deleted.
  author: user.nullish(),
  assignees: z.array(user),
  parent: z
    .object({ url: z.string().regex(/^https:\/\/github\.com\//) })
    .nullish(),
  milestone: z.object({ dueOn: z.string().nullish() }).nullish(),
  closedByPullRequestsReferences: z
    .array(z.object({ url: z.string().regex(/^https:\/\/github\.com\//) }))
    .nullish(),
  blockedBy: related,
  blocking: related,
  subIssues: related,
  updatedAt: z.string().optional(),
  // When the command that read it started. Ducky sets it.
  readAt: z.number().optional(),
});

type Issue = z.infer<typeof issue>;

// What GraphQL says about the author. An answer that Ducky kept before does not have it.
const row = issue.extend({
  origin: z
    .object({
      association: z.string().nullish(),
      bot: z.boolean(),
      editedAt: z.string().nullish(),
      visibility: z.string().nullish(),
    })
    .optional(),
});

type Row = z.infer<typeof row>;

export const issueAnswer = z.object({
  rows: z.array(row),
  partial: z.boolean(),
});

class IssueProblem extends Refusal {}

class IssuesOff extends IssueProblem {
  constructor(repository: string) {
    super(409, `Turn on Issues for ${repository} on GitHub.`);
  }
}

const said = (error: unknown, words: RegExp) =>
  error instanceof Error &&
  "stderr" in error &&
  typeof error.stderr === "string" &&
  words.test(error.stderr);

export const notResolved = (error: unknown) =>
  said(error, /could not resolve to/i);

export const issueNotThere = () =>
  new NotThere("This issue is not on GitHub, or your account cannot see it.");

const turnedOff = (error: unknown) =>
  error instanceof IssuesOff || said(error, /has disabled issues/i);

// GitHub follows a renamed repository or a moved issue to another address.
const isAt = (url: string, id: string) => issueReferences(url)[0] === id;

// One issue in an answer of GraphQL.
const node = issue.extend({
  author: user.extend({ __typename: z.string() }).nullable(),
  assignees: nodesOf(user),
  closedByPullRequestsReferences: nodesOf(
    z.object({ url: z.string().regex(/^https:\/\/github\.com\//) }),
  ).nullable(),
  lastEditedAt: z.string().nullish(),
  authorAssociation: z.string().nullish(),
});

const issues = nodesOf(node);

const rowOf = (
  { authorAssociation, lastEditedAt, ...row }: z.infer<typeof node>,
  visibility?: string | null,
): Row => ({
  ...row,
  origin: {
    association: authorAssociation,
    bot: row.author?.__typename === "Bot",
    editedAt: lastEditedAt,
    visibility,
  },
  // As gh writes it.
  author: row.author && {
    login: (row.author.__typename === "Bot" ? "app/" : "") + row.author.login,
  },
  assignees: row.assignees.nodes,
  closedByPullRequestsReferences: row.closedByPullRequestsReferences?.nodes,
});

const openIssues = issues.extend({
  pageInfo: z.object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullable(),
  }),
});

const listed = z.object({
  data: z.object({
    repository: z.object({
      hasIssuesEnabled: z.boolean(),
      visibility: z.string().nullish(),
      open: openIssues,
      closed: issues.optional(),
    }),
  }),
});

const others = (name: string) =>
  `${name}(first: 50) { nodes { title url state } totalCount }`;

const nodeFields = `number title url state stateReason updatedAt lastEditedAt authorAssociation author { __typename login } assignees(first: 100) { nodes { login } }
      parent { url } milestone { dueOn } closedByPullRequestsReferences(first: 100) { nodes { url } }
      ${others("blockedBy")} ${others("blocking")} ${others("subIssues")}`;

const listFields = `nodes { ${nodeFields} }`;

// Both lists in one request. `expected` is how many are open, when Ducky knows it, because
// GitHub counts the points of the ones that were asked for.
export async function listIssues(
  read: Read,
  repository: string,
  expected = 100,
) {
  if (!isRepository(repository)) throw Error("Invalid repository");
  const readAt = Date.now();
  const open: Row[] = [];
  const closed: Row[] = [];
  let after = "";
  let size = Math.min(Math.ceil((expected + 3) / 10) * 10, 100);
  for (;;) {
    const found = listed.parse(
      await graphql(
        read,
        repository,
        `repository(owner: $owner, name: $name) {
    hasIssuesEnabled visibility
    open: issues(states: OPEN, first: ${size}${after && `, after: ${JSON.stringify(after)}`}, orderBy: { field: CREATED_AT, direction: DESC }) { ${listFields} pageInfo { hasNextPage endCursor } }
    ${
      // Without this order, closing an old issue would hide it.
      after
        ? ""
        : `closed: issues(states: CLOSED, first: ${closedLimit}, orderBy: { field: UPDATED_AT, direction: DESC }) { ${listFields} }`
    }
  }`,
        "Issues",
      ),
    ).data.repository;
    if (!found.hasIssuesEnabled) throw new IssuesOff(repository);
    const rowsOf = (list?: z.infer<typeof issues>) =>
      (list?.nodes ?? []).map((row) => ({
        ...rowOf(row, found.visibility),
        readAt,
      }));
    open.push(...rowsOf(found.open));
    closed.push(...rowsOf(found.closed));
    const { hasNextPage, endCursor } = found.open.pageInfo;
    if (!hasNextPage || !endCursor || open.length >= openLimit) break;
    after = endCursor;
    size = Math.min(openLimit - open.length, 100);
  }
  const all = [...open, ...closed];
  if (all.some((row) => !isAt(row.url, issueId(repository, row.number))))
    throw Error("Another repository answered");
  // An issue closed between two pages is in both.
  const rows = new Map(all.map((row) => [row.number, row]));
  return { rows: [...rows.values()], partial: open.length >= openLimit };
}

export function listProblem(
  error: unknown,
  repository: string,
  readAt?: number,
) {
  return turnedOff(error)
    ? `Turn on Issues for ${repository} on GitHub.`
    : explain("GitHub", error, { readAt, what: repository });
}

export async function requireIssues(read: Read, repository: string) {
  await listIssues(read, repository).catch((error: unknown) => {
    throw turnedOff(error)
      ? new IssueProblem(
          409,
          "Turn on Issues for this repository on GitHub, then try again.",
        )
      : new IssueProblem(
          502,
          "Ducky cannot read this repository's issues. " +
            explain("GitHub", error),
        );
  });
}

const alone = z.object({
  data: z.object({
    repository: z
      .object({
        hasIssuesEnabled: z.boolean(),
        visibility: z.string().nullish(),
      })
      .catchall(node.extend({ body: z.string().nullish() }).nullable()),
  }),
});

// With what the list says, also about the author. Undefined when the issue does not
// exist, moved, or is hidden from this account. The ones that are wanted together
// share a request.
export function createFindIssue(read: Read) {
  const ask = gathered(async (repository: string, numbers: string[]) => {
    const readAt = Date.now();
    const parts = numbers.map(
      (number, i) => `i${i}: issue(number: ${number}) { body ${nodeFields} }`,
    );
    const answer = await graphql(
      read,
      repository,
      `repository(owner: $owner, name: $name) { hasIssuesEnabled visibility ${parts.join(" ")} }`,
      "Issue",
    )
      .catch(notFoundAnswer)
      .catch((error: unknown) => {
        if (!turnedOff(error) && !notResolved(error)) throw error;
      });
    const found =
      answer === undefined ? undefined : alone.parse(answer).data.repository;
    return (number) => {
      const issue = found?.["i" + numbers.indexOf(number)];
      return found?.hasIssuesEnabled && issue
        ? { issue, visibility: found.visibility, readAt }
        : undefined;
    };
  }, 20);
  return async (
    id: string,
  ): Promise<(Row & { body?: string | null }) | undefined> => {
    const [repository, number] = id.split("#");
    if (!isRepository(repository) || !/^\d+$/.test(number ?? ""))
      throw Error("Invalid issue");
    const found = await ask(repository, number);
    if (!found) return;
    const { issue, visibility, readAt } = found;
    if (typeof issue !== "object" || !("url" in issue) || !isAt(issue.url, id))
      return;
    const { body, ...row } = issue;
    return { ...rowOf(row, visibility), body, readAt };
  };
}

export const readLogin = async (read: Read) =>
  user.parse(await read("gh", ["api", "user"])).login;

const same = (a: string, b?: string) => a.toLowerCase() === b?.toLowerCase();

export const isMine = (row: Issue, me: string) =>
  row.state === "OPEN" &&
  [row.author, ...row.assignees].some((u) => u && same(u.login, me));

function toRelation({
  nodes,
  totalCount,
}: NonNullable<z.infer<typeof related>>): Relation {
  // gh returns at most 50, and an empty one for an issue this account cannot see.
  const tasks = nodes.flatMap(({ title, url, state }) => {
    const [id] = issueReferences(url);
    return id ? [{ id, title, url, completed: state === "CLOSED" }] : [];
  });
  return { tasks, unchecked: Math.max(0, totalCount - tasks.length) };
}

function countOpen(issues: NonNullable<z.infer<typeof related>>) {
  const { tasks, unchecked } = toRelation(issues);
  return tasks.filter((t) => !t.completed).length + unchecked;
}

// Only for the label, so nothing is said without an answer about the author.
function outsideOf({ author, origin }: Row, me?: string): Task["outside"] {
  if (!origin) return;
  const { association, bot, editedAt, visibility } = origin;
  const standing = standingOf(
    {
      association,
      author: author && { login: author.login, type: bot ? "Bot" : "User" },
    },
    me,
  );
  return fromOutside({ standing, open: isOpenTo(visibility) })
    ? { ...(editedAt && { editedAt }) }
    : undefined;
}

// Without a known account, every author is named.
export function toTask(row: Row, repository: string, me?: string): Task {
  const name = shortName(repository);
  const author = row.author?.login || "ghost";
  return {
    id: issueId(repository, row.number),
    openSubtasks: row.subIssues ? countOpen(row.subIssues) : undefined,
    parentId: row.parent ? issueReferences(row.parent.url)[0] : undefined,
    title: row.title,
    url: row.url,
    author: same(author, me) ? undefined : author,
    outside: outsideOf(row, me),
    project: name,
    projects: [{ id: repository.toLowerCase(), name }],
    prUrls: (row.closedByPullRequestsReferences ?? []).map((pr) =>
      pr.url.toLowerCase(),
    ),
    completed: row.state === "CLOSED",
    abandoned:
      (row.state === "CLOSED" && row.stateReason !== "COMPLETED") || undefined,
    due: row.milestone?.dueOn?.slice(0, 10),
    readAt: row.readAt,
    changedAt: row.updatedAt,
    relations:
      row.blockedBy && row.blocking
        ? {
            blockedBy: toRelation(row.blockedBy),
            blocking: toRelation(row.blocking),
          }
        : undefined,
  };
}

const linkedPulls = z.object({
  data: z.object({
    repository: z.object({
      issue: z
        .object({
          url: z.string(),
          linked: nodesOf(z.object({ url: z.string() })).extend({
            pageInfo: z.object({
              hasNextPage: z.boolean(),
              endCursor: z.string().nullable(),
            }),
          }),
        })
        .nullable(),
    }),
  }),
});

// Every pull request that says it closes the issue, in any state. GitHub leaves out the
// closed ones if nobody asks for them.
export async function readLinkedPulls(read: Read, id: string) {
  const { number, repository } = partsOf(id);
  if (!isRepository(repository) || !/^\d+$/.test(number ?? ""))
    throw Error("Invalid issue");
  const urls: string[] = [];
  for (let after = ""; ;) {
    const { issue } = linkedPulls.parse(
      await graphql(
        read,
        repository,
        `repository(owner: $owner, name: $name) { issue(number: ${number}) { url linked: closedByPullRequestsReferences(first: 100, includeClosedPrs: true${after && `, after: ${JSON.stringify(after)}`}) { nodes { url } pageInfo { hasNextPage endCursor } } } }`,
        "Linked",
      ),
    ).data.repository;
    // GitHub follows a moved issue to another address.
    if (!issue || issueReferences(issue.url)[0] !== id.toLowerCase())
      throw issueNotThere();
    urls.push(...issue.linked.nodes.map(({ url }) => url));
    const { endCursor, hasNextPage } = issue.linked.pageInfo;
    if (!hasNextPage) return urls;
    if (!endCursor) throw Error("Incomplete list");
    after = endCursor;
  }
}
