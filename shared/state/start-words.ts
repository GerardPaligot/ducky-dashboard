// What Ducky does with a new agent, a message or a conversation, in the words of the owner.
import { codeName, toolNames } from "../../services/index.ts";

// Where a new agent works. `base` is where its branch starts, if it is not the one of a pull
// request.
export const startPlace = ({
  base,
  challenges,
  designs,
}: {
  base?: string;
  // It gives a second opinion on a design.
  challenges: boolean;
  // Its designer goes first.
  designs: boolean;
}) =>
  challenges
    ? "It works in the worktree of the design."
    : `New isolated worktree${base === undefined ? "" : " from " + base}${designs ? ", for the design and then for the code" : ""}.`;

export const unplannable = (use: string) =>
  `“${use}” can push, so it cannot be planned. It only starts when you start it.`;

export const needsPull = "This work needs a pull request.";

export const reviewsHere = () =>
  `The bots of this task review in Ducky. This review also writes there, and nothing on ${codeName()}.`;

// What a permission to publish does.
export const publishWords = {
  asks: "The agent receives this message. Ducky itself changes nothing.",
  noTask:
    "Ducky does not know the task of this work, so the pull request will not link one.",
  isPart:
    "This is a part of a bigger task, so the pull request does not link that task.",
};

// What the agent may do with the comments of the robots.
export const fixerRights = () =>
  `It can push to this pull request, answer the robot comments and resolve them, with your ${codeName()} account. It never answers a person.`;

// Who sends the comments of a pull request, when the owner cannot.
export const commentsWait = {
  reviewing: "A review is still running. You can send them when it ends.",
  fixing:
    "An agent is already fixing this pull request. You can send them when it ends.",
  followed: "The workflow of its task sends them.",
};

export const chatWords = {
  about: () =>
    `One conversation with an AI teammate, for ideas and questions that are not about a single task. It stays in ${toolNames("or")}, and this button opens it.`,
  deleted:
    "This teammate was deleted, so you can only unlink its conversation.",
  otherKind:
    "This bot is of another kind now, so you can only unlink its conversation.",
  assistant: () =>
    `This starts a conversation with your Assistant. You answer its questions there, in ${toolNames("or")}.`,
  place:
    "It works in the main folder of the project, without a new worktree or branch. Its prompt says to change nothing there, but Ducky cannot block an edit.",
  lead: "Ducky gives it an address and a key, only to read the state of this project and to propose a plan. The prompt preview shows where they go.",
  empty: "Without one, the teammate says that it is ready, and waits.",
  named:
    "In Ducky, the conversation gets the name and the picture of the teammate. It keeps its model and its account.",
  linked:
    "Ducky sends no message to a conversation when you link it. The rules below were not given to it. Copy them, then send them there yourself.",
  unlinked: "In Ducky, it becomes an agent like the others.",
};
