import { z } from 'zod';

/**
 * Students type their college name freely, so the same college arrives as "SRM INSTITUTE OF
 * SCIENCE AND TECHNOLOGY", "SRM Institute of science and technology", "SRM Institute of Science
 * & Technology." … Names that differ only in letter case, spacing, "&"/"and" or punctuation share
 * one key and are treated as one college in filters. Other variants (typos, campus suffixes) are
 * joined by an admin with "Merge college names".
 */
export function collegeKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[\s.,\-()]+/g, ' ')
    .trim();
}

/** Tidy spacing in a typed college name (keeps the student's capitalisation). */
export function tidyCollegeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export const collegeMergeSchema = z.object({
  /** Exact college names (as stored) to replace. */
  from: z.array(z.string().max(200)).min(1, { error: 'Select the college names to merge' }).max(1000),
  /** The single name they all become. */
  into: z
    .string({ error: 'Enter the college name to keep' })
    .transform(tidyCollegeName)
    .pipe(z.string().min(2, { error: 'College name must be at least 2 characters' }).max(200, { error: 'College name must be at most 200 characters' })),
});
export type CollegeMergeInput = z.input<typeof collegeMergeSchema>;
