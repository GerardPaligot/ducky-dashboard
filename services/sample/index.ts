import { z } from "zod";
import type { Service } from "../contract.ts";

// A service that does not exist, for the tests. It has the roles tasks and code, and only
// what their contracts ask for. The list of the services never has it: a test adds it with
// `services/sample.fixture.ts`.

const site = "https://sample.test/";

// Its name is in front of a repository, such as "sample:owner/app", and of a task, such as
// "sample:owner/app/12".
const repositoryId = /^sample:[a-z0-9-]+\/[a-z0-9-]+$/i;
const taskId = /^sample:[a-z0-9-]+\/[a-z0-9-]+\/[1-9]\d{0,9}$/;
const changes =
  /https:\/\/sample\.test\/[a-z0-9-]+\/[a-z0-9-]+\/changes\/[1-9]\d*\b/gi;

const nameOf = (repository: string) => repository.slice("sample:".length);
const urlOf = (repository: string) => site + nameOf(repository);

export const partsOf = (id: string) => {
  const end = id.lastIndexOf("/");
  return { repository: id.slice(0, end), number: Number(id.slice(end + 1)) };
};

export const sample: Service = {
  folder: "sample",
  name: "Sample",
  command: "sample",
  access: "Check the sample.",
  runs: (command) => command === "sample",
  tasks: {
    ...{ id: "sampleTasks", label: "Sample tasks", tracker: "sample" },
    ...{ home: site, errors: "sampleTasks" },
    source: z.strictObject({ tracker: z.literal("sample") }),
    toText: () => "sample",
    fromText: () => ({ tracker: "sample" }),
    owns: (id) => id.startsWith("sample:"),
    isId: (id) => taskId.test(id),
    references: (text) => [
      ...new Set(
        Array.from(
          text.matchAll(
            /https:\/\/sample\.test\/([a-z0-9-]+\/[a-z0-9-]+)\/tasks\/([1-9]\d*)\b/gi,
          ),
          ([, name, number]) => `sample:${name.toLowerCase()}/${number}`,
        ),
      ),
    ],
    repositoryOf: (id) => partsOf(id).repository,
    keyOf: ({ repository }) => repository.toLowerCase(),
    holds: ({ id }, { repository }) =>
      partsOf(id).repository === repository.toLowerCase(),
    closedByMerge: true,
    taken: {
      chosen: "The sample tasks of this project are already linked.",
      linked: "The sample tasks of this repository already have a workspace.",
    },
    words: {
      link: ({ repository }) => ({
        label: "Sample tasks",
        url: urlOf(repository) + "/tasks",
      }),
      label: (id) => nameOf(id),
      name: (id) => nameOf(id),
      shows: "Every task",
      noun: "task",
      url: (id) => {
        const { number, repository } = partsOf(id);
        return `${urlOf(repository)}/tasks/${number}`;
      },
      untitled: "Sample task",
    },
    prompts: {
      read: (id) => `Read sample task ${nameOf(id)} with sample.`,
      instruction: (id) => `Read sample task ${nameOf(id)} with sample.`,
      partial: "The sample tasks were not read completely.",
      where: ({ repository }) =>
        `The tasks of this project are at ${urlOf(repository)}/tasks. Read them with sample`,
      link: (id) => "Ends " + nameOf(id),
      partOf: () => "",
    },
  },
  code: {
    ...{ id: "sample", errors: "sample", account: "sampleAccount", home: site },
    owns: (repository) => repository.startsWith("sample:"),
    isRepository: (repository) => repositoryId.test(repository),
    atRemote(address) {
      const name = address.match(
        /^git@sample\.test:([a-z0-9-]+\/[a-z0-9-]+)\.git$/i,
      )?.[1];
      return name && "sample:" + name;
    },
    ownerOf: (repository) => nameOf(repository).split("/")[0],
    url: urlOf,
    commitUrl: (repository, commit) => `${urlOf(repository)}/commits/${commit}`,
    fileUrl: (repository, path) => `${urlOf(repository)}/files/${path}`,
    pull: {
      url: (repository, number) => `${urlOf(repository)}/changes/${number}`,
      isUrl: (url) => url.match(changes)?.[0] === url,
      repositoryOf: (url) => {
        const name = url
          .match(/^https:\/\/sample\.test\/([^/]+\/[^/]+)\/changes\//i)?.[1]
          ?.toLowerCase();
        return name && "sample:" + name;
      },
      references: (text) => text.match(changes) ?? [],
      isIn: (text) => /sample\.test\/[\w-]+\/[\w-]+\/changes\//i.test(text),
      comment: (url, id) => `${url}#comment-${id}`,
      review: (url, id) => `${url}#review-${id}`,
    },
    guarded: ".sample/",
    commands: {
      account: "sample me",
      openFrom: (branch) => `add \`--from ${branch}\` to \`sample open\``,
      defaultBranch: (repository) => `sample branch ${nameOf(repository)}`,
      conflicts: { command: "sample change NUMBER", unknown: "unknown" },
      review: (repository = "", number, commit, body) =>
        `\`sample review ${nameOf(repository)} ${number} ${commit}\`: ${body}`,
      ownComments: (repository, account) =>
        `sample comments ${nameOf(repository)} --by ${account}`,
      personComments: (repository, account) =>
        `sample comments ${nameOf(repository)} --people --mark ${account}`,
      paginate: "Read every page.",
    },
  },
};
