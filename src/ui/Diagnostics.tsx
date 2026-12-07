import type { Observation } from "../domain/contracts";

export function Diagnostics({ records }: { records: Observation[] }) {
  return (
    <section aria-label="Observation diagnostics">
      <strong>Observation diagnostics</strong>
      {records.length === 0 && <p>Waiting for a new request.</p>}
      {records
        .slice()
        .reverse()
        .map((record) => (
          <details key={record.attemptId}>
            <summary>
              {record.action} · {record.status}
            </summary>
            <dl>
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
              <dd>{record.durationMs === null ? "In progress" : `${record.durationMs} ms`}</dd>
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
