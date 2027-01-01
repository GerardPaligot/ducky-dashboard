import { botProblem } from "../shared/bots.ts";
import { bugTestUses } from "../shared/bug-tests.ts";
import { chatJobs, onlyFromProject } from "../shared/chat.ts";
import { endBlanks } from "../shared/completions.ts";
import { lacksInstructions, longestPrompt } from "../shared/launch.ts";
import { repairUses } from "../shared/health.ts";
import { applyUses } from "../shared/lessons.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { canPost, profileOf, profiles } from "../shared/schema/profiles.ts";
import { ownUses } from "../shared/own-bots.ts";
import { preparesSplit } from "../shared/splitting.ts";
import { talkJob } from "../shared/talks.ts";
import { error, type Launching, type Planning } from "./launch-planning.ts";

// What this launch is, from what was asked.
export function jobOf(request: ApprovedLaunch, planning: Planning) {
  const { taskId, profile, prompt, lessons } = request;
  const { local } = planning;

  const longest = longestPrompt(request);
  const checks = profile === "final-checker";
  const finishes = profile === "final-fixer";
  const looks = profile === "block-checker" || profile === "result-checker";
  const approves = profile === "design-checker";
  const replies = profile === "block-fixer";
  // Messages to the conversation of the task.
  const tells = checks || looks || approves;
  // Its agent says itself how the task ended.
  const ends = !!taskId && prompt.includes(endBlanks.key);
  // Only Ducky starts these, for a whole project.
  const learns =
    ["lesson-finder", "cleanup-finder", "start-chooser"].includes(profile) ||
    profile.startsWith("compass-");
  const tests = bugTestUses.includes(profile);
  // The final check of this work names it too.
  const applied = lessons && !planning.workflow ? planning.lesson : undefined;
  // It works in the worktree of the design.
  const inDesign = !!request.design && request.design.kind !== "write";
  const findings = profile === "findings-fixer" && !local;
  // Who works on the branch of a task that has no pull request yet.
  const fixesHere = !!local && profileOf(profile).edits;
  const conflicts = profile === "conflict-fixer" && !local;
  // A workflow reads the pull request again and decides again, instead of asking the
  // owner to do it.
  const solving =
    (conflicts || checks || finishes) && !!planning.workflow && !planning.local;
  const stale =
    solving ||
    replies ||
    tells ||
    local ||
    (planning.workflow && canPost(profile))
      ? 502
      : 409;
  return {
    checks,
    finishes,
    looks,
    approves,
    replies,
    tells,
    ends,
    learns,
    tests,
    applied,
    inDesign,
    fixesHere,
    findings,
    conflicts,
    solving,
    stale,
    longest,
  };
}

// The refusals that need neither the project nor a tool.
export function refuseRequest(
  request: ApprovedLaunch,
  planning: Planning,
  job: ReturnType<typeof jobOf>,
) {
  const {
    projectId,
    taskId,
    prNumber,
    revision,
    profile,
    prompt,
    repair,
    lessons,
  } = request;
  const {
    checks,
    finishes,
    looks,
    approves,
    replies,
    tells,
    ends,
    learns,
    tests,
    applied,
    longest,
  } = job;
  const { blocked, talk } = planning;
  if (prompt.length > longest)
    return error(400, "Check the launch options and instructions.");
  if (chatJobs.includes(profile)) return error(400, onlyFromProject);
  if (ends && !planning.fillEnd)
    return error(400, "Start this agent from its task.");
  if (
    ((checks || finishes) && !planning.workflow) ||
    (looks || approves || replies) !== !!blocked ||
    (tells && !request.existingAgentId)
  )
    return error(400, "Only the workflow of a task starts this.");
  if ((profile === talkJob) !== !!talk)
    return error(400, "Start this conversation from its task.");
  if (preparesSplit(profile) && !(planning.split && taskId))
    return error(400, "Turn on “Refine first” when you start this task.");
  if (ownUses.includes(profile) && !(planning.own && taskId))
    return error(400, "Start this bot on its own page.");
  // Only the design engine knows who starts first.
  if (request.designer || (request.design && !planning.design))
    return error(400, "Start a design from the form of a task.");

  const targets = [
    ...[taskId, prNumber, revision, request.design],
    ...[request.existingAgentId, request.worktreeId],
  ];
  if (
    learns &&
    (!planning.learns || [...targets, repair, lessons].some(Boolean))
  )
    return error(
      400,
      profile === "lesson-finder"
        ? "Learn from the reviews in the Workflow tab of a project."
        : "Start this in the Workflow tab of a project.",
    );
  const { edits, looks: reads, pushes } = profileOf(profile);
  if (planning.reading && (!reads || edits || pushes))
    return error(400, "Only a look at the project reads in its folder.");
  // The cost and the results would take it for work on that task or pull request.
  if (tests && (!planning.tests || [...targets, repair, lessons].some(Boolean)))
    return error(400, "Test a reviewer on known bugs on the page of its bot.");
  // The prompt, the name and the final check of a cleanup are not those of the rules.
  if (!planning.workflow && !!request.cleanup !== !!applied?.value.cleanup)
    return error(400, "Refresh the page, then accept this cleanup again.");
  if (lessons && !planning.workflow) {
    if (!applyUses.includes(profile) || [...targets, repair].some(Boolean))
      return error(
        400,
        "Only a new agent that writes code can write the rules of the project.",
      );
    if (applied?.value.id !== lessons || applied.value.projectId !== projectId)
      return error(
        409,
        "These rules are not there any more. Refresh the page.",
      );
    if (planning.check || planning.planned)
      return error(400, "The rules are applied at once, so not planned.");
  }
  if (repair) {
    if (!repairUses.includes(profile) || targets.some((other) => other))
      return error(
        400,
        "Only a new agent that writes code can repair the default branch.",
      );
    if (planning.check || planning.planned)
      return error(400, "A repair starts at once, so it cannot be planned.");
  }
}

// The refusals about what the launch works on, once its project is known.
export function refuseTarget(launching: Launching) {
  const { bots, request, planning, job, project } = launching;
  const {
    taskId,
    prNumber,
    revision,
    profile,
    comments,
    existingAgentId,
    worktreeId,
  } = request;
  const { inDesign, findings } = job;
  const { local } = planning;

  if (
    !prNumber &&
    !local &&
    (revision || profiles.find((p) => p.id === profile)?.requiresPR)
  )
    return error(400, "Select a linked pull request.");
  if (lacksInstructions(request)) return error(400, "Enter instructions.");
  const changedBot =
    !planning.approvedBot && botProblem(request, project.sourceId, bots.list());
  if (changedBot) return error(409, changedBot);
  if (comments && (!canPost(profile) || !revision))
    return error(
      400,
      "Only a review of a pull request on a known revision can post comments.",
    );

  if (findings && (!existingAgentId || !revision || taskId))
    return error(
      400,
      "Send the findings of a pull request to the agent that wrote it.",
    );
  if (worktreeId && (existingAgentId || !(prNumber || inDesign)))
    return error(
      400,
      "Only a new agent on a pull request can share a worktree.",
    );
  if (
    existingAgentId &&
    (request.account || request.model || request.reasoning)
  )
    return error(
      400,
      "Existing agents keep their current account, model and reasoning.",
    );
}
