import React, { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { BellOff, Music2, Smartphone, Volume2 } from 'lucide-react';
import { BuiltInToneId, NotificationToneSpec } from '../types';
import {
  BUILT_IN_TONES,
  DEFAULT_TONE_SPEC,
  formatToneLabel,
  pickAndroidDeviceTone,
  previewNotificationTone,
} from '../services/notifications';

interface ToneSelectorProps {
  value?: NotificationToneSpec;
  onChange: (next: NotificationToneSpec) => void;
  allowSilent?: boolean;
  compact?: boolean;
}

export const ToneSelector: React.FC<ToneSelectorProps> = ({
  value,
  onChange,
  allowSilent = false,
  compact = false,
}) => {
  const [isPickingDevice, setIsPickingDevice] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);

  const activeTone: NotificationToneSpec = value || DEFAULT_TONE_SPEC;
  const isNative = Capacitor.isNativePlatform();

  const handleSelectPreset = (presetId: BuiltInToneId) => {
    const next: NotificationToneSpec = { mode: 'preset', presetId };
    onChange(next);
    previewNotificationTone(next).catch(() => {});
  };

  const handleSelectSilent = () => {
    onChange({ mode: 'silent' });
  };

  const handlePickDeviceTone = async () => {
    if (!isNative || isPickingDevice) return;
    setIsPickingDevice(true);
    try {
      const picked = await pickAndroidDeviceTone(activeTone.deviceUri);
      if (!picked.cancelled && picked.uri) {
        const next: NotificationToneSpec = {
          mode: 'device',
          deviceUri: picked.uri,
          deviceTitle: picked.title || 'Tono del teléfono',
        };
        onChange(next);
        previewNotificationTone(next).catch(() => {});
      }
    } finally {
      setIsPickingDevice(false);
    }
  };

  const handlePreview = async () => {
    if (activeTone.mode === 'silent' || isPreviewing) return;
    setIsPreviewing(true);
    try {
      await previewNotificationTone(activeTone);
    } finally {
      setTimeout(() => setIsPreviewing(false), 600);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Header summary + Test button */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <Music2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          <span className="text-xs font-semibold text-slate-700 truncate">
            Tono activo: <span className="font-bold text-slate-900">{formatToneLabel(activeTone)}</span>
          </span>
        </div>

        <button
          type="button"
          disabled={activeTone.mode === 'silent'}
          onClick={handlePreview}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>{isPreviewing ? 'Sonando...' : 'Probar'}</span>
        </button>
      </div>

      {/* Preset App Tones Grid */}
      <div className={`grid gap-1.5 ${compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {BUILT_IN_TONES.map((tone) => {
          const isSelected =
            activeTone.mode === 'preset' && (activeTone.presetId || 'crystal') === tone.id;
          return (
            <button
              key={tone.id}
              type="button"
              onClick={() => handleSelectPreset(tone.id)}
              title={tone.description}
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-left border transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 font-semibold'
              }`}
            >
              <div className="text-[11px] truncate">{tone.label}</div>
              {!compact && (
                <div
                  className={`text-[10px] truncate mt-0.5 ${
                    isSelected ? 'text-indigo-100' : 'text-slate-500'
                  }`}
                >
                  {tone.description}
                </div>
              )}
            </button>
          );
        })}

        {allowSilent && (
          <button
            type="button"
            onClick={handleSelectSilent}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-left border transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTone.mode === 'silent'
                ? 'bg-slate-800 text-white border-slate-800 font-bold'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 font-semibold'
            }`}
          >
            <BellOff className="w-3.5 h-3.5 shrink-0" />
            <span className="text-[11px] truncate">Silencioso</span>
          </button>
        )}
      </div>

      {/* Native Android Phone Ringtone Picker Row */}
      <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
        {isNative ? (
          <button
            type="button"
            onClick={handlePickDeviceTone}
            disabled={isPickingDevice}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              activeTone.mode === 'device'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isPickingDevice
                ? 'Abriendo selector...'
                : activeTone.mode === 'device'
                ? `Teléfono: ${activeTone.deviceTitle || 'Elegido'}`
                : 'Elegir tono del teléfono'}
            </span>
          </button>
        ) : activeTone.mode === 'device' ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span>
              En Android usa "{activeTone.deviceTitle || 'Tono del teléfono'}" (en Web suena Cristal Claro)
            </span>
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">
            En la app Android también puedes elegir tonos guardados del teléfono.
          </p>
        )}
      </div>
    </div>
  );
};
