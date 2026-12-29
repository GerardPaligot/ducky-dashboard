import { z } from "zod";
import type { Service } from "../contract.ts";

const site = "https://github.com/";

// A repository in lower case and a number, such as "owner/repo#12".
const taskId =
  /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}#)[a-z0-9._-]{1,100}#[1-9]\d{0,9}$/;

export const issueId = (repository: string, number: number) =>
  repository.toLowerCase() + "#" + number;

export const partsOf = (id: string) => {
  const [repository, number] = id.split("#");
  return { repository, number };
};

const issueUrl = (id: string) => site + id.replace("#", "/issues/");

export function issueReferences(text: string): string[] {
  const urls =
    /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)\b/gi;
  const ids = Array.from(text.matchAll(urls), ([, repository, number]) =>
    issueId(repository, Number(number)),
  );
  return [...new Set(ids)].filter((id) => taskId.test(id));
}

const readers = "Everyone who can see the repository can read them";

const read = (id: string) => `Read GitHub issue ${issueUrl(id)} with gh.`;

const issuesOf = (repository: string) => site + repository + "/issues";

const isIn = (id: string, repository: string) =>
  partsOf(id).repository === repository.toLowerCase();

export const github: Service = {
  folder: "github",
  name: "GitHub",
  command: "gh",
  access: "Check gh auth status.",
  home: site,
  runs: (command) => command === "gh",
  tasks: {
    ...{ id: "githubIssues", label: "GitHub Issues", tracker: "github" },
    errors: "githubTasks",
    source: z.strictObject({ tracker: z.literal("github") }),
    toText: () => "github",
    fromText: () => ({ tracker: "github" }),
    owns: (id) => id.includes("#") && !id.includes(":"),
    isId: (id) => taskId.test(id),
    references: issueReferences,
    repositoryOf: (id) => partsOf(id).repository,
    keyOf: ({ repository }) => repository.toLowerCase(),
    holds: ({ id }, { repository }) => isIn(id, repository),
    closedByMerge: true,
    completes: {
      isComment(id, url) {
        const start = issueUrl(id) + "#issuecomment-";
        return (
          url.toLowerCase().startsWith(start.toLowerCase()) &&
          /^\d+$/.test(url.slice(start.length))
        );
      },
    },
    taken: {
      chosen: "The GitHub Issues of this project are already linked.",
      linked: "The GitHub Issues of this repository already have a workspace.",
    },
    words: {
      link: ({ repository }) => ({
        label: "GitHub Issues",
        url: issuesOf(repository),
      }),
      label: (id) => id,
      name: (id) => id,
      short: (id) => "#" + partsOf(id).number,
      noun: "issue",
      readers: readers + ".",
      shows: "The 200 latest open and 50 latest closed · " + readers,
      url: issueUrl,
      untitled: "GitHub issue",
    },
    prompts: {
      read,
      instruction: (id) =>
        `${read(id)}\nIf you open a pull request, put \`Fixes #${partsOf(id).number}\` in its description.`,
      partial:
        "The GitHub issues were not read completely, so tasks can be missing or old.",
      where: ({ repository }) =>
        `The tasks of this project are the GitHub issues at ${issuesOf(repository)}. Read them with gh`,
      create: (repository) =>
        `You may create or edit an issue in ${repository} with gh, but only after the owner said yes to it in this conversation. Show its title and its whole text first. A yes is for that issue and that text only. Follow the issue template of the project, if .github/ISSUE_TEMPLATE has one on the default branch.`,
      link: (id, repository) =>
        "Fixes " + (isIn(id, repository) ? "#" + partsOf(id).number : id),
    },
  },
};
