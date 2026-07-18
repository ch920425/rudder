export type SessionSummaryStartParams = {
  persistSessionSummary?: "auto" | "always" | "never";
  persist_session_summary?: "auto" | "always" | "never";
  sessionSummary?: Record<string, unknown>;
  session_summary?: Record<string, unknown>;
  material?: unknown;
};

export type SessionSummaryRunIdentity = {
  orgId: string;
  agentId?: string;
  runId?: string;
  projectId?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function normalizeSessionSummaryForWire(value: unknown): Record<string, unknown> | undefined {
  const summary = asRecord(value);
  if (!summary) return undefined;
  return {
    schema_version: "session_summary_v1",
    title: summary.title,
    summary: summary.summary,
    changes: summary.changes,
    tests: summary.tests,
    decisions: summary.decisions,
    failures: summary.failures,
    next_steps: summary.next_steps ?? summary.nextSteps,
    resume_pointer: summary.resume_pointer ?? summary.resumePointer,
    sensitivity: summary.sensitivity,
    identifiers: summary.identifiers,
  };
}

export function sessionSummaryStartFields(
  params: SessionSummaryStartParams,
): Pick<SessionSummaryStartParams, "persistSessionSummary" | "sessionSummary" | "material"> {
  return {
    persistSessionSummary: params.persistSessionSummary ?? params.persist_session_summary,
    sessionSummary: params.sessionSummary ?? params.session_summary,
    material: params.material,
  };
}

export function buildSessionSummaryRequestFields(
  params: SessionSummaryStartParams,
  runContext: SessionSummaryRunIdentity,
  requestId: string | undefined,
): Record<string, unknown> {
  const summary = normalizeSessionSummaryForWire(params.sessionSummary ?? params.session_summary);
  if (!summary) return {};
  return {
    persist_session_summary: params.persistSessionSummary ?? params.persist_session_summary,
    session_summary: summary,
    material: Boolean(params.material),
    client_producer_id: "rudder-mac-mini-agent-plugin",
    client_provenance: {
      client_family: "rudder",
      organization_id: runContext.orgId || undefined,
      agent_id: runContext.agentId,
      run_id: runContext.runId,
      project_id: runContext.projectId,
      request_id: requestId,
    },
  };
}
