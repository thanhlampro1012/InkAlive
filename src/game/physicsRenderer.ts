/**
 * Bộ render Canvas 2D cho InkPhysicsWorld (v6):
 * - Tách toàn bộ đồ họa khỏi engine vật lý để dễ bảo trì & kiểm thử.
 * - Vẽ đầy đủ: Tường/Lò xo/Turbo/Bẫy, Bập Bênh & Cửa Xoay bản lề, Cổng Hồng xoáy, Sao Vàng,
 *   Ghost Kỷ lục (cyan), Ghost Đối thủ Challenge (hồng-vàng VS), Live Ghost Delta & Campaign HUD.
 */

import Matter from 'matter-js';
import type { GhostFrame } from './vaultStore';
import {
  BALL_RADIUS,
  normalizeAngle,
  type PhysicsRenderState,
  type RuntimePortal,
  type SeesawRig,
  type VehicleRig
} from './physicsTypes';

const STATIC_BODY_STYLES: Record<string, { fill: string; stroke: string }> = {
  'ink:wall': { fill: 'rgba(226, 232, 240, 0.92)', stroke: '#ffffff' },
  'ink:bounce': { fill: 'rgba(56, 189, 248, 0.9)', stroke: '#bae6fd' },
  'ink:turbo': { fill: 'rgba(6, 182, 212, 0.94)', stroke: '#a5f3fc' },
  'ink:hazard': { fill: 'rgba(239, 68, 68, 0.88)', stroke: '#fecaca' }
};
const DEFAULT_BODY_STYLE = { fill: '#94a3b8', stroke: '#e2e8f0' };

function drawStarCanvas(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  rot: number
): void {
  const innerR = outerR * 0.48;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const ang = (i * Math.PI) / 5 - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r);
    else ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
  }
  ctx.closePath();
  ctx.fillStyle = '#facc15';
  ctx.fill();
  ctx.strokeStyle = '#fef9c3';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function drawPortalCanvas(
  ctx: CanvasRenderingContext2D,
  portal: RuntimePortal,
  isPaired: boolean,
  coolingDown: boolean,
  now: number,
  reducedMotion: boolean
): void {
  const colorMain = portal.pairId === 0 ? '#ec4899' : '#e879f9';
  const colorSoft = portal.pairId === 0 ? 'rgba(236, 72, 153, 0.24)' : 'rgba(232, 121, 249, 0.24)';
  const pairLabel = !isPaired ? '?' : portal.pairId === 0 ? 'A' : 'B';
  const spin = reducedMotion ? 0 : now * 0.004 * (portal.pairId === 0 ? 1 : -1);

  ctx.save();
  ctx.globalAlpha = coolingDown ? 0.55 : 1;

  // Vòng hào quang ngoài
  ctx.beginPath();
  ctx.arc(portal.x, portal.y, portal.radius, 0, Math.PI * 2);
  ctx.fillStyle = colorSoft;
  ctx.fill();
  ctx.strokeStyle = colorMain;
  ctx.lineWidth = isPaired ? 3 : 2;
  if (!isPaired) ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Vòng xoáy bên trong
  ctx.save();
  ctx.translate(portal.x, portal.y);
  ctx.rotate(spin);
  ctx.strokeStyle = '#fdf2f8';
  ctx.lineWidth = 2;
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.arc(0, 0, portal.radius * 0.68, i * Math.PI, i * Math.PI + Math.PI * 0.58);
    ctx.stroke();
  }
  ctx.restore();

  // Nhãn cặp cổng
  ctx.fillStyle = '#fdf2f8';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pairLabel, portal.x, portal.y + 0.5);
  ctx.restore();
}

function drawSeesawOrHinge(ctx: CanvasRenderingContext2D, rig: SeesawRig): void {
  const verts = rig.bar.vertices;
  const isHinge = rig.kind === 'hinge';
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(verts[0].x, verts[0].y);
  for (let i = 1; i < verts.length; i++) {
    ctx.lineTo(verts[i].x, verts[i].y);
  }
  ctx.closePath();
  ctx.fillStyle = isHinge ? 'rgba(30, 41, 59, 0.96)' : 'rgba(51, 65, 85, 0.96)';
  ctx.fill();
  ctx.strokeStyle = isHinge ? '#f59e0b' : '#a3e635';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Cung mũi tên nhỏ báo hiệu Cửa Xoay / Con Lắc lệch tâm
  if (isHinge) {
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(rig.pivotX, rig.pivotY, rig.pivotRadius + 6, -Math.PI * 0.15, Math.PI * 0.65);
    ctx.stroke();
  }

  // Chốt bản lề tím cố định
  ctx.beginPath();
  ctx.arc(rig.pivotX, rig.pivotY, rig.pivotRadius * 0.72, 0, Math.PI * 2);
  ctx.fillStyle = '#9333ea';
  ctx.fill();
  ctx.strokeStyle = isHinge ? '#fef3c7' : '#f3e8ff';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(rig.pivotX, rig.pivotY, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.restore();
}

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

function renderGhostOverlay(
  ctx: CanvasRenderingContext2D,
  frames: GhostFrame[],
  elapsedSec: number,
  tag: string,
  colorStroke: string,
  colorFill: string,
  textColor: string
): void {
  const s = sampleGhostAt(frames, elapsedSec);
  if (!s) return;

  ctx.save();
  ctx.globalAlpha = 0.48;
  if (s.w1x !== undefined && s.w2x !== undefined) {
    ctx.strokeStyle = colorStroke;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(s.w1x, s.w1y ?? s.y);
    ctx.lineTo(s.x, s.y);
    ctx.lineTo(s.w2x, s.w2y ?? s.y);
    ctx.stroke();

    ctx.fillStyle = colorFill;
    ctx.lineWidth = 2.5;
    for (const [wx, wy] of [
      [s.w1x, s.w1y ?? s.y],
      [s.w2x, s.w2y ?? s.y]
    ]) {
      ctx.beginPath();
      ctx.arc(wx, wy, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = colorFill;
    ctx.strokeStyle = colorStroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(s.x, s.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(
      s.x + Math.cos(s.angle) * (BALL_RADIUS - 3),
      s.y + Math.sin(s.angle) * (BALL_RADIUS - 3)
    );
    ctx.stroke();
  }

  ctx.globalAlpha = 0.85;
  ctx.fillStyle = textColor;
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(tag, s.x, s.y - 22);
  ctx.restore();
}

function renderVehicle(ctx: CanvasRenderingContext2D, rig: VehicleRig): void {
  const { chassis, wheels, axles, wheelRadii } = rig;
  const parts = chassis.parts.length > 1 ? chassis.parts.slice(1) : [chassis];
  ctx.save();
  for (const part of parts) {
    const verts = part.vertices;
    ctx.beginPath();
    ctx.moveTo(verts[0].x, verts[0].y);
    for (let i = 1; i < verts.length; i++) ctx.lineTo(verts[i].x, verts[i].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(30, 41, 59, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  for (let i = 0; i < 2; i++) {
    const axle = axles[i];
    const wheel = wheels[i];
    const anchor = Matter.Constraint.pointAWorld(axle);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.lineTo(wheel.position.x, wheel.position.y);
    ctx.stroke();
  }

  for (let i = 0; i < 2; i++) {
    const wheel = wheels[i];
    const r = wheelRadii[i];
    ctx.save();
    ctx.translate(wheel.position.x, wheel.position.y);
    ctx.rotate(wheel.angle);

    const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, 2, 0, 0, r);
    grad.addColorStop(0, '#d8b4fe');
    grad.addColorStop(0.55, '#9333ea');
    grad.addColorStop(1, '#581c87');

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#f3e8ff';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(243, 232, 255, 0.85)';
    ctx.lineWidth = 2;
    for (let s = 0; s < 5; s++) {
      const ang = (s * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(ang) * (r - 3), Math.sin(ang) * (r - 3));
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, Math.max(3.5, r * 0.22), 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawCanvasHint(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  cx: number,
  cy: number,
  text: string
): void {
  ctx.save();
  ctx.font = '600 12px "Space Grotesk", sans-serif';
  const textW = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : text.length * 7;
  const bw = textW + 20;
  const bh = 26;
  const x = Math.max(12, Math.min(canvasW - bw - 12, cx - bw * 0.5));
  const y = Math.max(12, cy - bh * 0.5);
  const r = 13;

  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + bw - r, y);
  ctx.arc(x + bw - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + bh);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#e0f2fe';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + bw * 0.5, y + bh * 0.5 + 0.5);
  ctx.restore();
}

function drawSpeedrunHud(ctx: CanvasRenderingContext2D, state: PhysicsRenderState): void {
  const { width: w } = state;
  const label = `${state.runElapsedSec.toFixed(1)}s`;
  let deltaText = '';
  let deltaColor = '#94a3b8';

  const compareSec = state.challengeGhost ? state.challengeGhost.timeSec : state.bestRecordSec;
  if (state.won) {
    if (state.winDeltaSec !== null) {
      deltaText =
        state.winDeltaSec <= 0
          ? `${state.winDeltaSec.toFixed(2)}s`
          : `+${state.winDeltaSec.toFixed(2)}s`;
      deltaColor = state.winDeltaSec <= 0 ? '#4ade80' : '#fb923c';
    }
  } else if (compareSec !== null && compareSec > 0 && state.runElapsedSec > 0.2) {
    const diff = state.runElapsedSec - compareSec;
    deltaText = diff > 0 ? `+${diff.toFixed(1)}s` : `-${(-diff).toFixed(1)}s`;
    deltaColor = diff > 0 ? '#fb923c' : '#4ade80';
  }

  const boxW = deltaText ? 128 : 74;
  const boxH = 28;
  const x = w - 72 - boxW;
  const y = 20;
  const r = 14;
  ctx.save();
  ctx.fillStyle = state.won ? 'rgba(21, 128, 61, 0.9)' : 'rgba(15, 23, 42, 0.82)';
  ctx.strokeStyle = state.won ? 'rgba(134, 239, 172, 0.75)' : 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + boxW - r, y);
  ctx.arc(x + boxW - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + boxH);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.font = '600 12px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  if (deltaText) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(label, x + 12, y + boxH * 0.5 + 0.5);
    ctx.textAlign = 'right';
    ctx.fillStyle = deltaColor;
    ctx.fillText(deltaText, x + boxW - 10, y + boxH * 0.5 + 0.5);
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(label, x + boxW * 0.5, y + boxH * 0.5 + 0.5);
  }

  const liveStars = state.usedDropAssist
    ? 1
    : state.hazardHitsThisRun === 0
      ? 3
      : state.hazardHitsThisRun <= 2
        ? 2
        : 1;
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#facc15';
  ctx.fillText('★'.repeat(liveStars) + '☆'.repeat(3 - liveStars), x + boxW - 18, y + boxH + 12);

  ctx.beginPath();
  ctx.arc(x + boxW - 7, y + boxH + 11, 4, 0, Math.PI * 2);
  ctx.fillStyle = state.airJumpsLeft > 0 ? '#38bdf8' : 'rgba(148, 163, 184, 0.35)';
  ctx.fill();

  // Góc trên trái: Campaign HUD, Live Ghost Delta, Sao Vàng & Nitro (chừa rộng cho .live-ar-pill trên mobile 360px)
  let leftY = state.liveArActive ? 114 : 16;

  if (state.campaignHud) {
    const ch = state.campaignHud;
    const totalNow = ch.elapsedTotalSec + state.runElapsedSec;
    const text = `CD ${ch.levelIndex + 1}/${ch.totalLevels} • ${totalNow.toFixed(1)}s • ★${ch.starsEarned}`;
    const cw = Math.max(158, (typeof ctx.measureText === 'function' ? ctx.measureText(text).width : text.length * 7) + 18);
    ctx.fillStyle = 'rgba(30, 27, 75, 0.88)';
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(14, leftY, cw, 23);
    ctx.strokeRect(14, leftY, cw, 23);
    ctx.fillStyle = '#ede9fe';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(text, 14 + cw * 0.5, leftY + 12);
    leftY += 29;
  }

  // Live Ghost Delta so khoảng cách tới đích với Ghost đang chạy
  const refGhostFrames =
    state.ghostEnabled && state.goalZone
      ? state.challengeGhost?.frames ?? state.bestGhost
      : null;
  if (refGhostFrames && refGhostFrames.length >= 2 && state.goalZone && !state.won) {
    const playerPos = state.vehicleRig ? state.vehicleRig.chassis.position : state.player?.position;
    const ghostPos = sampleGhostAt(refGhostFrames, state.runElapsedSec);
    if (playerPos && ghostPos) {
      const pDist = Math.hypot(state.goalZone.x - playerPos.x, state.goalZone.y - playerPos.y);
      const gDist = Math.hypot(state.goalZone.x - ghostPos.x, state.goalZone.y - ghostPos.y);
      const leadPx = gDist - pDist;
      const gText =
        leadPx >= 8
          ? `▲ +${Math.round(leadPx)}px`
          : leadPx <= -8
            ? `▼ ${Math.round(leadPx)}px`
            : '● NGANG GHOST';
      const gColor = leadPx >= 8 ? '#4ade80' : leadPx <= -8 ? '#fb923c' : '#bae6fd';
      const gw = 112;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.strokeStyle = state.challengeGhost ? 'rgba(244, 114, 182, 0.72)' : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.fillRect(14, leftY, gw, 22);
      ctx.strokeRect(14, leftY, gw, 22);
      ctx.fillStyle = gColor;
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(gText, 14 + gw * 0.5, leftY + 11.5);
      leftY += 27;
    }
  }

  if (state.starZones.length > 0) {
    const collected = state.starZones.filter((s) => s.collected).length;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.strokeStyle =
      collected === state.starZones.length ? 'rgba(250, 204, 21, 0.85)' : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(14, leftY, 82, 24);
    ctx.strokeRect(14, leftY, 82, 24);
    ctx.fillStyle = '#fde047';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`★ ${collected}/${state.starZones.length}`, 55, leftY + 13);
    leftY += 30;
  }

  if (state.vehicleRig) {
    const nw = 114;
    const nh = 22;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(14, leftY, nw, nh);
    ctx.strokeRect(14, leftY, nw, nh);

    const fillW = Math.round(((nw - 6) * Math.max(0, Math.min(100, state.nitro))) / 100);
    if (fillW > 0) {
      const g = ctx.createLinearGradient(17, 0, 14 + nw - 3, 0);
      g.addColorStop(0, '#f97316');
      g.addColorStop(1, '#38bdf8');
      ctx.fillStyle = g;
      ctx.fillRect(17, leftY + 3, fillW, nh - 6);
    }

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`NITRO ${Math.round(state.nitro)}%`, 14 + nw * 0.5, leftY + nh * 0.5 + 0.5);
  }

  ctx.restore();
}

function drawGravityCompass(ctx: CanvasRenderingContext2D, cx: number, cy: number, tiltDeg: number): void {
  const rad = (tiltDeg * Math.PI) / 180;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.rotate(-rad);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(0, 11);
  ctx.lineTo(-5, 5);
  ctx.moveTo(0, 11);
  ctx.lineTo(5, 5);
  ctx.stroke();
  ctx.restore();
}

export function renderPhysicsScene(ctx: CanvasRenderingContext2D, state: PhysicsRenderState): void {
  const { width: w, height: h, now, reducedMotion } = state;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  if (state.shakeStrength > 0.2 && !reducedMotion) {
    ctx.translate(
      (Math.random() - 0.5) * state.shakeStrength * 2,
      (Math.random() - 0.5) * state.shakeStrength * 2
    );
  }

  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, w, h);
  if (state.backgroundCanvas) {
    ctx.save();
    ctx.globalAlpha = state.liveArActive ? 0.34 : 0.22;
    ctx.drawImage(state.backgroundCanvas, 0, 0, w, h);
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 45) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 45) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  for (const body of state.staticBodies) {
    if (body.label === 'ink:goal') continue;
    const style = STATIC_BODY_STYLES[body.label] ?? DEFAULT_BODY_STYLE;
    ctx.beginPath();
    const verts = body.vertices;
    ctx.moveTo(verts[0].x, verts[0].y);
    for (let i = 1; i < verts.length; i++) ctx.lineTo(verts[i].x, verts[i].y);
    ctx.closePath();
    ctx.fillStyle = style.fill;
    ctx.fill();
    if (state.showDebugColliders) {
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // Vẽ Bập Bênh & Cửa Xoay bản lề
  for (const rig of state.seesawRigs) {
    drawSeesawOrHinge(ctx, rig);
  }

  // Vẽ Cổng Dịch Chuyển Hồng
  if (state.portals.length > 0) {
    const pairCounts = new Map<number, number>();
    for (const p of state.portals) {
      pairCounts.set(p.pairId, (pairCounts.get(p.pairId) ?? 0) + 1);
    }
    const cooling = now < state.portalCooldownUntil;
    for (const p of state.portals) {
      drawPortalCanvas(ctx, p, (pairCounts.get(p.pairId) ?? 0) === 2, cooling, now, reducedMotion);
    }
  }

  // Vẽ Sao Vàng thu thập xoay lấp lánh
  for (let sIdx = 0; sIdx < state.starZones.length; sIdx++) {
    const st = state.starZones[sIdx];
    if (st.collected) continue;
    const pulse = reducedMotion ? 1 : 1 + Math.sin(now * 0.006 + sIdx) * 0.1;
    const rot = reducedMotion ? 0 : Math.sin(now * 0.0025 + sIdx) * 0.25;
    drawStarCanvas(ctx, st.x, st.y, st.radius * 0.85 * pulse, rot);
  }

  if (!state.vehicleRig) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(state.spawnPoint.x, state.spawnPoint.y, 18, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.85)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  if (state.goalZone) {
    const pulse = reducedMotion ? 1 : 1 + Math.sin(now * 0.006) * 0.12;
    ctx.save();
    ctx.beginPath();
    ctx.arc(state.goalZone.x, state.goalZone.y, state.goalZone.radius * pulse, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(34, 197, 94, 0.24)';
    ctx.fill();
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#dcfce7';
    ctx.font = '600 12px "Space Grotesk", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('GOAL', state.goalZone.x, state.goalZone.y + 4);
    ctx.restore();
  }

  if (!reducedMotion) {
    const trailColor = state.vehicleRig ? '192, 132, 252' : '250, 204, 21';
    for (let i = 1; i < state.trail.length; i++) {
      const alpha = (i / state.trail.length) * 0.42;
      ctx.strokeStyle = `rgba(${trailColor}, ${alpha})`;
      ctx.lineWidth = (i / state.trail.length) * (state.vehicleRig ? 7 : 10);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(state.trail[i - 1].x, state.trail[i - 1].y);
      ctx.lineTo(state.trail[i].x, state.trail[i].y);
      ctx.stroke();
    }
  }

  if (state.ghostEnabled) {
    if (state.bestGhost && state.bestGhost.length >= 2) {
      renderGhostOverlay(
        ctx,
        state.bestGhost,
        state.runElapsedSec,
        'GHOST',
        '#7dd3fc',
        'rgba(56, 189, 248, 0.35)',
        '#bae6fd'
      );
    }
    if (state.challengeGhost && state.challengeGhost.frames.length >= 2) {
      renderGhostOverlay(
        ctx,
        state.challengeGhost.frames,
        state.runElapsedSec,
        state.challengeGhost.label || 'VS',
        '#f472b6',
        'rgba(244, 114, 182, 0.36)',
        '#fbcfe8'
      );
    }
  }

  if (state.vehicleRig) {
    renderVehicle(ctx, state.vehicleRig);
  } else if (state.player) {
    const { x, y } = state.player.position;
    const grad = ctx.createRadialGradient(x - 5, y - 5, 2, x, y, 16);
    grad.addColorStop(0, '#fef08a');
    grad.addColorStop(0.6, '#f59e0b');
    grad.addColorStop(1, '#b45309');
    ctx.beginPath();
    ctx.arc(x, y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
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
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#090d16';
    ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, ft.x, ft.y);
    ctx.restore();
  }

  if (!reducedMotion && now < state.arPulseUntil) {
    const progress = 1 - (state.arPulseUntil - now) / 450;
    const scanY = progress * h;
    ctx.save();
    const grad = ctx.createLinearGradient(0, scanY - 26, 0, scanY + 6);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.35)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, scanY - 26, w, 32);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, scanY);
    ctx.lineTo(w, scanY);
    ctx.stroke();
    ctx.restore();
  }

  if (state.flippedSec > 0.75 && state.vehicleRig) {
    const pos = state.vehicleRig.chassis.position;
    drawCanvasHint(ctx, w, pos.x, Math.max(54, pos.y - 46), 'Lật xe! Nhấn Space để bật dậy');
  } else if (state.stuckSec > 3.5) {
    const pos = state.vehicleRig ? state.vehicleRig.chassis.position : state.player?.position;
    if (pos) {
      drawCanvasHint(ctx, w, pos.x, Math.max(54, pos.y - 44), 'Bị kẹt? Nhấn R hoặc bật Live-AR vẽ cầu');
    }
  }

  ctx.restore();

  drawSpeedrunHud(ctx, state);
  drawGravityCompass(ctx, w - 42, 42, state.tiltDeg);
}
