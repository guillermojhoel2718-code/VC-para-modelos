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
const IDB_VERSION = 1;
const IDB_STORE = "models";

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
    const token =
        parsed.searchParams.get("embedToken") ||
        parsed.searchParams.get("token") ||
        parsed.searchParams.get("access_token") ||
        null;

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

    const geomType = dv.getUint32(8, true);
    if (geomType !== 3) {
        throw new Error(`[speckle-loader] Tipo SGEO no soportado para malla: ${geomType}.`);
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

    if (!response.ok) {
        throw new Error(`[speckle-loader] Error GraphQL HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        throw new Error(`[speckle-loader] GraphQL: ${payload.errors[0].message}`);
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

function mergeBucketsToSerializableGroups(buckets) {
    const groups = [];

    for (const bucket of buckets.values()) {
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
    }

    return groups;
}

function buildThreeGroupFromSerializable(payload, modelName) {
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

    for (const entry of mergedList) {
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
        const mesh = new THREE.Mesh(geometry, getMat(entry.material));
        mesh.name = entry.material.name || "SpeckleMesh";
        root.add(mesh);
    }

    const tmpMatrix = new THREE.Matrix4();
    for (const entry of instancedList) {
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
    if (!res.ok) {
        throw new Error(`[speckle-loader] Error al listar artefactos HTTP ${res.status}`);
    }

    const { files } = await res.json();
    if (!Array.isArray(files) || files.length === 0) {
        throw new Error("[speckle-loader] La versión no contiene artefactos Parquet.");
    }

    const findFile = (suffix) => {
        const found = files.find((f) => f.name.endsWith(suffix));
        if (!found?.url) {
            throw new Error(`[speckle-loader] Falta el artefacto requerido "${suffix}".`);
        }
        return found.url;
    };

    const nodesUrl = findFile("envelope.nodes.parquet");
    const relsUrl = findFile("envelope.relations.parquet");
    const geomsUrl = findFile("geometries.parquet");

    // Descargar los 3 archivos Parquet en paralelo (las URLs prefirmadas no llevan token Speckle)
    const [nodesBuf, relsBuf, geomsBuf] = await Promise.all([
        fetch(nodesUrl, { signal }).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} leyendo nodes.parquet`);
            return r.arrayBuffer();
        }),
        fetch(relsUrl, { signal }).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} leyendo relations.parquet`);
            return r.arrayBuffer();
        }),
        fetch(geomsUrl, { signal }).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} leyendo geometries.parquet`);
            return r.arrayBuffer();
        })
    ]);

    emitProgress(onProgress, 0.55);

    const [nodes, rels, geoms] = await Promise.all([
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
        })
    ]);

    emitProgress(onProgress, 0.72);

    const nodeById = new Map();
    for (const n of nodes) nodeById.set(n.id, n);

    // rel=4: DEFINES (definitionNode -> geometryIndex), rel=5: HAS_MATERIAL (geometryIndex -> materialNode)
    const defToGeom = new Map();
    const geomToMat = new Map();
    for (const r of rels) {
        if (r.rel === 4) {
            let list = defToGeom.get(r.src);
            if (!list) {
                list = [];
                defToGeom.set(r.src, list);
            }
            list.push(r.dst);
        } else if (r.rel === 5) {
            geomToMat.set(r.src, r.dst);
        }
    }

    const decodedMeshes = new Map();
    for (const g of geoms) {
        if (g.type !== "mesh" || !g.content) continue;
        const idx = Number(g.geometryIndex);
        try {
            decodedMeshes.set(idx, decodeSgeoMesh(g.content));
        } catch {
            // Ignorar geometrías corruptas individuales sin abortar toda la escena
        }
    }

    const defaultDescriptor = createMaterialDescriptor(null);
    const buckets = new Map();
    const usedDefs = new Set();

    // Agrupar instancias por (def_ref, scale) para usar InstancedMesh cuando se repiten
    const instancesByDef = new Map();
    for (const n of nodes) {
        if (n.kind !== 2) continue;
        if (!defToGeom.has(n.def_ref)) continue;
        usedDefs.add(n.def_ref);

        const scale = unitScaleFactor(n.units);
        const matrix = new THREE.Matrix4();
        if (typeof n.transform === "string" && n.transform.length > 0) {
            const m = n.transform.split(",").map(Number);
            if (m.length === 16 && m.every(Number.isFinite)) {
                matrix.set(
                    m[0], m[1], m[2], m[3],
                    m[4], m[5], m[6], m[7],
                    m[8], m[9], m[10], m[11],
                    m[12], m[13], m[14], m[15]
                );
            }
        }

        const key = `${n.def_ref}:${scale}`;
        let list = instancesByDef.get(key);
        if (!list) {
            list = { defRef: n.def_ref, scale, matrices: [] };
            instancesByDef.set(key, list);
        }
        list.matrices.push(matrix);
    }

    const instanced = [];
    for (const { defRef, scale, matrices } of instancesByDef.values()) {
        const geomIndices = defToGeom.get(defRef);
        if (!geomIndices) continue;

        if (matrices.length === 1) {
            // Instancia única: hornear matriz y fusionar por material para minimizar draw calls
            for (const geomIdx of geomIndices) {
                const decoded = decodedMeshes.get(geomIdx);
                if (!decoded) continue;
                const matNodeId = geomToMat.get(geomIdx);
                const matNode = matNodeId !== undefined ? nodeById.get(matNodeId) : null;
                const descriptor = matNode ? createMaterialDescriptor(matNode) : defaultDescriptor;
                const geometry = buildBufferGeometryFromSpeckleMesh(decoded.vertices, decoded.faces, scale, matrices[0]);
                addGeometryToBuckets(buckets, descriptor, geometry);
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
    }

    // Respaldo para definiciones directas sin instancia asociada
    for (const [defId, geomIndices] of defToGeom.entries()) {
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
    }

    emitProgress(onProgress, 0.88);
    return {
        merged: mergeBucketsToSerializableGroups(buckets),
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
    if (!res.ok) {
        throw new Error(`[speckle-loader] Error REST /objects HTTP ${res.status}`);
    }

    const text = await res.text();
    emitProgress(onProgress, 0.55);

    const objectMap = new Map();
    for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        const tabIdx = line.indexOf("\t");
        const jsonPart = tabIdx >= 0 ? line.slice(tabIdx + 1) : line;
        try {
            const obj = JSON.parse(jsonPart);
            if (obj?.id) objectMap.set(obj.id, obj);
        } catch {
            // Ignorar líneas no JSON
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

    function walk(rawObj, parentMatrix) {
        const obj = resolveRef(rawObj);
        if (!obj || typeof obj !== "object") return;
        if (obj.id && visited.has(obj.id)) return;
        if (obj.id) visited.add(obj.id);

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
        for (const child of children) {
            walk(child, localMatrix);
        }
    }

    const root = objectMap.get(referencedObject);
    if (root) walk(root, null);

    emitProgress(onProgress, 0.88);
    return {
        merged: mergeBucketsToSerializableGroups(buckets),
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

/** Lee una copia local sin iniciar una petición de red. */
export async function loadSpeckleLocalCopy(url) {
    if (typeof url !== "string" || url.trim().length === 0) {
        return null;
    }
    const { projectId, modelId } = parseSpeckleUrl(url);
    const cached = await readFromIndexedDb(`${projectId}:${modelId}`);
    if (hasCachedGeometry(cached)) {
        const rawGroup = buildThreeGroupFromSerializable(cached.groups, cached.name);
        return finalizeNormalizedScene(rawGroup, {
            isZUp: true, name: cached.name, source: "cache",
            versionId: cached.versionId, updatedAt: cached.updatedAt
        });
    }
    return loadBundledGlb(modelId);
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

function finalizeNormalizedScene(rawGroup, { isZUp, name, source, versionId, updatedAt }) {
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
    const meta = await readBundledSpeckleMetadata(modelId);

    const gltf = await new Promise((resolve, reject) => {
        sharedGltfLoader.load(glbUrl, resolve, undefined, reject);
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
export async function loadSpeckleModel(url, { onProgress, preferCache = false, signal, latestVersion = null } = {}) {
    const { server, projectId, modelId, token } = parseSpeckleUrl(url);
    const cacheKey = `${projectId}:${modelId}`;

    if (preferCache) {
        const cached = await readFromIndexedDb(cacheKey);
        if (hasCachedGeometry(cached)) {
            emitProgress(onProgress, 1);
            const rawGroup = buildThreeGroupFromSerializable(cached.groups, cached.name);
            return finalizeNormalizedScene(rawGroup, {
                isZUp: true,
                name: cached.name,
                source: "cache",
                versionId: cached.versionId,
                updatedAt: cached.updatedAt
            });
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

        // Persistir copia offline en IndexedDB sin bloquear si hay límite de cuota
            await writeToIndexedDb({
            key: cacheKey,
            versionId: latest.versionId,
            updatedAt: latest.updatedAt,
            name: latest.modelName,
            savedAt: Date.now(),
            groups
        });

        const rawGroup = buildThreeGroupFromSerializable(groups, latest.modelName);
        emitProgress(onProgress, 1);

        return finalizeNormalizedScene(rawGroup, {
            isZUp: true,
            name: latest.modelName,
            source: "live",
            versionId: latest.versionId,
            updatedAt: latest.updatedAt
        });
    } catch (liveError) {
        if (signal?.aborted || liveError?.name === "AbortError") {
            throw liveError;
        }

        const cached = await readFromIndexedDb(cacheKey);
        if (hasCachedGeometry(cached)) {
            emitProgress(onProgress, 1);
            const rawGroup = buildThreeGroupFromSerializable(cached.groups, cached.name);
            return finalizeNormalizedScene(rawGroup, {
                isZUp: true,
                name: cached.name,
                source: "cache",
                versionId: cached.versionId,
                updatedAt: cached.updatedAt
            });
        }

        try {
        const bundled = await loadBundledGlb(modelId);
            emitProgress(onProgress, 1);
            return bundled;
        } catch (bundledError) {
            throw new Error(
                `[speckle-loader] Falló carga en vivo (${liveError.message}), sin caché IndexedDB y sin respaldo local (${bundledError.message}).`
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
