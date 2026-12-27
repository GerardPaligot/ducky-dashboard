import { repositoryOf } from "../shared/links.ts";
import { mergeRefusal } from "../shared/merge.ts";
import {
  mergeOffer,
  type MergeOffer,
  type MergeRequest,
} from "../shared/schema/merges.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { mergeRefused } from "./sources/merges.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

const nothing = " Nothing was merged.";

const changed = () =>
  new Refusal(409, "This pull request changed." + nothing + " Check it again.");

const closed = () => new Refusal(409, "This pull request is closed." + nothing);

const target = (url: string) =>
  [repositoryOf(url)!, Number(url.split("/").at(-1))] as const;

type Facts = Awaited<ReturnType<Services["readMergeFacts"]>>;

const settle = (services: Services, { url, closes }: Facts) =>
  services.settleMerge(url, closes);

// Reads GitHub again and decides if Ducky can merge what it finds there.
async function check(services: Services, url: string, facts: Facts) {
  if (facts.state === "CLOSED") throw closed();
  const pr = await services.readOpenPR(...target(url)).catch(unreadable);
  // Something happened between the two reads.
  if (pr?.headRefOid !== facts.head || pr.baseRefName !== facts.base)
    throw changed();
  const refusal = mergeRefusal(pr, facts.first);
  if (refusal) throw new Refusal(409, refusal + "." + nothing);
  if (!facts.methods.length)
    throw new Refusal(
      409,
      "The rules of the repository allow no way to merge." + nothing,
    );
  return pr;
}

function unreadable(error: unknown): never {
  throw new Refusal(
    502,
    "Ducky could not read this pull request on GitHub. " +
      explain("GitHub", error) +
      nothing,
  );
}

// Why a pull request is not merged after Ducky asked for it.
function notMerged({ state }: Facts, error: unknown) {
  if (state === "CLOSED") return closed();
  const reason = mergeRefused(error);
  if (reason?.startsWith("Head branch was modified")) return changed();
  return reason
    ? new Refusal(
        409,
        `GitHub refused: ${reason.replace(/\.$/, "")}.` + nothing,
      )
    : new Refusal(
        502,
        "GitHub did not confirm the merge. The pull request is still open. Check it again in a minute.",
      );
}

export async function offerMerge(
  services: Services,
  merges: Stores["merges"],
  url: string,
): Promise<MergeOffer> {
  const facts = await services.readMergeFacts(...target(url)).catch(unreadable);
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

// GitHub says if a pull request is merged, so a repeated request finds the merge
// of the first one and succeeds.
export const merge = (
  services: Services,
  merges: Stores["merges"],
  { url, head, base, method }: MergeRequest,
) =>
  alone("merge " + url.toLowerCase(), async () => {
    const isMerged = (facts: Facts) => {
      if (facts.state !== "MERGED") return false;
      settle(services, facts);
      if (facts.head === head) return true;
      throw new Refusal(
        409,
        "This pull request was already merged with another last commit.",
      );
    };
    const facts = await services
      .readMergeFacts(...target(url))
      .catch(unreadable);
    if (isMerged(facts)) return;
    if (facts.head !== head || facts.base !== base) throw changed();
    await check(services, url, facts);
    if (!facts.methods.includes(method))
      throw new Refusal(
        409,
        "The repository no longer allows this way to merge." + nothing,
      );
    try {
      await services.mergePull(...target(url), method, head);
      settle(services, facts);
    } catch (error) {
      // gh can fail, or stop waiting, after GitHub merged.
      const now = await services.readMergeFacts(...target(url)).catch(() => {
        throw new Refusal(
          502,
          "GitHub did not confirm the merge. Check the pull request before you try again.",
        );
      });
      // Its issues can be closed already, and they were open before.
      if (!isMerged({ ...now, closes: facts.closes }))
        throw notMerged(now, error);
    }
    merges.rememberMethod(repositoryOf(url)!, method);
  });
