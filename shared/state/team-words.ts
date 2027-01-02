// What a team and the projects that follow it give each other, in the words of the owner.
import { counted } from "./stage-line.ts";

// What a question about a team says of each answer.
export const teamWords = {
  leftOut: "The other projects keep this bot, and this one goes without it.",
  madeOwn: (thing: string, team: string) =>
    `The ${thing} is then this project's own. A change of ${team} does not change it any more, until you choose Use ${team} again.`,
  changed:
    "This is different from what you saw, so nothing was changed yet. Check it again.",
  offers: (only: boolean) =>
    only
      ? "Use your usual bots and workflow, and get each later change of them:"
      : "Use the bots and the workflow of one of your teams, and get each later change of them:",
};

// What changes in a project that follows a team.
export const followWords = {
  gets: (team: string, several: boolean) =>
    `${several ? "These projects get" : "This project gets"} the bots and the workflow of ${team}. Each later change of ${team} then changes ${several ? "them" : "it"} too. A bot that becomes one of ${team} keeps its history, its costs and its conversations.`,
  sharedBots: "These projects share their bots, so they get the same team.",
  readByOthers: "The bots can post reviews that other people read.",
  keptBots: "They stay as they are, with their workflow.",
};

// What a new team, or one that gets the bots of a project, has after that.
export const copyWords = {
  asTeam: (team: string, project: string, follows: boolean) =>
    `${team} gets these bots and their workflow. Remove from the instructions what fits only this project. ${project} does not change${
      follows ? "." : `, and does not follow ${team} before you choose it.`
    }`,
  replaces: (team: string, bots: string[]) =>
    `${team} already has bots. These ones replace them: ${new Intl.ListFormat("en").format(bots)}.`,
  ofTeam:
    "The new team gets its bots, its workflow and who answers a blocked agent. After that, the two teams change separately.",
  ofBot: (bot: string) =>
    `The copy gets the picture, the instructions and the rights of ${bot}, but not the conditions of when it reviews. A later change of one does not change the other.`,
};

// What goes away with a team, and what the projects keep.
export const removeWords = {
  followed: (team: string, projects: number) =>
    projects === 1
      ? `This project follows ${team}. Give it another team, or stop following, before you delete the team.`
      : `These projects follow ${team}. Give them another team, or stop following, before you delete the team.`,
  kept: "a project keeps the bots and the workflow that it has now.",
  answers:
    "You then answer its blocked agents, unless you chose something else there.",
  gone: (bots: number) =>
    `No project follows it. ${
      bots
        ? `Its ${counted(bots, "bot")} and its workflow go away.`
        : "Its workflow goes away."
    } No project changes.`,
};
