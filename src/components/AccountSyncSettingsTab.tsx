import React, { useEffect, useState } from 'react';
import {
  Board,
  CalendarSyncSettings,
  IcsFeedSource,
  SharedBoardSubscription,
  UserProfile,
} from '../types';
import {
  authorizeGoogleCalendarScope,
  clearGoogleCalendarAccessToken,
  getGoogleCalendarAccessToken,
  getGoogleCalendarConnectedEmail,
} from '../services/firebase';
import { normalizeIcsUrl, resolveTeamsBoardId } from '../services/calendarSync';
import { extractShareIdFromInput } from '../services/sharedBoards';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Link2,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';

interface AccountSyncSettingsTabProps {
  boards: Board[];
  currentUser: UserProfile | null;
  settings: CalendarSyncSettings;
  onChange: (next: CalendarSyncSettings) => void;
  onRunManualSync: (overrideSettings?: CalendarSyncSettings) => Promise<void>;
  isSyncing: boolean;
  syncFeedback?: { message: string; isError?: boolean } | null;
  onImportLocalIcsFile: (content: string, fileName: string, targetBoardId: string) => void;
  onRequestIcsUrlImport?: (url: string, feedName?: string) => Promise<void>;
  onRequestIcsFileImport?: (content: string, fileName: string) => void;
  sharedSubscriptions?: SharedBoardSubscription[];
  onJoinShareByInput?: (shareId: string) => Promise<void>;
  onToggleShareSubscription?: (shareId: string, enabled: boolean) => void;
  onRemoveShareSubscription?: (shareId: string) => void;
  onOpenShareBoardModal?: (boardIdOrMaster: string) => void;
}

export const AccountSyncSettingsTab: React.FC<AccountSyncSettingsTabProps> = ({
  boards,
  currentUser: _currentUser,
  settings,
  onChange,
  onRunManualSync,
  isSyncing,
  syncFeedback,
  onImportLocalIcsFile,
  onRequestIcsUrlImport,
  onRequestIcsFileImport,
  sharedSubscriptions = [],
  onJoinShareByInput,
  onToggleShareSubscription,
  onRemoveShareSubscription,
  onOpenShareBoardModal,
}) => {
  const defaultTeamsBoardId = resolveTeamsBoardId(boards);
  const [joinShareInput, setJoinShareInput] = useState('');
  const [joiningShare, setJoiningShare] = useState(false);
  const [joinShareMsg, setJoinShareMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  // Google Calendar session state (in memory only)
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleHasMemoryToken, setGoogleHasMemoryToken] = useState<boolean>(() =>
    Boolean(getGoogleCalendarAccessToken())
  );
  const [googleStatusMsg, setGoogleStatusMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  // ICS new feed form
  const [newFeedName, setNewFeedName] = useState('');
  const [newFeedUrl, setNewFeedUrl] = useState('');
  const [newFeedBoardId, setNewFeedBoardId] = useState(defaultTeamsBoardId);
  const [icsLoading, setIcsLoading] = useState(false);
  const [icsMsg, setIcsMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    setGoogleHasMemoryToken(Boolean(getGoogleCalendarAccessToken()));
  }, []);

  const handleToggleMaster = (enabled: boolean) => {
    onChange({
      ...settings,
      masterEnabled: enabled,
    });
  };

  const handleConnectGoogle = async () => {
    setGoogleLoading(true);
    setGoogleStatusMsg(null);
    try {
      const res = await authorizeGoogleCalendarScope();
      setGoogleHasMemoryToken(true);
      onChange({
        ...settings,
        google: {
          ...settings.google,
          enabled: true,
          accountEmail: res.email || getGoogleCalendarConnectedEmail() || settings.google.accountEmail,
        },
      });
      setGoogleStatusMsg({
        text: `Google Calendar autorizado (${res.email || 'cuenta activa'}). Token resguardado solo en memoria.`,
      });
    } catch (err: any) {
      setGoogleStatusMsg({
        text: err?.message || 'No se pudo autorizar Google Calendar.',
        isError: true,
      });
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleDisconnectGoogle = () => {
    clearGoogleCalendarAccessToken();
    setGoogleHasMemoryToken(false);
    onChange({
      ...settings,
      google: {
        ...settings.google,
        enabled: false,
        accountEmail: undefined,
      },
    });
    setGoogleStatusMsg({ text: 'Sesión de Google Calendar cerrada en memoria.' });
  };

  const handleAddIcsFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    setIcsMsg(null);
    const normalizedUrl = normalizeIcsUrl(newFeedUrl);
    if (!normalizedUrl) return;
    try {
      const u = new URL(normalizedUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        setIcsMsg({
          text: 'Solo se permiten enlaces http://, https:// o webcal://.',
          isError: true,
        });
        return;
      }
    } catch {
      setIcsMsg({ text: 'Ingresa una URL válida de calendario .ics.', isError: true });
      return;
    }

    if (onRequestIcsUrlImport) {
      setIcsLoading(true);
      try {
        await onRequestIcsUrlImport(normalizedUrl, newFeedName.trim() || undefined);
        setNewFeedName('');
        setNewFeedUrl('');
      } catch (err: any) {
        setIcsMsg({
          text:
            err?.message ||
            'No se pudo leer el enlace .ics. Si el enlace requiere iniciar sesión en Outlook, descarga el archivo .ics desde el correo y usa "Subir archivo .ics descargado".',
          isError: true,
        });
      } finally {
        setIcsLoading(false);
      }
      return;
    }

    const feed: IcsFeedSource = {
      id: `ics-${Date.now()}`,
      name: newFeedName.trim() || 'Calendario ICS',
      url: normalizedUrl,
      boardId: newFeedBoardId || defaultTeamsBoardId,
      enabled: true,
      importMode: 'merge',
    };

    onChange({
      ...settings,
      ics: {
        ...settings.ics,
        enabled: true,
        feeds: [...settings.ics.feeds, feed],
      },
    });
    setNewFeedName('');
    setNewFeedUrl('');
    setIcsMsg({ text: `Feed "${feed.name}" añadido. Pulsa Sincronizar ahora para importar.` });
  };

  const handleLocalIcsUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIcsMsg(null);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '');
      if (content) {
        if (onRequestIcsFileImport) {
          onRequestIcsFileImport(content, file.name);
        } else {
          onImportLocalIcsFile(content, file.name, newFeedBoardId || defaultTeamsBoardId);
          setIcsMsg({ text: `Archivo "${file.name}" importado al tablero seleccionado.` });
        }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const anyConnectorEnabled =
    settings.masterEnabled && (settings.google.enabled || settings.ics.enabled);

  const formatSyncTimestamp = (iso?: string) => {
    if (!iso) return 'Sin registros';
    try {
      const d = new Date(iso);
      return d.toLocaleString('es-ES', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const handleJoinShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onJoinShareByInput) return;
    const shareId = extractShareIdFromInput(joinShareInput);
    if (!shareId) {
      setJoinShareMsg({
        text: 'Pega un enlace ?share=... o código sh-... válido de Taskings.',
        isError: true,
      });
      return;
    }
    setJoiningShare(true);
    setJoinShareMsg(null);
    try {
      await onJoinShareByInput(shareId);
      setJoinShareInput('');
    } catch (err: any) {
      setJoinShareMsg({
        text: err?.message || 'No se encontró ese tablero compartido.',
        isError: true,
      });
    } finally {
      setJoiningShare(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Live Taskings Shared Boards Section */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-600 shrink-0" />
              <h4 className="text-sm font-bold text-slate-900">
                Tableros compartidos en vivo (Taskings)
              </h4>
            </div>
            <p className="text-xs text-slate-500">
              Conecta tableros o Master de otras personas en tiempo real, o comparte los tuyos. Completar tareas afecta solo tu tablero local.
            </p>
          </div>

          {onOpenShareBoardModal && (
            <button
              type="button"
              onClick={() => onOpenShareBoardModal('master')}
              className="min-h-[40px] px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Compartir mi tablero</span>
            </button>
          )}
        </div>

        {onJoinShareByInput && (
          <form onSubmit={handleJoinShareSubmit} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={joinShareInput}
              onChange={(e) => setJoinShareInput(e.target.value)}
              placeholder="Pega enlace compartido https://.../?share=sh-... o código sh-..."
              className="flex-1 min-h-[40px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden"
            />
            <button
              type="submit"
              disabled={!joinShareInput.trim() || joiningShare}
              className="min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{joiningShare ? 'Abriendo...' : 'Unirse al tablero'}</span>
            </button>
          </form>
        )}

        {joinShareMsg && (
          <div
            className={`p-2.5 rounded-xl text-xs font-semibold ${
              joinShareMsg.isError
                ? 'bg-rose-50 text-rose-800 border border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            }`}
          >
            {joinShareMsg.text}
          </div>
        )}

        {sharedSubscriptions.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {sharedSubscriptions.map((sub) => {
              const destName =
                sub.targetMode === 'per_origin_board'
                  ? 'Separado por tablero origen'
                  : boards.find((b) => b.id === sub.targetBoardId)?.name || 'Tablero destino';
              return (
                <div
                  key={sub.shareId}
                  className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{sub.title}</div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                      <span>{sub.ownerName || 'Taskings'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{sub.permission === 'edit' ? 'Edición compartida' : 'Solo ver'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{destName}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onToggleShareSubscription && (
                      <button
                        type="button"
                        onClick={() => onToggleShareSubscription(sub.shareId, !sub.enabled)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          sub.enabled
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {sub.enabled ? 'En vivo' : 'Pausado'}
                      </button>
                    )}
                    {onRemoveShareSubscription && (
                      <button
                        type="button"
                        onClick={() => onRemoveShareSubscription(sub.shareId)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                        title="Desvincular tablero compartido"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Master Opt-In Gate Card */}
      <div
        className={`p-4 rounded-2xl border transition-colors ${
          settings.masterEnabled
            ? 'bg-blue-50/60 border-blue-200'
            : 'bg-slate-50 border-slate-200'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <RefreshCw
                className={`w-4 h-4 shrink-0 ${
                  settings.masterEnabled ? 'text-blue-600' : 'text-slate-400'
                }`}
              />
              <h3 className="text-sm font-bold text-slate-900">
                Sincronización con otras cuentas
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {settings.masterEnabled
                ? 'Habilitada · Los conectores encendidos se actualizan diariamente a las 08:30 AM, al volver a abrir la app y cuando sincronices manualmente.'
                : 'Apagada por defecto · Ni Google Calendar ni tus calendarios .ics ejecutarán consultas hasta que actives este interruptor y enciendas cada conector.'}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.masterEnabled}
            onClick={() => handleToggleMaster(!settings.masterEnabled)}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
              settings.masterEnabled ? 'bg-blue-600' : 'bg-slate-300'
            }`}
            title={
              settings.masterEnabled
                ? 'Desactivar sincronización con otras cuentas'
                : 'Activar sincronización con otras cuentas'
            }
          >
            <span
              className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition duration-200 ease-in-out ${
                settings.masterEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Schedule & Manual Run Summary */}
        <div className="mt-3 pt-3 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              Automática: 08:30 AM diaria
            </span>
            <span>·</span>
            <span>Última sync: {formatSyncTimestamp(settings.lastManualSyncAt)}</span>
            {settings.lastSyncSummary && (
              <>
                <span>·</span>
                <span className="font-semibold text-slate-700">{settings.lastSyncSummary}</span>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={!anyConnectorEnabled || isSyncing}
            onClick={() => onRunManualSync()}
            className="min-h-[40px] px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar ahora'}</span>
          </button>
        </div>

        {syncFeedback?.message && (
          <div
            className={`mt-2.5 p-2.5 rounded-xl text-xs font-semibold flex items-start gap-2 ${
              syncFeedback.isError
                ? 'bg-rose-50 text-rose-800 border border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            }`}
          >
            {syncFeedback.isError ? (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            )}
            <span>{syncFeedback.message}</span>
          </div>
        )}

        {(settings.dismissedEventIds?.length || 0) > 0 && (
          <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Eventos descartados recordados: <strong className="text-slate-800">{settings.dismissedEventIds!.length}</strong> (no reaparecerán al sincronizar)
            </span>
            <button
              type="button"
              onClick={() => onChange({ ...settings, dismissedEventIds: [] })}
              className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg font-semibold text-slate-700 cursor-pointer transition-colors"
            >
              Permitir reimportarlos
            </button>
          </div>
        )}
      </div>

      {/* Connector Cards Container (locked visually when master switch is OFF) */}
      <div
        className={`space-y-4 transition-opacity ${
          settings.masterEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none select-none'
        }`}
      >
        {/* CARD 1: FEEDS / ARCHIVOS .ICS (OUTLOOK / TEAMS / INTERNET) */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-teal-600 shrink-0" />
                <h4 className="text-sm font-bold text-slate-900">
                  Calendarios .ics (Outlook, Teams o Archivo)
                </h4>
              </div>
              <p className="text-xs text-slate-500">
                Pega el enlace enviado a tu correo (&ldquo;agregar un calendario de Internet&rdquo;, admite <code className="font-mono">webcal://</code> y <code className="font-mono">https://</code>) o sube un archivo <code className="font-mono">.ics</code>. Al importar, te preguntaremos el tablero y si juntar o reescribir.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.ics.enabled}
              onClick={() =>
                onChange({
                  ...settings,
                  ics: {
                    ...settings.ics,
                    enabled: !settings.ics.enabled,
                  },
                })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                settings.ics.enabled ? 'bg-teal-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-200 ${
                  settings.ics.enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {settings.ics.enabled && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <form onSubmit={handleAddIcsFeed} className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newFeedName}
                    onChange={(e) => setNewFeedName(e.target.value)}
                    placeholder="Nombre (ej. Outlook Trabajo)"
                    className="min-h-[40px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden"
                  />
                  <input
                    type="text"
                    value={newFeedUrl}
                    onChange={(e) => setNewFeedUrl(e.target.value)}
                    placeholder="https://... o webcal://.../calendar.ics"
                    className="sm:col-span-2 min-h-[40px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!onRequestIcsUrlImport && (
                    <select
                      value={newFeedBoardId}
                      onChange={(e) => setNewFeedBoardId(e.target.value)}
                      className="min-h-[44px] px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl"
                    >
                      {boards.map((b) => (
                        <option key={b.id} value={b.id}>
                          Tablero: {b.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="submit"
                    disabled={!newFeedUrl.trim() || icsLoading}
                    className="min-h-[44px] px-3.5 py-2 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{icsLoading ? 'Validando URL...' : 'Conectar URL .ics'}</span>
                  </button>

                  <label className="min-h-[44px] px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Subir archivo .ics descargado</span>
                    <input
                      type="file"
                      accept=".ics,text/calendar"
                      onChange={handleLocalIcsUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </form>

              {icsMsg && (
                <div
                  className={`p-2.5 rounded-xl text-xs font-semibold ${
                    icsMsg.isError
                      ? 'bg-rose-50 text-rose-800 border border-rose-200'
                      : 'bg-teal-50 text-teal-800 border border-teal-200'
                  }`}
                >
                  {icsMsg.text}
                </div>
              )}

              {settings.ics.feeds.length > 0 && (
                <div className="space-y-1.5">
                  {settings.ics.feeds.map((feed) => {
                    const boardName = boards.find((b) => b.id === feed.boardId)?.name || 'Teams';
                    const isOverwriteMode =
                      feed.importMode === 'overwrite_synced' || feed.importMode === 'overwrite_board';
                    return (
                      <div
                        key={feed.id}
                        className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-800 truncate">
                            {feed.name} · <span className="text-slate-500 font-medium">{boardName}</span>
                          </div>
                          {feed.url && (
                            <p className="text-[11px] text-slate-500 truncate">{feed.url}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...settings,
                                ics: {
                                  ...settings.ics,
                                  feeds: settings.ics.feeds.map((f) =>
                                    f.id === feed.id
                                      ? {
                                          ...f,
                                          onlyFlaggedFollowUps: !f.onlyFlaggedFollowUps,
                                        }
                                      : f
                                  ),
                                },
                              })
                            }
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                              feed.onlyFlaggedFollowUps
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                            title="Leer solo tareas con bandera 🚩 (en seguimiento)"
                          >
                            {feed.onlyFlaggedFollowUps ? 'Solo 🚩' : 'Todo el .ics'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...settings,
                                ics: {
                                  ...settings.ics,
                                  feeds: settings.ics.feeds.map((f) =>
                                    f.id === feed.id
                                      ? {
                                          ...f,
                                          autoPeriodicFollowUp: !f.autoPeriodicFollowUp,
                                        }
                                      : f
                                  ),
                                },
                              })
                            }
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                              feed.autoPeriodicFollowUp
                                ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                            title="Convertir nuevas tareas 🚩 en serie periódica cada 3 días hábiles (6 tareas)"
                          >
                            {feed.autoPeriodicFollowUp ? 'Periódica 3d×6' : 'Única'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...settings,
                                ics: {
                                  ...settings.ics,
                                  feeds: settings.ics.feeds.map((f) =>
                                    f.id === feed.id
                                      ? {
                                          ...f,
                                          importMode: isOverwriteMode ? 'merge' : 'overwrite_synced',
                                        }
                                      : f
                                  ),
                                },
                              })
                            }
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title="Cambiar entre Juntar o Reescribir eventos sincronizados en cada actualización"
                          >
                            {isOverwriteMode ? 'Reescribir' : 'Juntar'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...settings,
                                ics: {
                                  ...settings.ics,
                                  feeds: settings.ics.feeds.map((f) =>
                                    f.id === feed.id ? { ...f, enabled: !f.enabled } : f
                                  ),
                                },
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                              feed.enabled
                                ? 'bg-teal-100 text-teal-800'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {feed.enabled ? 'Activo' : 'Pausado'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...settings,
                                ics: {
                                  ...settings.ics,
                                  feeds: settings.ics.feeds.filter((f) => f.id !== feed.id),
                                },
                              })
                            }
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                            title="Eliminar feed .ics"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* CARD 2: GOOGLE CALENDAR (1P WORKSPACE OAUTH) */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
                <h4 className="text-sm font-bold text-slate-900">Google Calendar</h4>
                {googleHasMemoryToken && (
                  <span className="text-[11px] font-semibold text-emerald-700">
                    · Autorizado en sesión ({settings.google.accountEmail || 'Google'})
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Lee tus eventos de Google Calendar (solo lectura) manteniendo el token en memoria sin almacenarlo en el navegador.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.google.enabled}
              onClick={() =>
                onChange({
                  ...settings,
                  google: {
                    ...settings.google,
                    enabled: !settings.google.enabled,
                  },
                })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                settings.google.enabled ? 'bg-blue-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-200 ${
                  settings.google.enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {settings.google.enabled && (
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                <div className="flex-1">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Tablero destino para Google Calendar
                  </label>
                  <select
                    value={settings.google.boardId || defaultTeamsBoardId}
                    onChange={(e) =>
                      onChange({
                        ...settings,
                        google: { ...settings.google, boardId: e.target.value },
                      })
                    }
                    className="w-full min-h-[44px] px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  >
                    {boards.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={googleLoading}
                  onClick={handleConnectGoogle}
                  className="min-h-[44px] px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>
                    {googleLoading
                      ? 'Autorizando...'
                      : googleHasMemoryToken
                      ? 'Reautorizar Google Calendar'
                      : 'Conectar Google Calendar'}
                  </span>
                </button>

                {googleHasMemoryToken && (
                  <button
                    type="button"
                    onClick={handleDisconnectGoogle}
                    className="min-h-[44px] px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer shrink-0"
                  >
                    Revocar sesión
                  </button>
                )}
              </div>

              {googleStatusMsg && (
                <div
                  className={`p-2.5 rounded-xl text-xs font-semibold ${
                    googleStatusMsg.isError
                      ? 'bg-rose-50 text-rose-800 border border-rose-200'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {googleStatusMsg.text}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
