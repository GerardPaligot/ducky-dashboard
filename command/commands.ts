import { linkAnswer, relayKind } from "../shared/schema/relay.ts";
import { Failed, type Service } from "./service.ts";

type Command = {
  name: string;
  usage: string;
  about: string;
  example: string;
  // Whether it changes something in Ducky.
  changes: boolean;
  // Gives what to print. The service is only opened when it is used, and `join.ts` only
  // loaded then, because it needs much of the server.
  run(args: string[], service: () => Service): Promise<string>;
};

const clock = (time: string) =>
  new Date(time).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

export const commands: Command[] = [
  {
    name: "pair",
    usage: "ducky pair <use|run>",
    about:
      "Prints a link that pairs one computer: use for one that uses Ducky, run for one that runs its agents.",
    example: "ducky pair run",
    changes: true,
    async run(args, service) {
      const kind = relayKind.safeParse(args[0]);
      if (!kind.success || args.length !== 1)
        throw new Failed(
          2,
          "Say what the other computer does: ducky pair use, or ducky pair run.",
        );
      const { link, expiresAt } = await service().change(
        "/api/relay/link",
        { kind: kind.data },
        linkAnswer,
      );
      return `${link}\n\nIt works once, until ${clock(expiresAt)}. Who has it can pair in place of your computer, so send it in a private way, and never open it in a browser.`;
    },
  },
  {
    name: "join",
    usage: "ducky join [link]",
    about:
      "Lets the Ducky of a link run agents on this computer. Without the link, it asks for it, or installs the service of a paired computer again.",
    example: "ducky join",
    changes: true,
    async run(args) {
      const { join, partsHere } = await import("./join.ts");
      return join(args, partsHere());
    },
  },
  {
    name: "leave",
    usage: "ducky leave",
    about: "Ends what ducky join began on this computer.",
    example: "ducky leave",
    changes: true,
    async run(args) {
      const { leave, partsHere } = await import("./join.ts");
      return leave(args, partsHere());
    },
  },
];

export const help = () =>
  [
    "Commands of Ducky:",
    ...commands.map(
      ({ usage, about, example, changes }) =>
        `\n  ${usage}\n    ${about}${changes ? " It changes Ducky." : ""}\n    Example: ${example}`,
    ),
    "\n  ducky help\n    Prints this list.",
  ].join("\n");

export async function run(args: string[], service: () => Service) {
  const [name, ...rest] = args;
  if (name === undefined || name === "help") return help();
  const command = commands.find((c) => c.name === name);
  if (!command)
    throw new Failed(2, "There is no such command. ducky help lists them.");
  return command.run(rest, service);
}
