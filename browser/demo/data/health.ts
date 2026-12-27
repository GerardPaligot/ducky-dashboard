import { type Health } from "../../../shared/schema/health.ts";
import { ago, commitId, pullUrl, repository } from "./basics.ts";
import { link, project } from "./workflows.ts";

const commitUrl = (name: string, commit: string) =>
  `https://github.com/${name}/commit/${commit}/checks`;

const recipes = commitId("ab58");
const android = commitId("cd84");

// One default branch that is broken, and one that two projects share and that GitHub did
// not test.
export const health: Health[] = [
  {
    ...{ repository: project.repository, branch: "main", commit: recipes },
    url: commitUrl(project.repository, recipes),
    readAt: ago(1),
    state: {
      kind: "broken",
      since: {
        ...{ commit: recipes, at: ago(47), number: 58, url: link(58) },
        ...{ title: "Read the amounts without spaces", mine: true },
      },
      green: commitId("ab57"),
      checks: ["Unit tests", "Print a recipe"].map((name, i) => ({
        name,
        url: `https://github.com/${project.repository}/actions/runs/580${i}`,
      })),
    },
  },
  {
    ...{ repository, branch: "develop", commit: android },
    url: commitUrl(repository, android),
    readAt: ago(1),
    state: {
      kind: "untested",
      since: {
        ...{ commit: android, at: ago(130), number: 8402, url: pullUrl(8402) },
        ...{ title: "Remember the last tab group", mine: true },
      },
      reason:
        "The job was not started because your spending limit needs to be increased.",
      rerun: true,
    },
  },
];
