import { z } from "zod";
import { text } from "./basics.ts";

// What the owner has left at GitHub, as its last answers said it.
export const githubUse = z.object({
  // "saving" and "reserve" keep points for the agents. "reached" refuses every request.
  level: z.enum(["normal", "saving", "reserve", "reached"]),
  // Both are absent until GitHub answered in this hour.
  left: z.number().optional(),
  limit: z.number().optional(),
  // When the points start again. Absent when GitHub does not say it.
  until: text.optional(),
  // About how many points Ducky used itself in this hour.
  used: z.number(),
});

export type GithubUse = z.infer<typeof githubUse>;
