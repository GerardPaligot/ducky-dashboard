import { readFileSync } from "node:fs";
import { z } from "zod";
import { readHealth } from "./health.ts";
import { type Read } from "./run.ts";

// The repository that Ducky itself comes from, not the one it follows.
export const ownRepository = z
  .object({ repository: z.string().regex(/^github:[\w.-]+\/[\w.-]+$/) })
  .parse(
    JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ),
  )
  .repository.replace("github:", "");

const id = z.string().regex(/^[a-f0-9]{40}$/);
const file = z.object({ oid: id }).nullable();
const answer = z.object({
  data: z.object({
    repository: z.object({
      object: z.object({
        history: z.object({
          nodes: z
            .array(
              z.object({
                oid: id,
                committedDate: z.string(),
                messageHeadline: z.string(),
                parents: z.object({ nodes: z.array(z.object({ oid: id })) }),
                statusCheckRollup: z.object({ state: z.string() }).nullable(),
                associatedPullRequests: z.object({
                  nodes: z.array(
                    z.object({
                      title: z.string(),
                      url: z.string().regex(/^https:\/\/github\.com\//),
                      mergedAt: z.string().nullable(),
                    }),
                  ),
                }),
                services: file,
                gateway: file,
              }),
            )
            .nonempty(),
        }),
      }),
    }),
  }),
});

const query = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: "refs/heads/main") {
      ... on Commit {
        history(first: 100) {
          nodes {
            oid
            committedDate
            messageHeadline
            parents(first: 1) { nodes { oid } }
            statusCheckRollup { state }
            associatedPullRequests(first: 1) { nodes { title url mergedAt } }
            services: file(path: "deploy/mac-services.mjs") { oid }
            gateway: file(path: "deploy/gateway") { oid }
          }
        }
      }
    }
  }
}`;

const results: Record<string, "passed" | "failed" | "pending"> = {
  SUCCESS: "passed",
  FAILURE: "failed",
  ERROR: "failed",
  PENDING: "pending",
  EXPECTED: "pending",
};

// The states of main, newest first. The commits of a merged branch are left out,
// because their own CI says nothing about main.
export async function readMain(read: Read) {
  const [owner, name] = ownRepository.split("/");
  const { nodes } = answer.parse(
    await read("gh", [
      ...["api", "graphql", "-f", "owner=" + owner, "-f", "name=" + name],
      ...["-f", "query=" + query],
    ]),
  ).data.repository.object.history;
  const known = new Map(nodes.map((node) => [node.oid, node]));
  const main: {
    commit: string;
    date: string;
    title: string;
    url?: string;
    ci: "passed" | "failed" | "pending" | "none";
    services?: string;
    gateway?: string;
  }[] = [];
  for (
    let node: (typeof nodes)[number] | undefined = nodes[0];
    node;
    node = known.get(node.parents.nodes[0]?.oid)
  ) {
    const pr = node.associatedPullRequests.nodes.find((p) => p.mergedAt);
    main.push({
      commit: node.oid,
      date: node.committedDate,
      title: pr?.title ?? node.messageHeadline,
      url: pr?.url,
      ci: results[node.statusCheckRollup?.state ?? ""] ?? "none",
      services: node.services?.oid,
      gateway: node.gateway?.oid,
    });
  }
  // GitHub calls a job that it never started a failure. The notice of the project says
  // that nobody tested it, and Updates must not say something else.
  const [head] = main;
  if (head?.ci === "failed") {
    const health = await readHealth(read, ownRepository).catch(() => undefined);
    if (
      health?.health.commit === head.commit &&
      health.health.state.kind === "untested"
    )
      head.ci = "none";
  }
  return main;
}

export type MainCommit = Awaited<ReturnType<typeof readMain>>[number];
