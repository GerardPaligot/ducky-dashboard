import { folder } from "../testing/folder.ts";
import { memory } from "./repositories.fixture.ts";

// The folder of a project with its origin, on main.
export function checkout(name: string) {
  const root = folder(name);
  memory.init(root, `git@github.com:example/${name}.git`);
  memory.setRef(root, "refs/remotes/origin/main", memory.commit(root, "base"));
  memory.setDefault(root, "main");
  return root;
}
