// One agent as the short list of its tool shows it, which reads nothing else.
export type Glance = {
  // The same ID as in the inventory, with its computer.
  id: string;
  state: "working" | "waits" | "rests" | "failed";
  // The same text as in the inventory.
  updatedAt: string;
};

export const glanceState = (status: string): Glance["state"] =>
  status === "running"
    ? "working"
    : status === "waiting"
      ? "waits"
      : status === "failed"
        ? "failed"
        : "rests";
