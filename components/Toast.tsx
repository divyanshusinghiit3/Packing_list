import React, { useEffect } from 'react';
import { useStore } from '../store/store';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

export const Toast: React.FC = () => {
  const { toast, clearToast } = useStore();

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(clearToast, 3500);
    return () => clearTimeout(t);
  }, [toast, clearToast]);

  if (!toast) return null;

  const icons = {
    success: <CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0" />,
    error: <AlertCircle size={18} className="text-rose-600 dark:text-rose-400 shrink-0" />,
    warning: <AlertTriangle size={18} className="text-amber-500 dark:text-amber-400 shrink-0" />,
    info: <Info size={18} className="text-primary-token shrink-0" />,
  };

  const bg = {
    success: 'bg-surface border-emerald-500/50 text-main shadow-lg',
    error: 'bg-surface border-rose-500/50 text-main shadow-lg',
    warning: 'bg-surface border-amber-500/60 text-main shadow-lg',
    info: 'bg-surface border-primary/50 text-main shadow-lg',
  };

  return (
    <div
      className={`fixed bottom-6 right-6 z-[9999] flex items-center gap-3 px-4 py-3 rounded-xl border backdrop-blur-sm text-sm animate-fadeIn max-w-sm ${bg[toast.type]}`}
    >
      {icons[toast.type]}
      <span className="flex-1 text-xs font-medium text-main">{toast.message}</span>
      <button
        type="button"
        onClick={clearToast}
        className="ml-1 p-1 text-muted hover:text-main rounded-md hover:bg-surface-2 transition-colors cursor-pointer"
      >
        <X size={15} />
      </button>
    </div>
  );
};
