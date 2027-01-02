// Every check of a request of a browser. The listener decides which rules apply, never a header.
import { timingSafeEqual } from "node:crypto";
import { type IncomingMessage } from "node:http";
import { tokenHeader, type From } from "../../shared/dashboard-headers.ts";

export const refuse = (status: number, error: string) => ({
  status,
  body: { error },
});

type Refusal = ReturnType<typeof refuse>;

// The __Host- prefix stops other sites on the same domain from setting it.
const deviceCookie = "__Host-ducky";

const deviceToken = ({ headers }: IncomingMessage) =>
  headers.cookie
    ?.split(/; */)
    .find((c) => c.startsWith(deviceCookie + "="))
    ?.slice(deviceCookie.length + 1);

// Browsers keep a cookie for 400 days at most. Each overview renews it.
export const signedIn = (token: string) =>
  `${deviceCookie}=${token}; Path=/; Max-Age=${400 * 86400}; Secure; HttpOnly; SameSite=Lax`;

export type Listener = {
  // Where this listener is, as the browser writes it.
  origin: string;
  // It is the one of the paired devices.
  isRemote: boolean;
};

// Who asks, for the service.
export type Asker = { from: From; device?: string };

const isSame = (given: unknown, token: string) => {
  const [a, b] = [Buffer.from(String(given)), Buffer.from(token)];
  return a.length === b.length && timingSafeEqual(a, b);
};

// A page of another site, or another name for this computer, gets nothing.
export function fromElsewhere(
  { headers }: IncomingMessage,
  origin: string,
): Refusal | undefined {
  if (
    headers.host !== new URL(origin).host ||
    (headers.origin && headers.origin !== origin) ||
    (headers["sec-fetch-site"] === "cross-site" &&
      headers["sec-fetch-mode"] !== "navigate")
  )
    return refuse(403, "Open Ducky at " + origin + ".");
}

export function askerOf(req: IncomingMessage, { isRemote }: Listener): Asker {
  if (!isRemote) return { from: "mac" };
  const device = deviceToken(req);
  // No header can have another character.
  return device && /^[\w.~+/=-]+$/.test(device)
    ? { from: "device", device }
    : { from: "newcomer" };
}

// A change needs the origin and the token that only our page can have. The service itself
// refuses a device that is not paired, so that one learns it first.
export function mayChange(
  { headers }: IncomingMessage,
  {
    from,
    isPairing,
    origin,
    token,
  }: { from: From; isPairing: boolean; origin: string; token: string },
): Refusal | undefined {
  if (from === "newcomer" && !isPairing) return;
  if (
    headers.origin !== origin ||
    (!isPairing && !isSame(headers[tokenHeader.toLowerCase()], token))
  )
    return refuse(403, "Refresh the dashboard and try again.");
}
