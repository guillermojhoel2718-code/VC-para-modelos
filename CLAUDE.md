# CLAUDE.md — Web de presentación del Centro Comunitario San Luis

## Objetivo del proyecto

Desarrollar una aplicación web local, ligera y funcional para presentar el Centro Comunitario San Luis.

La primera versión debe permitir:

- Cargar y visualizar dos modelos FBX exportados desde Revit.
- Mostrar el complejo completo como maqueta general.
- Mostrar el edificio de educación con mayor detalle.
- Permitir rotar el modelo con el mouse.
- Permitir rotar el modelo con una mano mediante MediaPipe Hand Landmarker.
- Permitir hacer zoom con dos manos.
- Mantener un control alternativo por mouse.
- Mostrar una rotación automática lenta cuando no se detecte una mano.
- Funcionar posteriormente sin conexión a internet.

No desarrollar en esta fase: realidad aumentada, voz, física, Rust/WASM, edición BIM, selección de elementos o integración completa con Autodesk Platform Services.

## Estructura del proyecto

```text
web-presentacion/
├── CLAUDE.md
├── AGENTS.md
├── harness.md
├── docs/
├── fbx_edificio_educacion/
├── repo-3d-view-model/
│   └── 3D-view-model/
└── app/
    ├── public/
    │   ├── models/
    │   │   ├── complejo/
    │   │   └── educacion/
    │   ├── planos/
    │   └── documentos/
    └── src/
```

## Modelos disponibles

| Modelo | Archivo original | Ruta final |
|---|---|---|
| Complejo completo ligero | `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx` | `app/public/models/complejo/centro_san_luis_complejo_v1.fbx` |
| Edificio de educación detallado | `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx` | `app/public/models/educacion/educacion_detalle_v1.fbx` |

No modificar ni renombrar los archivos FBX originales. Trabajar siempre sobre copias dentro de `app/public/models/`.

## Base técnica

- Three.js para renderizado 3D.
- MediaPipe Hand Landmarker para detección de manos.
- FBXLoader para cargar los modelos FBX.
- Vite como entorno de desarrollo.
- JavaScript moderno, preferentemente módulos ES.
- HTML y CSS simples; no usar frameworks de interfaz complejos en la primera versión.

## Reglas de desarrollo

1. Priorizar una demo estable antes que agregar funciones.
2. No cargar ambos modelos FBX al mismo tiempo al iniciar la aplicación.
3. Cargar primero el complejo ligero.
4. Cargar el edificio de educación solo cuando el usuario lo seleccione.
5. Aplicar suavizado a la rotación por gestos.
6. Limitar los ángulos de rotación e inclinación.
7. Mantener siempre el control por mouse como respaldo.
8. Si MediaPipe no detecta una mano, activar rotación automática lenta.
9. No usar CDN en la versión final; todos los recursos deben ser locales.
10. No modificar los archivos FBX originales.
11. Registrar cualquier decisión técnica en `docs/decisiones.md`.
12. Registrar pruebas, errores y resultados en `docs/pruebas.md`.

## Comandos

Desde `repo-3d-view-model/3D-view-model`:

```bash
npm install
npm run dev
```

La aplicación normalmente estará disponible en:

```text
http://localhost:5173
```

## Criterios de aceptación de la primera versión

La demo se considera funcional cuando:

- El FBX del complejo carga sin errores.
- El modelo aparece centrado y con escala razonable.
- La rotación con mouse funciona.
- La rotación con una mano funciona de forma suave.
- El zoom con dos manos funciona.
- Si no hay mano, el modelo gira lentamente.
- La aplicación no se congela al rotar el modelo.
- Existe un botón o control para cambiar entre complejo y edificio de educación.

## Prioridad de implementación

1. Ejecutar el repositorio base.
2. Cargar el FBX del complejo.
3. Ajustar escala, posición y orientación.
4. Validar rotación con mouse.
5. Validar rotación con una mano.
6. Validar zoom con dos manos.
7. Agregar selector de modelos.
8. Cargar el edificio de educación bajo demanda.
9. Optimizar rendimiento.
10. Preparar modo offline.