import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const appDir = path.resolve(__dirname, "..");
const rootDir = path.resolve(appDir, "..");

const SUPPORTED_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp"]);
const GIT_SIZE_LIMIT_BYTES = 50 * 1024 * 1024; // 50 MB

/**
 * Convierte un nombre de archivo en un título legible.
 * @param {string} filename
 * @returns {string}
 */
export function deriveTitle(filename) {
    const parsed = path.parse(filename).name;
    let clean = parsed
        .replace(/_+/g, " ")
        .replace(/\s*-\s*/g, " - ")
        .replace(/\s+/g, " ")
        .trim();

    // Si todo está en mayúsculas o minúsculas, capitalizar palabras clave para legibilidad
    if (clean === clean.toUpperCase() || clean === clean.toLowerCase()) {
        clean = clean
            .toLowerCase()
            .split(" ")
            .map((word) => {
                if (["de", "del", "la", "el", "los", "las", "y", "en", "a"].includes(word)) return word;
                if (["ihs", "bn", "tt", "msi", "dinal", "pdf"].includes(word)) return word.toUpperCase();
                return word.charAt(0).toUpperCase() + word.slice(1);
            })
            .join(" ");
    }

    return clean;
}

/**
 * Sincroniza una carpeta fuente a la carpeta destino pública.
 * @param {string} sourceDir
 * @param {string} targetDir
 * @param {string} jsonFilename
 * @param {string} categoryLabel
 */
function syncFolder(sourceDir, targetDir, jsonFilename, categoryLabel) {
    console.log(`\n--- Sincronizando ${categoryLabel} ---`);
    console.log(`Origen:  ${sourceDir}`);
    console.log(`Destino: ${targetDir}`);

    if (!fs.existsSync(sourceDir)) {
        console.warn(`[AVISO] No existe el directorio de origen: ${sourceDir}`);
        return { total: 0, copied: 0, unchanged: 0, heavyFiles: [] };
    }

    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }

    const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
    const items = [];
    let copiedCount = 0;
    let unchangedCount = 0;
    const heavyFiles = [];

    for (const entry of entries) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

        const srcPath = path.join(sourceDir, entry.name);
        const destPath = path.join(targetDir, entry.name);
        const srcStat = fs.statSync(srcPath);

        const isHeavy = srcStat.size > GIT_SIZE_LIMIT_BYTES;
        const sizeMB = parseFloat((srcStat.size / (1024 * 1024)).toFixed(2));

        if (isHeavy) {
            heavyFiles.push({
                name: entry.name,
                path: destPath,
                relPath: path.relative(rootDir, destPath).replace(/\\/g, "/"),
                sizeMB
            });
        }

        let needsCopy = true;
        if (fs.existsSync(destPath)) {
            const destStat = fs.statSync(destPath);
            if (destStat.size === srcStat.size && Math.abs(srcStat.mtimeMs - destStat.mtimeMs) < 1000) {
                needsCopy = false;
            }
        }

        if (needsCopy) {
            fs.copyFileSync(srcPath, destPath);
            fs.utimesSync(destPath, srcStat.atime, srcStat.mtime);
            copiedCount++;
            console.log(`  [COPIADO] ${entry.name} (${sizeMB} MB)`);
        } else {
            unchangedCount++;
            console.log(`  [AL DÍA]   ${entry.name} (${sizeMB} MB)`);
        }

        // Excluir archivos que contengan "logo" del JSON descriptor (son assets de interfaz, no documentos)
        if (jsonFilename === "documentos.json" && entry.name.toLowerCase().includes("logo")) {
            console.log(`  [EXCLUIDO DE ${jsonFilename}] ${entry.name}`);
            continue;
        }

        const tipo = ext === ".pdf" ? "pdf" : "imagen";
        const titulo = deriveTitle(entry.name);

        items.push({
            titulo,
            archivo: entry.name,
            tipo,
            tamanoMB: sizeMB
        });
    }

    // Ordenar alfabéticamente por título
    items.sort((a, b) => a.titulo.localeCompare(b.titulo, "es", { sensitivity: "base" }));

    // Guardar JSON descriptor
    const jsonPath = path.join(targetDir, jsonFilename);
    fs.writeFileSync(jsonPath, JSON.stringify(items, null, 2), "utf-8");
    console.log(`  [JSON] Guardado descriptor con ${items.length} entradas en ${path.basename(jsonPath)}`);

    return {
        total: items.length,
        copied: copiedCount,
        unchanged: unchangedCount,
        heavyFiles
    };
}

export function syncAllContent() {
    console.log("==================================================");
    console.log("  Sincronizador de Contenido (Documentos y Planos)");
    console.log("==================================================");

    const docSrc = path.resolve(rootDir, "documentos");
    const docTarget = path.resolve(appDir, "public", "documentos");
    const docResult = syncFolder(docSrc, docTarget, "documentos.json", "Documentos");

    const planoSrc = path.resolve(rootDir, "planos");
    const planoTarget = path.resolve(appDir, "public", "planos");
    const planoResult = syncFolder(planoSrc, planoTarget, "planos.json", "Planos");

    console.log("\n==================================================");
    console.log("  Resumen de Sincronización");
    console.log("==================================================");
    console.log(`Documentos: ${docResult.total} archivos (${docResult.copied} copiados, ${docResult.unchanged} sin cambios)`);
    console.log(`Planos:     ${planoResult.total} archivos (${planoResult.copied} copiados, ${planoResult.unchanged} sin cambios)`);

    const allHeavy = [...docResult.heavyFiles, ...planoResult.heavyFiles];
    if (allHeavy.length > 0) {
        console.log("\n⚠️  ARCHIVOS SUPERIORES A 50 MB DETECTADOS (Atención Git/GitHub):");
        for (const file of allHeavy) {
            console.log(`   - ${file.name}: ${file.sizeMB} MB (Ruta: ${file.relPath})`);
        }
        console.log("   Estos archivos deben agregarse a .gitignore para no exceder los límites de GitHub.");
    } else {
        console.log("\n✓ No se detectaron archivos mayores a 50 MB.");
    }
    console.log("==================================================");
}

// Ejecución directa si se invoca con node
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
    syncAllContent();
}
