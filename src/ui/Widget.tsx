import { css } from "../../styled-system/css";

import type { Observation } from "../domain/contracts";
import { Diagnostics } from "./Diagnostics";

import type { AdapterDebug } from "../platforms/chatgpt/debug";

interface WidgetProps {
  debug: AdapterDebug | undefined;
  records: Observation[];
  paused: boolean;
  togglePause: () => void;
  clear: () => void;
}

export function Widget({ debug, records, paused, togglePause, clear }: WidgetProps) {
  function exportMetadata() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(records, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "ecotrace-observations.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <details
      className={css({
        backgroundColor: "surface",
        color: "ink",
        border: "1px solid",
        borderColor: "edge",
        borderRadius: "md",
        boxShadow: "sm",
        fontFamily: "system-ui, sans-serif",
        fontSize: "14px",
        lineHeight: "1.5",
        maxHeight: "65vh",
        overflowY: "auto",
        overflowWrap: "anywhere",
        maxWidth: "min(264px, calc(100vw - 24px))",
      })}
    >
      <summary
        className={css({
          cursor: "pointer",
          paddingInline: "3",
          paddingBlock: "2",
          fontWeight: "semibold",
          borderRadius: "md",
          _focusVisible: { outline: "3px solid", outlineColor: "focusRing", outlineOffset: "2px" },
        })}
      >
        EcoTrace AI
      </summary>
      <p className={css({ margin: "0", paddingInline: "3", paddingBottom: "3" })}>
        Footprint estimates are unavailable.{" "}
        {paused ? "Observation is paused." : "Observation is active in this tab."}
      </p>
      <div className={css({ paddingInline: "3", paddingBottom: "3" })}>
        <button type="button" onClick={togglePause}>
          {paused ? "Resume observation" : "Pause observation"}
        </button>
        {records.length > 0 && (
          <div>
            <p>Recent attempts in this tab: {records.length}</p>
            <button type="button" onClick={clear}>
              Clear observations
            </button>
            <button type="button" onClick={exportMetadata}>
              Export metadata
            </button>
          </div>
        )}
        {import.meta.env.MODE === "development" && debug && (
          <Diagnostics records={records} debug={debug} />
        )}
      </div>
    </details>
  );
}
