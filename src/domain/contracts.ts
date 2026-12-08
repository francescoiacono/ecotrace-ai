// Metadata only. Visible token estimates describe text exposed in the UI.
export interface Observation {
  attemptId: string;
  conversationId: string | null;
  action: "send" | "edit" | "regenerate";
  durationMs: number | null;
  tokenMethod: "visible-chars-v1";
  provider: "chatgpt";
  modelSource: "response" | "selector" | null;
  modelLabel: string | null;
  startedAtMs: number;
  endedAtMs: number | null;
  evidence: "generation-control" | "visible-submission" | "visible-text-growth";
  status: "submitted" | "pending" | "streaming" | "complete" | "stopped" | "unknown";
  modality: "text" | "unsupported" | "unknown";
  visibleInputTokensEstimate: number | null;
  visibleOutputTokensEstimate: number | null;
}

type Metric<Unit extends string> =
  | { status: "estimated"; value: number; unit: Unit; scope: string }
  | { status: "unavailable"; value: null; unit: Unit; reason: string };

export interface ImpactEstimate {
  attemptId: string;
  profileId: string;
  sourceUrl: string;
  methodologyVersion: string;
  electricity: Metric<"Wh">;
  water: Metric<"mL">;
  carbon: Metric<"g CO2e">;
}
