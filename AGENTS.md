# AGENTS.md — Reglas para agentes de desarrollo

## Propósito

Este repositorio desarrolla una web interactiva para presentar el Centro Comunitario San Luis.

La aplicación debe mostrar modelos FBX exportados desde Revit y permitir su exploración mediante gestos de mano con MediaPipe Hand Landmarker.

## Alcance actual

La versión actual debe implementar únicamente:

- Visualización de modelos 3D.
- Rotación con mouse.
- Rotación con una mano.
- Zoom con dos manos.
- Selección entre complejo completo y edificio de educación.
- Rotación automática cuando no se detecte una mano.
- Preparación para funcionamiento offline.

No implementar funcionalidades fuera de este alcance sin aprobación del orquestador.

## Reglas obligatorias

1. Leer `CLAUDE.md`, `harness.md` y `docs/decisiones.md` antes de modificar código.
2. No modificar archivos FBX originales.
3. No eliminar código existente sin explicarlo.
4. No introducir dependencias nuevas sin justificarlas.
5. No usar CDN en archivos de producción.
6. No cargar ambos modelos FBX simultáneamente al iniciar.
7. No implementar realidad aumentada, voz, Rust/WASM o física en esta fase.
8. Mantener el código simple, modular y legible.
9. Usar nombres de archivos y variables en inglés.
10. Usar comentarios en español solo cuando expliquen una decisión importante.
11. Registrar cambios relevantes en `docs/decisiones.md`.
12. Registrar errores y pruebas en `docs/pruebas.md`.

## Convenciones

- Componentes y funciones: `camelCase`.
- Constantes globales: `UPPER_SNAKE_CASE`.
- Rutas de modelos: `/models/...`.
- Modelos FBX: `.fbx`.
- Modelos optimizados futuros: `.glb`.
- Imágenes de planos: `.png` o `.jpg`.
- Documentos: `.pdf`.

## Estructura de trabajo

```text
app/
├── public/
│   ├── models/
│   │   ├── complejo/
│   │   └── educacion/
│   ├── planos/
│   └── documentos/
└── src/
```

## Control de modelos

| Modelo | Ruta |
|---|---|
| Complejo | `/models/complejo/centro_san_luis_complejo_v1.fbx` |
| Educación | `/models/educacion/educacion_detalle_v1.fbx` |

## Pruebas mínimas

Antes de declarar completada una tarea:

- Ejecutar la aplicación.
- Verificar que no existan errores en la consola del navegador.
- Probar la carga del modelo correspondiente.
- Probar rotación con mouse.
- Probar rotación con una mano.
- Probar zoom con dos manos, si aplica.
- Verificar que la aplicación siga funcionando cuando no se detecte una mano.

## Comunicación entre agentes

Cada agente debe trabajar en archivos y rutas específicas.

No modificar archivos asignados a otro agente sin coordinación previa.

El orquestador `CL-01` asigna tareas, revisa resultados y resuelve conflictos.