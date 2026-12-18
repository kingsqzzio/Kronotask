import React, { useState, useRef, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { UserProfile, LightThemeConfig, BackgroundTone, CloudBackupSnapshot } from '../types';
import { getLastKnownEmail } from '../services/firebase';
import {
  User,
  TrendingUp,
  Settings,
  Bell,
  LogOut,
  ShieldAlert,
  ChevronDown,
  FolderKanban,
  Check,
  Smartphone,
  CloudUpload,
  CloudDownload,
  History,
  Zap,
  RefreshCw,
  Mail,
  LogIn,
  X,
} from 'lucide-react';

interface HeaderProps {
  currentUser: UserProfile | null;
  isKingsHubDelegated?: boolean;
  onGoogleSignIn: () => void;
  onConnectEmail?: (email: string) => void;
  onLogout: () => void;
  isLoggingIn: boolean;
  onOpenReports: () => void;
  onOpenSettings: (tab?: 'boards' | 'accounts' | 'transfer' | 'planning' | 'types' | 'priorities' | 'tags' | 'theme') => void;
  calendarSyncMasterEnabled?: boolean;
  onOpenUpdates?: () => void;
  onOpenGlobalDashboard: () => void;
  isGlobalDashboardActive: boolean;
  collisionCount?: number;
  onOpenNotifications: () => void;
  notificationCount?: number;
  onOpenBoardSelect: () => void;
  currentBoardName: string;
  currentTheme?: LightThemeConfig;
  bgTone?: BackgroundTone;
  onUploadCloudBackup?: () => Promise<boolean>;
  onRestoreCloudBackup?: (snapshot?: CloudBackupSnapshot) => Promise<boolean>;
  cloudSyncStatus?: { loading: boolean; lastSyncTime: string | null; msg: string | null; isError?: boolean };
  cloudBackups?: CloudBackupSnapshot[];
  realtimeSyncEnabled?: boolean;
  onToggleRealtimeSync?: () => void;
  realtimeStatus?: 'connected' | 'syncing' | 'idle' | 'paused';
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  isKingsHubDelegated = false,
  onGoogleSignIn,
  onConnectEmail,
  onLogout,
  isLoggingIn,
  onOpenReports,
  onOpenSettings,
  calendarSyncMasterEnabled = false,
  onOpenUpdates,
  onOpenGlobalDashboard,
  isGlobalDashboardActive,
  collisionCount = 0,
  onOpenNotifications,
  notificationCount = 0,
  onOpenBoardSelect,
  currentBoardName,
  currentTheme,
  bgTone = 'cream',
  onUploadCloudBackup,
  onRestoreCloudBackup,
  cloudSyncStatus,
  cloudBackups = [],
  realtimeSyncEnabled = true,
  onToggleRealtimeSync,
  realtimeStatus = 'connected',
}) => {
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [manualEmailInput, setManualEmailInput] = useState(() => getLastKnownEmail());
  const profileMenuRef = useRef<HTMLDivElement>(null);

  // Formatter for display of last backup date and time (e.g., "04 nov, 09:54")
  const displayLastTime = (() => {
    if (cloudBackups && cloudBackups.length > 0 && cloudBackups[0]?.createdAt) {
      try {
        const d = new Date(cloudBackups[0].createdAt);
        if (!isNaN(d.getTime())) {
          const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
          const day = d.getDate();
          const month = months[d.getMonth()] || '';
          const hours = String(d.getHours()).padStart(2, '0');
          const minutes = String(d.getMinutes()).padStart(2, '0');
          return `${day} ${month}, ${hours}:${minutes}`;
        }
      } catch {
        // Fallback
      }
    }
    return cloudSyncStatus?.lastSyncTime || null;
  })();

  // Close profile menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    };
    if (isProfileMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isProfileMenuOpen]);

  const headerBgClass =
    bgTone === 'cream'
      ? 'bg-[#f7f6f2]/95 backdrop-blur-md border-b border-[#e5e3da]'
      : bgTone === 'gray'
      ? 'bg-[#eef0f3]/95 backdrop-blur-md border-b border-[#d8dde3]'
      : (currentTheme?.headerColor || 'bg-white/95 backdrop-blur-md border-b border-slate-200/80');

  return (
    <header className={`sticky top-0 z-30 ${headerBgClass} px-3 sm:px-6 py-2.5 shadow-2xs transition-colors duration-200`}>
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
        {/* Left Side: Profile Management Button + Board Selector (ChronoTask text removed as requested) */}
        <div className="flex items-center gap-2">
          {/* Profile Management Button (where the clock was) */}
          <div className="relative" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
              className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-blue-200 shrink-0 cursor-pointer hover:ring-2 hover:ring-blue-400 transition-all active:scale-95 overflow-hidden"
              title="Gestión de Perfil, Google y Ajustes"
            >
              {currentUser?.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName}
                  className="w-full h-full object-cover"
                />
              ) : currentUser ? (
                <span className="font-bold text-xs">
                  {currentUser.displayName.charAt(0).toUpperCase()}
                </span>
              ) : (
                <User className="w-4.5 h-4.5" />
              )}
            </button>

            {/* Profile & Settings Dropdown Menu */}
            {isProfileMenuOpen && (
              <div className="absolute left-0 mt-2 w-72 sm:w-80 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-50 animate-in fade-in zoom-in-95 duration-150">
                {/* User Info Header */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 mb-2">
                  {currentUser ? (
                    <div className="flex items-center gap-3">
                      {currentUser.photoURL ? (
                        <img
                          src={currentUser.photoURL}
                          alt={currentUser.displayName}
                          className="w-10 h-10 rounded-xl object-cover border border-slate-200"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-blue-600 text-white font-bold flex items-center justify-center text-sm shadow-xs">
                          {currentUser.displayName.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {currentUser.displayName}
                        </p>
                        {currentUser.email && (
                          <p className="text-[11px] text-slate-500 truncate">{currentUser.email}</p>
                        )}
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600">
                            <Check className="w-3 h-3" />{' '}
                            {currentUser.authProvider === 'kings' ? 'Sesión Kings Hub' : 'Conectado con Google'}
                          </span>
                          {currentUser.role && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-700">
                              {currentUser.role}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-1">
                      <p className="text-xs font-bold text-slate-800">Modo Local</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {isKingsHubDelegated
                          ? 'Autenticación delegada por Kings Hub. Tus datos locales siguen activos.'
                          : 'Inicia sesión con Google para sincronizar tus tareas en la nube.'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Google Sign In / Sign Out Button (cuando no está delegada a Kings Hub) */}
                {!isKingsHubDelegated && (
                  <div className="mb-2">
                    {currentUser ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsProfileMenuOpen(false);
                          onLogout();
                        }}
                        className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-xl transition-colors cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Cerrar Sesión de Google
                      </button>
                    ) : (
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          disabled={isLoggingIn}
                          onClick={() => {
                            setIsProfileMenuOpen(false);
                            onGoogleSignIn();
                          }}
                          className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl shadow-2xs transition-all cursor-pointer"
                        >
                          <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48">
                            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
                          </svg>
                          {isLoggingIn ? 'Iniciando sesión...' : 'Iniciar Sesión con Google'}
                        </button>

                        {onConnectEmail && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsProfileMenuOpen(false);
                              setIsEmailModalOpen(true);
                            }}
                            className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-[11px] font-semibold text-blue-600 bg-blue-50/80 hover:bg-blue-100 rounded-xl transition-colors cursor-pointer"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            <span>Conectar cuenta Google por correo</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Real-Time Granular Sync (Low Quota & Battery Saver) */}
                {currentUser && (
                  <div className="p-2.5 bg-gradient-to-r from-blue-50/80 to-indigo-50/80 border border-indigo-200/80 rounded-2xl mb-2 space-y-1.5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-blue-600 fill-blue-600" />
                        <span className="text-[11px] font-bold text-slate-800">Sincronización en Vivo</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {realtimeSyncEnabled ? (
                          <span className={`inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full ${
                            realtimeStatus === 'connected'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : realtimeStatus === 'syncing'
                              ? 'bg-blue-100 text-blue-800 border border-blue-300'
                              : 'bg-amber-100 text-amber-800 border border-amber-300'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              realtimeStatus === 'connected'
                                ? 'bg-emerald-500 animate-pulse'
                                : realtimeStatus === 'syncing'
                                ? 'bg-blue-500 animate-pulse'
                                : 'bg-amber-500'
                            }`} />
                            {realtimeStatus === 'connected'
                              ? 'En Vivo'
                              : realtimeStatus === 'syncing'
                              ? 'Sincronizando'
                              : 'Pausada'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                            Pausada
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={onToggleRealtimeSync}
                          className={`relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                            realtimeSyncEnabled ? 'bg-blue-600' : 'bg-slate-300'
                          }`}
                          title={realtimeSyncEnabled ? 'Desactivar sincronización en vivo' : 'Activar sincronización en vivo'}
                        >
                          <span
                            className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                              realtimeSyncEnabled ? 'translate-x-3.5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-500 leading-tight">
                      Sincroniza solo el elemento que modificas (&lt;1 KB). Se pausa en segundo plano para ahorrar batería en Android.
                    </p>
                  </div>
                )}

                {/* Manual Cloud Sync Controls */}
                {currentUser && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-2xl mb-2 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-700 font-bold">
                      <span className="flex items-center gap-1.5">
                        <CloudUpload className="w-3.5 h-3.5 text-blue-600" />
                        Sincronización Manual
                      </span>
                      {displayLastTime && (
                        <span className="text-[10px] text-slate-500 font-medium">Última: {displayLastTime}</span>
                      )}
                    </div>

                    {cloudSyncStatus?.msg && (
                      <div
                        className={`p-1.5 rounded-xl text-[10px] font-bold text-center ${
                          cloudSyncStatus.isError ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        {cloudSyncStatus.msg}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={cloudSyncStatus?.loading}
                        onClick={() => onUploadCloudBackup && onUploadCloudBackup()}
                        className="py-1.5 px-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 shadow-2xs cursor-pointer transition-all active:scale-95"
                        title="Subir copia completa local a Google Cloud"
                      >
                        <CloudUpload className="w-3.5 h-3.5" />
                        <span>Subir Nube</span>
                      </button>
                      <button
                        type="button"
                        disabled={cloudSyncStatus?.loading}
                        onClick={() => onRestoreCloudBackup && onRestoreCloudBackup()}
                        className="py-1.5 px-2 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-700 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors active:scale-95 shadow-2xs"
                        title="Restaurar la copia más reciente desde la nube (Sobreescritura 100%)"
                      >
                        <CloudDownload className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Restaurar</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        onOpenSettings('transfer');
                      }}
                      className="w-full py-1.5 px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1.5 border border-indigo-200/70 transition-colors cursor-pointer"
                      title="Ver las 4 copias guardadas en la nube y elegir cuál restaurar"
                    >
                      <History className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Ver historial ({cloudBackups.length} de 4 copias) / Elegir</span>
                    </button>
                  </div>
                )}

                <div className="border-t border-slate-100 my-2" />

                {/* Sincronización con otras cuentas (Google, Teams/Outlook, ICS) */}
                <button
                  type="button"
                  onClick={() => {
                    setIsProfileMenuOpen(false);
                    onOpenSettings('accounts');
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-slate-50 transition-colors text-left cursor-pointer group mb-1"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600 group-hover:bg-indigo-100 shrink-0">
                      <RefreshCw className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">
                        Sincronización con otras cuentas
                      </p>
                      <p className="text-[10px] text-slate-500 truncate">
                        {calendarSyncMasterEnabled
                          ? 'Activa · Google / Outlook / ICS · 08:30 AM'
                          : 'Apagada · Activar Google u Outlook'}
                      </p>
                    </div>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 -rotate-90 shrink-0" />
                </button>

                {/* Ajustes Button inside Profile menu */}
                <button
                  type="button"
                  onClick={() => {
                    setIsProfileMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-slate-50 transition-colors text-left cursor-pointer group"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-lg bg-blue-50 text-blue-600 group-hover:bg-blue-100">
                      <Settings className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-800">Ajustes del Sistema</p>
                      <p className="text-[10px] text-slate-400">
                        Tableros, Semáforo, Planificación, Tipos, Prioridades
                      </p>
                    </div>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 -rotate-90" />
                </button>

                {/* Actualizaciones APK Android */}
                {onOpenUpdates && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      onOpenUpdates();
                    }}
                    className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-slate-50 transition-colors text-left cursor-pointer group mt-1"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600 group-hover:bg-emerald-100">
                        <Smartphone className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-800">Comprobar Actualizaciones</p>
                        <p className="text-[10px] text-slate-400">
                          Verificar si hay una nueva versión disponible
                        </p>
                      </div>
                    </div>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 -rotate-90" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Board Selector Pill */}
          <button
            type="button"
            onClick={onOpenBoardSelect}
            className="flex items-center gap-1.5 py-1.5 px-3 bg-slate-100 hover:bg-slate-200/90 text-slate-800 rounded-xl text-xs font-bold border border-slate-200/80 cursor-pointer transition-colors max-w-[160px] sm:max-w-[220px]"
            title="Cambiar tablero de trabajo"
          >
            <FolderKanban className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="truncate">{currentBoardName}</span>
            <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
          </button>
        </div>

        {/* Clean Header Right Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Global Dashboard / Collision detector button */}
          <button
            type="button"
            onClick={onOpenGlobalDashboard}
            className={`px-2.5 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer ${
              isGlobalDashboardActive
                ? 'bg-blue-600 text-white shadow-xs'
                : collisionCount > 0
                ? 'bg-amber-100 hover:bg-amber-200/90 text-amber-900 border border-amber-300'
                : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700'
            }`}
            title="Dashboard Global y Detector de Colisiones de Horario"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
            <span className="text-[11px] hidden sm:inline">Colisiones</span>
            {collisionCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-amber-500 text-slate-900 shadow-2xs">
                {collisionCount}
              </span>
            )}
          </button>

          {/* Reports */}
          <button
            type="button"
            onClick={onOpenReports}
            className="p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-xl flex items-center gap-1 cursor-pointer"
            title="Reportes de Cumplimiento (PDF & Excel)"
          >
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            <span className="hidden md:inline text-[11px]">Reportes</span>
          </button>

          {/* Notifications Center Bell */}
          <button
            type="button"
            onClick={onOpenNotifications}
            className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1 ${
              notificationCount > 0
                ? 'bg-indigo-100 text-indigo-900 border border-indigo-300'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
            }`}
            title="Centro de Notificaciones"
          >
            <Bell className="w-4 h-4 text-indigo-600" />
            {notificationCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-indigo-600 text-white shadow-2xs">
                {notificationCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Modal para conectar cuenta Google por correo directamente */}
      {isEmailModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Conectar Cuenta Google</h3>
                  <p className="text-[11px] text-slate-500">Sincronización en vivo con la nube</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEmailModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Ingresa el correo Gmail de tu cuenta para conectar este dispositivo y sincronizar tus tareas y tableros en tiempo real con la nube:
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (manualEmailInput.trim() && onConnectEmail) {
                  onConnectEmail(manualEmailInput.trim());
                  setIsEmailModalOpen(false);
                }
              }}
              className="space-y-3"
            >
              <div>
                <input
                  type="email"
                  required
                  value={manualEmailInput}
                  onChange={(e) => setManualEmailInput(e.target.value)}
                  placeholder="ejemplo@gmail.com"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                  autoFocus
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIsEmailModalOpen(false)}
                  className="flex-1 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!manualEmailInput.trim()}
                  className="flex-1 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-xl shadow-2xs transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Conectar</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </header>
  );
};
