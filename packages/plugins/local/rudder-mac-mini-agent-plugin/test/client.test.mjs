import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchJobEvents,
  fetchJobResult,
  gatewayRequest,
  isTerminalStatus,
  joinGatewayPath,
  nextActionForJob,
  parseSseEvents,
  summarizeTerminalResult,
} from "../dist/client.js";
import { normalizeDiscordThreadRelay } from "../dist/discord-relay.js";
import manifest from "../dist/manifest.js";
import {
  clearGatewayTokenCache,
  resolveGatewayToken,
} from "../dist/token-cache.js";

test("joinGatewayPath normalizes base and suffix", () => {
  assert.equal(joinGatewayPath("https://host/mac-mini-agent/", "/health"), "https://host/mac-mini-agent/health");
  assert.equal(joinGatewayPath("https://host/mac-mini-agent", "health"), "https://host/mac-mini-agent/health");
});

test("parseSseEvents extracts JSON data blocks", () => {
  const events = parseSseEvents([
    "id: 1",
    "event: stdout",
    "data: {\"seq\":1,\"ts\":\"now\",\"type\":\"stdout\",\"data\":{\"text\":\"hello\"}}",
    "",
    "id: 2",
    "event: finished",
    "data: {\"seq\":2,\"ts\":\"now\",\"type\":\"finished\",\"data\":{\"status\":\"succeeded\"}}",
    "",
  ].join("\n"));
  assert.equal(events.length, 2);
  assert.equal(events[0].data.text, "hello");
  assert.equal(events[1].type, "finished");
});

test("gatewayRequest sends bearer token and parses json", async () => {
  const seen = {};
  const result = await gatewayRequest({
    gatewayUrl: "https://host/mac-mini-agent",
    token: "secret",
    fetchImpl: async (url, init) => {
      seen.url = url;
      seen.authorization = init.headers.Authorization;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  }, "/health");
  assert.deepEqual(result, { ok: true });
  assert.equal(seen.url, "https://host/mac-mini-agent/health");
  assert.equal(seen.authorization, "Bearer secret");
});

test("gatewayRequest surfaces structured errors", async () => {
  await assert.rejects(
    () => gatewayRequest({
      gatewayUrl: "https://host/mac-mini-agent",
      token: "secret",
      fetchImpl: async () => new Response(JSON.stringify({ error: { code: "bad_auth" } }), { status: 403 }),
    }, "/health"),
    /Mac mini gateway 403/,
  );
});

test("fetchJobEvents uses follow=0 and after sequence", async () => {
  const seen = {};
  const events = await fetchJobEvents({
    gatewayUrl: "https://host/mac-mini-agent",
    token: "secret",
    fetchImpl: async (url, init) => {
      seen.url = url;
      seen.authorization = init.headers.Authorization;
      return new Response("id: 3\nevent: stdout\ndata: {\"seq\":3,\"ts\":\"now\",\"type\":\"stdout\",\"data\":{\"text\":\"ok\"}}\n\n", { status: 200 });
    },
  }, "job-1", 2);
  assert.match(seen.url, /follow=0&after=2$/);
  assert.equal(seen.authorization, "Bearer secret");
  assert.equal(events[0].seq, 3);
});

test("fetchJobResult reads the terminal result route", async () => {
  const seen = {};
  const result = await fetchJobResult({
    gatewayUrl: "https://host/mac-mini-agent",
    token: "secret",
    fetchImpl: async (url, init) => {
      seen.url = url;
      seen.authorization = init.headers.Authorization;
      return new Response(JSON.stringify({
        result: {
          ready: true,
          status: "succeeded",
          next_action: "finish_successfully",
          artifacts: { result_json: "/mac/job/result.json" },
        },
      }), { status: 200 });
    },
  }, "job-1", 7);
  assert.equal(seen.url, "https://host/mac-mini-agent/v1/jobs/job-1/result?tail=7");
  assert.equal(seen.authorization, "Bearer secret");
  assert.equal(result.ready, true);
  assert.equal(result.next_action, "finish_successfully");
});

test("isTerminalStatus matches gateway terminal states", () => {
  assert.equal(isTerminalStatus("succeeded"), true);
  assert.equal(isTerminalStatus("running"), false);
  assert.equal(isTerminalStatus(undefined), false);
});

test("nextActionForJob maps terminal states when no result is embedded", () => {
  assert.equal(nextActionForJob({ id: "job-1", status: "running" }), "continue_polling");
  assert.equal(nextActionForJob({ id: "job-1", status: "succeeded" }), "finish_successfully");
  assert.equal(nextActionForJob({ id: "job-1", status: "failed" }), "report_failure");
  assert.equal(nextActionForJob({ id: "job-1", status: "cancelled" }), "acknowledge_cancelled");
  assert.equal(nextActionForJob({ id: "job-1", status: "rejected" }), "report_rejected");
});

test("summarizeTerminalResult keeps action, exit code, artifact, and tails", () => {
  const summary = summarizeTerminalResult({
    ready: true,
    status: "failed",
    next_action: "report_failure",
    exit_code: 2,
    stdout_tail: ["earlier stdout", "some stdout"],
    stderr_tail: ["some stderr"],
    artifacts: { result_json: "/mac/job/result.json" },
  });
  assert.match(summary, /next_action=report_failure/);
  assert.match(summary, /exit_code=2/);
  assert.match(summary, /result_json=\/mac\/job\/result\.json/);
  assert.match(summary, /stdout_tail=earlier stdout/);
  assert.match(summary, /some stdout/);
  assert.match(summary, /stderr_tail=some stderr/);
});

test("summarizeTerminalResult bounds production array tails", () => {
  const summary = summarizeTerminalResult({
    ready: true,
    status: "succeeded",
    next_action: "finish_successfully",
    stdout_tail: Array.from({ length: 10 }, (_, index) => `line-${index}`),
  });
  assert.doesNotMatch(summary, /line-0/);
  assert.doesNotMatch(summary, /line-1/);
  assert.match(summary, /line-2/);
  assert.match(summary, /line-9/);
});

test("summarizeTerminalResult keeps Discord thread permalink evidence", () => {
  const summary = summarizeTerminalResult({
    ready: true,
    status: "succeeded",
    next_action: "finish_successfully",
    artifacts: {
      discord_thread_url: "https://discord.com/channels/guild/channel/thread",
    },
  });
  assert.match(summary, /discord_thread_url=https:\/\/discord\.com\/channels\/guild\/channel\/thread/);
});

test("normalizeDiscordThreadRelay maps Rudder metadata to gateway wire shape", () => {
  const relay = normalizeDiscordThreadRelay({
    channelName: "general",
    threadName: "Hermes request",
    relayMode: "progress_and_final",
    includeToolCalls: true,
    includeAnswers: true,
    includeFollowUps: false,
  }, {
    orgId: "org-1",
    agentId: "agent-1",
    runId: "run-123456789",
    projectId: "project-1",
  }, "request-1");

  assert.deepEqual(relay, {
    enabled: true,
    provider: "discord",
    relay_mode: "progress_and_final",
    create_thread: true,
    include_streams: true,
    include_tool_calls: true,
    include_answers: true,
    include_follow_ups: false,
    rudder: {
      org_id: "org-1",
      agent_id: "agent-1",
      run_id: "run-123456789",
      project_id: "project-1",
      request_id: "request-1",
    },
    channel_name: "general",
    thread_name: "Hermes request",
  });
});

test("normalizeDiscordThreadRelay preserves existing Discord thread ids", () => {
  const relay = normalizeDiscordThreadRelay({
    guildId: "guild-1",
    channelId: "channel-1",
    threadId: "thread-1",
    sourceMessageId: "message-1",
    relayMode: "final_only",
  }, {
    orgId: "org-1",
    agentId: "agent-1",
    runId: "run-123456789",
    projectId: "project-1",
  }, undefined);

  assert.equal(relay.enabled, true);
  assert.equal(relay.create_thread, false);
  assert.equal(relay.guild_id, "guild-1");
  assert.equal(relay.channel_id, "channel-1");
  assert.equal(relay.thread_id, "thread-1");
  assert.equal(relay.source_message_id, "message-1");
  assert.equal(relay.relay_mode, "final_only");
  assert.equal(relay.rudder.request_id, null);
  assert.equal(relay.thread_name, undefined);
});

test("normalizeDiscordThreadRelay accepts snake_case input fields", () => {
  const relay = normalizeDiscordThreadRelay({
    channel_name: "general",
    thread_name: "Existing request name",
    relay_mode: "final_only",
    include_followups: false,
  }, {
    orgId: "org-1",
    agentId: "agent-1",
    runId: "run-123456789",
    projectId: "project-1",
  }, "request-1");

  assert.equal(relay.channel_name, "general");
  assert.equal(relay.thread_name, "Existing request name");
  assert.equal(relay.relay_mode, "final_only");
  assert.equal(relay.include_follow_ups, false);
});

test("normalizeDiscordThreadRelay fails invalid relay modes closed", () => {
  const relay = normalizeDiscordThreadRelay({
    channelName: "general",
    relayMode: "finalOnly",
  }, {
    orgId: "org-1",
    agentId: "agent-1",
    runId: "run-123456789",
    projectId: "project-1",
  }, "request-1");

  assert.equal(relay.relay_mode, "metadata_only");
});

test("normalizeDiscordThreadRelay allows explicit relay disable", () => {
  const relay = normalizeDiscordThreadRelay({ enabled: false }, {
    orgId: "org-1",
    agentId: "agent-1",
    runId: "run-123456789",
    projectId: "project-1",
  }, "request-1");

  assert.equal(relay.enabled, false);
  assert.equal(relay.create_thread, false);
  assert.equal(relay.include_streams, false);
  assert.equal(relay.rudder.request_id, "request-1");
});

test("resolveGatewayToken caches secret refs per worker process", async () => {
  clearGatewayTokenCache();
  let calls = 0;
  const resolve = async (secretRef) => {
    calls += 1;
    assert.equal(secretRef, "secret-ref");
    return "resolved-token";
  };

  assert.equal(await resolveGatewayToken({ gatewayTokenSecretRef: "secret-ref" }, resolve), "resolved-token");
  assert.equal(await resolveGatewayToken({ gatewayTokenSecretRef: "secret-ref" }, resolve), "resolved-token");
  assert.equal(calls, 1);
});

test("resolveGatewayToken invalidates cache when secret ref changes", async () => {
  clearGatewayTokenCache();
  const refs = [];
  const resolve = async (secretRef) => {
    refs.push(secretRef);
    return `token:${secretRef}`;
  };

  assert.equal(await resolveGatewayToken({ gatewayTokenSecretRef: "one" }, resolve), "token:one");
  assert.equal(await resolveGatewayToken({ gatewayTokenSecretRef: "two" }, resolve), "token:two");
  assert.deepEqual(refs, ["one", "two"]);
});

test("resolveGatewayToken ignores an inline token and never resolves a secret", async () => {
  clearGatewayTokenCache();
  let calls = 0;
  const resolve = async () => {
    calls += 1;
    return "should-not-be-used";
  };

  assert.equal(await resolveGatewayToken({ gatewayToken: "inline-dev-token" }, resolve), "");
  assert.equal(calls, 0);
});

test("instanceConfigSchema is secret-ref only with no inline gateway token property", () => {
  const schema = manifest.instanceConfigSchema;
  assert.equal(schema.properties.gatewayToken, undefined);
  assert.ok(schema.required.includes("gatewayTokenSecretRef"));
});

test("job-starting tool schemas expose deterministic long polling windows and request ids", () => {
  for (const toolName of [
    "mac_mini_start_job",
    "mac_mini_codex_agent",
    "mac_mini_ask_kb",
    "mac_mini_gbrain_query",
    "mac_mini_hermes_project",
  ]) {
    const tool = manifest.tools.find((candidate) => candidate.name === toolName);
    assert.ok(tool, `missing tool ${toolName}`);
    assert.equal(tool.parametersSchema.properties.followSeconds.maximum, 3600);
    assert.ok(tool.parametersSchema.properties.requestId, `missing requestId for ${toolName}`);
    assert.deepEqual(tool.parametersSchema.properties.persistSessionSummary.enum, ["auto", "always", "never"]);
    assert.equal(tool.parametersSchema.properties.sessionSummary.properties.sensitivity.enum.length, 3);
    assert.equal(tool.parametersSchema.properties.sessionSummary.additionalProperties, false);
  }
});

test("manifest exposes upload artifact and hermes project tools", () => {
  assert.ok(manifest.tools.find((candidate) => candidate.name === "mac_mini_upload_artifact"));
  const hermes = manifest.tools.find((candidate) => candidate.name === "mac_mini_hermes_project");
  assert.ok(hermes);
  assert.equal(hermes.parametersSchema.properties.timeout_seconds.default, 3600);
  assert.ok(hermes.parametersSchema.properties.commit);
  assert.ok(hermes.parametersSchema.properties.push);
  assert.ok(hermes.parametersSchema.properties.restart_gateway);
  assert.ok(hermes.parametersSchema.properties.discordThread);
  assert.equal(hermes.parametersSchema.properties.discordThread.properties.relayMode.default, "progress_and_final");
  assert.equal(hermes.parametersSchema.properties.discordThread.additionalProperties, false);
});
