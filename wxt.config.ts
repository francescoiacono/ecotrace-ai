import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  webExt: { disabled: true },
  manifest: {
    name: "EcoTrace AI",
    description: "A local-first environmental footprint widget for ChatGPT.",
  },
});
