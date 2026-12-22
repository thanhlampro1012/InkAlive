/**
 * Bộ mã hóa / giải mã màn chơi vào URL (Zero-Dependency, v3.2):
 * - Gom InkSegment liên tiếp thành Polyline khép kín/mở + Auto-Budget RDP giữ URL <= ~2 KB.
 * - Lượng tử hóa tọa độ 12-bit (sai số < 0.12 px trên khung 900x600) thành 3 byte / điểm.
 * - Hỗ trợ đầy đủ: Tường/Lò xo/Bẫy, Điểm xuất phát, Vùng đích, và Xe ghép Draw & Weld.
 * - Mã kiểm lỗi CRC-16/CCITT chống link bị cắt cụt hoặc sai lệch.
 * - Tô đặc đa giác `evenodd` khi vẽ lại lên giấy ảo để chia sẻ -> quét lại nhiều vòng không phình nét.
 */

import {
  ramerDouglasPeucker,
  simplifyClosedLoop,
  type ChassisRect,
  type DetectedSeesaw,
  type DetectedVehicle,
  type InkScanResult,
  type InkSegment,
  type InkZone,
  type Point2D,
  type PortalZone,
  type SolidInkRole,
  type StarZone
} from '../vision/inkPipeline';

const CODEC_VERSION = 3;
const FLAG_HAS_GOAL = 0x01;
const FLAG_HAS_VEHICLE = 0x02;
const FLAG_VEHICLE_DRAWN_CHASSIS = 0x04;
const FLAG_HAS_EXPLICIT_SPAWN = 0x08;
const FLAG_HAS_STARS = 0x10;
const FLAG_HAS_SEESAWS = 0x20;
const FLAG_HAS_PORTALS = 0x40;

const ROLE_TO_CODE: Record<SolidInkRole, number> = {
  wall: 0,
  bounce: 1,
  hazard: 2,
  turbo: 3
};

const CODE_TO_ROLE: ReadonlyArray<SolidInkRole> = ['wall', 'bounce', 'hazard', 'turbo'];

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export interface EncodedLevelInfo {
  token: string;
  byteLength: number;
  charLength: number;
  segmentCount: number;
  budgetCompressed: boolean;
}

export interface ShareUrlInfo extends EncodedLevelInfo {
  url: string;
  kbText: string;
}

interface PolylineGroup {
  role: SolidInkRole;
  thickness: number;
  closed: boolean;
  points: Point2D[];
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function crc16Ccitt(bytes: Uint8Array, length: number): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    const has1 = i < bytes.length;
    const b1 = has1 ? bytes[i++] : 0;
    const has2 = i < bytes.length;
    const b2 = has2 ? bytes[i++] : 0;

    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (has1) {
      out += B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (has2) {
      out += B64_ALPHABET[b2 & 0x3f];
    }
  }
  return out;
}

const B64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    table[B64_ALPHABET.charCodeAt(i)] = i;
  }
  table['+'.charCodeAt(0)] = 62;
  table['/'.charCodeAt(0)] = 63;
  return table;
})();

export function base64UrlToBytes(input: string): Uint8Array | null {
  // Loại bỏ khoảng trắng/xuống dòng khi copy qua ứng dụng chat
  const clean = input.replace(/\s+/g, '').replace(/=+$/g, '');
  if (clean.length === 0 || clean.length % 4 === 1) return null;

  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = i + 2 < clean.length ? clean.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < clean.length ? clean.charCodeAt(i + 3) : -1;

    if (c0 >= 128 || c1 >= 128) return null;
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    if (v0 < 0 || v1 < 0) return null;

    const v2 = c2 >= 0 ? (c2 < 128 ? B64_LOOKUP[c2] : -1) : 0;
    const v3 = c3 >= 0 ? (c3 < 128 ? B64_LOOKUP[c3] : -1) : 0;
    if ((c2 >= 0 && v2 < 0) || (c3 >= 0 && v3 < 0)) return null;

    out[outIdx++] = (v0 << 2) | (v1 >> 4);
    if (c2 >= 0 && outIdx < outLen) {
      out[outIdx++] = ((v1 & 0x0f) << 4) | (v2 >> 2);
    }
    if (c3 >= 0 && outIdx < outLen) {
      out[outIdx++] = ((v2 & 0x03) << 6) | v3;
    }
  }

  return out;
}

function packPair12(
  buf: number[],
  x: number,
  y: number,
  maxX: number,
  maxY: number
): void {
  const qx = clampInt((x / Math.max(1, maxX)) * 4095, 0, 4095);
  const qy = clampInt((y / Math.max(1, maxY)) * 4095, 0, 4095);
  buf.push((qx >> 4) & 0xff);
  buf.push(((qx & 0x0f) << 4) | ((qy >> 8) & 0x0f));
  buf.push(qy & 0xff);
}

function unpackPair12(
  bytes: Uint8Array,
  offset: number,
  maxX: number,
  maxY: number
): { x: number; y: number } {
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const qx = (b0 << 4) | (b1 >> 4);
  const qy = ((b1 & 0x0f) << 8) | b2;
  return {
    x: Math.round(((qx / 4095) * maxX) * 10) / 10,
    y: Math.round(((qy / 4095) * maxY) * 10) / 10
  };
}

function pushUint16(buf: number[], val: number): void {
  const v = clampInt(val, 0, 65535);
  buf.push((v >> 8) & 0xff, v & 0xff);
}

function readUint16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

/**
 * Gom danh sách InkSegment thành chuỗi Polyline khép kín hoặc mở để giảm mạnh số byte mã hóa.
 */
function groupSegmentsToPolylines(
  segments: InkSegment[],
  maxPointsPerPolyline = 254
): PolylineGroup[] {
  const groups: PolylineGroup[] = [];
  let current: PolylineGroup | null = null;

  const flushCurrent = (): void => {
    if (!current || current.points.length < 2) return;
    const first = current.points[0];
    const last = current.points[current.points.length - 1];
    if (
      current.points.length >= 4 &&
      Math.hypot(last.x - first.x, last.y - first.y) <= 1.5
    ) {
      current.points.pop();
      current.closed = true;
    }
    groups.push(current);
    current = null;
  };

  for (const seg of segments) {
    if (
      !Number.isFinite(seg.x1) ||
      !Number.isFinite(seg.y1) ||
      !Number.isFinite(seg.x2) ||
      !Number.isFinite(seg.y2)
    ) {
      continue;
    }
    const thick = clampInt(seg.thickness, 1, 31);
    const canChain =
      current !== null &&
      current.role === seg.role &&
      current.thickness === thick &&
      current.points.length < maxPointsPerPolyline &&
      Math.hypot(
        current.points[current.points.length - 1].x - seg.x1,
        current.points[current.points.length - 1].y - seg.y1
      ) <= 1.5;

    if (canChain && current) {
      current.points.push({ x: seg.x2, y: seg.y2 });
    } else {
      flushCurrent();
      current = {
        role: seg.role,
        thickness: thick,
        closed: false,
        points: [
          { x: seg.x1, y: seg.y1 },
          { x: seg.x2, y: seg.y2 }
        ]
      };
    }
  }
  flushCurrent();

  return groups;
}

/**
 * Rút gọn nhẹ các Polyline bằng RDP khi bản vẽ quá dày đặc vượt ngân sách URL (~2 KB).
 */
function simplifyPolylinesForBudget(polylines: PolylineGroup[], epsilon: number): PolylineGroup[] {
  const out: PolylineGroup[] = [];
  for (const poly of polylines) {
    if (poly.points.length <= 3) {
      out.push(poly);
      continue;
    }
    if (poly.closed) {
      const reduced = simplifyClosedLoop(poly.points, epsilon);
      if (reduced.length >= 3) {
        out.push({ ...poly, points: reduced, closed: true });
      } else if (
        reduced.length === 2 &&
        Math.hypot(reduced[1].x - reduced[0].x, reduced[1].y - reduced[0].y) >= 4
      ) {
        out.push({ ...poly, points: reduced, closed: false });
      }
    } else {
      const reduced = ramerDouglasPeucker(poly.points, epsilon);
      if (reduced.length >= 2) {
        out.push({ ...poly, points: reduced, closed: false });
      }
    }
  }
  return out;
}

function serializeWithPolylines(
  scan: InkScanResult,
  polylines: PolylineGroup[]
): { token: string; byteLength: number; segmentCount: number } {
  const srcW = Math.max(64, scan.width);
  const srcH = Math.max(64, scan.height);
  // Co giãn đồng nhất giữ nguyên tỷ lệ khung hình kể cả ảnh camera > 4096px
  const dimScale = Math.min(1, 4096 / Math.max(srcW, srcH));
  const width = clampInt(srcW * dimScale, 64, 4096);
  const height = clampInt(srcH * dimScale, 64, 4096);
  const scaleX = width / srcW;
  const scaleY = height / srcH;

  const buf: number[] = [];

  const stars = (scan.stars ?? []).slice(0, 8);
  const seesaws = (scan.seesaws ?? []).slice(0, 6);
  const portals = (scan.portals ?? []).slice(0, 4);
  let flags = 0;
  if (scan.goalZone) flags |= FLAG_HAS_GOAL;
  if (scan.zones.some((z) => z.role === 'spawn')) flags |= FLAG_HAS_EXPLICIT_SPAWN;
  if (scan.vehicle) {
    flags |= FLAG_HAS_VEHICLE;
    if (scan.vehicle.hasDrawnChassis) flags |= FLAG_VEHICLE_DRAWN_CHASSIS;
  }
  if (stars.length > 0) flags |= FLAG_HAS_STARS;
  if (seesaws.length > 0) flags |= FLAG_HAS_SEESAWS;
  if (portals.length > 0) flags |= FLAG_HAS_PORTALS;

  buf.push(CODEC_VERSION, flags);
  pushUint16(buf, width);
  pushUint16(buf, height);
  packPair12(buf, scan.spawnPoint.x * scaleX, scan.spawnPoint.y * scaleY, width, height);

  if (scan.goalZone) {
    packPair12(buf, scan.goalZone.x * scaleX, scan.goalZone.y * scaleY, width, height);
    buf.push(clampInt(scan.goalZone.radius * ((scaleX + scaleY) * 0.5), 8, 255));
  }

  if (scan.vehicle) {
    const [w1, w2] = scan.vehicle.wheels;
    const avgScale = (scaleX + scaleY) * 0.5;
    packPair12(buf, w1.x * scaleX, w1.y * scaleY, width, height);
    buf.push(clampInt(w1.radius * avgScale, 8, 255));
    packPair12(buf, w2.x * scaleX, w2.y * scaleY, width, height);
    buf.push(clampInt(w2.radius * avgScale, 8, 255));

    const rects = scan.vehicle.chassisRects.slice(0, 64);
    buf.push(rects.length);
    for (const r of rects) {
      packPair12(buf, r.x * scaleX, r.y * scaleY, width, height);
      packPair12(buf, r.width * scaleX, r.height * scaleY, width, height);
    }
  }

  const capped = polylines.slice(0, 65535);
  pushUint16(buf, capped.length);

  let segmentCount = 0;
  for (const poly of capped) {
    const roleCode = ROLE_TO_CODE[poly.role] ?? 0;
    const meta =
      ((roleCode & 0x03) << 6) |
      ((poly.closed ? 1 : 0) << 5) |
      (clampInt(poly.thickness, 1, 31) & 0x1f);
    buf.push(meta, poly.points.length);
    for (const pt of poly.points) {
      packPair12(buf, pt.x * scaleX, pt.y * scaleY, width, height);
    }
    segmentCount += poly.closed ? poly.points.length : poly.points.length - 1;
  }

  const avgScale = (scaleX + scaleY) * 0.5;
  if (stars.length > 0) {
    buf.push(stars.length);
    for (const st of stars) {
      packPair12(buf, st.x * scaleX, st.y * scaleY, width, height);
      buf.push(clampInt(st.radius * avgScale, 8, 60));
    }
  }

  if (seesaws.length > 0) {
    buf.push(seesaws.length);
    for (const sw of seesaws) {
      packPair12(buf, sw.pivotX * scaleX, sw.pivotY * scaleY, width, height);
      packPair12(buf, sw.cx * scaleX, sw.cy * scaleY, width, height);
      buf.push(clampInt(sw.pivotRadius * avgScale, 6, 48));
      buf.push(clampInt((sw.length * avgScale) / 2, 16, 255));
      // Bit cao 0x80 đánh dấu Cửa xoay/Con lắc lệch tâm ('hinge'); 7 bit thấp là độ dày (8..63)
      const thickByte = (sw.kind === 'hinge' ? 0x80 : 0) | clampInt(sw.thickness * avgScale, 8, 63);
      buf.push(thickByte);
      // Lượng tử hóa góc [-PI..PI) vào 0..255 chia cho 256 để 0°, ±90°, ±180° chính xác tuyệt đối 0.00°
      const normAng = (((sw.angle + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      buf.push(Math.round((normAng / (Math.PI * 2)) * 256) & 0xff);
    }
  }

  if (portals.length > 0) {
    buf.push(portals.length);
    for (const pt of portals) {
      packPair12(buf, pt.x * scaleX, pt.y * scaleY, width, height);
      buf.push(((pt.pairId & 0x03) << 6) | clampInt(pt.radius * avgScale, 8, 63));
    }
  }

  const payloadWithoutCrc = new Uint8Array(buf);
  const crc = crc16Ccitt(payloadWithoutCrc, payloadWithoutCrc.length);
  const finalBytes = new Uint8Array(payloadWithoutCrc.length + 2);
  finalBytes.set(payloadWithoutCrc, 0);
  finalBytes[payloadWithoutCrc.length] = (crc >> 8) & 0xff;
  finalBytes[payloadWithoutCrc.length + 1] = crc & 0xff;

  return {
    token: bytesToBase64Url(finalBytes),
    byteLength: finalBytes.length,
    segmentCount
  };
}

/**
 * Mã hóa toàn bộ màn chơi sang chuỗi Base64URL gọn nhẹ (tự rút gọn RDP nếu vượt `maxCharBudget`).
 */
export function encodeLevelToToken(
  scan: InkScanResult,
  options?: { maxCharBudget?: number }
): EncodedLevelInfo {
  const maxCharBudget = options?.maxCharBudget ?? 2400;
  const basePolylines = groupSegmentsToPolylines(scan.segments);
  let best = serializeWithPolylines(scan, basePolylines);
  let budgetCompressed = false;

  if (best.token.length > maxCharBudget) {
    let working = basePolylines;
    for (const eps of [4, 6.5, 10, 15]) {
      working = simplifyPolylinesForBudget(basePolylines, eps);
      const attempt = serializeWithPolylines(scan, working);
      best = attempt;
      budgetCompressed = true;
      if (attempt.token.length <= maxCharBudget) break;
    }

    // Dự phòng khi bản vẽ có >140 nét ngắn 2–3 điểm (RDP không rút thêm được): loại dần các nét nhiễu ngắn nhất
    if (best.token.length > maxCharBudget && working.length > 4) {
      const scored = working.map((poly) => {
        let len = 0;
        for (let i = 1; i < poly.points.length; i++) {
          len += Math.hypot(
            poly.points[i].x - poly.points[i - 1].x,
            poly.points[i].y - poly.points[i - 1].y
          );
        }
        const roleBoost = poly.role === 'wall' ? 1 : 1.35;
        return { poly, score: len * roleBoost };
      });
      scored.sort((a, b) => b.score - a.score);

      let keep = scored.length;
      while (keep > 4 && best.token.length > maxCharBudget) {
        keep = Math.max(4, Math.floor(keep * 0.8));
        best = serializeWithPolylines(
          scan,
          scored.slice(0, keep).map((s) => s.poly)
        );
        budgetCompressed = true;
      }
    }
  }

  return {
    token: best.token,
    byteLength: best.byteLength,
    charLength: best.token.length,
    segmentCount: best.segmentCount,
    budgetCompressed
  };
}

/**
 * Giải mã chuỗi Base64URL thành đối tượng InkScanResult hoàn chỉnh để nạp trực tiếp vào sân chơi.
 */
export function decodeLevelFromToken(token: string): InkScanResult | null {
  const bytes = base64UrlToBytes(token);
  if (!bytes || bytes.length < 13) return null;

  const bodyLen = bytes.length - 2;
  const expectedCrc = readUint16(bytes, bodyLen);
  const actualCrc = crc16Ccitt(bytes, bodyLen);
  if (expectedCrc !== actualCrc) return null;

  let offset = 0;
  const version = bytes[offset++];
  // Tương thích ngược 100% với cả link v3/v4 (version = 1), v5 (version = 2) và v6 (version = 3)
  if (version !== 1 && version !== 2 && version !== CODEC_VERSION) return null;

  const flags = bytes[offset++];
  const width = readUint16(bytes, offset);
  offset += 2;
  const height = readUint16(bytes, offset);
  offset += 2;
  if (width < 64 || height < 64) return null;

  if (offset + 3 > bodyLen) return null;
  const spawnPoint = unpackPair12(bytes, offset, width, height);
  offset += 3;

  const hasExplicitSpawn = (flags & FLAG_HAS_EXPLICIT_SPAWN) !== 0;
  const zones: InkZone[] = hasExplicitSpawn
    ? [{ role: 'spawn', x: spawnPoint.x, y: spawnPoint.y, radius: 18 }]
    : [];

  let goalZone: InkZone | null = null;
  if ((flags & FLAG_HAS_GOAL) !== 0) {
    if (offset + 4 > bodyLen) return null;
    const gp = unpackPair12(bytes, offset, width, height);
    offset += 3;
    const radius = Math.max(12, bytes[offset++]);
    goalZone = { role: 'goal', x: gp.x, y: gp.y, radius };
    zones.push(goalZone);
  }

  let vehicle: DetectedVehicle | null = null;
  if ((flags & FLAG_HAS_VEHICLE) !== 0) {
    if (offset + 9 > bodyLen) return null;
    const w1Pos = unpackPair12(bytes, offset, width, height);
    offset += 3;
    const w1R = Math.max(8, bytes[offset++]);
    const w2Pos = unpackPair12(bytes, offset, width, height);
    offset += 3;
    const w2R = Math.max(8, bytes[offset++]);
    const rectCount = bytes[offset++];

    if (offset + rectCount * 6 > bodyLen) return null;
    const chassisRects: ChassisRect[] = [];
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < rectCount; i++) {
      const center = unpackPair12(bytes, offset, width, height);
      offset += 3;
      const size = unpackPair12(bytes, offset, width, height);
      offset += 3;
      chassisRects.push({
        x: center.x,
        y: center.y,
        width: Math.max(8, size.x),
        height: Math.max(8, size.y)
      });
      sumX += center.x;
      sumY += center.y;
    }

    const hasDrawnChassis = (flags & FLAG_VEHICLE_DRAWN_CHASSIS) !== 0;
    // Khôi phục góc nghiêng thanh nối mặc định giữa 2 bánh khi người dùng không vẽ khung riêng
    if (!hasDrawnChassis && chassisRects.length === 1) {
      chassisRects[0].angle =
        Math.round(Math.atan2(w2Pos.y - w1Pos.y, w2Pos.x - w1Pos.x) * 1000) / 1000;
    }

    vehicle = {
      wheels: [
        { x: w1Pos.x, y: w1Pos.y, radius: w1R, circularity: 0.95 },
        { x: w2Pos.x, y: w2Pos.y, radius: w2R, circularity: 0.95 }
      ],
      chassisRects,
      chassisCentroid:
        chassisRects.length > 0
          ? { x: sumX / chassisRects.length, y: sumY / chassisRects.length }
          : { x: (w1Pos.x + w2Pos.x) * 0.5, y: (w1Pos.y + w2Pos.y) * 0.5 },
      chassisPixels: chassisRects.length * 10,
      hasDrawnChassis
    };
  }

  if (offset + 2 > bodyLen) return null;
  const polyCount = readUint16(bytes, offset);
  offset += 2;

  const segments: InkSegment[] = [];
  for (let p = 0; p < polyCount; p++) {
    if (offset + 2 > bodyLen) return null;
    const meta = bytes[offset++];
    const ptCount = bytes[offset++];
    const roleIdx = (meta >> 6) & 0x03;
    const closed = ((meta >> 5) & 0x01) === 1;
    const thickness = Math.max(4, meta & 0x1f);
    const role = CODE_TO_ROLE[roleIdx];
    if (!role || ptCount < 2) return null;
    if (offset + ptCount * 3 > bodyLen) return null;

    const pts: Point2D[] = [];
    for (let i = 0; i < ptCount; i++) {
      pts.push(unpackPair12(bytes, offset, width, height));
      offset += 3;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      segments.push({
        role,
        x1: pts[i].x,
        y1: pts[i].y,
        x2: pts[i + 1].x,
        y2: pts[i + 1].y,
        thickness
      });
    }
    if (closed && pts.length >= 3) {
      segments.push({
        role,
        x1: pts[pts.length - 1].x,
        y1: pts[pts.length - 1].y,
        x2: pts[0].x,
        y2: pts[0].y,
        thickness
      });
    }
  }

  const stars: StarZone[] = [];
  if (version >= 2 && (flags & FLAG_HAS_STARS) !== 0) {
    if (offset + 1 > bodyLen) return null;
    const starCount = bytes[offset++];
    if (offset + starCount * 4 > bodyLen) return null;
    for (let i = 0; i < starCount; i++) {
      const sp = unpackPair12(bytes, offset, width, height);
      offset += 3;
      const radius = Math.max(10, bytes[offset++]);
      stars.push({ x: sp.x, y: sp.y, radius });
    }
  }

  const seesaws: DetectedSeesaw[] = [];
  if (version >= 2 && (flags & FLAG_HAS_SEESAWS) !== 0) {
    if (offset + 1 > bodyLen) return null;
    const swCount = bytes[offset++];
    if (offset + swCount * 10 > bodyLen) return null;
    for (let i = 0; i < swCount; i++) {
      const piv = unpackPair12(bytes, offset, width, height);
      offset += 3;
      const ctr = unpackPair12(bytes, offset, width, height);
      offset += 3;
      const pivotRadius = Math.max(8, bytes[offset++]);
      const length = Math.max(32, bytes[offset++] * 2);
      const rawThick = bytes[offset++];
      const kind: 'seesaw' | 'hinge' = version >= 3 && (rawThick & 0x80) !== 0 ? 'hinge' : 'seesaw';
      const thickness = Math.max(10, Math.min(64, version >= 3 ? rawThick & 0x7f : rawThick));
      const angleByte = bytes[offset++];
      const angle = (angleByte / 256) * Math.PI * 2 - Math.PI;
      seesaws.push({
        pivotX: piv.x,
        pivotY: piv.y,
        pivotRadius,
        cx: ctr.x,
        cy: ctr.y,
        length,
        thickness,
        angle: Math.round(angle * 1000) / 1000,
        kind
      });
    }
  }

  const portals: PortalZone[] = [];
  if (version >= 3 && (flags & FLAG_HAS_PORTALS) !== 0) {
    if (offset + 1 > bodyLen) return null;
    const portalCount = bytes[offset++];
    if (offset + portalCount * 4 > bodyLen) return null;
    for (let i = 0; i < portalCount; i++) {
      const pos = unpackPair12(bytes, offset, width, height);
      offset += 3;
      const meta = bytes[offset++];
      const pairId = (meta >> 6) & 0x03;
      const radius = Math.max(10, Math.min(48, meta & 0x3f));
      portals.push({ x: pos.x, y: pos.y, radius, pairId });
    }
  }

  if (offset !== bodyLen) return null;

  return {
    width,
    height,
    segments,
    zones,
    spawnPoint,
    goalZone,
    vehicle,
    stars,
    portals,
    seesaws,
    stats: {
      processingMs: 0,
      wallPixels: segments.filter((s) => s.role === 'wall').length,
      hazardPixels: segments.filter((s) => s.role === 'hazard').length,
      bouncePixels: segments.filter((s) => s.role === 'bounce').length,
      turboPixels: segments.filter((s) => s.role === 'turbo').length,
      goalPixels: goalZone ? 1 : 0,
      spawnPixels: hasExplicitSpawn ? 1 : 0,
      starPixels: stars.length,
      portalPixels: portals.length,
      wheelPixels: vehicle ? 2 : seesaws.length,
      contourLoops: polyCount,
      finalSegments: segments.length
    }
  };
}

/**
 * Tạo URL chia sẻ hoàn chỉnh gắn token vào hash (`#level=...`).
 */
export function buildShareUrl(scan: InkScanResult, baseHref?: string): ShareUrlInfo {
  const encoded = encodeLevelToToken(scan);
  const href = baseHref ?? (typeof window !== 'undefined' ? window.location.href : 'https://inkalive.local/');
  const cleanBase = href.split('#')[0].split('?')[0];
  const url = `${cleanBase}#level=${encoded.token}`;
  const kb = encoded.charLength / 1024;
  return {
    ...encoded,
    url,
    kbText: `${kb.toFixed(2)} KB`
  };
}

/**
 * Tách token màn chơi từ `location.hash` (#level=...) hoặc `location.search` (?level=...).
 */
export function extractLevelTokenFromLocation(hash: string, search: string): string | null {
  const fromHash = hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(fromHash);
  const hashLevel = hashParams.get('level');
  if (hashLevel) return hashLevel;

  const searchParams = new URLSearchParams(search);
  const queryLevel = searchParams.get('level');
  return queryLevel || null;
}

/**
 * Vẽ lại màn chơi đã giải mã lên tờ giấy ảo A4 bằng tô đặc `evenodd` cho vòng khép kín
 * để khi người nhận quét lại hoặc chia sẻ tiếp (Gen2/Gen3) nét mực giữ nguyên kích thước, không phình/vỡ lỗ!
 */
export function renderLevelPreviewToPaper(
  scan: InkScanResult,
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number
): void {
  const grad = ctx.createLinearGradient(0, 0, targetW, targetH);
  grad.addColorStop(0, '#fcfbf7');
  grad.addColorStop(1, '#edeae0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, targetW, targetH);

  const scaleX = targetW / scan.width;
  const scaleY = targetH / scan.height;
  const avgScale = (scaleX + scaleY) * 0.5;

  const colorByRole: Record<SolidInkRole, string> = {
    wall: '#18181b',
    bounce: '#2563eb',
    hazard: '#dc2626',
    turbo: '#06b6d4'
  };

  // Dùng maxPointsPerPolyline = Infinity khi vẽ lại để không bao giờ xé đôi vòng khép kín > 254 đỉnh
  const polylines = groupSegmentsToPolylines(scan.segments, Infinity);
  const roles: SolidInkRole[] = ['wall', 'bounce', 'hazard', 'turbo'];

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const role of roles) {
    const color = colorByRole[role];
    const rolePolys = polylines.filter((p) => p.role === role);
    const closedPolys = rolePolys.filter((p) => p.closed && p.points.length >= 3);
    const openPolys = rolePolys.filter((p) => !p.closed || p.points.length < 3);

    // Tô đặc toàn bộ các vòng đường viền khép kín bằng quy tắc evenodd (giữ nguyên độ dày & lỗ rỗng!)
    if (closedPolys.length > 0) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const poly of closedPolys) {
        ctx.moveTo(poly.points[0].x * scaleX, poly.points[0].y * scaleY);
        for (let i = 1; i < poly.points.length; i++) {
          ctx.lineTo(poly.points[i].x * scaleX, poly.points[i].y * scaleY);
        }
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }

    // Các nét đơn mở (2 đỉnh): giữ >= 10px trên giấy thật (Gen2 CV) và mảnh 2px trên thumbnail nhỏ
    for (const poly of openPolys) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(targetW >= 400 ? 10 : 2, poly.thickness * avgScale);
      ctx.beginPath();
      ctx.moveTo(poly.points[0].x * scaleX, poly.points[0].y * scaleY);
      for (let i = 1; i < poly.points.length; i++) {
        ctx.lineTo(poly.points[i].x * scaleX, poly.points[i].y * scaleY);
      }
      ctx.stroke();
    }
  }

  // Vẽ xe Draw & Weld (chỉ tô khung đen nếu thực sự là khung do người dùng vẽ)
  if (scan.vehicle) {
    if (scan.vehicle.hasDrawnChassis) {
      ctx.fillStyle = '#18181b';
      for (const r of scan.vehicle.chassisRects) {
        ctx.fillRect(
          (r.x - r.width * 0.5) * scaleX,
          (r.y - r.height * 0.5) * scaleY,
          r.width * scaleX,
          r.height * scaleY
        );
      }
    }
    ctx.fillStyle = '#9333ea';
    for (const w of scan.vehicle.wheels) {
      ctx.beginPath();
      ctx.arc(w.x * scaleX, w.y * scaleY, w.radius * avgScale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Vẽ các cơ cấu Bập Bênh (thanh đen + chấm tím chốt xoay; scale trước rotate để giữ chuẩn mọi tỷ lệ)
  if (scan.seesaws && scan.seesaws.length > 0) {
    for (const sw of scan.seesaws) {
      ctx.save();
      ctx.scale(scaleX, scaleY);
      ctx.translate(sw.cx, sw.cy);
      ctx.rotate(sw.angle);
      ctx.fillStyle = '#18181b';
      ctx.fillRect(-sw.length * 0.5, -sw.thickness * 0.5, sw.length, sw.thickness);
      ctx.restore();

      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(sw.pivotX * scaleX, sw.pivotY * scaleY, sw.pivotRadius * avgScale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Vẽ các Sao Vàng thu thập
  if (scan.stars && scan.stars.length > 0) {
    ctx.fillStyle = '#facc15';
    for (const st of scan.stars) {
      ctx.beginPath();
      ctx.arc(st.x * scaleX, st.y * scaleY, st.radius * avgScale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Vẽ các Cổng Dịch Chuyển Hồng (v6)
  if (scan.portals && scan.portals.length > 0) {
    ctx.fillStyle = '#ec4899';
    for (const pt of scan.portals) {
      ctx.beginPath();
      ctx.arc(
        pt.x * scaleX,
        pt.y * scaleY,
        Math.max(12, pt.radius) * avgScale,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  // Chỉ vẽ chấm cam xuất phát khi màn gốc thực sự có vẽ chấm cam (không đục lỗ giả lên tường!)
  const hasExplicitSpawn = scan.zones.some((z) => z.role === 'spawn');
  if (hasExplicitSpawn) {
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.arc(scan.spawnPoint.x * scaleX, scan.spawnPoint.y * scaleY, 20 * avgScale, 0, Math.PI * 2);
    ctx.fill();
  }

  // Vẽ vùng đích xanh lá
  if (scan.goalZone) {
    ctx.fillStyle = '#16a34a';
    ctx.beginPath();
    ctx.arc(
      scan.goalZone.x * scaleX,
      scan.goalZone.y * scaleY,
      scan.goalZone.radius * avgScale,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.restore();
}
