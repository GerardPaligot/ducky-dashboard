import type { z } from "zod";
import type { DuckyProject } from "../shared/schema/projects.ts";
import type { Task, TaskSource } from "../shared/schema/tasks.ts";

// Only `import type` for the files of Ducky, here and in the `index.ts` of a service. Node keeps
// the other imports when it runs a script without a build, and the shared code imports these
// files. The only other imports are `zod` and `ways.ts`, which imports nothing.

// What Ducky can use a service for. Each role has one contract, and a service has an entry
// for each role that it does. This half is for the page and the server: words, IDs and
// addresses. `server/sources/roles.ts` has the half that runs commands.
export interface Service {
  // Its folder in `services/`.
  folder: string;
  // What the page and the log call it.
  name: string;
  // The command that asks it, as the owner knows it, and what to check when it fails.
  command: string;
  access: string;
  // What to say when the command is not there.
  missing?: string;
  // Whether this is the command of the service.
  runs(command: string): boolean;
  // The owner can choose another program that Ducky runs in place of the command, with the
  // skill that the agents then use. `ways.ts` says which one it is now.
  launcher?: {
    // What every installation used before this was a setting. The command starts with "~/".
    usual: { command: string; skill: string };
    // What the public command finds in its environment, and the one that signs it in.
    variables: { prefix: string; token: string };
  };
  // It is an app on this computer, so its failures say nothing about the network.
  tool?: true;
  // What its command finds in its environment.
  env?: Record<string, string>;
  // What to add to a command, so that the headers of the answer come before its body.
  headers?(args: string[]): string[] | undefined;
  // What its command writes when it fails, beside the usual words about a sign-in, a
  // refused access or the network.
  says?: {
    signedOut?: RegExp;
    denied?: RegExp;
    // It answered that something is not there, which is not a failure.
    absent?: RegExp;
  };
  agents?: AgentsWords;
  tasks?: TasksWords;
  code?: CodeWords;
}

// A project, for what depends on its list and on its repository.
type Home = Pick<DuckyProject, "repository" | "tasks">;

// An app on this computer that runs the agents. `server/orchestrators/index.ts` has its half
// that runs commands.
export interface AgentsWords {
  // Its ID, which is stored. Also the key of its failed reads in the snapshot.
  id: string;
  // What Ducky stored before it knew a second tool is from this one.
  first?: true;
  // It always shows the main checkout. Any other needs a workspace for it.
  listsCheckout?: true;
  // It can show a file of a worktree.
  opensFiles?: true;
  // A launch changes the account that it uses for the next agents, also for those that the
  // owner starts there by hand. So nobody knows the account of an agent that Ducky did not
  // send work to.
  activeAccount?: true;
  // An agent that has no chat there takes no message.
  onlyChats?: true;
  // The launch ID of an agent comes from the branch of its worktree, so every agent there
  // has the same one.
  launchFromBranch?: true;
  // Two projects with the same name hide the workspaces of both.
  uniqueNames?: true;
  // Ducky reaches it on another computer through a pairing that its app on this Mac made.
  paired?: true;
  // It removes a worktree that has submodules, which Git does not.
  removesSubmodules?: true;
  // How the address of an agent begins, for a tool that opens it from any device.
  link?: string;
  // The variables that only an agent of this tool has: the one with its ID, and another one. A
  // terminal of the owner in the tool must have neither. `terminal` is the one of every terminal,
  // for a tool that can open a terminal in place of a chat. It is no sign of an agent alone.
  caller: { id: string; sign: string; terminal?: string };
}

// The repository, its pull requests, their checks and comments, and the merge.
export interface CodeWords {
  // Its ID on the page.
  id: string;
  // It stands for no service: the work stays on this Mac.
  none?: true;
  // Where its site begins.
  home: string;
  // The keys of its failed reads in the snapshot. `account` is for not knowing who the
  // owner is there.
  errors: string;
  account: string;
  // The form of the names. A new service puts its own name in front, as in
  // "name:owner/repository", so that `owns` can tell. `isRepository` is strict.
  owns(repository: string): boolean;
  isRepository(repository: string): boolean;
  // The repository at an address of Git, such as the one of `origin`.
  atRemote(address: string): string | undefined;
  // The person or the organization that has a repository.
  ownerOf(repository: string): string;
  url(repository: string): string;
  commitUrl(repository: string, commit: string): string;
  // A file on the default branch.
  fileUrl(repository: string, path: string): string;
  // Addresses of pull requests. Each one ends with its number.
  pull: {
    url(repository: string, number: number | string): string;
    // Whether this is one, and nothing more.
    isUrl(url: string): boolean;
    // The repository of one, in lower case.
    repositoryOf(url: string): string | undefined;
    // Those in a text, and whether it has the start of one.
    references(text: string): string[];
    isIn(text: string): boolean;
    // Where a comment on a line and a review are.
    comment(url: string, id: number | string): string;
    review(url: string, id: number | string): string;
  };
  // Only the owner merges a change in this folder, because it decides what CI does.
  guarded: string;
  // The branches that it publishes itself, so no work has their name.
  published?: string[];
  // Commands of `Service.command` for the prompts of the agents.
  commands: {
    // Prints the account of the owner.
    account: string;
    // How to open a pull request from this branch, for the middle of a sentence.
    openFrom(branch: string): string;
    // Prints the name of the default branch.
    defaultBranch(repository: string): string;
    // Prints the last commit of a pull request and whether it has conflicts, and what it
    // prints while the service does not know.
    conflicts: { command: string; unknown: string };
    // Sends a review with all its comments, and what it needs. `body` says what its text
    // may hold.
    review(
      repository: string | undefined,
      number: number | undefined,
      commit: string | undefined,
      body: string,
    ): string;
    // Reads the comments of a pull request that the account wrote and that end with 🤖.
    ownComments(repository: string, account: string): string;
    // Reads those that a person wrote: no bot, and none that ends with 🤖. It says which
    // ones are from the account.
    personComments(repository: string, account: string): string;
    // How to read a long list to its end.
    paginate: string;
  };
}

export interface TasksWords {
  // What the page calls the service of this role, and its ID there.
  id: string;
  label: string;
  // It stands for no list: the owner writes the goal of each piece of work in Ducky.
  own?: true;
  // Where its site begins.
  home: string;
  // The key of its failed reads in the snapshot, and their name in the menu.
  errors: string;
  // The name of the service in a project, which is stored.
  tracker: string;
  // The lists that a project can have.
  source: z.ZodType<TaskSource>;
  // The stored form of a list. It begins with `tracker`, and a colon separates its parts.
  toText(source: TaskSource): string;
  fromText(parts: string[]): unknown;
  // The form of the IDs. A new service puts its name in front of its IDs, as in
  // "name:123", so that `owns` can tell. `isId` is strict, and is for data from outside.
  owns(id: string): boolean;
  isId(id: string): boolean;
  // The tasks that a text links, by the addresses of the service.
  references(text: string): string[];
  // The repository that an ID names. Only when the list of a project is the one of its
  // repository, so that the project also has every pull request there.
  repositoryOf?(id: string): string;
  idIn?(repository: string, number: number): string;
  // The key of a list. Projects with the same list have the same key.
  keyOf(home: Home): string;
  // Whether the list of a project has this task.
  holds(task: Task, home: Home): boolean;
  // An agent tool that stores labels links an agent to its task with this one.
  agentLabel?: string;
  // Whether the list is what is below this task.
  isParent?(source: TaskSource, taskId?: string): boolean;
  // A merge closes the task that its pull request names.
  closedByMerge?: true;
  // Ducky can complete a task there, with a comment.
  completes?: {
    // Whether this is the address of a comment on the task.
    isComment(taskId: string, url: string): boolean;
  };
  // Nothing of a task may leave the service, such as in a pull request. One task can also
  // hide its whole list.
  private?: {
    // Its site, as a prompt names it.
    site: string;
    link: RegExp;
    id: RegExp;
  };
  // The owner chooses a list by its name or its address.
  lists?: {
    // The name of the field.
    label: string;
    hint: string;
    placeholder: string;
    // What to enter instead of a text that no search can have.
    invalidQuery: string;
    // What to choose, such as "an Asana project or parent task".
    what: string;
    invalid: string;
    unknown: string;
    kinds: Record<string, string>;
    // The name of the choice between the places that an account has, when it has several.
    places?: string;
  };
  // The owner gives the commands that read this list. Only the page of this computer changes
  // them.
  commands?: {
    // What the form calls the list, and what to know before.
    label: string;
    hint: string;
    // One line of the output, as an example.
    line: string;
    // What the owner can paste to a bot that writes the commands.
    forBot: string;
    // What the owner confirms.
    rights: string;
  };
  // The list is read this often at most, in seconds, whoever asks.
  readEvery?: number;
  // For a list that another project of the folder has already, in the form and at the end.
  taken: { chosen: string; linked: string };
  words: {
    // `create` is where the owner writes a new one.
    link(home: Home): { label: string; url: string; create?: string };
    // Short names of a task, with and without its title.
    label(id: string): string;
    name(id: string): string;
    // What its list shows on the page of a project.
    shows: string;
    // Who can read its tasks, for a list that the owner does not choose.
    readers?: string;
    // What one of its tasks is, such as "issue".
    noun: string;
    // Its address, when the ID says it.
    url?(id: string): string;
    // The start of the name of an agent. Absent when that needs the title.
    short?(id: string): string;
    untitled: string;
  };
  prompts: {
    read(id: string): string;
    instruction(id: string): string;
    // What the lead of a project hears when the list lacks something.
    partial: string;
    // Where a conversation finds the tasks of the project.
    where(home: Home): string;
    // What a conversation may do when the owner lets it create tasks.
    create?(repository: string): string;
    // The line of a pull request that links the task.
    link(id: string, repository: string): string;
    // The same for a part of the task, which never closes it. Empty when nothing there may
    // name the task.
    partOf(id: string, repository: string): string;
  };
}
