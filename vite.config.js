import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [sveltekit(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    watch: {
      // Electron 메인·프리로드는 Vite가 아니라 esbuild로 번들한다
      ignored: ["**/electron/**", "**/dist-electron/**", "**/release/**"],
    },
  },
});
