/**
 * Bộ mã hóa / giải mã Ghost Challenge siêu gọn (Zero-Dependency, prefix `G1_`):
 * - Downsample quỹ đạo về tối đa 140 frame (~6–10Hz) → chuỗi chỉ ~180–750 ký tự, nhét vừa URL `#level=...&ghost=...`.
 * - Đóng gói 4 byte / frame: dt (1B, centiseconds) + x/y lượng tử hóa 10-bit + góc quay 4-bit.
 * - Có CRC-16/CCITT kiểm toàn vẹn chống link bị cắt cụt.
 */

import type { GhostFrame } from '../game/vaultStore';

export interface GhostChallengePayload {
  mode: 'ball' | 'vehicle';
  timeSec: number;
  stars: 1 | 2 | 3;
  frames: GhostFrame[];
}

const GHOST_PREFIX = 'G1_';
const GHOST_VERSION = 1;
const REF_W = 900;
const REF_H = 600;
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const B64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    table[B64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

function crc16Ccitt(bytes: Uint8Array, length: number): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const has2 = i + 2 < bytes.length;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (has1) out += B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    if (has2) out += B64_ALPHABET[b2 & 0x3f];
  }
  return out;
}

function base64UrlToBytes(input: string): Uint8Array | null {
  const clean = input.replace(/\s+/g, '').replace(/=+$/g, '');
  if (clean.length === 0 || clean.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let idx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = i + 2 < clean.length ? clean.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < clean.length ? clean.charCodeAt(i + 3) : -1;
    if (c0 >= 128 || c1 >= 128) return null;
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    const v2 = c2 >= 0 ? (c2 < 128 ? B64_LOOKUP[c2] : -1) : 0;
    const v3 = c3 >= 0 ? (c3 < 128 ? B64_LOOKUP[c3] : -1) : 0;
    if (v0 < 0 || v1 < 0 || (c2 >= 0 && v2 < 0) || (c3 >= 0 && v3 < 0)) return null;
    out[idx++] = (v0 << 2) | (v1 >> 4);
    if (c2 >= 0 && idx < out.length) out[idx++] = ((v1 & 0x0f) << 4) | (v2 >> 2);
    if (c3 >= 0 && idx < out.length) out[idx++] = ((v2 & 0x03) << 6) | v3;
  }
  return out.subarray(0, idx);
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function downsampleFrames(frames: GhostFrame[], maxFrames: number): GhostFrame[] {
  if (frames.length <= maxFrames) return frames;
  const out: GhostFrame[] = [];
  const lastIdx = frames.length - 1;
  for (let i = 0; i < maxFrames; i++) {
    const idx = Math.round((i / Math.max(1, maxFrames - 1)) * lastIdx);
    out.push(frames[idx]);
  }
  return out;
}

export function encodeGhostChallenge(
  payload: GhostChallengePayload,
  maxFrames = 140
): string {
  const frames = downsampleFrames(
    payload.frames.filter((f) => Number.isFinite(f.t) && Number.isFinite(f.x) && Number.isFinite(f.y)),
    Math.max(2, Math.min(240, maxFrames))
  );
  if (frames.length < 2) {
    throw new Error('Cần ít nhất 2 khung hình để mã hóa Ghost Challenge.');
  }
  const timeCs = Math.round(clamp(payload.timeSec * 100, 1, 65535));
  const flags =
    (payload.mode === 'vehicle' ? 0x01 : 0) |
    ((clamp(Math.round(payload.stars), 1, 3) & 0x03) << 1);

  const buf: number[] = [
    GHOST_VERSION,
    flags,
    (timeCs >> 8) & 0xff,
    timeCs & 0xff,
    (frames.length >> 8) & 0xff,
    frames.length & 0xff
  ];

  let prevT = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const dtCs = i === 0 ? 0 : Math.round(clamp((f.t - prevT) * 100, 0, 255));
    prevT = i === 0 ? f.t : prevT + dtCs / 100;

    const x10 = Math.round(clamp((f.x / REF_W) * 1023, 0, 1023));
    const y10 = Math.round(clamp((f.y / REF_H) * 1023, 0, 1023));
    const normAng = (((f.angle + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const ang4 = Math.round((normAng / (Math.PI * 2)) * 16) & 0x0f;

    // Đóng gói 24-bit: x10 (10 bit) | y10 (10 bit) | ang4 (4 bit)
    const packed = (x10 << 14) | (y10 << 4) | ang4;
    buf.push(dtCs, (packed >> 16) & 0xff, (packed >> 8) & 0xff, packed & 0xff);
  }

  const body = new Uint8Array(buf);
  const crc = crc16Ccitt(body, body.length);
  const full = new Uint8Array(body.length + 2);
  full.set(body, 0);
  full[body.length] = (crc >> 8) & 0xff;
  full[body.length + 1] = crc & 0xff;

  return `${GHOST_PREFIX}${bytesToBase64Url(full)}`;
}

export function decodeGhostChallenge(token: string): GhostChallengePayload | null {
  const clean = token.trim();
  if (!clean.startsWith(GHOST_PREFIX)) return null;
  const bytes = base64UrlToBytes(clean.slice(GHOST_PREFIX.length));
  if (!bytes || bytes.length < 8) return null;

  const bodyLen = bytes.length - 2;
  const expectedCrc = (bytes[bodyLen] << 8) | bytes[bodyLen + 1];
  if (crc16Ccitt(bytes, bodyLen) !== expectedCrc) return null;

  const version = bytes[0];
  if (version !== GHOST_VERSION) return null;
  const flags = bytes[1];
  const mode: 'ball' | 'vehicle' = (flags & 0x01) !== 0 ? 'vehicle' : 'ball';
  const rawStars = (flags >> 1) & 0x03;
  const stars: 1 | 2 | 3 = rawStars === 3 ? 3 : rawStars === 2 ? 2 : 1;
  const timeCs = (bytes[2] << 8) | bytes[3];
  const frameCount = (bytes[4] << 8) | bytes[5];
  if (timeCs === 0 || frameCount < 2 || 6 + frameCount * 4 !== bodyLen) return null;

  const frames: GhostFrame[] = [];
  let t = 0;
  let offset = 6;
  for (let i = 0; i < frameCount; i++) {
    const dtCs = bytes[offset++];
    const packed = (bytes[offset++] << 16) | (bytes[offset++] << 8) | bytes[offset++];
    t += dtCs / 100;
    const x10 = (packed >> 14) & 0x3ff;
    const y10 = (packed >> 4) & 0x3ff;
    const ang4 = packed & 0x0f;
    const x = Math.round((x10 / 1023) * REF_W * 10) / 10;
    const y = Math.round((y10 / 1023) * REF_H * 10) / 10;
    const angle = Math.round(((ang4 / 16) * Math.PI * 2 - Math.PI) * 100) / 100;
    frames.push({ t: Math.round(t * 100) / 100, x, y, angle });
  }

  return {
    mode,
    timeSec: Math.round((timeCs / 100) * 100) / 100,
    stars,
    frames
  };
}

export function extractGhostTokenFromLocation(hash: string, search: string): string | null {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get('ghost');
  if (fromHash && fromHash.startsWith(GHOST_PREFIX)) return fromHash;
  const fromSearch = new URLSearchParams(search).get('ghost');
  return fromSearch && fromSearch.startsWith(GHOST_PREFIX) ? fromSearch : null;
}
