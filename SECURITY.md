# Report a security problem

Report it in private, never in a public issue, a pull request or a discussion.

1. Open the [Security tab](https://github.com/GerardPaligot/ducky-dashboard/security) of this repository.
2. Choose **Report a vulnerability**.
3. Say what somebody can do with the problem, how you found it, and which version of Ducky you have. Leave out real secrets and private data.

Only the people who maintain Ducky read the report. They answer there.

Paired devices reach Ducky through an SSH tunnel that ends at a private socket, which only the account of the owner can open, and no port of the computer is open for them.

Ducky starts agents that work with the rights of the owner of the Mac. The guide says [what an agent can do](docs/guide.md#what-an-agent-can-do-on-this-mac) and what Ducky cannot prevent. A way around the confirmation of a text from outside, around the rules of a merge or around the access from another device is a security problem.
