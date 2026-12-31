# Ducky

**Ducky gives your task to a team of bots that takes it from design to merge, and you decide how much they do alone.**

![A task in Ducky. The code, the pull request, the review and the final check are done, and the merge waits for you. Below, a list of plants before and after the change.](docs/images/task.png)

_Developers explain their code to a rubber duck. This one has a team._

## How it is different

Without Ducky, you ask one agent for the code and another one for a review. Then you copy the findings, wait, and ask again. Ducky gives each bot one job, and starts the next one when it is time. The bots are agents of Claude Code or Codex, in Orca or Paseo. Tasks come from GitHub Issues, from Asana, from your own list with a command of yours, or from what you write.

**You see each step.** For example, the task is to sort a list of plants by room:

1. An Architect writes a short design, and you approve it.
2. An Implementer writes the code and opens a pull request.
3. A Reviewer and a Tester look at the same commit. One finds a problem with a plant that has no room.
4. The Implementer gets the findings in one message. It fixes each one, or says why not.
5. The Chief of Staff compares the result with the task, the comments and CI.
6. You look at the page before and after the change, and merge.

**You choose the steps, and which ones need you.** The Chief of Staff can approve a design or a merge in your place. Ducky merges nothing without you until you allow it for a project.

**You see what each bot brings.** Ducky shows what each task and each bot costs, and the bugs that each reviewer found. Below 20 pull requests, it says that there is not enough data.

**The review can stay on your computer.** The bots can review and fix the work before GitHub gets the pull request.

## Try the demo

The demo runs in your browser with invented data, and starts no agent. It needs only Git and Node.js, with the version of [.nvmrc](.nvmrc) or later.

```sh
git clone https://github.com/GerardPaligot/ducky-dashboard.git
cd ducky-dashboard
npm ci
npm run build
npx vite preview
```

Open <http://localhost:4173/?demo#projects/plants/tasks>, then **Sort the plants by room**. You see what the bots did, and the **Merge** button that waits for you. This task has fewer steps than the example above: no design, and a Tester does the only review.

## Install it

You need:

- macOS 13.5 or later, or Ubuntu 24.04 or later. The [access from other devices](docs/guide.md#use-ducky-from-other-devices) works only on macOS for now.
- Node.js with npm, in the version of [.nvmrc](.nvmrc) or later.
- Git 2.41 or later, and `gh`, signed in to your GitHub account.
- [Orca](https://onorca.dev) or [Paseo](https://paseo.sh).
- [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex), with your own subscription.

In the folder that you cloned, run:

```sh
npm run setup
```

It checks what is needed first. If something is missing, it says how to get it and changes nothing. Otherwise, it installs the latest version that passed its tests, and prints the address of the page. The [user guide](docs/guide.md#install-ducky) continues with your first project and your first agent.

To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Limits

- **The agents can cost money.** They use your own subscriptions, and a team uses more than one agent. The amounts on the page are estimates at the price of the API, not a bill.
- **It is not a sandbox.** An agent works with your rights. Read [what an agent can do](docs/guide.md#what-an-agent-can-do-on-this-mac) before you use Ducky, above all in a public repository.
- **Bots make mistakes.** Do not let Ducky merge alone where a merge also deploys.
- **We did not measure** if a team of bots writes better code than one good agent.

To report a security problem in private, read [SECURITY.md](SECURITY.md).

## Licence

[Apache 2.0](LICENSE). Copyright The Ducky authors. [NOTICE](NOTICE) names the fonts, the icons and the logos of others, with their licences.

Ducky is independent of the services it works with. Their names and logos belong to their owners. It is not related to other products called Ducky.
