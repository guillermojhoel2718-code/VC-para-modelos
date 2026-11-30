const HAND_MESSAGES = {
  idle: "Sin mano · girando automáticamente",
  loading: "Preparando detección de manos…",
  "no-hand": "Sin mano · girando automáticamente",
  "one-hand": "1 mano · rotar",
  "two-hands": "2 manos · zoom",
  error: "Cámara no disponible · usa el mouse"
};

const BASE_URL = import.meta.env.BASE_URL;

export function initUI({ onSelectModel = () => {}, onStartCamera = () => {}, onResetCamera = () => {} } = {}) {
  const modelButtons = [...document.querySelectorAll("[data-model-key]")];
  const sectionButtons = [...document.querySelectorAll("[data-section]")];
  const scene = document.getElementById("scene");
  const status = document.getElementById("status");
  const contentSection = document.getElementById("content-section");
  const contentItems = document.getElementById("content-items");
  const contentTitle = document.getElementById("content-title");
  const loadingPanel = document.getElementById("loading-panel");
  const progressBar = document.getElementById("loading-progress");
  const imageViewer = document.getElementById("image-viewer");
  const cameraError = document.getElementById("camera-error");
  const webcam = document.getElementById("webcam");

  function setActiveModel(key) {
    for (const button of modelButtons) {
      const active = button.dataset.modelKey === key;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function setLoading(progress) {
    const loading = progress !== null && progress !== undefined;
    loadingPanel.hidden = !loading;
    for (const button of modelButtons) button.disabled = loading;
    if (loading && Number.isFinite(progress)) {
      progressBar.removeAttribute("value");
      progressBar.value = Math.max(0, Math.min(1, progress));
      progressBar.setAttribute("value", String(progressBar.value));
      document.getElementById("loading-label").textContent = `Cargando modelo… ${Math.round(progressBar.value * 100)}%`;
    } else if (loading) {
      progressBar.removeAttribute("value");
      document.getElementById("loading-label").textContent = "Cargando modelo…";
    }
  }

  function setHandStatus({ state = "idle", message } = {}) {
    status.dataset.state = HAND_MESSAGES[state] ? state : "error";
    status.querySelector(".status-text").textContent = message || HAND_MESSAGES[state] || HAND_MESSAGES.error;
  }

  function showError(message) {
    cameraError.hidden = false;
    cameraError.textContent = message || "La cámara no está disponible. Puedes explorar el modelo con el mouse.";
    setHandStatus({ state: "error", message: cameraError.textContent });
  }

  function showSection(section) {
    const isModel = section === "modelo";
    scene.hidden = !isModel;
    scene.setAttribute("aria-hidden", String(!isModel));
    contentSection.hidden = isModel;
    if (isModel) return;

    const isPlans = section === "planos";
    const title = isPlans ? "Planos" : "Documentos";
    const dataPath = `${BASE_URL}${isPlans ? "planos/planos.json" : "documentos/documentos.json"}`;
    contentTitle.textContent = title;
    contentItems.replaceChildren();
    fetch(dataPath)
      .then((response) => {
        if (!response.ok) throw new Error(`No se pudo leer ${title.toLowerCase()}.`);
        return response.json();
      })
      .then((items) => renderItems(Array.isArray(items) ? items : [], isPlans))
      .catch(() => renderEmpty(isPlans ? "Aún no hay planos cargados" : "Aún no hay documentos cargados"));
  }

  function renderEmpty(message) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = message;
    contentItems.replaceChildren(empty);
  }

  function renderItems(items, isPlans) {
    if (!items.length) {
      renderEmpty(isPlans ? "Aún no hay planos cargados" : "Aún no hay documentos cargados");
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      if (!item || typeof item.archivo !== "string" || typeof item.titulo !== "string") continue;
      const localPath = `${BASE_URL}${isPlans ? "planos" : "documentos"}/${encodeURIComponent(item.archivo)}`;
      if (isPlans) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "content-card";
        const image = document.createElement("img");
        image.src = localPath;
        image.alt = item.titulo;
        image.loading = "lazy";
        const caption = document.createElement("span");
        caption.textContent = item.titulo;
        card.append(image, caption);
        card.addEventListener("click", () => {
          imageViewer.querySelector("img").src = localPath;
          imageViewer.querySelector("img").alt = item.titulo;
          imageViewer.showModal();
        });
        fragment.append(card);
      } else {
        const card = document.createElement("article");
        card.className = "document-card";
        const title = document.createElement("strong");
        title.textContent = item.titulo;
        const link = document.createElement("a");
        link.href = localPath;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Abrir PDF";
        card.append(title, link);
        fragment.append(card);
      }
    }
    if (!fragment.childNodes.length) renderEmpty(isPlans ? "Aún no hay planos cargados" : "Aún no hay documentos cargados");
    else contentItems.replaceChildren(fragment);
  }

  modelButtons.forEach((button) => button.addEventListener("click", () => onSelectModel(button.dataset.modelKey)));
  document.getElementById("start-camera").addEventListener("click", async () => {
    cameraError.hidden = true;
    try {
      await onStartCamera();
    } catch (error) {
      showError(error?.message);
    }
  });
  document.getElementById("reset-camera").addEventListener("click", onResetCamera);
  sectionButtons.forEach((button) => button.addEventListener("click", () => showSection(button.dataset.section)));
  imageViewer.querySelector(".viewer-close").addEventListener("click", () => imageViewer.close());
  webcam?.addEventListener("error", () => showError());

  return { setActiveModel, setLoading, setHandStatus, showError, showSection };
}
