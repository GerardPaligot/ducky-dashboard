import { createHash } from "node:crypto";
import { z } from "zod";
import { issueReferences } from "../../shared/tasks.ts";
import { validRepository } from "./github.ts";
import { type Read } from "./run.ts";

// What Ducky reads and writes to complete an issue whose work needed no pull request.

const issue = z.object({
  title: z.string(),
  body: z.string(),
  url: z.string(),
  state: z.enum(["OPEN", "CLOSED"]),
  // GitHub has none for an open issue that was never closed.
  stateReason: z.string().nullish(),
});

const comments = z.array(
  z.object({
    html_url: z.string(),
    body: z.string().nullish(),
    created_at: z.string(),
    user: z.object({ login: z.string() }).nullish(),
  }),
);

// A search for a comment reads this many pages at most.
const mostPages = 10;

export const issueDigest = (title: string, body?: string | null) =>
  createHash("sha256")
    .update(JSON.stringify([title, body]))
    .digest("hex");

const partsOf = (id: string) => {
  const [repository, number] = id.split("#");
  if (!validRepository(repository) || !/^\d+$/.test(number ?? ""))
    throw Error("Invalid issue");
  return { repository, number };
};

export function createClosings(read: Read) {
  return {
    // Never cached, because Ducky closes the issue on this answer.
    async readIssueState(id: string) {
      const { repository, number } = partsOf(id);
      const row = issue.parse(
        await read("gh", [
          ...["issue", "view", number, "--repo", repository],
          ...["--json", "title,body,url,state,stateReason"],
        ]),
      );
      // gh also finds a pull request by its number, or an issue that moved.
      if (issueReferences(row.url)[0] !== id.toLowerCase())
        throw Error("Another issue answered");
      return {
        open: row.state === "OPEN",
        reopened: row.stateReason?.toUpperCase() === "REOPENED",
        digest: issueDigest(row.title, row.body),
      };
    },
    // The comments since a time, the oldest first.
    async readIssueComments(id: string, since: string) {
      const { repository, number } = partsOf(id);
      const found: { url: string; body: string; at: string; by?: string }[] =
        [];
      for (let page = 1; page <= mostPages; page++) {
        const rows = comments.parse(
          await read("gh", [
            "api",
            `repos/${repository}/issues/${number}/comments?per_page=100&page=${page}&since=${encodeURIComponent(since)}`,
          ]),
        );
        found.push(
          ...rows.map(({ body, created_at, html_url, user }) => ({
            ...{ url: html_url, body: body ?? "", at: created_at },
            by: user?.login,
          })),
        );
        if (rows.length < 100) return found;
      }
      throw Error("Too many comments");
    },
    // With the closing below, the merge and a new run of the checks, all that Ducky writes
    // to GitHub.
    async commentIssue(id: string, body: string) {
      const { repository, number } = partsOf(id);
      const { html_url } = z.object({ html_url: z.string() }).parse(
        await read("gh", [
          ...["api", "--method", "POST"],
          `repos/${repository}/issues/${number}/comments`,
          // Never "-F", which would read a file for a text that begins with "@".
          ...["-f", "body=" + body],
        ]),
      );
      return html_url;
    },
    async closeIssue(id: string) {
      const { repository, number } = partsOf(id);
      await read("gh", [
        ...["api", "--method", "PATCH"],
        `repos/${repository}/issues/${number}`,
        ...["-f", "state=closed", "-f", "state_reason=completed"],
      ]);
    },
  };
}
