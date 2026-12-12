import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: "../extension/vad",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": process.env.BACKEND_URL ?? "http://127.0.0.1:8000",
    },
  },
});
