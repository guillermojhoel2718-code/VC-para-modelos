import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const appDir = path.resolve(__dirname, "..");
const distDir = path.resolve(appDir, "dist");

console.log("==================================================");
console.log("  Verificador de Modo Offline (Sin CDN) - dist/");
console.log("==================================================");

if (!fs.existsSync(distDir)) {
    console.error(`[ERROR] El directorio dist/ no existe en: ${distDir}`);
    console.error("Ejecute primero 'npm run build' para generar dist/.");
    process.exit(1);
}

// Patrones o dominios típicos de CDNs externos
const CDN_PATTERNS = [
    /https?:\/\/cdn\.jsdelivr\.net/i,
    /https?:\/\/unpkg\.com/i,
    /https?:\/\/cdnjs\.cloudflare\.com/i,
    /https?:\/\/fonts\.googleapis\.com/i,
    /https?:\/\/fonts\.gstatic\.com/i,
    /https?:\/\/storage\.googleapis\.com/i,
    /https?:\/\/cdn\.skypack\.dev/i,
    /https?:\/\/esm\.sh/i,
    /https?:\/\/ajax\.googleapis\.com/i
];

const textExtensions = new Set([
    ".html",
    ".js",
    ".mjs",
    ".css",
    ".json",
    ".svg",
    ".map",
    ".txt"
]);

const violations = [];

function scanDirectory(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            scanDirectory(fullPath);
        } else {
            const ext = path.extname(entry.name).toLowerCase();
            if (!textExtensions.has(ext)) continue;

            const content = fs.readFileSync(fullPath, "utf8");
            const lines = content.split("\n");

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                for (const pattern of CDN_PATTERNS) {
                    const match = line.match(pattern);
                    if (match) {
                        violations.push({
                            file: path.relative(distDir, fullPath),
                            line: i + 1,
                            pattern: pattern.toString(),
                            snippet: line.trim().slice(0, 160)
                        });
                    }
                }
            }
        }
    }
}

scanDirectory(distDir);

if (violations.length > 0) {
    console.error(`\n[FALLA] Se detectaron ${violations.length} referencia(s) a CDNs externos en dist/:`);
    for (const v of violations) {
        console.error(`  - ${v.file}:${v.line} [${v.pattern}] -> ${v.snippet}`);
    }
    console.error("\nCorrija los archivos para que todos los recursos se descarguen localmente.\n");
    process.exit(1);
} else {
    console.log("\n[OK] Verificación offline exitosa:");
    console.log("  No se encontraron referencias a CDNs externos en dist/.");
    console.log("  La aplicación cumple con el requisito de funcionamiento 100% offline.\n");
    process.exit(0);
}
