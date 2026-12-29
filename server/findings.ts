import { codeName } from "../services/index.ts";
import { createHash } from "node:crypto";
import {
  findingOf,
  isBeingFixed,
  isReviewing,
  isSending,
  latestSend,
  openThreads,
  type Findings,
} from "../shared/findings.ts";
import { endOf, type Work } from "../shared/launches.ts";
import { repositoryOf } from "../shared/links.ts";
import { type Finding } from "../shared/schema/findings.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Services } from "./services.ts";
import { inBatches, type Late } from "./sources/cache.ts";
import { explain } from "./sources/problems.ts";

// The same for everyone who sees the same comments, so that two devices send them
// once. Another one after each send and each change.
function requestIdOf(...seen: (string | number[] | undefined)[]) {
  const hash = createHash("sha256").update(JSON.stringify(seen)).digest();
  // The version and the variant that make it a UUID.
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash
    .toString("hex", 0, 16)
    .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
}

// What changes with the comments of a pull request. The same one is never read twice.
export function stampOf(pr: PR, work: Work) {
  const { headRefOid, unresolved, updatedAt } = pr;
  const send = latestSend(pr, work);
  const end = send && endOf(send, work);
  return [headRefOid, unresolved, updatedAt, end].join(" ");
}

// The robot comments of the pull requests that have some, or that had some sent.
export async function readFindings(
  services: Pick<Services, "readFindings">,
  prs: PR[],
  work: Work,
  late: (pr: PR) => Late,
  failed: (error: unknown, pr: PR) => void,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  await inBatches(prs, async (pr) => {
    const send = latestSend(pr, work);
    if (!pr.unresolved && !send) return;
    const { headRefOid, number, url } = pr;
    try {
      const found = await services.readFindings(
        repositoryOf(url)!,
        number,
        stampOf(pr, work),
        late(pr),
      );
      const finding = findingOf(pr, found, work);
      if (!finding) return;
      const requestId = requestIdOf(
        url.toLowerCase(),
        headRefOid,
        finding.open,
        send?.requestId,
      );
      findings.push({ ...finding, requestId });
    } catch (error) {
      failed(error, pr);
    }
  });
  return findings.sort((a, b) => a.url.localeCompare(b.url));
}

// What a launch keeps of the comments that it sends.
export const toSend = (found: Findings) =>
  openThreads(found).map(({ id, comments }) => ({ id, comments }));

const look = " Look at the pull request again before you send them.";

export const newCommit =
  "The pull request has a new commit. Nothing was sent." + look;

export const changed = "The robot comments changed. Nothing was sent." + look;

// What the code service has now, or why it cannot be sent. `expected` holds the comments
// that the message names.
export async function checkFindings(
  services: Pick<Services, "readFindings">,
  repository: string,
  number: number,
  revision: string,
  expected?: number[],
): Promise<{ found: Findings } | { status: number; error: string }> {
  let found: Findings;
  try {
    found = await services.readFindings(repository, number, "", "fresh");
  } catch (error) {
    return {
      status: 502,
      error:
        "Ducky could not read the comments of the pull request. Nothing was sent. " +
        explain(codeName(repository), error),
    };
  }
  const refuse = (error: string) => ({ status: 409, error });
  if (found.head !== revision) return refuse(newCommit);
  const open = openThreads(found).map((t) => t.id);
  if (!open.length)
    return refuse("No robot comment is unresolved any more. Nothing was sent.");
  if (expected && String(open) !== String(expected)) return refuse(changed);
  return { found };
}

// Why no message can go to the author now, whoever it is.
export function sendProblem(pr: PR, work: Work) {
  if (isReviewing(pr, work))
    return "A review of this pull request is still running. Nothing was sent. Wait until it ends.";
  if (isBeingFixed(pr, work))
    return "An agent is already fixing this pull request. Nothing was sent. Wait until it ends.";
  const send = latestSend(pr, work);
  if (send && isSending(send, work))
    return "An agent already has the findings of this pull request. Nothing was sent. Check its answer first.";
}
