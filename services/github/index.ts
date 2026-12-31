import { z } from "zod";
import { type Standing } from "../../shared/schema/outside.ts";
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

// Another repository needs the whole name.
const shortIn = (id: string, repository: string) =>
  isIn(id, repository) ? "#" + partsOf(id).number : id;

const isPull = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/;

const pulls = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\b/gi;

// Who can write in the repository, as GitHub says for a comment. Everybody else can comment on
// a public one.
export const trustedRoles = ["OWNER", "MEMBER", "COLLABORATOR"];

// What GitHub says about an author, in the words of Ducky. `me` is the account of the owner,
// when it is known.
export function standingOf(
  {
    association,
    author,
  }: {
    association?: string | null;
    author?: { login: string; type: string } | null;
  },
  me?: string,
): Standing {
  if (!author) return "unknown";
  if (author.login.toLowerCase() === me?.toLowerCase()) return "owner";
  if (author.type === "Bot") return "bot";
  if (!association) return "unknown";
  return trustedRoles.includes(association) ? "team" : "stranger";
}

// Whether everybody can write there. Undefined when GitHub did not say it.
export const isOpenTo = (visibility?: string | null) =>
  visibility === "PUBLIC"
    ? true
    : visibility === "PRIVATE" || visibility === "INTERNAL"
      ? false
      : undefined;

export const isRepository = (repository: string) =>
  /^[a-z0-9][a-z0-9-]*\/[\w.-]+$/i.test(repository) &&
  !/\/\.{1,2}$/.test(repository);

export const pullUrl = (repository: string, number: number | string) =>
  `${site}${repository}/pull/${number}`;

export const github: Service = {
  folder: "github",
  name: "GitHub",
  command: "gh",
  access: "Check gh auth status.",
  runs: (command) => command === "gh",
  env: { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
  headers: ([first]) => (first === "api" ? ["--include"] : undefined),
  says: {
    signedOut: /gh auth login/i,
    denied: /could not resolve to a repository|SAML/i,
    absent: /could not resolve to an? (?!repository)|has disabled issues/i,
  },
  code: {
    home: site,
    ...{ id: "github", errors: "github", account: "githubAccount" },
    owns: (repository) => !repository.includes(":"),
    isRepository,
    atRemote: (address) =>
      address.match(
        /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i,
      )?.[1],
    ownerOf: (repository) => repository.split("/")[0],
    url: (repository) => site + repository,
    commitUrl: (repository, commit) => `${site}${repository}/commit/${commit}`,
    fileUrl: (repository, path) => `${site}${repository}/blob/HEAD/${path}`,
    pull: {
      url: pullUrl,
      isUrl: (url) => isPull.test(url),
      repositoryOf: (url) =>
        url
          .match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\//i)?.[1]
          ?.toLowerCase(),
      references: (text) => text.match(pulls) ?? [],
      isIn: (text) => /github\.com\/[\w.-]+\/[\w.-]+\/pull\//i.test(text),
      comment: (url, id) => `${url}#discussion_r${id}`,
      review: (url, id) => `${url}#pullrequestreview-${id}`,
    },
    guarded: ".github/",
    published: ["gh-pages"],
    commands: {
      account: "gh api user --jq .login",
      openFrom: (branch) => `add \`--head ${branch}\` to \`gh pr create\``,
      defaultBranch: (repository) =>
        `gh repo view ${repository} --json defaultBranchRef`,
      conflicts: {
        command: "gh pr view NUMBER --json headRefOid,mergeable",
        unknown: "UNKNOWN",
      },
      review: (repository, number, commit, body) =>
        `\`gh api --method POST repos/${repository}/pulls/${number}/reviews --input -\`: commit_id ${commit}, event COMMENT, the comments with path, line, side and body, and ${body}`,
      ownComments: (repository, account) =>
        `gh api --paginate "repos/${repository}/pulls/<number>/comments?per_page=100" --jq '.[] | select(.user.login == "${account}" and (.body | test("🤖\\\\s*\\\\z"))) | {id, answerTo: .in_reply_to_id, path, line, body}'`,
      personComments: (repository, account) =>
        `gh api --paginate "repos/${repository}/pulls/<number>/comments?per_page=100" --jq '.[] | select(.user != null and .user.type != "Bot" and (.author_association | IN(${trustedRoles.map((r) => `"${r}"`).join(", ")})) and (.body | test("🤖\\\\s*\\\\z") | not)) | {comment: .id, pull: <number>, byTheOwner: (.user.login == "${account}"), path, line, body}'`,
      paginate: "Paginate gh api and GraphQL as needed.",
    },
  },
  tasks: {
    ...{ id: "githubIssues", label: "GitHub Issues", tracker: "github" },
    home: site,
    errors: "githubTasks",
    source: z.strictObject({ tracker: z.literal("github") }),
    toText: () => "github",
    fromText: () => ({ tracker: "github" }),
    owns: (id) => id.includes("#") && !id.includes(":"),
    isId: (id) => taskId.test(id),
    references: issueReferences,
    repositoryOf: (id) => partsOf(id).repository,
    idIn: issueId,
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
        create: issuesOf(repository) + "/new",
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
      link: (id, repository) => "Fixes " + shortIn(id, repository),
      partOf: (id, repository) => "Part of " + shortIn(id, repository),
    },
  },
};
