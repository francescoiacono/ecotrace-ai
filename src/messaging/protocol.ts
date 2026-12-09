import type { Observation } from "../domain/contracts";
import type { EstimatedObservation } from "../estimation/estimate";
import type { Preference, Settings, Snapshot, WriteResult } from "../storage/repository";

// Content scripts connect with the port name set to their session: one random ID per page load.
export const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Requests travel on the session's port with a numeric id echoed in the reply.
export type Request =
  | { type: "snapshot"; conversationId: string | null }
  | { type: "upsert"; revision: number; epoch: number; observation: Observation }
  | { type: "unmatched"; eventId: string; epoch: number; conversationId: string | null }
  // atMs: when the user made the choice. requestedAtMs: when the user asked for the clear.
  | { type: "preference"; name: Preference; value: boolean; atMs: number }
  | { type: "clear"; epoch: number | null; requestedAtMs: number }
  | { type: "export" };

export interface Results {
  snapshot: Snapshot;
  upsert: WriteResult;
  unmatched: WriteResult;
  preference: Settings;
  clear: Settings;
  export: EstimatedObservation[];
}

export type Reply =
  | { id: number; ok: true; result: Results[Request["type"]] }
  | { id: number; ok: false; error: "invalid" | "storage-unavailable" };

// Sent to every connected session after any persisted change, including the writer's own.
export interface Changed {
  type: "changed";
  settings: Settings;
}

const conversation = /^[\w-]{1,128}$/;
const opaqueId = /^[\w-]{1,128}$/;
// Recognizable model labels only. Anything longer or freer could carry page text.
const modelLabel = /^[\w.\- ]{1,64}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const time = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const nullable = (value: unknown, check: (value: unknown) => boolean) =>
  value === null || check(value);
const matches =
  (pattern: RegExp) =>
  (value: unknown): value is string =>
    typeof value === "string" && pattern.test(value);
const among =
  <T extends string>(...values: T[]) =>
  (value: unknown): value is T =>
    values.includes(value as T);

// Rebuilds an observation from known fields only. Free text, unknown fields and out-of-range
// values are rejected, so nothing but metadata can reach storage.
export function parseObservation(value: unknown): Observation | null {
  if (!record(value)) return null;
  const v = value;
  if (
    !matches(sessionPattern)(v.attemptId) ||
    !nullable(v.conversationId, matches(conversation)) ||
    !among("send", "edit", "regenerate")(v.action) ||
    !nullable(v.durationMs, count) ||
    v.tokenMethod !== "visible-chars-v1" ||
    v.provider !== "chatgpt" ||
    !nullable(v.modelSource, among("response", "selector")) ||
    !nullable(v.modelLabel, matches(modelLabel)) ||
    !nullable(v.responseId, matches(opaqueId)) ||
    !time(v.startedAtMs) ||
    !nullable(v.endedAtMs, time) ||
    !among("generation-control", "visible-submission", "visible-text-growth")(v.evidence) ||
    !among("submitted", "pending", "streaming", "complete", "stopped", "unknown")(v.status) ||
    !among("text", "unsupported", "unknown")(v.modality) ||
    !nullable(v.visibleInputTokensEstimate, count) ||
    !nullable(v.visibleOutputTokensEstimate, count)
  )
    return null;
  return {
    attemptId: v.attemptId as string,
    conversationId: v.conversationId as string | null,
    action: v.action as Observation["action"],
    durationMs: v.durationMs as number | null,
    tokenMethod: "visible-chars-v1",
    provider: "chatgpt",
    modelSource: v.modelSource as Observation["modelSource"],
    modelLabel: v.modelLabel as string | null,
    responseId: v.responseId as string | null,
    startedAtMs: v.startedAtMs as number,
    endedAtMs: v.endedAtMs as number | null,
    evidence: v.evidence as Observation["evidence"],
    status: v.status as Observation["status"],
    modality: v.modality as Observation["modality"],
    visibleInputTokensEstimate: v.visibleInputTokensEstimate as number | null,
    visibleOutputTokensEstimate: v.visibleOutputTokensEstimate as number | null,
  };
}

export function parseRequest(value: unknown): ({ id: number } & Request) | null {
  if (!record(value) || !count(value.id)) return null;
  const id = value.id as number;
  switch (value.type) {
    case "snapshot":
      return nullable(value.conversationId, matches(conversation))
        ? { id, type: "snapshot", conversationId: value.conversationId as string | null }
        : null;
    case "upsert": {
      const observation = parseObservation(value.observation);
      return observation && count(value.revision) && count(value.epoch)
        ? {
            id,
            type: "upsert",
            revision: value.revision as number,
            epoch: value.epoch as number,
            observation,
          }
        : null;
    }
    case "unmatched":
      return matches(sessionPattern)(value.eventId) &&
        count(value.epoch) &&
        nullable(value.conversationId, matches(conversation))
        ? {
            id,
            type: "unmatched",
            eventId: value.eventId as string,
            epoch: value.epoch as number,
            conversationId: value.conversationId as string | null,
          }
        : null;
    case "preference":
      return among("paused", "responseIndicators")(value.name) &&
        typeof value.value === "boolean" &&
        time(value.atMs)
        ? { id, type: "preference", name: value.name, value: value.value, atMs: value.atMs }
        : null;
    case "clear":
      return nullable(value.epoch, count) && time(value.requestedAtMs)
        ? {
            id,
            type: "clear",
            epoch: value.epoch as number | null,
            requestedAtMs: value.requestedAtMs,
          }
        : null;
    case "export":
      return { id, type: "export" };
    default:
      return null;
  }
}
