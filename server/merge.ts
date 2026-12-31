import { codeNameAt, repositoryOf } from "../shared/links.ts";
import { mergeRefusal, willPass } from "../shared/merge.ts";
import {
  mergeOffer,
  type MergeOffer,
  type MergeRequest,
} from "../shared/schema/merges.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

const nothing = " Nothing was merged.";

// Who decided a merge: a click of the owner, or Ducky after a check of this task.
export type Decider = { by: "owner" } | { by: "ducky"; taskId?: string };

// Why only the owner can decide it, whatever the check said.
async function whyOwner(services: Services, decider: Decider, facts: Facts) {
  if (decider.by === "owner") return;
  const { taskId } = decider;
  return askWhyClick(services, [
    ...(taskId ? [taskId] : []),
    ...facts.closes.map((issue) => issue.id),
  ]);
}

// Without somebody to ask, nobody knows who wrote these tasks.
export function askWhyClick(
  services: Pick<Services, "whyClick">,
  taskIds: string[],
) {
  if (!services.whyClick)
    throw new NotYet(
      502,
      "Ducky could not read who wrote this task." + nothing,
    );
  return services.whyClick(taskIds);
}

// Waiting can end it, or Ducky decides again from what the code service has now.
export class NotYet extends Refusal {}

const changed = () =>
  new NotYet(409, "This pull request changed." + nothing + " Check it again.");

const closed = () => new NotYet(409, "This pull request is closed." + nothing);

const target = (url: string) =>
  [repositoryOf(url)!, Number(url.split("/").at(-1))] as const;

type Facts = Awaited<ReturnType<Services["readMergeFacts"]>>;

const settle = (services: Services, { url, closes }: Facts) =>
  services.settleMerge(url, closes);

// Reads the code service again and decides if Ducky can merge what it finds there.
async function check(services: Services, url: string, facts: Facts) {
  if (facts.state === "CLOSED") throw closed();
  const pr = await services.readOpenPR(...target(url)).catch(unreadable(url));
  // Something happened between the two reads.
  if (pr?.headRefOid !== facts.head || pr.baseRefName !== facts.base)
    throw changed();
  const refusal = mergeRefusal(pr, facts.first);
  if (refusal) {
    const Kind = willPass(pr, refusal) ? NotYet : Refusal;
    throw new Kind(409, refusal + "." + nothing);
  }
  if (!facts.methods.length)
    throw new Refusal(
      409,
      "The rules of the repository allow no way to merge." + nothing,
    );
  return pr;
}

const unreadable =
  (url: string) =>
  (error: unknown): never => {
    throw new NotYet(
      502,
      `Ducky could not read this pull request on ${codeNameAt(url)}. ` +
        explain(codeNameAt(url), error) +
        nothing,
    );
  };

// Why a pull request is not merged after Ducky asked for it.
function notMerged(services: Services, { state, url }: Facts, error: unknown) {
  if (state === "CLOSED") return closed();
  const name = codeNameAt(url);
  const refused = services.whyRefused(url, error);
  if (!refused)
    return new NotYet(
      502,
      `${name} did not confirm the merge. The pull request is still open. Check it again in a minute.`,
    );
  const { moved, reason } = refused;
  if (moved === "head") return changed();
  // Another merge was just before it.
  const Kind = moved === "base" ? NotYet : Refusal;
  return new Kind(
    409,
    `${name} refused: ${reason.replace(/\.$/, "")}.` + nothing,
  );
}

export async function offerMerge(
  services: Services,
  merges: Stores["merges"],
  url: string,
): Promise<MergeOffer> {
  const facts = await services
    .readMergeFacts(...target(url))
    .catch(unreadable(url));
  if (facts.state === "MERGED") {
    settle(services, facts);
    throw new Refusal(409, "This pull request is already merged.");
  }
  const { unresolved } = await check(services, url, facts);
  const last = merges.lastMethod(repositoryOf(url)!);
  return mergeOffer.parse({
    ...facts,
    closes: facts.closes.filter((issue) => issue.open),
    unresolved,
    preferred: facts.methods.find((m) => m === last) ?? facts.methods[0],
  });
}

// The code service says if a pull request is merged, so a repeated request finds the
// merge of the first one and succeeds.
export const merge = (
  services: Services,
  merges: Stores["merges"],
  { url, head, base, method }: Omit<MergeRequest, "projectId">,
  decider: Decider,
  // More for a merge that nobody confirmed. First what it reads, at the same time as the
  // last read here. The rest runs just before the merge, with no wait in between, and can
  // refuse.
  reads?: () => Promise<(pr: PR, facts: Facts) => void>,
) =>
  alone("merge " + url.toLowerCase(), async () => {
    const isMerged = (facts: Facts) => {
      if (facts.state !== "MERGED") return false;
      settle(services, facts);
      if (facts.head === head) return true;
      throw new NotYet(
        409,
        "This pull request was already merged with another last commit.",
      );
    };
    const facts = await services
      .readMergeFacts(...target(url))
      .catch(unreadable(url));
    if (isMerged(facts)) return;
    if (facts.head !== head || facts.base !== base) throw changed();
    const [pr, own, outside] = await Promise.all([
      check(services, url, facts),
      reads?.(),
      whyOwner(services, decider, facts),
    ]);
    if (!facts.methods.includes(method))
      throw new Refusal(
        409,
        "The repository no longer allows this way to merge." + nothing,
      );
    // Before the rest, which records that the merge began.
    if (outside) throw new Refusal(409, outside);
    own?.(pr, facts);
    merges.asked(repositoryOf(url)!);
    try {
      await services.mergePull(...target(url), method, head);
      settle(services, facts);
    } catch (error) {
      // The command can fail, or stop waiting, after the merge.
      const now = await services.readMergeFacts(...target(url)).catch(() => {
        throw new NotYet(
          502,
          `${codeNameAt(url)} did not confirm the merge. Check the pull request before you try again.`,
        );
      });
      // Its issues can be closed already, and they were open before.
      if (!isMerged({ ...now, closes: facts.closes }))
        throw notMerged(services, now, error);
    }
    merges.rememberMethod(repositoryOf(url)!, method);
  });
