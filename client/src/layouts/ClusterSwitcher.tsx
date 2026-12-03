import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Layers } from 'lucide-react';
import { cn } from '@/utils/format';

interface ClusterOption {
  slug: string;
  name: string;
}

/**
 * Sidebar cluster picker in the sidebar's own style (a native <select> opens an unstyled,
 * OS-drawn list that overlaps the footer). The list opens inside the sidebar, aligned with the
 * menu items above it. Closes on selection, Esc, or a click outside.
 */
export function ClusterSwitcher({ value, options, onChange }: { value: string; options: ClusterOption[]; onChange: (slug: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = options.find((o) => o.slug === value);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="px-3 pb-3 pt-2">
      <p className="px-3 pb-1.5 text-xs font-medium uppercase tracking-wide text-white/50">Cluster</p>
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Cluster: ${current?.name ?? value}. Change cluster`}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-white ring-1 ring-inset transition-colors focus-visible:outline-2',
          open ? 'bg-white/10 ring-brand-500' : 'bg-white/5 ring-white/10 hover:bg-white/10',
        )}
      >
        <Layers className="size-4 shrink-0 text-white/70" />
        <span className="min-w-0 flex-1 truncate">{current?.name ?? value}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-white/70 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul id={listId} aria-label="Clusters" className="mt-1 max-h-56 space-y-0.5 overflow-y-auto rounded-lg bg-navy-950 py-1 shadow-lg ring-1 ring-inset ring-white/10">
          {options.map((o) => {
            const selected = o.slug === value;
            return (
              <li key={o.slug}>
                <button
                  type="button"
                  aria-current={selected || undefined}
                  onClick={() => {
                    setOpen(false);
                    if (!selected) onChange(o.slug);
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors',
                    selected ? 'bg-brand-600 text-white' : 'text-white/70 hover:bg-white/5 hover:text-white',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {selected && <Check className="size-4 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
