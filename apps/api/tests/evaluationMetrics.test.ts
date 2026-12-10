import { describe, expect, it } from 'vitest';
import { latencySummary, sourceMetrics } from '../src/evaluation/metrics.js';
import { corpus, questions } from '../src/evaluation/fixtures.js';

describe('retrieval benchmark metrics', () => {
  it('counts repeated relevant chunks once and preserves the first relevant rank', () => {
    expect(sourceMetrics(['irrelevant', 'a', 'a', 'b'], ['a', 'b', 'c'], 5))
      .toEqual({ recall: 2 / 3, precision: 2 / 5, reciprocalRank: 1 / 2 });
    expect(sourceMetrics(['a'], [], 5)).toBeNull();
    expect(sourceMetrics([], ['a'], 5)).toEqual({ recall: 0, precision: 0, reciprocalRank: 0 });
  });

  it('uses nearest-rank percentiles and reports the sample count', () => {
    expect(latencySummary(Array.from({ length: 20 }, (_, index) => 20 - index)))
      .toEqual({ samples: 20, p50: 10, p95: 19 });
    expect(latencySummary([4, 2, 3])).toEqual({ samples: 3, p50: 3, p95: null });
    expect(latencySummary([])).toEqual({ samples: 0, p50: null, p95: null });
  });

  it('keeps stable, unique judgments mapped to fixture sources', () => {
    expect(new Set(questions.map((item) => item.id)).size).toBe(44);
    for (const question of questions) {
      expect(question.reference.length).toBeGreaterThan(0);
      expect(question.expectedSources.every((source) => Object.hasOwn(corpus, source))).toBe(true);
      expect(question.expectedSources.length === 0).toBe(question.category === 'answer-not-found');
    }
  });
});
