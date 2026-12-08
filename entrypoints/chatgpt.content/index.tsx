import { Diagnostics } from "../../src/ui/Diagnostics";
import { createRoot } from "react-dom/client";
import { defineContentScript } from "wxt/utils/define-content-script";
import { Widget } from "../../src/ui/Widget";
import { createDebug } from "../../src/platforms/chatgpt/debug";
import { observeChatGPT } from "../../src/platforms/chatgpt/observe";
import { estimate, type EstimatedObservation } from "../../src/estimation/estimate";
import { june2025Baseline } from "../../src/estimation/profile";
import { conversationId } from "../../src/platforms/chatgpt/dom";
import { mountChatGPTWidget } from "../../src/platforms/chatgpt/widget";
import styles from "./style.css?inline";

export default defineContentScript({
  matches: ["https://chatgpt.com/*"],
  main(ctx) {
    const host = document.createElement("ecotrace-widget");
    const shadow = host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    shadow.adoptedStyleSheets = [sheet];

    const integration = mountChatGPTWidget(host, () => {
      // Removing an entire composer subtree also dismisses its top-layer popover.
      shadow.querySelector<HTMLElement>("details[open] > [popover]")?.showPopover();
    });
    let responseIndicators = false;
    const root = createRoot(shadow);
    let paused = false;
    const records = new Map<string, EstimatedObservation>();
    // Counts only: request actions per conversation that never correlated with a new request.
    const untracked = new Map<string, number>();
    const debug = import.meta.env.MODE === "development" ? createDebug(render) : undefined;
    const adapter = observeChatGPT((record, reply) => {
      const impact = estimate(record, june2025Baseline);
      records.set(record.attemptId, { ...record, impact });
      if (
        reply &&
        record.conversationId &&
        impact.electricity.value !== null &&
        impact.water.value !== null
      ) {
        integration.bind(
          record.attemptId,
          reply,
          record.conversationId,
          `Est. ${impact.electricity.value.toFixed(2)} Wh · ${impact.water.value.toFixed(2)} mL`,
        );
      }
      const oldest = records.keys().next().value;
      if (records.size > 20 && oldest) {
        records.delete(oldest);
        integration.forget(oldest);
      }
      render();
    }, debug, (id) => {
      if (!id) return;
      untracked.set(id, (untracked.get(id) ?? 0) + 1);
      render();
    });
    function render() {
      root.render(
        <Widget
          key={location.pathname}
          responseIndicators={responseIndicators}
          toggleIndicators={() => {
            responseIndicators = !responseIndicators;
            integration.enable(responseIndicators);
            render();
          }}
          diagnostics={
            import.meta.env.MODE === "development" && debug ? (
              <Diagnostics records={[...records.values()]} debug={debug} />
            ) : null
          }
          conversationId={conversationId(location.pathname)}
          records={[...records.values()]}
          untrackedActions={untracked.get(conversationId(location.pathname) ?? "") ?? 0}
          paused={paused}
          togglePause={() => {
            paused = !paused;
            adapter.setPaused(paused);
            render();
          }}
          clear={() => {
            adapter.setPaused(true);
            records.clear();
            untracked.clear();
            integration.reset();
            adapter.setPaused(paused);
            render();
          }}
        />,
      );
    }
    render();
    let mountedPath = location.pathname;
    // Fires after a history entry commits. A metadata download keeps the current entry.
    window.navigation.addEventListener(
      "currententrychange",
      () => {
        if (mountedPath === location.pathname) return;
        mountedPath = location.pathname;
        adapter.navigate();
        integration.reset();
        integration.schedule();
        render();
      },
      { signal: ctx.signal },
    );
    ctx.onInvalidated(() => {
      adapter.dispose();
      root.unmount();
      integration.dispose();
    });
  },
});
