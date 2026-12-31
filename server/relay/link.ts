import { isLong, isShort } from "../../relay/wire.ts";
import { relayUrl } from "../../shared/schema/relay.ts";

// What a computer needs to pair. The last three are after the `#`.
export type LinkParts = {
  // The origin of the relay.
  url: string;
  address: string;
  door: string;
  id: string;
  secret: string;
};

export class WrongLink extends Error {
  constructor() {
    super("This is not a whole link of ducky pair. Copy all of it.");
  }
}

// It never begins with https://, because a dishonest relay could answer with a page whose
// script reads what is after the `#`.
export const linkOf = ({ url, address, door, id, secret }: LinkParts) =>
  `ducky://${new URL(url).host}/${address}#${door}.${id}.${secret}`;

export function partsOf(link: string): LinkParts {
  const found = /^ducky:\/\/([^/#?@\s]+)\/([^/#?]+)#([^.]+)\.([^.]+)\.([^.]+)$/;
  const [, host, address, door, id, secret] = found.exec(link.trim()) ?? [];
  const isLocal = host?.replace(/:\d+$/, "") === "127.0.0.1";
  const url = `${isLocal ? "http" : "https"}://${host}`;
  if (
    !relayUrl.safeParse(url).success ||
    !isLong(address) ||
    !isShort(door) ||
    !isShort(id) ||
    !isLong(secret)
  )
    throw new WrongLink();
  return { url, address, door, id, secret };
}
