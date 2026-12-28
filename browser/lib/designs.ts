import { type ShownDesign } from "../../shared/schema/designs.ts";

// One thing that somebody decided or said about a design.
export type DesignEvent = {
  at: string;
  label: string;
  // Why, in the words of who did it.
  text?: string;
  decisions?: string[];
};

// Who approved a design, when and why, and what came before. The latest is first.
export function designEvents({
  checks = [],
  returns = [],
  state,
  byLead,
}: ShownDesign): DesignEvent[] {
  const events = [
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
