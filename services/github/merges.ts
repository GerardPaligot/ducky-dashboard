import { z } from "zod";
import { longLived } from "../../shared/links.ts";
import { commitId } from "../../shared/schema/basics.ts";
import { mergeMethod, type MergeMethod } from "../../shared/schema/merges.ts";
import { type ChangedFile } from "../../shared/schema/rules.ts";
import { issueReferences, isRepository } from "./index.ts";
import { graphql, matchesRepo } from "./api.ts";
import { type Read } from "../../server/sources/run.ts";
import { createStacks, StackRefusal } from "./stacks.ts";

const state = z.enum(["MERGED", "CLOSED", "OPEN"]);

type State = z.infer<typeof state>;

// GitHub has more, such as "modified" and "copied".
const fileStatus = z.enum(["added", "changed", "removed", "renamed"]);

// `base` is a branch name. `commit` is what the merge added to it.
type Merge = { title: string; state: State; base: string; commit?: string };

const nodes = <Row extends z.ZodType>(row: Row) =>
  z.object({ nodes: z.array(row) });

const factsAnswer = z.object({
  data: z.object({
    repository: z.object({
      mergeCommitAllowed: z.boolean(),
      squashMergeAllowed: z.boolean(),
      rebaseMergeAllowed: z.boolean(),
      deleteBranchOnMerge: z.boolean(),
      defaultBranchRef: z.object({ name: z.string() }).nullable(),
      pullRequest: z.object({
        url: z.string(),
        state,
        title: z.string(),
        headRefOid: commitId,
        baseRefName: z.string(),
        changedFiles: z.number(),
        commits: z.object({ totalCount: z.number() }),
        closingIssuesReferences: nodes(
          z.object({ title: z.string(), url: z.string(), state: z.string() }),
        ),
        // GitHub has none when the branch is gone.
        baseRef: z
          .object({
            refUpdateRule: z
              .object({ requiresLinearHistory: z.boolean() })
              .nullable(),
            rules: nodes(
              z.object({
                type: z.string(),
                parameters: z
                  .object({
                    allowedMergeMethods: z.array(z.string()).nullish(),
                  })
                  .nullable(),
              }),
            ).nullable(),
            associatedPullRequests: nodes(
              z.object({ number: z.number(), isCrossRepository: z.boolean() }),
            ),
          })
          .nullable(),
      }),
    }),
  }),
});

const changedFile = z
  .object({
    filename: z.string().min(1),
    status: z.string(),
    previous_filename: z.string().optional(),
    changes: z.number(),
  })
  .transform(({ filename, status, previous_filename, changes }) => ({
    path: filename,
    status: fileStatus.catch("changed").parse(status),
    previous: previous_filename,
    lines: changes,
  }));

const factsQuery = (number: number) => `repository(owner: $owner, name: $name) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge
    defaultBranchRef { name }
    pullRequest(number: ${number}) {
      url state title headRefOid baseRefName changedFiles
      commits { totalCount }
      closingIssuesReferences(first: 50) { nodes { title url state } }
      baseRef {
        refUpdateRule { requiresLinearHistory }
        rules(first: 100) { nodes { type parameters { ... on PullRequestParameters { allowedMergeMethods } } } }
        associatedPullRequests(states: OPEN, first: 100) { nodes { number isCrossRepository } }
      }
    }
  }`;

function sentenceOf(error: unknown) {
  if (!(error instanceof Error && "stderr" in error)) return;
  const said = String(error.stderr);
  const sentence =
    said.match(/GraphQL: ([^]+?) \(mergePullRequest\)/)?.[1] ??
    said.match(/is not mergeable: (.+)/)?.[1];
  return sentence
    ?.replace(/[\s\x00-\x1f]+/g, " ")
    .trim()
    .slice(0, 300);
}

// The sentence that GitHub gives for a merge that it refused. Nothing else of the
// output of gh may reach the page.
export function whyRefused(error: unknown) {
  const reason =
    error instanceof StackRefusal ? error.message : sentenceOf(error);
  if (!reason) return;
  const moved = (["head", "base"] as const).find((branch) =>
    reason
      .toLowerCase()
      .replace(/^pull request /, "")
      .startsWith(branch + " branch was modified"),
  );
  return { reason, moved };
}

export function createMerges(read: Read) {
  const { mergeIn } = createStacks(read);
  async function readPRState(url: string): Promise<State> {
    const row = z
      .object({ state })
      .parse(await read("gh", ["pr", "view", url, "--json", "state"]));
    return row.state;
  }
  // Never cached, because a planned agent starts on this answer.
  async function readMerge(repository: string, number: number): Promise<Merge> {
    if (!isRepository(repository)) throw Error("Invalid repository");
    const row = z
      .object({
        number: z.int(),
        url: z.string(),
        title: z.string(),
        state,
        baseRefName: z.string(),
        mergeCommit: z
          .object({ oid: z.string().regex(/^[a-f0-9]{40}$/) })
          .nullish(),
      })
      .parse(
        await read("gh", [
          "pr",
          "view",
          String(number),
          "--repo",
          repository,
          "--json",
          "number,url,title,state,baseRefName,mergeCommit",
        ]),
      );
    if (!matchesRepo(row, repository) || row.number !== number)
      throw Error("Another repository answered");
    return {
      title: row.title,
      state: row.state,
      base: row.baseRefName,
      commit: row.mergeCommit?.oid,
    };
  }
  // What a merge depends on. Never cached, because a merge cannot be undone.
  async function readMergeFacts(repository: string, number: number) {
    if (!isRepository(repository)) throw Error("Invalid repository");
    const { pullRequest: pr, ...allowed } = factsAnswer.parse(
      await graphql(read, repository, factsQuery(number), "MergeFacts"),
    ).data.repository;
    if (!matchesRepo({ url: pr.url, number }, repository))
      throw Error("Another repository answered");
    const rules = pr.baseRef?.rules?.nodes ?? [];
    const linear =
      pr.baseRef?.refUpdateRule?.requiresLinearHistory ||
      rules.some((rule) => rule.type === "REQUIRED_LINEAR_HISTORY");
    const flags = {
      merge: allowed.mergeCommitAllowed && !linear,
      squash: allowed.squashMergeAllowed,
      rebase: allowed.rebaseMergeAllowed,
    };
    return {
      url: pr.url,
      number,
      title: pr.title,
      state: pr.state,
      head: pr.headRefOid,
      base: pr.baseRefName,
      commits: pr.commits.totalCount,
      files: pr.changedFiles,
      // GitHub closes them only with a merge into the default branch.
      closes:
        pr.baseRefName === allowed.defaultBranchRef?.name
          ? pr.closingIssuesReferences.nodes.flatMap(({ title, url, state }) =>
              issueReferences(url).map((id) => ({
                id,
                title,
                open: state === "OPEN",
              })),
            )
          : [],
      // The pull request to merge before this one.
      first:
        longLived.has(pr.baseRefName) ||
        pr.baseRefName === allowed.defaultBranchRef?.name
          ? undefined
          : pr.baseRef?.associatedPullRequests.nodes.find(
              (other) => !other.isCrossRepository,
            ),
      methods: mergeMethod.options.filter(
        (method) =>
          flags[method] &&
          rules.every(
            ({ parameters }) =>
              parameters?.allowedMergeMethods?.includes(method.toUpperCase()) ??
              true,
          ),
      ),
      deletesBranch: allowed.deleteBranchOnMerge,
    };
  }
  // The files that a pull request changes. GitHub lists 3000 of them at most, so compare
  // their number with the one of the pull request.
  async function readChangedFiles(
    repository: string,
    number: number,
  ): Promise<ChangedFile[]> {
    if (!isRepository(repository)) throw Error("Invalid repository");
    const files: ChangedFile[] = [];
    for (let page = 1; page <= 30; page++) {
      const rows = z
        .array(changedFile)
        .parse(
          await read("gh", [
            "api",
            `repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`,
          ]),
        );
      files.push(...rows);
      if (rows.length < 100) break;
    }
    return files;
  }
  // With `rerunChecks`, `closings.ts` and `stacks.ts`, all that Ducky writes to GitHub.
  // Without --admin, GitHub applies its own rules too.
  async function mergePull(
    repository: string,
    number: number,
    method: MergeMethod,
    head: string,
  ) {
    if (!isRepository(repository)) throw Error("Invalid repository");
    if (await mergeIn(repository, number, method, head)) return;
    await read("gh", [
      ...["pr", "merge", String(number), "--repo", repository],
      ...["--" + method, "--match-head-commit", head],
    ]);
  }
  return {
    readPRState,
    readMerge,
    readMergeFacts,
    readChangedFiles,
    mergePull,
  };
}
