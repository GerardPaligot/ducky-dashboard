import { type Pretend } from "../server/computers/pretend.fixture.ts";
import { type Orchestrator } from "../server/orchestrators/index.ts";
import { type Home, type Tools } from "../server/sources/roles.ts";
import { type Read } from "../server/sources/run.ts";

// What the tests of a contract need to know of one service. `services/<folder>/cases.fixture.ts`
// has an entry for each role of the service. Every command here is false.
export interface Cases {
  agents?: AgentsCase;
  tasks?: TasksCase;
  code?: CodeCase;
}

// An open task that the owner wrote, in the list of a project.
export interface TasksCase {
  home: Home;
  id: string;
  // How a text links it.
  url: string;
  // The address that the task shows, when that is another one.
  page?: string;
  // No task has this ID.
  missing: string;
  read: Read;
  // What the service needs beside its command, new for each test.
  tools?: () => Partial<Tools>;
}

// An open pull request of the owner.
export interface CodeCase {
  // The address of `origin`.
  remote: string;
  repository: string;
  number: number;
  branch: string;
  head: string;
  read: Read;
}

type Run = (args: string[]) => Promise<unknown>;

// A tool with one project and an agent at rest there.
export interface AgentsCase {
  create(run: Run): Orchestrator;
  // The same on another computer, whose commands answer with `run`.
  createOn(there: Pretend, run: Run): Orchestrator;
  run: Run;
  root: string;
  agentId: string;
}
