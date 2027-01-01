import { createContext, type ReactNode } from "react";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { type Ducky } from "./ducky.ts";
import { type Overlay } from "./navigation.ts";
import { type Entry } from "../../shared/state/work.ts";

// The dialogs with proposals, which can show another one and come back.
export type Proposals =
  | { kind: "lesson" | "garden" | "compass"; projectId: string }
  | { kind: "teamLesson"; id: string; team: NamedTeam["id"] };

// What a file of `panels/` adds to the list of dialogs.
export interface Popup<Props> {
  // The style of its frame.
  className?: string | ((props: Props, ducky: Ducky) => string);
  // The item to show again when it closes.
  origin?(props: Props): Entry | undefined;
  // The dialog to show again when it closes, or once its action is sent.
  back?(props: Props): Proposals & {
    // The proposal whose button gets the focus again.
    at: string;
  };
  // The name of its form, whose values stay until its action is confirmed.
  form?(props: Props): string;
  // The same with the item as it is now, before Try again shows it once more.
  renew?(props: Props, data: Snapshot): Props;
  Content(props: Props): ReactNode;
}

// The dialog on screen, for a part of it that opens another one.
export const ShownContext = createContext<Overlay | undefined>(undefined);

// `renew` for a dialog about an agent. One that is gone stays as it was.
export const withAgent = <Props extends { agent: Agent }>(
  props: Props,
  { agents }: Snapshot,
): Props => ({
  ...props,
  agent: agents.find((a) => a.id === props.agent.id) ?? props.agent,
});

// The same for a dialog about a work, whose pull request can have a new commit.
export const withPull = <Props extends { entry: Entry }>(
  props: Props,
  { prs }: Snapshot,
): Props => {
  const { kind, value } = props.entry;
  const pr = kind === "PR" && prs.find((p) => p.url === value.url);
  return pr ? { ...props, entry: { kind: "PR", value: pr } } : props;
};
