import { generateVAPIDKeys, sendNotification } from "web-push";
import { z } from "zod";
import { activityLabels } from "../shared/attention.ts";
import { type ActivityKind } from "../shared/schema/activity.ts";
import { type NotificationChoices } from "../shared/schema/notifications.ts";
import { type Found } from "./activity.ts";

// A paired device names this address, so accept only the browsers' own services.
const services =
  /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[\w-]+\.)+push\.apple\.com|(?:[\w-]+\.)+notify\.windows\.com)$/;

export const subscription = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine((url) => {
      const { hostname, port } = new URL(url);
      return services.test(hostname) && !port;
    }),
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{80,100}=*$/),
    auth: z.string().regex(/^[\w-]{20,30}=*$/),
  }),
});

export type Subscription = z.infer<typeof subscription>;

export type Keys = { publicKey: string; privateKey: string };

export type Message = { title: string; body: string; path: string };

export const createKeys = (): Keys => generateVAPIDKeys();

// Resolves to false when the browser has dropped the subscription.
export type Send = (
  to: Subscription,
  message: Message,
  keys: Keys,
  subject: string,
) => Promise<boolean>;

export const sendPush: Send = async (to, message, keys, subject) => {
  try {
    await sendNotification(to, JSON.stringify(message), {
      vapidDetails: { subject, ...keys },
      TTL: 4 * 3600,
      timeout: 10000,
    });
    return true;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return false;
    throw error;
  }
};

const agentAlerts: ActivityKind[] = [
  "agent-failed",
  "agent-waiting",
  "agent-finished",
  "design-ready",
  "plan-started",
  "plan-attention",
  "project-missing",
  "quota-waiting",
  "result-ready",
  "roadmap-attention",
  "roadmap-proposed",
  "split-attention",
  "split-proposed",
  "task-completed",
  "tool-missing",
  "workflow-asks",
  "workflow-merged",
  "workflow-ready",
  "workflow-stopped",
];

// With the checks of the default branch, which a merge changes.
const prAlerts: ActivityKind[] = [
  "main-broken",
  "main-untested",
  "main-passed",
  "pr-failed",
  "pr-conflicts",
  "pr-changes",
  "pr-requested",
];

// What an update that went back to the previous version left to the owner.
export type WentBack = {
  // The items of the workflows that the restore stopped.
  stopped: string[];
  // Ducky paused the planned starts.
  paused: boolean;
};

export function messageFor(
  found: Found[],
  { agents, prs, titles }: NotificationChoices,
  // Every device hears about it, and only once.
  back?: WentBack,
): Message | undefined {
  const wanted = [...(agents ? agentAlerts : []), ...(prs ? prAlerts : [])];
  const alerts = found.filter(
    (f) => wanted.includes(f.kind) && !back?.stopped.includes(f.item),
  );
  const labels = [...new Set(alerts.map((f) => activityLabels[f.kind]))];
  if (back) {
    const { length } = back.stopped;
    return {
      title: "The update of Ducky failed",
      body: [
        "The restart failed. The previous version is live again.",
        length
          ? `${length} ${length === 1 ? "task needs" : "tasks need"} you.`
          : back.paused && "Planned starts are paused.",
        labels.length > 0 && `Also: ${labels.join(" · ")}.`,
      ]
        .filter(Boolean)
        .join(" "),
      path:
        length || alerts.length
          ? "/#overview"
          : back.paused
            ? "/#agents"
            : "/#updates",
    };
  }
  if (!alerts.length) return;
  if (alerts.length > 1)
    return {
      title: alerts.length + " updates in Ducky",
      body: labels.join(" · "),
      path: "/#overview",
    };
  const [{ kind, item, title, detail }] = alerts;
  // Why Ducky merged or completed something is all worth reading. A push service takes 4 KB at most.
  const limit = ["task-completed", "workflow-merged"].includes(kind)
    ? 1000
    : 200;
  const text = [title, detail].filter(Boolean).join(" · ");
  const number = kind.startsWith("pr-") ? "PR #" + item.split("#")[1] : "";
  return {
    title: activityLabels[kind] + (number && " · " + number),
    body: titles
      ? text.length > limit
        ? text.slice(0, limit - 1) + "…"
        : text
      : "Open Ducky to see it.",
    path: "/#open/" + encodeURIComponent(item),
  };
}
