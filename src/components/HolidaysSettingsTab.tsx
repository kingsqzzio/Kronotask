import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Board, NationalHoliday, NationalHolidaysConfig, TaskItem } from '../types';
import {
  exportHolidaysToCsv,
  findTasksFallingOnHolidays,
  isIcsTask,
  normalizeHolidayDateKey,
  parseBulkHolidaysInput,
  sanitizeHolidaysConfig,
} from '../utils/holidays';
import {
  CalendarOff,
  Check,
  Download,
  Edit2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface HolidaysSettingsTabProps {
  config: NationalHolidaysConfig;
  allTasks: TaskItem[];
  boards?: Board[];
  onChange: (next: NationalHolidaysConfig) => void;
  onRescheduleAffectedTasks: (taskIds: string[]) => number;
  commitPendingBulkRef?: React.MutableRefObject<(() => boolean) | null>;
}

export const HolidaysSettingsTab: React.FC<HolidaysSettingsTabProps> = ({
  config,
  allTasks,
  boards = [],
  onChange,
  onRescheduleAffectedTasks,
  commitPendingBulkRef,
}) => {
  const [newDate, setNewDate] = useState('');
  const [newName, setNewName] = useState('');
  const [newRecurring, setNewRecurring] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editName, setEditName] = useState('');
  const [editRecurring, setEditRecurring] = useState(false);

  const [bulkText, setBulkText] = useState('');
  const [bulkMode, setBulkMode] = useState<'merge' | 'replace'>('merge');
  const [showBulkPanel, setShowBulkPanel] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bulkPanelRef = useRef<HTMLDivElement | null>(null);

  const affectedTasks = useMemo(
    () => findTasksFallingOnHolidays(allTasks, config),
    [allTasks, config]
  );

  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);

  useEffect(() => {
    setSelectedTaskIds((prev) => {
      const validIds = new Set(affectedTasks.map((m) => m.task.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      // Default selection: pre-select only ICS tasks (non-ICS require explicit choice)
      return affectedTasks.filter((m) => isIcsTask(m.task)).map((m) => m.task.id);
    });
  }, [affectedTasks]);

  const sortedHolidays = useMemo(
    () => [...config.holidays].sort((a, b) => a.date.localeCompare(b.date)),
    [config.holidays]
  );

  const bulkPreview = useMemo(() => {
    if (!bulkText.trim()) return null;
    return parseBulkHolidaysInput(bulkText);
  }, [bulkText]);

  useEffect(() => {
    if (showBulkPanel && bulkPanelRef.current) {
      bulkPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showBulkPanel]);

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    const dateKey = normalizeHolidayDateKey(newDate);
    if (!dateKey) {
      setFeedback({ text: 'Selecciona una fecha válida.', isError: true });
      return;
    }
    const cleanName = newName.trim().slice(0, 100) || 'Feriado nacional';
    const existing = config.holidays.some((h) => h.date === dateKey);
    if (existing) {
      setFeedback({ text: `Ya existe un feriado registrado el ${dateKey}.`, isError: true });
      return;
    }
    const nextItem: NationalHoliday = {
      id: `hol-${dateKey}-${Date.now().toString(36)}`,
      date: dateKey,
      name: cleanName,
      recurringYearly: newRecurring,
    };
    onChange(sanitizeHolidaysConfig({ ...config, holidays: [...config.holidays, nextItem] }));
    setNewDate('');
    setNewName('');
    setNewRecurring(false);
    setFeedback({ text: `Feriado "${cleanName}" agregado (${dateKey}).` });
  };

  const handleStartEdit = (h: NationalHoliday) => {
    setEditingId(h.id);
    setEditDate(h.date);
    setEditName(h.name);
    setEditRecurring(Boolean(h.recurringYearly));
    setFeedback(null);
  };

  const handleSaveEdit = () => {
    if (!editingId) return;
    const dateKey = normalizeHolidayDateKey(editDate);
    if (!dateKey) {
      setFeedback({ text: 'Ingresa una fecha válida.', isError: true });
      return;
    }
    const cleanName = editName.trim().slice(0, 100) || 'Feriado nacional';
    const duplicate = config.holidays.some((h) => h.id !== editingId && h.date === dateKey);
    if (duplicate) {
      setFeedback({ text: `Ya existe otro feriado el ${dateKey}.`, isError: true });
      return;
    }
    const nextHolidays = config.holidays.map((h) =>
      h.id === editingId
        ? { ...h, date: dateKey, name: cleanName, recurringYearly: editRecurring }
        : h
    );
    onChange(sanitizeHolidaysConfig({ ...config, holidays: nextHolidays }));
    setEditingId(null);
    setFeedback({ text: 'Feriado actualizado correctamente.' });
  };

  const handleDeleteHoliday = (id: string) => {
    onChange(
      sanitizeHolidaysConfig({
        ...config,
        holidays: config.holidays.filter((h) => h.id !== id),
      })
    );
    if (editingId === id) setEditingId(null);
    setFeedback({ text: 'Feriado eliminado.' });
  };

  const handleApplyBulk = (rawInput: string): boolean => {
    const { items, errors } = parseBulkHolidaysInput(rawInput);
    if (items.length === 0) {
      const detail = errors.slice(0, 3).join(' · ');
      setFeedback({
        text: detail || 'No se encontraron feriados válidos para importar.',
        isError: true,
      });
      return false;
    }
    let nextHolidays: NationalHoliday[];
    if (bulkMode === 'replace') {
      nextHolidays = items;
    } else {
      const byDate = new Map<string, NationalHoliday>();
      config.holidays.forEach((h) => byDate.set(h.date, h));
      items.forEach((h) => byDate.set(h.date, h));
      nextHolidays = Array.from(byDate.values());
    }
    onChange(sanitizeHolidaysConfig({ ...config, holidays: nextHolidays }));
    setBulkText('');
    setShowBulkPanel(false);
    const suffix =
      errors.length > 0
        ? ` (${errors.length} línea(s) omitida(s): ${errors.slice(0, 2).join('; ')}).`
        : '.';
    setFeedback({
      text: `${items.length} feriado(s) ${bulkMode === 'replace' ? 'cargado(s) reemplazando la lista' : 'agregado(s)/actualizado(s)'}${suffix}`,
    });
    return true;
  };

  useEffect(() => {
    if (!commitPendingBulkRef) return;
    commitPendingBulkRef.current = () => {
      if (!showBulkPanel || !bulkText.trim()) return false;
      return handleApplyBulk(bulkText);
    };
    return () => {
      if (commitPendingBulkRef) {
        commitPendingBulkRef.current = null;
      }
    };
  });

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      setFeedback({ text: 'El archivo es demasiado grande (máximo 512 KB).', isError: true });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      handleApplyBulk(content);
    };
    reader.onerror = () => {
      setFeedback({ text: 'No se pudo leer el archivo seleccionado.', isError: true });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportCsv = () => {
    if (config.holidays.length === 0) {
      setFeedback({ text: 'No hay feriados para exportar.', isError: true });
      return;
    }
    const csv = exportHolidaysToCsv(config.holidays);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `feriados-nacionales-${new Date().getFullYear()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setFeedback({ text: 'Lista de feriados exportada en CSV.' });
  };

  const handleRescheduleClick = () => {
    if (selectedTaskIds.length === 0) {
      setFeedback({ text: 'Selecciona al menos una tarea para reprogramar.', isError: true });
      return;
    }
    const moved = onRescheduleAffectedTasks(selectedTaskIds);
    if (moved > 0) {
      setSelectedTaskIds((prev) => prev.filter((id) => !selectedTaskIds.includes(id)));
      setFeedback({
        text: `Se movieron ${moved} tarea(s) seleccionada(s) al siguiente día hábil.`,
      });
    } else {
      setFeedback({ text: 'No había tareas seleccionadas pendientes en feriados para mover.' });
    }
  };

  const toggleSelectTask = (taskId: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const formatDisplayDate = (dateKey: string) => {
    const [y, m, d] = dateKey.split('-').map(Number);
    if (!y || !m || !d) return dateKey;
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString('es-ES', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  return (
    <div className="space-y-4">
      {/* Header switches */}
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarOff className="w-4 h-4 text-rose-600" />
              <span>Feriados Nacionales</span>
            </h4>
            <p className="text-xs text-slate-600">
              Carga, edita o importa los días feriados. Solo las tareas importadas de ICS evitan los feriados automáticamente; las demás conservan su fecha con un aviso para que decidas si moverlas.
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => onChange({ ...config, enabled: e.target.checked })}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-slate-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600" />
          </label>
        </div>

        <label className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 cursor-pointer">
          <span className="text-xs font-semibold text-slate-700">
            Mover automáticamente al siguiente día hábil solo tareas de ICS que caigan en feriado
          </span>
          <input
            type="checkbox"
            checked={config.autoShiftEnabled}
            disabled={!config.enabled}
            onChange={(e) => onChange({ ...config, autoShiftEnabled: e.target.checked })}
            className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
          />
        </label>

        <div className="pt-2 border-t border-slate-200 space-y-2">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div className="space-y-0.5">
              <span className="text-xs font-semibold text-slate-700 block">
                Mostrar feriados como tareas de todo el día (para marcarlas como listas)
              </span>
              <span className="text-[11px] text-slate-500 block">
                Los feriados anteriores a la semana actual se marcan como listos automáticamente.
              </span>
            </div>
            <input
              type="checkbox"
              checked={config.showAsTasks !== false}
              disabled={!config.enabled}
              onChange={(e) => onChange({ ...config, showAsTasks: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 shrink-0"
            />
          </label>
          {config.enabled && config.showAsTasks !== false && boards.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pl-0.5">
              <span className="text-[11px] font-medium text-slate-600">
                Tablero para las tareas de feriado (también visibles en Maestro):
              </span>
              <select
                value={config.holidayTaskBoardId || boards[0]?.id || ''}
                onChange={(e) =>
                  onChange({
                    ...config,
                    holidayTaskBoardId: e.target.value || undefined,
                  })
                }
                className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded-lg max-w-[220px]"
              >
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Affected pending tasks selectable panel */}
      {config.enabled && affectedTasks.length > 0 ? (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-amber-950">
              <p className="font-bold">
                {affectedTasks.length}{' '}
                {affectedTasks.length === 1
                  ? 'tarea pendiente cae en feriado'
                  : 'tareas pendientes caen en feriados'}
              </p>
              <p className="text-[11px] text-amber-900/80">
                Elige cuáles deseas mover al siguiente día hábil.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setSelectedTaskIds(affectedTasks.map((m) => m.task.id))}
                className="px-2 py-1 rounded-lg bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                Todas
              </button>
              {affectedTasks.some((m) => isIcsTask(m.task)) && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedTaskIds(
                      affectedTasks.filter((m) => isIcsTask(m.task)).map((m) => m.task.id)
                    )
                  }
                  className="px-2 py-1 rounded-lg bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  Solo ICS
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedTaskIds([])}
                className="px-2 py-1 rounded-lg bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                Ninguna
              </button>
            </div>
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white">
            {affectedTasks.map((m) => {
              const checked = selectedTaskIds.includes(m.task.id);
              const fromIcs = isIcsTask(m.task);
              return (
                <label
                  key={m.task.id}
                  className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-amber-50/60 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSelectTask(m.task.id)}
                    className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-amber-700 focus:ring-amber-600 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-slate-900 truncate max-w-[260px]">
                        {m.task.title}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                          fromIcs
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {fromIcs ? 'ICS' : m.task.externalSource || 'Manual'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 tabular-nums mt-0.5">
                      {m.holiday.name} · {m.movedFromKey} → {m.movedToKey}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={selectedTaskIds.length === 0}
              onClick={handleRescheduleClick}
              className="min-h-[38px] px-3.5 py-1.5 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>
                Reprogramar seleccionadas ({selectedTaskIds.length})
              </span>
            </button>
          </div>
        </div>
      ) : (
        config.enabled &&
        config.holidays.length > 0 && (
          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center justify-between gap-2">
            <span>
              No hay tareas pendientes cayendo en los feriados cargados. Si agregas o reprogramas una tarea en feriado, aquí aparecerá el botón para pasarla al siguiente día hábil.
            </span>
          </div>
        )
      )}

      {/* Add single holiday */}
      <form
        onSubmit={handleAddHoliday}
        className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5"
      >
        <div className="text-xs font-bold text-slate-900">Agregar feriado</div>
        <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr_auto] gap-2">
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            required
            className="min-h-[38px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-rose-500"
          />
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nombre (ej. Día del Trabajo)"
            maxLength={100}
            required
            className="min-h-[38px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-rose-500"
          />
          <button
            type="submit"
            className="min-h-[38px] px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Agregar</span>
          </button>
        </div>
        <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={newRecurring}
            onChange={(e) => setNewRecurring(e.target.checked)}
            className="w-3.5 h-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
          />
          <span>Se repite cada año en la misma fecha (ej. Navidad, Año Nuevo)</span>
        </label>
      </form>

      {/* Bulk import & export toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowBulkPanel((prev) => !prev)}
          className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5 text-blue-600" />
          <span>{showBulkPanel ? 'Cerrar carga masiva' : 'Pegar lista masiva'}</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5 text-indigo-600" />
          <span>Cargar CSV / JSON / TXT</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.json,.txt,text/csv,application/json,text/plain"
          className="hidden"
          onChange={handleFileUpload}
        />

        <button
          type="button"
          disabled={config.holidays.length === 0}
          onClick={handleExportCsv}
          className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-teal-600" />
          <span>Exportar CSV</span>
        </button>
      </div>

      {showBulkPanel && (
        <div
          ref={bulkPanelRef}
          className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              Pega una lista (un feriado por línea, CSV o JSON)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={bulkMode}
                onChange={(e) => setBulkMode(e.target.value as 'merge' | 'replace')}
                className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 rounded-lg"
              >
                <option value="merge">Combinar con actuales</option>
                <option value="replace">Reemplazar lista completa</option>
              </select>
              <button
                type="button"
                disabled={!bulkPreview || bulkPreview.items.length === 0}
                onClick={() => handleApplyBulk(bulkText)}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                {bulkPreview && bulkPreview.items.length > 0
                  ? `Importar ${bulkPreview.items.length} feriado${bulkPreview.items.length === 1 ? '' : 's'}`
                  : 'Importar lista'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkText('');
                  setShowBulkPanel(false);
                }}
                className="px-2 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
          {bulkPreview && (
            <div className="space-y-1 text-[11px]">
              <p
                className={`font-semibold ${
                  bulkPreview.items.length > 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {bulkPreview.items.length > 0
                  ? `${bulkPreview.items.length} feriado(s) detectado(s) y listo(s) para importar.`
                  : 'No se detectó ningún feriado válido todavía.'}
              </p>
              {bulkPreview.errors.length > 0 && (
                <ul className="list-disc list-inside text-amber-800 space-y-0.5">
                  {bulkPreview.errors.slice(0, 3).map((err, idx) => (
                    <li key={idx} className="truncate">
                      {err}
                    </li>
                  ))}
                  {bulkPreview.errors.length > 3 && (
                    <li>y {bulkPreview.errors.length - 3} línea(s) más con error.</li>
                  )}
                </ul>
              )}
            </div>
          )}
          <textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && bulkText.trim()) {
                e.preventDefault();
                handleApplyBulk(bulkText);
              }
            }}
            rows={5}
            placeholder={'24/12/2030, Nochebuena\n25/12/2030, Navidad\n2026-01-01, Año Nuevo, si\n01/05/2026 - Día del Trabajo'}
            className="w-full p-2.5 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          />
          <p className="text-[11px] text-slate-500">
            Pulsa <strong>Importar</strong> arriba, <strong>Ctrl/Cmd + Enter</strong> o <strong>Listo</strong> para guardar la lista pegada.
          </p>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold border ${
            feedback.isError
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Holiday list */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase px-1">
          <span>Feriados registrados ({sortedHolidays.length})</span>
          {sortedHolidays.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onChange({ ...config, holidays: [] });
                setFeedback({ text: 'Se vació la lista de feriados.' });
              }}
              className="text-rose-600 hover:underline font-semibold normal-case cursor-pointer"
            >
              Limpiar todo
            </button>
          )}
        </div>

        {sortedHolidays.length === 0 ? (
          <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50/50 text-xs text-slate-500">
            No tienes feriados cargados aún. Agrega uno arriba o importa una lista en CSV, JSON o texto.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden">
            {sortedHolidays.map((h) => {
              const isEditing = editingId === h.id;
              return (
                <div key={h.id} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  {isEditing ? (
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <input
                        type="date"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-slate-50"
                      />
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        maxLength={100}
                        className="flex-1 min-w-[140px] px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-slate-50"
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                        <input
                          type="checkbox"
                          checked={editRecurring}
                          onChange={(e) => setEditRecurring(e.target.checked)}
                        />
                        <span>Anual</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleSaveEdit}
                        className="p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                        aria-label="Guardar cambios"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg cursor-pointer"
                        aria-label="Cancelar edición"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900 tabular-nums">
                            {h.date}
                          </span>
                          <span className="text-[11px] text-slate-500 capitalize">
                            {formatDisplayDate(h.date)}
                          </span>
                          {h.recurringYearly && (
                            <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                              Anual
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-medium text-slate-700 truncate mt-0.5">
                          {h.name}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(h)}
                          className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer"
                          aria-label={`Editar ${h.name}`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteHoliday(h.id)}
                          className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                          aria-label={`Eliminar ${h.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
