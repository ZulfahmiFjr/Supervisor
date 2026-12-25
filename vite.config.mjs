import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_PORT = process.env.ATLAS_WEB_PORT || "8080";
const TARGET = `http://127.0.0.1:${WEB_PORT}`;

export default defineConfig({
    plugins: [tailwindcss()],
    server: {
        port: 5173,
        host: true,
        proxy: {
            "/config.json": TARGET,
            "/health": TARGET,
            "/tiles": TARGET,
            "/api": TARGET,
        },
    },
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
        },
    },
});
