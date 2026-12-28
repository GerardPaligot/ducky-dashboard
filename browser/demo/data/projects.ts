import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { notes, owner, repository } from "./basics.ts";
import { work } from "./folders.ts";
import { app } from "./issues.ts";
import { withServices } from "../../../shared/services.ts";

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
  { id: "9003", name: "Improve the layout on tablets", children: [] },
];

export const android = work + "/android";

// Orca has this one, and it is not in Ducky.
export const tools: SourceProject = {
  orchestrators: ["orca"],
  id: work + "/tools",
  name: "Developer tools",
  repository: "example/tools",
  workspaceCount: 1,
  canStart: false,
  workspaces: [{ id: "ws-4", name: "Tooling" }],
};

// The same, in both tools and with the GitHub account of the owner.
export const pantry: SourceProject = {
  orchestrators: ["paseo", "orca"],
  id: work + "/pantry",
  name: "Pantry",
  repository: owner + "/pantry",
  workspaceCount: 0,
  canStart: false,
  workspaces: [],
};

export const sources: SourceProject[] = [
  {
    orchestrators: ["paseo", "orca"],
    id: android,
    name: "Android",
    repository,
    workspaceCount: 5,
    canStart: true,
    workspaces: [
      ...["Browser UI", "Autofill", "Performance", "Privacy"].map(
        (name, i) => ({ name, id: "ws-" + i }),
      ),
      { id: "ws-8", name: "Tablets" },
    ],
  },
  {
    orchestrators: ["paseo"],
    id: work + "/notes",
    name: "Notes",
    repository: notes,
    workspaceCount: 1,
    canStart: false,
    workspaces: [{ id: "ws-5", name: "Main" }],
  },
  // Without tasks, so its card asks for them.
  {
    orchestrators: ["paseo", "orca"],
    id: work + "/journal",
    name: "Journal",
    repository: "example/journal",
    workspaceCount: 0,
    canStart: false,
    workspaces: [],
  },
  // No agent tool has it any more.
  {
    orchestrators: [],
    id: work + "/sketches",
    name: "Sketches",
    repository: "example/sketches",
    workspaceCount: 0,
    canStart: false,
    workspaces: [],
  },
];

export const projects: DuckyProject[] = [
  // The only one with every service.
  withServices(
    {
      id: "browser",
      sourceId: android,
      workspaceId: "ws-0",
      workspaceName: "Browser UI",
      tasks: { tracker: "asana", kind: "project", id: "200" },
      name: "Browser",
      repository,
    },
    { crashes: { app } },
  ),
  withServices({
    id: "tablets",
    sourceId: android,
    workspaceId: "ws-8",
    workspaceName: "Tablets",
    tasks: { tracker: "asana", kind: "task", id: "9003" },
    name: "Improve the layout on tablets",
    repository,
  }),
  withServices({
    id: "notes",
    sourceId: work + "/notes",
    workspaceId: "ws-5",
    workspaceName: "Main",
    tasks: { tracker: "github" },
    name: "notes",
    repository: notes,
  }),
];
