/**
 * carousel.js — Carrusel 3D cilíndrico unificado para Planos y Documentos.
 *
 * Tarjetas dispuestas en un cilindro CSS 3D sin traslapes incluso con >= 14 elementos.
 * Conserva diferenciación visual PDF (azul claro) vs Imagen (naranja) y soporta
 * navegación por rueda de mouse, teclado, arrastre, clics directos y gestos.
 */

import { resolveContentFileUrl } from "./model-loader.js";

export function createCarousel(
  container,
  items = [],
  { onOpen = () => {}, isPlans = false, ariaLabel = "Carrusel de planos y documentos" } = {}
) {
  if (!container) return null;

  let currentItems = [...items];
  let currentIndex = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragDeltaX = 0;
  let lastWheelTime = 0;
  let isAnimating = false;
  let animationTimer = null;

  // Contenedor principal del carrusel
  const root = document.createElement("div");
  root.className = "carousel-root";
  root.tabIndex = 0;
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", ariaLabel);

  // Escenario 3D
  const stage = document.createElement("div");
  stage.className = "carousel-stage";

  // Cilindro rotativo
  const cylinder = document.createElement("div");
  cylinder.className = "carousel-cylinder";
  stage.appendChild(cylinder);

  // Barra de controles inferiores: flechas + indicador monoespaciado
  const controls = document.createElement("div");
  controls.className = "carousel-controls";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "carousel-nav-btn prev";
  prevBtn.setAttribute("aria-label", "Elemento anterior");
  prevBtn.innerHTML = `<span aria-hidden="true">‹</span>`;

  const indicator = document.createElement("div");
  indicator.className = "carousel-indicator";
  indicator.setAttribute("aria-live", "polite");

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "carousel-nav-btn next";
  nextBtn.setAttribute("aria-label", "Elemento siguiente");
  nextBtn.innerHTML = `<span aria-hidden="true">›</span>`;

  controls.append(prevBtn, indicator, nextBtn);
  root.append(stage, controls);
  container.replaceChildren(root);

  let cardElements = [];

  function getCardRadius(count) {
    // Radio cilíndrico proporcional a la cantidad de tarjetas para evitar colisiones (ej. 14 tarjetas)
    const cardWidth = 320;
    const cardGap = 28;
    const effectiveCount = Math.max(count, 8);
    const angleStepRad = (2 * Math.PI) / effectiveCount;
    return Math.max(480, Math.round(((cardWidth + cardGap) / 2) / Math.tan(angleStepRad / 2)));
  }

  function getAngleStep(count) {
    if (count <= 1) return 0;
    // Paso exacto dentro de 360 grados para evitar que la última tarjeta se superponga con la primera
    return 360 / Math.max(count, 8);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildCards() {
    cylinder.replaceChildren();
    cardElements = [];

    if (!root.isConnected) {
      container.replaceChildren(root);
    }

    if (!currentItems.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "Aún no hay elementos disponibles en esta categoría";
      container.replaceChildren(empty);
      return;
    }

    const count = currentItems.length;

    currentItems.forEach((item, index) => {
      const card = document.createElement("article");
      card.className = "carousel-card";
      card.dataset.index = String(index);
      const itemIsPlans = typeof item.isPlans === "boolean" ? item.isPlans : Boolean(isPlans);
      const categoryLabel = item.categoria === "plano" || itemIsPlans ? "PLANO" : "DOCUMENTO";
      card.dataset.category = itemIsPlans ? "planos" : "documentos";
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `${item.titulo} (${categoryLabel}, ${index + 1} de ${count})`);

      const rawFile = item.archivo || "";
      const localPath = item.url || resolveContentFileUrl(itemIsPlans, rawFile);
      const isPdf = item.tipo === "pdf" || (!item.tipo && rawFile.toLowerCase().endsWith(".pdf"));
      const sizeStr = Number.isFinite(item.tamanoMB)
        ? `${item.tamanoMB.toFixed(1)} MB`
        : (item.tamanoMB ? `${item.tamanoMB} MB` : "");

      if (isPdf) {
        card.classList.add("type-pdf");
        card.innerHTML = `
          <div class="card-inner">
            <div class="card-badge-row">
              <div class="card-badges-left">
                <span class="card-badge badge-pdf">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                  </svg>
                  PDF
                </span>
                <span class="card-category-tag">${categoryLabel}</span>
              </div>
              ${sizeStr ? `<span class="card-size-mono">${sizeStr}</span>` : ""}
            </div>
            <div class="card-doc-icon" aria-hidden="true">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <line x1="10" y1="9" x2="8" y2="9"></line>
              </svg>
            </div>
            <div class="card-doc-info">
              <h3 class="card-doc-title">${escapeHtml(item.titulo)}</h3>
              <p class="card-hint">Presiona o haz clic para abrir</p>
            </div>
          </div>
        `;
      } else {
        card.classList.add("type-image");
        card.innerHTML = `
          <div class="card-inner">
            <div class="card-image-wrap">
              <img src="${localPath}" alt="${escapeHtml(item.titulo)}" loading="lazy">
            </div>
            <div class="card-image-info">
              <div class="card-badge-row">
                <div class="card-badges-left">
                  <span class="card-badge badge-image">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                      <circle cx="8.5" cy="8.5" r="1.5"></circle>
                      <polyline points="21 15 16 10 5 21"></polyline>
                    </svg>
                    IMAGEN
                  </span>
                  <span class="card-category-tag">${categoryLabel}</span>
                </div>
                ${sizeStr ? `<span class="card-size-mono">${sizeStr}</span>` : ""}
              </div>
              <h3 class="card-image-title">${escapeHtml(item.titulo)}</h3>
              <p class="card-hint">Haz clic para ampliar</p>
            </div>
          </div>
        `;
      }

      card.addEventListener("click", () => {
        if (index === currentIndex) {
          openCurrent();
        } else {
          goTo(index);
        }
      });

      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (index === currentIndex) {
            openCurrent();
          } else {
            goTo(index);
          }
        }
      });

      cylinder.appendChild(card);
      cardElements.push(card);
    });

    updatePositions();
  }

  function updatePositions() {
    if (!currentItems.length) return;

    const count = currentItems.length;
    const radius = getCardRadius(count);
    const angleStep = getAngleStep(count);

    // Rotación del cilindro
    const cylinderAngle = -currentIndex * angleStep;
    cylinder.style.transform = `translateZ(-${radius}px) rotateY(${cylinderAngle}deg)`;

    // Posición individual de cada tarjeta sobre el cilindro
    cardElements.forEach((card, index) => {
      const cardAngle = index * angleStep;
      card.style.transform = `rotateY(${cardAngle}deg) translateZ(${radius}px)`;

      // Diferencia circular mínima respecto a la tarjeta frontal
      let diff = (index - currentIndex) % count;
      if (diff > count / 2) diff -= count;
      if (diff < -count / 2) diff += count;

      const isActive = index === currentIndex;
      card.classList.toggle("is-active", isActive);
      card.setAttribute("aria-current", String(isActive));

      const absDiff = Math.abs(diff);
      if (isActive) {
        card.style.opacity = "1";
        card.style.filter = "none";
        card.style.pointerEvents = "auto";
      } else if (absDiff <= 2) {
        card.style.opacity = `${Math.max(0.35, 1 - absDiff * 0.3)}`;
        card.style.filter = "brightness(0.65) blur(1px)";
        card.style.pointerEvents = "auto";
      } else {
        card.style.opacity = "0.14";
        card.style.filter = "brightness(0.4) blur(2px)";
        card.style.pointerEvents = "none";
      }
    });

    // Indicador monoespaciado (ej. 01 / 14)
    const curStr = String(currentIndex + 1).padStart(2, "0");
    const totStr = String(count).padStart(2, "0");
    indicator.innerHTML = `<span class="indicator-active">${curStr}</span> <span class="indicator-sep">/</span> <span class="indicator-total">${totStr}</span>`;

    prevBtn.disabled = count <= 1;
    nextBtn.disabled = count <= 1;
  }

  function finishAnimation() {
    isAnimating = false;
    if (animationTimer !== null) {
      clearTimeout(animationTimer);
      animationTimer = null;
    }
  }

  function onCylinderTransitionEnd(e) {
    if (e.target === cylinder && e.propertyName === "transform") {
      finishAnimation();
    }
  }

  function goTo(index) {
    if (!currentItems.length || isAnimating) return;
    const count = currentItems.length;
    const nextIndex = ((index % count) + count) % count;
    if (nextIndex === currentIndex) return;

    if (count > 1) {
      isAnimating = true;
      if (animationTimer !== null) {
        clearTimeout(animationTimer);
      }
      // Respaldo por si transitionend no dispara (p. ej. reduced-motion o pestaña oculta)
      animationTimer = setTimeout(finishAnimation, 550);
    }

    currentIndex = nextIndex;
    updatePositions();
  }

  function next() {
    if (!currentItems.length) return;
    goTo(currentIndex + 1);
  }

  function prev() {
    if (!currentItems.length) return;
    goTo(currentIndex - 1);
  }

  function openCurrent() {
    if (!currentItems.length) return;
    const item = currentItems[currentIndex];
    if (item) {
      onOpen(item, currentIndex);
    }
  }

  function setItems(newItems) {
    finishAnimation();
    currentItems = Array.isArray(newItems) ? [...newItems] : [];
    currentIndex = 0;
    buildCards();
  }

  function onWheel(e) {
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheelTime < 240) return;

    if (Math.abs(e.deltaY) > 15 || Math.abs(e.deltaX) > 15) {
      lastWheelTime = now;
      if (e.deltaY > 0 || e.deltaX > 0) {
        next();
      } else {
        prev();
      }
    }
  }

  function onKeyDown(e) {
    if (document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA") {
      return;
    }

    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      next();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      prev();
    } else if (e.key === "Enter" && document.activeElement === root) {
      e.preventDefault();
      openCurrent();
    }
  }

  function onPointerDown(e) {
    if (e.target.closest("button") || e.target.closest("a")) return;
    isDragging = true;
    dragStartX = e.clientX;
    dragDeltaX = 0;
    root.setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e) {
    if (!isDragging) return;
    dragDeltaX = e.clientX - dragStartX;
  }

  function onPointerUp(e) {
    if (!isDragging) return;
    isDragging = false;
    root.releasePointerCapture?.(e.pointerId);

    const DRAG_THRESHOLD = 45;
    if (dragDeltaX < -DRAG_THRESHOLD) {
      next();
    } else if (dragDeltaX > DRAG_THRESHOLD) {
      prev();
    }
    dragDeltaX = 0;
  }

  cylinder.addEventListener("transitionend", onCylinderTransitionEnd);
  prevBtn.addEventListener("click", () => prev());
  nextBtn.addEventListener("click", () => next());
  root.addEventListener("wheel", onWheel, { passive: false });
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("pointerdown", onPointerDown);
  root.addEventListener("pointermove", onPointerMove);
  root.addEventListener("pointerup", onPointerUp);
  root.addEventListener("pointercancel", onPointerUp);

  buildCards();

  function destroy() {
    finishAnimation();
    cylinder.removeEventListener("transitionend", onCylinderTransitionEnd);
    root.removeEventListener("wheel", onWheel);
    root.removeEventListener("keydown", onKeyDown);
    root.removeEventListener("pointerdown", onPointerDown);
    root.removeEventListener("pointermove", onPointerMove);
    root.removeEventListener("pointerup", onPointerUp);
    root.removeEventListener("pointercancel", onPointerUp);
    root.remove();
  }

  return {
    next,
    prev,
    goTo,
    openCurrent,
    setItems,
    destroy,
    getCurrentIndex: () => currentIndex,
    getCurrentItem: () => currentItems[currentIndex] || null,
    getCount: () => currentItems.length
  };
}
