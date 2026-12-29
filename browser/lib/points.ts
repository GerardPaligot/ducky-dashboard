import { type PointsLeft } from "../../shared/schema/points.ts";

export const clock = (date: string) =>
  new Date(date).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

// For a limit that is reached.
export const againAt = ({ service, until }: PointsLeft) =>
  until
    ? `Ducky can ask ${service} again at ${clock(until)}.`
    : `${service} does not say when it ends, so Ducky tries again by itself.`;
