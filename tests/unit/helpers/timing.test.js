// The unit suite's wall-clock budgets scale with how slow the machine is right now (tests/unit/helpers/timing.js).
import { describe, it, expect } from 'vitest';
import { slowdown, REFERENCE_MS } from './timing.js';

describe('slowdown(): wall-clock budgets on a busy machine', () => {
  it('is at least 1 and finite, and a budget scaled by it is never tighter than the budget', () => {
    const f = slowdown();
    expect(Number.isFinite(f)).toBe(true);
    expect(f).toBeGreaterThanOrEqual(1);
    expect(8 * f).toBeGreaterThanOrEqual(8);
    expect(REFERENCE_MS).toBeGreaterThan(0);
  });
});
