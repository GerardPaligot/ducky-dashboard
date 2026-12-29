import { z } from "zod";
import { type Findings, type Thread } from "../../shared/findings.ts";
import { marksIn } from "../../shared/marker.ts";
import { typeOf } from "../../shared/results.ts";
import { byKey, type Late } from "../../server/sources/cache.ts";
import { graphql } from "./api.ts";
import { isRepository } from "./index.ts";
import { type Pace } from "../../server/sources/pace.ts";
import { type Read } from "../../server/sources/run.ts";

const at = z.iso.datetime();

// GitHub sends it as text.
const fullDatabaseId = z.coerce.number().int().positive();

// What only the first page has.
const once = z.object({
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  mergedAt: at.nullable(),
  title: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  baseRefOid: z.string(),
  reviews: z.object({
    nodes: z.array(
      z.object({
        fullDatabaseId,
        // Absent for one that is not sent yet.
        submittedAt: at.nullable(),
        viewerDidAuthor: z.boolean(),
        body: z.string(),
        commit: z.object({ oid: z.string() }).nullable(),
      }),
    ),
  }),
});

const onceFields =
  "state mergedAt title additions deletions changedFiles baseRefOid reviews(last: 100) { nodes { fullDatabaseId submittedAt viewerDidAuthor body commit { oid } } } ";

const answer = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: once.partial().extend({
        headRefOid: z.string(),
        reviewThreads: z.object({
          nodes: z.array(
            z.object({
              isResolved: z.boolean(),
              comments: z.object({
                totalCount: z.number(),
                nodes: z.array(
                  z.object({
                    fullDatabaseId,
                    createdAt: at,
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

const isRobot = (body: string) => body.trim().endsWith("🤖");

// Each finding that has no line is in the text of a review, with a mark of its own. A
// review without a mark counts as one.
const inReview = (id: number, body: string, at: string, commit?: string) => {
  const marks = marksIn(body);
  return (marks.length ? marks : [undefined]).map((mark, i) => ({
    ...{ id: `${id}.${i + 1}`, review: id, at, commit },
    ...{ launch: undefined, ...mark },
  }));
};

// The commit of an answer such as "Fixed in 0123abc 🤖".
const fixIn = (body: string) =>
  body.match(/^\s*Fixed in `?([0-9a-f]{7,40})\b/i)?.[1].toLowerCase();

// The threads that a robot started. The text of a comment never leaves this file.
export async function readThreads(
  read: Read,
  repository: string,
  number: number,
): Promise<Findings> {
  if (!isRepository(repository)) throw Error("Invalid GitHub repository");
  const threads: Thread[] = [];
  const inText: string[] = [];
  let more: Pick<Findings, "texts" | "pull"> = {};
  let head: string | undefined;
  let after = "";
  for (;;) {
    const { pullRequest: pr } = answer.parse(
      await graphql(
        read,
        repository,
        `repository(owner: $owner, name: $name) { pullRequest(number: ${number}) { headRefOid ${after ? "" : onceFields}reviewThreads(first: 100${after && ", after: " + JSON.stringify(after)}) { nodes { isResolved comments(first: 50) { totalCount nodes { fullDatabaseId createdAt viewerDidAuthor body } } } pageInfo { hasNextPage endCursor } } } }`,
        "Findings",
      ),
    ).data.repository;
    head ??= pr.headRefOid;
    // The pages must be about one commit.
    if (head !== pr.headRefOid) throw Error("The pull request changed");
    if (!after) {
      const first = once.parse(pr);
      const written = first.reviews.nodes.filter(
        (r) => r.viewerDidAuthor && isRobot(r.body),
      );
      inText.push(...written.flatMap((r) => r.commit?.oid ?? []));
      more = {
        texts: written.flatMap(
          ({ body, commit, fullDatabaseId, submittedAt }) =>
            submittedAt
              ? inReview(fullDatabaseId, body, submittedAt, commit?.oid)
              : [],
        ),
        pull: {
          state: first.state,
          mergedAt: first.mergedAt ?? undefined,
          type: typeOf(first.title),
          lines: first.additions + first.deletions,
          files: first.changedFiles,
          base: first.baseRefOid,
        },
      };
    }
    for (const { isResolved, comments } of pr.reviewThreads.nodes) {
      const robots = comments.nodes.map(
        (c) => c.viewerDidAuthor && isRobot(c.body),
      );
      if (!robots[0]) continue;
      const [first, ...others] = comments.nodes;
      threads.push({
        id: first.fullDatabaseId,
        at: first.createdAt,
        ...{ launch: undefined, ...marksIn(first.body).at(0) },
        fix: others
          .flatMap((c, i) => (robots[i + 1] ? (fixIn(c.body) ?? []) : []))
          .at(-1),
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
    if (!hasNextPage) return { head, threads, inText, ...more };
    if (!endCursor) throw Error("Incomplete review threads");
    after = endCursor;
  }
}

export function createFindings(
  load: (repository: string, number: number) => Promise<Findings>,
  pace: Pick<Pace, "rest"> = { rest: () => 0 },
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
    // The key changes with the comments, so a page needs the same ones again only when
    // the key misses something.
    (key, _, readAt) => pace.rest(key.split(" ", 1)[0], readAt, "step", 1800),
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
