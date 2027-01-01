import { spawn } from "node:child_process";
import { once } from "node:events";

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

// A command of Ducky in a real terminal, which `script` of Linux makes. It answers each
// question once.
export async function inTerminal(
  args: string[],
  env: NodeJS.ProcessEnv,
  answer = "yes",
  link = "",
) {
  const words = [
    process.execPath,
    "--import",
    "tsx",
    "command/alone.fixture.ts",
  ];
  const command = [...words, ...args].map(quoted).join(" ");
  const terminal = spawn("script", ["-qec", command, "/dev/null"], { env });
  let said = "";
  const answers = new Map([
    ["Paste the link of ducky pair run: ", link],
    ["Write yes to go on: ", answer],
  ]);
  const hear = (part: Buffer) => {
    said += part;
    for (const [question, text] of answers) {
      if (!said.includes(question)) continue;
      answers.delete(question);
      terminal.stdin.write(text + "\n");
    }
  };
  terminal.stdout.on("data", hear);
  terminal.stderr.on("data", hear);
  const [code] = await once(terminal, "close");
  return { code: code as number, said };
}
