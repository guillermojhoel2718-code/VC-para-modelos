import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const appDir = path.resolve(__dirname, "..");
const distDir = path.resolve(appDir, "dist");
const portableDir = path.resolve(appDir, "../portable");
const portableAppDir = path.resolve(portableDir, "app");
const portableNodeDir = path.resolve(portableDir, "node");

const withNode = process.argv.includes("--with-node");

console.log("==================================================");
console.log("  Generador de Paquete Portable - Centro San Luis");
console.log("==================================================");

// 0. Sincronizar contenidos (planos y documentos) de forma tolerante si existe sync-content.mjs
const syncContentPath = path.resolve(appDir, "tools/sync-content.mjs");
if (fs.existsSync(syncContentPath)) {
    console.log("\n[0/5] Sincronizando contenidos con sync-content.mjs...");
    try {
        execSync(`node "${syncContentPath}"`, {
            cwd: appDir,
            stdio: "inherit"
        });
        console.log("  sync-content.mjs finalizado exitosamente.");
    } catch (err) {
        console.warn("  [ADVERTENCIA] Error al ejecutar sync-content.mjs:", err.message);
    }
} else {
    console.log("\n[0/5] sync-content.mjs no presente, continuando con la compilación.");
}

// 1. Ejecutar vite build
console.log("\n[1/5] Ejecutando compilación con Vite...");
execSync("npx vite build", {
    cwd: appDir,
    stdio: "inherit"
});

if (!fs.existsSync(distDir)) {
    console.error("[ERROR] No se encontró el directorio dist/ tras la compilación.");
    process.exit(1);
}

// 2. Preparar carpeta portable/app/
console.log("\n[2/5] Copiando dist/ a portable/app/ ...");
if (fs.existsSync(portableAppDir)) {
    fs.rmSync(portableAppDir, { recursive: true, force: true });
}
fs.mkdirSync(portableAppDir, { recursive: true });

// Leer descriptor dinámico de modelos (app/public/models/modelos.json)
const publicDir = path.resolve(appDir, "public");
const modelsJsonSrc = path.resolve(publicDir, "models/modelos.json");
let modelRegistryEntries = [];
const fbxOmitSet = new Set();

if (fs.existsSync(modelsJsonSrc)) {
    try {
        const parsed = JSON.parse(fs.readFileSync(modelsJsonSrc, "utf8"));
        if (Array.isArray(parsed)) {
            modelRegistryEntries = parsed;
            for (const item of modelRegistryEntries) {
                if (item?.glb && item?.fbx) {
                    const glbCandidate = path.resolve(publicDir, item.glb);
                    if (fs.existsSync(glbCandidate) && fs.statSync(glbCandidate).size > 1000) {
                        const normalizedFbxRel = path.normalize(item.fbx).toLowerCase();
                        fbxOmitSet.add(normalizedFbxRel);
                    }
                }
            }
        }
    } catch (err) {
        console.warn("  [ADVERTENCIA] No se pudo parsear app/public/models/modelos.json:", err.message);
    }
}

function copyDirExcludingFbxWhenGlbExists(src, dest, rootForRel = distDir) {
    if (!fs.existsSync(src)) return;
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
        // Ignorar archivos temporales
        if (entry.name.startsWith("temp_")) {
            continue;
        }

        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);

        if (entry.isDirectory()) {
            fs.mkdirSync(destPath, { recursive: true });
            copyDirExcludingFbxWhenGlbExists(srcPath, destPath, rootForRel);
        } else {
            const isFbx = entry.name.toLowerCase().endsWith(".fbx");
            if (isFbx) {
                const relToRoot = path.normalize(path.relative(rootForRel, srcPath)).toLowerCase();
                if (fbxOmitSet.has(relToRoot)) {
                    console.log(`  [omitido por modelos.json .glb] ${path.relative(rootForRel, srcPath)}`);
                    continue;
                }
                const matchingGlbName = entry.name.replace(/\.fbx$/i, ".glb");
                const matchingGlbEntry = entries.find(
                    (e) => e.name.toLowerCase() === matchingGlbName.toLowerCase()
                );
                if (matchingGlbEntry) {
                    const glbStats = fs.statSync(path.join(src, matchingGlbEntry.name));
                    if (glbStats.size > 1000) {
                        console.log(`  [omitido por .glb] ${path.relative(rootForRel, srcPath)}`);
                        continue;
                    }
                }
            }
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

copyDirExcludingFbxWhenGlbExists(distDir, portableAppDir, distDir);

// Garantizar copia explícita de modelos.json y de toda carpeta de modelo listada
if (fs.existsSync(modelsJsonSrc)) {
    const modelsJsonDest = path.resolve(portableAppDir, "models/modelos.json");
    fs.mkdirSync(path.dirname(modelsJsonDest), { recursive: true });
    fs.copyFileSync(modelsJsonSrc, modelsJsonDest);
    console.log("  [modelos.json] Copiado a portable/app/models/modelos.json");

    const copiedModelDirs = new Set();
    for (const item of modelRegistryEntries) {
        const relPaths = [item?.glb, item?.fbx].filter((p) => typeof p === "string" && p.trim().length > 0);
        for (const relFile of relPaths) {
            const cleanRelDir = path.dirname(relFile.replace(/^[/\\]+/, ""));
            if (!cleanRelDir || cleanRelDir === "." || copiedModelDirs.has(cleanRelDir.toLowerCase())) {
                continue;
            }
            copiedModelDirs.add(cleanRelDir.toLowerCase());

            const srcModelDir = path.resolve(publicDir, cleanRelDir);
            const destModelDir = path.resolve(portableAppDir, cleanRelDir);
            if (fs.existsSync(srcModelDir) && fs.statSync(srcModelDir).isDirectory()) {
                fs.mkdirSync(destModelDir, { recursive: true });
                copyDirExcludingFbxWhenGlbExists(srcModelDir, destModelDir, publicDir);
                console.log(`  [carpeta modelo] Asegurada: ${cleanRelDir}`);
            }
        }

        // Si no existe GLB ni FBX en public pero sí el archivo "origen", respaldar el FBX para no dejar roto el paquete
        const hasGlbInPortable = item?.glb && fs.existsSync(path.resolve(portableAppDir, item.glb.replace(/^[/\\]+/, "")));
        const hasFbxInPortable = item?.fbx && fs.existsSync(path.resolve(portableAppDir, item.fbx.replace(/^[/\\]+/, "")));
        if (!hasGlbInPortable && !hasFbxInPortable && item?.fbx && item?.origen) {
            const origenPath = path.resolve(appDir, item.origen);
            const destFbxPath = path.resolve(portableAppDir, item.fbx.replace(/^[/\\]+/, ""));
            if (fs.existsSync(origenPath)) {
                fs.mkdirSync(path.dirname(destFbxPath), { recursive: true });
                fs.copyFileSync(origenPath, destFbxPath);
                console.log(`  [respaldo origen] Copiado FBX desde origen para "${item.key}": ${item.fbx}`);
            }
        }
    }
}

console.log("  Archivos copiados a portable/app/ exitosamente.");

// 3. Generar portable/serve.mjs
console.log("\n[3/5] Generando portable/serve.mjs ...");
const serveScriptContent = `import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exec } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 5173;
const HOST = "127.0.0.1";
const STATIC_ROOT = path.resolve(__dirname, "app");

const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".fbx": "application/octet-stream",
    ".task": "application/octet-stream",
    ".bin": "application/octet-stream",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".ico": "image/x-icon"
};

const server = http.createServer((req, res) => {
    // Cabeceras CORS universales
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");

    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method Not Allowed");
        return;
    }

    try {
        const parsedUrl = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
        let pathname = parsedUrl.pathname;
        try {
            pathname = decodeURIComponent(pathname);
        } catch {
            // usar pathname tal cual si la secuencia URI no es decodificable
        }

        if (pathname.endsWith("/")) {
            pathname += "index.html";
        }

        let relativePath = pathname;
        while (relativePath.startsWith("/") || relativePath.startsWith("\\\\")) {
            relativePath = relativePath.slice(1);
        }
        const filePath = path.normalize(path.join(STATIC_ROOT, relativePath));

        // Protección contra path traversal (comparación case-insensitive para Windows)
        if (!filePath.toLowerCase().startsWith(STATIC_ROOT.toLowerCase())) {
            res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Forbidden");
            return;
        }

        fs.stat(filePath, (err, stats) => {
            if (err || !stats.isFile()) {
                res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
                res.end("404 Not Found");
                return;
            }

            const ext = path.extname(filePath).toLowerCase();
            const contentType = MIME_TYPES[ext] || "application/octet-stream";
            const range = req.headers.range;

            // Soporte de solicitudes Range (HTTP 206) para visores de PDF, multimedia y modelos
            if (range) {
                const parts = range.replace(/bytes=/, "").split("-");
                const start = parseInt(parts[0], 10);
                const end = parts[1] ? parseInt(parts[1], 10) : stats.size - 1;

                if (isNaN(start) || isNaN(end) || start >= stats.size || end >= stats.size || start > end) {
                    res.writeHead(416, {
                        "Content-Range": \`bytes */\${stats.size}\`,
                        "Content-Type": "text/plain; charset=utf-8"
                    });
                    res.end("Range Not Satisfiable");
                    return;
                }

                res.writeHead(206, {
                    "Content-Range": \`bytes \${start}-\${end}/\${stats.size}\`,
                    "Accept-Ranges": "bytes",
                    "Content-Length": (end - start) + 1,
                    "Content-Type": contentType,
                    "Cache-Control": "no-cache"
                });

                if (req.method === "HEAD") {
                    res.end();
                    return;
                }

                const stream = fs.createReadStream(filePath, { start, end });
                stream.pipe(res);
                stream.on("error", () => {
                    if (!res.headersSent) {
                        res.writeHead(500);
                        res.end();
                    }
                });
                return;
            }

            res.writeHead(200, {
                "Content-Type": contentType,
                "Content-Length": stats.size,
                "Accept-Ranges": "bytes",
                "Cache-Control": "no-cache"
            });

            if (req.method === "HEAD") {
                res.end();
                return;
            }

            const stream = fs.createReadStream(filePath);
            stream.pipe(res);
            stream.on("error", (streamErr) => {
                console.error("Error al transmitir archivo:", streamErr);
                if (!res.headersSent) {
                    res.writeHead(500);
                    res.end("Internal Server Error");
                }
            });
        });
    } catch (parseError) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bad Request");
    }
});

server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
        console.error(\`[ERROR] El puerto \${PORT} ya está en uso en \${HOST}.\`);
        console.error("Detén el proceso que está usando el puerto antes de iniciar.");
    } else {
        console.error("Error del servidor portable:", err);
    }
});

server.listen(PORT, HOST, () => {
    const url = \`http://\${HOST}:\${PORT}\`;
    console.log("==================================================");
    console.log("  Centro Comunitario San Luis - Servidor Portable");
    console.log(\`  URL: \${url}\`);
    console.log("  Presiona Ctrl+C para detener el servidor.");
    console.log("==================================================");

    if (!process.env.NO_OPEN) {
        const openCmd =
            process.platform === "win32"
                ? \`start "" "\${url}"\`
                : process.platform === "darwin"
                ? \`open "\${url}"\`
                : \`xdg-open "\${url}"\`;

        exec(openCmd, () => {});
    }
});
`;

fs.writeFileSync(path.join(portableDir, "serve.mjs"), serveScriptContent, "utf8");
console.log("  portable/serve.mjs generado.");

// 4. Generar portable/iniciar.bat y portable/LEEME.txt
console.log("\n[4/5] Generando portable/iniciar.bat y portable/LEEME.txt ...");
const iniciarBatContent = `@echo off
setlocal
title Centro Comunitario San Luis - Visor 3D

cd /d "%~dp0"

echo ====================================================
echo   Centro Comunitario San Luis - Visor 3D Portable
echo ====================================================
echo.

if exist "%~dp0node\\node.exe" (
    echo Iniciando con Node.js embebido...
    "%~dp0node\\node.exe" "%~dp0serve.mjs"
    goto :end
)

where node >nul 2>nul
if %ERRORLEVEL% equ 0 (
    echo Iniciando con Node.js del sistema...
    node "%~dp0serve.mjs"
    goto :end
)

echo [ERROR] No se encontro Node.js en el sistema ni en portable\\node\\node.exe.
echo.
echo Para ejecutar esta aplicacion portable se requiere Node.js (v18 o superior).
echo Puedes descargarlo e instalarlo desde: https://nodejs.org/
echo O copiar node.exe dentro de la carpeta: "%~dp0node\\"
echo.
pause

:end
`;

fs.writeFileSync(path.join(portableDir, "iniciar.bat"), iniciarBatContent, "utf8");

const leemeContent = `========================================================================
CENTRO COMUNITARIO SAN LUIS — VISOR 3D INTERACTIVO (PORTABLE)
========================================================================

INSTRUCCIONES DE USO:
1. Haga doble clic en el archivo "iniciar.bat".
2. Se iniciará un servidor web local en http://127.0.0.1:5173 y se abrirá
   automáticamente su navegador predeterminado.
3. Para cerrar la aplicación, cierre el navegador y presione Ctrl+C en la
   ventana de consola negra.

REQUISITOS:
- Windows 10/11 con navegador web moderno (Edge, Chrome, Firefox, etc.).
- Si la carpeta "node/" no contiene "node.exe", se requiere tener instalado
  Node.js (https://nodejs.org/) en el sistema.

INTERACCIÓN Y CONTROLES:
- Mouse:
  * Clic izquierdo + arrastrar: Rotar la vista del modelo.
  * Rueda del ratón: Acercar o alejar (zoom).
  * Clic derecho + arrastrar: Desplazar la cámara (pan).
- Gestos con una sola mano en cámara (botón "Activar cámara"):
  * Mano abierta + mover: Rotar el modelo.
  * Puño cerrado + mover: Desplazar la vista (pan).
  * Pellizco índice-pulgar: Separar acerca, juntar aleja (repetible con límites suaves).
  * Sin mano (tras 5 s): Rotación automática suave continua.
  * En carrusel (Planos/Documentos): Deslizar cambia tarjeta; pellizco rápido abre.
- Navegación:
  * "Menú ▾": Alterna dinámicamente entre los modelos 3D registrados en modelos.json, "Planos" y "Documentos".
  * Icono "Centrar vista": Restaura la posición inicial de la cámara.

FUNCIONAMIENTO OFFLINE:
Esta aplicación es 100% autónoma. No requiere conexión a internet.
Todos los recursos (modelos 3D, librerías, scripts y estilos) se encuentran
alojados localmente en la carpeta "app/".
`;

fs.writeFileSync(path.join(portableDir, "LEEME.txt"), leemeContent, "utf8");
console.log("  portable/iniciar.bat y portable/LEEME.txt generados.");

// 5. Opción --with-node
if (withNode) {
    console.log("\n[5/5] Copiando Node.js a portable/node/ ...");
    fs.mkdirSync(portableNodeDir, { recursive: true });
    const nodeExecutable = process.execPath;
    const targetNodeExe = path.join(portableNodeDir, "node.exe");
    fs.copyFileSync(nodeExecutable, targetNodeExe);
    console.log(`  Copiado: ${nodeExecutable} -> ${targetNodeExe}`);
} else {
    console.log("\n[5/5] Modo sin --with-node (se usará el node del sistema o el existente en portable/node).");
}

console.log("\n==================================================");
console.log("  Paquete portable generado exitosamente en:");
console.log(`  ${portableDir}`);
console.log("==================================================\n");
