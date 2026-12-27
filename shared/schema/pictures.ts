// What a bot can look like.
export const pictures = [
  "bird",
  "bot",
  "bug",
  "cat",
  "dog",
  "duck",
  "fish",
  "panda",
  "rabbit",
  "rat",
  "shell",
  "shrimp",
  "snail",
  "squirrel",
  "turtle",
  "worm",
] as const;

export type Picture = (typeof pictures)[number];
