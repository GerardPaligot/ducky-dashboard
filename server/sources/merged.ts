import { z } from "zod";
import {
  type ChangedFile,
  type MergedChanges,
} from "../../shared/schema/rules.ts";
import { atMost } from "./cache.ts";
import { graphql, validRepository } from "./github.ts";
import { type createMerges } from "./merges.ts";
import { type Read } from "./run.ts";

const shown = 50;

// GitHub has more, such as "MODIFIED" and "COPIED".
const statuses: Record<string, ChangedFile["status"]> = {
  ...{ ADDED: "added", DELETED: "removed", RENAMED: "renamed" },
};

const answer = z.object({
  data: z.object({
    repository: z.object({
      pullRequests: z.object({
        nodes: z.array(
          z.object({
            number: z.number(),
            mergedAt: z.string(),
            changedFiles: z.number(),
            files: z
              .object({
                nodes: z.array(
                  z.object({
                    ...{ path: z.string(), changeType: z.string() },
                    ...{ additions: z.number(), deletions: z.number() },
                  }),
                ),
              })
              .nullable(),
          }),
        ),
      }),
    }),
  }),
});

// GitHub cannot sort them by their merge, and a comment on an old one changes the order.
const query = `repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number mergedAt changedFiles
        files(first: 100) { nodes { path additions deletions changeType } }
      }
    }
  }`;

const times = z.object({
  data: z.object({
    repository: z.object({
      pullRequests: z.object({
        nodes: z.array(
          z.object({ number: z.number(), mergedAt: z.iso.datetime() }),
        ),
      }),
    }),
  }),
});

export type Merged = z.infer<
  typeof times
>["data"]["repository"]["pullRequests"]["nodes"][number];

// When the last pull requests were merged, the latest first.
export async function readMergedTimes(
  read: Read,
  repository: string,
): Promise<Merged[]> {
  if (!validRepository(repository)) throw Error("Invalid repository");
  return times
    .parse(
      await graphql(
        read,
        repository,
        "repository(owner: $owner, name: $name) { pullRequests(states: MERGED, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number mergedAt } } }",
      ),
    )
    .data.repository.pullRequests.nodes.sort(
      (a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt),
    );
}

// The files of the last merged pull requests, to show what a rule of a reviewer would
// have done.
export async function readMerged(
  read: Read,
  readChangedFiles: ReturnType<typeof createMerges>["readChangedFiles"],
  repository: string,
): Promise<MergedChanges> {
  if (!validRepository(repository)) throw Error("Invalid repository");
  const found = answer
    .parse(await graphql(read, repository, query))
    .data.repository.pullRequests.nodes.sort(
      (a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt),
    )
    .slice(0, shown);
  const readAll = atMost(4, readChangedFiles);
  return {
    pulls: await Promise.all(
      found.map(async ({ number, changedFiles, files }) => {
        const known: ChangedFile[] = (files?.nodes ?? []).map(
          ({ path, additions, deletions, changeType }) => ({
            path,
            status: statuses[changeType] ?? "changed",
            lines: additions + deletions,
          }),
        );
        // Only the other list says where a renamed file was, and has more than 100.
        const complete =
          known.length === changedFiles &&
          !known.some((f) => f.status === "renamed");
        const all = complete
          ? known
          : await readAll(repository, number).catch(() => undefined);
        return {
          ...{ number, files: all ?? known },
          ...(all?.length !== changedFiles && { partial: true as const }),
        };
      }),
    ),
  };
}
