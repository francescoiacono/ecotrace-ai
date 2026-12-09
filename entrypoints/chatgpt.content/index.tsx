import { createRoot } from "react-dom/client";
import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import { createSession } from "../../src/content/session";
import { june2025Baseline } from "../../src/estimation/profile";
import { connectStore } from "../../src/messaging/client";
import { createDebug } from "../../src/platforms/chatgpt/debug";
import { conversationId } from "../../src/platforms/chatgpt/dom";
import { observeChatGPT } from "../../src/platforms/chatgpt/observe";
import { mountChatGPTWidget } from "../../src/platforms/chatgpt/widget";
import { Diagnostics } from "../../src/ui/Diagnostics";
import { Widget } from "../../src/ui/Widget";
import styles from "./style.css?inline";

function label(electricity: number, water: number) {
  return `Est. ${electricity.toFixed(2)} Wh · ${water.toFixed(2)} mL`;
}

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
    const root = createRoot(shadow);
    let preferences = { paused: true, responseIndicators: false };
    const debug = import.meta.env.MODE === "development" ? createDebug(render) : undefined;
    const adapter = observeChatGPT(
      (observation, reply) => {
        const record = session.observe(observation);
        const { electricity, water } = record?.impact ?? {};
        if (reply && record?.conversationId && electricity?.value != null && water?.value != null)
          integration.bind(
            record.attemptId,
            reply,
            record.conversationId,
            label(electricity.value, water.value),
          );
      },
      debug,
      (conversation) => session.unmatched(conversation),
    );
    // One session per page load. Reconnecting keeps it, so the store still recognizes this page's attempts.
    const sessionId = crypto.randomUUID();
    const store = connectStore({
      connect: () => browser.runtime.connect({ name: sessionId }),
      onChanged: (message) => session.changed(message.settings),
      onStorage: (available) => session.storageAvailable(available),
      onReconnect: () => session.reconnected(),
    });
    const session = createSession({
      store,
      profile: june2025Baseline,
      onChange: render,
      onPreferences(next) {
        preferences = next;
        adapter.setPaused(next.paused);
        integration.enable(next.responseIndicators);
        render();
      },
      onCleared(cancelActive) {
        // Cancel an attempt in progress when its record no longer exists anywhere.
        if (cancelActive) {
          adapter.setPaused(true);
          adapter.setPaused(preferences.paused);
        }
        integration.reset();
      },
      onDiscard: (attemptId) => integration.forget(attemptId),
    });
    // Observe nothing until the saved pause state is known.
    adapter.setPaused(true);
    // The store may be unreachable. Observe with defaults rather than never.
    const fallback = setTimeout(() => session.unreachable(), 5_000);

    function render() {
      const current = conversationId(location.pathname);
      const view = session.view();
      integration.restore(
        view.restorable.flatMap((record) =>
          record.conversationId &&
          record.responseId &&
          record.impact.electricity.value !== null &&
          record.impact.water.value !== null
            ? [
                {
                  key: record.attemptId,
                  responseId: record.responseId,
                  conversation: record.conversationId,
                  label: label(record.impact.electricity.value, record.impact.water.value),
                },
              ]
            : [],
        ),
      );
      root.render(
        <Widget
          key={location.pathname}
          responseIndicators={preferences.responseIndicators}
          toggleIndicators={() =>
            session.setPreference("responseIndicators", !preferences.responseIndicators)
          }
          diagnostics={
            import.meta.env.MODE === "development" && debug ? (
              <Diagnostics records={view.records} debug={debug} />
            ) : null
          }
          conversationId={current}
          records={view.records}
          hasRecords={view.hasRecords}
          storage={view.storage}
          clearing={view.clearing}
          settingsKnown={view.settingsKnown}
          unsaved={view.unsaved}
          exportRecords={session.exportRecords}
          unmatched={view.unmatched}
          paused={preferences.paused}
          togglePause={() => session.setPreference("paused", !preferences.paused)}
          clear={() => void session.clear()}
        />,
      );
    }
    session.load(conversationId(location.pathname));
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
        session.load(conversationId(location.pathname));
        render();
      },
      { signal: ctx.signal },
    );
    ctx.onInvalidated(() => {
      clearTimeout(fallback);
      adapter.dispose();
      store.dispose();
      session.dispose();
      root.unmount();
      integration.dispose();
    });
  },
});
