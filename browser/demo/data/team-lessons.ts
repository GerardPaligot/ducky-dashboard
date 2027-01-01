import { type TeamLesson } from "../../../shared/schema/team-lessons.ts";
import { teamId } from "../../../shared/schema/team.ts";
import { ownerKey } from "../../../shared/team-lessons.ts";
import { ago, days, owner } from "./basics.ts";

const poems = { projectId: "poems", repository: owner + "/poems" };
const songs = { projectId: "songs", repository: "example/songs" };

// The followed rules behind the lessons, with their words of now.
export const words: Record<string, string> = {
  "empty-poem":
    "Open a poem without a title before you finish a change of its page.",
  "empty-song": "Play a song without words before you finish the player.",
  "read-poem": "Say which poems you did not open when you checked the page.",
  "read-song": "List the songs that nobody played after a change.",
};

const learned = {
  ...{ team: teamId, personal: true },
  owner: ownerKey(poems.repository, owner),
};

// What Builder has already.
export const accepted: TeamLesson = {
  ...{ ...learned, id: "lesson-unchecked", state: "accepted", at: days(9) },
  text: "Say in your answer what you did not check.",
  sources: [
    { ...poems, rule: "read-poem" },
    { ...songs, rule: "read-song" },
  ],
};

export const lessons: TeamLesson[] = [
  {
    ...{ ...learned, id: "lesson-empty", state: "proposed", at: ago(35) },
    text: "Before you finish a change, try it once with an empty field.",
    sources: [
      { ...poems, rule: "empty-poem" },
      { ...songs, rule: "empty-song" },
    ],
  },
  accepted,
];
