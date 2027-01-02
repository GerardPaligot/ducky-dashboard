import { z } from "zod";

export const notificationChoices = z.strictObject({
  agents: z.boolean(),
  prs: z.boolean(),
  // Titles pass through Apple's or Google's servers, encrypted.
  titles: z.boolean(),
  // Tell this device again about what still waits. Absent means on, and in a request that
  // nothing changes.
  remind: z.boolean().optional(),
});

export type NotificationChoices = z.infer<typeof notificationChoices>;

// The words of the page.
export const notificationNames: Record<keyof NotificationChoices, string> = {
  agents: "Agents",
  remind: "Remind me",
  prs: "Pull requests",
  titles: "Show titles",
};

export const notificationSettings = z.object({
  key: z.string(),
  // Absent when this device receives nothing.
  choices: notificationChoices.optional(),
});
