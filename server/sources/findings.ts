import { z } from "zod";
import { type Findings, type Thread } from "../../shared/findings.ts";
import { byKey, type Late } from "./cache.ts";
import { graphql, validRepository } from "./github.ts";
import { type Read } from "./run.ts";

const answer = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        headRefOid: z.string(),
        reviews: z
          .object({
            nodes: z.array(
              z.object({
                viewerDidAuthor: z.boolean(),
                body: z.string(),
                commit: z.object({ oid: z.string() }).nullable(),
              }),
            ),
          })
          .optional(),
        reviewThreads: z.object({
          nodes: z.array(
            z.object({
              isResolved: z.boolean(),
              comments: z.object({
                totalCount: z.number(),
                nodes: z.array(
                  z.object({
                    // GitHub sends it as text.
                    fullDatabaseId: z.coerce.number().int().positive(),
                    viewerDidAuthor: z.boolean(),
                    body: z.string(),
                  }),
                ),
              }),
            }),
          ),
          pageInfo: z.object({
            hasNextPage: z.boolean(),
            endCursor: z.string().nullable(),
          }),
        }),
      }),
    }),
  }),
});

// The threads that a robot started. The text of a comment never leaves this file.
export async function readThreads(
  read: Read,
  repository: string,
  number: number,
): Promise<Findings> {
  if (!validRepository(repository)) throw Error("Invalid GitHub repository");
  const threads: Thread[] = [];
  const inText: string[] = [];
  let head: string | undefined;
  let after = "";
  for (;;) {
    const { pullRequest: pr } = answer.parse(
      await graphql(
        read,
        repository,
        `repository(owner: $owner, name: $name) { pullRequest(number: ${number}) { headRefOid ${after ? "" : "reviews(last: 100) { nodes { viewerDidAuthor body commit { oid } } } "}reviewThreads(first: 100${after && ", after: " + JSON.stringify(after)}) { nodes { isResolved comments(first: 50) { totalCount nodes { fullDatabaseId viewerDidAuthor body } } } pageInfo { hasNextPage endCursor } } } }`,
      ),
    ).data.repository;
    head ??= pr.headRefOid;
    // The pages must be about one commit.
    if (head !== pr.headRefOid) throw Error("The pull request changed");
    for (const { viewerDidAuthor, body, commit } of pr.reviews?.nodes ?? [])
      if (viewerDidAuthor && body.trim().endsWith("🤖") && commit)
        inText.push(commit.oid);
    for (const { isResolved, comments } of pr.reviewThreads.nodes) {
      const robots = comments.nodes.map(
        (c) => c.viewerDidAuthor && c.body.trim().endsWith("🤖"),
      );
      if (!robots[0]) continue;
      threads.push({
        id: comments.nodes[0].fullDatabaseId,
        resolved: isResolved,
        comments: comments.totalCount,
        answered: robots.slice(1).includes(true),
        // A person can have written one that was not read.
        robot:
          robots.every(Boolean) &&
          comments.totalCount === comments.nodes.length,
      });
    }
    const { hasNextPage, endCursor } = pr.reviewThreads.pageInfo;
    if (!hasNextPage) return { head, threads, inText };
    if (!endCursor) throw Error("Incomplete review threads");
    after = endCursor;
  }
}

export function createFindings(
  load: (repository: string, number: number) => Promise<Findings>,
) {
  // No part before the stamp can contain a space.
  const known = byKey(
    (key) => {
      const [repository, number] = key.split(" ");
      return load(repository, Number(number));
    },
    300,
    undefined,
    1024,
  );
  return {
    // `stamp` holds what changes with the threads, so that nothing else costs a call.
    // "fresh" is for a decision that must not rest on an old answer.
    readFindings(
      repository: string,
      number: number,
      stamp: string,
      late: Late | "fresh",
    ): Promise<Findings> {
      const key = `${repository.toLowerCase()} ${number} `;
      if (late !== "fresh") return known(key + stamp, late);
      // The page must show what a refusal is about.
      known.forgetAll((other) => other.startsWith(key));
      return load(repository, number);
    },
  };
}
