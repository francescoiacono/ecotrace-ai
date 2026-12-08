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
          brand: { value: "#46A36C" },
          surface: { value: "#ffffff" },
          surfaceDark: { value: "#292929" },
          ink: { value: "#262626" },
          inkDark: { value: "#f0f0f0" },
          edge: { value: "#d6d6d6" },
          edgeDark: { value: "#535353" },
          card: { value: "#f2f3f2" },
          cardDark: { value: "#353535" },
          muted: { value: "#555b57" },
          mutedDark: { value: "#c7cbc8" },
          green: { value: "#287349" },
          greenDark: { value: "#70c88d" },
          tint: { value: "#e6f2e9" },
          tintDark: { value: "#203e2f" },
          electricity: { value: "#936216" },
          electricityDark: { value: "#DCA23E" },
          water: { value: "#276abb" },
          waterDark: { value: "#60A5FA" },
          focusRing: { value: "#0057ad" },
          focusRingDark: { value: "#95caff" },
        },
      },
    },
  },
});
