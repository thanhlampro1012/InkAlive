/**
 * Tập trung toàn bộ kiểu dữ liệu & hằng số cho InkPhysicsWorld (v6).
 * Tách riêng giúp tránh vòng phụ thuộc giữa physicsWorld, vehicleBuilder và physicsRenderer.
 */

import Matter from 'matter-js';
import type { GhostFrame } from './vaultStore';
import type { Point2D, InkZone } from '../vision/inkPipeline';
import type { InkScene } from './inkScene';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
  size: number;
  isConfetti?: boolean;
  rot?: number;
  vRot?: number;
}

export interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface InkStain {
  x: number;
  y: number;
  seed: number;
  size: number;
}

export interface RuntimeStar {
  x: number;
  y: number;
  radius: number;
  collected: boolean;
}

export interface RuntimePortal {
  x: number;
  y: number;
  radius: number;
  pairId: number;
  /** Vị trí thứ tự trong cặp (0 hoặc 1) */
  slot: number;
}

export interface SeesawRig {
  bar: Matter.Body;
  pivot: Matter.Constraint;
  pivotX: number;
  pivotY: number;
  pivotRadius: number;
  initX: number;
  initY: number;
  initAngle: number;
  kind: 'seesaw' | 'hinge';
}

export type PlayEntityMode = 'auto' | 'ball' | 'vehicle';
export type VirtualControlAction = 'left' | 'right' | 'jump' | 'nitro';

export interface VehicleRig {
  chassis: Matter.Body;
  wheels: [Matter.Body, Matter.Body];
  axles: [Matter.Constraint, Matter.Constraint];
  wheelRadii: [number, number];
  wheelbase: number;
  /** Trọng tâm khung xe theo toạ độ bản vẽ gốc, để đặt mảnh mực đúng chỗ */
  paperOrigin?: Point2D;
}

export interface WinRunSummary {
  elapsedSec: number;
  hazardHits: number;
  usedDropAssist: boolean;
  ghostFrames: GhostFrame[];
  starsCollected: number;
  starsTotal: number;
  flipCount: number;
}

export interface GhostChallengeInfo {
  label: string;
  timeSec: number;
  frames: GhostFrame[];
}

export interface CampaignHudInfo {
  levelIndex: number;
  totalLevels: number;
  elapsedTotalSec: number;
  starsEarned: number;
}

export interface PhysicsCallbacks {
  onWin: (summary: WinRunSummary) => void;
  onHazardHit: () => void;
  onBounce?: () => void;
  onJump?: (isAirJump: boolean) => void;
  onFlip?: () => void;
  onImpact?: (intensity: number) => void;
  onDrop?: () => void;
  onStarCollect?: (collected: number, total: number) => void;
  onTurbo?: () => void;
  onNitro?: () => void;
  onFlipBonus?: (flipCount: number) => void;
  onPortalWarp?: () => void;
}

export interface StaticUpdateInfo {
  segmentCount: number;
  nudgedPlayer: boolean;
}

export interface PhysicsRenderState {
  width: number;
  height: number;
  now: number;
  reducedMotion: boolean;
  shakeStrength: number;
  backgroundCanvas: HTMLCanvasElement | null;
  scene: InkScene | null;
  /** Vết mực để lại sau mỗi lần chạm gai */
  stains: InkStain[];
  /** Nét đang vẽ thêm trong lúc chơi, chưa thành vật thể */
  /** Phóng chữ ghi bên lề khi tờ giấy hiện nhỏ trên điện thoại */
  hudScale: number;
  liveInk: HTMLCanvasElement | null;
  /** 0 → 1: bản vẽ đang tỉnh dậy; 1 là đã chơi */
  wake: number;
  lastHurtAt: number;
  lastStarAt: number;
  liveArActive: boolean;
  staticBodies: Matter.Body[];
  showDebugColliders: boolean;
  seesawRigs: SeesawRig[];
  starZones: RuntimeStar[];
  portals: RuntimePortal[];
  portalCooldownUntil: number;
  vehicleRig: VehicleRig | null;
  player: Matter.Body | null;
  spawnPoint: Point2D;
  goalZone: InkZone | null;
  trail: Point2D[];
  particles: Particle[];
  floatingTexts: FloatingText[];
  ghostEnabled: boolean;
  bestGhost: GhostFrame[] | null;
  challengeGhost: GhostChallengeInfo | null;
  arPulseUntil: number;
  flippedSec: number;
  stuckSec: number;
  runElapsedSec: number;
  won: boolean;
  winDeltaSec: number | null;
  bestRecordSec: number | null;
  usedDropAssist: boolean;
  hazardHitsThisRun: number;
  airJumpsLeft: number;
  nitro: number;
  tiltDeg: number;
  campaignHud: CampaignHudInfo | null;
}

export const FIXED_DT_MS = 1000 / 60;
export const FIXED_DT_SEC = 1 / 60;
export const MAX_FRAME_DT_MS = 50;
export const MAX_SUBSTEPS = 4;
export const MAX_BODY_SPEED = 14;
export const MAX_BOOST_SPEED = 16.5;
export const BALL_RADIUS = 15;

export function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function clampSpeed(body: Matter.Body, maxSpeed: number): void {
  const vx = body.velocity.x;
  const vy = body.velocity.y;
  const speedSq = vx * vx + vy * vy;
  if (speedSq > maxSpeed * maxSpeed) {
    const scale = maxSpeed / Math.sqrt(speedSq);
    Matter.Body.setVelocity(body, { x: vx * scale, y: vy * scale });
  }
}
