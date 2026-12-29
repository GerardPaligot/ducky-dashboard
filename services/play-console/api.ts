import { z } from "zod";
import { type Issue } from "../../shared/schema/issues.ts";
import { Refusal } from "../../server/refusal.ts";
import { explain } from "../../server/sources/problems.ts";
import { type Read } from "../../server/sources/run.ts";
import { namespaceOf } from "./index.ts";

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

const vitals = (read: Read, app: string, args: string[]) =>
  read("uv", [
    ...["run", "--no-project", "scripts/vitals.py", "--auth", "adc"],
    ...["--package", app, ...args],
  ]);

const reports = (
  read: Read,
  app: string,
  kind: Issue["kind"],
  args: string[],
) =>
  vitals(read, app, [
    ...["--namespace", namespaceOf(app), "--type", kind.toUpperCase()],
    ...args,
  ]);

// Whether Ducky can read the reports of an app, before a project uses it. Its refusal
// says why not.
export async function checkApp(read: Read, app: string) {
  try {
    await vitals(read, app, ["--doctor"]);
  } catch (error) {
    throw new Refusal(
      502,
      `Ducky cannot read the crashes of ${app}. ${whyNot(error)} Nothing was changed.`,
    );
  }
}

// The script says these for the answers of Google. Nothing else of its output may reach
// the page.
function whyNot(error: unknown) {
  const said =
    error instanceof Error && "stderr" in error ? String(error.stderr) : "";
  return /Play returned HTTP 40[034]/.test(said)
    ? "Check its ID, and that your account can see it in Play Console."
    : explain("Play Console", error);
}

export async function issues(
  read: Read,
  app: string,
  kind: Issue["kind"],
): Promise<Issue[]> {
  const page = z
    .object({
      type: z.literal(kind.toUpperCase()),
      issues: z.array(issueSchema),
    })
    .parse(await reports(read, app, kind, ["--limit", "10"]));
  return page.issues.map((i) => ({
    id: i.id,
    app,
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

export async function summary(read: Read, app: string, issue: Issue) {
  const { reports: found } = z
    .object({
      issue: z.literal(issue.id),
      type: z.literal(issue.kind.toUpperCase()),
      reports: z.array(sample),
    })
    .parse(await reports(read, app, issue.kind, ["--issue=" + issue.id]));
  const report = found[0];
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
