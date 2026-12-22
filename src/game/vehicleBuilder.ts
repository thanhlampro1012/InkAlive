/**
 * Module dựng vật thể Matter.js tách khỏi InkPhysicsWorld (v6):
 * - Tường tĩnh, bệ lò xo, đường Turbo Cyan & cảm biến Đích/Bẫy.
 * - Cơ cấu Bập Bênh ('seesaw') và Cửa Xoay / Con Lắc lệch tâm ('hinge').
 * - Lắp ráp Compound Body xe 2 bánh Draw & Weld + kẹp khối lượng/quán tính cân đối.
 * - Tách giao cắt (overlap resolution) dùng chung cho Spawn, Drop và Live-AR.
 */

import Matter from 'matter-js';
import type {
  DetectedSeesaw,
  DetectedVehicle,
  InkScanResult,
  InkZone,
  Point2D
} from '../vision/inkPipeline';
import { BALL_RADIUS, type SeesawRig, type VehicleRig } from './physicsTypes';

export function buildStaticBodiesFromScan(
  scan: InkScanResult,
  canvasW: number,
  canvasH: number
): {
  bodies: Matter.Body[];
  scaledGoal: InkZone | null;
} {
  const scaleX = canvasW / scan.width;
  const scaleY = canvasH / scan.height;
  const avgScale = (scaleX + scaleY) * 0.5;
  const bodies: Matter.Body[] = [];

  for (const seg of scan.segments) {
    const x1 = seg.x1 * scaleX;
    const y1 = seg.y1 * scaleY;
    const x2 = seg.x2 * scaleX;
    const y2 = seg.y2 * scaleY;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    if (length < 4) continue;
    const angle = Math.atan2(dy, dx);
    // Gai mỏng hơn: chạm vào mực đỏ mới tính, đi sát bên cạnh thì không sao
    const thickness = seg.role === 'hazard' ? 6 : Math.max(12, seg.thickness * avgScale);
    // Ô lưới dính chút mực là tính cả ô, nên viền luôn phình ra khoảng 1,5 px: trừ lại cho vừa mép mực
    const inset = seg.depth ? Math.min(thickness, seg.depth * avgScale) * 0.5 + 1.5 : 0;
    const insetX = -Math.sin(angle) * inset;
    const insetY = Math.cos(angle) * inset;

    // Matter.js tính ma sát tiếp xúc = min(bodyA.friction, bodyB.friction):
    // đặt tường = 0.90 giúp bánh xe (0.95) bám leo dốc gấp 2.4x; vát góc chamfer chống khựng khớp nối!
    const body = Matter.Bodies.rectangle(
      (x1 + x2) * 0.5 + insetX,
      (y1 + y2) * 0.5 + insetY,
      length + thickness * 0.35,
      thickness,
      {
        isStatic: true,
        angle,
        chamfer: seg.role === 'hazard' ? undefined : { radius: Math.min(4, thickness * 0.32) },
        friction: seg.role === 'wall' ? 0.9 : seg.role === 'turbo' ? 0.015 : 0.2,
        // Bệ bật đặt restitution thấp để phản lực nảy kiểm soát hoàn toàn bởi pendingBounce sau solver
        restitution: seg.role === 'bounce' ? 0.05 : seg.role === 'turbo' ? 0.12 : 0.28,
        isSensor: seg.role === 'hazard',
        label: `ink:${seg.role}`
      }
    );
    bodies.push(body);
  }

  let scaledGoal: InkZone | null = null;
  if (scan.goalZone) {
    scaledGoal = {
      role: 'goal',
      x: scan.goalZone.x * scaleX,
      y: scan.goalZone.y * scaleY,
      radius: Math.max(20, scan.goalZone.radius * avgScale)
    };
    const goalBody = Matter.Bodies.circle(scaledGoal.x, scaledGoal.y, scaledGoal.radius, {
      isStatic: true,
      isSensor: true,
      label: 'ink:goal'
    });
    bodies.push(goalBody);
  }

  return { bodies, scaledGoal };
}

export function buildSeesawRigsFromScan(
  seesaws: DetectedSeesaw[] | undefined,
  scanW: number,
  scanH: number,
  canvasW: number,
  canvasH: number
): SeesawRig[] {
  if (!seesaws || seesaws.length === 0) return [];
  const scaleX = canvasW / scanW;
  const scaleY = canvasH / scanH;
  const avgScale = (scaleX + scaleY) * 0.5;
  const rigs: SeesawRig[] = [];

  for (const sw of seesaws) {
    const cx = sw.cx * scaleX;
    const cy = sw.cy * scaleY;
    const pivotX = sw.pivotX * scaleX;
    const pivotY = sw.pivotY * scaleY;
    const length = Math.max(48, sw.length * avgScale);
    const thickness = Math.max(12, Math.min(34, sw.thickness * avgScale));
    const pivotRadius = Math.max(8, Math.min(24, sw.pivotRadius * avgScale));
    const kind: 'seesaw' | 'hinge' = sw.kind === 'hinge' ? 'hinge' : 'seesaw';

    const bar = Matter.Bodies.rectangle(cx, cy, length, thickness, {
      angle: sw.angle,
      friction: kind === 'hinge' ? 0.45 : 0.72,
      restitution: kind === 'hinge' ? 0.15 : 0.16,
      density: kind === 'hinge' ? 0.002 : 0.0022,
      frictionAir: kind === 'hinge' ? 0.025 : 0.024,
      chamfer: { radius: 4 },
      label: kind === 'hinge' ? 'ink:hinge' : 'ink:seesaw'
    });

    const pivot = Matter.Constraint.create({
      bodyA: bar,
      pointA: { x: pivotX - cx, y: pivotY - cy },
      pointB: { x: pivotX, y: pivotY },
      stiffness: 1,
      length: 0,
      damping: 0.05
    });

    rigs.push({
      bar,
      pivot,
      pivotX,
      pivotY,
      pivotRadius,
      initX: cx,
      initY: cy,
      initAngle: sw.angle,
      kind
    });
  }

  return rigs;
}

export function scaleVehicleSpec(
  vehicle: DetectedVehicle,
  scanW: number,
  scanH: number,
  canvasW: number,
  canvasH: number
): DetectedVehicle {
  const scaleX = canvasW / scanW;
  const scaleY = canvasH / scanH;
  const avgScale = (scaleX + scaleY) * 0.5;
  return {
    wheels: [
      {
        x: vehicle.wheels[0].x * scaleX,
        y: vehicle.wheels[0].y * scaleY,
        radius: Math.max(12, Math.min(44, vehicle.wheels[0].radius * avgScale)),
        circularity: vehicle.wheels[0].circularity
      },
      {
        x: vehicle.wheels[1].x * scaleX,
        y: vehicle.wheels[1].y * scaleY,
        radius: Math.max(12, Math.min(44, vehicle.wheels[1].radius * avgScale)),
        circularity: vehicle.wheels[1].circularity
      }
    ],
    chassisRects: vehicle.chassisRects.map((r) => ({
      x: r.x * scaleX,
      y: r.y * scaleY,
      width: Math.max(10, r.width * scaleX),
      height: Math.max(10, r.height * scaleY),
      angle: r.angle ?? 0
    })),
    chassisCentroid: {
      x: vehicle.chassisCentroid.x * scaleX,
      y: vehicle.chassisCentroid.y * scaleY
    },
    chassisPixels: vehicle.chassisPixels,
    hasDrawnChassis: vehicle.hasDrawnChassis
  };
}

export function createVehicleRig(
  spec: DetectedVehicle,
  targetX: number,
  targetY: number,
  canvasW: number,
  canvasH: number
): VehicleRig {
  const [w1Spec, w2Spec] = spec.wheels;
  const origMidX = (w1Spec.x + w2Spec.x) * 0.5;
  const origMidY = (w1Spec.y + w2Spec.y) * 0.5;
  const maxWheelR = Math.max(w1Spec.radius, w2Spec.radius);
  const halfSpanX = Math.abs(w2Spec.x - w1Spec.x) * 0.5 + maxWheelR + 6;
  const marginY = maxWheelR + 28;

  const safeX = Math.max(halfSpanX, Math.min(canvasW - halfSpanX, targetX));
  const safeY = Math.max(marginY, Math.min(canvasH - maxWheelR - 6, targetY));

  const dx = safeX - origMidX;
  const dy = safeY - origMidY;
  const wheelbase = Math.max(40, Math.hypot(w2Spec.x - w1Spec.x, w2Spec.y - w1Spec.y));

  const rects =
    spec.chassisRects.length > 0
      ? spec.chassisRects
      : [
          {
            x: origMidX,
            y: origMidY - maxWheelR * 0.25,
            width: wheelbase,
            height: 14,
            angle: Math.atan2(w2Spec.y - w1Spec.y, w2Spec.x - w1Spec.x)
          }
        ];

  const group = Matter.Body.nextGroup(true);
  const partBodies = rects.map((rect) =>
    Matter.Bodies.rectangle(rect.x + dx, rect.y + dy, rect.width, rect.height, {
      angle: rect.angle ?? 0,
      friction: 0.28,
      restitution: 0.14,
      density: 0.0022,
      collisionFilter: { group },
      label: 'vehicle:chassis'
    })
  );

  const chassis =
    partBodies.length === 1
      ? partBodies[0]
      : Matter.Body.create({
          parts: partBodies,
          friction: 0.28,
          restitution: 0.14,
          density: 0.0022,
          collisionFilter: { group },
          label: 'vehicle:chassis'
        });

  const clampedMass = Math.min(16, Math.max(4.5, chassis.mass));
  Matter.Body.setMass(chassis, clampedMass);
  const minInertia = clampedMass * wheelbase * wheelbase * 0.35;
  if (chassis.inertia < minInertia) {
    Matter.Body.setInertia(chassis, minInertia);
  }

  const wheel1Pos = { x: w1Spec.x + dx, y: w1Spec.y + dy };
  const wheel2Pos = { x: w2Spec.x + dx, y: w2Spec.y + dy };

  const wheel1 = Matter.Bodies.circle(wheel1Pos.x, wheel1Pos.y, w1Spec.radius, {
    friction: 0.95,
    frictionStatic: 1.0,
    frictionAir: 0.008,
    restitution: 0.14,
    density: 0.0035,
    collisionFilter: { group },
    label: 'vehicle:wheel'
  });

  const wheel2 = Matter.Bodies.circle(wheel2Pos.x, wheel2Pos.y, w2Spec.radius, {
    friction: 0.95,
    frictionStatic: 1.0,
    frictionAir: 0.008,
    restitution: 0.14,
    density: 0.0035,
    collisionFilter: { group },
    label: 'vehicle:wheel'
  });

  const maxWheelMass = Math.min(4.2, clampedMass * 0.45);
  Matter.Body.setMass(wheel1, Math.max(1.4, Math.min(maxWheelMass, wheel1.mass)));
  Matter.Body.setMass(wheel2, Math.max(1.4, Math.min(maxWheelMass, wheel2.mass)));

  const axle1 = Matter.Constraint.create({
    bodyA: chassis,
    pointA: { x: wheel1Pos.x - chassis.position.x, y: wheel1Pos.y - chassis.position.y },
    bodyB: wheel1,
    pointB: { x: 0, y: 0 },
    length: 0,
    stiffness: 0.48,
    damping: 0.12,
    label: 'vehicle:axle'
  });

  const axle2 = Matter.Constraint.create({
    bodyA: chassis,
    pointA: { x: wheel2Pos.x - chassis.position.x, y: wheel2Pos.y - chassis.position.y },
    bodyB: wheel2,
    pointB: { x: 0, y: 0 },
    length: 0,
    stiffness: 0.48,
    damping: 0.12,
    label: 'vehicle:axle'
  });

  return {
    chassis,
    wheels: [wheel1, wheel2],
    axles: [axle1, axle2],
    wheelRadii: [w1Spec.radius, w2Spec.radius],
    wheelbase,
    paperOrigin: { x: chassis.position.x - dx, y: chassis.position.y - dy }
  };
}

/**
 * Đẩy nhẹ bi/xe theo đa hướng ra khỏi vùng giao cắt tường tĩnh / Turbo / Bập bênh / Cửa xoay.
 */
export function resolvePlayerOverlapInWorld(params: {
  playerBodies: Matter.Body[];
  playerParts: Matter.Body[];
  vehicleRig: VehicleRig | null;
  staticBodies: Matter.Body[];
  seesawRigs: SeesawRig[];
  borderBodies: Matter.Body[];
  won: boolean;
  upVector: Point2D;
  canvasW: number;
  canvasH: number;
}): boolean {
  const {
    playerBodies,
    playerParts,
    vehicleRig,
    staticBodies,
    seesawRigs,
    borderBodies,
    won,
    upVector,
    canvasW,
    canvasH
  } = params;
  if (playerBodies.length === 0) return false;

  const solidObstacles = [
    ...staticBodies.filter(
      (b) => b.label === 'ink:wall' || b.label === 'ink:bounce' || b.label === 'ink:turbo'
    ),
    ...seesawRigs.map((r) => r.bar),
    ...borderBodies
  ];
  const dangerSensors = staticBodies.filter(
    (b) => b.label === 'ink:hazard' || (!won && b.label === 'ink:goal')
  );
  if (solidObstacles.length === 0) return false;

  const hasSolidOverlap = (): boolean => {
    for (const part of playerParts) {
      if (Matter.Query.collides(part, solidObstacles).length > 0) return true;
    }
    return false;
  };

  const hasDangerOverlap = (): boolean => {
    if (dangerSensors.length === 0) return false;
    for (const part of playerParts) {
      if (Matter.Query.collides(part, dangerSensors).length > 0) return true;
    }
    return false;
  };

  if (!hasSolidOverlap()) return false;

  const translatePlayer = (dx: number, dy: number): void => {
    for (const pb of playerBodies) {
      Matter.Body.translate(pb, { x: dx, y: dy });
    }
  };

  const margin = vehicleRig
    ? Math.max(vehicleRig.wheelRadii[0], vehicleRig.wheelRadii[1]) + 2
    : BALL_RADIUS + 4;

  const isInsideSafeBounds = (): boolean => {
    for (const pb of playerBodies) {
      if (
        pb.position.x < margin ||
        pb.position.x > canvasW - margin ||
        pb.position.y < margin ||
        pb.position.y > canvasH - margin
      ) {
        return false;
      }
    }
    return true;
  };

  const dirs: ReadonlyArray<Point2D> = [
    upVector,
    { x: 0, y: -1 },
    { x: -1, y: -0.6 },
    { x: 1, y: -0.6 },
    { x: -1, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: 1 }
  ];

  for (let dist = 8; dist <= 96; dist += 8) {
    for (const dir of dirs) {
      const len = Math.hypot(dir.x, dir.y) || 1;
      const dx = (dir.x / len) * dist;
      const dy = (dir.y / len) * dist;
      translatePlayer(dx, dy);
      if (isInsideSafeBounds() && !hasSolidOverlap() && !hasDangerOverlap()) {
        for (const pb of playerBodies) {
          if (pb.velocity.y > 0) {
            Matter.Body.setVelocity(pb, { x: pb.velocity.x * 0.6, y: -1.5 });
          }
        }
        return true;
      }
      translatePlayer(-dx, -dy);
    }
  }
  return false;
}
