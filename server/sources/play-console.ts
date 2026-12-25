import { z } from "zod";
import { type Issue } from "../../shared/schema/issues.ts";
import { type Read } from "./run.ts";

const bucket = z.enum(["0", "1-9", "10-99", "100+"]).nullish();

const issueSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  cause: z.string().nullish(),
  location: z.string().nullish(),
  users: bucket,
  reports: bucket,
  version: z.string().nullish(),
});

const sample = z.object({
  version: z.string().nullish(),
  api: z.number().nullish(),
  frames: z.array(z.string()),
  blockedBy: z.array(z.string()).optional(),
});

function vitals(read: Read, kind: Issue["kind"], issue?: string) {
  return read("uv", [
    "run",
    "--no-project",
    "scripts/vitals.py",
    "--auth",
    "adc",
    "--package",
    "com.duckduckgo.mobile.android",
    "--namespace",
    "com.duckduckgo",
    "--type",
    kind.toUpperCase(),
    ...(issue ? ["--issue=" + issue] : ["--limit", "10"]),
  ]);
}

export async function issues(
  read: Read,
  kind: Issue["kind"],
): Promise<Issue[]> {
  const page = z
    .object({
      type: z.literal(kind.toUpperCase()),
      issues: z.array(issueSchema),
    })
    .parse(await vitals(read, kind));
  return page.issues.map((i) => ({
    id: i.id,
    kind,
    title: i.cause || i.location || kind.toUpperCase() + " " + i.id,
    users: i.users ?? undefined,
    events: i.reports ?? undefined,
    version: i.version ?? undefined,
    details: [i.location, "Last 24 complete UTC hours"]
      .filter(Boolean)
      .join(" · "),
  }));
}

export async function summary(read: Read, issue: Issue) {
  const { reports } = z
    .object({
      issue: z.literal(issue.id),
      type: z.literal(issue.kind.toUpperCase()),
      reports: z.array(sample),
    })
    .parse(await vitals(read, issue.kind, issue.id));
  const report = reports[0];
  if (!report) return "No sample available in the last 24 complete UTC hours.";
  return [
    report.version && "Version " + report.version,
    report.api && "API " + report.api,
    issue.kind === "anr" ? "Main thread" : "Crash frames",
    ...report.frames,
    report.frames.length === 0 && "No matching frames",
    report.blockedBy && "Blocked by",
    ...(report.blockedBy ?? []),
  ]
    .filter(Boolean)
    .join("\n");
}
