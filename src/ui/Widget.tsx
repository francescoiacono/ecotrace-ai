import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Leaf,
  ChevronDown,
  ArrowLeft,
  Settings,
  Zap,
  Droplets,
  Cloud,
  Info,
  Pause,
  Play,
  Download,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { css } from "../../styled-system/css";
import {
  conversationTotals,
  type CoverageGap,
  type EstimatedObservation,
} from "../estimation/estimate";
import { june2025Baseline } from "../estimation/profile";

type View = "overview" | "settings" | "about";

interface WidgetProps {
  diagnostics: ReactNode;
  records: EstimatedObservation[];
  // Any saved or pending record in this browser, not only this conversation's.
  hasRecords: boolean;
  storage: "loading" | "ready" | "unavailable";
  clearing: "idle" | "pending" | "failed";
  // Whether the saved pause and label settings have been read. If not, observation stays paused.
  settingsKnown: boolean;
  // Observed on this page but not yet confirmed saved.
  unsaved: { conversation: number; total: number };
  // saved is false when storage was unreachable and only this page's records were available.
  exportRecords: () => Promise<{ saved: boolean; records: EstimatedObservation[] }>;
  unmatched: Unmatched;
  conversationId: string | null;
  paused: boolean;
  responseIndicators: boolean;
  toggleIndicators: () => void;
  togglePause: () => void;
  clear: () => void;
}

const row = css({ display: "flex", alignItems: "center", gap: "2" });
const spread = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
});
const muted = css({ color: "muted" });
function Metric({
  icon: Icon,
  label,
  value,
  unit,
}: {
  icon: LucideIcon;
  label: string;
  value: number | null;
  unit: string;
}) {
  return (
    <div className={css({ background: "card", borderRadius: "12px", padding: "3" })}>
      <div className={row}>
        <Icon
          size={15}
          className={unit === "Wh" ? css({ color: "electricity" }) : css({ color: "water" })}
        />
        {label}
      </div>
      <div
        className={css({
          marginTop: "2",
          fontWeight: "semibold",
          fontSize: "20px",
          fontVariantNumeric: "tabular-nums",
        })}
      >
        {value === null ? (
          <small>Unavailable</small>
        ) : (
          <>
            {value.toFixed(2)} <small>{unit}</small>
          </>
        )}
      </div>
    </div>
  );
}

// Display order and labels for the first eligibility check each unestimated request failed.
const gapLabels: Record<CoverageGap, string> = {
  "in-progress": "In progress",
  interrupted: "Interrupted response",
  "unconfirmed-completion": "Unconfirmed completion",
  "insufficient-evidence": "Insufficient evidence",
  "unconfirmed-modality": "Text output unconfirmed",
  "unsupported-modality": "Unsupported modality (tools or media)",
  "unsupported-provider": "Unsupported provider",
  "incompatible-method": "Different method version",
};

// Recognized request actions that never matched a new request. Only actions the adapter
// recognizes are counted, so interactions it cannot see are absent here, not zero.
interface Unmatched {
  conversation: number;
  unidentified: number;
  any: boolean;
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function Coverage({
  totals,
  unmatched,
  unsaved,
}: {
  totals: ReturnType<typeof conversationTotals>;
  unmatched: Unmatched;
  unsaved: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = totals.estimated + totals.unestimated;
  const gaps = (Object.keys(gapLabels) as CoverageGap[]).filter((gap) => totals.excluded[gap]);
  return (
    <div>
      <button
        type="button"
        className="coverage"
        aria-expanded={expanded}
        aria-controls="coverage-breakdown"
        onClick={() => setExpanded(!expanded)}
      >
        <strong>Estimation coverage</strong>
        <span className={row}>
          {totals.estimated} of {plural(count, "request")}
          <ChevronDown size={13} aria-hidden />
        </span>
      </button>
      <progress
        aria-label="Estimation coverage"
        aria-valuetext={`${totals.estimated} of ${count} requests estimated`}
        max={count || 1}
        value={totals.estimated}
      />
      {expanded && (
        <div id="coverage-breakdown" className="breakdown">
          <section aria-label="Observation coverage">
            <h3>Observation</h3>
            <dl>
              <div>
                <dt>Requests tracked in this conversation</dt>
                <dd>{count}</dd>
              </div>
              {unsaved > 0 && (
                <div>
                  <dt>Not yet saved, this page only</dt>
                  <dd>{unsaved}</dd>
                </div>
              )}
              {unmatched.conversation > 0 && (
                <div>
                  <dt>Recognized actions not matched</dt>
                  <dd>{unmatched.conversation}</dd>
                </div>
              )}
              {unmatched.unidentified > 0 && (
                <div>
                  <dt>Not matched, no conversation ID</dt>
                  <dd>{unmatched.unidentified}</dd>
                </div>
              )}
            </dl>
          </section>
          <section aria-label="Estimation breakdown">
            <h3>Estimation</h3>
            <dl>
              <div>
                <dt>Estimated</dt>
                <dd>{totals.estimated}</dd>
              </div>
              {gaps.map((gap) => (
                <div key={gap}>
                  <dt>{gapLabels[gap]}</dt>
                  <dd>{totals.excluded[gap]}</dd>
                </div>
              ))}
            </dl>
          </section>
          <p className={muted}>
            Unestimated requests are excluded from totals, not counted as zero.
            {(unmatched.conversation > 0 || unmatched.unidentified > 0) &&
              " Unmatched counts cover only send, edit and retry actions the extension recognized but could not tie to a new request. Other missed interactions are not counted."}
          </p>
        </div>
      )}
    </div>
  );
}

function exportMetadata({ saved, records }: { saved: boolean; records: EstimatedObservation[] }) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(records, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = saved ? "ecotrace-observations.json" : "ecotrace-unsaved-page-observations.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Widget({
  diagnostics,
  records,
  hasRecords,
  storage,
  clearing,
  settingsKnown,
  unsaved,
  exportRecords,
  unmatched,
  conversationId,
  paused,
  togglePause,
  clear,
  responseIndicators,
  toggleIndicators,
}: WidgetProps) {
  const totals = conversationTotals(records, conversationId, june2025Baseline);
  const active = records.some(
    (record) => record.conversationId === conversationId && record.endedAtMs === null,
  );
  const status =
    storage === "loading"
      ? "Loading saved data"
      : clearing === "pending"
        ? storage === "unavailable"
          ? "Clear pending · storage unavailable"
          : "Clearing saved data"
        : clearing === "failed"
          ? "Clear failed · saved data remains"
          : paused
            ? settingsKnown
              ? "Tracking paused"
              : "Paused · saved settings unavailable"
            : storage === "unavailable"
              ? unsaved.total > 0
                ? `${unsaved.total} not saved · storage unavailable`
                : "New data not saved · storage unavailable"
              : active
                ? "Response in progress"
                : "Tracking locally";
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [view, setView] = useState<View>("overview");
  const focusAfterNavigation = useRef<View | null>(null);
  function navigate(next: View) {
    focusAfterNavigation.current = next === "overview" ? view : "overview";
    setView(next);
  }
  useLayoutEffect(() => {
    const target = focusAfterNavigation.current;
    if (!target) return;
    focusAfterNavigation.current = null;
    if (panel.current) panel.current.scrollTop = 0;
    panel.current?.querySelector<HTMLButtonElement>(`[data-destination="${target}"]`)?.focus();
  }, [view]);
  function close() {
    panel.current?.hidePopover();
    setView("overview");
    if (details.current) details.current.open = false;
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    // Escape dismisses the disclosure from any focused descendant without handling host-page keys.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <details
      ref={details}
      onKeyDown={(event) => {
        if (event.key === "Escape" && details.current?.open) {
          event.stopPropagation();
          close();
        }
      }}
      onToggle={(event) => {
        if (event.target !== details.current) return;
        if (details.current?.open) panel.current?.showPopover();
        else {
          panel.current?.hidePopover();
          setView("overview");
        }
      }}
    >
      <summary ref={trigger} className="indicator">
        <Leaf size={15} className={css({ color: "green" })} />
        <strong>EcoTrace AI</strong>
        <span className={muted}>
          {totals.electricityWh !== null && totals.waterMl !== null
            ? `Est. ${totals.electricityWh.toFixed(2)} Wh · ${totals.waterMl.toFixed(2)} mL`
            : paused
              ? "Paused"
              : active
                ? "In progress"
                : "No estimate"}
        </span>
        <ChevronDown size={13} />
      </summary>
      <section
        popover="manual"
        ref={panel}
        className="panel"
        aria-label={
          view === "overview"
            ? "Estimated conversation totals"
            : view === "settings"
              ? "Settings"
              : "About estimates"
        }
      >
        <header className={spread}>
          {view === "overview" ? (
            <div className={row}>
              <span className="mark">
                <Leaf size={18} />
              </span>
              <div>
                <strong>EcoTrace AI</strong>
                <div className={muted}>Estimated conversation footprint</div>
              </div>
            </div>
          ) : (
            <div className={row}>
              <button
                data-destination="overview"
                aria-label="Back to overview"
                onClick={() => navigate("overview")}
              >
                <ArrowLeft size={17} />
              </button>
              <strong>{view === "settings" ? "Settings" : "About estimates"}</strong>
            </div>
          )}
          <div className={row}>
            {view === "overview" && (
              <button
                data-destination="settings"
                aria-label="Settings"
                onClick={() => navigate("settings")}
              >
                <Settings size={16} />
              </button>
            )}
            <button aria-label="Close footprint panel" onClick={close}>
              <X size={16} />
            </button>
          </div>
        </header>
        {view === "overview" && (
          <>
            <div
              className={css({
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: "2",
              })}
            >
              <Metric icon={Zap} label="Electricity" value={totals.electricityWh} unit="Wh" />
              <Metric icon={Droplets} label="Water" value={totals.waterMl} unit="mL" />
            </div>
            <Coverage
              totals={totals}
              unmatched={unmatched}
              unsaved={storage === "ready" ? 0 : unsaved.conversation}
            />
            <footer className={spread + " separated"}>
              <output className={row}>
                <i
                  className={
                    paused || storage !== "ready" || clearing !== "idle" ? "dot paused" : "dot"
                  }
                />
                {status}
              </output>
              <button data-destination="about" onClick={() => navigate("about")}>
                <Info size={14} />
                About estimates
              </button>
            </footer>
          </>
        )}
        {view === "about" && (
          <>
            <div className={spread}>
              <span className={row}>
                <Cloud size={15} />
                Carbon emissions
              </span>
              <span className={muted}>Unavailable</span>
            </div>
            <div>
              <p>
                Illustrative estimates use the June 2025 ChatGPT average for each eligible completed
                text request. Actual consumption varies. The water boundary and statistical
                uncertainty are undisclosed.
              </p>
              <a href={june2025Baseline.source.url} target="_blank" rel="noreferrer">
                {june2025Baseline.source.author}, {june2025Baseline.source.title}
              </a>{" "}
              · v{june2025Baseline.version}
            </div>
            <p>
              Observations stay in this browser&apos;s extension storage until you clear them.
              Totals cover requests observed while tracking was on.
            </p>
          </>
        )}
        {view === "settings" && (
          <>
            <label className={row}>
              <input type="checkbox" checked={responseIndicators} onChange={toggleIndicators} />{" "}
              Show estimates beside responses
            </label>
            <div className="controls">
              <button onClick={togglePause}>
                {paused ? <Play size={14} /> : <Pause size={14} />}{" "}
                {paused ? "Resume observation" : "Pause observation"}
              </button>
              {hasRecords && (
                <button onClick={async () => exportMetadata(await exportRecords())}>
                  <Download size={14} />
                  Export metadata
                </button>
              )}
              {(hasRecords || unmatched.any || clearing !== "idle") && (
                <button onClick={clear} disabled={clearing === "pending"}>
                  <Trash2 size={14} />
                  {clearing === "pending" ? "Clearing observations" : "Clear observations"}
                </button>
              )}
            </div>
            {clearing === "pending" && (
              <p className={muted}>
                Saved observations will be deleted once extension storage responds. Until then they
                remain saved.
              </p>
            )}
            {clearing === "failed" && (
              <p className={muted}>
                Saved observations could not be deleted and remain in extension storage.
              </p>
            )}
            {storage === "unavailable" && (
              <p className={muted}>
                Extension storage is unavailable. Observations from this page are kept only until it
                closes{hasRecords ? ", and export includes only them" : ""}.
                {!settingsKnown && " Observation stays paused until you resume it."}
              </p>
            )}
            {diagnostics}
          </>
        )}
      </section>
    </details>
  );
}
