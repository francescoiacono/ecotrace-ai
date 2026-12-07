import { defineConfig } from "@pandacss/dev";

export default defineConfig({
  presets: ["@pandacss/preset-base", "@pandacss/preset-panda"],
  include: ["./src/ui/**/*.tsx"],
  outdir: "styled-system",
  cssVarRoot: ":host",
  theme: {
    extend: {
      tokens: {
        colors: {
          surface: { value: "light-dark(#ffffff, #17251f)" },
          ink: { value: "light-dark(#17382b, #ebf7ee)" },
          edge: { value: "light-dark(#587666, #9fb9a9)" },
          focusRing: { value: "light-dark(#0057ad, #95caff)" },
        },
      },
    },
  },
});
