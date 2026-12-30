import { z } from "zod";
import { type Provider } from "../../shared/schema/tools.ts";
import { type Run } from "./run.ts";

const signedIn = z.object({ loggedIn: z.literal(true), email: z.string() });

// What the command of a tool says about its account on another computer.
const asks = new Map<string, [string, ...string[]]>([
  ["claude", ["claude", "auth", "status"]],
  ["codex", ["codex", "login", "status"]],
]);

export const canAsk = [...asks.keys()] as Provider[];

// The name of the account, or undefined when the command does not say it. Rejects without a
// sign-in.
export async function askAccount(run: Run, provider: Provider) {
  const argv = asks.get(provider);
  if (!argv) return;
  const { stderr, stdout } = await run({ argv, timeout: 10_000 });
  if (provider === "claude") return signedIn.parse(JSON.parse(stdout)).email;
  // Codex writes it as a sentence, such as "Logged in using ChatGPT".
  const [line] = (stdout.trim() || stderr.trim()).split("\n");
  return /^logged in /i.test(line) && line.length <= 80 ? line : undefined;
}
