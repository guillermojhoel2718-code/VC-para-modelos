/**
 * ui.js — Gestión de interfaz, menú dinámico de modelos, estados y carrusel 3D.
 */

import { createCarousel } from "./carousel.js";
import { createAsciiLogo, formatAsciiProgressBar, scrambleText } from "./ascii-fx.js";
import { createModelSelector, loadModelRegistry } from "./model-selector.js";
import { resolvePublicAssetUrl, resolveContentFileUrl } from "./model-loader.js";

const HAND_MESSAGES = {
  idle: "Sin manos · girando automáticamente",
  loading: "Preparando visión por computadora…",
  "no-hand": "Sin manos · girando automáticamente",
  "one-hand": "1 mano detectada · rotando",
  "two-hands": "2 manos · separar acerca, juntar aleja",
  rotating: "1 mano detectada · rotando",
  zooming: "2 manos · separar acerca, juntar aleja",
  panning: "2 manos juntas · desplazando",
  carousel: "Control gestual en carrusel activo",
  error: "⚠ Cámara no disponible · usa el mouse"
};

function formatWarningText(message, fallback) {
  const base = (message && String(message).trim()) || fallback;
  return base.startsWith("⚠") ? base : `⚠ ${base}`;
}

export { resolveContentFileUrl };

export function initUI({
  models = null,
  initialModelKey = null,
  onSelectModel = () => {},
  onStartCamera = () => {},
  onResetCamera = () => {},
  onReturnToModel = () => {},
  onSectionChange = () => {}
} = {}) {
  // Elementos de navegación y menú
  const menuBtn = document.getElementById("main-menu-btn");
  const dropdownMenu = document.getElementById("main-menu");
  let modelMenuList = document.getElementById("model-menu-list");
  if (!modelMenuList && dropdownMenu) {
    modelMenuList = document.createElement("div");
    modelMenuList.id = "model-menu-list";
    modelMenuList.className = "menu-model-list";
    modelMenuList.setAttribute("role", "group");
    modelMenuList.setAttribute("aria-label", "Modelos 3D");
    const separator = dropdownMenu.querySelector(".menu-separator");
    if (separator) {
      dropdownMenu.insertBefore(modelMenuList, separator);
    } else {
      dropdownMenu.prepend(modelMenuList);
    }
  }
  if (dropdownMenu && modelMenuList) {
    // Limpiar posibles botones estáticos heredados fuera de #model-menu-list
    for (const staleBtn of dropdownMenu.querySelectorAll(":scope > [data-model-key]")) {
      staleBtn.remove();
    }
  }

  const sectionButtons = [...document.querySelectorAll("[data-section]")];
  const resetCameraBtn = document.getElementById("reset-camera");
  const closeContentBtn = document.getElementById("close-content-btn");

  // Vistas y contenedores
  const scene = document.getElementById("scene");
  const contentSection = document.getElementById("content-section");
  const contentItems = document.getElementById("content-items");
  const contentTitle = document.getElementById("content-title");
  const appHeading = document.getElementById("app-heading");
  const imageViewer = document.getElementById("image-viewer");

  // Barra de estado y panel de cámara
  const status = document.getElementById("status");
  const cameraError = document.getElementById("camera-error");
  const webcam = document.getElementById("webcam");
  const webcamContainer = document.querySelector(".webcam-container");
  const gestureGuide = document.getElementById("gesture-guide");
  const guideModeTag = document.getElementById("guide-mode-tag");
  const modelGuideGroup = document.querySelector('[data-guide-group="model"]');
  const carouselGuideGroup = document.querySelector('[data-guide-group="carousel"]');
  const startCameraBtn = document.getElementById("start-camera");
  const ruleElements = document.querySelectorAll(".gesture-rule");

  // Pantalla de carga ASCII
  const loadingPanel = document.getElementById("loading-panel");
  const loadingAsciiLogo = document.getElementById("loading-ascii-logo");
  const loadingAsciiBar = document.getElementById("loading-ascii-bar");
  const loadingLabel = document.getElementById("loading-label");
  const progressBar = document.getElementById("loading-progress");

  let currentSection = "modelo";
  let currentActiveModelKey = initialModelKey;
  let activeCarousel = null;
  let activePdfViewer = null;
  let isMenuOpen = false;
  let fadeOutTimeout = null;
  let lastErrorSource = null;

  // Selector dinámico de modelos dentro del submenú desplegable
  const modelSelector = createModelSelector({
    container: modelMenuList,
    models: Array.isArray(models) ? models : [],
    initialModelKey,
    onSelectModel: (entry) => {
      showSection("modelo");
      return onSelectModel(entry.key);
    }
  });

  // Si initUI se invocó sin lista pre-cargada, obtener modelos dinámicamente
  if (!Array.isArray(models)) {
    loadModelRegistry()
      .then((loadedModels) => {
        const targetKey = currentActiveModelKey ?? loadedModels[0]?.key ?? null;
        modelSelector.setModels(loadedModels, targetKey);
      })
      .catch((err) => {
        showError(`No se pudo cargar el registro de modelos: ${err?.message || err}`, {
          preserveCamera: true
        });
      });
  }

  // Generar arte ASCII del logo para la pantalla de carga una sola vez
  const logoUrl = resolvePublicAssetUrl("brand/logo-chichimecas.png");
  createAsciiLogo(logoUrl, { targetCols: 36, targetRows: 16 }).then((asciiArt) => {
    if (loadingAsciiLogo && asciiArt) {
      loadingAsciiLogo.textContent = asciiArt;
    }
  });

  // =========================================================================
  // Menú desplegable accesible
  // =========================================================================
  function setMenuOpen(open) {
    isMenuOpen = Boolean(open);
    if (!dropdownMenu || !menuBtn) return;
    dropdownMenu.hidden = !isMenuOpen;
    menuBtn.setAttribute("aria-expanded", String(isMenuOpen));
    if (isMenuOpen) {
      const activeOrFirst =
        dropdownMenu.querySelector(".menu-item.is-active:not(:disabled)") ||
        dropdownMenu.querySelector(".menu-item:not(:disabled)") ||
        dropdownMenu.querySelector(".menu-item");
      activeOrFirst?.focus();
      activeOrFirst?.scrollIntoView?.({ block: "nearest" });
    }
  }

  function toggleMenu() {
    setMenuOpen(!isMenuOpen);
  }

  if (menuBtn) {
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMenu();
    });
  }

  // Cerrar menú con clic fuera o tecla Esc
  document.addEventListener("click", (e) => {
    if (isMenuOpen && !dropdownMenu?.contains(e.target) && !menuBtn?.contains(e.target)) {
      setMenuOpen(false);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (isMenuOpen) {
        setMenuOpen(false);
        menuBtn?.focus();
        return;
      }
      // Si el modal de imagen o el visor PDF están abiertos, cerrarlos
      if (imageViewer?.open) {
        imageViewer.close();
        return;
      }
      if (activePdfViewer) {
        clearActivePdfViewer();
        if (contentItems) contentItems.hidden = false;
        return;
      }
      // Si estamos en planos o documentos, regresar al visor 3D
      if (currentSection !== "modelo") {
        showSection("modelo");
      }
    }
  });

  // Navegación con teclado dentro del menú desplegable (incluye soporte con scroll >6 modelos)
  dropdownMenu?.addEventListener("keydown", (e) => {
    const enabledItems = [...dropdownMenu.querySelectorAll(".menu-item:not(:disabled)")];
    const items = enabledItems.length ? enabledItems : [...dropdownMenu.querySelectorAll(".menu-item")];
    if (!items.length) return;

    const currentIndex = items.indexOf(document.activeElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = (currentIndex + 1) % items.length;
      items[nextIdx]?.focus();
      items[nextIdx]?.scrollIntoView?.({ block: "nearest" });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = (currentIndex - 1 + items.length) % items.length;
      items[prevIdx]?.focus();
      items[prevIdx]?.scrollIntoView?.({ block: "nearest" });
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
      items[0]?.scrollIntoView?.({ block: "nearest" });
    } else if (e.key === "End") {
      e.preventDefault();
      const last = items[items.length - 1];
      last?.focus();
      last?.scrollIntoView?.({ block: "nearest" });
    } else if (e.key === "Tab") {
      setMenuOpen(false);
    }
  });

  // =========================================================================
  // Control de Modelos y Secciones
  // =========================================================================
  function setModels(nextModels, activeKey = undefined) {
    if (activeKey !== undefined) {
      currentActiveModelKey = activeKey;
    }
    modelSelector.setModels(nextModels, currentActiveModelKey ?? undefined);
  }

  function setActiveModel(key) {
    currentActiveModelKey = key;
    modelSelector.setActiveKey(key);

    // Sincronizar cualquier botón adicional con data-model-key en el DOM
    const allDomModelButtons = document.querySelectorAll("[data-model-key]");
    for (const button of allDomModelButtons) {
      const active = button.dataset.modelKey === key;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }

    // Efecto sutil de decodificación en el título de la cabecera
    if (appHeading) {
      scrambleText(appHeading, "Centro Comunitario San Luis", 350);
    }
  }

  function setLoading(progress) {
    const loading = progress !== null && progress !== undefined;
    modelSelector.setLoading(loading);

    if (loading) {
      if (fadeOutTimeout) {
        clearTimeout(fadeOutTimeout);
        fadeOutTimeout = null;
      }
      if (loadingPanel) {
        loadingPanel.hidden = false;
        loadingPanel.classList.remove("fade-out");
      }

      const asciiBarText = formatAsciiProgressBar(progress);
      if (loadingAsciiBar) loadingAsciiBar.innerHTML = asciiBarText;
      if (loadingLabel) {
        if (Number.isFinite(progress)) {
          loadingLabel.textContent = `CARGANDO MODELO 3D [${Math.round(progress * 100)}%]`;
        } else {
          loadingLabel.textContent = "CARGANDO MODELO 3D";
        }
      }
      if (progressBar) {
        if (Number.isFinite(progress)) {
          progressBar.value = Math.max(0, Math.min(1, progress));
        } else {
          progressBar.removeAttribute("value");
        }
      }
    } else if (loadingPanel && !loadingPanel.hidden) {
      loadingPanel.classList.add("fade-out");
      fadeOutTimeout = setTimeout(() => {
        if (loadingPanel.classList.contains("fade-out")) {
          loadingPanel.hidden = true;
        }
      }, 350);
    }
  }

  function setHandStatus({ state = "idle", message } = {}) {
    const resolvedState = HAND_MESSAGES[state] ? state : (state || "error");
    if (status) {
      status.dataset.state = resolvedState;
      const statusText = status.querySelector(".status-text");
      if (statusText) {
        const rawText = message || HAND_MESSAGES[state] || HAND_MESSAGES.error;
        statusText.textContent = resolvedState === "error"
          ? formatWarningText(rawText, HAND_MESSAGES.error)
          : rawText;
      }
    }

    // Resaltado dinámico en la guía de gestos
    ruleElements.forEach((rule) => {
      const primaryRule = rule.dataset.rule;
      const altRule = rule.dataset.altRule;
      const isMatch = primaryRule === state || altRule === state;
      rule.classList.toggle("is-active", Boolean(isMatch));
      rule.setAttribute("aria-current", String(Boolean(isMatch)));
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
    if (active && cameraError && lastErrorSource === "camera") {
      cameraError.hidden = true;
      lastErrorSource = null;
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

  function showError(message, { preserveCamera = false } = {}) {
    const formatted = formatWarningText(
      message,
      "La cámara no está disponible. Puedes explorar el modelo con el mouse."
    );
    lastErrorSource = preserveCamera ? "model" : "camera";
    if (cameraError) {
      cameraError.hidden = false;
      cameraError.textContent = formatted;
    }
    setHandStatus({ state: "error", message: formatted });
    if (!preserveCamera) {
      setCameraActive(false);
    }
  }

  function clearError({ onlyModelError = true } = {}) {
    if (onlyModelError && lastErrorSource !== "model") return;
    lastErrorSource = null;
    if (cameraError) {
      cameraError.hidden = true;
    }
    if (status?.dataset.state === "error") {
      const isCamActive = webcamContainer?.dataset.active === "true";
      setHandStatus({ state: isCamActive ? "no-hand" : "idle" });
    }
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
    setMenuOpen(false);

    if (scene) {
      scene.hidden = !isModel;
      scene.setAttribute("aria-hidden", String(!isModel));
    }
    if (contentSection) {
      contentSection.hidden = isModel;
    }

    // Actualizar guía de gestos según el modo activo
    if (guideModeTag) {
      guideModeTag.textContent = isModel ? "MODO 3D" : "MODO CARRUSEL";
    }
    if (modelGuideGroup) modelGuideGroup.hidden = !isModel;
    if (carouselGuideGroup) carouselGuideGroup.hidden = isModel;

    onSectionChange(section);

    if (isModel) {
      if (activeCarousel) {
        activeCarousel.destroy();
        activeCarousel = null;
      }
      onReturnToModel();
      return;
    }

    const isPlans = section === "planos";
    const titleText = isPlans ? "Planos Arquitectónicos" : "Documentos del Proyecto";
    const dataPath = resolvePublicAssetUrl(
      isPlans ? "planos/planos.json" : "documentos/documentos.json"
    );

    if (contentTitle) {
      scrambleText(contentTitle, titleText, 400);
    }

    if (contentItems) {
      contentItems.replaceChildren();
      const loadingMsg = document.createElement("p");
      loadingMsg.className = "empty-state";
      loadingMsg.textContent = "Cargando contenido…";
      contentItems.appendChild(loadingMsg);
    }

    fetch(dataPath)
      .then((res) => {
        const contentType = res.headers?.get?.("content-type") || "";
        if (!res.ok || contentType.includes("text/html")) {
          throw new Error(`No se pudo leer ${titleText.toLowerCase()} (HTTP ${res.status})`);
        }
        return res.json();
      })
      .then((items) => {
        if (currentSection !== section) return;
        renderCarousel(Array.isArray(items) ? items : [], isPlans);
      })
      .catch((err) => {
        console.error(`Error al cargar catálogo de ${section} (${dataPath}):`, err);
        if (currentSection !== section) return;
        renderEmpty(isPlans ? "Aún no hay planos disponibles" : "Aún no hay documentos disponibles");
      });
  }

  function renderEmpty(message) {
    if (!contentItems) return;
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = message;
    contentItems.replaceChildren(empty);
  }

  function renderCarousel(items, isPlans) {
    if (!contentItems) return;
    contentItems.hidden = false;
    clearActivePdfViewer();

    if (activeCarousel) {
      activeCarousel.destroy();
      activeCarousel = null;
    }

    if (!items.length) {
      renderEmpty(isPlans ? "Aún no hay planos disponibles" : "Aún no hay documentos disponibles");
      return;
    }

    activeCarousel = createCarousel(contentItems, items, {
      isPlans,
      onOpen: (item) => {
        const isPdf = item.tipo === "pdf" || (!item.tipo && item.archivo?.toLowerCase().endsWith(".pdf"));
        if (isPdf) {
          openPdfViewer(item, isPlans);
        } else {
          openImageViewer(item, isPlans);
        }
      }
    });
  }

  function openImageViewer(item, isPlans) {
    if (!imageViewer || !item) return;
    const rawFile = item.archivo || "";
    const localPath = resolveContentFileUrl(isPlans, rawFile);

    const img = imageViewer.querySelector("img");
    if (img) {
      img.src = localPath;
      img.alt = item.titulo || "Plano";
    }
    imageViewer.showModal();
  }

  function openPdfViewer(item, isPlans) {
    if (!contentSection || !contentItems || !item) return;
    clearActivePdfViewer();

    const rawFile = item.archivo || "";
    const localPath = resolveContentFileUrl(isPlans, rawFile);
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
    backBtn.innerHTML = `← Volver al carrusel`;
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
      sizeBadge.className = "card-badge badge-pdf";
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

    const iframe = document.createElement("iframe");
    iframe.className = "document-frame";
    iframe.src = localPath;
    iframe.title = item.titulo;

    container.append(toolbar, iframe);
    contentItems.hidden = true;
    contentSection.appendChild(container);
    activePdfViewer = container;

    // Evitar que un archivo PDF ausente cargue index.html recursivamente en Vite SPA fallback
    fetch(localPath, { method: "HEAD" })
      .then((res) => {
        if (activePdfViewer !== container) return;
        const contentType = res.headers?.get?.("content-type") || "";
        if (!res.ok || contentType.includes("text/html")) {
          iframe.src = "about:blank";
          iframe.remove();
          const missingMsg = document.createElement("p");
          missingMsg.className = "empty-state";
          missingMsg.textContent = `⚠ El archivo "${rawFile}" no está disponible localmente.`;
          container.appendChild(missingMsg);
        }
      })
      .catch(() => {
        // Ignorar si el protocolo no admite HEAD
      });
  }

  // =========================================================================
  // Asignación de eventos en botones del DOM
  // =========================================================================
  sectionButtons.forEach((button) => {
    button.addEventListener("click", () => {
      showSection(button.dataset.section);
    });
  });

  if (closeContentBtn) {
    closeContentBtn.addEventListener("click", () => {
      showSection("modelo");
    });
  }

  if (resetCameraBtn) {
    resetCameraBtn.addEventListener("click", onResetCamera);
  }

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

  if (imageViewer) {
    const viewerClose = imageViewer.querySelector(".viewer-close");
    if (viewerClose) {
      viewerClose.addEventListener("click", () => imageViewer.close());
    }
  }

  webcam?.addEventListener("error", () => {
    if (webcam.srcObject) {
      showError();
    }
  });

  return {
    setActiveModel,
    setModels,
    getModels: () => modelSelector.getModels(),
    setLoading,
    setHandStatus,
    setCameraActive,
    setCameraLoading,
    showError,
    clearError,
    showSection,
    nextCarousel: () => activeCarousel?.next?.(),
    prevCarousel: () => activeCarousel?.prev?.(),
    openCurrentCarousel: () => activeCarousel?.openCurrent?.(),
    isDetailOpen: () => Boolean(activePdfViewer || imageViewer?.open),
    getMode: () => (currentSection === "modelo" ? "model" : "carousel")
  };
}
