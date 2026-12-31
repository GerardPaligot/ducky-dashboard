import { nameOf, sameName, topicOf } from "../shared/roadmaps.ts";
import {
  planLimit,
  type Proposal,
  type Roadmap,
} from "../shared/schema/roadmaps.ts";
import { refuse, type Answer } from "./route.ts";

// Which plan a proposal is for.
export type Target = {
  // The running plan that it is a new version of.
  revises?: string;
  // The earlier answer that it takes the place of.
  replaces?: string;
  topic?: string;
  name?: string;
};

const listed = (plans: Roadmap[]) =>
  plans.map((r) => `“${nameOf(r)}” (${topicOf(r)})`).join(", ");

const refused = (text: string): { refusal: Answer } => ({
  refusal: refuse(409, `${text} The owner does not see this one.`),
});

export function targetOf(
  { changes, name }: Pick<Proposal, "changes" | "name">,
  { approved, answers }: { approved: Roadmap[]; answers: Roadmap[] },
): Target | { refusal: Answer } {
  const running = approved.filter((r) => r.state.kind === "running");
  const isOf = (topic: string) => (r: Roadmap) => topicOf(r) === topic;
  // Proposed or refused, for a plan that does not run.
  const waiting = answers.filter((a) => !running.some(isOf(topicOf(a))));
  // One that was refused before a project had several plans. It says nothing about its plan.
  const old = name
    ? undefined
    : waiting.find(
        (a) => a.state.kind === "refused" && !a.topic && a.name === undefined,
      );

  const versionOf = (plan: Roadmap): Target => ({
    revises: plan.id,
    replaces: (answers.find(isOf(topicOf(plan))) ?? old)?.id,
    ...{ topic: topicOf(plan), name: plan.name },
  });
  function created(replaced?: Roadmap): ReturnType<typeof targetOf> {
    const asked = waiting.filter(
      (a) => a.state.kind === "proposed" && a !== replaced,
    );
    const others = [...running, ...asked];
    if (others.length >= planLimit)
      return refused(
        `A project has at most ${planLimit} plans that run or wait for the owner: ${listed(others)}. Add "changes" with one of these IDs, or wait until one is over.`,
      );
    return replaced
      ? {
          replaces: replaced.id,
          topic: topicOf(replaced),
          name: replaced.name ?? name,
        }
      : { name };
  }

  if (changes && name)
    return refused(
      'Send "changes" or "name", not both. Only the owner changes the name of a plan.',
    );
  if (changes) {
    const plan = running.find(isOf(changes));
    if (plan) return versionOf(plan);
    const answer = waiting.find(isOf(changes));
    if (answer) return created(answer);
    const known = [...running, ...waiting];
    return refused(
      `No plan that runs or waits has the ID in "changes". ${known.length ? `These do: ${listed(known)}.` : 'Leave out "changes" for a new plan.'}`,
    );
  }
  if (name) {
    const plan = running.find((r) => sameName(nameOf(r), name));
    if (plan)
      return refused(
        `The plan “${nameOf(plan)}” runs already. To change it, send "changes" with its ID ${topicOf(plan)} and no "name".`,
      );
    return created(waiting.find((r) => sameName(nameOf(r), name)));
  }
  if (running.length === 1) return versionOf(running[0]);
  const several = running.length ? running : waiting;
  if (running.length || (waiting.length > 1 && !old))
    return refused(
      `This does not say which plan it is for. ${running.length ? "These run" : "These wait"}: ${listed(several)}. Add "changes" with one of these IDs, or "name" for a new plan.`,
    );
  return created(old ?? waiting[0]);
}
