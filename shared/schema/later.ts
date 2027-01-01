import { z } from "zod";

// How long something waits for the owner, before the Chief of Staff decides or Ducky sends
// what it recommends. Only where the owner chose it. An older release drops it.
export const later = z.object({
  // When that happens.
  until: z.iso.datetime(),
  // The time was over, and the owner had not answered.
  passed: z.iso.datetime().optional(),
});

export type Later = z.infer<typeof later>;

// How long the owner has, before the Chief of Staff decides instead.
export const ownerHours = 4;

// What an agent reads before the recommendation. It never calls it the words of the owner.
export const lateLine = `The Chief of Staff recommends this, and the owner did not answer for ${ownerHours} hours:`;
