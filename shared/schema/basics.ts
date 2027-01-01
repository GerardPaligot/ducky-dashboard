import { z } from "zod";

export const text = z.string();

export const resourceId = text
  .min(1)
  .max(2048)
  .regex(/^[^\x00-\x1f]+$/u);

export const id = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,120}$/);

// The ID of a pairing through the relay.
export const pairingId = text.regex(/^[\w-]{22}$/);

export const commitId = text.regex(/^[a-f0-9]{40}$/);

// No control and no invisible character, such as one that turns the direction of the text.
// Only an emoji can join two of its parts.
export const visible = String.raw`(?:[^\p{Cc}\p{Cf}\u2028\u2029]|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic}))`;

// The longest text of a report, on one line.
export const lineLimit = 300;

export const oneLineOf = (longest: number) =>
  text
    .trim()
    .min(1)
    .max(longest)
    .regex(
      RegExp(`^${visible}*$`, "u"),
      "Use one line without control or invisible characters.",
    );
