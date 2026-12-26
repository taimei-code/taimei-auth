import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "tailwindcss";
import formsPlugin from "@tailwindcss/forms";

const dir = path.dirname(fileURLToPath(import.meta.url));

export const PRODUCTION_CONTENT_GLOBS = [
  path.join(dir, "index.html"),
  path.join(dir, "src/**/*.ts"),
];

const config: Config = {
  darkMode: ["class"],
  content: PRODUCTION_CONTENT_GLOBS,
  theme: {
    extend: {
      colors: {
        blue: {
          "400": "#2589FE",
          "500": "#0070F3",
          "600": "#2F6FEB",
        },
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
      },
      minHeight: {
        target: "var(--target-size)",
        control: "max(2.5rem, var(--target-size))",
        "control-xs": "max(2rem, var(--target-size))",
        "control-sm": "max(2.25rem, var(--target-size))",
      },
      minWidth: {
        target: "var(--target-size)",
      },
      borderColor: {
        DEFAULT: "hsl(var(--border))",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [formsPlugin],
};
export default config;
