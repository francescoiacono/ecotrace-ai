import { defineConfig } from "vite-plus";

export default defineConfig({
  test: { hookTimeout: 60_000, testTimeout: 15_000 },
  lint: {
    ignorePatterns: ["styled-system/**", ".output/**", ".wxt/**"],
    plugins: ["typescript", "react", "jsx-a11y"],
  },
});
