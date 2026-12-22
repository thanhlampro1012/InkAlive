/**
 * Vẽ màn chơi ngay trên tờ giấy của người chơi.
 *
 * Nét mực đứng yên, xe, bánh, sao, đích… đều là mảnh cắt từ chính bản vẽ (xem inkScene.ts).
 * File này chỉ đặt chúng đúng chỗ, thêm nhân vật Mực và vài ghi chú viết tay bên lề.
 */

import Matter from 'matter-js';
import type { GhostFrame } from './vaultStore';
import type { InkPiece } from './inkScene';
import {
  BALL_RADIUS,
  normalizeAngle,
  type InkStain,
  type PhysicsRenderState,
  type RuntimePortal,
  type SeesawRig,
  type VehicleRig
} from './physicsTypes';

const INK = '#1d1c24';
const PENCIL = '#7d786c';
const PAPER = '#faf7ee';
const HERO_ORANGE = '#f0761c';
const HAND = '"Patrick Hand", "Segoe Print", "Comic Sans MS", cursive';
/** Nhịp đổi khung của nét vẽ, chậm như phim hoạt hình vẽ tay */
const BOIL_MS = 190;

type Ctx = CanvasRenderingContext2D;
type Mood = 'calm' | 'happy' | 'scared' | 'hurt' | 'bored' | 'dizzy';

/** Số giả ngẫu nhiên ổn định theo hạt giống, để nét run mà không nhảy loạn. */
function noise(seed: number): number {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function jitter(seed: number, amount: number): number {
  return (noise(seed) - 0.5) * 2 * amount;
}

function roughCircle(ctx: Ctx, x: number, y: number, r: number, seed: number, rough = 1.2): void {
  const steps = Math.max(10, Math.round(r * 0.9));
  ctx.beginPath();
  for (let i = 0; i <= steps + 1; i++) {
    const a = (i / steps) * Math.PI * 2 + seed;
    const rr = r + jitter(seed + (i % steps) * 3.1, rough);
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
}

function roughLine(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, seed: number, rough = 1): void {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.round(len / 26));
  ctx.beginPath();
  ctx.moveTo(x1 + jitter(seed, rough), y1 + jitter(seed + 1, rough));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    ctx.lineTo(x1 + (x2 - x1) * t + jitter(seed + i * 2.3, rough), y1 + (y2 - y1) * t + jitter(seed + i * 5.9, rough));
  }
}

function drawPiece(ctx: Ctx, piece: InkPiece, x: number, y: number, angle: number, sx = 1, sy = 1): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(sx, sy);
  ctx.drawImage(piece.canvas, piece.x - piece.originX, piece.y - piece.originY);
  ctx.restore();
}

function note(ctx: Ctx, text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign): void {
  ctx.font = `400 ${size}px ${HAND}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  // Viền màu giấy giúp chữ vẫn đọc được khi nằm đè lên nét mực.
  if (typeof ctx.strokeText === 'function') {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, size * 0.22);
    ctx.strokeStyle = PAPER;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/* ---------- Nhân vật Mực ---------- */

const feel = { t: 0, vx: 0, vy: 0, squash: 0, squashV: 0, lookX: 0, lookY: 0 };

function updateFeel(now: number, vx: number, vy: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - feel.t) / 1000));
  if (now - feel.t > 400) {
    feel.squash = 0;
    feel.squashV = 0;
  } else {
    // Va đập làm đổi vận tốc đột ngột → người bẹp xuống rồi nảy lại.
    const hit = Math.abs(vy - feel.vy) + Math.abs(vx - feel.vx) * 0.5;
    if (hit > 2.6) feel.squashV += Math.min(9, hit * 1.1);
    feel.squashV += (-feel.squash * 260 - feel.squashV * 15) * dt;
    feel.squash = Math.max(-0.3, Math.min(0.42, feel.squash + feel.squashV * dt));
  }
  const speed = Math.hypot(vx, vy);
  const k = Math.min(1, dt * 9);
  const aim = Math.min(1, speed / 5);
  feel.lookX += ((speed > 0.3 ? (vx / speed) * aim : 0) - feel.lookX) * k;
  feel.lookY += ((speed > 0.3 ? (vy / speed) * aim : 0) - feel.lookY) * k;
  feel.vx = vx;
  feel.vy = vy;
  feel.t = now;
}

function drawFace(ctx: Ctx, r: number, mood: Mood, now: number, open: number): void {
  const gap = r * 0.43;
  const ey = -r * 0.14;
  const eyeW = r * 0.33;
  const eyeH = r * (mood === 'scared' ? 0.52 : 0.42);
  const blink = now % 3400 < 120 ? 0.12 : 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const side of [-1, 1]) {
    const ex = side * gap;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.4, r * 0.1);
    if (mood === 'happy') {
      ctx.beginPath();
      ctx.arc(ex, ey + r * 0.1, eyeW * 0.85, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
      continue;
    }
    if (mood === 'hurt') {
      const s = eyeW * 0.72;
      ctx.beginPath();
      ctx.moveTo(ex - s, ey - s);
      ctx.lineTo(ex + s, ey + s);
      ctx.moveTo(ex + s, ey - s);
      ctx.lineTo(ex - s, ey + s);
      ctx.stroke();
      continue;
    }
    const lid = Math.max(0.08, open * blink * (mood === 'bored' ? 0.5 : 1));
    ctx.beginPath();
    ctx.ellipse(ex, ey, eyeW, eyeH * lid, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#fffdf6';
    ctx.fill();
    ctx.stroke();
    if (lid > 0.3) {
      const spin = mood === 'dizzy' ? now * 0.012 + side : 0;
      const px = mood === 'dizzy' ? Math.cos(spin) * eyeW * 0.4 : feel.lookX * eyeW * 0.46;
      const py = mood === 'dizzy' ? Math.sin(spin) * eyeH * 0.4 : feel.lookY * eyeH * 0.46;
      ctx.beginPath();
      ctx.arc(ex + px, ey + py, r * (mood === 'scared' ? 0.12 : 0.17), 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }
  }

  ctx.lineWidth = Math.max(1.3, r * 0.09);
  ctx.strokeStyle = INK;
  ctx.beginPath();
  if (mood === 'happy') ctx.arc(0, r * 0.28, r * 0.26, 0.1, Math.PI - 0.1);
  else if (mood === 'scared') ctx.ellipse(0, r * 0.48, r * 0.13, r * 0.18, 0, 0, Math.PI * 2);
  else if (mood === 'hurt' || mood === 'dizzy') {
    ctx.moveTo(-r * 0.24, r * 0.46);
    ctx.quadraticCurveTo(-r * 0.1, r * 0.32, 0, r * 0.46);
    ctx.quadraticCurveTo(r * 0.12, r * 0.6, r * 0.24, r * 0.44);
  } else if (mood === 'bored') {
    ctx.moveTo(-r * 0.18, r * 0.44);
    ctx.lineTo(r * 0.18, r * 0.42);
  } else ctx.arc(0, r * 0.3, r * 0.17, 0.25, Math.PI - 0.25);
  if (open > 0.4) ctx.stroke();
}

/** Mực là chính chấm cam người chơi vẽ; nếu bản vẽ không có chấm cam thì vẽ một giọt mặc định. */
function drawHero(
  ctx: Ctx,
  piece: InkPiece | null,
  x: number,
  y: number,
  r: number,
  roll: number,
  mood: Mood,
  now: number,
  open: number,
  boil: number
): void {
  const sx = 1 + feel.squash * 0.8;
  const sy = 1 - feel.squash;
  ctx.save();
  ctx.translate(x, y + r * (1 - sy));
  ctx.scale(sx, sy);
  if (piece && piece.radius > 0) {
    const k = (r * 1.1) / piece.radius;
    ctx.save();
    ctx.rotate(roll);
    ctx.scale(k, k);
    ctx.drawImage(piece.canvas, piece.x - piece.originX, piece.y - piece.originY);
    ctx.restore();
  } else {
    roughCircle(ctx, 0, 0, r, boil + 4, 0.8);
    ctx.fillStyle = HERO_ORANGE;
    ctx.fill();
  }
  drawFace(ctx, r, mood, now, open);
  ctx.restore();
}

function heroMood(state: PhysicsRenderState, vy: number): Mood {
  if (state.won) return 'happy';
  if (state.now - state.lastHurtAt < 700) return 'hurt';
  if (state.flippedSec > 0.5) return 'dizzy';
  if (state.now - state.lastStarAt < 800) return 'happy';
  if (vy > 7.5) return 'scared';
  if (state.stuckSec > 3) return 'bored';
  return 'calm';
}

/* ---------- Vật thể ---------- */

function drawVehicle(ctx: Ctx, rig: VehicleRig, state: PhysicsRenderState, boil: number, open: number): void {
  const { chassis, wheels, wheelRadii } = rig;
  const scene = state.scene;
  const c = chassis.position;
  // Có cửa sổ thì Mực ngồi lọt trong đó, không thì ngồi trên nóc xe.
  const seat = scene?.seat ?? { x: 0, y: -10, radius: 0, inside: false };
  const r = seat.inside ? Math.min(17, Math.max(9, seat.radius * 1.06)) : 13;
  const sx = seat.x;
  const sy = seat.inside ? seat.y : seat.y - r * 0.72;

  updateFeel(state.now, chassis.velocity.x, chassis.velocity.y);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(chassis.angle);
  ctx.translate(sx, sy);
  drawHero(ctx, scene?.hero ?? null, 0, 0, r, 0, heroMood(state, chassis.velocity.y), state.now, open, boil);
  ctx.restore();

  if (scene?.chassis) {
    drawPiece(ctx, scene.chassis, c.x, c.y, chassis.angle);
  } else {
    const parts = chassis.parts.length > 1 ? chassis.parts.slice(1) : [chassis];
    ctx.fillStyle = INK;
    for (const part of parts) {
      ctx.beginPath();
      part.vertices.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
      ctx.closePath();
      ctx.fill();
    }
  }

  for (let i = 0; i < 2; i++) {
    const wheel = wheels[i];
    const r = wheelRadii[i];
    const piece = scene?.wheels[i];
    if (piece) {
      drawPiece(ctx, piece, wheel.position.x, wheel.position.y, wheel.angle);
    } else {
      roughCircle(ctx, wheel.position.x, wheel.position.y, r, boil + i * 9, 0.8);
      ctx.fillStyle = '#8a35d8';
      ctx.fill();
    }
    // Vài nét gạch nhạt để thấy bánh đang quay.
    ctx.save();
    ctx.translate(wheel.position.x, wheel.position.y);
    ctx.rotate(wheel.angle);
    ctx.strokeStyle = 'rgba(255, 250, 240, 0.78)';
    ctx.lineWidth = Math.max(1.6, r * 0.11);
    ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3 + 0.4;
      roughLine(ctx, Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2, Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.66, k + boil, 0.5);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawBar(ctx: Ctx, rig: SeesawRig, piece: { bar: InkPiece | null; pivot: InkPiece | null } | undefined): void {
  if (piece?.bar) {
    drawPiece(ctx, piece.bar, rig.bar.position.x, rig.bar.position.y, rig.bar.angle - rig.initAngle);
  } else {
    ctx.beginPath();
    rig.bar.vertices.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
  }
  if (piece?.pivot) {
    drawPiece(ctx, piece.pivot, rig.pivotX, rig.pivotY, rig.bar.angle - rig.initAngle);
  } else {
    ctx.beginPath();
    ctx.arc(rig.pivotX, rig.pivotY, rig.pivotRadius * 0.8, 0, Math.PI * 2);
    ctx.fillStyle = '#8a35d8';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(rig.pivotX, rig.pivotY, Math.max(2.4, rig.pivotRadius * 0.24), 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
}

function drawPortal(ctx: Ctx, p: RuntimePortal, paired: boolean, cooling: boolean, state: PhysicsRenderState): void {
  const turn = state.reducedMotion ? 0 : state.now * 0.0042 * (p.slot === 0 ? 1 : -1);
  const color = p.pairId === 0 ? '#e0368c' : '#b13be0';
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(turn);
  ctx.globalAlpha = cooling ? 0.5 : 1;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = 4.2;
  if (!paired) ctx.setLineDash([5, 7]);
  ctx.beginPath();
  // Một nét xoắn liền tay, giống cách trẻ con vẽ lốc xoáy.
  const turns = 2.6;
  const steps = 56;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2;
    const r = 2 + t * p.radius * 1.08 + Math.sin(a * 3 + turn * 2) * 0.7;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.stroke();
  ctx.restore();
  if (!paired) note(ctx, 'cần 2 cổng', p.x, p.y - p.radius - 14, 15, color, 'center');
}

function drawStar(ctx: Ctx, x: number, y: number, r: number, rot: number, fill: string | null): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * 0.46;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawGoal(ctx: Ctx, state: PhysicsRenderState, boil: number): void {
  const goal = state.goalZone;
  if (!goal) return;
  const { x, y, radius } = goal;
  const piece = state.scene?.goal;
  const breath = state.reducedMotion ? 1 : 1 + Math.sin(state.now * 0.0045) * 0.05;
  if (piece) drawPiece(ctx, piece, x, y, 0, breath, breath);
  else {
    roughCircle(ctx, x, y, radius * breath, boil, 1.4);
    ctx.fillStyle = '#1f9d4d';
    ctx.fill();
  }

  // Lá cờ cắm giữa vạch đích.
  const poleTop = y - radius - 26;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  roughLine(ctx, x, y + radius * 0.35, x, poleTop, 3 + boil * 0.7, 0.6);
  ctx.stroke();
  const wave = state.reducedMotion ? 0 : Math.sin(state.now * (state.won ? 0.02 : 0.007));
  ctx.beginPath();
  ctx.moveTo(x, poleTop + 1);
  ctx.quadraticCurveTo(x + 13, poleTop + 2 + wave * 3, x + 27, poleTop + 9 + wave * 2);
  ctx.quadraticCurveTo(x + 13, poleTop + 12 + wave * 3, x, poleTop + 19);
  ctx.closePath();
  ctx.fillStyle = state.won ? '#f5c518' : '#e8452c';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawStain(ctx: Ctx, s: InkStain): void {
  ctx.beginPath();
  const lobes = 11;
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const r = s.size * (0.62 + noise(s.seed + (i % lobes)) * 0.6);
    const px = s.x + Math.cos(a) * r;
    const py = s.y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.quadraticCurveTo(s.x + Math.cos(a - 0.28) * r * 0.9, s.y + Math.sin(a - 0.28) * r * 0.9, px, py);
  }
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    const a = noise(s.seed + 40 + i) * Math.PI * 2;
    const d = s.size * (1.25 + noise(s.seed + 60 + i) * 1.3);
    ctx.beginPath();
    ctx.arc(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 1.2 + noise(s.seed + 80 + i) * 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ---------- Bóng kỷ lục ---------- */

function sampleGhostAt(
  frames: GhostFrame[],
  elapsedSec: number
): { x: number; y: number; angle: number; w1x?: number; w1y?: number; w2x?: number; w2y?: number } | null {
  if (frames.length < 2) return null;
  const last = frames[frames.length - 1];
  if (elapsedSec > last.t + 0.5) return null;

  let idx = 0;
  while (idx < frames.length - 2 && frames[idx + 1].t < elapsedSec) idx++;
  const a = frames[idx];
  const b = frames[Math.min(frames.length - 1, idx + 1)];
  const span = Math.max(0.001, b.t - a.t);
  const f = Math.max(0, Math.min(1, (elapsedSec - a.t) / span));

  const out: { x: number; y: number; angle: number; w1x?: number; w1y?: number; w2x?: number; w2y?: number } = {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    angle: a.angle + normalizeAngle(b.angle - a.angle) * f
  };
  if (a.w1x !== undefined && b.w1x !== undefined) {
    out.w1x = a.w1x + (b.w1x - a.w1x) * f;
    out.w1y = (a.w1y ?? out.y) + ((b.w1y ?? out.y) - (a.w1y ?? out.y)) * f;
    out.w2x = (a.w2x ?? out.x) + ((b.w2x ?? out.x) - (a.w2x ?? out.x)) * f;
    out.w2y = (a.w2y ?? out.y) + ((b.w2y ?? out.y) - (a.w2y ?? out.y)) * f;
  }
  return out;
}

/** Bóng kỷ lục là nét bút chì phác, để không lẫn với mực thật. */
function drawGhost(ctx: Ctx, frames: GhostFrame[], t: number, tag: string, color: string, boil: number): void {
  const s = sampleGhostAt(frames, t);
  if (!s) return;
  ctx.save();
  ctx.globalAlpha = 0.62;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  if (s.w1x !== undefined && s.w2x !== undefined) {
    const w1y = s.w1y ?? s.y;
    const w2y = s.w2y ?? s.y;
    for (const [x1, y1, x2, y2] of [
      [s.w1x, w1y, s.x, s.y - 10],
      [s.x, s.y - 10, s.w2x, w2y]
    ]) {
      roughLine(ctx, x1, y1, x2, y2, boil + x1 * 0.001, 1);
      ctx.stroke();
    }
    roughCircle(ctx, s.w1x, w1y, 17, boil, 1);
    ctx.stroke();
    roughCircle(ctx, s.w2x, w2y, 17, boil + 5, 1);
    ctx.stroke();
  } else {
    roughCircle(ctx, s.x, s.y, BALL_RADIUS, boil, 1.1);
    ctx.stroke();
    roughCircle(ctx, s.x, s.y, BALL_RADIUS - 2, boil + 11, 1.4);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.9;
  note(ctx, tag, s.x, s.y - 34, 15, color, 'center');
  ctx.restore();
}

/* ---------- Ghi chú bên lề ---------- */

function formatSec(sec: number): string {
  return sec.toFixed(1).replace('.', ',');
}

function drawMarginNotes(ctx: Ctx, state: PhysicsRenderState, boil: number): void {
  const k = state.hudScale;
  const w = state.width / k;
  const left = k > 1 ? 34 : 22;
  const compareSec = state.challengeGhost ? state.challengeGhost.timeSec : state.bestRecordSec;
  ctx.save();
  ctx.scale(k, k);
  note(ctx, `${formatSec(state.runElapsedSec)} giây`, w - left, 30, 27, INK, 'right');
  if (compareSec !== null && compareSec > 0 && !state.won) {
    note(ctx, `kỷ lục ${formatSec(compareSec)}`, w - left, 54, 17, PENCIL, 'right');
  }

  let y = 30;
  if (state.campaignHud) {
    const c = state.campaignHud;
    note(ctx, `Trang ${c.levelIndex + 1}/${c.totalLevels}, tổng ${formatSec(c.elapsedTotalSec + state.runElapsedSec)} giây`, left, y, 18, PENCIL, 'left');
    y += 28;
  }

  if (state.starZones.length > 0) {
    state.starZones.forEach((st, i) => {
      drawStar(ctx, left + 12 + i * 29, y, 11, jitter(i + 3, 0.2), st.collected ? '#f7c815' : null);
    });
    y += 30;
  }

  if (state.vehicleRig) {
    // Ống mực tăng tốc: vơi dần khi giữ Shift, đầy lại khi nhào lộn hoặc ăn sao.
    const tw = 96;
    const level = Math.max(0, Math.min(100, state.nitro)) / 100;
    ctx.fillStyle = '#12b3cf';
    ctx.fillRect(left + 3, y - 5, (tw - 6) * level, 10);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    for (const [x1, y1, x2, y2] of [
      [left, y - 8, left + tw, y - 8],
      [left + tw, y - 8, left + tw, y + 8],
      [left + tw, y + 8, left, y + 8],
      [left, y + 8, left, y - 8]
    ]) {
      roughLine(ctx, x1, y1, x2, y2, boil * 0.4 + x1 + y2, 0.7);
      ctx.stroke();
    }
    note(ctx, 'Shift', left + tw + 10, y, 16, PENCIL, 'left');
    y += 30;
  }

  const ghost = state.ghostEnabled && state.goalZone ? state.challengeGhost?.frames ?? state.bestGhost : null;
  if (ghost && ghost.length >= 2 && state.goalZone && !state.won && state.runElapsedSec > 0.6) {
    const me = state.vehicleRig ? state.vehicleRig.chassis.position : state.player?.position;
    const other = sampleGhostAt(ghost, state.runElapsedSec);
    if (me && other) {
      const lead =
        Math.hypot(state.goalZone.x - other.x, state.goalZone.y - other.y) -
        Math.hypot(state.goalZone.x - me.x, state.goalZone.y - me.y);
      if (Math.abs(lead) > 24) {
        note(ctx, lead > 0 ? 'đang dẫn trước' : 'đang bị bỏ lại', left, y, 18, lead > 0 ? '#1c8a45' : '#c9481f', 'left');
      }
    }
  }
  ctx.restore();
}

/** Mũi tên nhỏ chạy dọc nét tăng tốc, cho biết sẽ bị đẩy về phía nào. */
function drawTurboFlow(ctx: Ctx, body: Matter.Body, now: number, still: boolean): void {
  const angle = body.angle;
  let ux = Math.cos(angle);
  let uy = Math.sin(angle);
  if (ux < 0) {
    ux = -ux;
    uy = -uy;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of body.vertices) {
    const d = (v.x - body.position.x) * ux + (v.y - body.position.y) * uy;
    min = Math.min(min, d);
    max = Math.max(max, d);
  }
  if (max - min < 30) return;
  const phase = still ? 0 : (now * 0.06) % 26;
  ctx.strokeStyle = 'rgba(255, 253, 246, 0.92)';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let d = min + 8 + phase; d < max - 6; d += 26) {
    const x = body.position.x + ux * d;
    const y = body.position.y + uy * d;
    ctx.beginPath();
    ctx.moveTo(x - ux * 4 - uy * 4, y - uy * 4 + ux * 4);
    ctx.lineTo(x + ux * 2, y + uy * 2);
    ctx.lineTo(x - ux * 4 + uy * 4, y - uy * 4 - ux * 4);
    ctx.stroke();
  }
}

export function renderPhysicsScene(ctx: Ctx, state: PhysicsRenderState): void {
  const { width: w, height: h, now, reducedMotion, scene } = state;
  const boilStep = reducedMotion ? 0 : Math.floor(now / BOIL_MS);
  const boil = boilStep % 7;
  const open = Math.max(0, Math.min(1, (state.wake - 0.25) / 0.45));
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  if (state.shakeStrength > 0.2 && !reducedMotion) {
    ctx.translate((Math.random() - 0.5) * state.shakeStrength * 1.6, (Math.random() - 0.5) * state.shakeStrength * 1.6);
  }

  ctx.fillStyle = PAPER;
  ctx.fillRect(-8, -8, w + 16, h + 16);
  if (scene) {
    ctx.drawImage(scene.paper, 0, 0, w, h);
  } else if (state.backgroundCanvas) {
    ctx.drawImage(state.backgroundCanvas, 0, 0, w, h);
  }

  if (state.stains.length > 0) {
    ctx.save();
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = '#d9641a';
    for (const s of state.stains) drawStain(ctx, s);
    ctx.restore();
  }

  if (scene) {
    const frame = scene.inkFrames[boilStep % scene.inkFrames.length];
    ctx.drawImage(frame, 0, 0, w, h);
  }
  if (state.liveInk) ctx.drawImage(state.liveInk, 0, 0, w, h);

  for (const body of state.staticBodies) {
    if (body.label === 'ink:turbo') drawTurboFlow(ctx, body, now, reducedMotion);
    if (state.showDebugColliders && body.label !== 'ink:goal') {
      ctx.beginPath();
      body.vertices.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
      ctx.closePath();
      ctx.strokeStyle = '#ff3d7f';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  if (state.portals.length > 0) {
    const pairCounts = new Map<number, number>();
    for (const p of state.portals) pairCounts.set(p.pairId, (pairCounts.get(p.pairId) ?? 0) + 1);
    const cooling = now < state.portalCooldownUntil;
    for (const p of state.portals) drawPortal(ctx, p, (pairCounts.get(p.pairId) ?? 0) === 2, cooling, state);
  }

  state.seesawRigs.forEach((rig, i) => drawBar(ctx, rig, scene?.bars[i]));

  state.starZones.forEach((st, i) => {
    if (st.collected) return;
    const bob = reducedMotion ? 0 : Math.sin(now * 0.0036 + i * 1.7) * 3.2;
    const rot = reducedMotion ? 0 : Math.sin(now * 0.0024 + i) * 0.16;
    const piece = scene?.stars[i];
    if (piece) drawPiece(ctx, piece, st.x, st.y + bob, rot);
    else drawStar(ctx, st.x, st.y + bob, st.radius, rot, '#f7c815');
  });

  drawGoal(ctx, state, boil);

  if (state.ghostEnabled) {
    if (state.bestGhost && state.bestGhost.length >= 2) {
      drawGhost(ctx, state.bestGhost, state.runElapsedSec, 'kỷ lục', PENCIL, boil);
    }
    if (state.challengeGhost && state.challengeGhost.frames.length >= 2) {
      drawGhost(ctx, state.challengeGhost.frames, state.runElapsedSec, state.challengeGhost.label || 'đối thủ', '#c2417c', boil);
    }
  }

  if (!reducedMotion && state.trail.length > 2) {
    ctx.fillStyle = state.vehicleRig ? 'rgba(125, 120, 108, 0.5)' : 'rgba(224, 103, 26, 0.55)';
    for (let i = 0; i < state.trail.length; i += 3) {
      const k = i / state.trail.length;
      ctx.beginPath();
      ctx.arc(state.trail[i].x + jitter(i, 1.6), state.trail[i].y + jitter(i + 9, 1.6), 0.8 + k * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (state.vehicleRig) {
    drawVehicle(ctx, state.vehicleRig, state, boil, open);
  } else if (state.player) {
    const { position, velocity, angle } = state.player;
    updateFeel(now, velocity.x, velocity.y);
    // Lúc tỉnh dậy, Mực nhún một cái rồi mới lăn.
    const hop = state.wake < 1 && !reducedMotion ? Math.sin(Math.max(0, state.wake - 0.55) * (Math.PI / 0.45)) * 13 : 0;
    drawHero(ctx, scene?.hero ?? null, position.x, position.y - hop, BALL_RADIUS + 1.5, angle, heroMood(state, velocity.y), now, open, boil);
  }

  for (const p of state.particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.fillStyle = p.color;
    if (p.isConfetti) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot ?? 0);
      ctx.fillRect(-p.size * 0.6, -p.size * 0.35, p.size * 1.2, p.size * 0.7);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  for (const ft of state.floatingTexts) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - ft.life / ft.maxLife);
    note(ctx, ft.text, ft.x, ft.y, 21, ft.color, 'center');
    ctx.restore();
  }

  if (state.flippedSec > 0.75 && state.vehicleRig) {
    const pos = state.vehicleRig.chassis.position;
    note(ctx, 'Lật rồi! Bấm Space để bật dậy', Math.max(130, Math.min(w - 130, pos.x)), Math.max(54, pos.y - 58), 19, '#c9481f', 'center');
  } else if (state.stuckSec > 3.5 && !state.won) {
    const pos = state.vehicleRig ? state.vehicleRig.chassis.position : state.player?.position;
    if (pos) {
      note(ctx, 'Kẹt à? Bấm R, hoặc vẽ thêm một cây cầu', Math.max(160, Math.min(w - 160, pos.x)), Math.max(54, pos.y - 48), 19, PENCIL, 'center');
    }
  }
  ctx.restore();

  drawMarginNotes(ctx, state, boil);
}
