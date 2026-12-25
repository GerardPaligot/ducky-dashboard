import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { notes, repository } from "./basics.ts";

export const asanaProjects = [
  "Browser",
  "Autofill",
  "Performance",
  "Settings",
].map((name, i) => ({ id: String(200 + i), name }));

// Asana tasks whose subtasks can be a project.
export const parentTasks = [
  { id: "9001", name: "Privacy improvements", children: ["1003", "1007"] },
  { id: "9002", name: "Plan the release", children: [] },
];

export const sources: SourceProject[] = [
  {
    orchestrators: ["paseo", "orca"],
    id: "mobile",
    name: "Android",
    repository,
    workspaceCount: 4,
    enabled: true,
    canStart: true,
    workspaces: ["Browser UI", "Autofill", "Performance", "Privacy"].map(
      (name, i) => ({ name, id: "ws-" + i }),
    ),
  },
  {
    orchestrators: ["orca"],
    id: "tools",
    name: "Developer tools",
    repository: "example/tools",
    workspaceCount: 1,
    enabled: false,
    canStart: false,
    workspaces: [{ id: "ws-4", name: "Tooling" }],
  },
  {
    orchestrators: ["paseo"],
    id: "notes",
    name: "Notes",
    repository: notes,
    workspaceCount: 1,
    enabled: true,
    canStart: false,
    workspaces: [{ id: "ws-5", name: "Main" }],
  },
];

export const projects: DuckyProject[] = [
  {
    id: "browser",
    sourceId: "mobile",
    workspaceId: "ws-0",
    workspaceName: "Browser UI",
    tasks: { tracker: "asana", kind: "project", id: "200" },
    name: "Browser",
    repository,
  },
  {
    id: "notes",
    sourceId: "notes",
    workspaceId: "ws-5",
    workspaceName: "Main",
    tasks: { tracker: "github" },
    name: "notes",
    repository: notes,
  },
];
