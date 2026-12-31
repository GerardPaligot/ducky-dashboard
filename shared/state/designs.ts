import { designAdvice, lateDecision, lateText } from "../later.ts";
import { type ShownDesign } from "../schema/designs.ts";
import { type Snapshot } from "../schema/snapshot.ts";

// The agent that writes the design of this launch, which starts before it.
export function designerOf(
  requestId: string,
  { agents, designs }: Pick<Snapshot, "agents" | "designs">,
) {
  const design = designs?.find((d) => d.builder?.requestId === requestId);
  return agents.find((a) => a.id === design?.designer?.agentId);
}

// One thing that somebody decided or said about a design.
export type DesignEvent = {
  at: string;
  label: string;
  // Why, in the words of who did it.
  text?: string;
  decisions?: string[];
};

// Who approved a design, when and why, and what came before. The latest is first.
export function designEvents(
  { checks = [], returns = [], state, byLead }: ShownDesign,
  {
    designer = "the designer",
    started = () => true,
  }: { designer?: string; started?: (requestId: string) => boolean } = {},
): DesignEvent[] {
  // Each time that the owner did not answer, once.
  const unanswered = new Set(
    checks.flatMap((c) => (c.answer && c.unanswered) ?? []),
  );
  const events = [
    // Why the Chief of Staff answered, and not the owner.
    ...[...unanswered].map((at) => ({ at, label: lateDecision })),
    ...checks.flatMap((check): DesignEvent[] => {
      const text = designAdvice(check);
      return check.later?.passed && check.sent && text !== undefined
        ? [
            {
              at: check.later.passed,
              label: lateText(designer, text, started(check.sent)),
            },
          ]
        : [];
    }),
    ...checks.flatMap(({ answer, asked, at }): DesignEvent[] => [
      ...(answer
        ? [
            {
              at: answer.at,
              label: {
                approve: "The Chief of Staff approved the design",
                change: "The Chief of Staff asked for changes",
                ask: "The Chief of Staff asked you",
              }[answer.kind],
              text: answer.reason,
              decisions: answer.decisions,
            },
          ]
        : []),
      ...(asked
        ? [{ at: answer?.at ?? at, label: "You decide", text: asked }]
        : []),
    ]),
    ...returns.map(({ at, reason }) => ({
      ...{ at, text: reason },
      label: "The builder said that the design cannot work",
    })),
    ...(state.kind === "approved" && !byLead
      ? [{ at: state.at, label: "You approved the design" }]
      : state.kind === "skipped"
        ? [{ at: state.at, label: "You started without a design" }]
        : state.kind === "stopped"
          ? [{ at: state.at, label: "You stopped the design" }]
          : []),
  ];
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
