import { describe, expect, it } from 'vitest';
import { collegeKey, collegeMergeSchema, tidyCollegeName } from '../src/index.js';

describe('college names', () => {
  it('treats capitals, spacing, "&" and punctuation as the same college', () => {
    const key = collegeKey('Sathyabama College of Engineering and Technology');
    for (const v of ['SATHYABAMA COLLEGE OF ENGINEERING AND TECHNOLOGY', 'sathyabama  college of engineering and technology.', 'Sathyabama College of Engineering & Technology', ' Sathyabama College, of Engineering - and Technology ']) {
      expect(collegeKey(v)).toBe(key);
    }
    // Genuinely different text stays different (an admin merges those).
    expect(collegeKey('SATHYABAMA COLLEGE')).not.toBe(key);
  });

  it('tidies spacing but keeps the typed capitals', () => {
    expect(tidyCollegeName('  SRM   Institute  of Science ')).toBe('SRM Institute of Science');
  });

  it('validates a merge', () => {
    expect(collegeMergeSchema.parse({ from: ['A college', 'B college'], into: '  Final   College ' })).toEqual({ from: ['A college', 'B college'], into: 'Final College' });
    expect(collegeMergeSchema.safeParse({ from: [], into: 'Final College' }).success).toBe(false);
    expect(collegeMergeSchema.safeParse({ from: ['A'], into: ' x ' }).success).toBe(false);
  });
});
