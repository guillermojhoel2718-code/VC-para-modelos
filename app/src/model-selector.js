/**
 * model-selector.js — Registro dinámico y selector compacto accesible de modelos 3D.
 */

export const MAX_VISIBLE_MENU_MODELS = 6;

/**
 * Función pequeña reemplazable para leer modelos.json directamente
 * mientras model-loader.js aún no exporte getModelRegistry().
 */
export async function fetchModelRegistryJson() {
    const rawBase = import.meta.env?.BASE_URL || "./";
    const prefix = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
    const url = typeof window !== "undefined" && window.location?.href
        ? new URL("models/modelos.json", new URL(prefix, window.location.href)).href
        : `${prefix}models/modelos.json`;

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 4000) : null;
    try {
        const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
        const contentType = response.headers?.get?.("content-type") || "";
        if (!response.ok || contentType.includes("text/html")) {
            throw new Error(`No se pudo leer models/modelos.json (HTTP ${response.status})`);
        }
        return await response.json();
    } finally {
        if (timeoutId !== null) {
            clearTimeout(timeoutId);
        }
    }
}

/**
 * Normaliza entradas de modelos y las ordena ascendentemente por "orden".
 */
export function normalizeModelRegistry(rawList) {
    if (!Array.isArray(rawList)) return [];

    return rawList
        .map((entry, index) => {
            if (!entry || typeof entry !== "object") return null;
            const key = String(entry.key ?? "").trim();
            if (!key) return null;

            const nombre = String(entry.nombre || entry.label || key).trim() || key;
            const parsedOrder = Number(entry.orden);
            const orden = Number.isFinite(parsedOrder) ? parsedOrder : Number.MAX_SAFE_INTEGER;
            const glb = typeof entry.glb === "string"
                ? entry.glb
                : (typeof entry.glbPath === "string" ? entry.glbPath : "");
            const fbx = typeof entry.fbx === "string"
                ? entry.fbx
                : (typeof entry.fbxPath === "string" ? entry.fbxPath : (typeof entry.path === "string" ? entry.path : ""));

            const normalized = {
                ...entry,
                key,
                nombre,
                label: nombre,
                glb,
                fbx,
                path: fbx || glb,
                orden,
                _index: index
            };

            if (entry.upAxis === "y" || entry.upAxis === "z") {
                normalized.upAxis = entry.upAxis;
            }

            return normalized;
        })
        .filter(Boolean)
        .sort((a, b) => (a.orden - b.orden) || (a._index - b._index))
        .map(({ _index, ...cleanEntry }) => cleanEntry);
}

/**
 * Obtiene el registro de modelos usando getModelRegistry() de model-loader.js
 * si está disponible; en caso contrario, recurre a fetchModelRegistryJson().
 */
export async function loadModelRegistry(loaderModule = null, options = {}) {
    const getModelRegistryFn = loaderModule
        ? Reflect.get(loaderModule, "getModelRegistry")
        : null;

    const rawList = typeof getModelRegistryFn === "function"
        ? await getModelRegistryFn(options)
        : await fetchModelRegistryJson();

    return normalizeModelRegistry(rawList);
}

/**
 * Devuelve el modelo inicial (el de menor "orden" tras normalizar).
 */
export function getInitialModelEntry(models) {
    const sorted = normalizeModelRegistry(models);
    return sorted[0] || null;
}

export function createModelSelector({
    container = null,
    models = [],
    onSelectModel,
    initialModelKey = null
} = {}) {
    if (typeof onSelectModel !== "function") {
        throw new Error("Se requiere el callback onSelectModel en createModelSelector.");
    }

    let modelList = normalizeModelRegistry(models);
    let activeKey = initialModelKey ?? modelList[0]?.key ?? null;
    let isLoading = false;
    const buttonMap = new Map();
    const clickHandlers = [];

    function clearListeners() {
        for (const { button, handleClick } of clickHandlers) {
            button.removeEventListener("click", handleClick);
        }
        clickHandlers.length = 0;
        buttonMap.clear();
    }

    function syncButtons() {
        for (const [key, button] of buttonMap.entries()) {
            const isActive = key === activeKey;
            button.classList.toggle("is-active", isActive);
            button.setAttribute("aria-pressed", String(isActive));
            button.disabled = isLoading;
        }
    }

    function renderButtons() {
        clearListeners();

        if (!container) {
            const existingButtons = Array.from(document.querySelectorAll("[data-model-key]"));
            for (const btn of existingButtons) {
                const key = btn.dataset.modelKey;
                if (!key) continue;
                buttonMap.set(key, btn);
                const handleClick = () => selectModel(key);
                btn.addEventListener("click", handleClick);
                clickHandlers.push({ button: btn, handleClick });
            }
            syncButtons();
            return;
        }

        const isInsideMenu = Boolean(container.closest('[role="menu"]'));
        container.replaceChildren();
        container.classList.toggle("is-scrollable", modelList.length > MAX_VISIBLE_MENU_MODELS);

        for (const entry of modelList) {
            const btn = document.createElement("button");
            btn.type = "button";
            if (isInsideMenu) {
                btn.setAttribute("role", "menuitem");
                btn.className = "menu-item";
            } else {
                btn.className = "model-chip";
            }
            btn.dataset.modelKey = entry.key;
            btn.setAttribute("aria-pressed", String(entry.key === activeKey));

            const indicator = document.createElement("span");
            indicator.className = isInsideMenu ? "menu-item-indicator" : "model-chip-indicator";
            indicator.setAttribute("aria-hidden", "true");
            indicator.textContent = isInsideMenu ? "▶" : "●";

            const labelSpan = document.createElement("span");
            labelSpan.className = isInsideMenu ? "menu-item-label" : "model-chip-label";
            labelSpan.textContent = entry.nombre;

            btn.append(indicator, labelSpan);
            container.appendChild(btn);

            buttonMap.set(entry.key, btn);
            const handleClick = () => {
                selectModel(entry.key);
            };
            btn.addEventListener("click", handleClick);
            clickHandlers.push({ button: btn, handleClick });
        }

        syncButtons();
    }

    function setModels(nextModels, nextActiveKey = undefined) {
        modelList = normalizeModelRegistry(nextModels);
        if (nextActiveKey !== undefined) {
            activeKey = nextActiveKey;
        } else if (activeKey === undefined && modelList.length > 0) {
            activeKey = modelList[0].key;
        }
        renderButtons();
    }

    function setLoading(loadingState) {
        isLoading = Boolean(loadingState);
        syncButtons();
    }

    // Soporta cualquier key (incluyendo null o keys de sesión como "session:1" para desmarcar chips)
    function setActiveKey(modelKey) {
        activeKey = modelKey;
        syncButtons();
    }

    async function selectModel(modelKey) {
        if (isLoading || !modelKey) return;

        const entry = modelList.find((item) => item.key === modelKey) || {
            key: modelKey,
            nombre: modelKey,
            label: modelKey
        };

        await onSelectModel(entry);
    }

    function getActiveKey() {
        return activeKey;
    }

    function getModels() {
        return [...modelList];
    }

    function getModelByKey(key) {
        return modelList.find((item) => item.key === key) || null;
    }

    function destroy() {
        clearListeners();
    }

    renderButtons();

    return {
        selectModel,
        setModels,
        setActiveKey,
        setLoading,
        getActiveKey,
        getModels,
        getModelByKey,
        destroy
    };
}
