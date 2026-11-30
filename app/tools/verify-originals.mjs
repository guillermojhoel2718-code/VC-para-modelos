import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");

export const EXPECTED_ORIGINALS = [
    {
        name: "Z_DEMO_COMPLETO.fbx",
        relPath: "fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx",
        expectedHash: "72276cc4a943f7e7968cfd6356ac99c5027ca5283ec37b071177f3cc148b7597",
        expectedSize: 108384240
    },
    {
        name: "Z_DEMO_EDUCACION_DETALLE.fbx",
        relPath: "fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx",
        expectedHash: "7b45b9cea50c09e7ff13ee508b16aa6fed57d97a4b54c429ec932bd5f27f54ea",
        expectedSize: 96965104
    }
];

export function computeSha256(filePath) {
    const fileBuffer = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(fileBuffer).digest("hex");
}

export function verifyOriginals() {
    console.log("==> Verificando integridad de archivos FBX originales...");
    let allValid = true;

    for (const item of EXPECTED_ORIGINALS) {
        const fullPath = path.resolve(projectRoot, item.relPath);
        if (!fs.existsSync(fullPath)) {
            console.error(`[ERROR] Archivo no encontrado: ${fullPath}`);
            allValid = false;
            continue;
        }

        const stats = fs.statSync(fullPath);
        const actualHash = computeSha256(fullPath);

        const sizeMatches = stats.size === item.expectedSize;
        const hashMatches = actualHash.toLowerCase() === item.expectedHash.toLowerCase();

        if (hashMatches && sizeMatches) {
            console.log(`[OK] ${item.name} (${stats.size} B) -> SHA-256: ${actualHash}`);
        } else {
            console.error(`[FALLO] ${item.name}`);
            if (!sizeMatches) {
                console.error(`  Tamano esperado: ${item.expectedSize}, actual: ${stats.size}`);
            }
            if (!hashMatches) {
                console.error(`  Hash esperado:   ${item.expectedHash}`);
                console.error(`  Hash actual:     ${actualHash}`);
            }
            allValid = false;
        }
    }

    if (!allValid) {
        console.error("\n[ERROR FATAL] Los archivos originales no coinciden con los registros en docs/pruebas.md");
        process.exit(1);
    }

    console.log("==> Integridad de originales verificada con exito.\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    verifyOriginals();
}
