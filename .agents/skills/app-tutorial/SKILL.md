---
name: in-app-tutorial
description: Audita de forma autónoma las rutas, páginas y acciones de cualquier aplicación web, detecta el stack frontend y el tema visual, propone los flujos de tutorial más relevantes y construye un motor de guías interactivas multipágina con navegación automática y detección de acciones reales del usuario.
---

# Skill: Motor Autónomo de Tutoriales Interactivos Multipágina

## Fase 1: Auditoría de Stack, Tema Visual y Flujos

Antes de escribir código, analiza el proyecto completo siguiendo estos pasos:

1. **Detección de Stack y Arquitectura:**
   - Lee `package.json` para identificar el framework (**Next.js**, **React**, **Vue**, **Angular**, **Svelte**, **Vanilla**), el enrutador y la librería de estilos (**Tailwind**, **shadcn/ui**, **MUI**, **Chakra**, CSS Modules, etc.).
   - Localiza el **Layout Raíz** persistente donde se renderizan el menú/header y las vistas hijas.

2. **Extracción del Tema y Design Tokens de la Web (Obligatorio):**
   - Inspecciona `globals.css`, `tailwind.config.*`, `theme.*` o las hojas de estilo principales para detectar:
     - **Variables CSS o tokens semánticos** (ej. `--background`, `--foreground`, `--primary`, `--card`, `--border`, `--muted`, o equivalentes en Tailwind/MUI).
     - **Soporte Dark/Light Mode** (ej. clase `.dark`, `data-theme="dark"` o `prefers-color-scheme`).
     - **Estilos base:** `border-radius`, sombras (`box-shadow`) y tipografía (`font-family`) que usan los modales, tarjetas o popovers nativos de la app.
   - **Prohibición de colores hardcodeados:** Nunca uses colores hexadecimales o `rgb` fijos en el tooltip ni en los botones del tutorial; vincula todo a las variables o clases del tema de la web para que se adapte automáticamente si el usuario cambia entre modo claro y oscuro.

3. **Escaneo de Rutas y Acciones Reales (Autodescubrimiento de Flujos):**
   - Inspecciona el árbol de rutas (`app/`, `pages/`, `src/routes/`, archivos de router) y los menús de navegación (`Sidebar`, `Navbar`).
   - Lee los componentes de cada vista para identificar **flujos de trabajo completos** que un usuario necesita aprender (navegación general, flujos CRUD, filtros/búsqueda, configuraciones o exportación).
   - Detecta si existen **roles o permisos** (ej. `admin` vs `user`) para etiquetar qué guías aplican a cada perfil.

4. **Propuesta de Plan antes de implementar (Salvo orden directa):**
   - Si el usuario no especificó los flujos exactos en su prompt, presenta un resumen breve con:
     - El **stack detectado** y los **tokens de tema** que heredará el tutorial.
     - Una lista de **3 a 4 Guías Interactivas propuestas**, detallando para cada una: **Nombre de la guía**, **Ruta de inicio → Ruta final** y **Pasos interactivos**.
   - Pide confirmación rápida al usuario antes de pasar a la Fase 2. _(Si el usuario escribió "hazlo directamente" o "elige tú los flujos", salta la espera y ejecuta la Fase 2 directamente)._

## Fase 2: Implementación del Motor (Usa `references/tour-engine-spec.md`)

Lee `references/tour-engine-spec.md` e implementa el motor adaptándolo al framework y tema detectados:

1. **Store Global Persistente:** Estado en `localStorage` (`tour_state_v1`) con `{ activeTourId, currentStepIndex, completedTours }`. Debe sobrevivir a recargas y cambios de ruta.
2. **Estética Nativa y Overlay con Hueco Interactivo (Spotlight):**
   - **Reutiliza componentes UI existentes** si el proyecto usa shadcn/ui, Radix, MUI o similar (ej. `Card`, `Button`, `Badge`, `Popover`) para que el tutorial sea indistinguible de la interfaz nativa.
   - **Overlay dinámico:** Usa un overlay SVG con máscara (`<mask>`) o `box-shadow` con `pointer-events: none` en el hueco para que el usuario **pueda hacer clic y escribir en el elemento real**.
   - El color del backdrop y del anillo de enfoque (`ring` / `outline`) alrededor del hueco debe derivar del tema de la aplicación (ej. usando `color-mix(in srgb, var(--foreground) 55%, transparent)` o el token de backdrop nativo de sus modales, y `var(--primary)` para el borde resaltado).
3. **Observador de DOM y Cambio de Ruta:**
   - Si `step.route !== currentRoute`, navega primero con el router nativo.
   - Usa `MutationObserver` + `requestAnimationFrame` para esperar hasta 5 segundos a que `document.querySelector('[data-tour="' + step.target + '"]')` sea visible.
   - Si el elemento está dentro de un menú colapsado o modal cerrado, ejecuta primero el `step.preAction` (ej. clic automático en el botón que abre el menú).
4. **Widget Centro de Ayuda:** Añade un botón flotante discreto (estilizado con los tokens primarios o secundarios de la web) con el listado de guías disponibles, barra de progreso y opción de reiniciar.

## Fase 3: Instrumentación del Código Existente

- Añade atributos `data-tour="id-unico"` en los botones, enlaces de navegación, pestañas e inputs reales de la app. **Nunca dependas de clases CSS ni textos traducibles como selectores.**
- Asegúrate de que todos los elementos instrumentados usen `scrollIntoView({ behavior: 'smooth', block: 'center' })`.

## Fase 4: Verificación End-to-End en Antigravity Browser

1. Inicia el servidor local de desarrollo.
2. Abre la aplicación en el navegador de Antigravity.
3. Prueba **cada guía completa** haciendo clic como un usuario real en los elementos resaltados y comprobando:
   - Que los colores, bordes y tipografía del tutorial coinciden con el tema de la app (probando también el cambio entre modo claro y oscuro si existe).
   - Que el cambio de ruta no cierra el tooltip.
   - Que los modales o menús desplegables no quedan por debajo del `z-index` del tooltip (`z-index: 9999` o Portals/Teleport).
   - Que en pantalla móvil (`375x812`) el popover se reposiciona para no salirse del viewport.
