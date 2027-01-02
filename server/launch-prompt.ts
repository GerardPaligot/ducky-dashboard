import { asCommand } from "../before/prompts.ts";
import { launchPrompt, unreadCommenter } from "../shared/launch.ts";
import { withoutSkill } from "../shared/launch-methods.ts";
import { reviewedHere } from "../shared/local.ts";
import {
  asBefore,
  beforeHelpers,
  beforeSharing,
} from "../shared/project-first.ts";
import { canPost } from "../shared/schema/profiles.ts";
import { codeName } from "../services/index.ts";
import { showRun } from "../shared/workflows-runs.ts";
import { changed, checkFindings, toSend } from "./findings.ts";
import { error, type Launching } from "./launch-planning.ts";
import { type Subject } from "./launch-subject.ts";
import { explain } from "./sources/problems.ts";

// The prompt as an owner could approve it when the helpers of a builder only read, before it
// had helpers, before the project came first, and before a builder with a design had its skill.
const olderForms = (expected: string) => {
  const before = asBefore(expected);
  return [
    beforeSharing(expected),
    beforeHelpers(expected),
    before,
    withoutSkill(before),
  ];
};

// Compares the approved prompt with the one that the page would show now.
export async function checkPrompt(
  launching: Launching,
  { data, pr, broken }: Subject,
) {
  const { services, workflows, request, planning, job, project } = launching;
  const { requestId, prNumber, revision, profile, comments, prompt, repair } =
    request;
  const { applied, inDesign, findings, longest } = job;

  const checked = findings
    ? await checkFindings(services, project.repository, prNumber!, revision!)
    : undefined;
  if (checked && "error" in checked)
    return error(checked.status, checked.error);

  // The robot comments that the message names.
  const sent = checked && toSend(checked.found);
  const open = sent?.map((t) => t.id);
  // A review that the owner starts writes where the others of its task did.
  const here =
    !planning.workflow && pr && canPost(profile)
      ? reviewedHere(pr.url, {
          workflows: {
            saved: [],
            runs: workflows
              .runs()
              .filter((r) => r.next.local)
              .map((r) => showRun(r)),
          },
        })
      : undefined;
  if (here && (comments || !planning.fillReview))
    return error(
      409,
      `The review of this task is in Ducky, so this one cannot write on ${codeName(project.repository)}. Refresh the page and start it again.`,
    );
  // Without a commit there is no change to compare, so its findings would have no place.
  if (here && !here.local?.commit)
    return error(
      409,
      "The author of this work did not commit it for the review yet. Wait until its reviewers start, then start this one again.",
    );

  const expected = launchPrompt(
    // The prompt says itself that this worktree has a design.
    inDesign ? { ...request, worktreeId: undefined } : request,
    {
      ...data,
      health: broken && [broken],
      lessons: applied && { list: [applied.value], weekly: [] },
      findings: open && [{ url: pr!.url, open, requestId }],
      prs: pr ? [pr] : [],
      agents: [],
      projects: [project],
      ...(here && { workflows: { saved: [], runs: [here] } }),
    },
  );
  // A plan can hold a prompt that was approved with `curl`.
  const approved = asCommand(prompt);
  const isSame = (text: string) => asCommand(text) === approved;
  if (planning.workflow) {
    // Only Ducky filled in the approved prompt. An update can word it in another way.
    if (findings && open!.join() !== planning.sending?.join())
      return error(502, changed);
  } else if (
    !isSame(expected) &&
    !planning.split &&
    !planning.own &&
    !planning.asApproved &&
    !(planning.approvedSteps && olderForms(expected).some(isSame))
  )
    return error(
      409,
      findings
        ? changed
        : repair
          ? "The failed checks changed. Refresh the page and check the prompt again."
          : applied
            ? "The rules changed. Refresh the page and check the prompt again."
            : "The prompt would now be different. Refresh the task and review it.",
    );

  // The owner cannot shorten it any more when the builder starts.
  const excess = expected.length - longest;
  if (planning.check && request.design?.kind === "without" && excess > 0)
    return error(
      400,
      `The direction is ${excess} characters too long for the prompt of the builder, which gets it if there is no design. Shorten it, then try again.`,
    );
  if (comments) {
    let problem = "";
    const current = await services
      .readCommenter(project.repository)
      .catch((error: unknown) => {
        problem = explain(codeName(project.repository), error);
      });
    if (!current)
      return error(502, unreadCommenter(project.repository) + " " + problem);
    if (
      current.account !== comments.account ||
      current.audience !== comments.audience
    )
      return error(
        409,
        `Your ${codeName(project.repository)} account or the visibility of the repository changed. Check who can read the comments, then launch again.`,
      );
  }
  return { expected, sent, open, here };
}

// `sent` changes when the pull request is read again.
export type CheckedPrompt = Exclude<
  Awaited<ReturnType<typeof checkPrompt>>,
  { status: number }
>;
