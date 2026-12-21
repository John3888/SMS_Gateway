"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

export type ConfirmationOptions = {
  title: string;
  description: string;
  confirmLabel: string;
  tone?: "warning" | "danger";
};

export function useConfirmation() {
  const [options, setOptions] = useState<ConfirmationOptions | null>(null);
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const confirm = useCallback((next: ConfirmationOptions) => new Promise<boolean>((resolve) => {
    resolveRef.current = resolve;
    setOptions(next);
  }), []);
  const close = useCallback((confirmed: boolean) => {
    setOptions(null);
    resolveRef.current?.(confirmed);
    resolveRef.current = null;
  }, []);
  return { options, confirm, close };
}

export function ConfirmationDialog({ options, onClose }: { options: ConfirmationOptions | null; onClose: (confirmed: boolean) => void }) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!options) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose(false);
      }
      if (event.key !== "Tab") return;
      const items = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (!items?.length) { event.preventDefault(); dialogRef.current?.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      requestAnimationFrame(() => triggerRef.current?.focus());
    };
  }, [options, onClose]);

  if (!options) return null;
  const danger = options.tone === "danger";
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10241f]/45 px-4 py-6" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(false); }}>
    <section ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1} className="w-full max-w-md rounded-xl border border-line bg-white p-6 shadow-[0_24px_80px_rgba(15,35,29,0.24)] focus:outline-none">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${danger ? "bg-failed/10 text-failed" : "bg-warn/10 text-warn"}`}>{danger ? "!" : "i"}</span>
        <div className="min-w-0"><h2 id={titleId} className="text-lg font-semibold text-ink">{options.title}</h2><p id={descriptionId} className="mt-1 text-sm leading-5 text-ink/65">{options.description}</p></div>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button ref={cancelRef} type="button" onClick={() => onClose(false)} className="rounded-lg border border-line px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-[#fafbf9] focus:outline-none focus:ring-2 focus:ring-sent/30">Cancel</button>
        <button type="button" onClick={() => onClose(true)} className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition focus:outline-none focus:ring-2 focus:ring-offset-2 ${danger ? "bg-failed hover:bg-failed/90 focus:ring-failed/30" : "bg-[#143d35] hover:bg-[#0f302a] focus:ring-sent/30"}`}>{options.confirmLabel}</button>
      </div>
    </section>
  </div>;
}
