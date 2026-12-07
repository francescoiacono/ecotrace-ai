import { createRoot } from "react-dom/client";
import { defineContentScript } from "wxt/utils/define-content-script";
import { Widget } from "../../src/ui/Widget";
import styles from "./style.css?inline";

export default defineContentScript({
  matches: ["https://chatgpt.com/*"],
  main(ctx) {
    const host = document.createElement("ecotrace-widget");
    const shadow = host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    shadow.adoptedStyleSheets = [sheet];

    function mount() {
      document.body.append(host);
      const root = createRoot(shadow);
      root.render(<Widget />);
      return root;
    }

    let root = mount();
    ctx.addEventListener(window, "wxt:locationchange", ({ newUrl, oldUrl }) => {
      if (newUrl.pathname === oldUrl.pathname) return;
      root.unmount();
      root = mount();
    });
    ctx.onInvalidated(() => {
      root.unmount();
      host.remove();
    });
  },
});
