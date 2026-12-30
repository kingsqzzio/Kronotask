import { ComplianceMetrics, TaskItem } from '../types';
import { calculateTimeLevel } from '../utils/timeColor';
import { formatRecurrenceLabel } from '../utils/recurrence';
import { safeParseDate, toLocalDateKey } from '../utils/dateTime';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^[\u0000-\u0020]+/, '');
  const neutralized = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function calculateComplianceMetrics(tasks: TaskItem[]): ComplianceMetrics {
  const totalTasks = tasks.length;
  if (totalTasks === 0) {
    return {
      totalTasks: 0,
      completedTasks: 0,
      completedOnTime: 0,
      completedLate: 0,
      pendingOnTime: 0,
      overdueTasks: 0,
      evaluatedTasks: 0,
      outOfDeadlineEvaluated: 0,
      closedMissedTasks: 0,
      activeOverdueTasks: 0,
      complianceRate: 100,
      averageCompletionHours: 0,
    };
  }

  let completedTasks = 0;
  let completedOnTime = 0;
  let completedLate = 0;
  let closedMissedTasks = 0;
  let pendingOnTime = 0;
  let activeOverdue = 0;
  let totalCompletionHours = 0;

  const now = Date.now();

  tasks.forEach((task) => {
    const parsedEnd = safeParseDate(task.endDate);
    const parsedStart = safeParseDate(task.startDate);
    if (!parsedEnd) return;
    const end = parsedEnd.getTime();
    const start = parsedStart ? parsedStart.getTime() : end;

    if (task.status === 'done') {
      if (task.completionOutcome === 'missed') {
        // Tarea cerrada pero NO ejecutada / cita perdida / vencida
        closedMissedTasks++;
      } else {
        completedTasks++;
        const completedTime = safeParseDate(task.completedAt)?.getTime() ?? now;
        if (completedTime <= end) {
          completedOnTime++;
        } else {
          completedLate++;
        }
        const durationHours = (completedTime - start) / (1000 * 60 * 60);
        if (durationHours > 0) totalCompletionHours += durationHours;
      }
    } else {
      if (now > end) {
        activeOverdue++;
      } else {
        pendingOnTime++;
      }
    }
  });

  // Tareas vencidas en total = Vencidas activas + Cerradas no cumplidas
  const overdueTasks = activeOverdue + closedMissedTasks;

  // Universo de tareas evaluadas: tareas completadas (a tiempo o a destiempo) + tareas vencidas no cumplidas
  const evaluatedTasks = completedTasks + overdueTasks;

  // Tasa de cumplimiento ejecutiva confirmada por el usuario:
  // (Tareas entregadas a tiempo / Total evaluadas incluyendo vencidas no cumplidas)
  const complianceRate = evaluatedTasks > 0
    ? Math.round((completedOnTime / evaluatedTasks) * 100)
    : 100;

  // Total de tareas fuera de plazo evaluadas = completadas tarde + vencidas no cumplidas
  const outOfDeadlineEvaluated = completedLate + overdueTasks;

  const averageCompletionHours = completedTasks > 0
    ? Math.round((totalCompletionHours / completedTasks) * 10) / 10
    : 0;

  return {
    totalTasks,
    completedTasks,
    completedOnTime,
    completedLate,
    pendingOnTime,
    overdueTasks,
    evaluatedTasks,
    outOfDeadlineEvaluated,
    closedMissedTasks,
    activeOverdueTasks: activeOverdue,
    complianceRate,
    averageCompletionHours,
  };
}

export function exportTasksToExcel(tasks: TaskItem[], dateRangeText?: string) {
  const metrics = calculateComplianceMetrics(tasks);

  const headers = [
    'ID',
    'Tablero',
    'Título',
    'Estado',
    'Nivel Semáforo',
    '% Tiempo Consumido',
    'Tiempo Restante / Estado',
    'Prioridad',
    'Tipo',
    'Fecha Inicio',
    'Fecha Fin (Límite)',
    'Fecha de Completado',
    'Cumplimiento',
    'Periodicidad',
    'Etiquetas',
    'Cantidad Adjuntos',
    'Cantidad Comentarios',
  ];

  const rows = tasks.map((t) => {
    const timeCalc = calculateTimeLevel(t.startDate, t.endDate, Date.now(), t.status === 'done', t.completionOutcome);
    let complianceStatus = 'En tiempo';
    if (t.status === 'done') {
      if (t.completionOutcome === 'missed') {
        complianceStatus = 'Cerrada No Cumplida (Vencida sin ejecutar)';
      } else {
        const end = new Date(t.endDate).getTime();
        const comp = t.completedAt ? new Date(t.completedAt).getTime() : Date.now();
        complianceStatus = comp <= end ? 'Completado a tiempo' : 'Completado con retraso';
      }
    } else if (timeCalc.isOverdue) {
      complianceStatus = 'Vencido / Fuera de plazo';
    }

    return [
      escapeCsvCell(t.id),
      escapeCsvCell(t.boardId || 'General'),
      escapeCsvCell(t.title),
      escapeCsvCell(t.status),
      escapeCsvCell(timeCalc.label),
      escapeCsvCell(`${timeCalc.percentElapsed.toFixed(1)}%`),
      escapeCsvCell(timeCalc.remainingText),
      escapeCsvCell(t.priority),
      escapeCsvCell(t.type),
      escapeCsvCell(new Date(t.startDate).toLocaleString()),
      escapeCsvCell(new Date(t.endDate).toLocaleString()),
      escapeCsvCell(t.completedAt ? new Date(t.completedAt).toLocaleString() : 'Pendiente'),
      escapeCsvCell(complianceStatus),
      escapeCsvCell(formatRecurrenceLabel(t.recurrence)),
      escapeCsvCell(t.tags.join(', ')),
      escapeCsvCell(t.attachments.length),
      escapeCsvCell(t.comments.length),
    ].join(',');
  });

  const summaryLines = [
    '',
    '--- RESUMEN EJECUTIVO DE CUMPLIMIENTO ---',
    ...(dateRangeText ? [`"Rango de Fechas Analizado",${escapeCsvCell(dateRangeText)}`] : []),
    `"Total Tareas Analizadas",${metrics.totalTasks}`,
    `"Tareas Evaluadas (Cerradas o Vencidas)",${metrics.evaluatedTasks}`,
    `"Tasa de Cumplimiento (${metrics.completedOnTime} a tiempo de ${metrics.evaluatedTasks} evaluadas)",${metrics.complianceRate}%`,
    `"Tareas Completadas a Tiempo",${metrics.completedOnTime}`,
    `"Tareas Completadas con Retraso",${metrics.completedLate}`,
    `"Tareas Vencidas / No Cumplidas",${metrics.overdueTasks}`,
    `"Tareas Pendientes Activas en Plazo",${metrics.pendingOnTime}`,
    `"Tareas Fuera de Plazo Evaluadas (Retraso + Vencidas)",${metrics.outOfDeadlineEvaluated}`,
    `"Tiempo Promedio de Completado",${metrics.averageCompletionHours} horas`,
    `"Fórmula de Cumplimiento","${metrics.evaluatedTasks} evaluadas = ${metrics.completedOnTime} a tiempo + ${metrics.completedLate} a destiempo + ${metrics.overdueTasks} vencidas (no cumplidas) -> ${metrics.completedOnTime}/${metrics.evaluatedTasks} = ${metrics.complianceRate}%"`,
    `"Fecha de Generación","${new Date().toLocaleString()}"`,
  ];

  const csvContent = '\uFEFF' + [headers.join(','), ...rows, ...summaryLines].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `ChronoTask_Reporte_Cumplimiento_${toLocalDateKey(new Date())}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function printCompliancePDF(tasks: TaskItem[], dateRangeText?: string) {
  const metrics = calculateComplianceMetrics(tasks);
  const nowStr = new Date().toLocaleString();

  const taskRowsHtml = tasks.map((t) => {
    const timeCalc = calculateTimeLevel(t.startDate, t.endDate, Date.now(), t.status === 'done', t.completionOutcome);
    const colorMap: Record<string, string> = {
      green: '#10b981',
      blue: '#0ea5e9',
      yellow: '#eab308',
      orange: '#f97316',
      red: '#ef4444',
      black: '#1c1917',
    };
    const colorHex = colorMap[timeCalc.level] || '#64748b';

    return `
      <tr style="border-bottom: 1px solid #e2e8f0; font-size: 12px;">
        <td style="padding: 8px 10px; font-weight: 600;">${escapeHtml(t.title)}</td>
        <td style="padding: 8px 10px;">
          <span style="display: inline-block; width: 10px; height: 10px; border-radius: 50%; background-color: ${escapeHtml(colorHex)}; margin-right: 6px;"></span>
          ${escapeHtml(timeCalc.label)}
        </td>
        <td style="padding: 8px 10px; text-transform: capitalize;">${escapeHtml(t.priority)}</td>
        <td style="padding: 8px 10px; text-transform: capitalize;">${escapeHtml(t.status.replace('_', ' '))}</td>
        <td style="padding: 8px 10px;">${escapeHtml(new Date(t.startDate).toLocaleDateString())}</td>
        <td style="padding: 8px 10px; font-weight: 600;">${escapeHtml(new Date(t.endDate).toLocaleDateString())} ${escapeHtml(new Date(t.endDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</td>
        <td style="padding: 8px 10px; font-weight: 500; color: ${timeCalc.isOverdue && t.status !== 'done' ? '#b91c1c' : '#334155'};">
          ${escapeHtml(timeCalc.remainingText)}
        </td>
      </tr>
    `;
  }).join('');

  if (typeof document === 'undefined') {
    return;
  }

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
      <title>Reporte de Cumplimiento - ChronoTask</title>
      <style>
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          color: #0f172a;
          margin: 40px;
          background: #ffffff;
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 2px solid #e2e8f0;
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .logo-title {
          font-size: 24px;
          font-weight: 700;
          color: #0f172a;
        }
        .logo-title span {
          color: #2563eb;
        }
        .meta-info {
          font-size: 12px;
          color: #64748b;
          text-align: right;
        }
        .kpi-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 16px;
          margin-bottom: 28px;
        }
        .kpi-card {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 16px;
          text-align: center;
        }
        .kpi-val {
          font-size: 28px;
          font-weight: 800;
          color: #0f172a;
        }
        .kpi-lbl {
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          color: #64748b;
          margin-top: 4px;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          margin-top: 10px;
        }
        th {
          background: #f1f5f9;
          text-align: left;
          padding: 10px;
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          color: #475569;
          border-bottom: 2px solid #cbd5e1;
        }
        @media print {
          body { margin: 15mm; }
          .no-print { display: none; }
        }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <div class="logo-title">Chrono<span>Task</span> • Informe Ejecutivo de Cumplimiento</div>
          <div style="font-size: 13px; color: #64748b; margin-top: 4px;">Auditoría de plazos, semáforo de tiempo y rendimiento de proyectos</div>
        </div>
        <div class="meta-info">
          <div><strong>Fecha Emisión:</strong> ${escapeHtml(nowStr)}</div>
          ${dateRangeText ? `<div><strong>Rango Evaluado:</strong> ${escapeHtml(dateRangeText)}</div>` : ''}
          <div><strong>Total Tareas:</strong> ${metrics.totalTasks}</div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card" style="border-top: 4px solid #10b981;">
          <div class="kpi-val" style="color: ${metrics.complianceRate >= 80 ? '#10b981' : '#f59e0b'};">
            ${metrics.complianceRate}%
          </div>
          <div class="kpi-lbl">Tasa Cumplimiento</div>
          <div style="font-size: 11px; color: #059669; font-weight: 600; margin-top: 4px;">${metrics.completedOnTime} a tiempo de ${metrics.evaluatedTasks} evaluadas</div>
        </div>
        <div class="kpi-card" style="border-top: 4px solid #0ea5e9;">
          <div class="kpi-val">${metrics.completedTasks}</div>
          <div class="kpi-lbl">Tareas Completadas</div>
          <div style="font-size: 11px; color: #0284c7; font-weight: 600; margin-top: 4px;">${metrics.completedOnTime} a tiempo • ${metrics.completedLate} a destiempo</div>
        </div>
        <div class="kpi-card" style="border-top: 4px solid #1c1917;">
          <div class="kpi-val" style="color: ${metrics.overdueTasks > 0 ? '#b91c1c' : '#0f172a'};">${metrics.overdueTasks}</div>
          <div class="kpi-lbl">Vencidas / No Cumplidas</div>
          <div style="font-size: 11px; color: #b91c1c; font-weight: 600; margin-top: 4px;">Plazo vencido (evaluadas)</div>
        </div>
        <div class="kpi-card" style="border-top: 4px solid #f97316;">
          <div class="kpi-val">${metrics.pendingOnTime}</div>
          <div class="kpi-lbl">Activas en Plazo</div>
          <div style="font-size: 11px; color: #d97706; font-weight: 600; margin-top: 4px;">De ${metrics.totalTasks} totales</div>
        </div>
      </div>

      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; font-size: 12px; margin-bottom: 22px; color: #334155;">
        <strong>Desglose Aritmético:</strong> ${metrics.evaluatedTasks} evaluadas = ${metrics.completedOnTime} a tiempo + ${metrics.completedLate} a destiempo + ${metrics.overdueTasks} vencidas (no cumplidas) &nbsp;|&nbsp; <strong>Efectividad:</strong> ${metrics.completedOnTime} / ${metrics.evaluatedTasks} = ${metrics.complianceRate}%
      </div>

      <h3 style="font-size: 15px; margin-bottom: 8px; color: #1e293b;">Detalle Individual de Tareas</h3>
      <table>
        <thead>
          <tr>
            <th>Título</th>
            <th>Semáforo</th>
            <th>Prioridad</th>
            <th>Estado</th>
            <th>Inicio</th>
            <th>Límite</th>
            <th>Tiempo Restante</th>
          </tr>
        </thead>
        <tbody>
          ${taskRowsHtml}
        </tbody>
      </table>
    </body>
    </html>
  `;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.srcdoc = html;

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  iframe.addEventListener('load', () => {
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
      }
    } catch {
      // ignore print dialog timing issues inside restricted webviews
    } finally {
      setTimeout(cleanup, 15000);
    }
  });

  document.body.appendChild(iframe);
}

export interface ReportDateRange {
  startDate?: string | null;
  endDate?: string | null;
  preset?: 'all' | '7d' | '30d' | 'this_month' | 'last_month' | 'custom';
}

export interface WeeklyComplianceStat {
  weekKey: string;
  label: string;
  shortLabel: string;
  startDate: string;
  endDate: string;
  totalEvaluated: number;
  completedOnTime: number;
  completedLate: number;
  overdue: number;
  complianceRate: number;
}

export function filterTasksByDateRange(tasks: TaskItem[], range?: ReportDateRange): TaskItem[] {
  if (!range || range.preset === 'all' || (!range.startDate && !range.endDate)) {
    return tasks;
  }
  const startMs = safeParseDate(range.startDate)?.getTime() ?? -Infinity;
  const endMs = safeParseDate(range.endDate)?.getTime() ?? Infinity;

  return tasks.filter((t) => {
    const parsedStart = safeParseDate(t.startDate);
    const parsedEnd = safeParseDate(t.endDate);
    if (!parsedStart && !parsedEnd) return false;
    const taskStart = parsedStart ? parsedStart.getTime() : parsedEnd!.getTime();
    const taskEnd = parsedEnd ? parsedEnd.getTime() : parsedStart!.getTime();
    const taskComp = safeParseDate(t.completedAt)?.getTime() ?? null;

    // 1. Tarea completada dentro del período o cuya fecha fin cae en el rango
    if (taskComp && taskComp >= startMs && taskComp <= endMs) return true;
    if (taskEnd >= startMs && taskEnd <= endMs) return true;
    if (taskStart >= startMs && taskStart <= endMs) return true;

    // 2. Tarea activa o continua que se solapa con el intervalo seleccionado
    if (taskStart <= endMs && taskEnd >= startMs) return true;

    return false;
  });
}

export function calculateWeeklyComplianceStats(
  tasks: TaskItem[],
  numWeeks = 8,
  range?: ReportDateRange
): WeeklyComplianceStat[] {
  const weeks: { start: Date; end: Date; label: string; shortLabel: string }[] = [];
  const now = new Date();

  // Rango personalizado explícito
  if (range && range.startDate && range.endDate && range.preset !== 'all') {
    const rangeStart = safeParseDate(range.startDate);
    const rangeEnd = safeParseDate(range.endDate);
    if (rangeStart && rangeEnd && rangeStart.getTime() <= rangeEnd.getTime()) {

    const startDay = rangeStart.getDay();
    const diffToMonday = (startDay === 0 ? -6 : 1) - startDay;
    const curStart = new Date(rangeStart);
    curStart.setDate(rangeStart.getDate() + diffToMonday);
    curStart.setHours(0, 0, 0, 0);

    while (curStart.getTime() <= rangeEnd.getTime() && weeks.length < 16) {
      const curEnd = new Date(curStart);
      curEnd.setDate(curStart.getDate() + 6);
      curEnd.setHours(23, 59, 59, 999);

      const d1 = curStart.getDate();
      const m1 = curStart.toLocaleDateString('es-ES', { month: 'short' });
      const d2 = curEnd.getDate();
      const m2 = curEnd.toLocaleDateString('es-ES', { month: 'short' });
      const shortLabel = `${d1} ${m1} - ${d2} ${m2}`;

      weeks.push({
        start: new Date(curStart),
        end: new Date(curEnd),
        label: `Semana (${shortLabel})`,
        shortLabel,
      });

      curStart.setDate(curStart.getDate() + 7);
    }
    }
  }

  // Histórico por defecto: últimas semanas finalizando en la semana actual
  if (weeks.length === 0) {
    const day = now.getDay();
    const diffToSunday = day === 0 ? 0 : 7 - day;
    const currentSunday = new Date(now);
    currentSunday.setDate(now.getDate() + diffToSunday);
    currentSunday.setHours(23, 59, 59, 999);

    for (let i = numWeeks - 1; i >= 0; i--) {
      const wEnd = new Date(currentSunday);
      wEnd.setDate(currentSunday.getDate() - i * 7);
      wEnd.setHours(23, 59, 59, 999);

      const wStart = new Date(wEnd);
      wStart.setDate(wEnd.getDate() - 6);
      wStart.setHours(0, 0, 0, 0);

      const d1 = wStart.getDate();
      const m1 = wStart.toLocaleDateString('es-ES', { month: 'short' });
      const d2 = wEnd.getDate();
      const m2 = wEnd.toLocaleDateString('es-ES', { month: 'short' });
      const shortLabel = `${d1} ${m1} - ${d2} ${m2}`;

      weeks.push({
        start: wStart,
        end: wEnd,
        label: `Semana (${shortLabel})`,
        shortLabel,
      });
    }
  }

  return weeks.map((w) => {
    const startMs = w.start.getTime();
    const endMs = w.end.getTime();

    let completedOnTime = 0;
    let completedLate = 0;
    let overdue = 0;

    tasks.forEach((t) => {
      const parsedEnd = safeParseDate(t.endDate);
      if (!parsedEnd) return;
      const taskEnd = parsedEnd.getTime();
      const taskComp = safeParseDate(t.completedAt)?.getTime() ?? null;

      if (t.status === 'done') {
        if (t.completionOutcome === 'missed') {
          const eventTime = taskComp || taskEnd;
          if (eventTime >= startMs && eventTime <= endMs) {
            overdue++;
          }
        } else {
          const eventTime = taskComp || taskEnd;
          if (eventTime >= startMs && eventTime <= endMs) {
            if (taskComp && taskComp <= taskEnd) {
              completedOnTime++;
            } else {
              completedLate++;
            }
          }
        }
      } else {
        if (taskEnd >= startMs && taskEnd <= endMs && now.getTime() > taskEnd) {
          overdue++;
        }
      }
    });

    const totalEvaluated = completedOnTime + completedLate + overdue;
    const complianceRate = totalEvaluated > 0
      ? Math.round((completedOnTime / totalEvaluated) * 100)
      : 100;

    return {
      weekKey: toLocalDateKey(w.start),
      label: w.label,
      shortLabel: w.shortLabel,
      startDate: w.start.toISOString(),
      endDate: w.end.toISOString(),
      totalEvaluated,
      completedOnTime,
      completedLate,
      overdue,
      complianceRate,
    };
  });
}
