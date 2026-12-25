import { useEffect, useState } from "react";
import { z } from "zod";
import { type Activity } from "../../shared/schema/activity.ts";

const gap = 15 * 60 * 1000;

// A change is noticed up to a minute after it happens, then takes a refresh.
const settle = 2 * 60 * 1000;

const record = z.object({
  // The last time the owner used this page.
  last: z.number(),
  // The absence that the owner has not dismissed yet.
  from: z.number().optional(),
  until: z.number().optional(),
});

type Record = z.infer<typeof record>;

const name = "ducky.away";

function read(): Record | undefined {
  try {
    return record.parse(JSON.parse(localStorage.getItem(name) ?? ""));
  } catch {
    return;
  }
}

function write(value: Record) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
  } catch {
    // Without storage there is no absence to report.
  }
  return value;
}

export function returned(old: Record | undefined, now: number): Record {
  if (!old || now - old.last < gap) return { ...old, last: now };
  return { last: now, from: old.from ?? old.last, until: now + settle };
}

// The latest change of each item during the absence.
export function missed(activity: Activity[], { from, until }: Record) {
  if (from === undefined || until === undefined) return [];
  const items = new Set<string>();
  return activity.filter((a) => {
    const at = Date.parse(a.at);
    if (at < from || at > until || items.has(a.item)) return false;
    items.add(a.item);
    return true;
  });
}

export function useAway(demo: boolean) {
  const [value, setValue] = useState<Record>(() =>
    demo
      ? { last: 0, from: Date.now() - 3 * 3600000, until: Date.now() }
      : { last: 0 },
  );
  useEffect(() => {
    if (demo) return;
    const used = () => {
      if (document.visibilityState !== "visible") return;
      const old = read();
      const now = Date.now();
      // Writing on every key press would be wasteful.
      if (old && now - old.last < 10000) return setValue(old);
      setValue(write(returned(old, now)));
    };
    used();
    const names = ["pointerdown", "keydown", "focus", "visibilitychange"];
    for (const type of names) window.addEventListener(type, used, true);
    return () => {
      for (const type of names) window.removeEventListener(type, used, true);
    };
  }, [demo]);
  return {
    record: value,
    dismiss: () => {
      const seen = { last: Date.now() };
      setValue(demo ? seen : write(seen));
    },
  };
}
