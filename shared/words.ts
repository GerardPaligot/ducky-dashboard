// What an installed Ducky says on a computer that is not a Mac. The code has the words of a
// Mac, and `said` changes them when it loads (`server/says.ts`) or is built (`vite.config.ts`).
// So the words of the owner never change, such as in the title of a task.

// In this order. A text can go on after the end of a line, also in JSX.
const replacements: [RegExp, string][] = [
  [
    /Your Mac waits for you to let Ducky read a folder\./g,
    "This folder does not answer.",
  ],
  [
    /Allow it on your Mac, in System Settings, Privacy & Security, Files and Folders(, where Ducky can have the name node)?\. Then try again\./g,
    "Check its permissions, then try again.",
  ],
  [/the\s+macOS\s+services/g, "the services of Ducky"],
  [/macOS did not start/g, "This computer did not start"],
  [/its Keychain access/g, "its sign-in"],
  [/~\/\.zshrc/g, "~/.bashrc, or ~/.zshrc with zsh"],
  [/\b(this|This)(\s+)Mac\b/g, "$1$2computer"],
  [/\b(your|Your|the|The)(\s+)Mac\b/g, "$1$2Ducky computer"],
  [/\bbusy(\s+)Mac\b/g, "busy$1computer"],
];

export const said = (text: string) =>
  replacements.reduce((now, [from, to]) => now.replace(from, to), text);
