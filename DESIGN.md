# DESIGN.md — Mi Casillero UNITEC

Sistema de diseño generado aplicando el flujo completo:
- **taste-skill**: criterio de diseño, jerarquía visual, cero patrones genéricos ("anti-slop") y micro-interacciones sobrias.
- **ui-ux-pro-max**: sistema tipográfico (`Fira Sans` + `Fira Code`), estilo *Minimalism & Swiss Style* y arquitectura de consola operativa (*App Shell* con KPIs, barra de filtros y cuadrícula escaneable).
- **Referencias visuales**: señalética suiza de campus/transporte (numeración clara, contraste inmediato, grilla exacta) + portales operativos modernos de alta legibilidad diurna.
- **impeccable (Operate Mode + Craft Floor)**: precisión, estados completos, contraste WCAG AA verificado y auditoría pantalla por pantalla.

---

## 1. Contexto físico y modo de superficie
- **Modo**: `Operate` (herramienta de consulta rápida para alumnos en celular/kiosco y panel operativo de mostrador para administradores).
- **Escena de uso**: pasillos y mostradores universitarios con luz diurna intensa → **modo claro de alto contraste** con superficie neutra fría ligeramente teñida de azul UNITEC (`#F3F6FA`), evitando la fatiga visual del fondo azul saturado a pantalla completa.

## 2. Paleta institucional UNITEC (tokens semánticos WCAG AA)

| Token | Valor | Uso | Contraste verificado |
|---|---|---|---|
| `--brand-blue` | `#006FBA` | Marca UNITEC, botón primario, tab activo, borde ocupado | `5.3:1` con `#FFFFFF` (AA) |
| `--brand-blue-hover` | `#005794` | Hover de acciones primarias | `7.5:1` con `#FFFFFF` (AAA) |
| `--brand-blue-ink` | `#004B80` | Texto de estado ocupado sobre tinte azul claro | `8.2:1` sobre `#EBF5FC` (AAA) |
| `--brand-blue-soft` | `#EBF5FC` | Superficie de casillero ocupado / fondo informativo | — |
| `--brand-orange` | `#F68B1F` | Acento institucional decorativo de marca UNITEC | Acento gráfico decorativo (para bordes ≥ 3:1 usar `--brand-orange-action`) |
| `--brand-orange-action` | `#C05600` | Botón sólido destructivo/liberar y bordes de estado expirado | `4.59:1` con `#FFFFFF` (AA) · `≥ 3:1` en bordes |
| `--brand-orange-ink` | `#8F3F00` | Texto de alerta/expirado y etiqueta Coach sobre tintes cálidos | `6.73:1` sobre `#FFF4E8` (AA+) |
| `--brand-orange-soft` | `#FFF4E8` | Superficie de casillero expirado / alerta | — |
| `--bg-canvas` | `#F3F6FA` | Fondo principal de la aplicación | — |
| `--bg-surface` | `#FFFFFF` | Tarjetas principales, barra superior, diálogos | — |
| `--bg-subtle` | `#E8EFF7` | Pistas de filtros, metadatos, botones secundarios | — |
| `--ink-primary` | `#0F1D2E` | Títulos, nombres, texto principal | `16.4:1` sobre `#FFFFFF` (AAA) |
| `--ink-secondary` | `#42546A` | Subtítulos, etiquetas secundarias, carreras | `7.6:1` sobre `#FFFFFF` (AAA) |
| `--ink-muted` | `#5B6E84` | Ayudas, textos de apoyo, placeholders | `5.1:1` sobre `#FFFFFF` (AA) |
| `--border-subtle` | `#D4DFEC` | Divisores y bordes de contenedores | — |
| `--border-control` | `#7E93AB` | Bordes de inputs y controles (WCAG 1.4.11 ≥ 3:1) | `3.1:1` sobre `#FFFFFF` |

## 3. Tipografía (`ui-ux-pro-max`: Dashboard Data)
- **Interfaz y títulos**: `Fira Sans` (400, 500, 600, 700) — legibilidad institucional, formas abiertas y cero apariencia genérica.
- **Datos numéricos**: `Fira Code` (500, 600, 700) con `font-variant-numeric: tabular-nums` exclusivamente para números de casillero (`01`–`40`), temporizadores (`02:59:59`) y números de cuenta.
- **Escala fija (Operate Mode)**: `h1` `1.625rem` (`26px`), `h2` `1.25rem` (`20px`), `body` `1rem` (`16px`, `line-height: 1.5`), etiquetas `0.875rem` (`14px`), metadatos compactos mínimo `0.75rem` (`12px`).

## 4. Arquitectura de pantallas y estados
1. **Header institucional**: marca UNITEC con ícono SVG consistente, indicador de conexión en vivo (`En vivo`), selector de vista (`Mi casillero` / `Panel administrador`) con navegación móvil accesible y botón `Cerrar sesión` cuando hay sesión activa.
2. **Vista Alumno (`Mi casillero`)**:
   - Formulario `<form>` con `<input type="text" inputmode="numeric">` (sin bugs de rueda de `type="number"`), validación inline sin `alert()` y referencia de horarios (3 horas alumnos / infinito Coach 1–5).
   - Tarjeta-pase del casillero con estados diferenciados por **color + ícono + etiqueta textual**: `Disponible`, `Ocupado` (con barra de progreso de 3h o insignia Coach `∞`), y `Expirado` (alerta clara sin `animate-pulse` parpadeante).
3. **Vista Login (`Acceso de administrador`)**:
   - Formulario `<form>` real (soporta `Enter`), `<label for>`, `autocomplete`, botón mostrar/ocultar contraseña (`aria-pressed`) y alerta inline `role="alert"`.
4. **Vista Panel Administrador (`Panel de Control`)**:
   - Tira de métricas vivas (`Disponibles`, `Ocupados`, `Expirados`, `Coach`) + filtros interactivos (`Todos`, `Disponibles`, `Ocupados`, `Expirados`, `Coach`) + buscador en tiempo real `<search>` por número, nombre, cuenta o carrera.
   - Cuadrícula responsiva de 40 casilleros con actualización de temporizadores *in-place* (sin destruir el DOM ni perder foco cada segundo).
   - Diálogos nativos `<dialog>` (`showModal()`, `closedby="any"` + fallback de clic fuera, `overscroll-behavior: contain`) para **Asignar** (validación inline sin `alert()`) y **Liberar** (resumen del alumno asignado y `autofocus` en `Cancelar`).
   - Región `aria-live="polite"` tipo toast para confirmar operaciones.

## 5. Reglas anti-slop y calidad (`taste-skill` + `impeccable`)
- Sin `alert()` nativos bloqueantes.
- Sin tarjetas anidadas innecesarias ni barras de color laterales en bordes redondeados.
- Sin gradientes en texto, sin emojis como íconos (solo SVG inline uniformes de trazo `1.75px`).
- Sin texto gris apagado sobre fondos de color.
- Todo dato de usuario (`nombre`, `cuenta`, `carrera`) renderizado de forma segura contra XSS (`escapeHtml` / `textContent`).
- Respeto a `prefers-reduced-motion: reduce`, `:focus-visible` nítido y soporte `forced-colors`.
