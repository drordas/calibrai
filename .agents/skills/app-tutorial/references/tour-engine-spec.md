# Especificación Técnica del Motor de Tutoriales

## Contrato de Datos (Schema)

```typescript
export type AdvanceTrigger =
  | { type: "next" } // Botón "Siguiente" en el tooltip
  | { type: "click"; selector?: string } // Avanza cuando el usuario hace clic en el objetivo (o en otro selector, ej. botón "Guardar")
  | { type: "input"; minLength?: number } // Avanza cuando el usuario escribe en el campo
  | { type: "route-change"; to: string }; // Avanza automáticamente al llegar a una URL

export interface TourStep {
  id: string;
  route: string; // Ruta obligatoria donde ocurre este paso (ej. "/proyectos/nuevo")
  target: string; // Valor del atributo data-tour="..."
  title: string;
  content: string;
  placement?: "top" | "bottom" | "left" | "right" | "auto";
  preAction?: {
    // Acción previa opcional si el elemento está oculto en un menú/tab
    clickTarget: string; // Valor data-tour del botón que despliega el menú/modal
    waitMs?: number;
  };
  advanceOn: AdvanceTrigger;
}

export interface InteractiveTour {
  id: string;
  title: string;
  description: string;
  estimatedMinutes: number;
  steps: TourStep[];
}
```

## Reglas de Integración Visual (Theming)

1. **Sin colores estáticos:** Define variables CSS internas del tour mapeadas directamente a los tokens del proyecto anfitrión (ej. `--tour-bg: var(--card, var(--background))`, `--tour-fg: var(--card-foreground, var(--foreground))`, `--tour-accent: var(--primary)`, `--tour-border: var(--border)`).
2. **Anillo de enfoque en el hueco:** El elemento resaltado dentro del spotlight debe mostrar un borde o `ring` sutil usando `--tour-accent` para guiar la vista sin tapar el contenido del botón o input.
3. **Componentes nativos:** Si el proyecto dispone de primitivas de botón o tarjeta (ej. `@/components/ui/button` y `@/components/ui/card`), úsalas dentro del popover en lugar de crear `<button>` sin estilo.

## Reglas de Posicionamiento y Ciclo de Vida

1. **Recálculo continuo:** Escucha eventos `resize`, `scroll` (en `window` con `capture: true`) y `ResizeObserver` sobre el elemento objetivo para que el hueco del spotlight y el tooltip sigan al elemento si la página se desplaza o cambia de tamaño.
2. **Limpieza de listeners:** Al cambiar de paso, elimina siempre los `addEventListener('click' | 'input')` del paso anterior para evitar saltos dobles.
3. **Recuperación ante fallos:** Si tras 5000ms el `target` no aparece en el DOM, muestra en el tooltip un botón de _"Reintentar"_ y otro de _"Saltar este paso"_ en lugar de dejar el overlay congelado.
