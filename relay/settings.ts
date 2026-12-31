import { isLong, messageLimit } from "./wire.ts";

export type Settings = {
  // The hashes of the keys that can use this relay.
  allow: ReadonlySet<string>;
  host: string;
  port: number;
  connections: number;
  callsOfEach: number;
  waitingBytes: number;
  bytesPerSecond: number;
};

// The error names the variable and never its value, because the log can be read by others.
export function readSettings(
  env: Record<string, string | undefined>,
): Settings {
  const whole = (
    name: string,
    usual: number,
    least: number,
    most = 2 ** 40,
  ) => {
    const text = env[name]?.trim();
    if (!text) return usual;
    const value = Number(text);
    if (!/^\d+$/.test(text) || value < least || value > most)
      throw Error(`${name} must be a whole number from ${least} to ${most}.`);
    return value;
  };
  const allow = new Set(
    (env.RELAY_ALLOW ?? "")
      .split(",")
      .map((address) => address.trim())
      .filter(Boolean),
  );
  if (!allow.size || ![...allow].every(isLong))
    throw Error(
      "RELAY_ALLOW must have the address of each Ducky that can use this relay, separated by commas. Settings of Ducky shows this line.",
    );
  return {
    allow,
    host: env.RELAY_HOST?.trim() || "127.0.0.1",
    port: whole("RELAY_PORT", 8080, 0, 65_535),
    // Each Ducky keeps one place, and a call takes two.
    connections: whole("RELAY_CONNECTIONS", 200, allow.size + 2, 100_000),
    callsOfEach: whole("RELAY_CALLS", 32, 1),
    waitingBytes: whole("RELAY_WAITING_BYTES", 1_048_576, messageLimit),
    bytesPerSecond: whole("RELAY_BYTES_PER_SECOND", 33_554_432, messageLimit),
  };
}
