import { css } from "../../styled-system/css";

export function Widget() {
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
        Footprint estimates are unavailable. This version does not track requests or read messages.
      </p>
    </details>
  );
}
