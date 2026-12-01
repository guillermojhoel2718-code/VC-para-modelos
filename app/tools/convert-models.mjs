import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import convertFbx from "fbx2gltf";
import { verifyOriginals, computeSha256 } from "./verify-originals.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const defaultRegistryPath = path.resolve(appRoot, "public/models/modelos.json");

export const DEFAULT_REGISTRY = Object.freeze([
    {
        key: "complejo",
        nombre: "Complejo",
        glb: "models/complejo/centro_san_luis_complejo_v1.glb",
        fbx: "models/complejo/centro_san_luis_complejo_v1.fbx",
        origen: "../fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx",
        orden: 1,
        upAxis: "z"
    },
    {
        key: "educacion",
        nombre: "Edificio de Educación",
        glb: "models/educacion/educacion_detalle_v1.glb",
        fbx: "models/educacion/educacion_detalle_v1.fbx",
        origen: "../fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx",
        orden: 2,
        upAxis: "z"
    }
]);

function formatBytes(bytes) {
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

/**
 * Parsea argumentos CLI: --only <key>, --registry <ruta>, --force
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
    let onlyKey = null;
    let registryPath = null;
    let force = false;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--only") {
            onlyKey = argv[i + 1] ?? null;
            i++;
        } else if (arg.startsWith("--only=")) {
            onlyKey = arg.slice("--only=".length) || null;
        } else if (arg === "--registry") {
            registryPath = argv[i + 1] ?? null;
            i++;
        } else if (arg.startsWith("--registry=")) {
            registryPath = arg.slice("--registry=".length) || null;
        } else if (arg === "--force") {
            force = true;
        }
    }

    return { onlyKey, registryPath, force };
}

/**
 * Lee y valida modelos.json desde disco (o retorna el respaldo interno si no existe).
 */
export function loadModelRegistryFile(registryFilePath = defaultRegistryPath) {
    if (registryFilePath && fs.existsSync(registryFilePath)) {
        const rawText = fs.readFileSync(registryFilePath, "utf8");
        const parsed = JSON.parse(rawText);
        if (!Array.isArray(parsed) || parsed.length === 0) {
            throw new Error(`El registro ${registryFilePath} debe contener un arreglo no vacío de modelos.`);
        }
        const entries = parsed
            .filter((item) => item && typeof item.key === "string" && item.key.trim().length > 0)
            .map((item, idx) => ({
                ...item,
                key: item.key.trim(),
                nombre: item.nombre?.trim() || item.key.trim(),
                orden: Number.isFinite(Number(item.orden)) ? Number(item.orden) : idx + 1,
                upAxis: item.upAxis === "y" ? "y" : "z"
            }));
        entries.sort((a, b) => a.orden - b.orden);
        return entries;
    }

    return DEFAULT_REGISTRY.map((entry) => ({ ...entry }));
}

/**
 * Resuelve las rutas absolutas de origen (relativa a app/), fbx y glb (relativas a app/public/).
 */
export function resolveModelPaths(entry, baseAppDir = appRoot) {
    const publicDir = path.resolve(baseAppDir, "public");
    const cleanGlb = String(entry.glb || "").replace(/^\/+/, "");
    const cleanFbx = String(entry.fbx || "").replace(/^\/+/, "");

    if (!cleanGlb) {
        throw new Error(`El modelo "${entry.key}" no define el campo "glb" en modelos.json.`);
    }

    const glbPath = path.resolve(publicDir, cleanGlb);
    const backupFbxPath = cleanFbx ? path.resolve(publicDir, cleanFbx) : null;
    const sourceFbxPath = entry.origen ? path.resolve(baseAppDir, entry.origen) : null;

    return {
        key: entry.key,
        name: entry.nombre || entry.key,
        upAxis: entry.upAxis || "z",
        sourceFbxPath,
        backupFbxPath,
        glbPath
    };
}

/**
 * Determina si el GLB ya está al día respecto al FBX de entrada usando mtime y hash SHA-256.
 */
export function isConversionUpToDate({ inputFbxPath, backupFbxPath, glbPath }) {
    if (!fs.existsSync(inputFbxPath) || !fs.existsSync(glbPath)) {
        return false;
    }

    const inputStats = fs.statSync(inputFbxPath);
    const glbStats = fs.statSync(glbPath);
    if (glbStats.size <= 0) {
        return false;
    }

    // Vía rápida: el GLB fue generado después de la última modificación del FBX de origen
    if (glbStats.mtimeMs >= inputStats.mtimeMs) {
        if (!backupFbxPath || !fs.existsSync(backupFbxPath)) {
            return Boolean(!backupFbxPath);
        }
        const backupStats = fs.statSync(backupFbxPath);
        return backupStats.size === inputStats.size;
    }

    // Si el mtime de origen cambió pero existe respaldo previo al GLB con idéntico SHA-256, sigue al día
    if (backupFbxPath && fs.existsSync(backupFbxPath)) {
        const backupStats = fs.statSync(backupFbxPath);
        if (backupStats.size === inputStats.size && glbStats.mtimeMs >= backupStats.mtimeMs) {
            const srcHash = computeSha256(inputFbxPath);
            const backupHash = computeSha256(backupFbxPath);
            if (srcHash === backupHash) {
                return true;
            }
        }
    }

    return false;
}

/**
 * Copia el FBX de origen hacia la ruta pública de respaldo sin tocar jamás el archivo original.
 */
export function syncBackupFbx(sourceFbxPath, backupFbxPath) {
    if (!sourceFbxPath || !backupFbxPath) return false;
    if (path.resolve(sourceFbxPath) === path.resolve(backupFbxPath)) return false;
    if (!fs.existsSync(sourceFbxPath)) return false;

    const srcStats = fs.statSync(sourceFbxPath);
    let needsCopy = !fs.existsSync(backupFbxPath);

    if (!needsCopy) {
        const dstStats = fs.statSync(backupFbxPath);
        if (dstStats.size !== srcStats.size) {
            needsCopy = true;
        } else if (srcStats.mtimeMs > dstStats.mtimeMs) {
            needsCopy = computeSha256(sourceFbxPath) !== computeSha256(backupFbxPath);
        }
    }

    if (needsCopy) {
        fs.mkdirSync(path.dirname(backupFbxPath), { recursive: true });
        fs.copyFileSync(sourceFbxPath, backupFbxPath);
        return true;
    }

    return false;
}

export async function convertModelEntry(
    entry,
    {
        baseAppDir = appRoot,
        force = false,
        converterImpl = null
    } = {}
) {
    const resolved = resolveModelPaths(entry, baseAppDir);
    const { key, name, sourceFbxPath, backupFbxPath, glbPath } = resolved;

    console.log(`\n========================================`);
    console.log(`Procesando [${name}] (${key})`);
    console.log(`========================================`);

    // Determinar el FBX de entrada disponible (prioriza "origen", respalda con "fbx" público)
    const inputFbxPath = sourceFbxPath && fs.existsSync(sourceFbxPath)
        ? sourceFbxPath
        : (backupFbxPath && fs.existsSync(backupFbxPath) ? backupFbxPath : null);

    if (!inputFbxPath) {
        throw new Error(
            `No se encontró archivo FBX para "${key}". Origen buscado: ${sourceFbxPath ?? "(no definido)"}, respaldo: ${backupFbxPath ?? "(no definido)"}.`
        );
    }

    // Verificar antes de copiar si el GLB y el respaldo ya están al día
    if (!force && isConversionUpToDate({ inputFbxPath, backupFbxPath, glbPath })) {
        const fbxStats = fs.statSync(inputFbxPath);
        const glbStats = fs.statSync(glbPath);
        const reductionPercent = (((fbxStats.size - glbStats.size) / fbxStats.size) * 100).toFixed(1);
        console.log(`[AL DÍA] ${name} (${key}) no presenta cambios; se omite reconversión.`);
        return {
            key,
            name,
            skipped: true,
            fbxSize: fbxStats.size,
            glbSize: glbStats.size,
            reductionPercent
        };
    }

    // Sincronizar copia de respaldo del FBX en app/public/models/...
    if (sourceFbxPath && fs.existsSync(sourceFbxPath) && backupFbxPath) {
        const copied = syncBackupFbx(sourceFbxPath, backupFbxPath);
        if (copied) {
            console.log(`Copiado FBX de respaldo -> ${backupFbxPath}`);
        }
    }

    const fbxStats = fs.statSync(inputFbxPath);
    console.log(`Tamaño FBX de entrada: ${formatBytes(fbxStats.size)} (${fbxStats.size} bytes)`);

    fs.mkdirSync(path.dirname(glbPath), { recursive: true });

    if (typeof converterImpl === "function") {
        await converterImpl({ inputFbxPath, backupFbxPath, glbPath, entry });
    } else {
        const tempRawGlb = path.resolve(path.dirname(glbPath), `temp_${key}_raw.glb`);
        try {
            // 1. FBX -> GLB intermedio mediante fbx2gltf
            console.log(`\n[Paso 1/2] Convirtiendo FBX a GLB con fbx2gltf...`);
            const t0 = Date.now();
            await convertFbx(inputFbxPath, tempRawGlb, ["--binary", "--pbr-metallic-roughness"]);
            const rawStats = fs.statSync(tempRawGlb);
            console.log(
                `GLB intermedio generado en ${((Date.now() - t0) / 1000).toFixed(1)}s (${formatBytes(rawStats.size)})`
            );

            // 2. Optimización con @gltf-transform (meshopt, weld, dedup, simplify moderado)
            console.log(`\n[Paso 2/2] Optimizando con gltf-transform (weld, dedup, simplify, meshopt)...`);
            const t1 = Date.now();
            const gltfTransformCmd = `npx gltf-transform optimize "${tempRawGlb}" "${glbPath}" --compress meshopt --simplify-error 0.0001`;
            execSync(gltfTransformCmd, {
                cwd: baseAppDir,
                stdio: "inherit"
            });
            console.log(`Optimización completada en ${((Date.now() - t1) / 1000).toFixed(1)}s`);
        } finally {
            if (fs.existsSync(tempRawGlb)) {
                fs.unlinkSync(tempRawGlb);
            }
        }
    }

    const glbStats = fs.statSync(glbPath);
    const reductionPercent = fbxStats.size > 0
        ? (((fbxStats.size - glbStats.size) / fbxStats.size) * 100).toFixed(1)
        : "0.0";

    console.log(`\n--- Resumen para ${name} ---`);
    console.log(`FBX original:       ${formatBytes(fbxStats.size)}`);
    console.log(`GLB comprimido:     ${formatBytes(glbStats.size)}`);
    console.log(`Reducción:          ${reductionPercent}%`);
    console.log(`Destino:            ${glbPath}`);

    return {
        key,
        name,
        skipped: false,
        fbxSize: fbxStats.size,
        glbSize: glbStats.size,
        reductionPercent
    };
}

export async function runConvertModels({
    onlyKey = null,
    registryPath = defaultRegistryPath,
    baseAppDir = appRoot,
    force = false,
    skipVerifyOriginals = false,
    converterImpl = null
} = {}) {
    console.log("=== INICIO DE CONVERSIÓN Y OPTIMIZACIÓN DE MODELOS 3D ===");

    if (!skipVerifyOriginals) {
        verifyOriginals();
    }

    const registry = loadModelRegistryFile(registryPath);
    let selected = registry;

    if (onlyKey) {
        selected = registry.filter((item) => item.key === onlyKey);
        if (selected.length === 0) {
            const available = registry.map((item) => item.key).join(", ");
            throw new Error(
                `No existe ningún modelo con key "${onlyKey}" en el registro. Disponibles: ${available}`
            );
        }
    }

    const results = [];
    for (const model of selected) {
        const res = await convertModelEntry(model, { baseAppDir, force, converterImpl });
        results.push(res);
    }

    if (!skipVerifyOriginals) {
        console.log("\nVerificando integridad final de originales tras la conversión...");
        verifyOriginals();
    }

    console.log("\n========================================");
    console.log("TABLA FINAL DE MODELOS PROCESADOS");
    console.log("========================================");
    for (const r of results) {
        const tag = r.skipped ? "[AL DÍA / OMITIDO]" : "[CONVERTIDO]";
        console.log(
            `- ${tag} ${r.name} (${r.key}): ${formatBytes(r.fbxSize)} (FBX) -> ${formatBytes(r.glbSize)} (GLB meshopt) | Reducción: ${r.reductionPercent}%`
        );
    }
    console.log("========================================\n");

    return results;
}

const isMainModule =
    process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
    const cli = parseCliArgs();
    runConvertModels({
        onlyKey: cli.onlyKey,
        registryPath: cli.registryPath ? path.resolve(process.cwd(), cli.registryPath) : defaultRegistryPath,
        force: cli.force
    }).catch((err) => {
        console.error("\n[ERROR FATAL EN CONVERSIÓN DE MODELOS]:", err);
        process.exit(1);
    });
}
