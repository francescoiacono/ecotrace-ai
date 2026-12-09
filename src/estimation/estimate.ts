import type { Exclusion, ImpactEstimate, Observation } from "../domain/contracts";
import { millilitresPerUsGallon, type QueryAverageProfile } from "./profile";

// Order matters: the first failed check is the reported exclusion. Messages predate the codes.
function ineligible(record: Observation): [Exclusion, string] | null {
  if (record.provider !== "chatgpt") return ["unsupported-provider", "Unsupported provider."];
  if (
    record.status !== "complete" ||
    record.endedAtMs === null ||
    !Number.isFinite(record.startedAtMs) ||
    !Number.isFinite(record.endedAtMs) ||
    record.endedAtMs < record.startedAtMs
  )
    return [
      record.endedAtMs === null
        ? "in-progress"
        : record.status === "stopped"
          ? "interrupted"
          : "unconfirmed-completion",
      "Completion was not confirmed.",
    ];
  if (record.evidence !== "generation-control")
    return ["insufficient-evidence", "Generation-control evidence is unavailable."];
  if (record.modality === "unsupported")
    return ["unsupported-modality", "Tool or non-text interaction."];
  if (record.modality !== "text") return ["unconfirmed-modality", "Text modality is unconfirmed."];
  return null;
}

function unavailable<Unit extends string>(unit: Unit, reason: string) {
  return { status: "unavailable", unit, value: null, reason } as const;
}

export function estimate(record: Observation, profile: QueryAverageProfile): ImpactEstimate {
  const [exclusion, reason] = ineligible(record) ?? [null, null];
  return {
    attemptId: record.attemptId,
    exclusion,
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

export type CoverageGap = Exclusion | "incompatible-method";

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
  const excluded: Partial<Record<CoverageGap, number>> = {};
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
      // An eligible record from another method or boundary is still left out of these totals.
      const gap = impact.exclusion ?? "incompatible-method";
      excluded[gap] = (excluded[gap] ?? 0) + 1;
    }
  }
  return {
    estimated,
    unestimated,
    excluded,
    electricityWh: estimated ? electricityWh : null,
    waterMl: estimated ? waterMl : null,
    carbonGCo2e: null,
  };
}
