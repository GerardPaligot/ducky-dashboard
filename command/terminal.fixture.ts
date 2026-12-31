import { spawn } from "node:child_process";
import { once } from "node:events";

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

// A command of Ducky in a real terminal, which `script` of Linux makes. It answers once.
export async function inTerminal(
  args: string[],
  env: NodeJS.ProcessEnv,
  answer = "yes",
) {
  const words = [process.execPath, "--import", "tsx", "command/index.ts"];
  const command = [...words, ...args].map(quoted).join(" ");
  const terminal = spawn("script", ["-qec", command, "/dev/null"], { env });
  let said = "";
  let isAnswered = false;
  const hear = (part: Buffer) => {
    said += part;
    if (isAnswered || !said.includes("Write yes to go on: ")) return;
    isAnswered = true;
    terminal.stdin.write(answer + "\n");
  };
  terminal.stdout.on("data", hear);
  terminal.stderr.on("data", hear);
  const [code] = await once(terminal, "close");
  return { code: code as number, said };
}
