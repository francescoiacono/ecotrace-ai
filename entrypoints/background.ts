import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { startStore } from "../src/background/service";
import { june2025Baseline } from "../src/estimation/profile";

export default defineBackground(() => {
  const store = startStore({ indexedDB, profile: june2025Baseline });
  // Only this extension's own ChatGPT content script may connect.
  browser.runtime.onConnect.addListener((port) => {
    if (
      port.sender?.id !== browser.runtime.id ||
      !port.sender.url?.startsWith("https://chatgpt.com/")
    )
      return port.disconnect();
    store.connect(port);
  });
});
