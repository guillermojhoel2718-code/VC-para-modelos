import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import * as THREE from "three";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, flatten, join, weld, simplify, instance, meshopt } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import {
    parseSpeckleUrl,
    getLatestSpeckleVersion,
    loadSpeckleModel,
    disposeSpeckleModel
} from "../src/speckle-loader.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const defaultRegistryPath = path.resolve(appRoot, "public/models/speckle.json");
const outDir = path.resolve(appRoot, "public/models/speckle");

// Polyfill mínimo de FileReader para que GLTFExporter ({ binary: true }) funcione en Node.js
if (typeof globalThis.FileReader === "undefined") {
    globalThis.FileReader = class NodeFileReader {
        readAsArrayBuffer(blob) {
            blob.arrayBuffer()
                .then((buffer) => {
                    this.result = buffer;
                    if (typeof this.onloadend === "function") this.onloadend({ target: this });
                    if (typeof this.onload === "function") this.onload({ target: this });
                })
                .catch((err) => {
                    this.error = err;
                    if (typeof this.onerror === "function") this.onerror(err);
                });
        }
    };
}

const COMPRESSION_PROFILES = {
    balanced: {
        simplifyRatio: 0.0,
        simplifyError: 0.004,
        simplifyLockBorder: true,
        instanceMin: 4,
        meshoptLevel: "high"
    },
    fast: {
        simplifyRatio: 0.45,
        simplifyError: 0.004,
        simplifyLockBorder: true,
        instanceMin: 6,
        meshoptLevel: "high"
    },
    fidelity: {
        simplifyRatio: 0.65,
        simplifyError: 0.001,
        simplifyLockBorder: true,
        instanceMin: 5,
        meshoptLevel: "high"
    }
};

function parseCliArgs(argv = process.argv.slice(2)) {
    let onlyKey = null;
    let cliUrl = null;
    let force = false;
    let compressOnly = false;
    let profile = "balanced";

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--only") {
            onlyKey = argv[i + 1] ?? null;
            i++;
        } else if (arg.startsWith("--only=")) {
            onlyKey = arg.slice("--only=".length) || null;
        } else if (arg === "--url") {
            cliUrl = argv[i + 1] ?? null;
            i++;
        } else if (arg.startsWith("--url=")) {
            cliUrl = arg.slice("--url=".length) || null;
        } else if (arg === "--profile") {
            profile = (argv[i + 1] ?? "balanced").trim().toLowerCase();
            i++;
        } else if (arg.startsWith("--profile=")) {
            profile = (arg.slice("--profile=".length) || "balanced").trim().toLowerCase();
        } else if (arg === "--force") {
            force = true;
        } else if (arg === "--compress-only") {
            compressOnly = true;
        }
    }

    if (!COMPRESSION_PROFILES[profile]) {
        throw new Error(
            `[sync-speckle] Perfil inválido "--profile ${profile}". Opciones válidas: ${Object.keys(COMPRESSION_PROFILES).join(", ")}.`
        );
    }

    return { onlyKey, cliUrl, force, compressOnly, profile };
}

function collectSceneStats(root) {
    let meshCount = 0;
    let instanceCount = 0;
    let triangleCount = 0;
    let vertexCount = 0;
    const materials = new Set();

    root.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        meshCount++;
        const reps = child.isInstancedMesh ? child.count : 1;
        instanceCount += reps;

        const pos = child.geometry.getAttribute("position");
        if (pos) vertexCount += pos.count;
        const idx = child.geometry.getIndex();
        const tris = idx ? Math.floor(idx.count / 3) : (pos ? Math.floor(pos.count / 3) : 0);
        triangleCount += tris * reps;

        if (Array.isArray(child.material)) {
            for (const m of child.material) if (m) materials.add(m.uuid);
        } else if (child.material) {
            materials.add(child.material.uuid);
        }
    });

    return {
        meshCount,
        instanceCount,
        materialCount: materials.size,
        uniqueVertexCount: vertexCount,
        triangleCount
    };
}

async function readJsonSafe(filePath) {
    try {
        const raw = await fs.readFile(filePath, "utf8");
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

async function fileExists(filePath) {
    try {
        const st = await fs.stat(filePath);
        return st.isFile() && st.size > 0;
    } catch {
        return false;
    }
}

async function validateAndMeasureGlb(glbPath) {
    // GLTFLoader.loadImageSource consulta self.URL en Node al encontrar texturas de paleta
    if (typeof globalThis.self === "undefined") {
        globalThis.self = globalThis;
    }
    const buf = await fs.readFile(glbPath);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    const gltf = await new Promise((resolve, reject) => {
        loader.parse(
            buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
            "",
            resolve,
            reject
        );
    });

    const scene = gltf?.scene || gltf?.scenes?.[0];
    if (!scene) {
        throw new Error(`[sync-speckle] GLB inválido sin escena 3D: ${glbPath}`);
    }

    const stats = collectSceneStats(scene);
    disposeSpeckleModel(scene);
    return {
        bytes: buf.byteLength,
        sizeMiB: Number((buf.byteLength / 1048576).toFixed(2)),
        stats
    };
}

async function compressGlbWithMeshopt(inputGlbPath, outputGlbPath, profile = "balanced") {
    const cfg = COMPRESSION_PROFILES[profile] || COMPRESSION_PROFILES.balanced;
    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

    const io = new NodeIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({
            "meshopt.decoder": MeshoptDecoder,
            "meshopt.encoder": MeshoptEncoder
        });

    const doc = await io.read(inputGlbPath);
    const safeError = Math.min(0.004, cfg.simplifyError);
    const simplifyRatio = cfg.simplifyRatio ?? 0.45;

    await doc.transform(
        dedup(),
        flatten(),
        join({ keepNamed: false }),
        weld(),
        simplify({
            simplifier: MeshoptSimplifier,
            ratio: simplifyRatio,
            error: safeError,
            lockBorder: true
        }),
        instance({ min: cfg.instanceMin }),
        dedup(),
        meshopt({ encoder: MeshoptEncoder, level: cfg.meshoptLevel })
    );

    await io.write(outputGlbPath, doc);
}

async function resolveEntries({ onlyKey, cliUrl }) {
    if (cliUrl) {
        return [{ key: "cli", nombre: "CLI", url: cliUrl }];
    }

    const parsed = await readJsonSafe(defaultRegistryPath);
    if (!Array.isArray(parsed)) {
        throw new Error(`[sync-speckle] No se pudo leer un arreglo válido en ${defaultRegistryPath}`);
    }

    const entries = [...parsed].sort((a, b) => (Number(a?.orden) || 0) - (Number(b?.orden) || 0));
    if (onlyKey) {
        const match = entries.filter((e) => e?.key === onlyKey);
        if (match.length === 0) {
            throw new Error(`[sync-speckle] No se encontró la entrada "--only ${onlyKey}" en speckle.json.`);
        }
        return match;
    }

    return entries;
}

async function compressOnlyEntry(entry, { profile = "balanced" } = {}) {
    const { modelId } = parseSpeckleUrl(entry.url);
    const glbOutPath = path.join(outDir, `${modelId}.glb`);
    const metaOutPath = path.join(outDir, `${modelId}.json`);

    const beforeMetrics = await validateAndMeasureGlb(glbOutPath);
    const temporaryPath = path.join(outDir, `${modelId}.meshopt.tmp.glb`);
    let afterMetrics;
    try {
        await compressGlbWithMeshopt(glbOutPath, temporaryPath, profile);
        afterMetrics = await validateAndMeasureGlb(temporaryPath);
        await fs.rename(temporaryPath, glbOutPath);
    } catch (error) {
        await fs.rm(temporaryPath, { force: true });
        throw error;
    }

    const existingMeta = (await readJsonSafe(metaOutPath)) || {};
    const metadata = {
        ...existingMeta,
        key: entry.key || existingMeta.key,
        modelId,
        glb: `models/speckle/${modelId}.glb`,
        glbSizeMB: afterMetrics.sizeMiB,
        profile,
        stats: afterMetrics.stats,
        compressedAt: new Date().toISOString()
    };
    await fs.writeFile(metaOutPath, JSON.stringify(metadata, null, 2) + "\n", "utf8");

    console.log(
        `[sync-speckle] [${entry.key}] Perfil "${profile}" | ` +
        `Tamaño: ${beforeMetrics.sizeMiB} MiB -> ${afterMetrics.sizeMiB} MiB | ` +
        `Mallas: ${beforeMetrics.stats.meshCount} -> ${afterMetrics.stats.meshCount} | ` +
        `Vértices: ${beforeMetrics.stats.uniqueVertexCount} -> ${afterMetrics.stats.uniqueVertexCount} | ` +
        `Triángulos: ${beforeMetrics.stats.triangleCount} -> ${afterMetrics.stats.triangleCount}`
    );
}

async function syncEntry(entry, { force, profile = "balanced" }) {
    const url = typeof entry?.url === "string" ? entry.url.trim() : "";
    if (!url) {
        console.warn(`[sync-speckle] Aviso: entrada "${entry?.key || "(sin key)"}" sin URL; se omite.`);
        return { status: "skipped-empty", key: entry?.key };
    }

    const { projectId, modelId } = parseSpeckleUrl(url);
    const glbOutPath = path.join(outDir, `${modelId}.glb`);
    const metaOutPath = path.join(outDir, `${modelId}.json`);

    const tStart = performance.now();
    const latest = await getLatestSpeckleVersion(url);
    const existingMeta = await readJsonSafe(metaOutPath);
    const hasGlb = await fileExists(glbOutPath);

    if (!force && existingMeta?.versionId === latest.versionId && hasGlb) {
        console.log(
            `[sync-speckle] [${entry.key}] Sin cambios (versionId=${latest.versionId}); ` +
            `se conserva ${modelId}.glb (${existingMeta.glbSizeMB ?? "?"} MiB).`
        );
        return { status: "up-to-date", key: entry.key, modelId, versionId: latest.versionId };
    }

    console.log(`[sync-speckle] [${entry.key}] Descargando ${projectId}/${modelId} (versionId=${latest.versionId})...`);
    const tLoad0 = performance.now();
    const loaded = await loadSpeckleModel(url, {
        latestVersion: latest,
        optimizeMaterials: false,
        onProgress: ({ progress }) => {
            if (progress === 1) {
                console.log(`[sync-speckle] [${entry.key}] Descarga y construcción 3D completada.`);
            }
        }
    });
    const loadMs = Math.round(performance.now() - tLoad0);

    const stats = collectSceneStats(loaded.object3d);
    console.log(
        `[sync-speckle] [${entry.key}] Mallas: ${stats.meshCount} (${stats.instanceCount} instancias), ` +
        `Materiales: ${stats.materialCount}, Vértices únicos: ${stats.uniqueVertexCount}, ` +
        `Triángulos efectivos: ${stats.triangleCount}, Carga: ${loadMs} ms`
    );

    const rawTmpPath = path.join(outDir, `${modelId}.raw.tmp.glb`);
    const meshoptTmpPath = path.join(outDir, `${modelId}.meshopt.tmp.glb`);
    let rawSizeMB = 0;

    try {
        const exporter = new GLTFExporter();
        const glbBuffer = await exporter.parseAsync(loaded.object3d, { binary: true });
        rawSizeMB = Number((glbBuffer.byteLength / (1024 * 1024)).toFixed(2));
        await fs.writeFile(rawTmpPath, Buffer.from(glbBuffer));

        console.log(`[sync-speckle] [${entry.key}] Comprimiendo con Meshopt (perfil "${profile}", ${rawSizeMB} MiB sin comprimir)...`);
        await compressGlbWithMeshopt(rawTmpPath, meshoptTmpPath, profile);
        const finalMetrics = await validateAndMeasureGlb(meshoptTmpPath);
        await fs.rename(meshoptTmpPath, glbOutPath);
        stats.meshCount = finalMetrics.stats.meshCount;
        stats.instanceCount = finalMetrics.stats.instanceCount;
        stats.materialCount = finalMetrics.stats.materialCount;
        stats.uniqueVertexCount = finalMetrics.stats.uniqueVertexCount;
        stats.triangleCount = finalMetrics.stats.triangleCount;
    } finally {
        await fs.rm(rawTmpPath, { force: true });
        await fs.rm(meshoptTmpPath, { force: true });
        disposeSpeckleModel(loaded.object3d);
    }

    const finalBytes = (await fs.stat(glbOutPath)).size;
    const glbSizeMB = Number((finalBytes / (1024 * 1024)).toFixed(2));
    const totalMs = Math.round(performance.now() - tStart);
    const nowIso = new Date().toISOString();

    const metadata = {
        key: entry.key,
        projectId,
        modelId,
        versionId: loaded.versionId,
        updatedAt: loaded.updatedAt,
        name: loaded.name,
        glb: `models/speckle/${modelId}.glb`,
        glbSizeMB,
        rawSizeMB,
        profile,
        stats,
        loadMs,
        totalMs,
        syncedAt: nowIso,
        compressedAt: nowIso
    };

    await fs.writeFile(metaOutPath, JSON.stringify(metadata, null, 2) + "\n", "utf8");

    console.log(
        `[sync-speckle] [${entry.key}] Listo: ${glbOutPath} (${glbSizeMB} MiB) y ${modelId}.json en ${totalMs} ms.`
    );
    return { status: "synced", key: entry.key, modelId, versionId: loaded.versionId, glbSizeMB, totalMs };
}

async function main() {
    const args = parseCliArgs();
    await fs.mkdir(outDir, { recursive: true });
    const entries = await resolveEntries(args);

    for (const entry of entries) {
        const url = typeof entry?.url === "string" ? entry.url.trim() : "";
        if (args.compressOnly) {
            if (!url) {
                console.warn(`[sync-speckle] Aviso: entrada "${entry?.key || "(sin key)"}" sin URL; se omite.`);
                continue;
            }
            await compressOnlyEntry(entry, { profile: args.profile });
        } else {
            await syncEntry(entry, { force: args.force, profile: args.profile });
        }
    }
}

main().catch((err) => {
    console.error("[sync-speckle] Error:", err);
    process.exit(1);
});
