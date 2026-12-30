import React, { useEffect, useMemo, useState } from 'react';
import {
  Board,
  SharedBoardConfig,
  SharedBoardPermission,
  TaskItem,
  UserProfile,
} from '../types';
import {
  buildShareLinks,
  extractShareIdFromInput,
  filterTasksForSharedConfig,
  normalizeAllowedEditorEmails,
} from '../services/sharedBoards';
import { exportTasksToIcs, triggerIcsDownload } from '../utils/icsParser';
import {
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  Link2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';

interface ShareBoardModalProps {
  isOpen: boolean;
  initialScopeOrBoardId: string; // 'master' or boardId
  boards: Board[];
  allTasks: TaskItem[];
  sharedBoards: SharedBoardConfig[];
  currentUser: UserProfile | null;
  onClose: () => void;
  onCreateOrActivateShare: (params: {
    scope: 'board' | 'master';
    sourceBoardId: string;
    sourceBoardName: string;
    permission: SharedBoardPermission;
    allowedEditorEmails?: string[];
  }) => Promise<SharedBoardConfig>;
  onUpdateSharePermission: (
    shareId: string,
    permission: SharedBoardPermission,
    allowedEditorEmails?: string[]
  ) => Promise<void>;
  onRegenerateFeedToken: (shareId: string) => Promise<void>;
  onRevokeShare: (shareId: string) => Promise<void>;
  onJoinShareByInput: (shareId: string) => Promise<void>;
  onOpenFullBackupExport?: () => void;
}

export const ShareBoardModal: React.FC<ShareBoardModalProps> = ({
  isOpen,
  initialScopeOrBoardId,
  boards,
  allTasks,
  sharedBoards,
  currentUser,
  onClose,
  onCreateOrActivateShare,
  onUpdateSharePermission,
  onRegenerateFeedToken,
  onRevokeShare,
  onJoinShareByInput,
  onOpenFullBackupExport,
}) => {
  const [selectedSource, setSelectedSource] = useState<string>(initialScopeOrBoardId || 'master');
  const [permission, setPermission] = useState<SharedBoardPermission>('view');
  const [allowedEditorEmails, setAllowedEditorEmails] = useState<string[]>([]);
  const [editorEmailInput, setEditorEmailInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const [copiedField, setCopiedField] = useState<'krono' | 'ics' | null>(null);
  const [joinInput, setJoinInput] = useState('');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedSource(initialScopeOrBoardId || 'master');
    setFeedback(null);
    setCopiedField(null);
  }, [isOpen, initialScopeOrBoardId]);

  const currentScope: 'board' | 'master' = selectedSource === 'master' ? 'master' : 'board';
  const targetBoard = useMemo(
    () => (currentScope === 'board' ? boards.find((b) => b.id === selectedSource) || boards[0] : undefined),
    [currentScope, boards, selectedSource]
  );

  const activeShare = useMemo(() => {
    if (currentScope === 'master') {
      return sharedBoards.find((s) => s.scope === 'master' && s.active);
    }
    const bId = targetBoard?.id || selectedSource;
    return sharedBoards.find((s) => s.scope === 'board' && s.sourceBoardId === bId && s.active);
  }, [sharedBoards, currentScope, targetBoard, selectedSource]);

  useEffect(() => {
    if (activeShare) {
      setPermission(activeShare.permission);
      setAllowedEditorEmails(normalizeAllowedEditorEmails(activeShare.allowedEditorEmails));
    } else {
      setAllowedEditorEmails([]);
    }
    setEditorEmailInput('');
  }, [activeShare?.shareId, activeShare?.permission, activeShare?.allowedEditorEmails]);

  const pendingShareTasks = useMemo(() => {
    const tempCfg: SharedBoardConfig = activeShare || {
      shareId: 'preview',
      ownerKey: currentUser?.email || currentUser?.uid || 'owner',
      ownerName: currentUser?.displayName || 'Tú',
      scope: currentScope,
      sourceBoardId: currentScope === 'master' ? 'master' : targetBoard?.id || 'board-work',
      sourceBoardName: currentScope === 'master' ? 'Tablero Master' : targetBoard?.name || 'Tablero',
      permission,
      feedToken: 'preview',
      active: true,
      createdAt: '',
      updatedAt: '',
    };
    return filterTasksForSharedConfig(tempCfg, allTasks, boards, tempCfg.ownerKey);
  }, [activeShare, currentScope, targetBoard, permission, allTasks, boards, currentUser]);

  if (!isOpen) return null;

  const links = activeShare ? buildShareLinks(activeShare.shareId, activeShare.feedToken) : null;

  const handleCopy = async (kind: 'krono' | 'ics', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(kind);
      setTimeout(() => setCopiedField(null), 2200);
    } catch {
      setFeedback({ text: 'No se pudo copiar automáticamente; selecciona y copia el texto.', isError: true });
    }
  };

  const handleActivateShare = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onCreateOrActivateShare({
        scope: currentScope,
        sourceBoardId: currentScope === 'master' ? 'master' : targetBoard?.id || 'board-work',
        sourceBoardName:
          currentScope === 'master' ? 'Tablero Master' : targetBoard?.name || 'Tablero',
        permission,
        allowedEditorEmails,
      });
      setFeedback({
        text: 'Enlace en vivo y feed .ics activados. Cualquier cambio futuro en tus tareas pendientes se reflejará automáticamente.',
      });
    } catch (err: any) {
      setFeedback({
        text: err?.message || 'No se pudo activar el tablero compartido.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleChangePermission = async (nextPerm: SharedBoardPermission) => {
    setPermission(nextPerm);
    if (!activeShare) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateSharePermission(activeShare.shareId, nextPerm, allowedEditorEmails);
      setFeedback({
        text:
          nextPerm === 'edit'
            ? allowedEditorEmails.length > 0
              ? 'Permiso actualizado a Edición compartida para los correos autorizados.'
              : 'Edición compartida activada. Agrega los correos autorizados para permitir cambios.'
            : 'Permiso actualizado a Solo ver.',
      });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Error al actualizar permisos.', isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleAddEditorEmail = async () => {
    const parsed = normalizeAllowedEditorEmails(editorEmailInput);
    if (parsed.length === 0) {
      setFeedback({ text: 'Ingresa un correo válido para autorizar edición.', isError: true });
      return;
    }
    const nextList = normalizeAllowedEditorEmails([...allowedEditorEmails, ...parsed]);
    setAllowedEditorEmails(nextList);
    setEditorEmailInput('');
    if (!activeShare) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateSharePermission(activeShare.shareId, permission, nextList);
      setFeedback({ text: 'Lista de editores autorizados actualizada.' });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Error al guardar editores autorizados.', isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEditorEmail = async (emailToRemove: string) => {
    const nextList = allowedEditorEmails.filter((email) => email !== emailToRemove);
    setAllowedEditorEmails(nextList);
    if (!activeShare) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateSharePermission(activeShare.shareId, permission, nextList);
      setFeedback({ text: `Se quitó permiso de edición a ${emailToRemove}.` });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Error al actualizar editores autorizados.', isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadActiveIcs = () => {
    const sourceTasks = allTasks.filter((t) => {
      if (t.status === 'done') return false;
      if (currentScope === 'master') {
        const b = boards.find((board) => board.id === t.boardId);
        return !b || b.includeInMaster !== false;
      }
      return (t.boardId || 'board-work') === (targetBoard?.id || selectedSource);
    });
    const sourceBoards =
      currentScope === 'master'
        ? boards.filter((b) => b.includeInMaster !== false)
        : targetBoard
        ? [targetBoard]
        : [];
    const calName =
      currentScope === 'master'
        ? 'Taskings · Tablero Master'
        : `Taskings · ${targetBoard?.name || 'Tablero'}`;
    const ics = exportTasksToIcs(sourceTasks, {
      calendarName: calName,
      includeCompleted: false,
      scope: currentScope,
      boards: sourceBoards,
    });
    const slug = (currentScope === 'master' ? 'master' : targetBoard?.name || 'tablero')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const fileName = `taskings-${slug}-activas.ics`;
    triggerIcsDownload(ics, fileName)
      .then((res) => {
        if (res.success) {
          setFeedback({
            text:
              res.method === 'android-downloads'
                ? `Archivo guardado en Descargas: ${res.fileName}`
                : `Archivo exportado: ${res.fileName}`,
            isError: false,
          });
        }
      })
      .catch((err: any) => {
        setFeedback({
          text: err?.message || 'No se pudo exportar el archivo .ics.',
          isError: true,
        });
      });
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const extracted = extractShareIdFromInput(joinInput);
    if (!extracted) {
      setFeedback({
        text: 'Ingresa un enlace en vivo de Taskings (?share=...) o un código sh-...',
        isError: true,
      });
      return;
    }
    setJoining(true);
    setFeedback(null);
    try {
      await onJoinShareByInput(extracted);
      setJoinInput('');
      onClose();
    } catch (err: any) {
      setFeedback({
        text: err?.message || 'No se encontró ese tablero compartido o fue desactivado.',
        isError: true,
      });
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-900/55 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-xl w-full overflow-hidden my-auto flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Share2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Compartir Tablero o Master</span>
            </h3>
            <p className="text-xs text-slate-500">
              Comparte en vivo por enlace Taskings o feed <code className="font-mono">.ics</code> con actualización automática.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer shrink-0"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Scope Selector */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-900 block">
              1. ¿Qué deseas compartir?
            </label>
            <select
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            >
              <option value="master">
                ⭐ Tablero Master (Consolida los tableros incluidos)
              </option>
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  Tablero: {b.name}
                </option>
              ))}
            </select>

            <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span className="font-semibold text-slate-800">
                {pendingShareTasks.length} tareas pendientes y activas
              </span>
              <span aria-hidden="true">·</span>
              <span>Las completadas no se envían al compartir tablero</span>
            </div>
          </div>

          {/* Permission Selector */}
          <div className="space-y-2 pt-3 border-t border-slate-100">
            <label className="text-xs font-bold text-slate-900 block">
              2. Permisos para quien importe este enlace Taskings
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleChangePermission('view')}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  permission === 'view'
                    ? 'bg-blue-50/70 border-blue-500'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-blue-600" />
                    Solo ver
                  </span>
                  {permission === 'view' && <Check className="w-4 h-4 text-blue-600" />}
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Recibe tus cambios en tiempo real. Puede completar tareas en su propio tablero sin alterar el tuyo.
                </p>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => handleChangePermission('edit')}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  permission === 'edit'
                    ? 'bg-teal-50/70 border-teal-500'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Edit3 className="w-3.5 h-3.5 text-teal-600" />
                    Permitir editar
                  </span>
                  {permission === 'edit' && <Check className="w-4 h-4 text-teal-600" />}
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Puede editar títulos, fechas o crear tareas compartidas. Marcar como completada sigue siendo personal.
                </p>
              </button>
            </div>

            {permission === 'edit' && (
              <div className="p-3 rounded-xl bg-teal-50/50 border border-teal-200 space-y-2.5">
                <label className="text-[11px] font-bold text-slate-900 block">
                  Correos autorizados para editar (obligatorio para escribir en el tablero)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="email"
                    value={editorEmailInput}
                    onChange={(e) => setEditorEmailInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddEditorEmail();
                      }
                    }}
                    placeholder="colaborador@empresa.com"
                    className="flex-1 min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                  />
                  <button
                    type="button"
                    disabled={busy || !editorEmailInput.trim()}
                    onClick={handleAddEditorEmail}
                    className="min-h-[38px] px-3 py-1.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer shrink-0"
                  >
                    Agregar
                  </button>
                </div>
                {allowedEditorEmails.length === 0 ? (
                  <p className="text-[11px] text-teal-900/80">
                    Por seguridad, nadie excepto tú puede modificar tareas hasta que agregues su correo verificado.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {allowedEditorEmails.map((email) => (
                      <div
                        key={email}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border border-teal-100 rounded-lg text-[11px] text-slate-800"
                      >
                        <span className="truncate font-mono">{email}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRemoveEditorEmail(email)}
                          className="text-rose-600 hover:text-rose-800 p-0.5 cursor-pointer shrink-0"
                          aria-label={`Quitar ${email}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <span>
                Regla de estado personal: cuando otra persona marca como completada una tarea compartida, afecta únicamente su calendario local, nunca tu tablero.
              </span>
            </div>
          </div>

          {/* Active Share Links OR Activate Button */}
          {!activeShare ? (
            <div className="pt-2 space-y-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleActivateShare}
                className="w-full min-h-[44px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
                <span>{busy ? 'Activando enlace en vivo...' : 'Generar Enlace en Vivo y Feed .ics'}</span>
              </button>
            </div>
          ) : (
            <div className="p-4 rounded-2xl border border-blue-200 bg-blue-50/40 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-blue-600" />
                  <span>Compartido activo · {activeShare.sourceBoardName}</span>
                </div>
                <span className="text-[11px] font-semibold text-blue-700 tabular-nums">
                  {activeShare.permission === 'edit' ? 'Edición compartida' : 'Solo ver'}
                </span>
              </div>

              {/* Taskings Live Link */}
              {links && (
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-700 block">
                    Enlace en vivo Taskings (tiempo real + permisos):
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={links.kronoShareUrl}
                      onClick={(e) => (e.target as HTMLInputElement).select()}
                      className="flex-1 min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopy('krono', links.kronoShareUrl)}
                      className="min-h-[40px] px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedField === 'krono' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedField === 'krono' ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* ICS Live Feed Link */}
              {links && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-bold text-slate-700 block">
                      URL Feed <code className="font-mono">.ics</code> (Google Calendar, Outlook, Apple o Taskings):
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRegenerateFeedToken(activeShare.shareId)}
                      className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                      title="Generar nuevo token privado para este feed .ics"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Rotar token</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={links.icsFeedUrl}
                      onClick={(e) => (e.target as HTMLInputElement).select()}
                      className="flex-1 min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopy('ics', links.icsFeedUrl)}
                      className="min-h-[40px] px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedField === 'ics' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedField === 'ics' ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleDownloadActiveIcs}
                  className="min-h-[40px] px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-teal-600" />
                  <span>Descargar .ics (activas)</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onRevokeShare(activeShare.shareId);
                      setFeedback({ text: 'Enlace compartido revocado correctamente.' });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="min-h-[40px] px-3 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Revocar enlace</span>
                </button>
              </div>
            </div>
          )}

          {/* Quick download .ics even without live sharing */}
          {!activeShare && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleDownloadActiveIcs}
                className="min-h-[40px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-teal-600" />
                <span>Solo descargar .ics (pendientes)</span>
              </button>

              {onOpenFullBackupExport && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFullBackupExport();
                  }}
                  className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  ¿Quieres exportar respaldo completo .ics (incl. completadas)?
                </button>
              )}
            </div>
          )}

          {/* Join another person's shared board */}
          <form onSubmit={handleJoinSubmit} className="pt-4 border-t border-slate-200 space-y-2">
            <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>¿Te compartieron un enlace o código Taskings?</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
                placeholder="Pega enlace https://.../?share=sh-... o código sh-..."
                className="flex-1 min-h-[42px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={!joinInput.trim() || joining}
                className="min-h-[42px] px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer shrink-0"
              >
                {joining ? 'Abriendo...' : 'Abrir tablero'}
              </button>
            </div>
          </form>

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
        </div>
      </div>
    </div>
  );
};
