# Conteo por Días Elegibles en Periodicidad

Este plan reemplaza el salto por múltiplos calendario cuando el usuario selecciona días específicos en **Días** o **Días Hábiles**, de modo que la cadencia cuente únicamente los días marcados (y coherentes con la unidad) sin saltos inesperados ni fines de semana habilitados por error en Días Hábiles.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Decisiones confirmadas durante la fase de aclaración que rigen este diseño:

- **Decisión confirmada 1 — Regla de conteo exclusivo de días marcados**: Se reemplaza por completo el cálculo anterior de múltiplos exactos por el conteo directo sobre los días elegibles seleccionados. No se agregará un selector secundario de modo para mantener la interfaz limpia.
- **Decisión confirmada 2 — Fines de semana en Días Hábiles**: Al seleccionar **Días Hábiles** como unidad, los botones de **Sábado** y **Domingo** quedarán deshabilitados/ocultos en el filtro de días específicos y se depurarán automáticamente si estaban marcados previamente.

---

## 1. Overview & Core Concept

- **Qué hace**: Permite que configurar una periodicidad como *"Cada 2 Días Hábiles"* marcando `Lun, Mié, Jue, Vie` avance contando 2 días dentro de ese subconjunto (`Vie 20 → Lun 23 (1) → Mié 25 (2)`), aterrizando en **Mié 25 nov** en lugar de saltar hasta **Jue 26 nov**.
- **Público y contexto**: Usuarios que planifican rutinas de trabajo o estudio en días concretos de la semana con descansos internos (por ejemplo, estudiar cada 2 días hábiles solo lunes, miércoles, jueves y viernes).
- **Valor principal**: Elimina la fricción entre lo que el usuario cuenta mentalmente sobre sus días activos y las fechas generadas en la vista previa, el tablero Kanban, el calendario y el diagrama de Gantt.

---

## 2. User Experience & Visual Design

### Flujo Principal del Usuario

1. El usuario abre el editor de tarea y activa **Periodicidad de la Tarea** con atajo **Personalizado**.
2. Selecciona **Repetir cada** (ej. `2`) y **Unidad** (`Días` o `Días Hábiles`).
3. En la sección **Solo en días específicos (opcional)**:
   - Si la unidad es **Días Hábiles**, solo se presentan como seleccionables los días `Lun`, `Mar`, `Mié`, `Jue` y `Vie` (ocultando o inhabilitando `Sáb` y `Dom` con indicación clara de días hábiles).
   - Si la unidad es **Días**, están disponibles los siete días (`Lun` a `Dom`).
4. Al cambiar la unidad hacia **Días Hábiles**, cualquier selección previa de `Sáb` o `Dom` se limpia automáticamente para evitar estados inconsistentes.
5. En tiempo real, la **Vista previa** actualiza cada fila con formato tabular (`tabular-nums`) mostrando el día de la semana, fecha y hora exacta de cada ciclo generado.

### Criterios de Estilo e Interacción

- **Claridad tipográfica y numérica**: Las fechas y contadores de ciclo de la vista previa mantienen alineación limpia (`tabular-nums`) y texto descriptivo sin cápsulas decorativas innecesarias.
- **Coherencia de controles interactivos**: Los días de la semana funcionan como botones conmutables con estado activo de alto contraste (`Lun`–`Vie` o `Lun`–`Dom` según la unidad) y retroalimentación visual inmediata menor a 200 ms.
- **Mensaje contextual honesto**: Debajo de los días marcados en `Días` o `Días Hábiles`, el texto de ayuda explica de forma concisa que el conteo avanza únicamente sobre los días marcados.

---

## 3. Key Product Decisions & Trade-Offs

- **Decisión 1 — Reemplazo directo del cálculo para `Días` y `Días Hábiles` con filtro de días**:
  - *Enfoque elegido*: Cuando `Unidad` es `Días` o `Días Hábiles` y hay días marcados, el motor avanza día por día en el calendario e incrementa el contador únicamente cuando la fecha pertenece al conjunto de días permitidos hasta completar `N` pasos.
  - *Por qué*: Resuelve directamente casos como *"cada 2 días hábiles en Lun, Mié, Jue, Vie"* (`Vie 20 → Mié 25 → Vie 27 → Mié 2`) y mantiene también la rotación cuando los días no dividen al intervalo (ej. *"cada 2 días en Lun, Mar, Mié"* alterna `Lun y Mié` con `Mar`).
  - *Alternativa descartada*: Conservar ambos algoritmos mediante un interruptor adicional en la UI añadiría complejidad cognitiva innecesaria frente a una regla única y predecible.
- **Decisión 2 — Protección de coherencia al cambiar a `Días Hábiles`**:
  - *Enfoque elegido*: Deshabilitar/ocultar `Sáb` y `Dom` en la UI cuando la unidad es `Días Hábiles` y sanitizar el estado de días seleccionados tanto al elegir esa unidad como al evaluar la regla en el motor de cálculo (intersectando con `Lun–Vie`).
  - *Por qué*: Garantiza consistencia incluso con tareas guardadas anteriormente que pudieran contener sábado o domingo combinados con `Días Hábiles`.
- **Decisión 3 — Comportamiento para `Horas`, `Semanas`, `Meses` y `Años`**:
  - *Enfoque elegido*: Mantener el avance por su unidad natural (`horas`, `semanas`, `meses`, `años`) respetando el ajuste al día permitido cuando cae fuera de `weekDays` (o rotando dentro de la semana en intervalos de múltiples semanas).
  - *Por qué*: Contar "2 meses" o "12 horas" como días marcados no tendría sentido semántico; cada unidad conserva su significado temporal natural.

---

## 4. Technical Architecture & Data Strategy

```
┌──────────────────────────────────────────────────────────────────────┐
│                   Modal de Edición de Tarea                          │
│                                                                      │
│  [Repetir cada: N] + [Unidad: Días | Días Hábiles | ...]             │
│           │                                                          │
│           ├──► Si Unidad === Días Hábiles: filtra fuera Sáb/Dom      │
│           ▼                                                          │
│  [Días permitidos: Lun..Vie / Lun..Dom]                              │
└───────────────────────────┬──────────────────────────────────────────┘
                            │ Regla { interval, unit, weekDays }
                            ▼
┌──────────────────────────────────────────────────────────────────────┐
│                   Motor de Periodicidad                              │
│                                                                      │
│  1. Alinear 1ª ocurrencia si Start no está en días permitidos        │
│  2. Siguiente ocurrencia según unidad:                               │
│     • Días / Días Hábiles + weekDays:                                │
│         - Conjunto elegible = weekDays (∩ Lun..Vie si Días Hábiles)  │
│         - Avanzar +1 día calendario; contar solo días en conjunto    │
│         - Detener al alcanzar `interval` pasos elegibles             │
│     • Semanas + weekDays: rotación por semana cada `interval` sem.   │
│     • Horas / Meses / Años + weekDays: avanzar unidad + ajustar día  │
│     • Sin weekDays: comportamiento estándar de la unidad             │
└───────────────────────────┬──────────────────────────────────────────┘
                            │ Lista de ocurrencias / Próximo ciclo
          ┌─────────────────┴─────────────────┐
          ▼                                   ▼
┌──────────────────────┐           ┌───────────────────────────────────┐
│  Vista Previa en UI  │           │  Persistencia de Serie y Ciclos   │
│  (Fechas en tiempo   │           │  (Creación, extensión +N ciclos   │
│   real + día semana) │           │   y avance continuo al completar) │
└──────────────────────┘           └───────────────────────────────────┘
```

### Modelo de Datos y Estados

- **Regla de periodicidad persistida**: No requiere cambios en el esquema almacenado en base de datos; sigue utilizando `interval`, `unit` y `weekDays`.
- **Mapeo de interacciones**:
  - Cambiar `Unidad` a `Días Hábiles` limpia automáticamente `0` (Dom) y `6` (Sáb) de la selección activa de `weekDays` y actualiza la vista previa de forma inmediata.
  - Si al filtrar fines de semana en una regla existente de `Días Hábiles` no quedara ningún día marcado, el filtro se considera vacío (equivale a todos los días hábiles `Lun–Vie` estándar).
  - Tanto la generación inicial de la serie, la vista previa del modal, la extensión de ciclos adicionales y la apertura del siguiente ciclo en modo continuo consumen la misma función central de avance de intervalo, asegurando paridad total entre vista previa y tareas creadas.
