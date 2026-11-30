import { defineConfig } from "vite";

// base relativo: el build funciona desde cualquier carpeta/servidor local (portabilidad)
export default defineConfig({
    base: "./",
    server: { port: 5173, open: false },
    preview: { port: 5173 },
    build: { outDir: "dist", assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 }
});
