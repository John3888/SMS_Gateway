import type { Config } from "tailwindcss";
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["var(--font-plex)", "system-ui", "sans-serif"] },
      colors: {
        ink: "#13211e", panel: "#f5f6f2", line: "#dfe3da",
        sent: "#0f766e", failed: "#b4352f", warn: "#b7791f",
      },
    },
  },
  plugins: [],
} satisfies Config;
