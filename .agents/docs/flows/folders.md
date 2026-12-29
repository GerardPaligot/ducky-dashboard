# Adding a project

A project is in Ducky because its folder is in the table `selection`. The snapshot has exactly these projects in `sources`, also when no agent tool answers. Paseo and Orca still own their projects.

The form is `browser/panels/AddProject.tsx`.

1. `GET /api/folders` lists the folders of one folder. A paired device gets the same list as the Mac. `server/folders.ts` decides from the real path what can be shown: inside the home folder, not hidden, and not the `Library` of macOS. It gives the same refusal for a folder that is missing, hidden or outside, so nobody learns which one it is.
2. `GET /api/folder` examines the chosen folder and changes nothing. `examine` gives the real path of the main checkout, also for a folder inside a repository or a worktree, or a refusal that says what to do. A folder without a GitHub origin has no `repository` in the answer, and its project then has [no code service](alone.md). The Mac can choose any path. A paired device can choose only what the list can show, or a project that is already in Ducky.
   - `GET /api/folder/commenter` says which GitHub account posts there and who can read it. It uses the repository that the check just found, and examines the folder in the same way without one. A paired device never uses a check of the Mac. The form needs this before the folder is in Ducky, to choose if the project [follows My team](team.md) at first.
3. `POST /api/projects` examines the folder again. `bindProject` in `server/bindings.ts` makes every check before the first change. It also checks the app of **Crashes**, and the project gets its [services](services.md) from the form. Without an agent tool, the project has the main checkout and no tool gets the folder. Otherwise it adds the folder to the missing tools and, if there are tasks, opens a workspace or creates a worktree and saves the link. The project is in Ducky only at the end.
4. After the commands, `register` reads the lists of the tools again. Only the lists decide what was added, because a tool can add a folder and still fail to answer. Nothing stores the progress, so a second try starts from these lists and asks only for what is missing.
5. `POST /api/projects/remove` deletes the stars of the projects of the folder, then its row of `follows`, then the row of `selection`. The stars do not come back, and the project does not [follow My team](team.md) any more. The links, bots, workflow and history stay, and are back when the folder is added again.

macOS can wait for the owner before it lets Ducky read a folder such as Documents, and the read then holds a thread of Node. So a list never looks inside these folders only to find `.git`, the reads of one folder share one thread, and the caller stops waiting after some seconds.

What the tools do, checked with Paseo 0.22.1 and in the code of Orca:

- Paseo adds a link, a subfolder or a worktree as another project. Ducky always gives it the real path of the main checkout.
- `paseo project create` makes no workspace, and a link needs one. `openCheckout` opens the main checkout, unless a tool already lists it. Each call opens one more, so read the list first. It runs no setup command.
- Paseo names a workspace's project by its name only. A second project with the same name would hide the workspaces of both, so Ducky refuses it.
- `orca repo add` returns the known project for a path that it has. Orca always lists the main checkout.
