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
import { conversationTotals, type EstimatedObservation } from "../estimation/estimate";
import { june2025Baseline } from "../estimation/profile";

type View = "overview" | "settings" | "about";

interface WidgetProps {
  diagnostics: ReactNode;
  records: EstimatedObservation[];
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

function exportMetadata(records: EstimatedObservation[]) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(records, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "ecotrace-observations.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Widget({
  diagnostics,
  records,
  conversationId,
  paused,
  togglePause,
  clear,
  responseIndicators,
  toggleIndicators,
}: WidgetProps) {
  const totals = conversationTotals(records, conversationId, june2025Baseline);
  const count = totals.estimated + totals.unestimated;
  const active = records.some(
    (record) => record.conversationId === conversationId && record.endedAtMs === null,
  );
  const status = paused ? "Tracking paused" : active ? "Response in progress" : "Tracking locally";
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
            <div>
              <div className={spread}>
                <strong>Estimation coverage</strong>
                <span>
                  {totals.estimated} of {count} {count === 1 ? "request" : "requests"}
                </span>
              </div>
              <progress
                aria-label="Estimation coverage"
                aria-valuetext={`${totals.estimated} of ${count} requests estimated`}
                max={count || 1}
                value={totals.estimated}
              />
            </div>
            <footer className={spread + " separated"}>
              <output className={row}>
                <i className={paused ? "dot paused" : "dot"} />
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
            <p>Totals cover only the latest 20 observed attempts across this tab.</p>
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
              {records.length > 0 && (
                <>
                  <button onClick={() => exportMetadata(records)}>
                    <Download size={14} />
                    Export metadata
                  </button>
                  <button onClick={clear}>
                    <Trash2 size={14} />
                    Clear observations
                  </button>
                </>
              )}
            </div>
            {diagnostics}
          </>
        )}
      </section>
    </details>
  );
}
