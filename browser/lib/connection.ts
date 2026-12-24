// Ducky listens on 127.0.0.1 for the Mac and on a public address for paired devices.
export const remote = location.hostname !== "127.0.0.1";

export const demoMode = new URLSearchParams(location.search).has("demo");

export class Unpaired extends Error {}

// The gateway answers 503 when the Mac does not.
export class Unreachable extends Error {}

export async function save(
  path: string,
  csrf: string | undefined,
  value: unknown,
) {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Ducky-Token": csrf ?? "",
    },
    body: JSON.stringify(value),
  });
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      typeof body.error === "string"
        ? body.error
        : "Could not save your changes.",
      { cause: response.status },
    );
  return body;
}
