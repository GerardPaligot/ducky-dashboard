// What a test of a bot with the known bugs of its project shows, in the words of the owner.
export const bugTestWords = {
  stillWorking: (agents: number) =>
    agents === 1
      ? "One of its agents goes on until it ends. Ducky ignores its answer."
      : `${agents} of its agents go on until they end. Ducky ignores their answers.`,
  old: "The bot changed since, so this result is old.",
  unread: (bugs: number) =>
    bugs === 1
      ? "One known bug does not count, because nobody can read its comment any more."
      : `${bugs} known bugs do not count, because nobody can read their comments any more.`,
  compare:
    "These bugs come from all the bots of the project. Compare the versions, not this bot with another one.",
  replaced:
    "The bot is not the one of this test any more. Test the change again before you save it.",
};
