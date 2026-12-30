import React, { useEffect, useMemo, useState } from 'react';
import { X, Check, Search } from 'lucide-react';

export interface PickerOption {
  id: string | number;
  label: string;
  description?: string;
  color?: string;
  badge?: string;
  avatarText?: string;
  icon?: React.ComponentType<{ className?: string }>;
}

interface OptionPickerModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  icon?: React.ComponentType<{ className?: string }>;
  options: PickerOption[];
  selectedValue: string | number;
  onSelect: (id: any) => void;
  onClose: () => void;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  onClear?: () => void;
  clearLabel?: string;
}

export const OptionPickerModal: React.FC<OptionPickerModalProps> = ({
  isOpen,
  title,
  subtitle,
  icon: HeaderIcon,
  options,
  selectedValue,
  onSelect,
  onClose,
  searchable = false,
  searchPlaceholder = 'Buscar opción...',
  emptyMessage = 'No se encontraron coincidencias',
  onClear,
  clearLabel = 'Limpiar filtro',
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q))
    );
  }, [options, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-sm w-full border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50/90">
          <div className="flex items-center gap-2.5 min-w-0">
            {HeaderIcon && (
              <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                <HeaderIcon className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-800 leading-snug truncate">{title}</h3>
              {subtitle && <p className="text-[11px] text-slate-500 truncate">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector"
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Optional Search Input */}
        {searchable && (
          <div className="px-3 pt-3 pb-1 border-b border-slate-100/80 bg-white">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-800 placeholder-slate-400"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Options List */}
        <div className="p-3 space-y-1.5 overflow-y-auto">
          {filteredOptions.length === 0 ? (
            <div className="py-8 px-4 text-center">
              <p className="text-xs font-medium text-slate-500">{emptyMessage}</p>
            </div>
          ) : (
            filteredOptions.map((opt) => {
              const isSelected = opt.id === selectedValue;
              const OptIcon = opt.icon;

              return (
                <button
                  key={String(opt.id)}
                  type="button"
                  onClick={() => {
                    onSelect(opt.id);
                    onClose();
                  }}
                  className={`w-full min-h-[44px] flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50/80 border-blue-400 shadow-2xs font-bold ring-1 ring-blue-300'
                      : 'bg-white hover:bg-slate-50 border-slate-200/80 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {opt.color && (
                      <span
                        className="w-3.5 h-3.5 rounded-md shrink-0 shadow-2xs"
                        style={{ backgroundColor: opt.color }}
                      />
                    )}
                    {opt.avatarText && (
                      <span
                        className={`w-7 h-7 rounded-lg text-[11px] font-bold flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 border border-slate-200/80'
                        }`}
                      >
                        {opt.avatarText}
                      </span>
                    )}
                    {OptIcon && (
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        <OptIcon className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs truncate ${
                          isSelected ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'
                        }`}
                      >
                        {opt.label}
                      </p>
                      {opt.description && (
                        <p className="text-[10px] text-slate-500 mt-0.5 truncate">{opt.description}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    {opt.badge && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-lg font-bold tabular-nums ${
                          isSelected
                            ? 'bg-blue-100 text-blue-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    )}
                    {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Optional Footer with Clear */}
        {onClear && (
          <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClear}
              className="text-xs font-bold text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg hover:bg-slate-200/60 cursor-pointer transition-colors"
            >
              {clearLabel}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer transition-colors"
            >
              Listo
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
