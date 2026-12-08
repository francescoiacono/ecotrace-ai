import type { ImpactEstimate, Observation } from "../domain/contracts";
import { millilitresPerUsGallon, type QueryAverageProfile } from "./profile";

function ineligible(record: Observation) {
  if (record.provider !== "chatgpt") return "Unsupported provider.";
  if (
    record.status !== "complete" ||
    record.endedAtMs === null ||
    !Number.isFinite(record.startedAtMs) ||
    !Number.isFinite(record.endedAtMs) ||
    record.endedAtMs < record.startedAtMs
  )
    return "Completion was not confirmed.";
  if (record.evidence !== "generation-control")
    return "Generation-control evidence is unavailable.";
  if (record.modality === "unsupported") return "Tool or non-text interaction.";
  if (record.modality !== "text") return "Text modality is unconfirmed.";
  return null;
}

function unavailable<Unit extends string>(unit: Unit, reason: string) {
  return { status: "unavailable", unit, value: null, reason } as const;
}

export function estimate(record: Observation, profile: QueryAverageProfile): ImpactEstimate {
  const reason = ineligible(record);
  return {
    attemptId: record.attemptId,
    profileId: profile.id,
    sourceUrl: profile.source.url,
    methodologyVersion: profile.version,
    electricity: reason
      ? unavailable("Wh", reason)
      : {
          status: "estimated",
          value: profile.electricityWhPerQuery,
          unit: "Wh",
          scope: profile.electricityScope,
        },
    water: reason
      ? unavailable("mL", reason)
      : {
          status: "estimated",
          value: profile.waterUsGallonsPerQuery * millilitresPerUsGallon,
          unit: "mL",
          scope: profile.waterScope,
        },
    carbon: unavailable(
      "g CO2e",
      "Inference location and a compatible electricity emissions factor are unavailable.",
    ),
  };
}

export interface EstimatedObservation extends Observation {
  impact: ImpactEstimate;
}

// Prefer the latest terminal snapshot over a replay of an earlier lifecycle event.
export function conversationTotals(
  records: readonly EstimatedObservation[],
  conversationId: string | null,
  profile: QueryAverageProfile,
) {
  const latest = new Map<string, EstimatedObservation>();
  for (const record of records) {
    const previousEnd = latest.get(record.attemptId)?.endedAtMs;
    if (previousEnd != null && (record.endedAtMs === null || record.endedAtMs < previousEnd))
      continue;
    latest.set(record.attemptId, record);
  }
  let estimated = 0,
    unestimated = 0,
    electricityWh = 0,
    waterMl = 0;
  for (const record of latest.values()) {
    if (!conversationId || record.conversationId !== conversationId) continue;
    const impact = record.impact;
    if (
      impact.profileId === profile.id &&
      impact.methodologyVersion === profile.version &&
      impact.electricity.status === "estimated" &&
      impact.water.status === "estimated" &&
      impact.electricity.scope === profile.electricityScope &&
      impact.water.scope === profile.waterScope
    ) {
      estimated++;
      electricityWh += impact.electricity.value;
      waterMl += impact.water.value;
    } else {
      unestimated++;
    }
  }
  return {
    estimated,
    unestimated,
    electricityWh: estimated ? electricityWh : null,
    waterMl: estimated ? waterMl : null,
    carbonGCo2e: null,
  };
}
