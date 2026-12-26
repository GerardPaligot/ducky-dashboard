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
  "workflow-ready",
  "workflow-stopped",
];

const prAlerts: ActivityKind[] = [
  "pr-failed",
  "pr-conflicts",
  "pr-changes",
  "pr-requested",
];

export function messageFor(
  found: Found[],
  { agents, prs, titles }: NotificationChoices,
): Message | undefined {
  const wanted = [...(agents ? agentAlerts : []), ...(prs ? prAlerts : [])];
  const alerts = found.filter((f) => wanted.includes(f.kind));
  if (!alerts.length) return;
  if (alerts.length > 1)
    return {
      title: alerts.length + " updates in Ducky",
      body: [...new Set(alerts.map((f) => activityLabels[f.kind]))].join(" · "),
      path: "/#attention",
    };
  const [{ kind, item, title }] = alerts;
  const number = kind.startsWith("pr-") ? "PR #" + item.split("#")[1] : "";
  return {
    title: activityLabels[kind] + (number && " · " + number),
    body: titles ? title.slice(0, 200) : "Open Ducky to see it.",
    path: "/#open/" + encodeURIComponent(item),
  };
}
