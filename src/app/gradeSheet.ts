/**
 * Chấm điểm một lượt chạy như bài kiểm tra trên lớp: một con số bút đỏ và một câu lời phê.
 * Lời phê luôn bám vào chuyện vừa xảy ra thật trong lượt chơi.
 */

export interface GradeInput {
  stars: 1 | 2 | 3;
  hazardHits: number;
  usedDropAssist: boolean;
  starsCollected: number;
  starsTotal: number;
  flipCount: number;
  elapsedSec: number;
  isNewBest: boolean;
  hadRecord: boolean;
}

export interface Grade {
  score: number;
  comment: string;
}

export function scoreFromStars(stars: number, starsCollected = 0, starsTotal = 0): number {
  const base = stars >= 3 ? 10 : stars === 2 ? 8 : 6;
  const missedStars = starsTotal > 0 && starsCollected < starsTotal;
  return Math.max(5, missedStars ? base - 1 : base);
}

export function gradeRun(run: GradeInput): Grade {
  const score = scoreFromStars(run.stars, run.starsCollected, run.starsTotal);
  const missing = run.starsTotal - run.starsCollected;

  if (run.usedDropAssist) {
    return { score: Math.min(score, 6), comment: 'Hình như có ai nhấc em qua? Em tự đi lại cho cô xem.' };
  }
  if (run.hazardHits >= 5) {
    return { score, comment: `Ngã ${run.hazardHits} lần vẫn đứng dậy. Cô rất thích điều đó.` };
  }
  if (run.hazardHits > 0) {
    return { score, comment: `Em còn vướng gai ${run.hazardHits} lần. Bình tĩnh hơn một chút nhé.` };
  }
  if (missing > 0) {
    return { score, comment: missing === 1 ? 'Bài tốt, nhưng còn bỏ sót một ngôi sao.' : `Đi nhanh quá, sót tới ${missing} ngôi sao rồi.` };
  }
  if (run.flipCount >= 2) {
    return { score, comment: `Nhào lộn ${run.flipCount} vòng! Cô xem mà thót cả tim.` };
  }
  if (run.isNewBest && run.hadRecord) {
    return { score, comment: 'Nhanh hơn hẳn lần trước. Em tiến bộ rõ lắm!' };
  }
  if (run.elapsedSec < 6) {
    return { score, comment: 'Gọn gàng, nhanh nhẹn. Cô chưa kịp chớp mắt.' };
  }
  return { score, comment: 'Giỏi lắm! Em vẽ chắc tay và chạy rất khéo.' };
}
