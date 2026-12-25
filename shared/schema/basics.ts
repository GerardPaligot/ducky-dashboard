import { z } from "zod";

export const text = z.string();

export const resourceId = text
  .min(1)
  .max(2048)
  .regex(/^[^\x00-\x1f]+$/u);

export const id = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,120}$/);

export const commitId = text.regex(/^[a-f0-9]{40}$/);
