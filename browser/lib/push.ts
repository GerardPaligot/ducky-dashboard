import { demoMode } from "./connection.ts";

const bytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.codePointAt(0)!,
  );

const current = async () =>
  (await navigator.serviceWorker.getRegistration())?.pushManager
    .getSubscription()
    .then((s) => s ?? undefined);

async function subscribe(key: string) {
  // Safari asks only when this comes first after the click.
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error(
      "Notifications are blocked. Allow them for Ducky in this device's settings.",
    );
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription =
    (await pushManager.getSubscription()) ??
    (await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes(key),
    }));
  return {
    endpoint: subscription.endpoint,
    keys: subscription.toJSON().keys,
  };
}

// What the browser itself does for the notifications. The demo must not ask it for anything.
export const browser = demoMode
  ? {
      receives: async () => true,
      subscribe: async () => undefined,
      unsubscribe: async () => {},
    }
  : {
      receives: async () => !!(await current()),
      subscribe,
      unsubscribe: async () => void (await (await current())?.unsubscribe()),
    };
