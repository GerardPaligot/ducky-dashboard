import { z } from "zod";
import { text } from "./basics.ts";

// The GitHub account that posts comments, and who can read them.
export const commenter = z.strictObject({
  account: text.regex(/^[a-zA-Z0-9_-]{1,64}$/),
  audience: z.enum(["public", "internal", "private"]),
});

export type Commenter = z.infer<typeof commenter>;
