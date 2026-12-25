// Git folders of the sample Mac that no agent tool knows yet.
export const folders: { id: string; name: string; repository?: string }[] = [
  {
    id: "/Users/sample/projects/garden",
    name: "garden",
    repository: "example/garden",
  },
  // It is only on this Mac, so Ducky refuses it.
  { id: "/Users/sample/projects/scratch", name: "scratch" },
  {
    id: "/Users/sample/projects/weather",
    name: "weather",
    repository: "example/weather",
  },
];
