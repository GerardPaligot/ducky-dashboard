import { z } from "zod";
import { commitId } from "../../shared/schema/basics.ts";
import { type MergeMethod } from "../../shared/schema/merges.ts";
import { type CodeReads } from "../../server/sources/roles.ts";
import { said } from "../../server/sources/problems.ts";
import { type Read } from "../../server/sources/run.ts";
import { graphql } from "./api.ts";
import { isRepository } from "./index.ts";

// The stacks of GitHub: pull requests in one line, each on the branch of the one below.

const stacks = z.array(
  z.object({
    pull_requests: z.array(z.object({ number: z.int(), state: z.string() })),
  }),
);

const rules = z.array(
  z.object({
    type: z.string(),
    parameters: z
      .object({ dismiss_stale_reviews_on_push: z.boolean().optional() })
      .nullish(),
  }),
);

// The older protection of a branch. GitHub gives `branchProtectionRule` only to an account
// that can change it, and `refUpdateRule` to everybody.
const protection = z.object({
  data: z.object({
    repository: z.object({
      ref: z
        .object({
          branchProtectionRule: z
            .object({
              dismissesStaleReviews: z.boolean(),
              requiresCommitSignatures: z.boolean(),
            })
            .nullable(),
          refUpdateRule: z
            .object({ requiresSignatures: z.boolean() })
            .nullable(),
        })
        .nullable(),
    }),
  }),
});

const merging = z.object({
  status: z.string(),
  details: z.object({
    message: z.string().optional(),
    uuid: z.string().min(1).optional(),
    expected_head_sha: commitId.optional(),
  }),
});

// GitHub refused to merge a pull request of a stack. The message is its own sentence, or the
// one of Ducky about the pull requests below.
export class StackRefusal extends Error {
  constructor(message: string) {
    super(
      message
        .replace(/[\s\x00-\x1f]+/g, " ")
        .trim()
        .slice(0, 300),
    );
  }
}

const isStatus = (error: unknown, status: number) =>
  said(error).includes("HTTP " + status);

// GitHub enforces no rule in a private repository of a free plan, and refuses the question.
const hasNoRules = (error: unknown) =>
  isStatus(error, 403) && /upgrade to github/i.test(said(error));

// What `gh` prints beside a failure. Undefined when it is not about a merge.
function printed(error: unknown) {
  const { stdout } = (error ?? {}) as { stdout?: unknown };
  try {
    return merging.safeParse(JSON.parse(String(stdout))).data;
  } catch {
    return undefined;
  }
}

const every = 2_000;
const longest = 60_000;

const later = () => new Promise((resolve) => setTimeout(resolve, every));

export function createStacks(read: Read) {
  const at = (repository: string) => {
    if (!isRepository(repository)) throw Error("Invalid repository");
    return "repos/" + repository;
  };
  // Undefined where GitHub offers no stacks.
  const list = async (repository: string, query = "") => {
    const path = `${at(repository)}/stacks${query}`;
    try {
      return stacks.parse(await read("gh", ["api", path]));
    } catch (error) {
      if (isStatus(error, 404)) return;
      throw error;
    }
  };

  async function of(repository: string, number: number) {
    const found = await list(repository, `?pull_request=${number}`);
    const stack = found?.find((s) =>
      s.pull_requests.some((p) => p.number === number),
    );
    return (stack?.pull_requests ?? []).map(({ number, state }) => ({
      number,
      open: state.toLowerCase() === "open",
    }));
  }

  const reads: NonNullable<CodeReads["stacks"]> = {
    of,
    has: async (repository) => !!(await list(repository)),
    async rules(repository, branch) {
      const [found, answer] = await Promise.all([
        read("gh", [
          "api",
          `${at(repository)}/rules/branches/${encodeURIComponent(branch)}?per_page=100`,
        ]).then(
          (rows) => rules.parse(rows),
          (error) => {
            if (hasNoRules(error)) return [];
            throw error;
          },
        ),
        graphql(
          ...([read, repository] as const),
          `repository(owner: $owner, name: $name) {
            ref(qualifiedName: $ref) {
              branchProtectionRule { dismissesStaleReviews requiresCommitSignatures }
              refUpdateRule { requiresSignatures }
            }
          }`,
          "BranchRules",
          { ref: { type: "String!", value: "refs/heads/" + branch } },
        ).then((answer) => protection.parse(answer).data.repository.ref),
      ]);
      const { branchProtectionRule: older, refUpdateRule: update } =
        answer ?? {};
      return {
        dismisses:
          found.some((r) => r.parameters?.dismiss_stale_reviews_on_push) ||
          (update ? older?.dismissesStaleReviews : false),
        signed:
          found.some((r) => r.type === "required_signatures") ||
          !!older?.requiresCommitSignatures ||
          !!update?.requiresSignatures,
      };
    },
    async link(repository, below, above) {
      await read("gh", [
        ...["api", "--method", "POST", at(repository) + "/stacks"],
        ...[below, above].flatMap((n) => ["-F", "pull_requests[]=" + n]),
      ]);
    },
    async setBase(repository, number, base) {
      await read("gh", [
        ...["api", "--method", "PATCH", `${at(repository)}/pulls/${number}`],
        ...["-f", "base=" + base],
      ]);
    },
    isRefused: (error) => [404, 422].some((code) => isStatus(error, code)),
  };

  // `gh pr merge` refuses each pull request of a stack. False when this one is in none, so
  // nothing was sent.
  async function mergeIn(
    repository: string,
    number: number,
    method: MergeMethod,
    head: string,
  ) {
    const stack = await of(repository, number);
    if (!stack.length) return false;
    const below = stack.slice(
      0,
      stack.findIndex((p) => p.number === number),
    );
    const first = below.find((p) => p.open);
    if (first) throw new StackRefusal(`Merge #${first.number} first`);
    const path = `${at(repository)}/pulls/${number}/merge-async`;
    const { status, details } = await read("gh", [
      ...["api", "--method", "PUT", path],
      ...["-f", "merge_method=" + method, "-f", "sha=" + head],
    ]).then(merging.parse, (error) => {
      const said = printed(error);
      if (isStatus(error, 409)) {
        // Another request to merge it runs already. Its commit can be another one.
        const { uuid, expected_head_sha: expected = head } =
          said?.details ?? {};
        if (uuid && expected === head)
          return { status: "pending", details: { uuid } };
      } else if (said?.status === "failed" && said.details.message)
        throw new StackRefusal(said.details.message);
      throw error;
    });
    let now: z.infer<typeof merging> = { status, details };
    for (let waited = 0; ; waited += every) {
      if (now.status === "merged") return true;
      // `gh` calls this answer a success.
      if (now.status === "failed")
        throw now.details.message
          ? new StackRefusal(now.details.message)
          : Error("The merge failed");
      if (waited >= longest || !details.uuid)
        throw Error("The merge did not end");
      await later();
      now = merging.parse(await read("gh", ["api", `${path}/${details.uuid}`]));
    }
  }
  return { mergeIn, stacks: reads };
}
