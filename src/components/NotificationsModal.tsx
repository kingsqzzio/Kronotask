import React, { useMemo, useState } from 'react';
import {
  DEFAULT_TONE_SPEC,
  InAppNotification,
  QUADRANT_SUMMARY_ACTION_TYPE_ID,
  QuadrantSummaryPayload,
  buildQuadrantBriefing,
  getNextScheduledBriefingDates,
  sendPushNotification,
  unwrapQuadrantToOSNotifications,
} from '../services/notifications';
import { ToneSelector } from './ToneSelector';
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
  Plus,
  Layers,
} from 'lucide-react';

interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: InAppNotification[];
  onDismiss: (id: string) => void;
  onClearAll: () => void;
  onSelectTask: (taskId: string) => void;
  onExtendTaskTime: (taskId: string, minutesToAdd: number) => void;
  scheduleConfig: NotificationScheduleConfig;
  onUpdateScheduleConfig: (next: NotificationScheduleConfig) => void;
  tasks: TaskItem[];
  quadrantConfig: QuadrantConfig;
  onAddInAppNotification?: (notif: InAppNotification) => void;
  onUnwrapSummaryNotification?: (notifId: string, quadrant: 1 | 2, taskIds: string[]) => void;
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
  onExtendTaskTime,
  scheduleConfig,
  onUpdateScheduleConfig,
  tasks,
  quadrantConfig,
  onAddInAppNotification,
  onUnwrapSummaryNotification,
}) => {
  const [isConfigExpanded, setIsConfigExpanded] = useState(true);
  const [testSentFeedback, setTestSentFeedback] = useState(false);
  const [customExtendNotifId, setCustomExtendNotifId] = useState<string | null>(null);
  const [customAmount, setCustomAmount] = useState<number>(30);
  const [customUnit, setCustomUnit] = useState<'min' | 'hours' | 'days'>('min');
  const [extendedFeedbackMap, setExtendedFeedbackMap] = useState<Record<string, string>>({});
  const [listedSummaryMap, setListedSummaryMap] = useState<Record<string, boolean>>({});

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
    const summaries = [previewBriefing.q1Summary, previewBriefing.q2Summary].filter(
      (s): s is QuadrantSummaryPayload => Boolean(s)
    );

    if (summaries.length === 0) {
      await sendPushNotification(previewBriefing.title, {
        body: previewBriefing.shortBody,
        largeBody: previewBriefing.largeBody,
      });
      onAddInAppNotification?.({
        id: `test-briefing-empty-${Date.now()}`,
        title: previewBriefing.title,
        body: previewBriefing.largeBody,
        type: 'info',
        timestamp: new Date().toISOString(),
      });
    } else {
      for (const summary of summaries) {
        await sendPushNotification(summary.title, {
          notificationId: 800 + summary.quadrant,
          body: summary.shortBody,
          largeBody: summary.largeBody,
          summaryText: summary.summaryText,
          actionTypeId: QUADRANT_SUMMARY_ACTION_TYPE_ID,
          iconColor: summary.quadrant === 1 ? '#dc2626' : '#d97706',
          extra: {
            briefingQuadrant: summary.quadrant,
            taskIds: summary.taskIds,
            briefingStage: 'compiled',
          },
        });
        onAddInAppNotification?.({
          id: `test-briefing-q${summary.quadrant}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: summary.title,
          body: summary.largeBody,
          type: summary.quadrant === 1 ? 'warning' : 'info',
          timestamp: new Date().toISOString(),
          quadrant: summary.quadrant,
          taskIds: summary.taskIds,
        });
      }
    }
    setTestSentFeedback(true);
    setTimeout(() => setTestSentFeedback(false), 2500);
  };

  const handleSummaryTwoStageTap = async (
    notifId: string,
    quadrant: 1 | 2,
    resolvedTaskIds: string[]
  ) => {
    const isAlreadyListed = Boolean(listedSummaryMap[notifId]);
    if (!isAlreadyListed) {
      setListedSummaryMap((prev) => ({ ...prev, [notifId]: true }));
      return;
    }

    setListedSummaryMap((prev) => {
      const next = { ...prev };
      delete next[notifId];
      return next;
    });
    await unwrapQuadrantToOSNotifications(quadrant, resolvedTaskIds, tasks, quadrantConfig);
    onUnwrapSummaryNotification?.(notifId, quadrant, resolvedTaskIds);
  };

  const triggerExtend = (notifKey: string, taskId: string, minutesToAdd: number, label: string) => {
    onExtendTaskTime(taskId, minutesToAdd);
    setExtendedFeedbackMap((prev) => ({ ...prev, [notifKey]: `✓ ${label}` }));
    setTimeout(() => {
      setExtendedFeedbackMap((prev) => {
        const next = { ...prev };
        delete next[notifKey];
        return next;
      });
    }, 2200);
  };

  const handleApplyCustomExtend = (notifId: string, taskId: string) => {
    const cleanAmount = Math.max(1, Number(customAmount) || 1);
    const multiplier = customUnit === 'days' ? 24 * 60 : customUnit === 'hours' ? 60 : 1;
    const unitLabel = customUnit === 'days' ? 'd' : customUnit === 'hours' ? 'h' : 'min';
    triggerExtend(notifId, taskId, cleanAmount * multiplier, `+${cleanAmount} ${unitLabel}`);
    setCustomExtendNotifId(null);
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
                  Periodicidad de Resumen (Q1 y Q2 separados)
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

                {/* Default Notification Tone */}
                <div className="pt-2.5 border-t border-slate-100 space-y-2">
                  <span className="text-[11px] font-bold text-slate-600 block">
                    Tono predeterminado (para tipos sin tono personalizado)
                  </span>
                  <ToneSelector
                    compact
                    value={scheduleConfig.defaultTone || DEFAULT_TONE_SPEC}
                    onChange={(nextTone) => updateField('defaultTone', nextTone)}
                  />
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

                const linkedTask = n.taskId ? tasks.find((t) => t.id === n.taskId) : undefined;
                const canExtendLinkedTask = Boolean(linkedTask && linkedTask.status !== 'done');
                const detectedQuadrant: 1 | 2 | undefined =
                  n.quadrant ||
                  (!n.taskId && n.id.includes('briefing-q1')
                    ? 1
                    : !n.taskId && n.id.includes('briefing-q2')
                    ? 2
                    : undefined);
                const isQuadrantSummary = detectedQuadrant === 1 || detectedQuadrant === 2;
                const summaryTasks = isQuadrantSummary
                  ? (() => {
                      const ids = n.taskIds || [];
                      const activeById = new Map(
                        tasks.filter((t) => t && t.status !== 'done').map((t) => [t.id, t])
                      );
                      const matched = ids
                        .map((id) => activeById.get(id))
                        .filter((t): t is TaskItem => Boolean(t));
                      if (matched.length > 0) return matched;
                      return detectedQuadrant === 1
                        ? previewBriefing.q1Tasks
                        : previewBriefing.q2Tasks;
                    })()
                  : [];
                const isSummaryListed = Boolean(listedSummaryMap[n.id]);

                return (
                  <div
                    key={n.id}
                    className={`p-3.5 rounded-xl border transition-all flex items-start gap-3 ${getBgColor()}`}
                  >
                    <div className="shrink-0 mt-0.5">{getIcon()}</div>
                    <div className="flex-1 min-w-0">
                      <div
                        className={n.taskId || isQuadrantSummary ? 'cursor-pointer' : ''}
                        onClick={() => {
                          if (n.taskId) {
                            onSelectTask(n.taskId);
                            onClose();
                          } else if (isQuadrantSummary && detectedQuadrant) {
                            handleSummaryTwoStageTap(
                              n.id,
                              detectedQuadrant,
                              summaryTasks.map((t) => t.id)
                            );
                          }
                        }}
                      >
                        <h4 className="text-xs sm:text-sm font-bold text-slate-900 leading-tight">{n.title}</h4>
                        {isQuadrantSummary ? (
                          <p className="text-xs text-slate-600 mt-1 leading-snug">
                            {isSummaryListed
                              ? `Lista desplegada (${summaryTasks.length} tareas). Toca de nuevo para separar en alertas individuales.`
                              : `${summaryTasks.length} tarea${summaryTasks.length === 1 ? '' : 's'} compilada${summaryTasks.length === 1 ? '' : 's'} · Toca para listar las individuales.`}
                          </p>
                        ) : (
                          <p className="text-xs text-slate-600 mt-1 leading-snug whitespace-pre-line">{n.body}</p>
                        )}
                        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {new Date(n.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })}{' '}
                            {new Date(n.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {linkedTask && (
                            <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                              · Vence:{' '}
                              {new Date(linkedTask.endDate).toLocaleDateString([], {
                                day: '2-digit',
                                month: 'short',
                              })}{' '}
                              {new Date(linkedTask.endDate).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                          {n.taskId && (
                            <span className="text-[10px] font-bold text-blue-600 hover:underline">
                              Ver tarea →
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Quick Time Extension Controls for individual task notifications */}
                      {canExtendLinkedTask && linkedTask && (
                        <div
                          className="mt-2.5 pt-2 border-t border-slate-200/70 space-y-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-bold text-slate-500 inline-flex items-center gap-1 mr-0.5">
                              <Clock className="w-3 h-3 text-indigo-500" />
                              Agregar tiempo:
                            </span>
                            <button
                              type="button"
                              onClick={() => triggerExtend(n.id, linkedTask.id, 15, '+15 min')}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-bold bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs cursor-pointer transition-colors"
                            >
                              +15 min
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerExtend(n.id, linkedTask.id, 60, '+1 hora')}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-bold bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs cursor-pointer transition-colors"
                            >
                              +1 hora
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerExtend(n.id, linkedTask.id, 24 * 60, '+1 día')}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-bold bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs cursor-pointer transition-colors"
                            >
                              +1 día
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCustomExtendNotifId((curr) => (curr === n.id ? null : n.id))
                              }
                              className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-bold border cursor-pointer transition-colors inline-flex items-center gap-0.5 ${
                                customExtendNotifId === n.id
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              <Plus className="w-3 h-3" />
                              Otro
                            </button>
                            {extendedFeedbackMap[n.id] && (
                              <span className="text-[10px] font-bold text-emerald-600 ml-auto">
                                {extendedFeedbackMap[n.id]}
                              </span>
                            )}
                          </div>

                          {customExtendNotifId === n.id && (
                            <div className="flex items-center gap-1.5 flex-wrap bg-white/90 p-2 rounded-lg border border-indigo-200">
                              <input
                                type="number"
                                min={1}
                                max={999}
                                value={customAmount}
                                onChange={(e) =>
                                  setCustomAmount(Math.max(1, parseInt(e.target.value, 10) || 1))
                                }
                                className="w-16 px-2 py-1 text-xs font-bold text-slate-800 border border-slate-300 rounded-md bg-slate-50"
                              />
                              <select
                                value={customUnit}
                                onChange={(e) =>
                                  setCustomUnit(e.target.value as 'min' | 'hours' | 'days')
                                }
                                className="px-2 py-1 text-xs font-bold text-slate-700 border border-slate-300 rounded-md bg-slate-50"
                              >
                                <option value="min">minutos</option>
                                <option value="hours">horas</option>
                                <option value="days">días</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleApplyCustomExtend(n.id, linkedTask.id)}
                                className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                              >
                                Aplicar
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Two-Stage Expand -> Unwrap Flow for Separate Q1 / Q2 Summary Notifications */}
                      {isQuadrantSummary && detectedQuadrant && summaryTasks.length > 0 && (
                        <div
                          className="mt-2.5 pt-2 border-t border-slate-200/70 space-y-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!isSummaryListed ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleSummaryTwoStageTap(
                                  n.id,
                                  detectedQuadrant,
                                  summaryTasks.map((t) => t.id)
                                )
                              }
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-pointer transition-colors"
                            >
                              <ChevronDown className="w-3.5 h-3.5" />
                              <span>Listar {summaryTasks.length} tareas individuales</span>
                            </button>
                          ) : (
                            <div className="space-y-2">
                              <div className="space-y-1 bg-white/90 rounded-lg border border-slate-200 p-2">
                                {summaryTasks.map((qt) => {
                                  const dueStr = `${new Date(qt.endDate).toLocaleDateString([], {
                                    day: '2-digit',
                                    month: 'short',
                                  })} ${new Date(qt.endDate).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`;
                                  return (
                                    <div
                                      key={qt.id}
                                      className="flex items-center justify-between gap-2 py-1 border-b last:border-b-0 border-slate-100 text-xs"
                                    >
                                      <span className="font-semibold text-slate-800 truncate">
                                        {qt.title}
                                      </span>
                                      <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                                        {dueStr}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  handleSummaryTwoStageTap(
                                    n.id,
                                    detectedQuadrant,
                                    summaryTasks.map((t) => t.id)
                                  )
                                }
                                className="w-full inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer transition-colors"
                              >
                                <Layers className="w-3.5 h-3.5" />
                                <span>Separar en notificaciones individuales ({summaryTasks.length})</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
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
