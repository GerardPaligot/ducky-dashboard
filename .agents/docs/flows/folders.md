# Adding a project

The form is `browser/components/AddProject.tsx`, and `AddProjectChoices.tsx` for a folder that Ducky accepted.

1. `GET /api/folders` lists the main checkouts beside the known projects. Only this Mac gets it.
2. `GET /api/folder` examines one path and changes nothing. `examine` in `server/folders.ts` gives the real path, or a refusal that says what to do. A paired device gets the same refusal for each folder that no tool knows, so it cannot learn what exists.
3. `POST /api/projects` examines the folder again. `bindProject` in `server/bindings.ts` makes every check before the first change. Then it adds the folder to the missing tools, opens a workspace or creates a worktree, saves the link and enables the project.
4. After the commands, `register` reads the lists of the tools again. Only the lists decide what was added, because a tool can add a folder and still fail to answer. Nothing stores the progress, so a second try starts from these lists and asks only for what is missing.

What the tools do, checked with Paseo 0.22.1 and in the code of Orca:

- Paseo adds a link, a subfolder or a worktree as another project. Ducky always gives it the real path of the main checkout.
- `paseo project create` makes no workspace, and a link needs one. `openCheckout` opens the main checkout, unless a tool already lists it. Each call opens one more, so read the list first. It runs no setup command.
- Paseo names a workspace's project by its name only. A second project with the same name would hide the workspaces of both, so Ducky refuses it.
- `orca repo add` returns the known project for a path that it has. Orca always lists the main checkout.
