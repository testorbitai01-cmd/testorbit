import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, LogIn, Pencil, Plus, Trash2 } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { BULK_DELETE_CONFIRMATION, clusterCreateSchema, slugify } from '@test-orbit/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, PageHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Select } from '@/components/ui/Form';
import { Alert, EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { clusterKeys, useClusters, type ClusterRow } from '@/hooks/useClusters';
import { ApiError, api, errorMessage } from '@/services/api';
import { studentBasePath } from '@/services/cluster';
import type { AdminOutletContext } from '@/types/api';

/** Full student link of a cluster (the default cluster is the site root). */
export function studentLink(slug: string) {
  return `${window.location.origin}${studentBasePath(slug) || '/'}`;
}

export function ClustersPage() {
  const ctx = useOutletContext<AdminOutletContext>();
  const isAdmin = ctx.role === 'ADMIN';
  const qc = useQueryClient();
  const q = useClusters();
  const [dialog, setDialog] = useState<ClusterRow | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ClusterRow | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: clusterKeys.all });

  return (
    <>
      <PageHeader
        title="Clusters"
        description="One cluster per college or drive. Each cluster has its own domains, question bank, question papers, students, assessments, reports, audit log and settings, and its own student link. Pick the cluster you are working in from the sidebar."
        actions={
          isAdmin && (
            <Button icon={<Plus className="size-4" />} onClick={() => setDialog('new')}>
              Add cluster
            </Button>
          )
        }
      />
      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data!.items.length === 0 ? (
        <Card>
          <EmptyState title="No clusters" />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {q.data!.items.map((c) => {
            const selected = c.slug === ctx.cluster;
            return (
              <Card key={c.slug} className={selected ? 'p-5 ring-2 ring-brand-500' : 'p-5'}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-semibold text-ink">
                      {c.name} {c.isDefault && <Badge tone="neutral">Default</Badge>} {selected && <Badge tone="brand">Selected</Badge>}
                    </p>
                    <p className="font-mono text-xs text-ink-subtle">{c.slug}</p>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" aria-label={`Rename ${c.name}`} title="Rename" icon={<Pencil className="size-4" />} onClick={() => setDialog(c)} />
                      {!c.isDefault && (
                        <Button variant="ghost" size="sm" aria-label={`Delete ${c.name}`} title="Delete cluster" icon={<Trash2 className="size-4" />} onClick={() => setDeleting(c)} />
                      )}
                    </div>
                  )}
                </div>
                <dl className="mt-4 grid grid-cols-5 gap-2 text-sm">
                  {(
                    [
                      ['Domains', c.domains],
                      ['Questions', c.questions],
                      ['Papers', c.papers],
                      ['Students', c.students],
                      ['Assessments', c.assessments],
                    ] as const
                  ).map(([label, n]) => (
                    <div key={label}>
                      <dt className="text-xs text-ink-subtle">{label}</dt>
                      <dd className="text-lg font-semibold tabular-nums">{n}</dd>
                    </div>
                  ))}
                </dl>
                <StudentLink slug={c.slug} />
                <div className="mt-4 flex justify-end border-t border-line pt-3">
                  <Button size="sm" variant={selected ? 'secondary' : 'primary'} icon={<LogIn className="size-4" />} disabled={selected} onClick={() => ctx.switchCluster(c.slug)}>
                    {selected ? 'Working in this cluster' : 'Open cluster'}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      <ClusterDialog
        cluster={dialog}
        clusters={q.data?.items ?? []}
        current={ctx.cluster}
        onClose={() => setDialog(null)}
        onSaved={refresh}
      />
      <ClusterDeleteDialog
        cluster={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(slug) => {
          setDeleting(null);
          refresh();
          // Deleting the cluster you are in moves you back to the default one.
          if (slug === ctx.cluster) ctx.switchCluster(q.data?.items.find((c) => c.isDefault)?.slug ?? 'default', '/admin/clusters');
        }}
      />
    </>
  );
}

/** The link students of this cluster open, with copy and open buttons. */
function StudentLink({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = studentLink(slug);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the link is still visible and selectable.
    }
  };
  return (
    <div className="mt-4 rounded-lg bg-canvas p-3">
      <p className="text-xs text-ink-subtle">Student link</p>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate text-sm text-ink">{url}</code>
        <Button variant="ghost" size="sm" aria-label={`Copy student link ${url}`} title="Copy link" icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => void copy()} />
        <a href={url} target="_blank" rel="noreferrer" className="rounded p-1.5 text-ink-muted hover:text-ink" aria-label={`Open student link ${url}`} title="Open">
          <ExternalLink className="size-4" />
        </a>
      </div>
    </div>
  );
}

/** Add a cluster (empty or copied from another), or rename one (its link name never changes). */
function ClusterDialog({
  cluster,
  clusters,
  current,
  onClose,
  onSaved,
}: {
  cluster: ClusterRow | 'new' | null;
  clusters: ClusterRow[];
  current: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const editing = cluster && cluster !== 'new' ? cluster : null;
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [copyFrom, setCopyFrom] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    setName(editing?.name ?? '');
    setSlug(editing?.slug ?? '');
    setSlugTouched(false);
    // Copying the cluster you are working in is the usual way to start a new college.
    setCopyFrom(current);
    setErrors({});
    setServerError(null);
  }, [cluster, editing, current]);

  const source = clusters.find((c) => c.slug === copyFrom);
  const save = useMutation({
    mutationFn: () =>
      editing
        ? api.patch<{ slug: string; name: string }>(`/admin/clusters/${editing.slug}`, { name })
        : api.post<{ slug: string; name: string; copied: { domains: number; questions: number; papers: number } }>('/admin/clusters', { name, slug, copyFrom }),
    onSuccess: (r) => {
      if (editing) toast.success('Cluster renamed');
      else {
        const c = (r as { copied?: { domains: number; questions: number; papers: number } }).copied;
        toast.success(
          `${r.name} created`,
          c && source ? `Copied ${c.domains} domain(s), ${c.questions} question(s) and ${c.papers} paper(s) from ${source.name}. Open it from the list or the sidebar.` : 'Open it from the list or the sidebar to add domains and questions.',
        );
      }
      onSaved();
      onClose();
    },
    onError: (e) => {
      setServerError(errorMessage(e));
      if (e instanceof ApiError) setErrors(e.fieldErrors);
    },
  });

  const submit = () => {
    setServerError(null);
    const parsed = clusterCreateSchema.safeParse({ name, slug: editing ? undefined : slug, copyFrom: editing ? undefined : copyFrom });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setErrors({});
    save.mutate();
  };

  return (
    <Dialog
      open={Boolean(cluster)}
      onClose={onClose}
      title={editing ? 'Rename cluster' : 'Add cluster'}
      description={editing ? undefined : 'A separate workspace for one college or drive, with its own student link.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {editing ? 'Save' : 'Add cluster'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {serverError && <Alert tone="danger">{serverError}</Alert>}
        <Field label="Cluster name" required error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={name}
              placeholder="e.g. SRM Ramapuram"
              maxLength={120}
              onChange={(e) => {
                setName(e.target.value);
                if (!editing && !slugTouched) setSlug(slugify(e.target.value));
              }}
            />
          )}
        </Field>
        <Field
          label="Link name"
          error={errors.slug}
          hint={editing ? 'The link name cannot change, so links already shared keep working.' : `Student link: ${studentLink(slug || 'your-college')}. Cannot change later.`}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={slug}
              disabled={Boolean(editing)}
              maxLength={60}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value.toLowerCase());
              }}
            />
          )}
        </Field>
        {!editing && (
          <Field
            label="Start with"
            error={errors.copyFrom}
            hint={
              source
                ? `Copies ${source.domains} domain(s), ${source.questions} question(s), ${source.papers} paper(s) and the settings of ${source.name}. Students and results are never copied. The copy is independent: changes in one cluster do not affect the other.`
                : 'An empty cluster: add domains, questions and papers yourself.'
            }
          >
            {({ id, describedBy }) => (
              <Select id={id} aria-describedby={describedBy} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                {clusters.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    Copy from {c.name}
                  </option>
                ))}
                <option value="">Empty cluster</option>
              </Select>
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

interface ClusterDeletePreview {
  name: string;
  students: number;
  assessments: number;
  runningAssessments: { fullName: string; registrationNumber: string }[];
  papers: number;
  questions: number;
  domains: number;
}

/** Permanently delete a cluster with everything in it; shows what goes and requires typing DELETE. */
function ClusterDeleteDialog({ cluster, onClose, onDeleted }: { cluster: ClusterRow | null; onClose: () => void; onDeleted: (slug: string) => void }) {
  const toast = useToast();
  const [typed, setTyped] = useState('');
  useEffect(() => setTyped(''), [cluster]);
  const preview = useQuery({
    queryKey: ['clusters', 'delete-preview', cluster?.slug],
    queryFn: () => api.get<ClusterDeletePreview>(`/admin/clusters/${cluster!.slug}/delete-preview`),
    enabled: Boolean(cluster),
    gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/clusters/${cluster!.slug}`, { confirm: typed }),
    onSuccess: () => {
      toast.success(`${cluster!.name} deleted`);
      onDeleted(cluster!.slug);
    },
    onError: (e) => {
      toast.error('Could not delete cluster', errorMessage(e));
      void preview.refetch();
    },
  });
  const p = preview.data;
  const blocked = Boolean(p && p.runningAssessments.length > 0);
  return (
    <Dialog
      open={Boolean(cluster)}
      onClose={onClose}
      size="md"
      title={`Delete ${cluster?.name ?? 'cluster'}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={remove.isPending}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => remove.mutate()} loading={remove.isPending} disabled={!p || blocked || typed !== BULK_DELETE_CONFIRMATION}>
            Delete cluster
          </Button>
        </>
      }
    >
      {preview.isLoading ? (
        <LoadingState />
      ) : preview.error ? (
        <ErrorState error={preview.error} />
      ) : p ? (
        <div className="space-y-3 text-sm text-ink-muted">
          <p>This permanently deletes the cluster, its student link and everything in it. It cannot be undone. Other clusters are not affected.</p>
          <ul className="list-disc space-y-0.5 pl-5 text-ink">
            <li>
              {p.students} student(s) with their {p.assessments} assessment(s), answers, marks and proctoring events
            </li>
            <li>
              {p.domains} domain(s), {p.questions} question(s) and {p.papers} question paper(s)
            </li>
            <li>The cluster's settings</li>
          </ul>
          {blocked ? (
            <Alert tone="danger" title="An assessment is running">
              {p.runningAssessments.map((s) => `${s.fullName} (${s.registrationNumber})`).join(', ')} {p.runningAssessments.length === 1 ? 'is' : 'are'} taking an assessment right now. Try again when it is
              submitted or paused.
            </Alert>
          ) : (
            <Field label={`Type ${BULK_DELETE_CONFIRMATION} to confirm`} required>
              {({ id }) => <Input id={id} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={BULK_DELETE_CONFIRMATION} />}
            </Field>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
