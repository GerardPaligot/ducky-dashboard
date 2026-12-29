import { z } from "zod";
import { text } from "./basics.ts";

// What the owner has left at a service that counts their requests, as its last answers
// said it.
export const points = z.object({
  // "saving" and "reserve" keep points for the agents. "reached" refuses every request.
  level: z.enum(["normal", "saving", "reserve", "reached"]),
  // Both are absent until the service answered in this hour.
  left: z.number().optional(),
  limit: z.number().optional(),
  // When the points start again. Absent when the service does not say it.
  until: text.optional(),
  // About how many points Ducky used itself in this hour.
  used: z.number(),
});

export type Points = z.infer<typeof points>;

// `service` is its name.
export const pointsLeft = points.extend({ service: text });

export type PointsLeft = z.infer<typeof pointsLeft>;
