// The refresh of the reviews asked from the owner. It is the only one that reads something
// about a project that is neither at work nor open.
import { repositoryOf } from "../shared/links.ts";
import { hasCode } from "../shared/tasks.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { refreshes, why } from "./refreshes.ts";
import { type Projects, type Services } from "./services.ts";

const every = refreshes.reviews.withPage * 1000;
const whileSaving = 2 * every;

export function createReviewRequests(
  services: Pick<Services, "readReviewRequests" | "limits">,
  projects: Pick<Projects, "all">,
) {
  let kept: { prs: PR[]; readAt: number; more: boolean } | undefined;
  let problem: string | undefined;
  let askedAt = -Infinity;
  let reading: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  async function read() {
    try {
      const found = await services.readReviewRequests();
      // An error or a part of an answer says nothing about what is gone.
      kept = { ...found, readAt: Date.now() };
      problem = undefined;
    } catch (error) {
      problem = (error as Error).message;
    }
  }
  function tick() {
    const level = services.limits.level();
    const wait = level === "saving" ? whileSaving : every;
    // A timer can ring a little early.
    if (level !== "reserve" && Date.now() - askedAt > wait - 1000) {
      askedAt = Date.now();
      reading = why
        .run({ kind: "refresh", name: "reviews" }, read)
        .finally(() => (reading = undefined));
    }
    return reading ?? Promise.resolve();
  }
  return {
    tick,
    // The last list, without a read. `prs` is absent until there is one.
    current() {
      const repositories = new Set(
        projects
          .all()
          .flatMap((p) =>
            hasCode(p) && !p.services.code.pausedAt
              ? [p.repository.toLowerCase()]
              : [],
          ),
      );
      return {
        prs: kept?.prs.filter((pr) =>
          repositories.has(repositoryOf(pr.url) ?? ""),
        ),
        state:
          kept || problem
            ? {
                readAt: kept && new Date(kept.readAt).toISOString(),
                problem,
                ...(kept?.more && { more: true as const }),
              }
            : undefined,
      };
    },
    start() {
      void tick();
      timer ??= setInterval(() => void tick(), every).unref();
    },
    close: () => clearInterval(timer),
  };
}

export type ReviewRequests = ReturnType<typeof createReviewRequests>;

// Adds the reviews that no list of this answer has. `added` are the addresses of those.
export function withReviews(prs: PR[], asked: PR[] = []) {
  const urls = new Set(asked.map((pr) => pr.url.toLowerCase()));
  const has = new Set(prs.map((pr) => pr.url.toLowerCase()));
  const only = asked.filter((pr) => !has.has(pr.url.toLowerCase()));
  return {
    prs: [
      ...prs.map((pr) =>
        urls.has(pr.url.toLowerCase())
          ? { ...pr, reviewRequestedFromMe: true }
          : pr,
      ),
      ...only,
    ],
    added: new Set(only.map((pr) => pr.url)),
  };
}
