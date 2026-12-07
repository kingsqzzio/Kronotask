import React, { useEffect, useMemo, useState } from 'react';
import { Board, IcsImportMode, TaskItem } from '../types';
import { ExternalCalendarEvent } from '../services/calendarSync';
import { AlertTriangle, Calendar, Check, FolderPlus, Layers, X } from 'lucide-react';

export interface PendingIcsImport {
  sourceType: 'url' | 'file';
  calendarName: string;
  fileName?: string;
  url?: string;
  feedId: string;
  events: ExternalCalendarEvent[];
  defaultBoardId: string;
  defaultMode?: IcsImportMode;
}

export interface IcsImportConfirmationChoice {
  pending: PendingIcsImport;
  boardChoice: 'existing' | 'new';
  targetBoardId: string;
  newBoardName: string;
  mode: IcsImportMode;
  saveRecurringFeed: boolean;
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
  const [boardChoice, setBoardChoice] = useState<'existing' | 'new'>('existing');
  const [targetBoardId, setTargetBoardId] = useState<string>('');
  const [newBoardName, setNewBoardName] = useState<string>('');
  const [mode, setMode] = useState<IcsImportMode>('merge');
  const [saveRecurringFeed, setSaveRecurringFeed] = useState<boolean>(true);

  useEffect(() => {
    if (!pending) return;
    setBoardChoice('existing');
    setTargetBoardId(pending.defaultBoardId || boards[0]?.id || 'board-teams');
    setNewBoardName(pending.calendarName || 'Calendario Outlook');
    setMode(pending.defaultMode || 'merge');
    setSaveRecurringFeed(pending.sourceType === 'url');
  }, [pending, boards]);

  const boardStats = useMemo(() => {
    const map = new Map<string, { total: number; synced: number; manual: number }>();
    boards.forEach((b) => map.set(b.id, { total: 0, synced: 0, manual: 0 }));
    for (const t of allTasks) {
      const entry = map.get(t.boardId) || { total: 0, synced: 0, manual: 0 };
      entry.total += 1;
      if (t.externalSource) {
        entry.synced += 1;
      } else {
        entry.manual += 1;
      }
      map.set(t.boardId, entry);
    }
    return map;
  }, [boards, allTasks]);

  if (!pending) return null;

  const selectedStats =
    boardChoice === 'new'
      ? { total: 0, synced: 0, manual: 0 }
      : boardStats.get(targetBoardId) || { total: 0, synced: 0, manual: 0 };

  const selectedBoardName =
    boardChoice === 'new'
      ? newBoardName.trim() || 'Nuevo tablero'
      : boards.find((b) => b.id === targetBoardId)?.name || 'Tablero';

  const previewEvents = pending.events.slice(0, 4);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (boardChoice === 'new' && !newBoardName.trim()) return;
    onConfirm({
      pending,
      boardChoice,
      targetBoardId,
      newBoardName: newBoardName.trim() || pending.calendarName || 'Calendario Outlook',
      mode: boardChoice === 'new' ? 'merge' : mode,
      saveRecurringFeed,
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
              Confirmar importación de calendario
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
              <span className="font-semibold text-slate-700">{pending.calendarName}</span>
              <span aria-hidden="true">·</span>
              <span>{pending.events.length} eventos detectados</span>
              <span aria-hidden="true">·</span>
              <span>{pending.sourceType === 'url' ? 'Enlace remoto .ics' : pending.fileName || 'Archivo .ics'}</span>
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
          {/* Step 1: Target Board Selection */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                <span>1. ¿En qué tablero quieres importar estos eventos?</span>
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
                  placeholder="Nombre del nuevo tablero (ej. Outlook Trabajo)"
                  className="w-full min-h-[42px] px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                />
                <p className="text-[11px] text-slate-500">
                  Se creará un tablero nuevo limpio exclusivamente para este calendario.
                </p>
              </div>
            )}
          </div>

          {/* Step 2: Merge vs Overwrite */}
          {boardChoice === 'existing' && (
            <div className="space-y-2.5 pt-4 border-t border-slate-100">
              <label className="text-xs font-bold text-slate-900 block">
                2. ¿Cómo manejar lo que ya está en "{selectedBoardName}"?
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
                    Mantiene las {selectedStats.total} tareas actuales del tablero, agrega los eventos nuevos sin duplicar y actualiza fechas si cambiaron en Outlook.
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

          {/* Recurring feed save toggle for URL */}
          {pending.sourceType === 'url' && pending.url && (
            <label className="pt-3 border-t border-slate-100 flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={saveRecurringFeed}
                onChange={(e) => setSaveRecurringFeed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                Guardar también este enlace para futuras sincronizaciones (08:30 AM diaria y botón Sincronizar en el tablero Teams).
              </span>
            </label>
          )}

          {/* Event Preview */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
              <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Vista previa de eventos detectados
              </span>
              <span>
                {pending.events.length} en rango activo
              </span>
            </div>

            {previewEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No se encontraron eventos próximos en el rango configurado (ayer a +30 días), pero puedes guardar el enlace si deseas sincronizar futuros eventos.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50">
                {previewEvents.map((ev) => (
                  <div key={ev.externalEventId} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                    <span className="font-semibold text-slate-800 truncate">{ev.title}</span>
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
                {pending.events.length > previewEvents.length && (
                  <div className="px-3 py-1.5 text-[11px] text-slate-500 tabular-nums">
                    + {pending.events.length - previewEvents.length} eventos adicionales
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
            disabled={boardChoice === 'new' && !newBoardName.trim()}
            className="min-h-[40px] px-4 py-2 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums"
          >
            Importar al tablero ({pending.events.length})
          </button>
        </div>
      </form>
    </div>
  );
};
