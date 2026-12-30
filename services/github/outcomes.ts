import { timed } from "../../server/refresh-log.ts";
import { z } from "zod";
import {
  byKey,
  gathered,
  quietly,
  type Late,
} from "../../server/sources/cache.ts";
import { graphql, matchesRepo, notFoundAnswer, prTaskIds } from "./api.ts";
import { isRepository } from "./index.ts";
import { RepositoryRenamed } from "../../server/sources/problems.ts";
import { type Pace } from "../../server/sources/pace.ts";
import { type Read } from "../../server/sources/run.ts";

const pull = z
  .object({
    number: z.int(),
    title: z.string(),
    url: z.string(),
    state: z.enum(["OPEN", "CLOSED", "MERGED"]),
    closedAt: z.string().nullish(),
    isCrossRepository: z.boolean(),
    body: z.string().nullish(),
    closingIssuesReferences: z
      .object({ nodes: z.array(z.object({ url: z.string() })) })
      .nullish(),
  })
  .transform(({ body, closingIssuesReferences, ...row }) => {
    const taskIds = prTaskIds({
      body,
      closingIssuesReferences: closingIssuesReferences?.nodes,
    });
    return { ...row, taskIds: taskIds.length ? taskIds : undefined };
  });

// `taskIds` holds the tasks that the pull request names.
export type Outcome = Omit<z.infer<typeof pull>, "taskIds"> & {
  taskIds?: string[];
};

const fields =
  "number title url state closedAt isCrossRepository body closingIssuesReferences(first: 10) { nodes { url } }";

const size = 40;

// One that is open, or will be, changes sooner than one that ended. Only a merge is
// final, so a closed one is read again too.
const openSeconds = 60;
const endedSeconds = 300;

type Item = string | number;

const answered = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.union([
        z.object({ nodes: z.array(pull) }).transform((list) => list.nodes),
        pull.transform((one) => [one]),
        // No pull request has this number.
        z.null().transform(() => []),
      ]),
    ),
  }),
});

// The pull requests from a branch, or the one with a number, also when they are
// merged or closed. The ones that are wanted together share a call.
export function createOutcomes(
  read: Read,
  pace: Pick<Pace, "rest"> = { rest: () => 0 },
) {
  async function ask(repository: string, wanted: Item[]) {
    const parts = wanted.map((item, i) =>
      typeof item === "number"
        ? `p${i}: pullRequest(number: ${item}) { ${fields} }`
        : `p${i}: pullRequests(headRefName: ${JSON.stringify(item)}, first: 10, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${fields} } }`,
    );
    return answered.parse(
      await graphql(
        read,
        repository,
        `repository(owner: $owner, name: $name) { ${parts.join(" ")} }`,
        "Outcomes",
      ).catch(notFoundAnswer),
    ).data.repository;
  }
  const readItem = gathered(async (repository: string, wanted: Item[]) => {
    const rows = await ask(repository, wanted);
    return (item) => {
      const found = rows["p" + wanted.indexOf(item)];
      if (!found) throw Error("Incomplete answer");
      if (!found.every((p) => matchesRepo(p, repository)))
        throw new RepositoryRenamed();
      // Branch names repeat in forks.
      return found.filter(
        (p) => typeof item === "number" || !p.isCrossRepository,
      );
    };
  }, size);
  const keyOf = (repository: string, item: Item) =>
    repository.toLowerCase() + " " + JSON.stringify(item);
  const known = byKey(
    (key) => {
      const [repository] = key.split(" ", 1);
      const item: Item = JSON.parse(key.slice(repository.length + 1));
      return timed("pull requests", () => readItem(repository, item));
    },
    (found) =>
      found.length && found.every((p) => p.state !== "OPEN")
        ? endedSeconds
        : openSeconds,
    undefined,
    4096,
    (key, _, readAt) => pace.rest(key.split(" ", 1)[0], readAt, "pulls"),
  );
  // Shows an older answer while a new one is read, and tells `late` when it cannot
  // be read. "fresh" is for a decision that must not rest on an old answer.
  const readOutcomes = (
    repository: string,
    wanted: Item[],
    late: Late | "fresh" = quietly,
  ): Map<Item, Promise<Outcome[]>> =>
    new Map(
      [...new Set(wanted)].map((item) => {
        if (!isRepository(repository))
          return [item, Promise.reject(Error("Invalid repository"))];
        const key = keyOf(repository, item);
        if (late !== "fresh") return [item, known(key, late)];
        known.forget(key);
        return [item, known(key)];
      }),
    );
  return Object.assign(readOutcomes, {
    forget: (repository: string) =>
      known.forgetAll((key) => key.startsWith(repository.toLowerCase() + " ")),
  });
}
