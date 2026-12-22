import { describe, expect, it } from 'vitest';
import { gradeRun, scoreFromStars, type GradeInput } from '../src/app/gradeSheet';

const clean: GradeInput = {
  stars: 3,
  hazardHits: 0,
  usedDropAssist: false,
  starsCollected: 3,
  starsTotal: 3,
  flipCount: 0,
  elapsedSec: 12,
  isNewBest: false,
  hadRecord: false
};

describe('phiếu chấm điểm', () => {
  it('cho 10 khi sạch gai và đủ sao', () => {
    expect(gradeRun(clean).score).toBe(10);
  });

  it('trừ điểm khi sót sao, và lời phê nói đúng số sao còn thiếu', () => {
    const g = gradeRun({ ...clean, starsCollected: 1 });
    expect(g.score).toBe(9);
    expect(g.comment).toContain('2 ngôi sao');
  });

  it('nhắc đúng số lần ngã', () => {
    expect(gradeRun({ ...clean, stars: 1, hazardHits: 7 }).comment).toContain('7 lần');
  });

  it('không cho điểm cao khi nhấc nhân vật qua', () => {
    expect(gradeRun({ ...clean, usedDropAssist: true }).score).toBeLessThanOrEqual(6);
  });

  it('điểm trong vở không bao giờ dưới 5', () => {
    expect(scoreFromStars(1, 0, 3)).toBe(5);
  });
});
