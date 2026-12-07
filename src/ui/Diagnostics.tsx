import type { Observation } from "../domain/contracts";

import type { AdapterDebug } from "../platforms/chatgpt/debug";

export function Diagnostics({ records, debug }: { records: Observation[]; debug: AdapterDebug }) {
  const report = debug.snapshot();
  return (
    <section aria-label="Observation diagnostics">
      <strong>Observation diagnostics</strong>
      <details
        onToggle={(event) => {
          if (event.currentTarget.open) debug.refresh();
        }}
      >
        <summary>Adapter debugging</summary>
        <button type="button" onClick={debug.refresh}>
          Inspect current DOM
        </button>
        <dl>
          {Object.entries(report).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{String(value)}</dd>
            </div>
          ))}
        </dl>
      </details>
      {records.length === 0 && (
        <p>
          {report["Adapter state"] === "Idle"
            ? "Waiting for a new request."
            : "No published attempts yet. See Adapter debugging."}
        </p>
      )}
      {records
        .slice()
        .reverse()
        .map((record) => (
          <details key={record.attemptId}>
            <summary>
              {record.action} · {record.status}
            </summary>
            <dl>
              <dt>Observation evidence</dt>
              <dd>
                {record.evidence === "visible-submission"
                  ? "Submitted draft appeared in the conversation"
                  : record.evidence === "visible-text-growth"
                    ? "Following unlabelled text grew on screen"
                    : "Generation control or marker"}
              </dd>
              <dt>Attempt</dt>
              <dd>{record.attemptId}</dd>
              <dt>Conversation</dt>
              <dd>{record.conversationId ?? "Unavailable"}</dd>
              <dt>Observed model</dt>
              <dd>
                {record.modelLabel ?? "Unavailable"}{" "}
                {record.modelSource && `(${record.modelSource})`}
              </dd>
              <dt>Started</dt>
              <dd>{new Date(record.startedAtMs).toISOString()}</dd>
              <dt>Observed duration</dt>
              <dd>
                {record.durationMs === null
                  ? record.endedAtMs === null
                    ? "In progress"
                    : "Unavailable"
                  : `${record.durationMs} ms`}
              </dd>
              <dt>Modality</dt>
              <dd>{record.modality}</dd>
              <dt>Estimated visible input tokens</dt>
              <dd>{record.visibleInputTokensEstimate ?? "Unavailable"}</dd>
              <dt>Estimated visible output tokens</dt>
              <dd>{record.visibleOutputTokensEstimate ?? "Unavailable"}</dd>
            </dl>
          </details>
        ))}
    </section>
  );
}
