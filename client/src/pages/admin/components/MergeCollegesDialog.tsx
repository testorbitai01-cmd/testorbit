import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { collegeMergeSchema } from '@test-orbit/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Checkbox, Field, Input } from '@/components/ui/Form';
import { Alert, ErrorState, LoadingState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { api, errorMessage } from '@/services/api';

interface CollegeGroup {
  name: string;
  students: number;
  variants: { name: string; students: number }[];
}

/**
 * Students type their college name freely. Spellings that differ only in capitals, spacing or
 * punctuation are already shown as one college; this joins the rest (typos, "SATHYABAMA COLLEGE"
 * vs the full name) into one name for every student of the selected cluster.
 */
export function MergeCollegesDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [into, setInto] = useState('');
  const [intoTouched, setIntoTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useQuery({
    queryKey: ['admin', 'colleges'],
    queryFn: () => api.get<{ items: CollegeGroup[] }>('/admin/students/colleges'),
    enabled: open,
    gcTime: 0,
  });
  useEffect(() => {
    if (!open) return;
    setSearch('');
    setSelected(new Set());
    setInto('');
    setIntoTouched(false);
    setError(null);
  }, [open]);

  const items = useMemo(() => groups.data?.items ?? [], [groups.data]);
  const term = search.trim().toLowerCase();
  const shown = term ? items.filter((g) => g.variants.some((v) => v.name.toLowerCase().includes(term))) : items;
  const chosen = items.filter((g) => selected.has(g.name));
  const spellings = chosen.flatMap((g) => g.variants.map((v) => v.name));
  const students = chosen.reduce((n, g) => n + g.students, 0);

  // Suggest the name most students already use; the admin can type any other.
  const suggested = [...chosen].sort((a, b) => b.students - a.students)[0]?.name ?? '';
  const finalName = intoTouched ? into : suggested;

  const toggle = (name: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const merge = useMutation({
    mutationFn: () => api.post<{ into: string; students: number }>('/admin/students/colleges/merge', { from: spellings, into: finalName }),
    onSuccess: (r) => {
      toast.success('College names merged', `${r.students} student(s) now have the college name “${r.into}”.`);
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const submit = () => {
    setError(null);
    const parsed = collegeMergeSchema.safeParse({ from: spellings, into: finalName });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    merge.mutate();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="Merge college names"
      description="Pick every spelling of the same college and the one name they should all have. Only the college name of those students changes, in this cluster."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={merge.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} loading={merge.isPending} disabled={spellings.length < 2 || !finalName.trim()}>
            {spellings.length < 2 ? 'Merge' : `Merge ${spellings.length} spellings (${students} students)`}
          </Button>
        </>
      }
    >
      {groups.isLoading ? (
        <LoadingState />
      ) : groups.error ? (
        <ErrorState error={groups.error} />
      ) : (
        <div className="space-y-4 text-sm">
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-56 flex-1">
              <span className="sr-only">Search college names</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
              <Input className="pl-9" placeholder="Search, e.g. sathyabama" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <Button variant="secondary" size="sm" disabled={shown.length === 0} onClick={() => setSelected((s) => new Set([...s, ...shown.map((g) => g.name)]))}>
              Select all shown
            </Button>
            <Button variant="ghost" size="sm" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
          <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line" aria-label="College names">
            {shown.length === 0 ? (
              <li className="p-3 text-ink-muted">No college names match.</li>
            ) : (
              shown.map((g) => (
                <li key={g.name} className="p-3">
                  <Checkbox
                    checked={selected.has(g.name)}
                    onChange={() => toggle(g.name)}
                    label={
                      <>
                        <span className="font-medium">{g.name}</span> <span className="text-ink-muted">· {g.students} student(s)</span>
                        {g.variants.length > 1 && (
                          <span className="block text-xs text-ink-subtle">Also typed as: {g.variants.slice(1).map((v) => v.name).join(' · ')}</span>
                        )}
                      </>
                    }
                  />
                </li>
              ))
            )}
          </ul>
          <Field label="Name to keep" required hint={spellings.length < 2 ? 'Select at least two different college names.' : undefined}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                value={finalName}
                maxLength={200}
                onChange={(e) => {
                  setIntoTouched(true);
                  setInto(e.target.value);
                }}
              />
            )}
          </Field>
        </div>
      )}
    </Dialog>
  );
}
