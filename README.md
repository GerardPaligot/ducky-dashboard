![Ducky — a crew of coding agents launches a paper boat together.](docs/images/crew.webp)

# Ducky

**Ducky passes work between your coding agents, from design to merge. You choose which steps need you.**

You ask one agent to write the code and another to review it. Then you copy the comments back, wait for a fix and ask for another review. Ducky can handle that loop for you.

[Install Ducky](#install-ducky) · [Read the guide](docs/guide.md)

_Developers explain their code to a rubber duck. This one has a team._

## A plant belongs to two rooms. Where should it go?

![The Gardener and Chief of Staff decide where one plant belongs on a two-room floor plan.](docs/images/plants.webp)

Imagine you ask the team to sort plants by room. Each plant should appear only once.

The code passes its checks. But during the final review, the Chief of Staff spots a question the task left open. If a plant belongs to two rooms, which one counts?

You agree to use the first room chosen. Now you can compare the page before and after the change and decide whether to merge.

![The sample task waits for you to merge. Before and after pictures show the plant list grouped by room.](docs/images/task.png)

_Ducky showing a task with invented data._

## Choose your crew

![The Architect draws a plan, the Implementer folds the boat and the Assistant receives it.](docs/images/workflow.webp)

Start with a GitHub issue, an Asana task or a few words of your own. You can also import tasks with a command you write.

For each project, choose how the team works. Here’s one way to set it up.

1. **Design.** The Architect writes a plan and waits for your approval.
2. **Code.** The Implementer writes the code and opens a pull request.
3. **Review.** The Reviewer and Tester check the same commit.
4. **Fix.** Ducky sends their findings back in one message. The Implementer fixes each issue or explains why it disagrees.
5. **Decide.** The Chief of Staff checks the result against the task, review comments and CI. You make the final call.

Prefer to review the code before opening a pull request? Ducky can run the review and fixes first. You can also skip the design step.

## What did each reviewer catch?

![The Reviewer spots a bug in the paper boat while the Tester runs a check.](docs/images/review.webp)

Open **Team → Results of the reviewers**. The **Only this bot** column shows how many findings each reviewer made alone, among the findings Ducky compared.

You can see each reviewer’s estimated cost alongside those findings. Ducky lists reviewers with fewer than 20 pull requests under **Not enough data**.

[How Ducky compares reviewers](docs/guide.md#compare-the-reviewers-of-a-project)

## Install Ducky

![The Implementer and Specialist set up a laptop and launch a paper boat.](docs/images/install.webp)

Ducky runs on **macOS 13.5+** and **Ubuntu 24.04+**. You can also [run agents on another Mac or Linux computer](docs/guide.md#run-agents-on-another-computer).

[Access from other devices](docs/guide.md#use-ducky-from-other-devices) currently requires a Mac. To install Ducky, you’ll need the following tools.

- Node.js at the version in [`.nvmrc`](.nvmrc) or later, with npm
- Git 2.41+ and the GitHub CLI (`gh`), signed in
- [Orca](https://onorca.dev) or [Paseo](https://paseo.sh)
- [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex), with your own subscription

```sh
git clone https://github.com/GerardPaligot/ducky-dashboard.git
cd ducky-dashboard
npm run setup
```

Open the address printed by setup and follow the [guide to your first project](docs/guide.md#install-ducky).

To [use Ducky from your own conversations](docs/guide.md#use-ducky-from-claude-code-and-codex), install its plugin.

- **Claude Code**: `claude plugin marketplace add GerardPaligot/ducky-dashboard`, then `claude plugin install ducky@ducky`
- **Codex**: `codex plugin marketplace add GerardPaligot/ducky-dashboard`, then `codex plugin add ducky@ducky`

## Before you start

![The Guardian and Chief of Staff check a harbour gate before a boat leaves.](docs/images/safety.webp)

- **Agents work with your permissions.** Ducky is not a sandbox. Read [what an agent can do](docs/guide.md#what-an-agent-can-do-on-this-mac), especially for public repositories.
- **A team can use more of your subscription.** Ducky estimates costs using API prices. Your bill may differ.
- **You merge by default.** You can [let Ducky merge](docs/guide.md#let-ducky-merge) for a project. Keep that decision yourself if merging also deploys the code.

## Contributing

![The Documenter hands a contribution to the Assistant.](docs/images/contribute.webp)

I build Ducky with Ducky. If you try it, I’d love to hear where you first got stuck.

[Contributing](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md)

[Apache 2.0](LICENSE). Copyright The Ducky authors. [NOTICE](NOTICE) lists third-party licences.

Ducky is independent of the services it works with. Their names and logos belong to their owners. It is not related to other products called Ducky.
