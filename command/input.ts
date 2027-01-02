// What the standard input gives to a command.
import { type Own } from "./commands.ts";
import { Failed } from "./service.ts";

// One byte more than Ducky takes says that it is too long.
const longestInput = 1_048_576;

export async function readInput(tools: Own) {
  const bytes = await tools.input(longestInput);
  if (bytes.length > longestInput)
    throw new Failed(2, "The standard input is too long for Ducky.");
  return bytes;
}

export const notJson =
  "The standard input is not JSON, so correct it and send it again.";

// The fields of an action that no word of a command gives.
export async function readFields(tools: Own): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = JSON.parse((await readInput(tools)).toString("utf8"));
  } catch (error) {
    throw error instanceof Failed ? error : new Failed(2, notJson);
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Failed(2, "Give a JSON object, with a name for each value.");
  return value as Record<string, unknown>;
}
