import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import {
    normalizeModelTransform,
    disposeModel,
    resolvePublicAssetUrl
} from "./model-loader.js";

const DEFAULT_TARGET_SIZE = 16;
const IDB_NAME = "sanluis-speckle-cache";
const IDB_VERSION = 2;
const IDB_STORE = "models";
const YIELD_BUDGET_MS = 14;
const SPECKLE_AUTH_ERROR_MESSAGE =
    "Este proyecto de Speckle es privado (sin sesión). Activa 'Link shareable' en Speckle o pega el enlace con ?embedToken=...";

function createSpeckleAuthError(detail = "") {
    const err = new Error(SPECKLE_AUTH_ERROR_MESSAGE);
    err.name = "SpeckleAuthError";
    err.isAuthError = true;
    err.code = "SPECKLE_AUTH_ERROR";
    if (detail) err.causeDetail = detail;
    return err;
}

function isAuthErrorPayload(message = "", code = "") {
    const normalizedCode = String(code || "").toUpperCase();
    if (
        normalizedCode === "UNAUTHORIZED" ||
        normalizedCode === "FORBIDDEN" ||
        normalizedCode === "UNAUTHENTICATED"
    ) {
        return true;
    }
    return /you are not logged in|unauthorized|forbidden|unauthenticated|authentication required|not authorized|invalid.*token/i.test(
        String(message || "")
    );
}

function isSpeckleAuthError(err) {
    if (!err) return false;
    if (err.isAuthError || err.code === "SPECKLE_AUTH_ERROR") return true;
    return isAuthErrorPayload(err.message, err.code);
}

function yieldToMain() {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function createYieldController(onProgress) {
    const state = { lastYield: performance.now() };
    return async (progress) => {
        const now = performance.now();
        if (now - state.lastYield >= YIELD_BUDGET_MS) {
            if (typeof progress === "number") {
                emitProgress(onProgress, progress);
            }
            await yieldToMain();
            state.lastYield = performance.now();
        }
    };
}

const UNIT_TO_METERS = {
    m: 1,
    meter: 1,
    meters: 1,
    metre: 1,
    metres: 1,
    cm: 0.01,
    centimeter: 0.01,
    centimeters: 0.01,
    centimetre: 0.01,
    centimetres: 0.01,
    mm: 0.001,
    millimeter: 0.001,
    millimeters: 0.001,
    millimetre: 0.001,
    millimetres: 0.001,
    ft: 0.3048,
    foot: 0.3048,
    feet: 0.3048,
    in: 0.0254,
    inch: 0.0254,
    inches: 0.0254,
    yd: 0.9144,
    yard: 0.9144,
    yards: 0.9144
};

const sharedGltfLoader = new GLTFLoader();
sharedGltfLoader.setMeshoptDecoder(MeshoptDecoder);

/**
 * Parsea una URL de modelo de Speckle y extrae servidor, projectId, modelId y token opcional.
 * @param {string} url
 * @returns {{ server: string, projectId: string, modelId: string, token: string | null }}
 */
export function parseSpeckleUrl(url) {
    if (!url || typeof url !== "string") {
        throw new Error("[speckle-loader] URL de Speckle vacía o inválida.");
    }

    let parsed;
    try {
        parsed = new URL(url.trim());
    } catch {
        throw new Error(`[speckle-loader] URL de Speckle malformada: "${url}".`);
    }

    const match = parsed.pathname.match(/\/projects\/([^/]+)\/models\/([^/@]+)/i);
    if (!match) {
        throw new Error(
            `[speckle-loader] La URL no sigue el formato /projects/<projectId>/models/<modelId>: "${url}".`
        );
    }

    const projectId = decodeURIComponent(match[1]);
    const modelId = decodeURIComponent(match[2]).split("@")[0];

    let token =
        parsed.searchParams.get("embedToken") ||
        parsed.searchParams.get("token") ||
        parsed.searchParams.get("access_token") ||
        null;

    if (!token && parsed.hash && parsed.hash.includes("=")) {
        try {
            const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
            token =
                hashParams.get("embedToken") ||
                hashParams.get("token") ||
                hashParams.get("access_token") ||
                null;
        } catch {
            // Ignorar hashes que no tengan formato clave=valor (ej. #embed={...})
        }
    }

    return {
        server: parsed.origin,
        projectId,
        modelId,
        token: token ? token.trim() : null
    };
}

/**
 * Convierte un entero ARGB de 32 bits (con o sin signo) a color RGB hexadecimal y alfa [0..1].
 * @param {number | null | undefined} argb
 * @returns {{ colorHex: number, alpha: number }}
 */
export function argbToColorAndAlpha(argb) {
    if (argb === null || argb === undefined || !Number.isFinite(Number(argb))) {
        return { colorHex: 0xd9dce0, alpha: 1 };
    }
    const u32 = Number(argb) >>> 0;
    const alpha = ((u32 >>> 24) & 0xff) / 255;
    const colorHex = u32 & 0xffffff;
    return { colorHex, alpha };
}

/**
 * Retorna el factor de escala para convertir unidades de Speckle a metros.
 * @param {string | null | undefined} units
 * @returns {number}
 */
export function unitScaleFactor(units) {
    if (!units || typeof units !== "string") return 1;
    const normalized = units.trim().toLowerCase();
    return UNIT_TO_METERS[normalized] ?? 1;
}

/**
 * Triangula el arreglo empaquetado de caras de Speckle ([n, i0, i1, ..., in-1, ...])
 * mediante triangulación en abanico (fan) para n-gonos.
 * @param {ArrayLike<number>} faces
 * @returns {Uint32Array}
 */
export function triangulateSpeckleFaces(faces) {
    if (!faces || faces.length === 0) return new Uint32Array(0);

    // Estimación inicial de índices para evitar reallocaciones frecuentes
    const indices = [];
    let cursor = 0;
    const len = faces.length;

    while (cursor < len) {
        const count = faces[cursor++];
        if (count < 3 || cursor + count > len) {
            if (count > 0) cursor += count;
            continue;
        }
        const v0 = faces[cursor];
        for (let k = 1; k < count - 1; k++) {
            indices.push(v0, faces[cursor + k], faces[cursor + k + 1]);
        }
        cursor += count;
    }

    return new Uint32Array(indices);
}

/**
 * Decodifica un blob binario SGEO (Speckle Geometry) de tipo mesh.
 * Layout: 16 bytes cabecera ('SGEO', ver, type, hash) + u32 vertCount + u32 faceLen + f64[3*vertCount] + i32[faceLen].
 * @param {Uint8Array | ArrayBuffer} rawBytes
 * @returns {{ vertices: Float64Array, faces: Int32Array }}
 */
export function decodeSgeoMesh(rawBytes) {
    const bytes = rawBytes instanceof Uint8Array
        ? rawBytes
        : new Uint8Array(rawBytes);

    if (bytes.byteLength < 24) {
        throw new Error(`[speckle-loader] Blob SGEO truncado (${bytes.byteLength} bytes).`);
    }

    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Verificar firma "SGEO" (0x53 0x47 0x45 0x4F)
    if (bytes[0] !== 0x53 || bytes[1] !== 0x47 || bytes[2] !== 0x45 || bytes[3] !== 0x4f) {
        throw new Error("[speckle-loader] Cabecera SGEO inválida.");
    }

    const versionAndSubtype = dv.getUint32(4, true);
    const sgeoSubtype = versionAndSubtype >>> 8;
    // En SGEO, subtype 0 corresponde a malla (line=1, curve=4, arc=5); el campo en offset 8 varía según unidades (3=m, 6=ft)
    if (sgeoSubtype !== 0) {
        throw new Error(`[speckle-loader] Tipo SGEO no soportado para malla: ${versionAndSubtype}.`);
    }

    const vertCount = dv.getUint32(16, true);
    const faceLen = dv.getUint32(20, true);
    const vertsOffset = 24;
    const vertsBytes = vertCount * 3 * 8;
    const facesOffset = vertsOffset + vertsBytes;
    const facesBytes = faceLen * 4;

    if (facesOffset + facesBytes > bytes.byteLength) {
        throw new Error("[speckle-loader] Longitud SGEO inconsistente con vertCount/faceLen.");
    }

    // Copiar si el offset no está alineado a 8 bytes
    const vertices = new Float64Array(vertCount * 3);
    for (let i = 0; i < vertices.length; i++) {
        vertices[i] = dv.getFloat64(vertsOffset + i * 8, true);
    }

    const faces = new Int32Array(faceLen);
    for (let i = 0; i < faceLen; i++) {
        faces[i] = dv.getInt32(facesOffset + i * 4, true);
    }

    return { vertices, faces };
}

function buildAuthHeaders(token, extra = {}) {
    const headers = { ...extra };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    return headers;
}

function emitProgress(onProgress, progress, loaded = 0, total = 0) {
    if (typeof onProgress !== "function") return;
    onProgress({
        progress: Math.max(0, Math.min(1, progress)),
        loaded,
        total,
        lengthComputable: total > 0
    });
}

/**
 * Consulta la API GraphQL de Speckle para obtener la última versión del modelo.
 * @param {string} url
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ versionId: string, updatedAt: string, referencedObject: string, modelName: string, projectName: string }>}
 */
export async function getLatestSpeckleVersion(url, { signal } = {}) {
    const { server, projectId, modelId, token } = parseSpeckleUrl(url);
    const query = `query LatestModelVersion($projectId: String!, $modelId: String!) {
        project(id: $projectId) {
            name
            model(id: $modelId) {
                name
                updatedAt
                versions(limit: 1) {
                    items {
                        id
                        referencedObject
                        createdAt
                    }
                }
            }
        }
    }`;

    const response = await fetch(`${server}/graphql`, {
        method: "POST",
        headers: buildAuthHeaders(token, { "Content-Type": "application/json" }),
        body: JSON.stringify({ query, variables: { projectId, modelId } }),
        signal
    });

    if (response.status === 401 || response.status === 403) {
        let detail = `HTTP ${response.status}`;
        try {
            const errPayload = await response.json();
            const firstMsg = errPayload?.errors?.[0]?.message;
            if (firstMsg) detail = firstMsg;
        } catch {
            // Ignorar cuerpo no JSON en respuestas 401/403
        }
        throw createSpeckleAuthError(detail);
    }

    if (!response.ok) {
        throw new Error(`[speckle-loader] Error GraphQL HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        const firstError = payload.errors[0];
        if (isAuthErrorPayload(firstError?.message, firstError?.extensions?.code)) {
            throw createSpeckleAuthError(firstError?.message);
        }
        throw new Error(`[speckle-loader] GraphQL: ${firstError.message}`);
    }

    const project = payload?.data?.project;
    const model = project?.model;
    const latest = model?.versions?.items?.[0];
    if (!latest?.id || !latest?.referencedObject) {
        throw new Error("[speckle-loader] El modelo de Speckle no tiene versiones disponibles.");
    }

    return {
        versionId: latest.id,
        updatedAt: latest.createdAt || model.updatedAt || new Date().toISOString(),
        referencedObject: latest.referencedObject,
        modelName: model.name || `Speckle ${modelId}`,
        projectName: project.name || ""
    };
}

function createMaterialDescriptor(node) {
    const { colorHex, alpha } = argbToColorAndAlpha(node?.argb ?? node?.diffuse);
    const opacity = Number.isFinite(Number(node?.opacity))
        ? Math.max(0, Math.min(1, Number(node.opacity)))
        : alpha;
    const metalness = Number.isFinite(Number(node?.metalness))
        ? Math.max(0, Math.min(1, Number(node.metalness)))
        : 0;
    const roughness = Number.isFinite(Number(node?.roughness))
        ? Math.max(0.05, Math.min(1, Number(node.roughness)))
        : 0.85;
    const emissiveHex = node?.emissive != null
        ? argbToColorAndAlpha(node.emissive).colorHex
        : 0x000000;

    return {
        name: node?.name || "SpeckleMaterial",
        colorHex,
        opacity,
        metalness,
        roughness,
        emissiveHex
    };
}

function materialKeyFromDescriptor(desc) {
    return `${desc.colorHex}_${desc.opacity.toFixed(3)}_${desc.metalness.toFixed(2)}_${desc.roughness.toFixed(2)}_${desc.emissiveHex}`;
}

function createThreeMaterial(desc) {
    const transparent = desc.opacity < 0.999;
    // Decisión arquitectónica: se conserva DoubleSide porque Revit/Speckle exporta muros delgados,
    // cubiertas, vidrios de una cara y familias espejadas con normales invertidas; usar FrontSide
    // ocultaría paredes y losas según el ángulo de cámara.
    return new THREE.MeshStandardMaterial({
        name: desc.name,
        color: desc.colorHex,
        opacity: desc.opacity,
        transparent,
        depthWrite: !transparent,
        metalness: desc.metalness,
        roughness: desc.roughness,
        emissive: desc.emissiveHex,
        side: THREE.DoubleSide
    });
}

function buildBufferGeometryFromSpeckleMesh(vertices, faces, scale = 1, matrix4 = null) {
    const indices = triangulateSpeckleFaces(faces);
    if (indices.length === 0 || vertices.length < 9) return null;

    const positions = new Float32Array(vertices.length);
    for (let i = 0; i < vertices.length; i++) {
        positions[i] = vertices[i] * scale;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    if (matrix4) {
        geometry.applyMatrix4(matrix4);
    }
    return geometry;
}

async function mergeBucketsToSerializableGroups(buckets, onProgress, progressStart = 0.88, progressEnd = 0.94) {
    const groups = [];
    const totalBuckets = Math.max(1, buckets.size);
    const maybeYield = createYieldController(onProgress);
    let processed = 0;

    for (const bucket of buckets.values()) {
        processed++;
        if (bucket.geometries.length === 0) continue;

        let merged;
        if (bucket.geometries.length === 1) {
            merged = bucket.geometries[0];
        } else {
            merged = mergeGeometries(bucket.geometries, false);
            for (const g of bucket.geometries) g.dispose();
        }

        if (!merged) continue;
        merged.computeVertexNormals();

        const posAttr = merged.getAttribute("position");
        const normAttr = merged.getAttribute("normal");
        const indexAttr = merged.getIndex();

        groups.push({
            material: bucket.descriptor,
            positions: posAttr ? new Float32Array(posAttr.array) : new Float32Array(0),
            normals: normAttr ? new Float32Array(normAttr.array) : null,
            indices: indexAttr ? new Uint32Array(indexAttr.array) : new Uint32Array(0)
        });

        merged.dispose();
        const frac = processed / totalBuckets;
        await maybeYield(progressStart + (progressEnd - progressStart) * frac);
    }

    return groups;
}

async function buildThreeGroupFromSerializable(payload, modelName, { onProgress, progressStart = 0.94, progressEnd = 0.99 } = {}) {
    // Compatibilidad con formato antiguo (array directo) o nuevo ({ merged, instanced })
    const mergedList = Array.isArray(payload) ? payload : (payload?.merged || []);
    const instancedList = Array.isArray(payload) ? [] : (payload?.instanced || []);

    const root = new THREE.Group();
    root.name = modelName || "SpeckleModel";

    const materialCache = new Map();
    const getMat = (desc) => {
        const matKey = materialKeyFromDescriptor(desc);
        let material = materialCache.get(matKey);
        if (!material) {
            material = createThreeMaterial(desc);
            materialCache.set(matKey, material);
        }
        return material;
    };

    const totalItems = Math.max(1, mergedList.length + instancedList.length);
    const maybeYield = createYieldController(onProgress);
    let processed = 0;

    for (const entry of mergedList) {
        processed++;
        if (!entry.positions || entry.positions.length === 0) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(entry.positions, 3));
        if (entry.normals && entry.normals.length === entry.positions.length) {
            geometry.setAttribute("normal", new THREE.BufferAttribute(entry.normals, 3));
        } else {
            geometry.computeVertexNormals();
        }
        if (entry.indices && entry.indices.length > 0) {
            geometry.setIndex(new THREE.BufferAttribute(entry.indices, 1));
        }
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        const mesh = new THREE.Mesh(geometry, getMat(entry.material));
        mesh.name = entry.material.name || "SpeckleMesh";
        root.add(mesh);

        await maybeYield(progressStart + (progressEnd - progressStart) * (processed / totalItems));
    }

    const tmpMatrix = new THREE.Matrix4();
    for (const entry of instancedList) {
        processed++;
        if (!entry.positions || entry.positions.length === 0 || !entry.matrices?.length) continue;
        const count = Math.floor(entry.matrices.length / 16);
        if (count <= 0) continue;

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(entry.positions, 3));
        if (entry.normals && entry.normals.length === entry.positions.length) {
            geometry.setAttribute("normal", new THREE.BufferAttribute(entry.normals, 3));
        } else {
            geometry.computeVertexNormals();
        }
        if (entry.indices && entry.indices.length > 0) {
            geometry.setIndex(new THREE.BufferAttribute(entry.indices, 1));
        }
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();

        const instMesh = new THREE.InstancedMesh(geometry, getMat(entry.material), count);
        instMesh.name = entry.material.name || "SpeckleInstancedMesh";
        for (let i = 0; i < count; i++) {
            tmpMatrix.fromArray(entry.matrices, i * 16);
            instMesh.setMatrixAt(i, tmpMatrix);
        }
        instMesh.instanceMatrix.needsUpdate = true;
        instMesh.computeBoundingBox();
        instMesh.computeBoundingSphere();
        root.add(instMesh);

        await maybeYield(progressStart + (progressEnd - progressStart) * (processed / totalItems));
    }

    return root;
}

function addGeometryToBuckets(buckets, descriptor, geometry) {
    if (!geometry) return;
    const key = materialKeyFromDescriptor(descriptor);
    let bucket = buckets.get(key);
    if (!bucket) {
        bucket = { descriptor, geometries: [] };
        buckets.set(key, bucket);
    }
    bucket.geometries.push(geometry);
}

/**
 * Descarga y decodifica un bundle Parquet (Speckle 2026.9+ / schemaVersion 3).
 */
async function loadBundleArtifacts({ server, projectId, modelId, token, versionId, signal, onProgress }) {
    emitProgress(onProgress, 0.08);

    const artifactsUrl = `${server}/api/v2/projects/${projectId}/models/${modelId}/versions/${versionId}/artifacts`;
    const res = await fetch(artifactsUrl, {
        headers: buildAuthHeaders(token),
        signal
    });
    if (res.status === 401 || res.status === 403) {
        throw createSpeckleAuthError(`HTTP ${res.status} al listar artefactos`);
    }
    if (!res.ok) {
        throw new Error(`[speckle-loader] Error al listar artefactos HTTP ${res.status}`);
    }

    const { files } = await res.json();
    if (!Array.isArray(files) || files.length === 0) {
        throw new Error("[speckle-loader] La versión no contiene artefactos Parquet.");
    }

    const findFile = (suffix, required = true) => {
        const found = files.find((f) => f.name.endsWith(suffix));
        if (!found?.url) {
            if (!required) return null;
            throw new Error(`[speckle-loader] Falta el artefacto requerido "${suffix}".`);
        }
        return found.url;
    };

    const nodesUrl = findFile("envelope.nodes.parquet");
    const relsUrl = findFile("envelope.relations.parquet");
    const geomsUrl = findFile("geometries.parquet");
    const nodeKindsUrl = findFile("envelope.node_kinds.parquet", false);
    const relTypesUrl = findFile("envelope.rel_types.parquet", false);

    // Descargar los archivos Parquet en paralelo (las URLs prefirmadas no llevan token Speckle)
    const fetchParquet = async (fileUrl, label) => {
        const r = await fetch(fileUrl, { signal });
        if (r.status === 401 || r.status === 403) {
            throw createSpeckleAuthError(`HTTP ${r.status} leyendo ${label}`);
        }
        if (!r.ok) {
            throw new Error(`HTTP ${r.status} leyendo ${label}`);
        }
        return r.arrayBuffer();
    };

    const [nodesBuf, relsBuf, geomsBuf, nodeKindsBuf, relTypesBuf] = await Promise.all([
        fetchParquet(nodesUrl, "nodes.parquet"),
        fetchParquet(relsUrl, "relations.parquet"),
        fetchParquet(geomsUrl, "geometries.parquet"),
        nodeKindsUrl ? fetchParquet(nodeKindsUrl, "node_kinds.parquet").catch(() => null) : Promise.resolve(null),
        relTypesUrl ? fetchParquet(relTypesUrl, "rel_types.parquet").catch(() => null) : Promise.resolve(null)
    ]);

    emitProgress(onProgress, 0.55);

    const [nodes, rels, geoms, nodeKindsRows, relTypesRows] = await Promise.all([
        parquetReadObjects({
            file: nodesBuf,
            compressors,
            columns: ["id", "kind", "name", "def_ref", "transform", "units", "argb", "opacity", "metalness", "roughness", "emissive"]
        }),
        parquetReadObjects({
            file: relsBuf,
            compressors,
            columns: ["rel", "src", "dst"]
        }),
        parquetReadObjects({
            file: geomsBuf,
            compressors,
            columns: ["geometryIndex", "content", "type"],
            utf8: false
        }),
        nodeKindsBuf ? parquetReadObjects({ file: nodeKindsBuf, compressors }).catch(() => []) : Promise.resolve([]),
        relTypesBuf ? parquetReadObjects({ file: relTypesBuf, compressors }).catch(() => []) : Promise.resolve([])
    ]);

    emitProgress(onProgress, 0.72);

    let instanceKind = 2;
    for (const nk of nodeKindsRows || []) {
        if (String(nk?.name || "").toUpperCase() === "INSTANCE" && nk?.kind != null) {
            instanceKind = Number(nk.kind);
        }
    }

    let definesRel = 4;
    let hasMaterialRel = 5;
    for (const rt of relTypesRows || []) {
        const name = String(rt?.name || "").toUpperCase();
        if (name === "DEFINES" && rt?.rel != null) definesRel = Number(rt.rel);
        else if (name === "HAS_MATERIAL" && rt?.rel != null) hasMaterialRel = Number(rt.rel);
    }

    const nodeById = new Map();
    for (const n of nodes) nodeById.set(Number(n.id), n);

    // DEFINES (definitionNode -> geometryIndex), HAS_MATERIAL (geometryIndex -> materialNode)
    const defToGeom = new Map();
    const geomToMat = new Map();
    for (const r of rels) {
        const relType = Number(r.rel);
        const src = Number(r.src);
        const dst = Number(r.dst);
        if (relType === definesRel) {
            let list = defToGeom.get(src);
            if (!list) {
                list = [];
                defToGeom.set(src, list);
            }
            list.push(dst);
        } else if (relType === hasMaterialRel) {
            geomToMat.set(src, dst);
        }
    }

    const maybeYield = createYieldController(onProgress);
    const decodedMeshes = new Map();
    const totalGeoms = Math.max(1, geoms.length);
    for (let i = 0; i < geoms.length; i++) {
        const g = geoms[i];
        if (g.type !== "mesh" || !g.content) continue;
        const idx = Number(g.geometryIndex);
        try {
            decodedMeshes.set(idx, decodeSgeoMesh(g.content));
        } catch {
            // Ignorar geometrías corruptas individuales sin abortar toda la escena
        }
        if ((i & 31) === 31) {
            await maybeYield(0.72 + 0.06 * ((i + 1) / totalGeoms));
        }
    }
    emitProgress(onProgress, 0.78);

    const defaultDescriptor = createMaterialDescriptor(null);
    const buckets = new Map();
    const usedDefs = new Set();

    // Agrupar instancias por (def_ref, scale) para usar InstancedMesh solo cuando haya suficiente repetición
    const INSTANCE_MERGE_THRESHOLD = 16;
    const MAX_BAKED_INSTANCE_TRIS = 120000;
    const instancesByDef = new Map();
    for (const n of nodes) {
        if (Number(n.kind) !== instanceKind) continue;
        const defRef = Number(n.def_ref);
        if (!defToGeom.has(defRef)) continue;
        usedDefs.add(defRef);

        const scale = unitScaleFactor(n.units);
        const matrix = new THREE.Matrix4();
        if (typeof n.transform === "string" && n.transform.length > 0) {
            const m = n.transform.split(",").map(Number);
            if (m.length === 16 && m.every(Number.isFinite)) {
                matrix.set(
                    m[0], m[1], m[2], m[3] * scale,
                    m[4], m[5], m[6], m[7] * scale,
                    m[8], m[9], m[10], m[11] * scale,
                    m[12], m[13], m[14], m[15]
                );
            }
        }

        const key = `${defRef}:${scale}`;
        let list = instancesByDef.get(key);
        if (!list) {
            list = { defRef, scale, matrices: [] };
            instancesByDef.set(key, list);
        }
        list.matrices.push(matrix);
    }

    const instanced = [];
    const totalDefs = Math.max(1, instancesByDef.size);
    let processedDefs = 0;
    for (const { defRef, scale, matrices } of instancesByDef.values()) {
        processedDefs++;
        const geomIndices = defToGeom.get(defRef);
        if (!geomIndices) continue;

        let approxFaces = 0;
        for (const geomIdx of geomIndices) {
            const decoded = decodedMeshes.get(geomIdx);
            if (decoded) approxFaces += Math.floor(decoded.faces.length / 4);
        }

        // Reducción agresiva de draw calls: hornear y fusionar por material si hay < 16 instancias pequeñas/medianas
        const shouldBakeToBuckets =
            matrices.length === 1 ||
            (matrices.length < INSTANCE_MERGE_THRESHOLD && approxFaces * matrices.length <= MAX_BAKED_INSTANCE_TRIS);

        if (shouldBakeToBuckets) {
            for (const matrix of matrices) {
                for (const geomIdx of geomIndices) {
                    const decoded = decodedMeshes.get(geomIdx);
                    if (!decoded) continue;
                    const matNodeId = geomToMat.get(geomIdx);
                    const matNode = matNodeId !== undefined ? nodeById.get(matNodeId) : null;
                    const descriptor = matNode ? createMaterialDescriptor(matNode) : defaultDescriptor;
                    const geometry = buildBufferGeometryFromSpeckleMesh(decoded.vertices, decoded.faces, scale, matrix);
                    addGeometryToBuckets(buckets, descriptor, geometry);
                }
            }
        } else {
            // Múltiples instancias: compartir geometría vía InstancedMesh
            const packedMatrices = new Float32Array(matrices.length * 16);
            for (let i = 0; i < matrices.length; i++) {
                matrices[i].toArray(packedMatrices, i * 16);
            }

            for (const geomIdx of geomIndices) {
                const decoded = decodedMeshes.get(geomIdx);
                if (!decoded) continue;
                const geometry = buildBufferGeometryFromSpeckleMesh(decoded.vertices, decoded.faces, scale, null);
                if (!geometry) continue;
                geometry.computeVertexNormals();

                const matNodeId = geomToMat.get(geomIdx);
                const matNode = matNodeId !== undefined ? nodeById.get(matNodeId) : null;
                const descriptor = matNode ? createMaterialDescriptor(matNode) : defaultDescriptor;

                const posAttr = geometry.getAttribute("position");
                const normAttr = geometry.getAttribute("normal");
                const indexAttr = geometry.getIndex();

                instanced.push({
                    material: descriptor,
                    positions: posAttr ? new Float32Array(posAttr.array) : new Float32Array(0),
                    normals: normAttr ? new Float32Array(normAttr.array) : null,
                    indices: indexAttr ? new Uint32Array(indexAttr.array) : new Uint32Array(0),
                    matrices: packedMatrices
                });

                geometry.dispose();
            }
        }
        await maybeYield(0.78 + 0.07 * (processedDefs / totalDefs));
    }

    // Respaldo para definiciones directas sin instancia asociada
    const totalFallbackDefs = Math.max(1, defToGeom.size);
    let processedFallback = 0;
    for (const [defId, geomIndices] of defToGeom.entries()) {
        processedFallback++;
        if (usedDefs.has(defId)) continue;
        for (const geomIdx of geomIndices) {
            const decoded = decodedMeshes.get(geomIdx);
            if (!decoded) continue;
            const matNodeId = geomToMat.get(geomIdx);
            const matNode = matNodeId !== undefined ? nodeById.get(matNodeId) : null;
            const descriptor = matNode ? createMaterialDescriptor(matNode) : defaultDescriptor;
            const geometry = buildBufferGeometryFromSpeckleMesh(decoded.vertices, decoded.faces, 1, null);
            addGeometryToBuckets(buckets, descriptor, geometry);
        }
        await maybeYield(0.85 + 0.03 * (processedFallback / totalFallbackDefs));
    }

    emitProgress(onProgress, 0.88);
    return {
        merged: await mergeBucketsToSerializableGroups(buckets, onProgress, 0.88, 0.94),
        instanced
    };
}

/**
 * Respaldo para grafos de objetos Speckle clásicos (/objects/{projectId}/{objectId} NDJSON).
 */
async function loadLegacyObjectGraph({ server, projectId, token, referencedObject, signal, onProgress }) {
    emitProgress(onProgress, 0.15);
    const url = `${server}/objects/${projectId}/${referencedObject}`;
    const res = await fetch(url, {
        headers: buildAuthHeaders(token, { Accept: "text/plain" }),
        signal
    });
    if (res.status === 401 || res.status === 403) {
        throw createSpeckleAuthError(`HTTP ${res.status} leyendo /objects`);
    }
    if (!res.ok) {
        throw new Error(`[speckle-loader] Error REST /objects HTTP ${res.status}`);
    }

    const text = await res.text();
    emitProgress(onProgress, 0.55);

    const maybeYield = createYieldController(onProgress);
    const objectMap = new Map();
    const lines = text.split("\n");
    const totalLines = Math.max(1, lines.length);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue;
        const tabIdx = line.indexOf("\t");
        const jsonPart = tabIdx >= 0 ? line.slice(tabIdx + 1) : line;
        try {
            const obj = JSON.parse(jsonPart);
            if (obj?.id) objectMap.set(obj.id, obj);
        } catch {
            // Ignorar líneas no JSON
        }
        if ((i & 127) === 127) {
            await maybeYield(0.55 + 0.10 * ((i + 1) / totalLines));
        }
    }

    const buckets = new Map();
    const defaultDescriptor = createMaterialDescriptor(null);
    const visited = new Set();

    function resolveRef(val) {
        if (val && typeof val === "object" && val.referencedId && objectMap.has(val.referencedId)) {
            return objectMap.get(val.referencedId);
        }
        return val;
    }

    const root = objectMap.get(referencedObject);
    if (root) {
        const stack = [{ rawObj: root, parentMatrix: null }];
        const approxTotalNodes = Math.max(1, objectMap.size);
        let walkedNodes = 0;

        while (stack.length > 0) {
            const { rawObj, parentMatrix } = stack.pop();
            const obj = resolveRef(rawObj);
            if (!obj || typeof obj !== "object") continue;
            if (obj.id && visited.has(obj.id)) continue;
            if (obj.id) visited.add(obj.id);
            walkedNodes++;

            let localMatrix = parentMatrix;
            if (Array.isArray(obj.transform?.matrix) && obj.transform.matrix.length === 16) {
                const m = obj.transform.matrix;
                const mat = new THREE.Matrix4().set(
                    m[0], m[1], m[2], m[3],
                    m[4], m[5], m[6], m[7],
                    m[8], m[9], m[10], m[11],
                    m[12], m[13], m[14], m[15]
                );
                localMatrix = parentMatrix ? parentMatrix.clone().multiply(mat) : mat;
            }

            if (Array.isArray(obj.vertices) && Array.isArray(obj.faces)) {
                const scale = unitScaleFactor(obj.units);
                const matObj = resolveRef(obj.renderMaterial);
                const descriptor = matObj ? createMaterialDescriptor(matObj) : defaultDescriptor;
                const geometry = buildBufferGeometryFromSpeckleMesh(obj.vertices, obj.faces, scale, localMatrix);
                addGeometryToBuckets(buckets, descriptor, geometry);
            }

            const children = [
                ...(Array.isArray(obj.displayValue) ? obj.displayValue : obj.displayValue ? [obj.displayValue] : []),
                ...(Array.isArray(obj.elements) ? obj.elements : []),
                ...(Array.isArray(obj["@elements"]) ? obj["@elements"] : [])
            ];
            for (let i = children.length - 1; i >= 0; i--) {
                stack.push({ rawObj: children[i], parentMatrix: localMatrix });
            }

            if ((walkedNodes & 63) === 63) {
                await maybeYield(0.65 + 0.20 * Math.min(1, walkedNodes / approxTotalNodes));
            }
        }
    }

    emitProgress(onProgress, 0.85);
    return {
        merged: await mergeBucketsToSerializableGroups(buckets, onProgress, 0.85, 0.94),
        instanced: []
    };
}

function openSpeckleDb() {
    if (typeof globalThis.indexedDB === "undefined") {
        return Promise.resolve(null);
    }
    return new Promise((resolve) => {
        try {
            const req = globalThis.indexedDB.open(IDB_NAME, IDB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: "key" });
                } else {
                    req.transaction?.objectStore(IDB_STORE).clear();
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

async function readFromIndexedDb(cacheKey) {
    const db = await openSpeckleDb();
    if (!db) return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(IDB_STORE, "readonly");
            const store = tx.objectStore(IDB_STORE);
            const req = store.get(cacheKey);
            req.onsuccess = () => {
                db.close();
                resolve(req.result || null);
            };
            req.onerror = () => {
                db.close();
                resolve(null);
            };
        } catch {
            db.close();
            resolve(null);
        }
    });
}

async function loadBestLocalCopy(projectId, modelId, { onProgress } = {}) {
    const cacheKey = `${projectId}:${modelId}`;
    const [bundledMeta, cached] = await Promise.all([
        readBundledSpeckleMetadata(modelId),
        readFromIndexedDb(cacheKey)
    ]);

    const hasCache = hasCachedGeometry(cached);
    const cacheVersion = cached?.versionId || null;
    const bundledVersion = bundledMeta?.versionId || null;

    // Priorizar el GLB empaquetado optimizado si su versión coincide o no hay una versión más nueva en IndexedDB
    let preferBundled = Boolean(bundledMeta);
    if (bundledMeta && hasCache && cacheVersion && bundledVersion && cacheVersion !== bundledVersion) {
        const cacheTime = Date.parse(cached.updatedAt || "");
        const bundledTime = Date.parse(bundledMeta.updatedAt || "");
        const cacheIsNewer = Number.isFinite(cacheTime) && Number.isFinite(bundledTime)
            ? cacheTime > bundledTime
            : true;
        preferBundled = !cacheIsNewer;
    }

    if (preferBundled) {
        try {
            const bundled = await loadBundledGlb(modelId);
            emitProgress(onProgress, 1);
            return bundled;
        } catch {
            // Si falla la carga del GLB empaquetado, recurrir a IndexedDB si existe
        }
    }

    if (hasCache) {
        const rawGroup = await buildThreeGroupFromSerializable(cached.groups, cached.name, { onProgress });
        emitProgress(onProgress, 1);
        return finalizeNormalizedScene(rawGroup, {
            isZUp: true,
            name: cached.name,
            source: "cache",
            versionId: cached.versionId,
            updatedAt: cached.updatedAt
        });
    }

    const bundled = await loadBundledGlb(modelId);
    emitProgress(onProgress, 1);
    return bundled;
}

/** Lee una copia local sin iniciar una petición de red. */
export async function loadSpeckleLocalCopy(url) {
    if (typeof url !== "string" || url.trim().length === 0) {
        return null;
    }
    const { projectId, modelId } = parseSpeckleUrl(url);
    return loadBestLocalCopy(projectId, modelId);
}

async function writeToIndexedDb(record) {
    const db = await openSpeckleDb();
    if (!db) return;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(IDB_STORE, "readwrite");
            const store = tx.objectStore(IDB_STORE);
            store.put(record);
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                resolve();
            };
        } catch {
            db.close();
            resolve();
        }
    });
}

function materialKeyFromThreeMaterial(mat) {
    if (!mat) return "null";
    const color = mat.color ? mat.color.getHexString() : "none";
    const emissive = mat.emissive ? mat.emissive.getHexString() : "none";
    const opacity = typeof mat.opacity === "number" ? mat.opacity.toFixed(3) : "1.000";
    const metalness = typeof mat.metalness === "number" ? mat.metalness.toFixed(2) : "na";
    const roughness = typeof mat.roughness === "number" ? mat.roughness.toFixed(2) : "na";
    const shininess = typeof mat.shininess === "number" ? mat.shininess.toFixed(1) : "na";
    const alphaTest = typeof mat.alphaTest === "number" ? mat.alphaTest.toFixed(3) : "0";
    const maps = [
        mat.map?.uuid || "",
        mat.normalMap?.uuid || "",
        mat.roughnessMap?.uuid || "",
        mat.metalnessMap?.uuid || "",
        mat.emissiveMap?.uuid || "",
        mat.aoMap?.uuid || "",
        mat.alphaMap?.uuid || ""
    ].join(",");
    return [
        mat.type,
        color,
        opacity,
        mat.transparent ? 1 : 0,
        mat.depthWrite ? 1 : 0,
        metalness,
        roughness,
        shininess,
        emissive,
        mat.side ?? THREE.FrontSide,
        alphaTest,
        maps
    ].join("|");
}

function convertStandardToLightweightMaterial(mat) {
    const transparent = Boolean(mat.transparent);
    const baseOpts = {
        name: mat.name || "",
        color: mat.color ? mat.color.clone() : new THREE.Color(0xd9dce0),
        opacity: typeof mat.opacity === "number" ? mat.opacity : 1,
        transparent,
        depthWrite: mat.depthWrite !== undefined ? mat.depthWrite : !transparent,
        emissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000),
        side: mat.side ?? THREE.DoubleSide,
        alphaTest: typeof mat.alphaTest === "number" ? mat.alphaTest : 0
    };

    if ((mat.metalness ?? 0) >= 0.35) {
        const roughness = typeof mat.roughness === "number" ? Math.min(1, Math.max(0, mat.roughness)) : 0.5;
        return new THREE.MeshPhongMaterial({
            ...baseOpts,
            shininess: Math.max(8, Math.round((1 - roughness) * 120))
        });
    }

    return new THREE.MeshLambertMaterial(baseOpts);
}

function optimizeSpeckleScene(root, { optimizeMaterials = true } = {}) {
    if (!root) return;
    root.updateMatrixWorld(true);

    const materialCache = new Map();
    const convertedMaterials = new Map();
    const deduplicateMaterial = (mat) => {
        if (!mat) return mat;
        if (convertedMaterials.has(mat)) {
            return convertedMaterials.get(mat);
        }

        let targetMat = mat;
        let replacedStandard = false;
        if (
            optimizeMaterials &&
            mat.isMeshStandardMaterial &&
            !mat.map &&
            !mat.normalMap &&
            !mat.roughnessMap &&
            !mat.metalnessMap &&
            !mat.emissiveMap &&
            !mat.aoMap &&
            !mat.alphaMap
        ) {
            targetMat = convertStandardToLightweightMaterial(mat);
            replacedStandard = true;
        }

        const key = materialKeyFromThreeMaterial(targetMat);
        const existing = materialCache.get(key);
        if (existing) {
            if (existing !== targetMat && typeof targetMat.dispose === "function") {
                targetMat.dispose();
            }
            if (replacedStandard) {
                if (typeof mat.dispose === "function") mat.dispose();
                convertedMaterials.set(mat, existing);
            }
            return existing;
        }
        materialCache.set(key, targetMat);
        if (replacedStandard) {
            if (typeof mat.dispose === "function") mat.dispose();
            convertedMaterials.set(mat, targetMat);
        }
        return targetMat;
    };

    root.traverse((child) => {
        child.castShadow = false;
        child.receiveShadow = false;
        child.frustumCulled = true;

        if (child.isMesh) {
            if (child.geometry) {
                if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
                if (!child.geometry.boundingSphere) child.geometry.computeBoundingSphere();
            }
            if (child.isInstancedMesh) {
                child.instanceMatrix.needsUpdate = true;
                child.computeBoundingBox();
                child.computeBoundingSphere();
            }
            if (Array.isArray(child.material)) {
                child.material = child.material.map(deduplicateMaterial);
            } else if (child.material) {
                child.material = deduplicateMaterial(child.material);
            }
        }

        if (child !== root) {
            child.updateMatrix();
            child.matrixAutoUpdate = false;
        }
    });
}

function finalizeNormalizedScene(rawGroup, { isZUp, name, source, versionId, updatedAt, optimizeMaterials = true }) {
    if (isZUp) {
        // Revit/Speckle usa Z-up; rotar -90° en X para alinear a Y-up de Three.js
        rawGroup.rotation.x = -Math.PI / 2;
    }

    const normalized = normalizeModelTransform(rawGroup, {
        key: `speckle:${name}`,
        nombre: name,
        upAxis: "y",
        targetSize: DEFAULT_TARGET_SIZE,
        scaleMultiplier: 1.0,
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        centerOnGround: true
    });

    optimizeSpeckleScene(normalized.model, { optimizeMaterials });

    normalized.model.userData.modelName = name;
    normalized.model.userData.speckleSource = source;
    normalized.model.userData.versionId = versionId;
    normalized.model.userData.updatedAt = updatedAt;

    return {
        object3d: normalized.model,
        source,
        versionId,
        updatedAt,
        name
    };
}

async function readBundledSpeckleMetadata(modelId) {
    const metaUrl = resolvePublicAssetUrl(`models/speckle/${modelId}.json`);
    try {
        const metaRes = await fetch(metaUrl);
        if (!metaRes.ok) return null;
        const parsed = await metaRes.json();
        if (parsed && (!parsed.modelId || parsed.modelId === modelId)) {
            return parsed;
        }
    } catch {
        // metadatos por modelo son opcionales
    }
    return null;
}

async function loadBundledGlb(modelId) {
    const glbUrl = resolvePublicAssetUrl(`models/speckle/${modelId}.glb`);
    const [meta, res] = await Promise.all([
        readBundledSpeckleMetadata(modelId),
        fetch(glbUrl)
    ]);
    if (!res.ok) {
        throw new Error(`[speckle-loader] Error HTTP ${res.status} al cargar GLB local "${glbUrl}".`);
    }
    const buf = await res.arrayBuffer();

    const gltf = await new Promise((resolve, reject) => {
        sharedGltfLoader.parse(buf, "", resolve, reject);
    });

    const scene = gltf?.scene || gltf?.scenes?.[0];
    if (!scene) {
        throw new Error(`[speckle-loader] El GLB local "${glbUrl}" no contiene escena 3D.`);
    }

    return finalizeNormalizedScene(scene, {
        isZUp: false,
        name: meta?.name || `Speckle ${modelId}`,
        source: "bundled",
        versionId: meta?.versionId || "bundled",
        updatedAt: meta?.updatedAt || ""
    });
}

function hasCachedGeometry(cached) {
    const g = cached?.groups;
    if (!g) return false;
    if (Array.isArray(g)) return g.length > 0;
    return Boolean(g.merged?.length || g.instanced?.length);
}

/**
 * Carga un modelo de Speckle en modo híbrido online/offline:
 * 1) En vivo desde Speckle (guardando copia en IndexedDB).
 * 2) Caché de IndexedDB si falla la red o preferCache=true.
 * 3) Respaldo offline empaquetado en app/public/models/speckle/<modelId>.glb.
 *
 * @param {string} url
 * @param {{ onProgress?: Function, preferCache?: boolean, signal?: AbortSignal }} [options]
 * @returns {Promise<{ object3d: THREE.Group, source: "live" | "cache" | "bundled", versionId: string, updatedAt: string, name: string }>}
 */
export async function loadSpeckleModel(url, { onProgress, preferCache = false, signal, latestVersion = null, optimizeMaterials = true } = {}) {
    const { server, projectId, modelId, token } = parseSpeckleUrl(url);
    const cacheKey = `${projectId}:${modelId}`;

    if (preferCache) {
        try {
            return await loadBestLocalCopy(projectId, modelId, { onProgress });
        } catch {
            // Si no hay copia local utilizable, continuar con la carga en vivo
        }
    }

    try {
        const latest = latestVersion || await getLatestSpeckleVersion(url, { signal });
        const groups = latest.referencedObject.startsWith("bundle.")
            ? await loadBundleArtifacts({
                server,
                projectId,
                modelId,
                token,
                versionId: latest.versionId,
                signal,
                onProgress
            })
            : await loadLegacyObjectGraph({
                server,
                projectId,
                token,
                referencedObject: latest.referencedObject,
                signal,
                onProgress
            });

        if (!groups || ((groups.merged?.length || 0) === 0 && (groups.instanced?.length || 0) === 0)) {
            throw new Error("[speckle-loader] No se encontraron mallas 3D en el modelo.");
        }

        // Persistir copia offline en IndexedDB en segundo plano sin bloquear la aparición del modelo
        void writeToIndexedDb({
            key: cacheKey,
            versionId: latest.versionId,
            updatedAt: latest.updatedAt,
            name: latest.modelName,
            savedAt: Date.now(),
            groups
        }).catch(() => {});

        const rawGroup = await buildThreeGroupFromSerializable(groups, latest.modelName, { onProgress });
        emitProgress(onProgress, 1);

        return finalizeNormalizedScene(rawGroup, {
            isZUp: true,
            name: latest.modelName,
            source: "live",
            versionId: latest.versionId,
            updatedAt: latest.updatedAt,
            optimizeMaterials
        });
    } catch (liveError) {
        if (signal?.aborted || liveError?.name === "AbortError") {
            throw liveError;
        }

        try {
            return await loadBestLocalCopy(projectId, modelId, { onProgress });
        } catch (localError) {
            if (isSpeckleAuthError(liveError)) {
                throw liveError;
            }
            throw new Error(
                `[speckle-loader] Falló carga en vivo (${liveError.message}), sin caché IndexedDB y sin respaldo local (${localError.message}).`
            );
        }
    }
}

/**
 * Libera geometrías, materiales y texturas de un modelo Speckle cargado.
 * @param {THREE.Object3D | null | undefined} object3d
 */
export function disposeSpeckleModel(object3d) {
    disposeModel(object3d);
}
