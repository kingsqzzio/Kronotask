import React, { useEffect, useMemo, useState } from 'react';
import {
  Board,
  IcsImportMode,
  SharedBoardPermission,
  SharedBoardScope,
  SharedBoardSubscriptionTargetMode,
  TaskItem,
} from '../types';
import { ExternalCalendarEvent } from '../services/calendarSync';
import { DetectedOriginBoard, detectTitleStatusPrefix } from '../utils/icsParser';
import { AlertTriangle, Calendar, Check, FolderPlus, Layers, ShieldCheck, User, Users, X } from 'lucide-react';

export interface PendingIcsImport {
  sourceType: 'url' | 'file' | 'krono_share';
  calendarName: string;
  fileName?: string;
  url?: string;
  feedId: string;
  events: ExternalCalendarEvent[];
  defaultBoardId: string;
  defaultMode?: IcsImportMode;
  originBoards?: DetectedOriginBoard[];
  shareMeta?: {
    shareId: string;
    ownerName: string;
    permission: SharedBoardPermission;
    scope: SharedBoardScope;
  };
}

export interface IcsImportConfirmationChoice {
  pending: PendingIcsImport;
  boardChoice: 'existing' | 'new';
  targetMode: SharedBoardSubscriptionTargetMode;
  targetBoardId: string;
  newBoardName: string;
  mode: IcsImportMode;
  saveRecurringFeed: boolean;
  onlyFlaggedFollowUps: boolean;
  autoPeriodicFollowUp: boolean;
  filteredEvents: ExternalCalendarEvent[];
}

interface IcsImportConfirmModalProps {
  pending: PendingIcsImport | null;
  boards: Board[];
  allTasks: TaskItem[];
  onCancel: () => void;
  onConfirm: (choice: IcsImportConfirmationChoice) => void;
}

export const IcsImportConfirmModal: React.FC<IcsImportConfirmModalProps> = ({
  pending,
  boards,
  allTasks,
  onCancel,
  onConfirm,
}) => {
  const [targetMode, setTargetMode] = useState<SharedBoardSubscriptionTargetMode>('single_board');
  const [boardChoice, setBoardChoice] = useState<'existing' | 'new'>('existing');
  const [targetBoardId, setTargetBoardId] = useState<string>('');
  const [newBoardName, setNewBoardName] = useState<string>('');
  const [mode, setMode] = useState<IcsImportMode>('merge');
  const [saveRecurringFeed, setSaveRecurringFeed] = useState<boolean>(true);
  const [onlyFlaggedFollowUps, setOnlyFlaggedFollowUps] = useState<boolean>(false);
  const [autoPeriodicFollowUp, setAutoPeriodicFollowUp] = useState<boolean>(false);

  const detectedOriginBoards = useMemo(() => {
    if (!pending) return [];
    if (pending.originBoards && pending.originBoards.length > 0) {
      return pending.originBoards;
    }
    const map = new Map<string, DetectedOriginBoard>();
    for (const ev of pending.events) {
      if (!ev.originBoardName) continue;
      const bId =
        ev.originBoardId ||
        `origin-${ev.originBoardName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const existing = map.get(bId);
      if (existing) existing.count += 1;
      else map.set(bId, { id: bId, name: ev.originBoardName, count: 1 });
    }
    return Array.from(map.values());
  }, [pending]);

  const hasMultipleOriginBoards =
    detectedOriginBoards.length > 1 || pending?.shareMeta?.scope === 'master';

  const hasFlaggedOrTodoMarkers = useMemo(() => {
    if (!pending) return false;
    return pending.events.some((ev) => detectTitleStatusPrefix(ev.title) !== null);
  }, [pending]);

  const flaggedEvents = useMemo(() => {
    if (!pending) return [];
    return pending.events.filter((ev) => detectTitleStatusPrefix(ev.title)?.kind === 'followup');
  }, [pending]);

  useEffect(() => {
    if (!pending) return;
    setTargetMode('single_board');
    setBoardChoice('existing');
    setTargetBoardId(pending.defaultBoardId || boards[0]?.id || 'board-teams');
    setNewBoardName(pending.calendarName || 'Calendario Importado');
    setMode(pending.defaultMode || 'merge');
    setSaveRecurringFeed(pending.sourceType === 'url');
    const isFlaggedCalendar =
      pending.sourceType !== 'krono_share' &&
      pending.events.some((ev) => detectTitleStatusPrefix(ev.title) !== null);
    setOnlyFlaggedFollowUps(isFlaggedCalendar);
    setAutoPeriodicFollowUp(isFlaggedCalendar);
  }, [pending, boards]);

  const boardStats = useMemo(() => {
    const map = new Map<string, { total: number; synced: number; manual: number }>();
    boards.forEach((b) => map.set(b.id, { total: 0, synced: 0, manual: 0 }));
    for (const t of allTasks) {
      const entry = map.get(t.boardId) || { total: 0, synced: 0, manual: 0 };
      entry.total += 1;
      if (t.externalSource || t.sharedSourceId) {
        entry.synced += 1;
      } else {
        entry.manual += 1;
      }
      map.set(t.boardId, entry);
    }
    return map;
  }, [boards, allTasks]);

  const effectiveEvents = useMemo(() => {
    if (!pending) return [];
    return onlyFlaggedFollowUps ? flaggedEvents : pending.events;
  }, [pending, onlyFlaggedFollowUps, flaggedEvents]);

  if (!pending) return null;

  const isKronoShare = pending.sourceType === 'krono_share';
  const selectedStats =
    boardChoice === 'new'
      ? { total: 0, synced: 0, manual: 0 }
      : boardStats.get(targetBoardId) || { total: 0, synced: 0, manual: 0 };

  const selectedBoardName =
    boardChoice === 'new'
      ? newBoardName.trim() || 'Nuevo tablero'
      : boards.find((b) => b.id === targetBoardId)?.name || 'Tablero';

  const previewEvents = effectiveEvents.slice(0, 6);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (targetMode === 'single_board' && boardChoice === 'new' && !newBoardName.trim()) return;
    onConfirm({
      pending,
      boardChoice: targetMode === 'per_origin_board' ? 'existing' : boardChoice,
      targetMode,
      targetBoardId,
      newBoardName: newBoardName.trim() || pending.calendarName || 'Calendario Importado',
      mode: targetMode === 'per_origin_board' || boardChoice === 'new' ? 'merge' : mode,
      saveRecurringFeed,
      onlyFlaggedFollowUps,
      autoPeriodicFollowUp,
      filteredEvents: effectiveEvents,
    });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-900/55 backdrop-blur-xs overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-xl w-full overflow-hidden my-auto flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h3 className="text-base font-bold text-slate-900">
              {isKronoShare ? 'Unirse a Tablero Compartido Taskings' : 'Confirmar importación de calendario'}
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
              <span className="font-semibold text-slate-700">{pending.calendarName}</span>
              <span aria-hidden="true">·</span>
              <span>
                {effectiveEvents.length}{' '}
                {isKronoShare
                  ? 'tareas activas'
                  : onlyFlaggedFollowUps
                  ? 'con bandera 🚩 en seguimiento'
                  : 'eventos detectados'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {isKronoShare
                  ? `${pending.shareMeta?.ownerName || 'Taskings'} (${
                      pending.shareMeta?.permission === 'edit' ? 'Edición compartida' : 'Solo ver'
                    })`
                  : pending.sourceType === 'url'
                  ? 'Enlace remoto .ics'
                  : pending.fileName || 'Archivo .ics'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="Cerrar diálogo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {(isKronoShare || detectedOriginBoards.length > 0) && (
            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-[11px] text-slate-700 flex items-start gap-2">
              {isKronoShare ? (
                <Users className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              )}
              <span>
                {isKronoShare
                  ? `Solo se sincronizan tareas pendientes y activas. Cuando marques una tarea como completada, afectará únicamente a tu tablero personal.`
                  : `Si marcas como completada una tarea sincronizada desde un calendario compartido, se conservará solo en tu historial local.`}
              </span>
            </div>
          )}

          {/* Destination Mode Selection when multiple origin boards exist */}
          {hasMultipleOriginBoards && (
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-900 block">
                1. ¿Cómo quieres organizar los {detectedOriginBoards.length || 'varios'} tableros detectados?
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setTargetMode('single_board')}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    targetMode === 'single_board'
                      ? 'bg-teal-50/70 border-teal-500'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">Un solo tablero</span>
                    {targetMode === 'single_board' && <Check className="w-4 h-4 text-teal-700" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Poner todas las tareas en un único tablero existente o nuevo.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTargetMode('per_origin_board')}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    targetMode === 'per_origin_board'
                      ? 'bg-indigo-50/70 border-indigo-500'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">Separar por origen</span>
                    {targetMode === 'per_origin_board' && <Check className="w-4 h-4 text-indigo-700" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    Crea o vincula {detectedOriginBoards.length || 'cada'} tablero según su origen original.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* Target Board Selection when putting all in 1 board */}
          {targetMode === 'single_board' ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {hasMultipleOriginBoards ? '2.' : '1.'} ¿En qué tablero quieres guardar estas tareas?
                  </span>
                </label>

                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setBoardChoice('existing')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      boardChoice === 'existing'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tablero existente
                  </button>
                  <button
                    type="button"
                    onClick={() => setBoardChoice('new')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-1 ${
                      boardChoice === 'new'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FolderPlus className="w-3 h-3" />
                    <span>Crear nuevo</span>
                  </button>
                </div>
              </div>

              {boardChoice === 'existing' ? (
                <div className="space-y-1.5">
                  <select
                    value={targetBoardId}
                    onChange={(e) => setTargetBoardId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-500 tabular-nums"
                  >
                    {boards.map((b) => {
                      const stats = boardStats.get(b.id) || { total: 0 };
                      return (
                        <option key={b.id} value={b.id}>
                          {b.name} ({stats.total} {stats.total === 1 ? 'tarea actual' : 'tareas actuales'})
                        </option>
                      );
                    })}
                  </select>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {selectedStats.total === 0
                      ? `El tablero "${selectedBoardName}" está vacío actualmente.`
                      : `"${selectedBoardName}" tiene ${selectedStats.total} tareas (${selectedStats.manual} manuales · ${selectedStats.synced} sincronizadas).`}
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    required
                    value={newBoardName}
                    onChange={(e) => setNewBoardName(e.target.value)}
                    placeholder="Nombre del nuevo tablero (ej. Equipo Proyecto)"
                    className="w-full min-h-[42px] px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                  />
                  <p className="text-[11px] text-slate-500">
                    Se creará un tablero nuevo limpio exclusivamente para este calendario.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2">
              <div className="text-xs font-bold text-slate-900">Tableros de origen detectados</div>
              <div className="flex flex-wrap gap-2 text-xs text-slate-700">
                {detectedOriginBoards.map((ob) => (
                  <span
                    key={ob.id}
                    className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 font-semibold tabular-nums"
                  >
                    {ob.name} ({ob.count})
                  </span>
                ))}
              </div>
              <p className="text-[11px] text-slate-600">
                Si ya tienes un tablero con el mismo nombre se reutilizará; de lo contrario, se creará automáticamente.
              </p>
            </div>
          )}

          {/* Merge vs Overwrite (only when not live KronoTask share and single existing board) */}
          {!isKronoShare && targetMode === 'single_board' && boardChoice === 'existing' && (
            <div className="space-y-2.5 pt-4 border-t border-slate-100">
              <label className="text-xs font-bold text-slate-900 block">
                {hasMultipleOriginBoards ? '3.' : '2.'} ¿Cómo manejar lo que ya está en "{selectedBoardName}"?
              </label>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setMode('merge')}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    mode === 'merge'
                      ? 'bg-teal-50/70 border-teal-500'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Juntar con lo que ya está (Recomendado)
                    </span>
                    {mode === 'merge' && <Check className="w-4 h-4 text-teal-700 shrink-0" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    Mantiene las {selectedStats.total} tareas actuales del tablero, agrega los eventos nuevos sin duplicar y actualiza fechas si cambiaron.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('overwrite_synced')}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    mode === 'overwrite_synced'
                      ? 'bg-indigo-50/70 border-indigo-500'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Reescribir solo eventos importados de calendarios
                    </span>
                    {mode === 'overwrite_synced' && <Check className="w-4 h-4 text-indigo-700 shrink-0" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    Reemplaza las {selectedStats.synced} tareas sincronizadas previamente en "{selectedBoardName}" y conserva intactas tus {selectedStats.manual} tareas manuales.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('overwrite_board')}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    mode === 'overwrite_board'
                      ? 'bg-rose-50/80 border-rose-500'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Reescribir todo el tablero
                    </span>
                    {mode === 'overwrite_board' && <Check className="w-4 h-4 text-rose-700 shrink-0" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    Elimina las {selectedStats.total} tareas actuales de "{selectedBoardName}" (incluidas manuales) y deja únicamente los {pending.events.length} eventos de este .ics.
                  </p>
                </button>
              </div>

              {mode === 'overwrite_board' && selectedStats.total > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2 tabular-nums">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Atención: se eliminarán {selectedStats.total} tareas existentes en "{selectedBoardName}" al confirmar esta importación.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Flagged To Do Follow-up Options */}
          {!isKronoShare && (hasFlaggedOrTodoMarkers || flaggedEvents.length > 0) && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyFlaggedFollowUps}
                  onChange={(e) => setOnlyFlaggedFollowUps(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong>Mostrar e importar solo tareas con bandera 🚩</strong> (en seguimiento; oculta las marcadas como completadas ✅).
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPeriodicFollowUp}
                  onChange={(e) => setAutoPeriodicFollowUp(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong>Crear seguimiento periódico automático:</strong> cada 3 días hábiles · 6 tareas de 2 horas por cada 🚩 importada.
                </span>
              </label>
            </div>
          )}

          {/* Recurring feed save toggle for URL */}
          {pending.sourceType === 'url' && pending.url && targetMode === 'single_board' && (
            <label className="pt-3 border-t border-slate-100 flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={saveRecurringFeed}
                onChange={(e) => setSaveRecurringFeed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                Guardar también este enlace .ics para que se actualice automáticamente al sincronizar.
              </span>
            </label>
          )}

          {/* Event Preview */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            {(() => {
              const completedPreviewCount = effectiveEvents.filter((e) => e.status === 'done').length;
              const activePreviewCount = effectiveEvents.length - completedPreviewCount;
              return (
                <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                  <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    {onlyFlaggedFollowUps
                      ? 'Tareas en seguimiento (solo 🚩)'
                      : 'Vista previa de elementos detectados'}
                  </span>
                  <span>
                    {completedPreviewCount > 0
                      ? `${activePreviewCount} activos · ${completedPreviewCount} completados`
                      : `${effectiveEvents.length} en seguimiento`}
                  </span>
                </div>
              );
            })()}

            {previewEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                {onlyFlaggedFollowUps
                  ? 'No hay tareas pendientes con bandera 🚩 en este momento; si te suscribes se importarán en cuanto aparezcan.'
                  : 'No hay elementos activos todavía; si te suscribes recibirás nuevas tareas cuando el creador las agregue.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50">
                {previewEvents.map((ev) => (
                  <div key={ev.externalEventId} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 truncate flex items-center gap-1.5">
                      <span
                        className={`font-semibold ${
                          ev.status === 'done' ? 'line-through text-slate-400' : 'text-slate-800'
                        }`}
                      >
                        {ev.title}
                      </span>
                      {ev.status === 'done' && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          Completada
                        </span>
                      )}
                      {ev.status !== 'done' && ev.tags?.includes('Seguimiento') && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                          {autoPeriodicFollowUp ? 'Seguimiento · 2h · 3d×6' : 'Seguimiento'}
                        </span>
                      )}
                      {ev.originBoardName && (
                        <span className="text-[11px] text-slate-500 ml-1">· {ev.originBoardName}</span>
                      )}
                      {ev.assignee && (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 shrink-0 ml-1"
                          title={`Asignado a: ${ev.assignee}`}
                        >
                          <User className="w-3 h-3 text-slate-400" />
                          <span>{ev.assignee}</span>
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                      {new Date(ev.startDate).toLocaleString('es-ES', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
                {effectiveEvents.length > previewEvents.length && (
                  <div className="px-3 py-1.5 text-[11px] text-slate-500 tabular-nums">
                    + {effectiveEvents.length - previewEvents.length} elementos adicionales
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={targetMode === 'single_board' && boardChoice === 'new' && !newBoardName.trim()}
            className="min-h-[40px] px-4 py-2 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums"
          >
            {isKronoShare
              ? `Conectar en vivo (${effectiveEvents.length})`
              : `Importar (${effectiveEvents.length})`}
          </button>
        </div>
      </form>
    </div>
  );
};
