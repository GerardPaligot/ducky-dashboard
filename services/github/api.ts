import { z } from "zod";
import { commenter, type Commenter } from "../../shared/schema/comments.ts";
import { repository as followed } from "../../server/config.ts";
import { type Git } from "../../server/git.ts";
import { Refusal } from "../../server/refusal.ts";
import { type Read } from "../../server/sources/run.ts";
import { taskServices } from "../index.ts";

// The first line of a service that names itself says which tasks are meant. An issue that
// the description only mentions is not a link.
export function prTaskIds(row: {
  body?: string | null;
  closingIssuesReferences?: { url: string }[] | null;
}) {
  const body = row.body ?? "";
  const closing = row.closingIssuesReferences?.map((issue) => issue.url) ?? [];
  return taskServices().flatMap(({ closedByMerge, label, references }) => {
    if (closedByMerge) return references(closing.join("\n"));
    const header = `^[ \\t]*[*_]*${label}[*_]*[ \\t]*:.*$`;
    return references(body.match(RegExp(header, "gim"))?.join("\n") ?? body);
  });
}

// GitHub names ignore case.
export const wrote = (author?: string, me?: string) =>
  author && me ? author.toLowerCase() === me.toLowerCase() : undefined;

export const nodesOf = <Row extends z.ZodType>(row: Row) =>
  z.object({ nodes: z.array(row) });

// `name` says in the log what the points were for. GitHub gives the cost for free.
export async function graphql(
  read: Read,
  repo: string,
  fields: string,
  name: string,
  variables: Record<string, { type: string; value: string }> = {},
): Promise<unknown> {
  const [owner, repository] = repo.split("/");
  const all = Object.entries({
    owner: { type: "String!", value: owner },
    name: { type: "String!", value: repository },
    ...variables,
  });
  const types = all.map(([key, { type }]) => `$${key}: ${type}`).join(", ");
  return read("gh", [
    ...["api", "graphql"],
    // -f sends a string as it is. -F would read a file or convert a number.
    ...all.flatMap(([key, { value }]) => ["-f", `${key}=${value}`]),
    ...["-f", `query=query ${name}(${types}) { rateLimit { cost } ${fields} }`],
  ]);
}

const notFound = z.object({
  errors: z.array(
    z.object({
      type: z.literal("NOT_FOUND"),
      path: z.tuple([z.literal("repository"), z.string()]),
    }),
  ),
});

// gh fails when one number does not exist, but still prints the rest.
export function notFoundAnswer(error: unknown): unknown {
  const { stdout } = error as { stdout?: unknown };
  if (typeof stdout !== "string") throw error;
  let answer: unknown;
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw error;
  }
  if (!notFound.safeParse(answer).success) throw error;
  return answer;
}

export async function readCommenter(
  read: Read,
  repo: string,
): Promise<Commenter> {
  const { viewer, repository } = z
    .object({
      data: z.object({
        viewer: z.object({ login: z.string() }),
        repository: z.object({ visibility: z.string() }),
      }),
    })
    .parse(
      await graphql(
        read,
        repo,
        "viewer { login } repository(owner: $owner, name: $name) { visibility }",
        "Commenter",
      ),
    ).data;
  return commenter.parse({
    account: viewer.login,
    audience: repository.visibility.toLowerCase(),
  });
}

// The one of the checkout that Ducky follows.
export async function repository(git: Pick<Git, "originUrl">) {
  const remote = await git.originUrl(followed, 18_000);
  const repo = remote.match(
    /^(?:https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/,
  )?.[1];
  if (!repo)
    throw new Refusal(
      409,
      "The checkout that Ducky follows has no GitHub origin.",
    );
  return repo;
}

export function validRepository(repository: string) {
  return (
    /^[a-z0-9][a-z0-9-]*\/[\w.-]+$/i.test(repository) &&
    !/\/\.{1,2}$/.test(repository)
  );
}

const published = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string().regex(/^https:\/\/github\.com\//),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  headRefOid: z.string(),
  isCrossRepository: z.boolean(),
});

const publishedList = z.object({ nodes: z.array(published) });

const publishedFields =
  "nodes { number title url state headRefOid isCrossRepository }";

export interface Published {
  // The pull requests that contain each commit. Empty when GitHub does not have it.
  heads: Map<string, z.infer<typeof published>[]>;
  // The open pull requests from each branch name, which can be in a fork.
  branches: Map<string, z.infer<typeof published>[]>;
  // The commits that a branch on GitHub still contains.
  pushed: Set<string>;
}

// A branch that contained the commit in the last fetch, and where it was then.
export type Push = { head: string; branch: string; tip: string };

// What GitHub has now of these commits and branches. Throws when any part failed.
export async function readPublished(
  read: Read,
  repository: string,
  wanted: { heads: string[]; branches: string[]; pushes: Push[] },
): Promise<Published> {
  if (!validRepository(repository)) throw Error("Invalid repository");
  const found: Published = {
    heads: new Map(),
    branches: new Map(),
    pushed: new Set(),
  };
  const known = new Set<string>();
  const tips = new Map<string, string>();
  const ask = async (fields: string[]) =>
    z
      .object({
        data: z.object({ repository: z.record(z.string(), z.unknown()) }),
      })
      .parse(
        await graphql(
          read,
          repository,
          `repository(owner: $owner, name: $name) {
    ${fields.join("\n    ")}
  }`,
          "Published",
        ),
      ).data.repository;
  const size = 25;
  for (let i = 0; i < wanted.heads.length; i += size) {
    const heads = wanted.heads.slice(i, i + size);
    const answer = await ask(
      heads.map(
        (head, n) =>
          `h${n}: object(oid: ${JSON.stringify(head)}) { ... on Commit { associatedPullRequests(first: 20) { ${publishedFields} } } }`,
      ),
    );
    heads.forEach((head, n) => {
      const commit = z
        .object({ associatedPullRequests: publishedList })
        .nullable()
        .parse(answer["h" + n]);
      if (commit) known.add(head);
      found.heads.set(head, commit?.associatedPullRequests.nodes ?? []);
    });
  }
  const names = [
    ...new Set([...wanted.branches, ...wanted.pushes.map((p) => p.branch)]),
  ];
  for (let i = 0; i < names.length; i += size) {
    const branches = names.slice(i, i + size);
    const answer = await ask(
      branches.flatMap((branch, n) => [
        `b${n}: ref(qualifiedName: ${JSON.stringify("refs/heads/" + branch)}) { target { oid } }`,
        `p${n}: pullRequests(headRefName: ${JSON.stringify(branch)}, states: OPEN, first: 20) { ${publishedFields} }`,
      ]),
    );
    branches.forEach((branch, n) => {
      const ref = z
        .object({ target: z.object({ oid: z.string() }) })
        .nullable()
        .parse(answer["b" + n]);
      if (ref) tips.set(branch, ref.target.oid);
      found.branches.set(branch, publishedList.parse(answer["p" + n]).nodes);
    });
  }
  for (const { head, branch, tip } of wanted.pushes)
    if (tips.get(branch) === tip) found.pushed.add(head);
  // The branch moved since. A forced push can have dropped the commit.
  const moved = wanted.pushes.filter(
    ({ head, branch }) =>
      !found.pushed.has(head) && known.has(head) && tips.has(branch),
  );
  for (let i = 0; i < moved.length; i += size) {
    const pushes = moved.slice(i, i + size);
    const answer = await ask(
      pushes.map(
        ({ head, branch }, n) =>
          `c${n}: ref(qualifiedName: ${JSON.stringify("refs/heads/" + branch)}) { compare(headRef: ${JSON.stringify(head)}) { aheadBy } }`,
      ),
    );
    pushes.forEach(({ head }, n) => {
      const { compare } = z
        .object({ compare: z.object({ aheadBy: z.number() }) })
        .parse(answer["c" + n]);
      if (compare.aheadBy === 0) found.pushed.add(head);
    });
  }
  return found;
}

export function matchesRepo(
  row: { url: string; number: number },
  repo: string,
) {
  return (
    row.url.toLowerCase() ===
    `https://github.com/${repo.toLowerCase()}/pull/${row.number}`
  );
}

const branchAnswer = z.object({
  data: z.object({
    repository: z.object({
      pullRequests: z.object({
        nodes: z.array(
          z.object({
            number: z.number().int(),
            isCrossRepository: z.boolean(),
          }),
        ),
      }),
      object: z.object({ oid: z.string() }).nullable(),
    }),
  }),
});

const branchFields = `repository(owner: $owner, name: $name) {
    pullRequests(headRefName: $branch, states: OPEN, first: 10) {
      nodes { number isCrossRepository }
    }
    object(oid: $commit) { oid }
  }`;

// The open pull request of a branch, and whether GitHub has a commit.
export async function readBranch(
  read: Read,
  repository: string,
  branch: string,
  commit: string,
): Promise<Branch> {
  if (!validRepository(repository)) throw Error("Invalid GitHub repository");
  const { pullRequests, object } = branchAnswer.parse(
    await graphql(read, repository, branchFields, "Branch", {
      branch: { type: "String!", value: branch },
      commit: { type: "GitObjectID!", value: commit },
    }),
  ).data.repository;
  return {
    prNumber: pullRequests.nodes.find((pr) => !pr.isCrossRepository)?.number,
    pushed: !!object,
  };
}

export type Branch = { prNumber?: number; pushed: boolean };
