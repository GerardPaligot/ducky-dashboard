import { z } from "zod";
import {
  type ChangedFile,
  type MergedChanges,
} from "../../shared/schema/rules.ts";
import { atMost } from "../../server/sources/cache.ts";
import { graphql, nodesOf, notFoundAnswer } from "./api.ts";
import { isRepository } from "./index.ts";
import { type Ended, type PullStart } from "../../server/sources/roles.ts";
import { type createMerges } from "./merges.ts";
import { type Read } from "../../server/sources/run.ts";

const shown = 50;

// GitHub has more, such as "MODIFIED" and "COPIED".
const statuses: Record<string, ChangedFile["status"]> = {
  ...{ ADDED: "added", DELETED: "removed", RENAMED: "renamed" },
};

const merged = z.object({ number: z.number(), mergedAt: z.iso.datetime() });

export type Merged = z.infer<typeof merged>;

const withFiles = merged.extend({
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
});

// The last merged pull requests, the latest first. GitHub cannot sort them by their merge,
// and a comment on an old one changes the order.
async function readLatest<Row extends Merged>(
  read: Read,
  repository: string,
  row: z.ZodType<Row>,
  fields = "",
): Promise<Row[]> {
  if (!isRepository(repository)) throw Error("Invalid repository");
  const query = `repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { number mergedAt ${fields} }
    }
  }`;
  return z
    .object({
      data: z.object({
        repository: z.object({
          pullRequests: z.object({ nodes: z.array(row) }),
        }),
      }),
    })
    .parse(await graphql(read, repository, query, "Merged"))
    .data.repository.pullRequests.nodes.sort(
      (a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt),
    );
}

export const readMergedTimes = (read: Read, repository: string) =>
  readLatest(read, repository, merged);

// The files of the last merged pull requests, to show what a rule of a reviewer would
// have done.
export async function readMerged(
  read: Read,
  readChangedFiles: ReturnType<typeof createMerges>["readChangedFiles"],
  repository: string,
): Promise<MergedChanges> {
  const rows = await readLatest(
    ...([read, repository, withFiles] as const),
    "changedFiles files(first: 100) { nodes { path additions deletions changeType } }",
  );
  const found = rows.slice(0, shown);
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

const time = z.iso.datetime();

const ended = z.object({
  number: z.number(),
  createdAt: time,
  mergedAt: time.nullable(),
  closedAt: time,
  mergedBy: z.object({ login: z.string() }).nullable(),
});

// The latest pull requests that were merged or closed, and whether the owner merged them.
export async function readEnded(
  read: Read,
  repository: string,
): Promise<Ended[]> {
  if (!isRepository(repository)) throw Error("Invalid repository");
  const query = `viewer { login } repository(owner: $owner, name: $name) {
    pullRequests(states: [MERGED, CLOSED], first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { number createdAt mergedAt closedAt mergedBy { login } }
    }
  }`;
  const { data } = z
    .object({
      data: z.object({
        viewer: z.object({ login: z.string().min(1) }),
        repository: z.object({
          pullRequests: z.object({ nodes: z.array(ended) }),
        }),
      }),
    })
    .parse(await graphql(read, repository, query, "Ended"));
  const you = data.viewer.login.toLowerCase();
  return data.repository.pullRequests.nodes
    .map(({ closedAt, createdAt, mergedAt, mergedBy, number }) => ({
      ...{ number, createdAt, at: mergedAt ?? closedAt },
      state: mergedAt ? ("merged" as const) : ("closed" as const),
      byYou: !!mergedAt && mergedBy?.login.toLowerCase() === you,
    }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

const oid = z.object({ oid: z.string() });

const started = z.object({
  mergedAt: time.nullable(),
  mergeCommit: oid.nullable(),
  commits: nodesOf(
    z.object({
      commit: z.object({ authoredDate: time, parents: nodesOf(oid) }),
    }),
  ),
});

// How many pull requests one question is about.
const mostStarts = 60;

// Where the work of each pull request began: the first of its commits.
export async function readStarts(
  read: Read,
  repository: string,
  numbers: number[],
): Promise<PullStart[]> {
  if (!isRepository(repository)) throw Error("Invalid repository");
  const found: PullStart[] = [];
  for (let i = 0; i < numbers.length; i += mostStarts) {
    const part = numbers.slice(i, i + mostStarts);
    const fields = part.map(
      (number) =>
        `p${number}: pullRequest(number: ${number}) { mergedAt mergeCommit { oid } commits(first: 1) { nodes { commit { authoredDate parents(first: 1) { nodes { oid } } } } } }`,
    );
    const { data } = z
      .object({
        data: z.object({
          repository: z.record(z.string(), started.nullable()),
        }),
      })
      .parse(
        await graphql(
          ...([read, repository] as const),
          `repository(owner: $owner, name: $name) { ${fields.join(" ")} }`,
          "Starts",
        ).catch(notFoundAnswer),
      );
    for (const number of part) {
      const pull = data.repository["p" + number];
      if (pull === undefined) throw Error("Incomplete answer");
      if (!pull) continue;
      const first = pull.commits.nodes.at(0)?.commit;
      found.push({
        number,
        mergedAt: pull.mergedAt ?? undefined,
        commit: pull.mergeCommit?.oid,
        start: first?.parents.nodes.at(0)?.oid,
        startedAt: first?.authoredDate,
      });
    }
  }
  return found;
}
