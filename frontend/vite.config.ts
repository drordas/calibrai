import path from "path"
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Keep only woff2 font files from KaTeX CSS (supported by all modern browsers). */
function katexWoff2Only(): Plugin {
  return {
    name: "katex-woff2-only",
    enforce: "pre",
    transform(code, id) {
      if (id.includes("katex/dist/katex.min.css")) {
        const cleaned = code
          .replace(/,url\(fonts\/[^)]+\.woff\) format\("woff"\)/g, "")
          .replace(/,url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g, "");
        return { code: cleaned, map: null };
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [katexWoff2Only(), react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/katex")) {
            return "katex";
          }
          if (
            id.includes("node_modules/@codemirror") ||
            id.includes("node_modules/@uiw/react-codemirror") ||
            id.includes("node_modules/@lezer")
          ) {
            return "codemirror";
          }
          if (
            id.includes("node_modules/@radix-ui") ||
            id.includes("node_modules/@tanstack")
          ) {
            return "ui-libs";
          }
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/lucide-react/")
          ) {
            return "vendor";
          }
        },
      },
    },
  },
})

