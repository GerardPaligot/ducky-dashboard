import { z } from "zod";
import { type Relation, type Task } from "../../shared/schema/tasks.ts";
import { issueId, issueReferences, shortName } from "../../shared/tasks.ts";
import { Refusal } from "../refusal.ts";
import { validRepository } from "./github.ts";
import { explain } from "./problems.ts";
import { type Read } from "./run.ts";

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
});

const whole = issue.extend({ body: z.string().nullish() });

type Issue = z.infer<typeof issue>;

type Whole = z.infer<typeof whole>;

const fields = Object.keys(issue.shape).join(",");

export class IssueProblem extends Refusal {}

const said = (error: unknown, words: RegExp) =>
  error instanceof Error &&
  "stderr" in error &&
  typeof error.stderr === "string" &&
  words.test(error.stderr);

const turnedOff = (error: unknown) => said(error, /has disabled issues/i);

// GitHub follows a renamed repository or a moved issue to another address.
const isAt = (url: string, id: string) => issueReferences(url)[0] === id;

export async function listIssues(read: Read, repository: string) {
  if (!validRepository(repository)) throw Error("Invalid repository");
  const list = async (state: string, limit: number, ...more: string[]) => {
    const rows = z
      .array(issue)
      .parse(
        await read("gh", [
          "issue",
          "list",
          "--repo",
          repository,
          "--state",
          state,
          "--limit",
          String(limit),
          "--json",
          fields,
          ...more,
        ]),
      );
    if (rows.some((row) => !isAt(row.url, issueId(repository, row.number))))
      throw Error("Another repository answered");
    return rows;
  };
  const [open, closed] = await Promise.all([
    list("open", openLimit),
    // Without this order, closing an old issue would hide it.
    list("closed", closedLimit, "--search", "sort:updated-desc"),
  ]);
  // An issue closed between the two reads is in both.
  const rows = new Map([...open, ...closed].map((row) => [row.number, row]));
  return { rows: [...rows.values()], partial: open.length === openLimit };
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

// Undefined when the issue does not exist, moved, or is hidden from this account.
export async function findIssue(
  read: Read,
  id: string,
  withBody = false,
): Promise<Whole | undefined> {
  const [repository, number] = id.split("#");
  const row = await read("gh", [
    "issue",
    "view",
    number,
    "--repo",
    repository,
    "--json",
    fields + (withBody ? ",body" : ""),
  ]).catch((error: unknown) => {
    if (!turnedOff(error) && !said(error, /could not resolve to/i)) throw error;
  });
  if (row === undefined) return;
  // gh also finds a pull request by its number, with a different state.
  const { url } = z.object({ url: z.string() }).parse(row);
  return isAt(url, id) ? whole.parse(row) : undefined;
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

// Without a known account, every author is named.
export function toTask(row: Issue, repository: string, me?: string): Task {
  const name = shortName(repository);
  const author = row.author?.login || "ghost";
  return {
    id: issueId(repository, row.number),
    openSubtasks: row.subIssues ? countOpen(row.subIssues) : undefined,
    parentId: row.parent ? issueReferences(row.parent.url)[0] : undefined,
    title: row.title,
    url: row.url,
    author: same(author, me) ? undefined : author,
    project: name,
    projects: [{ id: repository.toLowerCase(), name }],
    prUrls: (row.closedByPullRequestsReferences ?? []).map((pr) =>
      pr.url.toLowerCase(),
    ),
    completed: row.state === "CLOSED",
    abandoned:
      (row.state === "CLOSED" && row.stateReason !== "COMPLETED") || undefined,
    due: row.milestone?.dueOn?.slice(0, 10),
    relations:
      row.blockedBy && row.blocking
        ? {
            blockedBy: toRelation(row.blockedBy),
            blocking: toRelation(row.blocking),
          }
        : undefined,
  };
}
