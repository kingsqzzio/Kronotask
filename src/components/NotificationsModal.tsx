import React, { useMemo, useState } from 'react';
import {
  InAppNotification,
  buildQuadrantBriefing,
  getNextScheduledBriefingDates,
  sendPushNotification,
} from '../services/notifications';
import {
  NotificationPeriodicity,
  NotificationScheduleConfig,
  QuadrantConfig,
  TaskItem,
} from '../types';
import {
  Bell,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Info,
  X,
  Trash2,
  Clock,
  CalendarClock,
  SlidersHorizontal,
  Send,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: InAppNotification[];
  onDismiss: (id: string) => void;
  onClearAll: () => void;
  onSelectTask: (taskId: string) => void;
  scheduleConfig: NotificationScheduleConfig;
  onUpdateScheduleConfig: (next: NotificationScheduleConfig) => void;
  tasks: TaskItem[];
  quadrantConfig: QuadrantConfig;
  onAddInAppNotification?: (notif: InAppNotification) => void;
}

const WEEK_DAYS = [
  { value: 1, label: 'Lun' },
  { value: 2, label: 'Mar' },
  { value: 3, label: 'Mié' },
  { value: 4, label: 'Jue' },
  { value: 5, label: 'Vie' },
  { value: 6, label: 'Sáb' },
  { value: 0, label: 'Dom' },
];

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  onClose,
  notifications,
  onDismiss,
  onClearAll,
  onSelectTask,
  scheduleConfig,
  onUpdateScheduleConfig,
  tasks,
  quadrantConfig,
  onAddInAppNotification,
}) => {
  const [isConfigExpanded, setIsConfigExpanded] = useState(true);
  const [testSentFeedback, setTestSentFeedback] = useState(false);

  const previewBriefing = useMemo(
    () => buildQuadrantBriefing(tasks, quadrantConfig, Date.now()),
    [tasks, quadrantConfig, isOpen]
  );

  const nextFireLabel = useMemo(() => {
    const nextDates = getNextScheduledBriefingDates(scheduleConfig, Date.now(), 1);
    if (nextDates.length === 0) return 'Desactivado';
    const d = nextDates[0];
    return d.toLocaleDateString('es-ES', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }) + ` · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }, [scheduleConfig, isOpen]);

  if (!isOpen) return null;

  const updateField = <K extends keyof NotificationScheduleConfig>(
    key: K,
    value: NotificationScheduleConfig[K]
  ) => {
    onUpdateScheduleConfig({
      ...scheduleConfig,
      [key]: value,
    });
  };

  const handleTestNow = async () => {
    await sendPushNotification(previewBriefing.title, {
      body: previewBriefing.shortBody,
      largeBody: previewBriefing.largeBody,
      summaryText: previewBriefing.summaryText,
    });
    if (onAddInAppNotification) {
      onAddInAppNotification({
        id: `test-briefing-${Date.now()}`,
        title: previewBriefing.title,
        body: previewBriefing.largeBody,
        type: previewBriefing.q1Tasks.length > 0 ? 'warning' : 'info',
        timestamp: new Date().toISOString(),
      });
    }
    setTestSentFeedback(true);
    setTimeout(() => setTestSentFeedback(false), 2500);
  };

  const periodicityOptions: { id: NotificationPeriodicity; label: string }[] = [
    { id: 'daily', label: 'Diaria' },
    { id: 'weekdays', label: 'Lun - Vie' },
    { id: 'weekly', label: 'Semanal' },
    { id: 'every_x_days', label: 'Cada X días' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-100 bg-slate-50/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Centro de Notificaciones</h2>
              <p className="text-xs text-slate-500">
                {notifications.length} avisos · Próximo resumen: {nextFireLabel}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {notifications.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="text-xs font-semibold text-rose-600 hover:text-rose-800 px-2 py-1 rounded-lg hover:bg-rose-50 cursor-pointer flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpiar
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {/* Periodicidad & Hora Config Card */}
          <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 overflow-hidden">
            <button
              type="button"
              onClick={() => setIsConfigExpanded((v) => !v)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-indigo-50/80 hover:bg-indigo-100/60 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                <span className="text-xs font-bold text-slate-900">
                  Periodicidad de Resumen (Q1 + Q2 compacto)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    scheduleConfig.enabled
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {scheduleConfig.enabled ? `${scheduleConfig.time}` : 'Apagado'}
                </span>
                {isConfigExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                )}
              </div>
            </button>

            {isConfigExpanded && (
              <div className="p-3.5 space-y-3 border-t border-indigo-100 bg-white">
                {/* Enable toggle + Time */}
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={scheduleConfig.enabled}
                      onChange={(e) => updateField('enabled', e.target.checked)}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-slate-800">
                      Activar notificación programada
                    </span>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="text-[11px] font-semibold text-slate-600">Hora:</span>
                    <input
                      type="time"
                      value={scheduleConfig.time}
                      disabled={!scheduleConfig.enabled}
                      onChange={(e) => updateField('time', e.target.value || '09:00')}
                      className="px-2 py-1 text-xs font-bold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Periodicity pills */}
                {scheduleConfig.enabled && (
                  <>
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1">
                        <CalendarClock className="w-3.5 h-3.5 text-indigo-500" />
                        Periodicidad
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {periodicityOptions.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateField('periodicity', opt.id)}
                            className={`py-1.5 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                              scheduleConfig.periodicity === opt.id
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Weekly day selector */}
                    {scheduleConfig.periodicity === 'weekly' && (
                      <div className="flex items-center gap-1 flex-wrap pt-1">
                        <span className="text-[11px] font-semibold text-slate-600 mr-1">Día:</span>
                        {WEEK_DAYS.map((d) => (
                          <button
                            key={d.value}
                            type="button"
                            onClick={() => updateField('weekDay', d.value)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                              scheduleConfig.weekDay === d.value
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Every X days selector */}
                    {scheduleConfig.periodicity === 'every_x_days' && (
                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-xs font-semibold text-slate-700">Repetir cada</span>
                        <input
                          type="number"
                          min={2}
                          max={30}
                          value={scheduleConfig.intervalDays}
                          onChange={(e) => {
                            const val = Math.max(2, Math.min(30, parseInt(e.target.value, 10) || 2));
                            updateField('intervalDays', val);
                          }}
                          className="w-16 px-2 py-1 text-xs font-bold text-center border border-slate-300 rounded-lg bg-slate-50"
                        />
                        <span className="text-xs font-semibold text-slate-700">días</span>
                      </div>
                    )}
                  </>
                )}

                {/* Individual Task Alerts Toggle */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={scheduleConfig.includeIndividualTaskAlerts !== false}
                      onChange={(e) => updateField('includeIndividualTaskAlerts', e.target.checked)}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <span className="text-[11px] font-semibold text-slate-700">
                      Alertas individuales (inicio / vencimiento)
                    </span>
                  </label>

                  <button
                    type="button"
                    onClick={handleTestNow}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs cursor-pointer transition-all active:scale-95"
                  >
                    <Send className="w-3 h-3" />
                    <span>{testSentFeedback ? '✓ Enviado' : 'Probar resumen'}</span>
                  </button>
                </div>

                {/* Live Preview of Q1 + Compact Q2 */}
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Vista previa (ordenado por vencimiento)
                    </span>
                    <span className="text-[10px] font-bold text-indigo-700">
                      {previewBriefing.summaryText}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-700 whitespace-pre-line leading-relaxed max-h-36 overflow-y-auto">
                    {previewBriefing.largeBody}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Notifications List */}
          <div className="space-y-3">
            {notifications.length === 0 ? (
              <div className="text-center py-8 space-y-2.5">
                <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                  <Bell className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-bold text-slate-700">No hay avisos recientes</h3>
                <p className="text-xs text-slate-400 max-w-xs mx-auto">
                  Aquí aparecerán tus resúmenes periódicos de Q1 y Q2 y las alertas de vencimiento.
                </p>
              </div>
            ) : (
              notifications.map((n) => {
                const getIcon = () => {
                  switch (n.type) {
                    case 'overdue':
                      return <AlertCircle className="w-5 h-5 text-rose-600" />;
                    case 'warning':
                      return <AlertTriangle className="w-5 h-5 text-amber-500" />;
                    case 'success':
                      return <CheckCircle2 className="w-5 h-5 text-emerald-500" />;
                    case 'reminder':
                      return <Bell className="w-5 h-5 text-indigo-600" />;
                    default:
                      return <Info className="w-5 h-5 text-blue-500" />;
                  }
                };

                const getBgColor = () => {
                  switch (n.type) {
                    case 'overdue':
                      return 'bg-rose-50/60 border-rose-200';
                    case 'warning':
                      return 'bg-amber-50/60 border-amber-200';
                    case 'success':
                      return 'bg-emerald-50/60 border-emerald-200';
                    default:
                      return 'bg-slate-50/80 border-slate-200';
                  }
                };

                return (
                  <div
                    key={n.id}
                    className={`p-3.5 rounded-xl border transition-all flex items-start gap-3 ${getBgColor()}`}
                  >
                    <div className="shrink-0 mt-0.5">{getIcon()}</div>
                    <div
                      className={`flex-1 ${n.taskId ? 'cursor-pointer' : ''}`}
                      onClick={() => {
                        if (n.taskId) {
                          onSelectTask(n.taskId);
                          onClose();
                        }
                      }}
                    >
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900 leading-tight">{n.title}</h4>
                      <p className="text-xs text-slate-600 mt-1 leading-snug whitespace-pre-line">{n.body}</p>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="text-[10px] text-slate-400">
                          {new Date(n.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })}{' '}
                          {new Date(n.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {n.taskId && (
                          <span className="text-[10px] font-bold text-blue-600 hover:underline">
                            Ver tarea →
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDismiss(n.id)}
                      className="text-slate-400 hover:text-slate-600 p-1 rounded-md hover:bg-slate-200/50 cursor-pointer"
                      title="Eliminar aviso"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
