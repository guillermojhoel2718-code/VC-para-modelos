import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

export const MODEL_REGISTRY_PATH = "models/modelos.json"; // Compatibilidad de utilidades heredadas; la interfaz ya no consulta este registro.

export const COMPLEX_MODEL_PATH = "/models/complejo/centro_san_luis_complejo_v1.fbx";
export const EDUCATION_MODEL_PATH = "/models/educacion/educacion_detalle_v1.fbx";
export const COMPLEX_GLB_PATH = "/models/complejo/centro_san_luis_complejo_v1.glb";
export const EDUCATION_GLB_PATH = "/models/educacion/educacion_detalle_v1.glb";

const DEFAULT_TARGET_SIZES = {
    complejo: 18,
    educacion: 14
};
const FALLBACK_TARGET_SIZE = 16;

// Respaldo interno en caso de que modelos.json no exista o no pueda leerse
export const DEFAULT_MODEL_REGISTRY = Object.freeze([
    Object.freeze({
        key: "complejo",
        nombre: "Complejo",
        glb: "models/complejo/centro_san_luis_complejo_v1.glb",
        fbx: "models/complejo/centro_san_luis_complejo_v1.fbx",
        origen: "../fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx",
        orden: 1,
        upAxis: "z"
    }),
    Object.freeze({
        key: "educacion",
        nombre: "Edificio de Educación",
        glb: "models/educacion/educacion_detalle_v1.glb",
        fbx: "models/educacion/educacion_detalle_v1.fbx",
        origen: "../fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx",
        orden: 2,
        upAxis: "z"
    })
]);

// Constantes de calibración geométrica sincronizadas con el registro activo
export const MODEL_CONFIGS = {
    complejo: {
        key: "complejo",
        nombre: "Complejo",
        glbPath: COMPLEX_GLB_PATH,
        fbxPath: COMPLEX_MODEL_PATH,
        path: COMPLEX_MODEL_PATH,
        upAxis: "z",
        targetSize: 18,
        scaleMultiplier: 1.0,
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        centerOnGround: true
    },
    educacion: {
        key: "educacion",
        nombre: "Edificio de Educación",
        glbPath: EDUCATION_GLB_PATH,
        fbxPath: EDUCATION_MODEL_PATH,
        path: EDUCATION_MODEL_PATH,
        upAxis: "z",
        targetSize: 14,
        scaleMultiplier: 1.0,
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        centerOnGround: true
    }
};

const defaultFbxLoader = new FBXLoader();
const defaultGltfLoader = new GLTFLoader();
defaultGltfLoader.setMeshoptDecoder(MeshoptDecoder);

let cachedRegistryPromise = null;

/**
 * Resuelve una ruta relativa a app/public contra import.meta.env.BASE_URL (y window.location en navegador).
 * @param {string} rawPath
 * @param {string} [customBaseUrl]
 * @returns {string}
 */
export function resolvePublicAssetUrl(rawPath, customBaseUrl) {
    if (!rawPath || typeof rawPath !== "string") return "";
    if (/^(https?:|blob:|data:|file:)/i.test(rawPath)) {
        return rawPath;
    }

    const cleanRel = rawPath.trim().replace(/^(\.\/)+/, "").replace(/^\/+/, "");
    const rawBase = customBaseUrl ?? import.meta.env?.BASE_URL ?? "./";
    const normalizedBase = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;

    if (typeof window !== "undefined" && window.location?.href) {
        try {
            return new URL(cleanRel, new URL(normalizedBase, window.location.href)).href;
        } catch {
            // Recurrir a concatenación limpia si falla URL
        }
    }

    return `${normalizedBase}${cleanRel}`;
}

/**
 * Codifica rutas de archivos de planos o documentos (espacios, acentos, eñes, #, ?)
 * preservando comas sin convertirlas a %2C para compatibilidad simultánea con
 * Vite/sirv (decodeURI) y con el servidor portable serve.mjs (decodeURIComponent).
 * @param {boolean} isPlans
 * @param {string} rawFile
 * @param {string} [customBaseUrl]
 * @returns {string}
 */
export function resolveContentFileUrl(isPlans, rawFile, customBaseUrl) {
    const folder = isPlans ? "planos" : "documentos";
    const cleanFile = String(rawFile || "").trim().replace(/^(\.\/)+/, "").replace(/^\/+/, "");
    const encodedFile = encodeURI(cleanFile)
        .replace(/#/g, "%23")
        .replace(/\?/g, "%3F");
    return resolvePublicAssetUrl(`${folder}/${encodedFile}`, customBaseUrl);
}

function normalizeRegistryEntry(rawEntry, index) {
    const key = String(rawEntry.key).trim();
    const rawAxis = typeof rawEntry.upAxis === "string" ? rawEntry.upAxis.trim().toLowerCase() : "z";
    const upAxis = rawAxis === "y" ? "y" : "z";
    const orden = Number.isFinite(Number(rawEntry.orden)) ? Number(rawEntry.orden) : index + 1;
    const glb = typeof rawEntry.glb === "string" ? rawEntry.glb.trim() : "";
    const fbx = typeof rawEntry.fbx === "string" ? rawEntry.fbx.trim() : "";
    const origen = typeof rawEntry.origen === "string" ? rawEntry.origen.trim() : "";
    const nombre = typeof rawEntry.nombre === "string" && rawEntry.nombre.trim().length > 0
        ? rawEntry.nombre.trim()
        : key;
    const targetSize = Number.isFinite(Number(rawEntry.targetSize)) && Number(rawEntry.targetSize) > 0
        ? Number(rawEntry.targetSize)
        : (DEFAULT_TARGET_SIZES[key] ?? FALLBACK_TARGET_SIZE);

    return {
        ...rawEntry,
        key,
        nombre,
        glb,
        fbx,
        origen,
        orden,
        upAxis,
        targetSize
    };
}

function normalizeRegistryList(rawList) {
    if (!Array.isArray(rawList)) return [];
    const valid = rawList
        .filter((item) => item && typeof item === "object" && typeof item.key === "string" && item.key.trim().length > 0)
        .map((item, idx) => normalizeRegistryEntry(item, idx));

    valid.sort((a, b) => a.orden - b.orden);
    return valid;
}

function syncModelConfigsFromRegistry(entries, baseUrl) {
    for (const entry of entries) {
        const existing = MODEL_CONFIGS[entry.key] || {};
        const glbPath = entry.glb ? resolvePublicAssetUrl(entry.glb, baseUrl) : (existing.glbPath || "");
        const fbxPath = entry.fbx ? resolvePublicAssetUrl(entry.fbx, baseUrl) : (existing.fbxPath || existing.path || "");

        MODEL_CONFIGS[entry.key] = {
            ...existing,
            key: entry.key,
            nombre: entry.nombre,
            glbPath,
            fbxPath,
            path: fbxPath || glbPath,
            upAxis: entry.upAxis,
            targetSize: entry.targetSize ?? existing.targetSize ?? FALLBACK_TARGET_SIZE,
            scaleMultiplier: entry.scaleMultiplier ?? existing.scaleMultiplier ?? 1.0,
            positionOffset: existing.positionOffset ?? { x: 0, y: 0, z: 0 },
            rotationOffset: existing.rotationOffset ?? { x: 0, y: 0, z: 0 },
            centerOnGround: entry.centerOnGround ?? existing.centerOnGround ?? true
        };
    }
}

/**
 * Limpia la caché en memoria del registro de modelos (útil en pruebas o recargas).
 */
export function clearModelRegistryCache() {
    cachedRegistryPromise = null;
}

/**
 * Obtiene y almacena en caché el registro de modelos desde public/models/modelos.json.
 * Si el archivo no existe o falla la petición, retorna el respaldo interno de los dos modelos base.
 * @param {Object} [options]
 * @param {string} [options.registryUrl]
 * @param {string} [options.baseUrl]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {boolean} [options.forceReload=false]
 * @returns {Promise<Array>}
 */
export async function getModelRegistry(options = {}) {
    const hasCustomSource = Boolean(options.registryUrl || options.baseUrl || options.fetchImpl);
    if (!options.forceReload && !hasCustomSource && cachedRegistryPromise) {
        return cachedRegistryPromise;
    }

    const loaderPromise = (async () => {
        const baseUrl = options.baseUrl ?? import.meta.env?.BASE_URL ?? "./";
        const url = options.registryUrl || resolvePublicAssetUrl(MODEL_REGISTRY_PATH, baseUrl);
        const fetcher = options.fetchImpl ?? globalThis.fetch;

        if (typeof fetcher === "function") {
            const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
            const timeoutId = controller
                ? setTimeout(() => controller.abort(), 4000)
                : null;
            try {
                const response = await fetcher(
                    url,
                    controller ? { signal: controller.signal } : undefined
                );
                const contentType = response?.headers?.get?.("content-type") || "";
                if (response && response.ok && !contentType.includes("text/html")) {
                    const data = await response.json();
                    const normalized = normalizeRegistryList(data);
                    if (normalized.length > 0) {
                        if (!hasCustomSource) {
                            syncModelConfigsFromRegistry(normalized, baseUrl);
                        }
                        return normalized;
                    }
                }
            } catch {
                // Si modelos.json aún no existe o estamos en entorno sin red/archivo, usar respaldo interno
            } finally {
                if (timeoutId !== null) {
                    clearTimeout(timeoutId);
                }
            }
        }

        const fallback = normalizeRegistryList(DEFAULT_MODEL_REGISTRY);
        if (!hasCustomSource) {
            syncModelConfigsFromRegistry(fallback, baseUrl);
        }
        return fallback;
    })();

    if (!hasCustomSource) {
        cachedRegistryPromise = loaderPromise;
    }
    return loaderPromise;
}

/**
 * Optimiza la jerarquía de la escena:
 * - Desactiva sombras innecesarias (castShadow/receiveShadow = false)
 * - Congela matrices de objetos estáticos (matrixAutoUpdate = false)
 * - Reutiliza instancias idénticas de materiales para reducir draw-calls
 */
function optimizeHierarchy(rootObject) {
    const materialMap = new Map();

    rootObject.traverse((child) => {
        child.castShadow = false;
        child.receiveShadow = false;

        if (child.isMesh) {
            child.matrixAutoUpdate = false;
            child.updateMatrix();

            if (child.material) {
                if (Array.isArray(child.material)) {
                    child.material = child.material.map((mat) => {
                        const key = mat.uuid || `${mat.type}_${mat.color?.getHex()}`;
                        if (materialMap.has(key)) return materialMap.get(key);
                        materialMap.set(key, mat);
                        return mat;
                    });
                } else {
                    const mat = child.material;
                    const key = mat.uuid || `${mat.type}_${mat.color?.getHex()}`;
                    if (materialMap.has(key)) {
                        child.material = materialMap.get(key);
                    } else {
                        materialMap.set(key, mat);
                    }
                }
            }
        }
    });
}

/**
 * Ajusta la orientación del eje vertical cuando se carga un FBX de respaldo según upAxis ("z" | "y").
 * Nota: los GLB convertidos con fbx2gltf ya quedan en Y-UP conforme al estándar glTF 2.0.
 */
function applySourceUpAxis(sourceObject, upAxis, format) {
    if (!sourceObject) return;
    if (format === "fbx") {
        if (upAxis === "y") {
            // Si el encabezado FBX aplicó -PI/2 pero el registro declara Y-UP, restablecer
            if (Math.abs(sourceObject.rotation.x + Math.PI / 2) < 1e-3) {
                sourceObject.rotation.x = 0;
            }
        } else if (upAxis === "z") {
            // Si el FBX carece de metadatos Z-UP y FBXLoader no lo rotó, convertir Z-UP -> Y-UP
            if (Math.abs(sourceObject.rotation.x) < 1e-4) {
                sourceObject.rotation.x = -Math.PI / 2;
            }
        }
    }
}

/**
 * Normaliza escala, centra horizontalmente y asienta el modelo sobre el suelo (Y=0).
 */
export function normalizeModelTransform(sourceObject, config) {
    const rootGroup = new THREE.Group();
    rootGroup.name = "loadedModelRoot";
    rootGroup.add(sourceObject);

    optimizeHierarchy(sourceObject);

    rootGroup.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(rootGroup);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);

    const maxDimension = Math.max(rawSize.x, rawSize.y, rawSize.z);
    const baseScale = maxDimension > 0 && config.targetSize > 0
        ? config.targetSize / maxDimension
        : 1;
    const finalScale = baseScale * (config.scaleMultiplier ?? 1);

    sourceObject.scale.multiplyScalar(finalScale);
    rootGroup.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(sourceObject);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    const posOffset = config.positionOffset ?? { x: 0, y: 0, z: 0 };
    sourceObject.position.x -= scaledCenter.x - posOffset.x;
    sourceObject.position.z -= scaledCenter.z - posOffset.z;

    if (config.centerOnGround ?? true) {
        sourceObject.position.y -= scaledBox.min.y - posOffset.y;
    } else {
        sourceObject.position.y -= scaledCenter.y - posOffset.y;
    }

    const rotOffset = config.rotationOffset ?? { x: 0, y: 0, z: 0 };
    rootGroup.rotation.set(rotOffset.x, rotOffset.y, rotOffset.z);
    rootGroup.updateMatrixWorld(true);

    const finalBox = new THREE.Box3().setFromObject(rootGroup);
    const finalSize = new THREE.Vector3();
    const finalCenter = new THREE.Vector3();
    finalBox.getSize(finalSize);
    finalBox.getCenter(finalCenter);

    return {
        model: rootGroup,
        rawModel: sourceObject,
        bounds: {
            box: finalBox,
            size: finalSize,
            center: finalCenter,
            scale: finalScale
        }
    };
}

function loadGltfPromise(loader, url, onProgress) {
    return new Promise((resolve, reject) => {
        loader.load(
            url,
            (gltf) => resolve(gltf),
            onProgress,
            (error) => reject(error)
        );
    });
}

function loadFbxPromise(loader, url, onProgress) {
    return new Promise((resolve, reject) => {
        loader.load(
            url,
            (fbxGroup) => resolve(fbxGroup),
            onProgress,
            (error) => reject(error)
        );
    });
}

function parseGltfBufferPromise(loader, arrayBuffer, resourcePath = "") {
    return new Promise((resolve, reject) => {
        try {
            loader.parse(
                arrayBuffer,
                resourcePath,
                (gltf) => resolve(gltf),
                (error) => reject(error)
            );
        } catch (err) {
            reject(err);
        }
    });
}

const SUPPORTED_UPLOAD_FORMATS = new Set(["fbx", "glb", "gltf"]);

function extractUploadFileInfo(file) {
    if (!file || typeof file !== "object") {
        throw new Error("[model-loader] No se proporcionó un archivo de modelo válido.");
    }

    const rawName = typeof file.name === "string" ? file.name.trim() : "";
    if (!rawName) {
        throw new Error("[model-loader] El archivo seleccionado no tiene nombre.");
    }

    const extMatch = rawName.match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : "";
    if (!SUPPORTED_UPLOAD_FORMATS.has(ext)) {
        const shownExt = ext ? `.${ext}` : "sin extensión";
        throw new Error(
            `Formato de archivo no válido ("${shownExt}"). Selecciona un modelo .fbx, .glb o .gltf.`
        );
    }

    if (typeof file.size === "number" && file.size <= 0) {
        throw new Error(`El archivo "${rawName}" está vacío (0 bytes).`);
    }

    const cleanName = rawName.replace(/\.(fbx|glb|gltf)$/i, "").trim() || rawName;
    return {
        rawName,
        name: cleanName,
        format: ext
    };
}

function emitUploadProgress(onProgress, loaded, total) {
    if (typeof onProgress !== "function") return;
    const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
    const safeLoaded = Number.isFinite(loaded) && loaded >= 0 ? loaded : 0;
    const progress = safeTotal > 0 ? Math.max(0, Math.min(1, safeLoaded / safeTotal)) : NaN;
    onProgress({
        loaded: safeLoaded,
        total: safeTotal,
        lengthComputable: safeTotal > 0,
        progress
    });
}

/**
 * Lee un File/Blob como ArrayBuffer sin copias adicionales, priorizando FileReader
 * en navegador para emitir eventos de progreso reales en archivos grandes (~100 MB).
 */
function readFileAsArrayBuffer(file, { onProgress, fileReaderFactory } = {}) {
    const totalBytes = typeof file.size === "number" && file.size > 0 ? file.size : 0;
    const createReader = typeof fileReaderFactory === "function"
        ? fileReaderFactory
        : (typeof globalThis.FileReader === "function" ? () => new globalThis.FileReader() : null);

    if (createReader) {
        return new Promise((resolve, reject) => {
            const reader = createReader();
            emitUploadProgress(onProgress, 0, totalBytes);

            reader.onprogress = (event) => {
                const total = event?.lengthComputable && event.total > 0 ? event.total : totalBytes;
                const loaded = typeof event?.loaded === "number" ? event.loaded : 0;
                // Reservar el último 10% para el parseo y normalización geométrica
                emitUploadProgress(onProgress, Math.round(loaded * 0.9), total);
            };

            reader.onerror = () => {
                reject(
                    new Error(
                        reader.error?.message ||
                        `No se pudo leer el archivo local "${file.name || ""}".`
                    )
                );
            };

            reader.onabort = () => {
                reject(new Error(`Se canceló la lectura del archivo "${file.name || ""}".`));
            };

            reader.onload = () => {
                const result = reader.result;
                if (!(result instanceof ArrayBuffer) || result.byteLength === 0) {
                    reject(new Error(`El archivo "${file.name || ""}" está vacío o no pudo leerse.`));
                    return;
                }
                emitUploadProgress(onProgress, Math.round(result.byteLength * 0.9), result.byteLength);
                resolve(result);
            };

            try {
                reader.readAsArrayBuffer(file);
            } catch (err) {
                reject(err);
            }
        });
    }

    if (typeof file.arrayBuffer === "function") {
        return (async () => {
            emitUploadProgress(onProgress, 0, totalBytes);
            const buffer = await file.arrayBuffer();
            if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) {
                throw new Error(`El archivo "${file.name || ""}" está vacío o no pudo leerse.`);
            }
            emitUploadProgress(onProgress, Math.round(buffer.byteLength * 0.9), buffer.byteLength);
            return buffer;
        })();
    }

    return Promise.reject(
        new Error("El entorno actual no soporta lectura de archivos locales (FileReader / arrayBuffer).")
    );
}

/**
 * Carga y normaliza un modelo 3D local subido por el usuario (.fbx, .glb o .gltf) directamente
 * en memoria, sin peticiones de red ni persistencia en disco.
 *
 * @param {File} file - Instancia File o Blob con propiedad `name` (.fbx, .glb, .gltf).
 * @param {Object} [options]
 * @param {(event: { loaded: number, total: number, lengthComputable: boolean, progress: number }) => void} [options.onProgress]
 * @param {"z"|"y"} [options.upAxis="z"] - Eje vertical de origen para archivos FBX ("z" por defecto para Revit).
 * @param {number} [options.targetSize=16] - Tamaño máximo normalizado en unidades de escena.
 * @param {Object} [options.loaders] - Inyección opcional `{ fbxLoader, gltfLoader }` para pruebas.
 * @param {() => FileReader} [options.fileReaderFactory] - Fábrica opcional de FileReader para pruebas.
 * @returns {Promise<{ object3d: THREE.Group, format: "fbx"|"glb"|"gltf", name: string, model: THREE.Group, bounds: Object }>}
 */
export async function loadModelFromFile(
    file,
    {
        onProgress,
        upAxis = "z",
        targetSize = FALLBACK_TARGET_SIZE,
        loaders,
        fileReaderFactory
    } = {}
) {
    const { rawName, name, format } = extractUploadFileInfo(file);
    const resolvedUpAxis = typeof upAxis === "string" && upAxis.trim().toLowerCase() === "y" ? "y" : "z";
    const resolvedTargetSize = Number.isFinite(Number(targetSize)) && Number(targetSize) > 0
        ? Number(targetSize)
        : FALLBACK_TARGET_SIZE;

    const activeFbxLoader = loaders?.fbxLoader ?? defaultFbxLoader;
    const activeGltfLoader = loaders?.gltfLoader ?? defaultGltfLoader;

    let arrayBuffer = await readFileAsArrayBuffer(file, { onProgress, fileReaderFactory });
    const byteLength = arrayBuffer.byteLength;

    let parsedSource = null;
    let normalized = null;

    try {
        if (format === "fbx") {
            parsedSource = activeFbxLoader.parse(arrayBuffer, "");
        } else {
            const gltf = await parseGltfBufferPromise(activeGltfLoader, arrayBuffer, "");
            parsedSource = gltf?.scene || gltf?.scenes?.[0] || null;
        }

        // Liberar referencia al ArrayBuffer crudo de inmediato (clave para FBX de ~100 MB)
        arrayBuffer = null;

        if (!parsedSource || typeof parsedSource.traverse !== "function") {
            throw new Error("No se encontró una escena 3D válida dentro del archivo.");
        }

        let hasRenderableGeometry = false;
        parsedSource.traverse((child) => {
            if ((child.isMesh || child.isLine || child.isPoints) && child.geometry) {
                hasRenderableGeometry = true;
            }
        });

        if (!hasRenderableGeometry) {
            throw new Error("El archivo no contiene mallas ni geometría 3D visible.");
        }

        applySourceUpAxis(parsedSource, resolvedUpAxis, format === "fbx" ? "fbx" : "glb");

        normalized = normalizeModelTransform(parsedSource, {
            key: `local:${name}`,
            nombre: name,
            upAxis: resolvedUpAxis,
            targetSize: resolvedTargetSize,
            scaleMultiplier: 1.0,
            positionOffset: { x: 0, y: 0, z: 0 },
            rotationOffset: { x: 0, y: 0, z: 0 },
            centerOnGround: true
        });

        const box = normalized.bounds?.box;
        if (
            !box ||
            box.isEmpty() ||
            !Number.isFinite(box.min.x) ||
            !Number.isFinite(box.min.y) ||
            !Number.isFinite(box.min.z)
        ) {
            throw new Error("Las dimensiones del modelo son inválidas o están vacías.");
        }

        normalized.model.userData.modelKey = `upload:${name}`;
        normalized.model.userData.modelName = name;
        normalized.model.userData.fileName = rawName;
        normalized.model.userData.upAxis = resolvedUpAxis;
        normalized.model.userData.format = format;

        emitUploadProgress(onProgress, byteLength, byteLength);

        return {
            object3d: normalized.model,
            format,
            name,
            model: normalized.model,
            bounds: normalized.bounds
        };
    } catch (parseError) {
        arrayBuffer = null;
        disposeModel(normalized?.model || parsedSource);
        const detail = parseError?.message || String(parseError);
        throw new Error(`El archivo "${rawName}" está corrupto o no pudo procesarse: ${detail}`);
    }
}

function isLegacyDefaultOverride(key, overrideUrl, kind) {
    if (!overrideUrl || typeof overrideUrl !== "string") return false;
    const def = DEFAULT_MODEL_REGISTRY.find((d) => d.key === key);
    if (!def) return false;
    const rel = kind === "glb" ? def.glb : def.fbx;
    return Boolean(rel && overrideUrl.endsWith(rel));
}

/**
 * Carga un modelo resolviendo su entrada desde modelos.json (con caché y respaldo interno).
 * Intenta primero el archivo .glb optimizado con Meshopt; si falla, recurre al .fbx de respaldo.
 */
export async function loadModel(
    key,
    { onProgress, configOverride, registryOptions, loaders } = {}
) {
    const baseUrl = registryOptions?.baseUrl ?? import.meta.env?.BASE_URL ?? "./";
    const registry = await getModelRegistry(registryOptions);
    const entry = registry.find((item) => item.key === key) || null;
    const legacyConfig = MODEL_CONFIGS[key] || null;

    if (!entry && !legacyConfig && !configOverride) {
        const available = registry.map((m) => m.key).join(", ");
        throw new Error(
            `[model-loader] Clave de modelo desconocida: "${key}". Disponibles: ${available}`
        );
    }

    const resolvedGlb = entry?.glb
        ? resolvePublicAssetUrl(entry.glb, baseUrl)
        : (legacyConfig?.glbPath ? resolvePublicAssetUrl(legacyConfig.glbPath, baseUrl) : "");
    const resolvedFbx = entry?.fbx
        ? resolvePublicAssetUrl(entry.fbx, baseUrl)
        : (legacyConfig?.fbxPath
            ? resolvePublicAssetUrl(legacyConfig.fbxPath, baseUrl)
            : (legacyConfig?.path ? resolvePublicAssetUrl(legacyConfig.path, baseUrl) : ""));

    const defaultEntry = DEFAULT_MODEL_REGISTRY.find((d) => d.key === key);
    const registryCustomizedGlb = Boolean(entry?.glb && defaultEntry && entry.glb !== defaultEntry.glb);
    const registryCustomizedFbx = Boolean(entry?.fbx && defaultEntry && entry.fbx !== defaultEntry.fbx);

    const effectiveGlbOverride =
        registryCustomizedGlb && isLegacyDefaultOverride(key, configOverride?.glbPath, "glb")
            ? undefined
            : configOverride?.glbPath;
    const effectiveFbxOverride =
        registryCustomizedFbx && isLegacyDefaultOverride(key, configOverride?.fbxPath, "fbx")
            ? undefined
            : configOverride?.fbxPath;
    const effectivePathOverride =
        registryCustomizedFbx && isLegacyDefaultOverride(key, configOverride?.path, "fbx")
            ? undefined
            : configOverride?.path;

    const baseConfig = {
        key,
        nombre: entry?.nombre ?? legacyConfig?.nombre ?? key,
        glbPath: resolvedGlb,
        fbxPath: resolvedFbx,
        path: resolvedFbx || resolvedGlb,
        upAxis: entry?.upAxis ?? legacyConfig?.upAxis ?? "z",
        targetSize: entry?.targetSize ?? legacyConfig?.targetSize ?? FALLBACK_TARGET_SIZE,
        scaleMultiplier: entry?.scaleMultiplier ?? legacyConfig?.scaleMultiplier ?? 1.0,
        positionOffset: legacyConfig?.positionOffset ?? { x: 0, y: 0, z: 0 },
        rotationOffset: legacyConfig?.rotationOffset ?? { x: 0, y: 0, z: 0 },
        centerOnGround: entry?.centerOnGround ?? legacyConfig?.centerOnGround ?? true
    };

    const config = {
        ...baseConfig,
        ...configOverride,
        glbPath: effectiveGlbOverride ?? baseConfig.glbPath,
        fbxPath: effectiveFbxOverride ?? baseConfig.fbxPath,
        path: effectivePathOverride ?? baseConfig.path,
        positionOffset: {
            ...baseConfig.positionOffset,
            ...(configOverride?.positionOffset ?? {})
        },
        rotationOffset: {
            ...baseConfig.rotationOffset,
            ...(configOverride?.rotationOffset ?? {})
        }
    };

    const activeGltfLoader = loaders?.gltfLoader ?? defaultGltfLoader;
    const activeFbxLoader = loaders?.fbxLoader ?? defaultFbxLoader;

    // 1. Intentar carga con GLTF/GLB + Meshopt
    const glbUrl = config.glbPath;
    if (glbUrl) {
        try {
            const gltf = await loadGltfPromise(activeGltfLoader, glbUrl, onProgress);
            applySourceUpAxis(gltf.scene, config.upAxis, "glb");
            const result = normalizeModelTransform(gltf.scene, config);
            result.model.userData.modelKey = key;
            result.model.userData.modelName = config.nombre;
            result.model.userData.upAxis = config.upAxis;
            result.model.userData.format = "glb";
            return result;
        } catch (glbError) {
            console.warn(
                `[model-loader] No se pudo cargar el GLB (${glbUrl}). Usando FBX de respaldo...`,
                glbError
            );
        }
    }

    // 2. Respaldo: carga con FBXLoader
    const fbxUrl = config.fbxPath || config.path;
    if (!fbxUrl) {
        throw new Error(`[model-loader] No hay ruta GLB ni FBX válida para el modelo "${key}".`);
    }
    const fbxGroup = await loadFbxPromise(activeFbxLoader, fbxUrl, onProgress);
    applySourceUpAxis(fbxGroup, config.upAxis, "fbx");
    const result = normalizeModelTransform(fbxGroup, config);
    result.model.userData.modelKey = key;
    result.model.userData.modelName = config.nombre;
    result.model.userData.upAxis = config.upAxis;
    result.model.userData.format = "fbx";
    return result;
}

/**
 * Compatibilidad con la API previa de FBX directo
 */
export async function loadFbxModel(modelKey, options = {}) {
    return loadModel(modelKey, options);
}

/**
 * Compatibilidad para cargar el complejo por defecto
 */
export async function loadComplexModel(options = {}) {
    return loadModel("complejo", options);
}

/**
 * Libera de forma recursiva geometrías, materiales y texturas
 */
export function disposeModel(object3d) {
    if (!object3d) return;

    object3d.traverse((child) => {
        if (child.geometry) {
            child.geometry.dispose();
        }
        if (child.material) {
            const materials = Array.isArray(child.material)
                ? child.material
                : [child.material];
            for (const material of materials) {
                if (!material) continue;
                for (const value of Object.values(material)) {
                    if (value && value.isTexture) {
                        value.dispose();
                    }
                }
                material.dispose();
            }
        }
    });
}
