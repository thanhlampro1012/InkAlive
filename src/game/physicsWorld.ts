import Matter from 'matter-js';
import type { GhostFrame } from './vaultStore';
import type { DetectedVehicle, InkScanResult, InkZone, Point2D } from '../vision/inkPipeline';
import {
  BALL_RADIUS,
  FIXED_DT_MS,
  FIXED_DT_SEC,
  MAX_BODY_SPEED,
  MAX_BOOST_SPEED,
  MAX_FRAME_DT_MS,
  MAX_SUBSTEPS,
  clampSpeed,
  normalizeAngle,
  type CampaignHudInfo,
  type FloatingText,
  type InkStain,
  type GhostChallengeInfo,
  type Particle,
  type PhysicsCallbacks,
  type PlayEntityMode,
  type RuntimePortal,
  type RuntimeStar,
  type SeesawRig,
  type StaticUpdateInfo,
  type VehicleRig,
  type VirtualControlAction,
  type WinRunSummary
} from './physicsTypes';
import {
  buildSeesawRigsFromScan,
  buildStaticBodiesFromScan,
  createVehicleRig,
  resolvePlayerOverlapInWorld,
  scaleVehicleSpec
} from './vehicleBuilder';
import { renderPhysicsScene } from './physicsRenderer';
import { buildInkScene, type InkScene, type RectCut } from './inkScene';

export type {
  CampaignHudInfo,
  GhostChallengeInfo,
  PhysicsCallbacks,
  PlayEntityMode,
  StaticUpdateInfo,
  VirtualControlAction,
  WinRunSummary
};

/** Tốc độ chạy bình thường của Mực (px mỗi khung hình 60 Hz). */
const RUN_SPEED = 5;

export class InkPhysicsWorld {
  private readonly canvas: HTMLCanvasElement;
  /** Kích thước thế giới vật lý, không đổi dù canvas được vẽ ở độ phân giải cao hơn */
  private readonly worldW: number;
  private readonly worldH: number;
  private renderScale = 1;
  private hudScale = 1;
  private running = true;
  private wakeStart = 0;
  private wakeUntil = 0;
  private scene: InkScene | null = null;
  private stains: InkStain[] = [];
  private liveInk: HTMLCanvasElement | null = null;
  private lastHurtAt = -1e9;
  private lastStarAt = -1e9;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly engine: Matter.Engine;
  private readonly callbacks: PhysicsCallbacks;

  private player: Matter.Body | null = null;
  private vehicleRig: VehicleRig | null = null;
  private scaledVehicleSpec: DetectedVehicle | null = null;
  private preferredMode: PlayEntityMode = 'auto';

  private borderBodies: Matter.Body[] = [];
  private staticBodies: Matter.Body[] = [];
  private seesawRigs: SeesawRig[] = [];
  private starZones: RuntimeStar[] = [];
  private portals: RuntimePortal[] = [];
  private portalCooldownUntil = 0;
  private ghostEnabled = true;
  private challengeGhost: GhostChallengeInfo | null = null;
  private campaignHud: CampaignHudInfo | null = null;

  private spawnPoint: Point2D = { x: 110, y: 120 };
  private goalZone: InkZone | null = null;
  private goalMissingTicks = 0;
  private backgroundCanvas: HTMLCanvasElement | null = null;

  private showDebugColliders = false;
  private controlsPaused = false;
  private reducedMotion = false;
  private won = false;
  private slowMoUntil = 0;
  private runElapsedSec = 0;
  private hazardHitsThisRun = 0;
  private usedDropAssist = false;
  private flipCount = 0;
  private nitro = 50;
  private airborneRotAccum = 0;
  private lastChassisAngle = 0;
  private ghostRecordTick = 0;
  private currentRunGhost: GhostFrame[] = [];
  private bestGhost: GhostFrame[] | null = null;
  private bestRecordSec: number | null = null;
  private winDeltaSec: number | null = null;
  private boostCapUntil = 0;
  private tiltDeg = 0;
  private readonly keys = new Set<string>();
  private readonly virtualControls = new Set<VirtualControlAction>();
  private readonly trail: Point2D[] = [];
  private readonly particles: Particle[] = [];
  private readonly floatingTexts: FloatingText[] = [];

  private lastJumpAt = 0;
  private jumpBufferUntil = 0;
  private lastBounceAt = 0;
  private lastTurboAt = 0;
  private lastNitroSoundAt = 0;
  private lastImpactAt = 0;
  private groundedUntil = 0;
  private wheelGroundedUntil = 0;
  private flipNoDampUntil = 0;
  private hazardCooldownUntil = 0;
  private airJumpsLeft = 1;
  private pendingRespawn = false;
  private pendingBounce: { pushX: number; pushY: number; alignment: number } | null = null;
  private pendingTurbo: { tx: number; ty: number } | null = null;
  private arPulseUntil = 0;
  private liveArActive = false;
  private flippedSec = 0;
  private stuckSec = 0;
  private shakeStrength = 0;

  private rafId: number | null = null;
  private lastFrame: number | null = null;
  private accumulatorMs = 0;
  private pointerDownOrigin: { id: number; x: number; y: number } | null = null;

  private readonly handleKeyDown: (e: KeyboardEvent) => void;
  private readonly handleKeyUp: (e: KeyboardEvent) => void;
  private readonly handleWindowBlur: () => void;
  private readonly handleVisibilityChange: () => void;
  private readonly handleCanvasPointerDown: (e: PointerEvent) => void;
  private readonly handleCanvasPointerUp: (e: PointerEvent) => void;
  private readonly handleCollisionActive: (e: Matter.IEventCollision<Matter.Engine>) => void;
  private readonly handleCollisionStart: (e: Matter.IEventCollision<Matter.Engine>) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: PhysicsCallbacks) {
    this.canvas = canvas;
    this.worldW = canvas.width;
    this.worldH = canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Không khởi tạo được Canvas 2D cho sân chơi vật lý.');
    this.ctx = ctx;
    this.callbacks = callbacks;

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: 1.15, scale: 0.001 },
      positionIterations: 8,
      velocityIterations: 6
    });

    this.handleKeyDown = (e: KeyboardEvent) => {
      if (this.controlsPaused || !this.running) return;
      const target = e.target as HTMLElement | null;
      if (target && typeof target.closest === 'function') {
        if (target.closest('input, textarea, select, [contenteditable="true"]')) {
          return;
        }
        // Giữ WCAG kích hoạt nút / accordion bằng Space và điều hướng tablist bằng mũi tên
        if (target.closest('button, a, summary')) {
          if (e.code === 'Space') return;
          if (
            target.closest('[role="tab"]') &&
            (e.code === 'ArrowLeft' || e.code === 'ArrowRight')
          ) {
            return;
          }
        }
      }
      const code = e.code;
      if (
        [
          'ArrowLeft',
          'ArrowRight',
          'KeyA',
          'KeyD',
          'Space',
          'ArrowUp',
          'KeyW',
          'ShiftLeft',
          'ShiftRight'
        ].includes(code)
      ) {
        this.keys.add(code);
        if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
          e.preventDefault();
          // Edge-triggered: không kích hoạt nhảy lặp / đốt air-jump khi giữ chặt phím
          if (!e.repeat) {
            this.requestJump();
          }
        }
      }
    };

    this.handleKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') this.cutJumpShort();
    };

    this.handleWindowBlur = () => {
      this.keys.clear();
      this.virtualControls.clear();
      this.pointerDownOrigin = null;
    };

    this.handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.keys.clear();
        this.virtualControls.clear();
        this.lastFrame = null;
      }
    };

    // Phân biệt chạm thả bi với vuốt cuộn trang (mobile) và bỏ qua chuột phải / khi tạm dừng
    this.handleCanvasPointerDown = (e: PointerEvent) => {
      if (this.controlsPaused) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.pointerDownOrigin = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };

    this.handleCanvasPointerUp = (e: PointerEvent) => {
      if (this.controlsPaused) {
        this.pointerDownOrigin = null;
        return;
      }
      if (!this.pointerDownOrigin || this.pointerDownOrigin.id !== e.pointerId) return;
      const moveDist = Math.hypot(
        e.clientX - this.pointerDownOrigin.x,
        e.clientY - this.pointerDownOrigin.y
      );
      this.pointerDownOrigin = null;
      if (moveDist > 10) return;

      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      // offsetX/Y đã tính sẵn cả lúc tờ giấy bị nghiêng trên màn hình
      const flat = this.canvas.clientWidth > 0 && Number.isFinite(e.offsetX);
      const x = flat
        ? (e.offsetX / this.canvas.clientWidth) * this.worldW
        : ((e.clientX - rect.left) / rect.width) * this.worldW;
      const y = flat
        ? (e.offsetY / this.canvas.clientHeight) * this.worldH
        : ((e.clientY - rect.top) / rect.height) * this.worldH;
      this.dropPlayerAt(x, y);
    };

    this.handleCollisionActive = (event) => {
      this.markGroundContact(event.pairs);
    };

    this.handleCollisionStart = (event) => {
      if (!this.player && !this.vehicleRig) return;
      this.markGroundContact(event.pairs);

      for (const pair of event.pairs) {
        const aIsPlayer = this.isPlayerBody(pair.bodyA);
        const bIsPlayer = this.isPlayerBody(pair.bodyB);
        if (aIsPlayer === bIsPlayer) continue;

        const playerPart = aIsPlayer ? pair.bodyA : pair.bodyB;
        const other = aIsPlayer ? pair.bodyB : pair.bodyA;
        const pos = this.getPrimaryPosition();
        if (!pos) continue;

        if (other.label === 'ink:bounce') {
          const now = performance.now();
          if (now - this.lastBounceAt < 140) continue;
          this.lastBounceAt = now;

          // Matter.js 0.20: collision.normal hướng từ bodyB -> bodyA, nên hướng đẩy người chơi ra là +normal khi aIsPlayer, -normal khi bIsPlayer!
          const up = this.getUpVector();
          const normal = pair.collision.normal;
          const sign = aIsPlayer ? 1 : -1;
          const pushX = normal.x * sign;
          const pushY = normal.y * sign;
          const alignment = pushX * up.x + pushY * up.y;

          this.pendingBounce = { pushX, pushY, alignment };
          this.airJumpsLeft = 1;
          if (!this.reducedMotion) this.shakeStrength = Math.max(this.shakeStrength, 3.5);
          this.emitBurst(pos.x, pos.y, '#2563eb', 18);
          this.callbacks.onBounce?.();
        } else if (other.label === 'ink:hazard') {
          const now = performance.now();
          if (now < this.hazardCooldownUntil || this.pendingRespawn) continue;
          this.pendingRespawn = true;
          this.hazardHitsThisRun++;
          if (!this.reducedMotion) this.shakeStrength = Math.max(this.shakeStrength, 6);
          this.emitBurst(pos.x, pos.y, '#e2661a', 26);
          this.lastHurtAt = now;
          this.stains.push({ x: pos.x, y: pos.y, seed: Math.random() * 1000, size: 15 + Math.random() * 9 });
          if (this.stains.length > 14) this.stains.shift();
          this.callbacks.onHazardHit();
          return;
        } else if (other.label === 'ink:goal' && !this.won) {
          this.won = true;
          // Lưu snapshot chênh lệch thời gian TRƯỚC khi callback onWin cập nhật kỷ lục mới!
          this.winDeltaSec =
            this.bestRecordSec !== null ? this.runElapsedSec - this.bestRecordSec : null;
          if (!this.reducedMotion) {
            this.slowMoUntil = performance.now() + 650;
          }
          this.pushGhostSample();
          this.emitBurst(pos.x, pos.y, '#22c55e', 44);
          this.emitConfetti(pos.x, pos.y);
          const starsCollected = this.starZones.filter((s) => s.collected).length;
          this.callbacks.onWin({
            elapsedSec: this.runElapsedSec,
            hazardHits: this.hazardHitsThisRun,
            usedDropAssist: this.usedDropAssist,
            ghostFrames: this.currentRunGhost.slice(),
            starsCollected,
            starsTotal: this.starZones.length,
            flipCount: this.flipCount
          });
        } else if (
          other.label === 'ink:wall' ||
          other.label === 'ink:border' ||
          other.label === 'ink:seesaw' ||
          other.label === 'ink:hinge'
        ) {
          const now = performance.now();
          if (now - this.lastImpactAt > 120) {
            // Matter.js giữ vận tốc thực trên body cha (`parent`) đối với compound chassis
            const velBody = playerPart.parent || playerPart;
            const spd = Math.hypot(velBody.velocity.x, velBody.velocity.y);
            if (spd > 3.2) {
              this.lastImpactAt = now;
              const intensity = Math.min(1, (spd - 2.5) / 9);
              this.callbacks.onImpact?.(intensity);
              if (spd > 5.5) {
                this.emitBurst(playerPart.position.x, playerPart.position.y + 8, '#7d786c', 5);
              }
            }
          }
        }
      }
    };

    Matter.Events.on(this.engine, 'collisionActive', this.handleCollisionActive);
    Matter.Events.on(this.engine, 'collisionStart', this.handleCollisionStart);
    this.bindControls();
    this.startLoop();
  }

  private getUpVector(): Point2D {
    const rad = (this.tiltDeg * Math.PI) / 180;
    return { x: -Math.sin(rad), y: -Math.cos(rad) };
  }

  private isPlayerBody(body: Matter.Body): boolean {
    if (this.player && (body === this.player || body.parent === this.player)) {
      return true;
    }
    if (this.vehicleRig) {
      const { chassis, wheels } = this.vehicleRig;
      if (
        body === chassis ||
        body.parent === chassis ||
        body === wheels[0] ||
        body === wheels[1]
      ) {
        return true;
      }
    }
    return false;
  }

  private isWheelBody(body: Matter.Body): boolean {
    if (!this.vehicleRig) return false;
    return body === this.vehicleRig.wheels[0] || body === this.vehicleRig.wheels[1];
  }

  private getPrimaryPosition(): Point2D | null {
    if (this.vehicleRig) return this.vehicleRig.chassis.position;
    if (this.player) return this.player.position;
    return null;
  }

  private getActivePlayerBodies(): Matter.Body[] {
    if (this.vehicleRig) {
      return [this.vehicleRig.chassis, this.vehicleRig.wheels[0], this.vehicleRig.wheels[1]];
    }
    return this.player ? [this.player] : [];
  }

  private getActivePlayerParts(): Matter.Body[] {
    if (this.vehicleRig) {
      const chassisParts =
        this.vehicleRig.chassis.parts.length > 1
          ? this.vehicleRig.chassis.parts.slice(1)
          : [this.vehicleRig.chassis];
      return [...chassisParts, this.vehicleRig.wheels[0], this.vehicleRig.wheels[1]];
    }
    return this.player ? [this.player] : [];
  }

  private markGroundContact(pairs: Matter.Pair[]): void {
    const up = this.getUpVector();
    const now = performance.now();
    for (const pair of pairs) {
      const aIsPlayer = this.isPlayerBody(pair.bodyA);
      const bIsPlayer = this.isPlayerBody(pair.bodyB);
      if (aIsPlayer === bIsPlayer) continue;

      const playerPart = aIsPlayer ? pair.bodyA : pair.bodyB;
      const other = aIsPlayer ? pair.bodyB : pair.bodyA;
      if (
        other.label !== 'ink:wall' &&
        other.label !== 'ink:bounce' &&
        other.label !== 'ink:turbo' &&
        other.label !== 'ink:seesaw' &&
        other.label !== 'ink:hinge' &&
        other.label !== 'ink:border'
      ) {
        continue;
      }

      const normal = pair.collision.normal;
      // Matter.js 0.20: normal hướng từ bodyB -> bodyA, nên hướng đẩy player lên trên là +normal nếu aIsPlayer, -normal nếu bIsPlayer
      const sign = aIsPlayer ? 1 : -1;
      const pushX = normal.x * sign;
      const pushY = normal.y * sign;
      const alignment = pushX * up.x + pushY * up.y;

      // Ngưỡng alignment > 0.48 (~61°) chặn exploit leo tường gần thẳng đứng; bệ bật chỉ reset air-jump
      if (other.label === 'ink:bounce') {
        if (alignment > 0.25) {
          this.airJumpsLeft = 1;
        }
      } else if (other.label === 'ink:turbo') {
        if (alignment > 0.32) {
          this.groundedUntil = now + 150;
          this.airJumpsLeft = 1;
          if (this.isWheelBody(playerPart)) {
            this.wheelGroundedUntil = now + 120;
          }
          // Hướng tăng tốc tiếp tuyến dọc theo đường Turbo Cyan theo chiều di chuyển của người chơi
          const tx = Math.cos(other.angle);
          const ty = Math.sin(other.angle);
          const velBody = playerPart.parent || playerPart;
          const proj = velBody.velocity.x * tx + velBody.velocity.y * ty;
          const dirSign = Math.abs(proj) > 0.35 ? (proj >= 0 ? 1 : -1) : tx >= 0 ? 1 : -1;
          this.pendingTurbo = { tx: tx * dirSign, ty: ty * dirSign };
        }
      } else if (alignment > 0.48) {
        this.groundedUntil = now + 150;
        this.airJumpsLeft = 1;
        if (this.isWheelBody(playerPart)) {
          this.wheelGroundedUntil = now + 120;
        }
      }
    }
  }

  private bindControls(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.canvas.addEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvas.addEventListener('pointerup', this.handleCanvasPointerUp);
  }

  public setControlsPaused(paused: boolean): void {
    this.controlsPaused = paused;
    if (paused) {
      this.keys.clear();
      this.virtualControls.clear();
    }
  }

  public setVirtualControl(action: VirtualControlAction, pressed: boolean): void {
    if (this.controlsPaused && pressed) return;
    if (pressed) {
      const wasPressed = this.virtualControls.has(action);
      this.virtualControls.add(action);
      if (action === 'jump' && !wasPressed) {
        this.requestJump();
      }
    } else {
      if (action === 'jump' && this.virtualControls.has('jump')) this.cutJumpShort();
      this.virtualControls.delete(action);
    }
  }

  /** Nhả nút sớm thì nhảy thấp, giữ lâu thì nhảy cao. */
  private cutJumpShort(): void {
    const body = this.player;
    if (!body || this.lastBounceAt > this.lastJumpAt) return;
    if (performance.now() - this.lastJumpAt > 260) return;
    const up = this.getUpVector();
    const rise = body.velocity.x * up.x + body.velocity.y * up.y;
    if (rise <= 3.2) return;
    const drop = rise * 0.5;
    Matter.Body.setVelocity(body, { x: body.velocity.x - up.x * drop, y: body.velocity.y - up.y * drop });
  }

  private getRightVector(): Point2D {
    const rad = (this.tiltDeg * Math.PI) / 180;
    return { x: Math.cos(rad), y: -Math.sin(rad) };
  }

  private applyUpBoost(body: Matter.Body, boost: number, preserveTangent = 1): void {
    const up = this.getUpVector();
    const right = this.getRightVector();
    const vRight = (body.velocity.x * right.x + body.velocity.y * right.y) * preserveTangent;
    const vUp = body.velocity.x * up.x + body.velocity.y * up.y;
    const newVUp = Math.max(0, vUp * 0.25) + boost;
    Matter.Body.setVelocity(body, {
      x: right.x * vRight + up.x * newVUp,
      y: right.y * vRight + up.y * newVUp
    });
    clampSpeed(body, MAX_BODY_SPEED);
  }

  private requestJump(): void {
    this.jumpBufferUntil = performance.now() + 110;
    this.tryConsumeBufferedJump();
  }

  private tryConsumeBufferedJump(): void {
    if (!this.player && !this.vehicleRig) return;
    const now = performance.now();
    if (now > this.jumpBufferUntil) return;
    if (now - this.lastJumpAt < 200) return;

    const tiltRad = (this.tiltDeg * Math.PI) / 180;

    // Cơ chế tự lật đứng dậy (Kick-Flip) theo hệ trục trọng lực thực (chuẩn xác cả khi tiltDeg != 0!)
    if (this.vehicleRig) {
      const relAngle = normalizeAngle(this.vehicleRig.chassis.angle + tiltRad);
      if (Math.abs(relAngle) > 1.35) {
        this.lastJumpAt = now;
        this.jumpBufferUntil = 0;
        this.flipNoDampUntil = now + 340; // Không hãm mô-men quay ngay sau khi lật!
        const bodies = this.getActivePlayerBodies();
        for (const b of bodies) {
          this.applyUpBoost(b, 7.6, 0.55);
        }
        Matter.Body.setAngularVelocity(
          this.vehicleRig.chassis,
          relAngle > 0 ? -0.25 : 0.25
        );
        const pos = this.vehicleRig.chassis.position;
        this.emitBurst(pos.x, pos.y, '#7d786c', 14);
        this.callbacks.onFlip?.();
        return;
      }
    }

    const isGrounded = now <= this.groundedUntil;
    if (!isGrounded && this.airJumpsLeft <= 0) return;

    const isAirJump = !isGrounded;
    if (isAirJump) {
      this.airJumpsLeft--;
    } else {
      this.groundedUntil = 0; // Tránh nhảy 2 lần liên tiếp từ cùng 1 cửa sổ coyote
    }
    this.lastJumpAt = now;
    this.jumpBufferUntil = 0;

    if (this.vehicleRig) {
      const bodies = this.getActivePlayerBodies();
      const boost = isAirJump ? 6.4 : 7.4;
      for (const b of bodies) {
        this.applyUpBoost(b, boost, 1);
      }
      const pos = this.vehicleRig.chassis.position;
      this.emitBurst(pos.x, pos.y + 14, '#7d786c', 10);
      this.callbacks.onJump?.(isAirJump);
    } else if (this.player) {
      const boost = isAirJump ? 6.8 : 7.8;
      this.applyUpBoost(this.player, boost, 1);
      this.emitBurst(this.player.position.x, this.player.position.y + 12, '#e0671a', 8);
      this.callbacks.onJump?.(isAirJump);
    }
  }

  /** Vẽ nét hơn trên màn hình mật độ cao mà không đổi toạ độ vật lý. */
  public setRenderScale(scale: number): void {
    const next = Math.max(1, Math.min(2, Math.round(scale * 4) / 4));
    if (next === this.renderScale) return;
    this.renderScale = next;
    this.canvas.width = Math.round(this.worldW * next);
    this.canvas.height = Math.round(this.worldH * next);
  }

  /** Chữ ghi bên lề to lên khi tờ giấy hiện nhỏ, để vẫn đọc được trên điện thoại. */
  public setDisplayWidth(cssPx: number): void {
    this.hudScale = Math.max(1, Math.min(1.7, 620 / Math.max(1, cssPx)));
  }

  /** Dừng hẳn khi đang ở trang vẽ, để không tốn pin. */
  public setRunning(running: boolean): void {
    this.running = running;
    this.lastFrame = null;
    this.accumulatorMs = 0;
    if (!running) {
      this.keys.clear();
      this.virtualControls.clear();
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  /** Bản vẽ mở mắt rồi mới bắt đầu chạy. */
  public wake(durationMs = 900): void {
    const now = performance.now();
    this.wakeStart = now;
    this.wakeUntil = now + (this.reducedMotion ? 250 : durationMs);
  }

  public setLiveInk(canvas: HTMLCanvasElement | null): void {
    this.liveInk = canvas;
  }

  public setShowDebugColliders(show: boolean): void {
    this.showDebugColliders = show;
  }

  public setLiveArActive(active: boolean): void {
    this.liveArActive = active;
  }

  public setPreferredMode(mode: PlayEntityMode): void {
    this.preferredMode = mode;
  }

  public getActiveEntityType(): 'ball' | 'vehicle' {
    return this.vehicleRig ? 'vehicle' : 'ball';
  }

  public getPrimaryDebugPosition(): Point2D | null {
    const p = this.getPrimaryPosition();
    return p ? { x: p.x, y: p.y } : null;
  }

  public setBestGhost(frames: GhostFrame[] | null, bestRecordSec: number | null = null): void {
    this.bestGhost = frames && frames.length >= 2 ? frames : null;
    this.bestRecordSec = bestRecordSec;
  }

  public setGhostEnabled(enabled: boolean): void {
    this.ghostEnabled = enabled;
  }

  public setChallengeGhost(info: GhostChallengeInfo | null): void {
    this.challengeGhost = info && info.frames.length >= 2 ? info : null;
  }

  public setCampaignHud(info: CampaignHudInfo | null): void {
    this.campaignHud = info;
  }

  public getPortalCount(): number {
    return this.portals.length;
  }

  public getRunElapsedSec(): number {
    return this.runElapsedSec;
  }

  public getNitroLevel(): number {
    return this.nitro;
  }

  public getStarProgress(): { collected: number; total: number } {
    return {
      collected: this.starZones.filter((s) => s.collected).length,
      total: this.starZones.length
    };
  }

  public setTiltAngle(deg: number): void {
    this.tiltDeg = Math.max(-55, Math.min(55, deg));
    const rad = (this.tiltDeg * Math.PI) / 180;
    const mag = 1.15;
    this.engine.gravity.x = Math.sin(rad) * mag;
    this.engine.gravity.y = Math.cos(rad) * mag;
  }

  private ensureBorders(): void {
    if (this.borderBodies.length > 0) return;
    const w = this.worldW;
    const h = this.worldH;
    const borderOpts: Matter.IChamferableBodyDefinition = {
      isStatic: true,
      restitution: 0.35,
      friction: 0.9,
      label: 'ink:border'
    };
    this.borderBodies = [
      Matter.Bodies.rectangle(w / 2, -25, w + 80, 50, borderOpts),
      Matter.Bodies.rectangle(w / 2, h + 25, w + 80, 50, borderOpts),
      Matter.Bodies.rectangle(-25, h / 2, 50, h + 80, borderOpts),
      Matter.Bodies.rectangle(w + 25, h / 2, 50, h + 80, borderOpts)
    ];
    Matter.Composite.add(this.engine.world, this.borderBodies);
  }

  private buildStaticBodiesFromScan(scan: InkScanResult): {
    bodies: Matter.Body[];
    scaledGoal: InkZone | null;
  } {
    return buildStaticBodiesFromScan(scan, this.worldW, this.worldH);
  }

  private clearSeesaws(): void {
    for (const rig of this.seesawRigs) {
      Matter.Composite.remove(this.engine.world, [rig.bar, rig.pivot]);
    }
    this.seesawRigs = [];
  }

  private buildSeesawsFromScan(
    seesaws: InkScanResult['seesaws'],
    scanW: number,
    scanH: number
  ): void {
    this.clearSeesaws();
    const rigs = buildSeesawRigsFromScan(
      seesaws,
      scanW,
      scanH,
      this.worldW,
      this.worldH
    );
    for (const rig of rigs) {
      Matter.Composite.add(this.engine.world, [rig.bar, rig.pivot]);
      this.seesawRigs.push(rig);
    }
  }

  private syncPortalsFromScan(scan: InkScanResult): void {
    const scaleX = this.worldW / scan.width;
    const scaleY = this.worldH / scan.height;
    const avgScale = (scaleX + scaleY) * 0.5;
    const seenByPair = new Map<number, number>();
    this.portals = (scan.portals ?? []).map((p) => {
      const slot = seenByPair.get(p.pairId) ?? 0;
      seenByPair.set(p.pairId, slot + 1);
      return {
        x: p.x * scaleX,
        y: p.y * scaleY,
        radius: Math.max(14, Math.min(34, p.radius * avgScale)),
        pairId: p.pairId,
        slot
      };
    });
  }

  private tryTeleportViaPortal(now: number): void {
    if (this.won || this.portals.length < 2 || now < this.portalCooldownUntil) return;
    const pos = this.getPrimaryPosition();
    if (!pos) return;
    const hitPad = this.vehicleRig ? 24 : BALL_RADIUS;

    const byPair = new Map<number, RuntimePortal[]>();
    for (const p of this.portals) {
      const list = byPair.get(p.pairId) ?? [];
      list.push(p);
      byPair.set(p.pairId, list);
    }

    for (const list of byPair.values()) {
      if (list.length !== 2) continue;
      const [pA, pB] = list;
      let entry: RuntimePortal | null = null;
      let exit: RuntimePortal | null = null;
      if (Math.hypot(pos.x - pA.x, pos.y - pA.y) <= pA.radius + hitPad) {
        entry = pA;
        exit = pB;
      } else if (Math.hypot(pos.x - pB.x, pos.y - pB.y) <= pB.radius + hitPad) {
        entry = pB;
        exit = pA;
      }
      if (!entry || !exit) continue;

      if (this.vehicleRig) {
        const halfSpanX = this.vehicleRig.wheelbase * 0.5 + Math.max(...this.vehicleRig.wheelRadii) + 6;
        const maxWheelR = Math.max(...this.vehicleRig.wheelRadii);
        const targetX = Math.max(halfSpanX, Math.min(this.worldW - halfSpanX, exit.x));
        const targetY = Math.max(maxWheelR + 24, Math.min(this.worldH - maxWheelR - 6, exit.y));
        const vdx = targetX - pos.x;
        const vdy = targetY - pos.y;
        for (const body of [
          this.vehicleRig.chassis,
          this.vehicleRig.wheels[0],
          this.vehicleRig.wheels[1]
        ]) {
          Matter.Body.translate(body, { x: vdx, y: vdy });
        }
        const cSpd = Math.hypot(
          this.vehicleRig.chassis.velocity.x,
          this.vehicleRig.chassis.velocity.y
        );
        if (cSpd < 1.8) {
          for (const body of [
            this.vehicleRig.chassis,
            this.vehicleRig.wheels[0],
            this.vehicleRig.wheels[1]
          ]) {
            Matter.Body.setVelocity(body, { x: body.velocity.x + 1.8, y: body.velocity.y - 1.2 });
          }
        }
      } else if (this.player) {
        Matter.Body.setPosition(this.player, { x: exit.x, y: exit.y });
        const spd = Math.hypot(this.player.velocity.x, this.player.velocity.y);
        if (spd < 1.8) {
          Matter.Body.setVelocity(this.player, { x: 1.8, y: -1.4 });
        }
      }

      // Đảm bảo sau khi dịch chuyển không bao giờ bị kẹt trong tường/sàn/bản lề sát cổng ra
      this.resolvePlayerOverlap();
      this.trail.length = 0;
      this.portalCooldownUntil = now + 450;
      this.emitBurst(entry.x, entry.y, '#ec4899', 16);
      this.emitBurst(exit.x, exit.y, '#f9a8d4', 20);
      this.addFloatingText(exit.x, exit.y - 20, 'Vèo!', '#e0368c');
      this.callbacks.onPortalWarp?.();
      break;
    }
  }

  private syncStarsFromScan(scan: InkScanResult, preserveCollected: boolean): void {
    const scaleX = this.worldW / scan.width;
    const scaleY = this.worldH / scan.height;
    const avgScale = (scaleX + scaleY) * 0.5;
    const prev = this.starZones;

    this.starZones = (scan.stars ?? []).map((st) => {
      const x = st.x * scaleX;
      const y = st.y * scaleY;
      const radius = Math.max(14, Math.min(28, st.radius * avgScale));
      const wasCollected =
        preserveCollected &&
        prev.some((p) => p.collected && Math.hypot(p.x - x, p.y - y) < 28);
      return { x, y, radius, collected: wasCollected };
    });
  }

  private addFloatingText(x: number, y: number, text: string, color: string): void {
    this.floatingTexts.push({ x, y, text, color, life: 0, maxLife: 1.05 });
    if (this.floatingTexts.length > 10) {
      this.floatingTexts.shift();
    }
  }

  private updateBackgroundSnapshot(sourceCanvas: HTMLCanvasElement): void {
    if (
      !this.backgroundCanvas ||
      this.backgroundCanvas.width !== this.worldW ||
      this.backgroundCanvas.height !== this.worldH
    ) {
      this.backgroundCanvas = document.createElement('canvas');
      this.backgroundCanvas.width = this.worldW;
      this.backgroundCanvas.height = this.worldH;
    }
    const bgCtx = this.backgroundCanvas.getContext('2d');
    if (bgCtx) {
      bgCtx.clearRect(0, 0, this.backgroundCanvas.width, this.backgroundCanvas.height);
      bgCtx.drawImage(sourceCanvas, 0, 0, this.backgroundCanvas.width, this.backgroundCanvas.height);
    }
  }

  private scaleVehicle(vehicle: DetectedVehicle, scanW: number, scanH: number): DetectedVehicle {
    return scaleVehicleSpec(vehicle, scanW, scanH, this.worldW, this.worldH);
  }

  private clearActivePlayer(): void {
    if (this.player) {
      Matter.Composite.remove(this.engine.world, this.player);
      this.player = null;
    }
    if (this.vehicleRig) {
      Matter.Composite.remove(this.engine.world, [
        this.vehicleRig.chassis,
        this.vehicleRig.wheels[0],
        this.vehicleRig.wheels[1],
        this.vehicleRig.axles[0],
        this.vehicleRig.axles[1]
      ]);
      this.vehicleRig = null;
    }
  }

  /**
   * Đẩy nhẹ bi/xe theo đa hướng ra khỏi vùng giao cắt tường tĩnh (dùng chung cho Spawn, Drop & Live-AR).
   */
  private resolvePlayerOverlap(): boolean {
    return resolvePlayerOverlapInWorld({
      playerBodies: this.getActivePlayerBodies(),
      playerParts: this.getActivePlayerParts(),
      vehicleRig: this.vehicleRig,
      staticBodies: this.staticBodies,
      seesawRigs: this.seesawRigs,
      borderBodies: this.borderBodies,
      won: this.won,
      upVector: this.getUpVector(),
      canvasW: this.worldW,
      canvasH: this.worldH
    });
  }

  /**
   * Nạp toàn bộ kết quả quét Computer Vision thành màn chơi vật lý Matter.js (reset người chơi).
   */
  public loadFromScan(scan: InkScanResult, sourceCanvas: HTMLCanvasElement): void {
    Matter.World.clear(this.engine.world, false);
    this.borderBodies = [];
    this.staticBodies = [];
    this.seesawRigs = [];
    this.starZones = [];
    this.portals = [];
    this.portalCooldownUntil = 0;
    this.player = null;
    this.vehicleRig = null;
    this.won = false;
    this.slowMoUntil = 0;
    this.pendingRespawn = false;
    this.pendingBounce = null;
    this.pendingTurbo = null;
    this.goalMissingTicks = 0;
    this.runElapsedSec = 0;
    this.hazardHitsThisRun = 0;
    this.usedDropAssist = false;
    this.flipCount = 0;
    this.nitro = 50;
    this.airborneRotAccum = 0;
    this.currentRunGhost = [];
    this.ghostRecordTick = 0;
    this.particles.length = 0;
    this.floatingTexts.length = 0;
    this.flippedSec = 0;
    this.stuckSec = 0;

    this.updateBackgroundSnapshot(sourceCanvas);
    this.ensureBorders();

    const scaleX = this.worldW / scan.width;
    const scaleY = this.worldH / scan.height;

    const { bodies, scaledGoal } = this.buildStaticBodiesFromScan(scan);
    this.staticBodies = bodies;
    this.goalZone = scaledGoal;
    Matter.Composite.add(this.engine.world, this.staticBodies);

    this.buildSeesawsFromScan(scan.seesaws, scan.width, scan.height);
    this.syncStarsFromScan(scan, false);
    this.syncPortalsFromScan(scan);

    this.scaledVehicleSpec = scan.vehicle
      ? this.scaleVehicle(scan.vehicle, scan.width, scan.height)
      : null;

    this.spawnPoint = {
      x: scan.spawnPoint.x * scaleX,
      y: scan.spawnPoint.y * scaleY
    };
    this.stains = [];

    this.respawnPlayer();
    this.rebuildScene(scan);
  }

  /** Cắt bản vẽ thành từng mảnh mực khớp với các vật thể vừa dựng. */
  private rebuildScene(scan: InkScanResult): void {
    this.scene = null;
    if (!this.backgroundCanvas) return;
    const spec = this.preferredMode !== 'ball' ? this.scaledVehicleSpec : null;
    const spawnZone = scan.zones.find((z) => z.role === 'spawn');
    const sx = this.worldW / scan.width;
    const sy = this.worldH / scan.height;
    this.scene = buildInkScene(
      this.backgroundCanvas,
      {
        vehicle:
          spec && this.vehicleRig?.paperOrigin
            ? {
                chassis: spec.chassisRects.map(
                  (r): RectCut => ({
                    kind: 'rect',
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                    angle: r.angle ?? 0
                  })
                ),
                wheels: spec.wheels.map((wheel) => ({
                  kind: 'circle' as const,
                  x: wheel.x,
                  y: wheel.y,
                  radius: wheel.radius
                })),
                origin: this.vehicleRig.paperOrigin
              }
            : null,
        bars: (scan.seesaws ?? []).map((sw) => ({
          bar: {
            kind: 'rect' as const,
            x: sw.cx * sx,
            y: sw.cy * sy,
            width: sw.length * sx,
            height: sw.thickness * sy,
            angle: sw.angle
          },
          pivot: { kind: 'circle' as const, x: sw.pivotX * sx, y: sw.pivotY * sy, radius: sw.pivotRadius * sx }
        })),
        stars: this.starZones.map((st) => ({ kind: 'circle' as const, x: st.x, y: st.y, radius: st.radius })),
        portals: this.portals.map((p) => ({ kind: 'circle' as const, x: p.x, y: p.y, radius: p.radius })),
        goal: this.goalZone
          ? { kind: 'circle', x: this.goalZone.x, y: this.goalZone.y, radius: this.goalZone.radius }
          : null,
        hero: spawnZone
          ? { kind: 'circle', x: spawnZone.x * sx, y: spawnZone.y * sy, radius: spawnZone.radius * sx }
          : null
      },
      { frames: this.reducedMotion ? 1 : 3 }
    );
  }

  /**
   * Chế độ Live-AR: Hoán đổi các collider tĩnh (bút/thước đặt thêm lên giấy)
   * mà KHÔNG reset vị trí/vận tốc của viên bi hoặc xe đang chạy!
   */
  public updateStaticFromScan(
    scan: InkScanResult,
    sourceCanvas: HTMLCanvasElement
  ): StaticUpdateInfo {
    this.ensureBorders();
    this.updateBackgroundSnapshot(sourceCanvas);

    const prevGoal = this.goalZone;
    if (this.staticBodies.length > 0) {
      Matter.Composite.remove(this.engine.world, this.staticBodies);
    }

    const { bodies, scaledGoal } = this.buildStaticBodiesFromScan(scan);

    if (!scaledGoal && prevGoal && this.goalMissingTicks < 2) {
      this.goalMissingTicks++;
      this.goalZone = prevGoal;
      bodies.push(
        Matter.Bodies.circle(prevGoal.x, prevGoal.y, prevGoal.radius, {
          isStatic: true,
          isSensor: true,
          label: 'ink:goal'
        })
      );
    } else {
      this.goalMissingTicks = 0;
      if (
        scaledGoal &&
        prevGoal &&
        Math.hypot(scaledGoal.x - prevGoal.x, scaledGoal.y - prevGoal.y) > 30
      ) {
        this.won = false;
      }
      this.goalZone = scaledGoal;
    }

    const hasExplicitSpawn = scan.zones.some((z) => z.role === 'spawn');
    if (hasExplicitSpawn) {
      this.spawnPoint = {
        x: (scan.spawnPoint.x / scan.width) * this.worldW,
        y: (scan.spawnPoint.y / scan.height) * this.worldH
      };
    }

    // Đồng bộ thông tin xe Draw & Weld mới nếu người dùng vừa vẽ thêm 2 bánh tím trong Live-AR
    this.scaledVehicleSpec = scan.vehicle
      ? this.scaleVehicle(scan.vehicle, scan.width, scan.height)
      : this.scaledVehicleSpec;

    this.staticBodies = bodies;
    Matter.Composite.add(this.engine.world, this.staticBodies);
    this.buildSeesawsFromScan(scan.seesaws, scan.width, scan.height);
    this.syncStarsFromScan(scan, true);
    this.syncPortalsFromScan(scan);

    const nudgedPlayer = this.resolvePlayerOverlap();
    this.rebuildScene(scan);
    this.arPulseUntil = performance.now() + 450;
    return {
      segmentCount: scan.segments.length,
      nudgedPlayer
    };
  }

  public respawnPlayer(resetAttemptStats = true): void {
    this.won = false;
    this.winDeltaSec = null;
    this.slowMoUntil = 0;
    this.boostCapUntil = 0;
    this.portalCooldownUntil = 0;
    this.pendingRespawn = false;
    this.pendingBounce = null;
    this.pendingTurbo = null;
    this.runElapsedSec = 0;
    this.groundedUntil = 0;
    this.wheelGroundedUntil = 0;
    this.jumpBufferUntil = 0;
    this.airJumpsLeft = 1;
    this.lastJumpAt = 0;
    this.lastBounceAt = 0;
    this.flippedSec = 0;
    this.stuckSec = 0;
    this.airborneRotAccum = 0;
    this.nitro = 50;
    this.currentRunGhost = [];
    this.ghostRecordTick = 0;
    if (resetAttemptStats) {
      this.hazardHitsThisRun = 0;
      this.usedDropAssist = false;
      this.flipCount = 0;
      for (const st of this.starZones) st.collected = false;
      // Đặt lại các thanh Bập Bênh về góc ban đầu để lượt retry đấu Ghost công bằng 100%
      for (const rig of this.seesawRigs) {
        Matter.Body.setPosition(rig.bar, { x: rig.initX, y: rig.initY });
        Matter.Body.setAngle(rig.bar, rig.initAngle);
        Matter.Body.setVelocity(rig.bar, { x: 0, y: 0 });
        Matter.Body.setAngularVelocity(rig.bar, 0);
      }
    }
    this.hazardCooldownUntil = performance.now() + 450;

    const shouldUseVehicle =
      this.scaledVehicleSpec !== null && this.preferredMode !== 'ball';

    if (shouldUseVehicle && this.scaledVehicleSpec) {
      const [w1, w2] = this.scaledVehicleSpec.wheels;
      this.spawnVehicleAt((w1.x + w2.x) * 0.5, (w1.y + w2.y) * 0.5);
    } else {
      this.dropBallAt(this.spawnPoint.x, this.spawnPoint.y);
    }
    this.pushGhostSample();
  }

  public dropPlayerAt(x: number, y: number, allowInsideGoal = false): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.portalCooldownUntil = 0;

    const shouldUseVehicle =
      this.scaledVehicleSpec !== null && this.preferredMode !== 'ball';

    // Tránh click thẳng vào giữa vòng đích GOAL gây thắng 0.0s ngoài ý muốn (kể cả khi GOAL nằm sát biên canvas!)
    let targetX = x;
    let targetY = y;
    if (!allowInsideGoal && this.goalZone) {
      let entityClear = BALL_RADIUS;
      let marginX = BALL_RADIUS + 6;
      let marginY = BALL_RADIUS + 6;
      if (shouldUseVehicle && this.scaledVehicleSpec) {
        const [w1, w2] = this.scaledVehicleSpec.wheels;
        const maxR = Math.max(w1.radius, w2.radius);
        entityClear = Math.abs(w2.x - w1.x) * 0.5 + maxR;
        marginX = entityClear + 6;
        marginY = maxR + 28;
      }
      const dx = targetX - this.goalZone.x;
      const dy = targetY - this.goalZone.y;
      const minClear = this.goalZone.radius + entityClear + 14;
      const dist = Math.hypot(dx, dy);
      if (dist < minClear) {
        const ang = dist > 1 ? Math.atan2(dy, dx) : Math.PI;
        let pushedX = this.goalZone.x + Math.cos(ang) * minClear;
        let pushedY = this.goalZone.y + Math.sin(ang) * minClear;
        // Nếu bị đẩy sát biên canvas dẫn đến kẹp ngược vào trong GOAL -> đảo hướng đẩy về tâm sân chơi
        if (
          pushedX < marginX ||
          pushedX > this.worldW - marginX ||
          pushedY < marginY ||
          pushedY > this.worldH - marginY
        ) {
          const toCenterAng = Math.atan2(
            this.worldH * 0.5 - this.goalZone.y,
            this.worldW * 0.5 - this.goalZone.x
          );
          pushedX = this.goalZone.x + Math.cos(toCenterAng) * minClear;
          pushedY = this.goalZone.y + Math.sin(toCenterAng) * minClear;
        }
        targetX = pushedX;
        targetY = pushedY;
      }
    }

    this.won = false;
    this.winDeltaSec = null;
    this.slowMoUntil = 0;
    this.boostCapUntil = 0;
    this.pendingRespawn = false;
    this.pendingBounce = null;
    this.pendingTurbo = null;
    this.airborneRotAccum = 0;
    this.runElapsedSec = 0;
    this.usedDropAssist = true;
    this.currentRunGhost = [];
    this.ghostRecordTick = 0;
    this.groundedUntil = 0;
    this.wheelGroundedUntil = 0;
    this.jumpBufferUntil = 0;
    this.airJumpsLeft = 1;
    this.flippedSec = 0;
    this.stuckSec = 0;
    this.hazardCooldownUntil = performance.now() + 300;

    if (shouldUseVehicle) {
      this.spawnVehicleAt(targetX, targetY);
    } else {
      this.dropBallAt(targetX, targetY);
    }
    this.callbacks.onDrop?.();
  }

  private dropBallAt(x: number, y: number): void {
    this.clearActivePlayer();
    this.trail.length = 0;
    const cx = Math.max(BALL_RADIUS + 4, Math.min(this.worldW - BALL_RADIUS - 4, x));
    const cy = Math.max(BALL_RADIUS + 4, Math.min(this.worldH - BALL_RADIUS - 4, y));

    this.player = Matter.Bodies.circle(cx, cy, BALL_RADIUS, {
      restitution: 0.4,
      friction: 0.04,
      frictionAir: 0.008,
      density: 0.003,
      label: 'player'
    });
    Matter.Composite.add(this.engine.world, this.player);
    this.resolvePlayerOverlap();
  }

  /**
   * Lắp ráp Compound Rigid Body (khung xe đen) + 2 bánh xe tím (kẹp khối lượng cân đối) + 2 khớp trục đàn hồi.
   */
  private spawnVehicleAt(targetX: number, targetY: number): void {
    if (!this.scaledVehicleSpec) {
      this.dropBallAt(targetX, targetY);
      return;
    }

    this.clearActivePlayer();
    this.trail.length = 0;

    const rig = createVehicleRig(
      this.scaledVehicleSpec,
      targetX,
      targetY,
      this.worldW,
      this.worldH
    );
    this.vehicleRig = rig;
    Matter.Composite.add(this.engine.world, [
      rig.chassis,
      rig.wheels[0],
      rig.wheels[1],
      rig.axles[0],
      rig.axles[1]
    ]);
    this.lastChassisAngle = rig.chassis.angle;
    this.airborneRotAccum = 0;
    this.resolvePlayerOverlap();
  }

  private trimParticles(): void {
    const MAX_PARTICLES = 200;
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private emitBurst(x: number, y: number, color: string, count: number): void {
    const actualCount = this.reducedMotion ? Math.min(4, count) : count;
    for (let i = 0; i < actualCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.5 + Math.random() * 5.2;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.42,
        size: 2.5 + Math.random() * 3.2
      });
    }
    this.trimParticles();
  }

  private emitConfetti(x: number, y: number): void {
    if (this.reducedMotion) return;
    const palette = ['#22c55e', '#38bdf8', '#facc15', '#c084fc', '#fb7185', '#f97316'];
    for (let i = 0; i < 42; i++) {
      const ang = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.9;
      const spd = 3.2 + Math.random() * 6.5;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 2.2,
        color: palette[i % palette.length],
        life: 0,
        maxLife: 1.2 + Math.random() * 0.9,
        size: 4 + Math.random() * 4,
        isConfetti: true,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.25
      });
    }
    this.trimParticles();
  }

  private pushGhostSample(): void {
    if (this.currentRunGhost.length >= 600) return;
    if (this.vehicleRig) {
      const { chassis, wheels } = this.vehicleRig;
      this.currentRunGhost.push({
        t: this.runElapsedSec,
        x: chassis.position.x,
        y: chassis.position.y,
        angle: chassis.angle,
        w1x: wheels[0].position.x,
        w1y: wheels[0].position.y,
        w2x: wheels[1].position.x,
        w2y: wheels[1].position.y
      });
    } else if (this.player) {
      this.currentRunGhost.push({
        t: this.runElapsedSec,
        x: this.player.position.x,
        y: this.player.position.y,
        angle: this.player.angle
      });
    }
  }

  /**
   * Thực hiện đúng 1 bước mô phỏng vật lý cố định (60Hz với 2 substep 120Hz chống tunneling khung xe).
   */
  private stepFixedPhysics(): void {
    // Đóng băng hoàn toàn vật lý, đồng hồ & Ghost khi đang mở Quad Editor (controlsPaused lúc chưa thắng)
    if (this.controlsPaused && !this.won) {
      return;
    }

    const now = performance.now();
    const left =
      !this.controlsPaused &&
      (this.keys.has('ArrowLeft') ||
        this.keys.has('KeyA') ||
        this.virtualControls.has('left'));
    const right =
      !this.controlsPaused &&
      (this.keys.has('ArrowRight') ||
        this.keys.has('KeyD') ||
        this.virtualControls.has('right'));

    // Tiêu thụ jump buffer ngay khi bánh/bi vừa đáp đất
    if (!this.controlsPaused && now <= this.jumpBufferUntil) {
      this.tryConsumeBufferedJump();
    }

    const rad = (this.tiltDeg * Math.PI) / 180;
    const rightVec = { x: Math.cos(rad), y: -Math.sin(rad) };

    if (this.vehicleRig) {
      const { chassis, wheels } = this.vehicleRig;
      const wheelsOnGround = now <= this.wheelGroundedUntil;
      const maxOmega = 0.38;
      const accel = 0.046;
      const driveForceMag = chassis.mass * (wheelsOnGround ? 0.00042 : 0.00012);

      if (right) {
        for (const w of wheels) {
          Matter.Body.setAngularVelocity(w, Math.min(maxOmega, w.angularVelocity + accel));
        }
        Matter.Body.applyForce(chassis, chassis.position, {
          x: rightVec.x * driveForceMag,
          y: rightVec.y * driveForceMag
        });
        // Khi bay trên không: Phải = ngóc đầu nhẹ (wheelie kiểu Hill Climb Racing)
        if (!wheelsOnGround) {
          Matter.Body.setAngularVelocity(chassis, Math.max(-0.11, chassis.angularVelocity - 0.008));
        }
      }
      if (left) {
        for (const w of wheels) {
          Matter.Body.setAngularVelocity(w, Math.max(-maxOmega, w.angularVelocity - accel));
        }
        Matter.Body.applyForce(chassis, chassis.position, {
          x: -rightVec.x * driveForceMag,
          y: -rightVec.y * driveForceMag
        });
        // Khi bay trên không: Trái = chúc mũi xe xuống
        if (!wheelsOnGround) {
          Matter.Body.setAngularVelocity(chassis, Math.min(0.11, chassis.angularVelocity + 0.008));
        }
      }

      // Chống lật quá đà (trừ trong 340ms vừa bật Kick-Flip!)
      if (now > this.flipNoDampUntil && Math.abs(chassis.angularVelocity) > 0.16) {
        Matter.Body.setAngularVelocity(chassis, chassis.angularVelocity * 0.88);
      }

      // Theo dõi thời gian xe bị lật ngửa theo hệ trục trọng lực thực (kể cả khi nghiêng ±45°)
      if (Math.abs(normalizeAngle(chassis.angle + rad)) > 1.35) {
        this.flippedSec += FIXED_DT_SEC;
      } else {
        this.flippedSec = 0;
      }

      // Thưởng nhào lộn trên không (Air Flip Stunt -> +35% Nitro!)
      if (!wheelsOnGround && !this.won) {
        const deltaA = normalizeAngle(chassis.angle - this.lastChassisAngle);
        this.airborneRotAccum += deltaA;
        if (Math.abs(this.airborneRotAccum) >= Math.PI * 1.65) {
          this.flipCount++;
          this.nitro = Math.min(100, this.nitro + 35);
          this.airborneRotAccum -= Math.sign(this.airborneRotAccum) * Math.PI * 1.65;
          this.addFloatingText(chassis.position.x, chassis.position.y - 36, 'Nhào lộn!', '#0e8ba3');
          this.emitBurst(chassis.position.x, chassis.position.y, '#facc15', 14);
          this.callbacks.onFlipBonus?.(this.flipCount);
        }
      } else {
        this.airborneRotAccum = 0;
      }
      this.lastChassisAngle = chassis.angle;

      // Kích hoạt Nitro Boost cho xe (giữ Shift hoặc nút Nitro cảm ứng)
      const nitroPressed =
        !this.controlsPaused &&
        (this.keys.has('ShiftLeft') ||
          this.keys.has('ShiftRight') ||
          this.virtualControls.has('nitro'));
      if (nitroPressed && this.nitro > 0.5 && !this.won) {
        this.nitro = Math.max(0, this.nitro - FIXED_DT_SEC * 34);
        this.boostCapUntil = Math.max(this.boostCapUntil, now + 260);
        const headingX = Math.cos(chassis.angle) * 0.65 + rightVec.x * 0.35;
        const headingY = Math.sin(chassis.angle) * 0.65 + rightVec.y * 0.35;
        const hLen = Math.hypot(headingX, headingY) || 1;
        const thrust = chassis.mass * 0.00078;
        Matter.Body.applyForce(chassis, chassis.position, {
          x: (headingX / hLen) * thrust,
          y: (headingY / hLen) * thrust
        });
        for (const w of wheels) {
          Matter.Body.setAngularVelocity(w, Math.min(0.46, w.angularVelocity + 0.06));
        }
        if (!this.reducedMotion) {
          this.particles.push({
            x: wheels[0].position.x - (headingX / hLen) * 14,
            y: wheels[0].position.y - (headingY / hLen) * 14,
            vx: -(headingX / hLen) * (2.5 + Math.random() * 2.5),
            vy: -(headingY / hLen) * (2.5 + Math.random() * 2.5) + (Math.random() - 0.5),
            color: Math.random() > 0.4 ? '#f97316' : '#38bdf8',
            life: 0,
            maxLife: 0.28,
            size: 3.5 + Math.random() * 2.5
          });
          this.trimParticles();
        }
        if (now - this.lastNitroSoundAt > 200) {
          this.lastNitroSoundAt = now;
          this.callbacks.onNitro?.();
        }
      }
    } else if (this.player) {
      this.flippedSec = 0;
      // Chạy vừa sức: đủ tốc độ thì thôi đẩy, nhưng đà có được từ dốc và đường tăng tốc vẫn giữ nguyên.
      // Bấm ngược chiều thì phanh gắt hơn để đổi hướng là đổi liền.
      const along = this.player.velocity.x * rightVec.x + this.player.velocity.y * rightVec.y;
      const dir = (right ? 1 : 0) - (left ? 1 : 0);
      // Đang chạy thì lăn trơn, buông phím thì mặt giấy ghì lại dần
      this.player.friction = dir !== 0 ? 0 : 0.04;
      if (dir !== 0 && along * dir < RUN_SPEED) {
        const force = along * dir < -0.4 ? 0.0026 : now <= this.groundedUntil ? 0.0017 : 0.0011;
        Matter.Body.applyForce(this.player, this.player.position, {
          x: rightVec.x * force * dir,
          y: rightVec.y * force * dir
        });
      }
    }

    // 2 substep 120Hz (chậm 0.28x trong 0.65s Slow-Mo Finish khi vừa chạm GOAL!)
    const timeScale = this.won && now < this.slowMoUntil ? 0.28 : 1;
    const halfDt = FIXED_DT_MS * 0.5 * timeScale;
    let maxAllowedSpeed = now <= this.boostCapUntil ? MAX_BOOST_SPEED : MAX_BODY_SPEED;
    for (let sub = 0; sub < 2; sub++) {
      Matter.Engine.update(this.engine, halfDt);

      // Tăng tốc tiếp tuyến dọc theo Đường trượt Turbo Cyan (giữ đà bay 450ms sau khi rời dốc!)
      if (this.pendingTurbo) {
        const { tx, ty } = this.pendingTurbo;
        this.pendingTurbo = null;
        this.boostCapUntil = Math.max(this.boostCapUntil, now + 450);
        maxAllowedSpeed = MAX_BOOST_SPEED;
        const bodies = this.getActivePlayerBodies();
        for (const b of bodies) {
          Matter.Body.setVelocity(b, {
            x: b.velocity.x + tx * 0.65,
            y: b.velocity.y + ty * 0.65
          });
          clampSpeed(b, MAX_BOOST_SPEED);
        }
        const pos = this.getPrimaryPosition();
        if (pos && !this.reducedMotion && Math.random() < 0.65) {
          this.particles.push({
            x: pos.x,
            y: pos.y + 8,
            vx: -tx * (2 + Math.random() * 2),
            vy: -ty * (2 + Math.random() * 2) - 0.8,
            color: '#22d3ee',
            life: 0,
            maxLife: 0.3,
            size: 2.8
          });
          this.trimParticles();
        }
        if (now - this.lastTurboAt > 360) {
          this.lastTurboAt = now;
          this.callbacks.onTurbo?.();
        }
      }

      // Áp dụng phản lực bệ lò xo SAU khi Resolver hoàn tất, pha theo pháp tuyến bệ nghiêng (0.45 up + 0.55 normal)
      if (this.pendingBounce) {
        const { pushX, pushY, alignment } = this.pendingBounce;
        this.pendingBounce = null;
        const bodies = this.getActivePlayerBodies();
        if (alignment > 0.2) {
          const up = this.getUpVector();
          let dx = up.x * 0.45 + pushX * 0.55;
          let dy = up.y * 0.45 + pushY * 0.55;
          const dLen = Math.hypot(dx, dy) || 1;
          dx /= dLen;
          dy /= dLen;
          const tx = -dy;
          const ty = dx;
          const boost = this.vehicleRig ? 10.4 : 11.2;
          for (const b of bodies) {
            const vTang = (b.velocity.x * tx + b.velocity.y * ty) * 0.88;
            const vDir = b.velocity.x * dx + b.velocity.y * dy;
            const newVDir = Math.max(0, vDir * 0.2) + boost;
            Matter.Body.setVelocity(b, {
              x: tx * vTang + dx * newVDir,
              y: ty * vTang + dy * newVDir
            });
            clampSpeed(b, MAX_BODY_SPEED);
          }
        } else {
          const sideBoost = 8.2;
          for (const b of bodies) {
            Matter.Body.setVelocity(b, {
              x: b.velocity.x * 0.4 + pushX * sideBoost,
              y: b.velocity.y * 0.4 + pushY * sideBoost
            });
            clampSpeed(b, MAX_BODY_SPEED);
          }
        }
      }

      if (this.pendingRespawn) {
        // Hồi sinh sau bẫy: giữ nguyên đếm hazardHitsThisRun cho chấm sao
        this.respawnPlayer(false);
        break;
      }

      for (const b of this.getActivePlayerBodies()) {
        clampSpeed(b, maxAllowedSpeed);
      }
    }

    // Kiểm tra dịch chuyển tức thời qua Cổng Hồng (Paper Portal Pair)
    this.tryTeleportViaPortal(now);

    // Kiểm tra ăn Sao Vàng thu thập trên sân chơi
    if (!this.won && this.starZones.length > 0) {
      const activeBodies = this.getActivePlayerBodies();
      const hitPad = this.vehicleRig ? 22 : BALL_RADIUS + 4;
      for (const st of this.starZones) {
        if (st.collected) continue;
        let touched = false;
        for (const b of activeBodies) {
          if (Math.hypot(b.position.x - st.x, b.position.y - st.y) <= st.radius + hitPad) {
            touched = true;
            break;
          }
        }
        if (touched) {
          st.collected = true;
          this.nitro = Math.min(100, this.nitro + 25);
          const collected = this.starZones.filter((s) => s.collected).length;
          this.emitBurst(st.x, st.y, '#facc15', 22);
          this.addFloatingText(
            st.x,
            st.y - 16,
            collected === this.starZones.length ? 'Đủ sao rồi!' : 'Được một sao!',
            '#b8860b'
          );
          this.lastStarAt = performance.now();
          this.callbacks.onStarCollect?.(collected, this.starZones.length);
        }
      }
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life += FIXED_DT_SEC;
      ft.y -= 0.7;
      if (ft.life >= ft.maxLife) this.floatingTexts.splice(i, 1);
    }

    if (!this.won) {
      this.runElapsedSec += FIXED_DT_SEC;
      // Ghi mẫu Ghost Replay ở 15Hz (mỗi 4 tick 60Hz, tối đa 600 mẫu ~ 40s)
      this.ghostRecordTick++;
      if (this.ghostRecordTick >= 4) {
        this.ghostRecordTick = 0;
        this.pushGhostSample();
      }
    }

    // Theo dõi kẹt đáy màn hình để hiện gợi ý nhấn R hoặc Live-AR
    const primary = this.vehicleRig ? this.vehicleRig.chassis : this.player;
    if (primary && !this.won) {
      const spd = Math.hypot(primary.velocity.x, primary.velocity.y);
      if (primary.position.y > this.worldH - 65 && spd < 0.35 && !left && !right) {
        this.stuckSec += FIXED_DT_SEC;
      } else {
        this.stuckSec = 0;
      }
    } else {
      this.stuckSec = 0;
    }

    if (this.shakeStrength > 0.1) {
      this.shakeStrength *= 0.84;
    } else {
      this.shakeStrength = 0;
    }

    const pos = this.getPrimaryPosition();
    if (pos) {
      this.trail.push({ x: pos.x, y: pos.y });
      if (this.trail.length > 26) this.trail.shift();
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += FIXED_DT_SEC;
      p.x += p.vx;
      p.y += p.vy;
      if (p.isConfetti) {
        p.vx *= 0.985;
        p.vy += 0.085;
        p.rot = (p.rot ?? 0) + (p.vRot ?? 0);
      } else {
        p.vy += 0.14;
      }
      if (p.life >= p.maxLife) this.particles.splice(i, 1);
    }
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);

      if (!this.running) return;
      if (this.lastFrame === null) {
        this.lastFrame = now;
      }
      const rawDelta = now - this.lastFrame;
      this.lastFrame = now;

      const clampedDelta = Math.max(0, Math.min(MAX_FRAME_DT_MS, rawDelta));
      if (performance.now() < this.wakeUntil) {
        this.render();
        return;
      }
      this.accumulatorMs += clampedDelta;

      let steps = 0;
      while (this.accumulatorMs >= FIXED_DT_MS && steps < MAX_SUBSTEPS) {
        this.stepFixedPhysics();
        this.accumulatorMs -= FIXED_DT_MS;
        steps++;
      }

      this.render();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private getWakeProgress(): number {
    const now = performance.now();
    if (now >= this.wakeUntil || this.wakeUntil <= this.wakeStart) return 1;
    return (now - this.wakeStart) / (this.wakeUntil - this.wakeStart);
  }

  private render(): void {
    if (typeof this.ctx.setTransform === 'function') {
      this.ctx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
    }
    renderPhysicsScene(this.ctx, {
      width: this.worldW,
      height: this.worldH,
      now: performance.now(),
      reducedMotion: this.reducedMotion,
      shakeStrength: this.shakeStrength,
      backgroundCanvas: this.backgroundCanvas,
      scene: this.scene,
      stains: this.stains,
      hudScale: this.hudScale,
      liveInk: this.liveInk,
      wake: this.getWakeProgress(),
      lastHurtAt: this.lastHurtAt,
      lastStarAt: this.lastStarAt,
      liveArActive: this.liveArActive,
      staticBodies: this.staticBodies,
      showDebugColliders: this.showDebugColliders,
      seesawRigs: this.seesawRigs,
      starZones: this.starZones,
      portals: this.portals,
      portalCooldownUntil: this.portalCooldownUntil,
      vehicleRig: this.vehicleRig,
      player: this.player,
      spawnPoint: this.spawnPoint,
      goalZone: this.goalZone,
      trail: this.trail,
      particles: this.particles,
      floatingTexts: this.floatingTexts,
      ghostEnabled: this.ghostEnabled,
      bestGhost: this.bestGhost,
      challengeGhost: this.challengeGhost,
      arPulseUntil: this.arPulseUntil,
      flippedSec: this.flippedSec,
      stuckSec: this.stuckSec,
      runElapsedSec: this.runElapsedSec,
      won: this.won,
      winDeltaSec: this.winDeltaSec,
      bestRecordSec: this.bestRecordSec,
      usedDropAssist: this.usedDropAssist,
      hazardHitsThisRun: this.hazardHitsThisRun,
      airJumpsLeft: this.airJumpsLeft,
      nitro: this.nitro,
      tiltDeg: this.tiltDeg,
      campaignHud: this.campaignHud
    });
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    Matter.Events.off(this.engine, 'collisionActive', this.handleCollisionActive);
    Matter.Events.off(this.engine, 'collisionStart', this.handleCollisionStart);
    Matter.World.clear(this.engine.world, false);
    Matter.Engine.clear(this.engine);
    this.backgroundCanvas = null;
    this.scene = null;

    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.canvas.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvas.removeEventListener('pointerup', this.handleCanvasPointerUp);
  }
}
