import { createTestHarness } from "@rudderhq/plugin-sdk/testing";
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import { test } from "node:test";
import manifest from "../dist/manifest.js";
import plugin from "../dist/worker.js";

async function withFakeGateway(handler, fn) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
    });
    await once(req, "end");
    const body = raw ? JSON.parse(raw) : null;
    const record = {
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
      body,
    };
    requests.push(record);
    const response = await handler(record, requests.length);
    res.writeHead(response.status ?? 200, {
      "content-type": "application/json",
      "connection": "close",
    });
    res.end(JSON.stringify(response.body ?? {}));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    return await fn({
      gatewayUrl: `http://127.0.0.1:${address.port}`,
      requests,
    });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("hermes project worker forwards Discord relay metadata to the gateway", async () => {
  await withFakeGateway(() => ({
    body: {
      job: {
        id: "job-hermes-1",
        status: "running",
        workspace: "hermes-agent",
      },
      events_url: "/v1/jobs/job-hermes-1/events",
    },
  }), async ({ gatewayUrl, requests }) => {
    const harness = createTestHarness({
      manifest,
      config: {
        gatewayUrl,
        gatewayTokenSecretRef: "gateway-token",
      },
    });
    await plugin.definition.setup(harness.ctx);

    const result = await harness.executeTool("mac_mini_hermes_project", {
      prompt: "Mirror this Hermes request.",
      requestId: "req-hermes-1",
      wait: false,
      discordThread: {
        channelName: "general",
        relayMode: "progress_and_final",
        includeStreams: true,
        includeToolCalls: true,
        includeAnswers: true,
        includeFollowUps: true,
      },
    }, {
      orgId: "org-1",
      agentId: "agent-1",
      runId: "run-123456789",
      projectId: "project-1",
    });

    assert.equal(result.data.jobId, "job-hermes-1");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/v1/jobs");
    assert.equal(requests[0].authorization, "Bearer resolved:gateway-token");
    assert.deepEqual(requests[0].body.params.discord_thread, {
      enabled: true,
      provider: "discord",
      relay_mode: "progress_and_final",
      create_thread: true,
      include_streams: true,
      include_tool_calls: true,
      include_answers: true,
      include_follow_ups: true,
      rudder: {
        org_id: "org-1",
        agent_id: "agent-1",
        run_id: "run-123456789",
        project_id: "project-1",
        request_id: "req-hermes-1",
      },
      channel_name: "general",
      thread_name: "Rudder Hermes run-1234",
    });
    assert.deepEqual(harness.activity[0].metadata.discordThread, {
      enabled: true,
      provider: "discord",
      guildId: null,
      channelId: null,
      channelName: "general",
      threadId: null,
      relayMode: "progress_and_final",
      createThread: true,
    });
  });
});

test("start-job action without an org skips the activity write instead of fabricating one", async () => {
  await withFakeGateway(() => ({
    body: {
      job: { id: "job-no-org-1", status: "running" },
      events_url: "/v1/jobs/job-no-org-1/events",
    },
  }), async ({ gatewayUrl }) => {
    const harness = createTestHarness({
      manifest,
      config: {
        gatewayUrl,
        gatewayTokenSecretRef: "gateway-token",
      },
    });
    await plugin.definition.setup(harness.ctx);

    const result = await harness.performAction("start-job", {
      template: "codex_agent",
      wait: false,
    });

    assert.equal(result.data.jobId, "job-no-org-1");
    assert.equal(harness.activity.length, 0);
  });
});

test("start-job action still writes org-scoped activity when an org is provided", async () => {
  await withFakeGateway(() => ({
    body: {
      job: { id: "job-org-1", status: "running" },
      events_url: "/v1/jobs/job-org-1/events",
    },
  }), async ({ gatewayUrl }) => {
    const harness = createTestHarness({
      manifest,
      config: {
        gatewayUrl,
        gatewayTokenSecretRef: "gateway-token",
      },
    });
    await plugin.definition.setup(harness.ctx);

    await harness.performAction("start-job", {
      orgId: "org-1",
      template: "codex_agent",
      wait: false,
    });

    assert.equal(harness.activity.length, 1);
    assert.equal(harness.activity[0].orgId, "org-1");
  });
});

test("waited jobs unwrap the live gateway result envelope and preserve array tails", async () => {
  await withFakeGateway((request) => {
    if (request.method === "POST" && request.url === "/v1/jobs") {
      return {
        body: {
          job: { id: "job-terminal-1", status: "running" },
          events_url: "/v1/jobs/job-terminal-1/events",
        },
      };
    }
    if (request.url === "/v1/jobs/job-terminal-1/events?follow=0&after=0") {
      return { body: {} };
    }
    if (request.url === "/v1/jobs/job-terminal-1") {
      return { body: { job: { id: "job-terminal-1", status: "succeeded", exit_code: 0 } } };
    }
    if (request.url === "/v1/jobs/job-terminal-1/result?tail=50") {
      return {
        body: {
          result: {
            ready: true,
            job_id: "job-terminal-1",
            status: "succeeded",
            exit_code: 0,
            next_action: "finish_successfully",
            stdout_tail: ["processed remote request"],
            stderr_tail: [],
            artifacts: { result_json: "/mac/jobs/job-terminal-1/result.json" },
          },
        },
      };
    }
    return { status: 404, body: { error: { code: "unexpected_request" } } };
  }, async ({ gatewayUrl, requests }) => {
    const harness = createTestHarness({
      manifest,
      config: {
        gatewayUrl,
        gatewayTokenSecretRef: "gateway-token",
      },
    });
    await plugin.definition.setup(harness.ctx);

    const result = await harness.executeTool("mac_mini_start_job", {
      template: "gbrain_query",
      params: { question: "production-shaped contract" },
      requestId: "req-terminal-1",
      wait: true,
      followSeconds: 1,
    }, { orgId: "org-1" });

    assert.equal(result.data.resultReady, true);
    assert.equal(result.data.nextAction, "finish_successfully");
    assert.equal(result.data.terminalResult.job_id, "job-terminal-1");
    assert.match(result.content, /stdout_tail=processed remote request/);
    assert.ok(requests.some((request) => request.url === "/v1/jobs/job-terminal-1/result?tail=50"));
  });
});

test("remote follow timeout returns a resumable polling handle without duplicating the job", async () => {
  await withFakeGateway((request) => {
    if (request.method === "POST" && request.url === "/v1/jobs") {
      return { body: { job: { id: "job-running-1", status: "running" }, events_url: "/v1/jobs/job-running-1/events" } };
    }
    if (request.url === "/v1/jobs/job-running-1/events?follow=0&after=0") return { body: [] };
    if (request.url === "/v1/jobs/job-running-1") return { body: { job: { id: "job-running-1", status: "running" } } };
    return { status: 404, body: { error: { code: "unexpected_request" } } };
  }, async ({ gatewayUrl, requests }) => {
    const harness = createTestHarness({ manifest, config: { gatewayUrl, gatewayTokenSecretRef: "gateway-token" } });
    await plugin.definition.setup(harness.ctx);
    const result = await harness.executeTool("mac_mini_start_job", {
      template: "gbrain_query",
      params: { question: "long remote query" },
      requestId: "req-running-1",
      wait: true,
      followSeconds: 0,
    }, { orgId: "org-1" });
    assert.equal(result.data.timedOut, true);
    assert.equal(result.data.nextAction, "continue_polling");
    assert.equal(result.data.resultReady, false);
    assert.match(result.content, /Call mac_mini_job_status with this job id/);
    assert.equal(requests.filter((request) => request.method === "POST" && request.url === "/v1/jobs").length, 1);
  });
});

test("start job forwards bounded client-asserted Rudder provenance", async () => {
  await withFakeGateway(() => ({
    body: {
      job: { id: "job-summary-1", status: "running", workspace: "obsidian" },
      events_url: "/v1/jobs/job-summary-1/events",
    },
  }), async ({ gatewayUrl, requests }) => {
    const harness = createTestHarness({
      manifest,
      config: { gatewayUrl, gatewayTokenSecretRef: "gateway-token" },
    });
    await plugin.definition.setup(harness.ctx);

    await harness.executeTool("mac_mini_start_job", {
      template: "codex_agent",
      workspace: "obsidian",
      requestId: "request-summary-1",
      wait: false,
      persistSessionSummary: "always",
      material: true,
      sessionSummary: {
        title: "Remote Obsidian maintenance",
        summary: "Updated the canonical workflow.",
        changes: ["Added deterministic intake routing."],
        tests: ["Production-shaped replay passed."],
        decisions: [],
        failures: [],
        nextSteps: ["Run local promotion."],
        resumePointer: "04-Artifacts/Docs/spec.md",
        sensitivity: "private",
      },
    }, {
      orgId: "org-1",
      agentId: "agent-1",
      runId: "run-1",
      projectId: "project-1",
    });

    const body = requests[0].body;
    assert.equal(body.persist_session_summary, "always");
    assert.equal(body.material, true);
    assert.equal(body.client_producer_id, "rudder-mac-mini-agent-plugin");
    assert.deepEqual(body.client_provenance, {
      client_family: "rudder",
      organization_id: "org-1",
      agent_id: "agent-1",
      run_id: "run-1",
      project_id: "project-1",
      request_id: "request-summary-1",
    });
    assert.equal(body.session_summary.schema_version, "session_summary_v1");
    assert.equal(body.session_summary.next_steps[0], "Run local promotion.");
    assert.equal(body.session_summary.resume_pointer, "04-Artifacts/Docs/spec.md");
  });
});

test("old start job calls omit all session summary wire fields", async () => {
  await withFakeGateway(() => ({
    body: { job: { id: "job-legacy-1", status: "running" }, events_url: "/v1/jobs/job-legacy-1/events" },
  }), async ({ gatewayUrl, requests }) => {
    const harness = createTestHarness({
      manifest,
      config: { gatewayUrl, gatewayTokenSecretRef: "gateway-token" },
    });
    await plugin.definition.setup(harness.ctx);
    await harness.executeTool("mac_mini_start_job", {
      template: "git_status",
      requestId: "legacy-request",
      wait: false,
    }, { orgId: "org-1", agentId: "agent-1", runId: "run-1" });
    const body = requests[0].body;
    for (const field of ["persist_session_summary", "session_summary", "material", "client_producer_id", "client_provenance"]) {
      assert.equal(Object.hasOwn(body, field), false, `legacy body unexpectedly included ${field}`);
    }
  });
});
