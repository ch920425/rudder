import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSessionSummaryRequestFields,
  normalizeSessionSummaryForWire,
  sessionSummaryStartFields,
} from "../dist/session-summary.js";

test("normalizes supported camel and snake summary fields without retaining extras", () => {
  assert.deepEqual(normalizeSessionSummaryForWire({
    schemaVersion: "ignored-client-version",
    title: "Connector closeout",
    summary: "Persist the durable outcome.",
    changes: ["Added the outbox"],
    tests: ["Replay passed"],
    decisions: [],
    failures: [],
    nextSteps: ["Promote locally"],
    resumePointer: "13-Session-Logs",
    sensitivity: "private",
    identifiers: { run: "r-1" },
    unsupported: "must not cross the wire",
  }), {
    schema_version: "session_summary_v1",
    title: "Connector closeout",
    summary: "Persist the durable outcome.",
    changes: ["Added the outbox"],
    tests: ["Replay passed"],
    decisions: [],
    failures: [],
    next_steps: ["Promote locally"],
    resume_pointer: "13-Session-Logs",
    sensitivity: "private",
    identifiers: { run: "r-1" },
  });
  assert.equal(normalizeSessionSummaryForWire(null), undefined);
  assert.equal(normalizeSessionSummaryForWire([]), undefined);
});

test("snake aliases win only when the camel alias is absent", () => {
  assert.deepEqual(sessionSummaryStartFields({
    persistSessionSummary: "always",
    persist_session_summary: "never",
    sessionSummary: { title: "camel" },
    session_summary: { title: "snake" },
    material: true,
  }), {
    persistSessionSummary: "always",
    sessionSummary: { title: "camel" },
    material: true,
  });
  assert.deepEqual(sessionSummaryStartFields({
    persist_session_summary: "never",
    session_summary: { title: "snake" },
  }), {
    persistSessionSummary: "never",
    sessionSummary: { title: "snake" },
    material: undefined,
  });
});

test("old clients receive no additive request fields", () => {
  assert.deepEqual(buildSessionSummaryRequestFields({}, { orgId: "o-1" }, "req-1"), {});
  assert.deepEqual(buildSessionSummaryRequestFields({ sessionSummary: [] }, { orgId: "o-1" }, "req-1"), {});
});

test("builds the fixed-producer request envelope with bounded provenance", () => {
  assert.deepEqual(buildSessionSummaryRequestFields({
    persist_session_summary: "always",
    session_summary: {
      title: "Remote run",
      summary: "Finished safely.",
      next_steps: ["Verify receipt"],
      resume_pointer: "none",
    },
    material: 1,
  }, {
    orgId: "org-1",
    agentId: "agent-1",
    runId: "run-1",
    projectId: "project-1",
  }, "request-1"), {
    persist_session_summary: "always",
    session_summary: {
      schema_version: "session_summary_v1",
      title: "Remote run",
      summary: "Finished safely.",
      changes: undefined,
      tests: undefined,
      decisions: undefined,
      failures: undefined,
      next_steps: ["Verify receipt"],
      resume_pointer: "none",
      sensitivity: undefined,
      identifiers: undefined,
    },
    material: true,
    client_producer_id: "rudder-mac-mini-agent-plugin",
    client_provenance: {
      client_family: "rudder",
      organization_id: "org-1",
      agent_id: "agent-1",
      run_id: "run-1",
      project_id: "project-1",
      request_id: "request-1",
    },
  });

  const withoutOrganization = buildSessionSummaryRequestFields({
    sessionSummary: { title: "No org", summary: "Still compatible." },
  }, { orgId: "" }, undefined);
  assert.equal(withoutOrganization.client_provenance.organization_id, undefined);
  assert.equal(withoutOrganization.client_provenance.request_id, undefined);
});
