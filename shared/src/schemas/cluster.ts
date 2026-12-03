import { z } from 'zod';
import { DOMAIN_SLUG_PATTERN } from '../constants.js';

/** A cluster identifier, as used in the student link /c/<slug>. */
export const clusterSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, { error: 'Link name must be at least 2 characters' })
  .max(60, { error: 'Link name must be at most 60 characters' })
  .regex(DOMAIN_SLUG_PATTERN, { error: 'Use lower-case letters, digits and single hyphens' });

const clusterName = z
  .string({ error: 'Cluster name is required' })
  .trim()
  .min(2, { error: 'Cluster name must be at least 2 characters' })
  .max(120, { error: 'Cluster name must be at most 120 characters' })
  .regex(/[\p{L}\p{N}]/u, { error: 'Cluster name must contain letters or digits' });

export const clusterCreateSchema = z.object({
  name: clusterName,
  /** Optional; derived from the name when omitted. Cannot be changed later (it is the student link). */
  slug: z.union([z.literal('').transform(() => undefined), clusterSlugSchema]).optional(),
  /** Copy domains, questions, papers and settings from this cluster (by slug); empty when omitted. */
  copyFrom: z.union([z.literal('').transform(() => undefined), clusterSlugSchema]).optional(),
});
export type ClusterCreateInput = z.input<typeof clusterCreateSchema>;

export const clusterUpdateSchema = z.object({ name: clusterName });
