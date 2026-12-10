# Project agents

Start a local Codex chat in the repository and ask the main agent to delegate to a role by name. Codex loads one project role from each TOML file in `.codex/agents/`. The main agent owns integration. Scope, file ownership, and the required handoff are defined in [AGENTS.md](../../AGENTS.md).

## Choosing a role

| Role | Delegate when | Example prompt |
| --- | --- | --- |
| `staff_frontend` | The change affects React/Vite, pen input, editor rendering, accessibility, or offline behavior. | “Delegate to staff_frontend to review the Write-to-Navigate transition. Identify which contacts may initiate pan after switching. Work read-only.” |
| `staff_backend` | The change affects Hono, background jobs, database transactions, identity, sync, or MCP. | “Have staff_backend inspect the seed transaction and explain how reruns affect existing test accounts. Return the relevant files and checks.” |
| `qa_engineer` | An acceptance criterion needs independent verification or an assigned regression test. | “Have qa_engineer run the database integration tests and identify which concurrent-write guarantees they exercise. Return expected and observed results.” |
| `security_engineer` | The change touches a trust boundary, private content, credentials, authorization, or restoration. | “Ask security_engineer to review how local seed credentials are stored and how production is kept outside the seed path. Return evidence and remediation for each finding.” |

For a combined change, ask: “Agree on the sync response contract first. Delegate API changes to staff_backend and consumer changes to staff_frontend with disjoint file lists. After integration, have qa_engineer check retry behavior and security_engineer review notebook access. Wait for the results.”

The profiles use the session’s effective model and reasoning defaults. The parent's sandbox and approval policy apply to their tools. Review-only assignments and file ownership govern collaboration within that shared access. Inspect each agent through its activity in the parent chat, or use `/subagents` in the interactive CLI. [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) · [Project instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md)

## Validation

Run `bun test ./tooling/agents/profiles.unit.test.ts` to check file discovery, required fields, role names, and inherited runtime settings. To check activation after editing a profile, start a fresh local session and ask it to spawn that named role, report one criterion from its instructions, and return without editing files.

On December 9, 2026, all four roles answered individual read-only assignments in a fresh session using the Codex CLI bundled with the desktop app (CLI `0.174.0-alpha.17`, app `26.1201.41126`). Their replies covered pen-only input, atomic sync writes, physical-device verification, and revocation after restore. The separately installed CLI `0.165.0` reached a model-availability error before delegation. The project profiles contain no model overrides.

## Future specialists

Consider an Ink/Rendering/Performance specialist when device profiling becomes recurring work, a Data Reliability/Platform specialist for restore drills and queue operations, or a Product Designer for sustained work on interaction and accessibility.
