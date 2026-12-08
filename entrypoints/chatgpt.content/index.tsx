import { createRoot } from "react-dom/client";
import { defineContentScript } from "wxt/utils/define-content-script";
import { Widget } from "../../src/ui/Widget";
import { createDebug } from "../../src/platforms/chatgpt/debug";
import { observeChatGPT } from "../../src/platforms/chatgpt/observe";
import { estimate, type EstimatedObservation } from "../../src/estimation/estimate";
import { june2025Baseline } from "../../src/estimation/profile";
import { conversationId } from "../../src/platforms/chatgpt/dom";
import styles from "./style.css?inline";

export default defineContentScript({
  matches: ["https://chatgpt.com/*"],
  main(ctx) {
    const host = document.createElement("ecotrace-widget");
    const shadow = host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    shadow.adoptedStyleSheets = [sheet];

    document.body.append(host);
    let root = createRoot(shadow);
    let paused = false;
    const records = new Map<string, EstimatedObservation>();
    const debug = import.meta.env.MODE === "development" ? createDebug(render) : undefined;
    const adapter = observeChatGPT((record) => {
      records.set(record.attemptId, { ...record, impact: estimate(record, june2025Baseline) });
      const oldest = records.keys().next().value;
      if (records.size > 20 && oldest) records.delete(oldest);
      render();
    }, debug);
    function render() {
      root.render(
        <Widget
          conversationId={conversationId(location.pathname)}
          debug={debug}
          records={[...records.values()]}
          paused={paused}
          togglePause={() => {
            paused = !paused;
            adapter.setPaused(paused);
            render();
          }}
          clear={() => {
            adapter.setPaused(true);
            records.clear();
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
        root.unmount();
        document.body.append(host);
        root = createRoot(shadow);
        render();
      },
      { signal: ctx.signal },
    );
    ctx.onInvalidated(() => {
      adapter.dispose();
      root.unmount();
      host.remove();
    });
  },
});
