/**
 * @file hand-overlay.js
 * Visualización en canvas 2D de landmarks (21 puntos) y conexiones óseas para 1 o 2 manos,
 * línea conectora en naranja (#e5871b) entre los centros de palma durante el zoom a dos manos,
 * línea de pellizco en modo carrusel y etiqueta del gesto activo (Rotar / Desplazar / Zoom / Carrusel).
 * Paleta estricta: familia azul #156082 y acento naranja #e5871b. Cero tonos verdes.
 */

export const HAND_CONNECTIONS = Object.freeze([
    // Pulgar
    [0, 1], [1, 2], [2, 3], [3, 4],
    // Índice
    [0, 5], [5, 6], [6, 7], [7, 8],
    // Medio
    [9, 10], [10, 11], [11, 12],
    // Anular
    [13, 14], [14, 15], [15, 16],
    // Meñique
    [0, 17], [17, 18], [18, 19], [19, 20],
    // Base de palma / nudillos
    [5, 9], [9, 13], [13, 17]
]);

const PALM_CENTER_INDICES = [0, 5, 9, 13, 17];

const HAND_THEMES = [
    {
        stroke: "rgba(68, 169, 212, 0.88)",
        joint: "#38a2cb",
        jointCore: "#eaf6fc",
        badgeBg: "rgba(10, 31, 43, 0.92)",
        badgeBorder: "#44a9d4",
        badgeText: "#44a9d4"
    },
    {
        stroke: "rgba(94, 163, 199, 0.88)",
        joint: "#2b7d9f",
        jointCore: "#dcf0f9",
        badgeBg: "rgba(10, 31, 43, 0.92)",
        badgeBorder: "#5ea3c7",
        badgeText: "#5ea3c7"
    }
];

const GESTURE_LABELS = {
    rotating: "Rotar",
    panning: "Desplazar",
    zooming: "Zoom · dos puños",
    "zoom-paused": "Zoom en pausa",
    carousel: "Carrusel",
    "one-hand": "Rotar",
    "two-hands": "Zoom · dos puños"
};

/**
 * Determina si el canvas tiene aplicado un reflejo horizontal vía CSS (scaleX(-1)).
 */
function isCanvasCssMirrored(canvas) {
    if (typeof window === "undefined" || !canvas) return false;
    const style = window.getComputedStyle?.(canvas);
    if (!style) return false;
    const tr = style.transform || "";
    return tr !== "none" && (tr.includes("matrix(-1") || tr.includes("scaleX(-1)"));
}

function computePixelPalmCenter(points) {
    let sumX = 0;
    let sumY = 0;
    for (const idx of PALM_CENTER_INDICES) {
        const pt = points[idx] || points[0] || { x: 0, y: 0 };
        sumX += pt.x;
        sumY += pt.y;
    }
    return {
        x: sumX / PALM_CENTER_INDICES.length,
        y: sumY / PALM_CENTER_INDICES.length
    };
}

/**
 * Crea el controlador del overlay visual sobre el canvas.
 * @param {HTMLCanvasElement|null} canvas
 * @param {HTMLVideoElement|null} video
 */
export function createHandOverlay(canvas, video) {
    if (!canvas) {
        return {
            resize() {},
            draw() {},
            clear() {},
            dispose() {}
        };
    }

    const ctx = canvas.getContext("2d");
    let cachedCssMirrored = isCanvasCssMirrored(canvas);
    let hasDrawnContent = false;

    function resize() {
        if (!canvas || !video) return;
        const width = video.videoWidth || 640;
        const height = video.videoHeight || 480;
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        cachedCssMirrored = isCanvasCssMirrored(canvas);
    }

    function clear() {
        if (!ctx || !canvas) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        hasDrawnContent = false;
    }

    function drawBadge(text, badgeX, badgeY, mode, cssMirrored, theme) {
        ctx.save();
        ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        const paddingX = 10;
        const textMetrics = ctx.measureText(text);
        const badgeWidth = textMetrics.width + paddingX * 2;
        const badgeHeight = 22;

        if (cssMirrored) {
            ctx.translate(badgeX, badgeY);
            ctx.scale(-1, 1);
            ctx.translate(-badgeX, -badgeY);
        }

        ctx.beginPath();
        const rx = badgeX - badgeWidth / 2;
        const ry = badgeY - badgeHeight / 2;
        const r = badgeHeight / 2;
        ctx.roundRect(rx, ry, badgeWidth, badgeHeight, r);

        if (mode === "zooming" || mode === "two-hands") {
            ctx.fillStyle = "rgba(10, 31, 43, 0.92)";
            ctx.fill();
            ctx.lineWidth = 1.8;
            ctx.strokeStyle = "#e5871b";
            ctx.stroke();
            ctx.fillStyle = "#e5871b";
        } else if (mode === "panning") {
            ctx.fillStyle = "rgba(10, 31, 43, 0.92)";
            ctx.fill();
            ctx.lineWidth = 1.8;
            ctx.strokeStyle = "#5ea3c7";
            ctx.stroke();
            ctx.fillStyle = "#e6f0f5";
        } else {
            ctx.fillStyle = theme.badgeBg;
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = theme.badgeBorder;
            ctx.stroke();
            ctx.fillStyle = theme.badgeText;
        }

        ctx.fillText(text, badgeX, badgeY);
        ctx.restore();
    }

    /**
     * Dibuja esqueletos de 1 o 2 manos, nodo central de puño en panning (1 mano),
     * línea naranja entre centros de palma en zoom (2 manos) y badge de estado.
     */
    function draw({ hands = [], mode = "no-hand", pinchRatio = 1.0 } = {}) {
        if (!ctx || !canvas) return;
        if (!Array.isArray(hands) || hands.length === 0) {
            clear();
            return;
        }
        clear();

        const width = canvas.width;
        const height = canvas.height;
        if (!width || !height) return;

        const cssMirrored = cachedCssMirrored;
        const gestureText = GESTURE_LABELS[mode] || null;

        // El resaltado de pellizco pulgar-índice solo aplica en modo carrusel (pinch-tap)
        const safePinch = Number.isFinite(pinchRatio) ? pinchRatio : 1.0;
        const carouselPinchFactor = mode === "carousel"
            ? Math.max(0, Math.min(1, (0.62 - safePinch) / (0.62 - 0.42)))
            : 0;

        const mappedHands = [];

        hands.forEach((landmarks, handIndex) => {
            if (!Array.isArray(landmarks) || landmarks.length < 21) return;

            const theme = HAND_THEMES[handIndex % HAND_THEMES.length];
            const points = landmarks.map((pt) => {
                const rawX = Number.isFinite(pt?.x) ? pt.x : 0.5;
                const rawY = Number.isFinite(pt?.y) ? pt.y : 0.5;
                const normX = cssMirrored ? rawX : 1 - rawX;
                return {
                    x: normX * width,
                    y: rawY * height
                };
            });

            mappedHands.push({
                points,
                palmCenter: computePixelPalmCenter(points),
                theme
            });
        });

        if (mappedHands.length === 0) return;

        // 1. Dibujar esqueleto y articulaciones de cada mano detectada
        mappedHands.forEach(({ points, palmCenter: pCenter, theme }) => {
            ctx.save();
            ctx.beginPath();
            ctx.lineWidth = mode === "panning" ? 2.6 : 2.2;
            ctx.strokeStyle = theme.stroke;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
                const p1 = points[startIdx];
                const p2 = points[endIdx];
                if (p1 && p2) {
                    ctx.moveTo(p1.x, p1.y);
                    ctx.lineTo(p2.x, p2.y);
                }
            }
            ctx.stroke();
            ctx.restore();

            // Indicador central azul claro en la palma cuando se desplaza con puño cerrado (1 mano)
            if (mode === "panning" && mappedHands.length === 1) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(pCenter.x, pCenter.y, 6.0, 0, Math.PI * 2);
                ctx.fillStyle = "rgba(94, 163, 199, 0.85)";
                ctx.fill();

                ctx.beginPath();
                ctx.arc(pCenter.x, pCenter.y, 2.5, 0, Math.PI * 2);
                ctx.fillStyle = "#e6f0f5";
                ctx.fill();
                ctx.restore();
            }

            // Línea de pellizco naranja únicamente en modo carrusel
            const thumbTip = points[4];
            const indexTip = points[8];
            if (thumbTip && indexTip && carouselPinchFactor > 0.05) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(thumbTip.x, thumbTip.y);
                ctx.lineTo(indexTip.x, indexTip.y);
                const lineAlpha = (0.25 + 0.75 * carouselPinchFactor).toFixed(2);
                ctx.strokeStyle = `rgba(229, 135, 27, ${lineAlpha})`;
                ctx.lineWidth = 1.8 + 2.4 * carouselPinchFactor;
                ctx.lineCap = "round";
                if (carouselPinchFactor > 0.35) {
                    ctx.shadowColor = "#e5871b";
                    ctx.shadowBlur = 10 * carouselPinchFactor;
                }
                ctx.stroke();
                ctx.restore();
            }

            const jointGroups = new Map();
            points.forEach((pt, idx) => {
                const isThumbOrIndexTip = idx === 4 || idx === 8;
                const isThumbOrIndex = idx >= 1 && idx <= 8;
                const isJointRoot = idx === 0 || idx === 9 || idx === 13 || idx === 17;
                if (isThumbOrIndexTip && carouselPinchFactor > 0.1) {
                    const tipRadius = 4.5 + 2.5 * carouselPinchFactor;
                    const tipAlpha = (0.45 + 0.55 * carouselPinchFactor).toFixed(2);
                    const key = `pinch:${tipAlpha}`;
                    if (!jointGroups.has(key)) jointGroups.set(key, { color: `rgba(229, 135, 27, ${tipAlpha})`, circles: [] });
                    jointGroups.get(key).circles.push([pt, tipRadius, pt, 2.2, "#fff6eb"]);
                } else if (isThumbOrIndex) {
                    if (!jointGroups.has("tips")) jointGroups.set("tips", { color: "#38a2cb", core: "#eaf6fc", circles: [] });
                    jointGroups.get("tips").circles.push([pt, 3.3, pt, 1.7]);
                } else {
                    const radius = isJointRoot ? 3.5 : 2.5;
                    const key = `joints:${theme.joint}`;
                    if (!jointGroups.has(key)) jointGroups.set(key, { color: theme.joint, core: theme.jointCore, circles: [] });
                    jointGroups.get(key).circles.push([pt, radius, pt, radius * 0.45]);
                }
            });
            for (const group of jointGroups.values()) {
                ctx.beginPath();
                for (const [outer, radius] of group.circles) ctx.moveTo(outer.x + radius, outer.y), ctx.arc(outer.x, outer.y, radius, 0, Math.PI * 2);
                ctx.fillStyle = group.color;
                ctx.fill();
                ctx.beginPath();
                for (const [, , inner, radius] of group.circles) ctx.moveTo(inner.x + radius, inner.y), ctx.arc(inner.x, inner.y, radius, 0, Math.PI * 2);
                ctx.fillStyle = group.core || "#eaf6fc";
                ctx.fill();
            }
        });

        // 2. Línea conectora naranja (#e5871b) entre centros de palma en zoom a dos manos
        const isTwoHandZoom = mappedHands.length >= 2 && (mode === "zooming" || mode === "two-hands" || mode === "zoom-paused");

        if (isTwoHandZoom) {
            const c1 = mappedHands[0].palmCenter;
            const c2 = mappedHands[1].palmCenter;
            const midX = (c1.x + c2.x) * 0.5;
            const midY = (c1.y + c2.y) * 0.5;

            ctx.save();
            ctx.lineCap = "round";
            ctx.strokeStyle = mode === "zoom-paused" ? "rgba(159, 184, 198, 0.9)" : "rgba(229, 135, 27, 0.92)";
            ctx.lineWidth = 3.2;
            ctx.setLineDash?.(mode === "zoom-paused" ? [7, 6] : []);
            ctx.shadowColor = mode === "zoom-paused" ? "transparent" : "#e5871b";
            ctx.shadowBlur = 10;

            ctx.beginPath();
            ctx.moveTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y);
            ctx.stroke();
            ctx.restore();

            for (const node of [c1, c2, { x: midX, y: midY, isMid: true }]) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(node.x, node.y, node.isMid ? 4.5 : 5.5, 0, Math.PI * 2);
                ctx.fillStyle = mode === "zoom-paused" ? "#9fb8c6" : "#e5871b";
                ctx.shadowColor = mode === "zoom-paused" ? "transparent" : "#e5871b";
                ctx.shadowBlur = 8;
                ctx.fill();

                ctx.beginPath();
                ctx.arc(node.x, node.y, 2.2, 0, Math.PI * 2);
                ctx.fillStyle = "#fff6eb";
                ctx.fill();
                ctx.restore();
            }
        }

        // 3. Badge de gesto activo (centrado entre manos si hay 2, o sobre la mano activa si hay 1)
        if (gestureText) {
            if (mappedHands.length >= 2) {
                const c1 = mappedHands[0].palmCenter;
                const c2 = mappedHands[1].palmCenter;
                const minY1 = Math.min(...mappedHands[0].points.map((p) => p.y));
                const minY2 = Math.min(...mappedHands[1].points.map((p) => p.y));
                const badgeX = (c1.x + c2.x) * 0.5;
                const badgeY = Math.max(22, Math.min(minY1, minY2) - 18);
                drawBadge(gestureText, badgeX, badgeY, mode, cssMirrored, mappedHands[0].theme);
            } else {
                const first = mappedHands[0];
                const minY = Math.min(...first.points.map((p) => p.y));
                const badgeX = first.points[0].x;
                const badgeY = Math.max(22, minY - 18);
                drawBadge(gestureText, badgeX, badgeY, mode, cssMirrored, first.theme);
            }
        }
        hasDrawnContent = true;
    }

    function dispose() {
        clear();
    }

    return {
        resize,
        draw,
        clear,
        dispose
    };
}
