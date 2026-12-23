import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { STUDIO_EASE } from "./motion";

export interface ToastMessage {
  id: number;
  tone: "success" | "error" | "info";
  title: string;
  description?: string;
}

interface ToastViewportProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-[340px] flex-col gap-2.5 px-4 sm:px-0"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const Icon =
            toast.tone === "success"
              ? CheckCircle2
              : toast.tone === "error"
                ? AlertCircle
                : Info;
          const iconColor =
            toast.tone === "success"
              ? "text-emerald-400"
              : toast.tone === "error"
                ? "text-rose-400"
                : "text-brand-cyan";

          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ duration: 0.24, ease: STUDIO_EASE }}
              className="pointer-events-auto flex items-start gap-3 rounded-xl border border-white/[0.12] bg-studio-card/95 p-3.5 shadow-[0_16px_40px_-14px_rgba(0,0,0,0.9)] backdrop-blur-xl"
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-studio-white">
                  {toast.title}
                </p>
                {toast.description && (
                  <p className="mt-0.5 text-[11.5px] text-studio-muted">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss notification"
                className="rounded-md p-1 text-studio-dim transition hover:bg-white/[0.06] hover:text-studio-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
