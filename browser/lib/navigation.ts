import { type Draft } from "../components/AgentActions.tsx";
import { type Agent, type DuckyProject } from "../../shared/schema.ts";
import { type Entry } from "./work.ts";

export const pages = [
  "Overview",
  "Attention",
  "Projects",
  "My tasks",
  "Pull requests",
  "Reviews",
  "Crashes",
  "ANRs",
  "Settings",
] as const;

export type Page = (typeof pages)[number];

export type Open = (entry: Entry) => void;

export type Overlay =
  // Kept with the form so a failed poll cannot unmount it and discard its launch ID.
  | (Draft & { project?: DuckyProject })
  | { kind: "inspect"; entry: Entry }
  | { kind: "search" }
  | { kind: "start"; entry?: Entry }
  | { kind: "stop"; agent: Agent };

export function projectRoute() {
  return location.hash.match(
    /^#projects\/([a-zA-Z0-9_-]+)(?:\/tasks\/(\d+))?$/,
  );
}

// A notification names its card here.
export function openFromHash() {
  const item = location.hash.match(/^#open\/(.+)$/)?.[1];
  try {
    return item && { item: decodeURIComponent(item), at: Date.now() };
  } catch {
    return;
  }
}

export function pageFromHash(): Page {
  const name = location.hash.slice(1).split("/")[0];
  return pages.find((p) => p.toLowerCase() === name) ?? "Overview";
}
