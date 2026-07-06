---
title: Upstream rebase to v0.4.3-canary and Mac mini connector hygiene
date: 2026-07-06
kind: implementation
status: completed
area: agent_runtimes
entities:
  - mac_mini_agent_plugin
  - codex_local_runtime
  - plugin_tool_routes
  - bundled_skills
issue:
related_plans:
  - 2026-06-30-agent-v1-mcp-tools.md
supersedes: []
related_code:
  - packages/plugins/local/rudder-mac-mini-agent-plugin/src/worker.ts
  - packages/agent-runtimes/codex-local/src/server/codex-home.ts
  - packages/agent-runtimes/codex-local/src/server/execute.ts
  - server/src/routes/plugins.ts
commit_refs:
  - feat: wire Mac mini plugin tools for agents
  - Harden Mac mini gateway integration
  - feat: add Hermes Discord relay contract
updated_at: 2026-07-06
---

# Upstream Rebase to v0.4.3-canary and Mac Mini Connector Hygiene

## Goal

Bring the fork (3 commits ahead, 226 behind `Undertone0809/rudder`) onto
upstream head `d0f72a11` without regressing the Mac mini agent-gateway
connector, then clean up audit-identified hygiene debt in the fork surface.

## Why rebase to head instead of v0.4.2

The two fork-patched hot files (`codex-home.ts`, `execute.ts`) were
restructured by post-v0.4.2 commits (`0560c012` relocated the
`realizeManagedCodexSkillEntries` call site the fork threads
`managedMcpServers` through). Rebasing to head resolves the overlap once and
picks up hardening for the same machinery (benign MCP stderr filtering,
strict agent-v1 MCP schemas, serialized org workspace map writes).

## Fork delta that must survive (verified still unique upstream)

- `server/src/routes/plugins.ts`: agent-run access to plugin tool
  discovery/execute with org/agent/run boundary checks (upstream is still
  board-only).
- Plugin loader/dispatcher: plugin DB id threading so worker RPC routing
  works for locally installed plugins.
- `packages/plugins/local/rudder-mac-mini-agent-plugin`: the gateway plugin
  (10 tools, idempotent job starts, terminal-result contract, oversized
  prompt uploads, Hermes Discord relay normalization, secret-ref auth).
- Bundled skill `mac-mini-agent-tools` + helper with immutable
  `startedJobId` semantics.
- codex-local `managedMcpServers` injection into managed `CODEX_HOME`
  config (now composed alongside upstream's injected
  `rudder-control-plane` server, with a duplicate-name guard).
- CLI doctor active-runtime port check; agent list `title` column;
  AgentConfigForm read-only Role display.

## Conflict resolution summary

Only commit `Harden Mac mini gateway integration` conflicted (4 files):

- `codex-home.ts`: kept upstream's source-refresh + symlink-fallback
  rewrite; re-added managed MCP rendering into the merged config, after
  upstream's first-party Rudder MCP block; added a
  `RUDDER_MCP_SERVER_NAME` collision guard.
- `execute.ts`: kept upstream's relocated skill-realization call (after env
  construction) and threaded `managedMcpServers` there and into
  `prepareManagedCodexHome`; did not resurrect the old early call site.
- Both test files: kept both sides' appended tests.

## Post-rebase hygiene (audit findings applied)

- Worker tool registration metadata now derived from the manifest
  (removes duplicated, drifted declarations).
- Deleted inline `gatewayToken` dev fallback; secret-ref only.
- Removed dead `latestTerminalEvent` export; unexported
  `normalizeGatewayUrl`.
- Activity logging skipped when no org in run context instead of
  fabricating `default`.
- `resolveManagedMcpServers` deduplicated into `codex-home.ts`.
- Bundled-skill node:test suites wired to `pnpm run test:bundled-skills`.
- Plugin README build/install instructions updated to workspace reality.

## Verification

- Baseline before rebase: 86 targeted tests green.
- After: plugin 24/24, codex-local + plugin-route suites 46/46 + 5/5,
  bundled skills 23/23, `pnpm -r typecheck` clean, `pnpm lint`,
  `pnpm test:run`, `pnpm build`, `pnpm desktop:verify` (packaged smoke)
  before hand-off; live E2E Mac mini gateway call after desktop reinstall.
