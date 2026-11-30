const HAND_MESSAGES = {
  idle: "Sin mano · girando automáticamente",
  loading: "Preparando detección de manos…",
  "no-hand": "Sin mano · girando automáticamente",
  "one-hand": "1 mano · rotar",
  "two-hands": "2 manos · zoom",
  error: "Cámara no disponible · usa el mouse"
};

const BASE_URL = import.meta.env.BASE_URL;

export function initUI({
  onSelectModel = () => {},
  onStartCamera = () => {},
  onResetCamera = () => {},
  onReturnToModel = () => {}
} = {}) {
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
  const webcamContainer = document.querySelector(".webcam-container");
  const gestureGuide = document.getElementById("gesture-guide");
  const startCameraBtn = document.getElementById("start-camera");
  const ruleElements = document.querySelectorAll(".gesture-rule");

  let currentSection = "modelo";
  let activePdfViewer = null;

  function setActiveModel(key) {
    for (const button of modelButtons) {
      const active = button.dataset.modelKey === key;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function setLoading(progress) {
    const loading = progress !== null && progress !== undefined;
    if (loadingPanel) loadingPanel.hidden = !loading;
    for (const button of modelButtons) button.disabled = loading;
    if (loading && Number.isFinite(progress)) {
      if (progressBar) {
        progressBar.removeAttribute("value");
        progressBar.value = Math.max(0, Math.min(1, progress));
        progressBar.setAttribute("value", String(progressBar.value));
      }
      const label = document.getElementById("loading-label");
      if (label && progressBar) {
        label.textContent = `Cargando modelo… ${Math.round(progressBar.value * 100)}%`;
      }
    } else if (loading) {
      if (progressBar) progressBar.removeAttribute("value");
      const label = document.getElementById("loading-label");
      if (label) label.textContent = "Cargando modelo…";
    }
  }

  function setHandStatus({ state = "idle", message } = {}) {
    if (status) {
      status.dataset.state = HAND_MESSAGES[state] ? state : "error";
      const statusText = status.querySelector(".status-text");
      if (statusText) {
        statusText.textContent = message || HAND_MESSAGES[state] || HAND_MESSAGES.error;
      }
    }

    // Resaltar la regla de gestos activa según el estado
    let activeRule = "no-hand";
    if (state === "one-hand") {
      activeRule = "one-hand";
    } else if (state === "two-hands") {
      activeRule = "two-hands";
    } else if (state === "no-hand" || state === "idle") {
      activeRule = "no-hand";
    }

    ruleElements.forEach((rule) => {
      const isTarget = rule.dataset.rule === activeRule;
      rule.classList.toggle("is-active", isTarget);
      rule.setAttribute("aria-current", String(isTarget));
    });
  }

  function setCameraActive(active) {
    if (startCameraBtn) {
      startCameraBtn.disabled = false;
      if (active) {
        startCameraBtn.textContent = "Apagar cámara";
        startCameraBtn.classList.add("is-active");
      } else {
        startCameraBtn.textContent = "Activar cámara";
        startCameraBtn.classList.remove("is-active");
      }
    }

    if (webcamContainer) {
      webcamContainer.dataset.active = String(active);
    }
    if (webcam) {
      webcam.dataset.active = String(active);
    }
    if (gestureGuide) {
      gestureGuide.hidden = !active;
    }
    if (active && cameraError) {
      cameraError.hidden = true;
    }
  }

  function setCameraLoading(loading) {
    if (startCameraBtn) {
      startCameraBtn.disabled = Boolean(loading);
      if (loading) {
        startCameraBtn.textContent = "Iniciando cámara…";
      }
    }
  }

  function showError(message) {
    if (cameraError) {
      cameraError.hidden = false;
      cameraError.textContent = message || "La cámara no está disponible. Puedes explorar el modelo con el mouse.";
    }
    setHandStatus({ state: "error", message: cameraError?.textContent });
    setCameraActive(false);
  }

  function clearActivePdfViewer() {
    if (activePdfViewer) {
      activePdfViewer.remove();
      activePdfViewer = null;
    }
  }

  function showSection(section) {
    currentSection = section;
    const isModel = section === "modelo";

    clearActivePdfViewer();

    if (scene) {
      scene.hidden = !isModel;
      scene.setAttribute("aria-hidden", String(!isModel));
    }
    if (contentSection) {
      contentSection.hidden = isModel;
    }

    if (isModel) {
      // Reanudar render, redimensionar canvas y fitToObject
      onReturnToModel();
      return;
    }

    const isPlans = section === "planos";
    const title = isPlans ? "Planos" : "Documentos";
    const dataPath = `${BASE_URL}${isPlans ? "planos/planos.json" : "documentos/documentos.json"}`;
    if (contentTitle) contentTitle.textContent = title;
    if (contentItems) contentItems.replaceChildren();

    fetch(dataPath)
      .then((response) => {
        if (!response.ok) throw new Error(`No se pudo leer ${title.toLowerCase()}.`);
        return response.json();
      })
      .then((items) => renderItems(Array.isArray(items) ? items : [], isPlans))
      .catch(() => renderEmpty(isPlans ? "Aún no hay planos cargados" : "Aún no hay documentos cargados"));
  }

  function renderEmpty(message) {
    if (!contentItems) return;
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = message;
    contentItems.replaceChildren(empty);
  }

  function openPdfViewer(item, isPlans) {
    if (!contentSection || !contentItems) return;
    clearActivePdfViewer();

    const localPath = `${BASE_URL}${isPlans ? "planos" : "documentos"}/${encodeURIComponent(item.archivo).replace(/%2F/g, "/")}`;
    const sizeStr = Number.isFinite(item.tamanoMB)
      ? `${item.tamanoMB.toFixed(1)} MB`
      : (item.tamanoMB ? `${item.tamanoMB} MB` : "");

    const container = document.createElement("div");
    container.className = "pdf-viewer-container";

    const toolbar = document.createElement("div");
    toolbar.className = "pdf-viewer-toolbar";

    const leftGroup = document.createElement("div");
    leftGroup.className = "pdf-viewer-info";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "button button-light";
    backBtn.textContent = "← Volver a la lista";
    backBtn.addEventListener("click", () => {
      clearActivePdfViewer();
      contentItems.hidden = false;
    });

    const docHeading = document.createElement("h3");
    docHeading.className = "pdf-viewer-title";
    docHeading.textContent = item.titulo;

    leftGroup.append(backBtn, docHeading);

    const rightGroup = document.createElement("div");
    rightGroup.className = "pdf-viewer-actions";

    if (sizeStr) {
      const sizeBadge = document.createElement("span");
      sizeBadge.className = "card-badge";
      sizeBadge.textContent = sizeStr;
      rightGroup.appendChild(sizeBadge);
    }

    const openNewTabLink = document.createElement("a");
    openNewTabLink.href = localPath;
    openNewTabLink.target = "_blank";
    openNewTabLink.rel = "noopener";
    openNewTabLink.className = "button button-primary";
    openNewTabLink.textContent = "Abrir en pestaña nueva";
    rightGroup.appendChild(openNewTabLink);

    toolbar.append(leftGroup, rightGroup);

    // Carga diferida del iframe (sólo se crea y carga al pulsar la tarjeta)
    const iframe = document.createElement("iframe");
    iframe.className = "document-frame";
    iframe.src = localPath;
    iframe.title = item.titulo;
    iframe.loading = "lazy";

    container.append(toolbar, iframe);

    contentItems.hidden = true;
    contentSection.appendChild(container);
    activePdfViewer = container;
  }

  function renderItems(items, isPlans) {
    if (!contentItems) return;
    contentItems.hidden = false;
    clearActivePdfViewer();

    if (!items.length) {
      renderEmpty(isPlans ? "Aún no hay planos cargados" : "Aún no hay documentos cargados");
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of items) {
      if (!item || typeof item.archivo !== "string" || typeof item.titulo !== "string") continue;

      const localPath = `${BASE_URL}${isPlans ? "planos" : "documentos"}/${encodeURIComponent(item.archivo).replace(/%2F/g, "/")}`;
      const isPdf = item.tipo === "pdf" || (!item.tipo && item.archivo.toLowerCase().endsWith(".pdf"));
      const sizeStr = Number.isFinite(item.tamanoMB)
        ? `${item.tamanoMB.toFixed(1)} MB`
        : (item.tamanoMB ? `${item.tamanoMB} MB` : "");

      if (isPdf) {
        // Tarjeta para documentos o planos en formato PDF
        const card = document.createElement("article");
        card.className = "document-card";
        card.setAttribute("tabindex", "0");
        card.setAttribute("role", "button");
        card.setAttribute("aria-label", `Ver ${item.titulo}`);

        const header = document.createElement("div");
        header.className = "doc-header";

        const title = document.createElement("strong");
        title.textContent = item.titulo;

        const badge = document.createElement("span");
        badge.className = "card-badge";
        badge.textContent = "PDF";

        header.append(title, badge);

        const footer = document.createElement("div");
        footer.className = "doc-footer";

        const previewBtn = document.createElement("span");
        previewBtn.className = "btn-preview";
        previewBtn.textContent = "📄 Ver documento embebido";

        const sizeLabel = document.createElement("span");
        sizeLabel.className = "card-meta";
        sizeLabel.textContent = sizeStr;

        footer.append(previewBtn, sizeLabel);
        card.append(header, footer);

        const handleClick = (e) => {
          // Si el clic no fue directo al enlace de pestaña nueva, abrir visor embebido
          if (e.target.tagName !== "A") {
            openPdfViewer(item, isPlans);
          }
        };

        card.addEventListener("click", handleClick);
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPdfViewer(item, isPlans);
          }
        });

        fragment.append(card);
      } else {
        // Tarjeta para planos o imágenes
        const card = document.createElement("button");
        card.type = "button";
        card.className = "content-card";

        const image = document.createElement("img");
        image.src = localPath;
        image.alt = item.titulo;
        image.loading = "lazy";

        const info = document.createElement("div");
        info.className = "card-info";

        const caption = document.createElement("span");
        caption.className = "card-title";
        caption.textContent = item.titulo;

        const meta = document.createElement("div");
        meta.className = "card-meta";

        const badge = document.createElement("span");
        badge.className = "card-badge";
        badge.textContent = "IMAGEN";

        meta.append(badge);
        if (sizeStr) {
          const sizeSpan = document.createElement("span");
          sizeSpan.textContent = sizeStr;
          meta.append(sizeSpan);
        }

        info.append(caption, meta);
        card.append(image, info);

        card.addEventListener("click", () => {
          if (imageViewer) {
            const viewerImg = imageViewer.querySelector("img");
            if (viewerImg) {
              viewerImg.src = localPath;
              viewerImg.alt = item.titulo;
            }
            imageViewer.showModal();
          }
        });

        fragment.append(card);
      }
    }

    if (!fragment.childNodes.length) {
      renderEmpty(isPlans ? "Aún no hay planos cargados" : "Aún no hay documentos cargados");
    } else {
      contentItems.replaceChildren(fragment);
    }
  }

  // Los botones de modelo siempre muestran la sección del visor 3D y cargan el modelo
  modelButtons.forEach((button) => {
    button.addEventListener("click", () => {
      showSection("modelo");
      onSelectModel(button.dataset.modelKey);
    });
  });

  if (startCameraBtn) {
    startCameraBtn.addEventListener("click", async () => {
      if (cameraError) cameraError.hidden = true;
      try {
        await onStartCamera();
      } catch (error) {
        showError(error?.message);
      }
    });
  }

  const resetBtn = document.getElementById("reset-camera");
  if (resetBtn) {
    resetBtn.addEventListener("click", onResetCamera);
  }

  sectionButtons.forEach((button) => {
    button.addEventListener("click", () => showSection(button.dataset.section));
  });

  if (imageViewer) {
    const viewerClose = imageViewer.querySelector(".viewer-close");
    if (viewerClose) {
      viewerClose.addEventListener("click", () => imageViewer.close());
    }
  }

  webcam?.addEventListener("error", () => showError());

  return {
    setActiveModel,
    setLoading,
    setHandStatus,
    setCameraActive,
    setCameraLoading,
    showError,
    showSection
  };
}