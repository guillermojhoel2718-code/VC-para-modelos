export const DEFAULT_MODEL_KEY = "complejo";

export const MODELS_CONFIG = {
    complejo: {
        key: "complejo",
        label: "Complejo",
        path: "/models/complejo/centro_san_luis_complejo_v1.fbx",
        description: "Maqueta general del Centro Comunitario San Luis"
    },
    educacion: {
        key: "educacion",
        label: "Edificio de Educación",
        path: "/models/educacion/educacion_detalle_v1.fbx",
        description: "Vista detallada del edificio de educación"
    }
};

export function createModelSelector({
    container = null,
    onSelectModel,
    initialModelKey = DEFAULT_MODEL_KEY
} = {}) {
    if (typeof onSelectModel !== "function") {
        throw new Error("Se requiere el callback onSelectModel en createModelSelector.");
    }

    let activeKey = initialModelKey in MODELS_CONFIG ? initialModelKey : DEFAULT_MODEL_KEY;
    let isLoading = false;
    const buttonMap = new Map();
    const clickHandlers = [];

    function syncButtons() {
        for (const [key, button] of buttonMap.entries()) {
            const isActive = key === activeKey;
            button.classList.toggle("is-active", isActive);
            button.classList.toggle("active", isActive);
            button.setAttribute("aria-pressed", String(isActive));
            button.disabled = isLoading;
        }
    }

    function bindButton(key, button) {
        if (!(key in MODELS_CONFIG) || !button) return;

        buttonMap.set(key, button);

        const handleClick = () => {
            selectModel(key);
        };

        button.addEventListener("click", handleClick);
        clickHandlers.push({ button, handleClick });
    }

    function initButtons() {
        const existingButtons = container
            ? Array.from(container.querySelectorAll("[data-model-key]"))
            : Array.from(document.querySelectorAll("[data-model-key]"));

        if (existingButtons.length > 0) {
            for (const btn of existingButtons) {
                const key = btn.dataset.modelKey;
                bindButton(key, btn);
            }
        } else if (container) {
            for (const config of Object.values(MODELS_CONFIG)) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "model-btn";
                btn.dataset.modelKey = config.key;
                btn.textContent = config.label;
                container.appendChild(btn);
                bindButton(config.key, btn);
            }
        }

        syncButtons();
    }

    function setLoading(loadingState) {
        isLoading = Boolean(loadingState);
        syncButtons();
    }

    function setActiveKey(modelKey) {
        if (!(modelKey in MODELS_CONFIG)) return;
        activeKey = modelKey;
        syncButtons();
    }

    async function selectModel(modelKey, { force = false } = {}) {
        const config = MODELS_CONFIG[modelKey];
        if (!config) return;

        // Evitar recargas innecesarias o cargas simultáneas
        if (isLoading) return;
        if (!force && modelKey === activeKey) return;

        const previousKey = activeKey;
        activeKey = modelKey;
        syncButtons();

        try {
            await onSelectModel(config);
        } catch (error) {
            activeKey = previousKey;
            syncButtons();
            throw error;
        }
    }

    function getActiveKey() {
        return activeKey;
    }

    function destroy() {
        for (const { button, handleClick } of clickHandlers) {
            button.removeEventListener("click", handleClick);
        }
        clickHandlers.length = 0;
        buttonMap.clear();
    }

    initButtons();

    return {
        selectModel,
        setActiveKey,
        setLoading,
        getActiveKey,
        destroy
    };
}
