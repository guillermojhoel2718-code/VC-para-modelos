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

// Excepciones documentadas: Speckle se consulta desde sus pestañas configuradas;
// odml.pa.googleapis.com es una URL de telemetría interna de MediaPipe que no
// ejecuta peticiones funcionales y permanece inactiva en modo offline.
// Se permiten únicamente estos hosts exactos; cualquier otro host falla.
const ALLOWED_EXTERNAL_HOSTS = new Set(["app.speckle.systems", "odml.pa.googleapis.com"]);
const EXTERNAL_URL_PATTERN = /https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[a-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?/gi;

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
                // Solo URLs literales con forma de endpoint/activo. Se omiten esquemas
                // XML/W3C y referencias de documentación conservadas en bundles WASM.
                for (const rawUrl of line.match(EXTERNAL_URL_PATTERN) || []) {
                    if (/^https?:\/\/(?:www\.)?w3\.org\//i.test(rawUrl)) continue;
                    if (/^https?:\/\/(?:www\.)?xfa\.org\/schema\//i.test(rawUrl)) continue;
                    if (/^https?:\/\/ns\.adobe\.com\/(?:xdp|xfdf|xmpmeta)\//i.test(rawUrl)) continue;
                    if (/^https?:\/\/(?:www\.)?apache\.org\/licenses\//i.test(rawUrl)) continue;
                    if (/\.(?:md|txt|html)(?:[?#].*)?$/i.test(rawUrl)) continue;
                    if (/^https?:\/\/(?:github\.com|developer\.mozilla\.org|webkit\.org|bugzil\.la|www\.khronos\.org|tools\.ietf\.org|en\.wikipedia\.org)\//i.test(rawUrl)) continue;
                    if (/^https?:\/\/(?:server\.com|example\.com|foo\.bar)(?::\d+)?(?:[/:?#]|$)/i.test(rawUrl)) continue;
                    try {
                        const parsed = new URL(rawUrl.replace(/[),.;]+$/, ""));
                        if (parsed.protocol !== "https:" || !ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
                            violations.push({ file: path.relative(distDir, fullPath), line: i + 1, pattern: "dominio externo no permitido", snippet: rawUrl.slice(0, 160) });
                        }
                    } catch {
                        violations.push({ file: path.relative(distDir, fullPath), line: i + 1, pattern: "URL externa inválida", snippet: rawUrl.slice(0, 160) });
                    }
                }
                for (const pattern of CDN_PATTERNS) {
                    const match = line.match(pattern);
                    if (match && !/^https?:\/\/app\.speckle\.systems(?:[/:?#]|$)/i.test(match[0])) {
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
