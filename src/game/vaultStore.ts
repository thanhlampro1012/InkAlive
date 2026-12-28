/**
 * InkVault — Lưu trữ cục bộ (Zero-Dependency, localStorage):
 * 1. Thư viện màn chơi cá nhân (lưu/tải/xóa bản vẽ & bản quét A4 kèm token siêu gọn ~0.5-1.8 KB).
 * 2. Auto-Save bản nháp gần nhất (chống mất công vẽ nếu lỡ F5).
 * 3. Bảng kỷ lục từng màn: Best Time, 3 Sao & quỹ đạo Ghost Replay của lượt chạy nhanh nhất.
 */

import { decodeLevelFromToken } from '../share/levelCodec';
import { decodePicture } from '../share/pictureCodec';
import type { ColorCalibrationProfile } from '../vision/inkPipeline';

export interface GhostFrame {
  t: number;
  x: number;
  y: number;
  angle: number;
  w1x?: number;
  w1y?: number;
  w2x?: number;
  w2y?: number;
}

export interface LevelRecord {
  levelId: string;
  /** Thời gian kỷ lục trung thực (null nếu mới chỉ thắng bằng chế độ thả bi). */
  bestSec: number | null;
  stars: 1 | 2 | 3;
  bestGhost: GhostFrame[];
  updatedAt: number;
}

export interface VaultLevel {
  id: string;
  name: string;
  token: string;
  isVehicle: boolean;
  segmentCount: number;
  savedAt: number;
}

const KEY_VAULT = 'inkalive:vault:v1';
const KEY_RECORDS = 'inkalive:records:v1';
const KEY_DRAFT = 'inkalive:draft:v1';
const KEY_CALIBRATION = 'inkalive:calibration:v1';
const KEY_CAMPAIGN = 'inkalive:campaign:v1';
const KEY_SCORES = 'inkalive:scores:v1';
export const MAX_VAULT_ITEMS = 120;
const MAX_LOCALSTORAGE_VAULT_ITEMS = 24;
const IDB_NAME = 'inkalive_vault_db';
const IDB_STORE = 'kv';
const IDB_VAULT_KEY = 'vault_levels_v2';
const MAX_RECORDS = 60;

// Bộ nhớ đệm InkVault trong phiên (ưu tiên đồng bộ từ IndexedDB, giữ fallback localStorage an toàn)
let vaultCache: VaultLevel[] | null = null;
let idbHydrated = false;
let idbAvailable = typeof indexedDB !== 'undefined';
let idbHydratePromise: Promise<VaultLevel[]> | null = null;
let pendingIdbMutations: Array<(base: VaultLevel[]) => VaultLevel[]> = [];

interface VaultIdbRecord {
  initialized: true;
  levels: VaultLevel[];
}

function openVaultIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    idbAvailable = false;
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        idbAvailable = true;
        resolve(req.result);
      };
      req.onerror = () => {
        idbAvailable = false;
        resolve(null);
      };
    } catch {
      idbAvailable = false;
      resolve(null);
    }
  });
}

async function idbGetVaultRecord(): Promise<VaultIdbRecord | null> {
  const db = await openVaultIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_VAULT_KEY);
      req.onsuccess = () => {
        const val = req.result;
        db.close();
        if (val && typeof val === 'object' && (val as VaultIdbRecord).initialized === true && Array.isArray((val as VaultIdbRecord).levels)) {
          resolve({ initialized: true, levels: sanitizeVaultEntries((val as VaultIdbRecord).levels) });
        } else if (Array.isArray(val)) {
          resolve({ initialized: true, levels: sanitizeVaultEntries(val) });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

let idbWriteQueue: Promise<boolean> = Promise.resolve(true);

async function idbSetVaultImmediate(items: VaultLevel[]): Promise<boolean> {
  const db = await openVaultIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const record: VaultIdbRecord = { initialized: true, levels: items.slice(0, MAX_VAULT_ITEMS) };
      tx.objectStore(IDB_STORE).put(record, IDB_VAULT_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        idbAvailable = false;
        resolve(false);
      };
    } catch {
      db.close();
      idbAvailable = false;
      resolve(false);
    }
  });
}

function idbSetVault(items: VaultLevel[]): Promise<boolean> {
  const snapshot = items.slice(0, MAX_VAULT_ITEMS);
  const next = idbWriteQueue.then(() => idbSetVaultImmediate(snapshot));
  idbWriteQueue = next.catch(() => false);
  return next;
}

function sanitizeVaultEntries(arr: unknown[]): VaultLevel[] {
  const clean: VaultLevel[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const v = item as Record<string, unknown>;
    if (typeof v.id !== 'string' || typeof v.token !== 'string' || v.token.length < 4) continue;
    clean.push({
      id: v.id,
      name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 48) : 'Màn vẽ A4',
      token: v.token,
      isVehicle: Boolean(v.isVehicle),
      segmentCount: Number.isFinite(Number(v.segmentCount)) ? Number(v.segmentCount) : 0,
      savedAt: typeof v.savedAt === 'number' && Number.isFinite(v.savedAt) ? v.savedAt : 0
    });
  }
  return clean.slice(0, MAX_VAULT_ITEMS);
}

/**
 * Khởi động & migrate tự động 1 lần từ localStorage sang IndexedDB (gỡ trần 24 bức, không mất tranh cũ
 * và không bao giờ hồi sinh tranh đã xóa nhờ cờ initialized trong bản ghi IDB).
 */
export async function hydrateVaultFromIndexedDb(): Promise<VaultLevel[]> {
  if (idbHydratePromise) return idbHydratePromise;
  idbHydratePromise = (async () => {
    const fromLs = readVaultFromLocalStorage();
    const record = await idbGetVaultRecord();
    // Nếu IDB đã khởi tạo (kể cả rỗng do người dùng xóa hết), dùng trực tiếp danh sách IDB làm nguồn gốc.
    let base = record ? record.levels : fromLs;
    let wroteToIdb = false;
    // Rút cạn mọi thao tác lưu/xóa/khôi phục phát sinh trước và trong lúc chờ IndexedDB ghi xong.
    while (pendingIdbMutations.length > 0) {
      const queue = pendingIdbMutations.splice(0);
      for (const mutate of queue) {
        base = mutate(base).slice(0, MAX_VAULT_ITEMS);
      }
      await idbSetVault(base);
      wroteToIdb = true;
    }
    if (!wroteToIdb && !record && fromLs.length > 0) {
      await idbSetVault(fromLs);
      while (pendingIdbMutations.length > 0) {
        const queue = pendingIdbMutations.splice(0);
        for (const mutate of queue) {
          base = mutate(base).slice(0, MAX_VAULT_ITEMS);
        }
        await idbSetVault(base);
      }
    }
    vaultCache = base.slice();
    idbHydrated = true;
    const storage = getStorage();
    if (storage) {
      try {
        storage.setItem(KEY_VAULT, JSON.stringify(base.slice(0, MAX_LOCALSTORAGE_VAULT_ITEMS)));
      } catch {
        // ignore quota
      }
    }
    return base;
  })();
  return idbHydratePromise;
}

export function resetVaultMemoryCacheForTests(): void {
  vaultCache = null;
  idbHydrated = false;
  idbAvailable = typeof indexedDB !== 'undefined';
  idbHydratePromise = null;
  pendingIdbMutations = [];
  idbWriteQueue = Promise.resolve(true);
}

export type CampaignMedal = 'gold' | 'silver' | 'bronze';

export interface CampaignRecord {
  bestTotalSec: number;
  bestStars: number;
  totalLevels: number;
  medal: CampaignMedal;
  updatedAt: number;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Băm nhanh FNV-1a 32-bit tạo ID ổn định cho từng màn chơi từ token hoặc tên mẫu.
 */
export function hashLevelKey(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `lvl_${(h >>> 0).toString(36)}`;
}

/**
 * Chấm điểm 1–3 sao cho lượt về đích:
 * - 3 sao: Không chạm bẫy đỏ & không dùng thả bi gian lận.
 * - 2 sao: Chạm bẫy <= 2 lần & không dùng thả bi.
 * - 1 sao: Hoàn thành màn chơi.
 */
export function computeRunStars(hazardHits: number, usedDropAssist: boolean): 1 | 2 | 3 {
  if (!usedDropAssist && hazardHits === 0) return 3;
  if (!usedDropAssist && hazardHits <= 2) return 2;
  return 1;
}

// --- Nén & chuẩn hóa GhostFrame dạng tuple (giảm ~65% dung lượng localStorage, tương thích ngược v1) ---
type PackedGhostFrame = number[];

function packGhostFrames(frames: GhostFrame[]): PackedGhostFrame[] {
  return frames.slice(0, 600).map((f) => {
    const t = Math.round(f.t * 100) / 100;
    const x = Math.round(f.x);
    const y = Math.round(f.y);
    const a = Math.round(f.angle * 100) / 100;
    if (f.w1x !== undefined) {
      return [
        t,
        x,
        y,
        a,
        Math.round(f.w1x),
        Math.round(f.w1y ?? 0),
        Math.round(f.w2x ?? 0),
        Math.round(f.w2y ?? 0)
      ];
    }
    return [t, x, y, a];
  });
}

function unpackGhostFrames(raw: unknown): GhostFrame[] {
  if (!Array.isArray(raw)) return [];
  const out: GhostFrame[] = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 4 && typeof item[0] === 'number') {
      const frame: GhostFrame = {
        t: item[0],
        x: Number(item[1]) || 0,
        y: Number(item[2]) || 0,
        angle: Number(item[3]) || 0
      };
      if (item.length >= 8) {
        frame.w1x = Number(item[4]) || 0;
        frame.w1y = Number(item[5]) || 0;
        frame.w2x = Number(item[6]) || 0;
        frame.w2y = Number(item[7]) || 0;
      }
      out.push(frame);
    } else if (item && typeof item === 'object' && typeof (item as GhostFrame).t === 'number') {
      const f = item as GhostFrame;
      out.push({
        t: f.t,
        x: Number(f.x) || 0,
        y: Number(f.y) || 0,
        angle: Number(f.angle) || 0,
        ...(typeof f.w1x === 'number'
          ? {
              w1x: f.w1x,
              w1y: Number(f.w1y) || 0,
              w2x: Number(f.w2x) || 0,
              w2y: Number(f.w2y) || 0
            }
          : {})
      });
    }
  }
  return out;
}

function clampStars(value: unknown): 1 | 2 | 3 {
  const n = Math.round(Number(value));
  if (n >= 3) return 3;
  if (n === 2) return 2;
  return 1;
}

// --- Kỷ lục & Ghost Replay ---
function readRecordsMap(): Record<string, LevelRecord> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(KEY_RECORDS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const clean: Record<string, LevelRecord> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (!val || typeof val !== 'object') continue;
      const r = val as Record<string, unknown>;
      const bestSec =
        typeof r.bestSec === 'number' && Number.isFinite(r.bestSec) && r.bestSec >= 0
          ? r.bestSec
          : null;
      clean[key] = {
        levelId: typeof r.levelId === 'string' && r.levelId ? r.levelId : key,
        bestSec,
        stars: clampStars(r.stars),
        bestGhost: unpackGhostFrames(r.bestGhost),
        updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0
      };
    }
    return clean;
  } catch {
    return {};
  }
}

function writeRecordsMap(map: Record<string, LevelRecord>): boolean {
  const storage = getStorage();
  if (!storage) return false;

  const serialize = (entries: LevelRecord[]): string => {
    const out: Record<string, unknown> = {};
    for (const e of entries) {
      out[e.levelId] = {
        levelId: e.levelId,
        bestSec: e.bestSec,
        stars: e.stars,
        bestGhost: packGhostFrames(e.bestGhost),
        updatedAt: e.updatedAt
      };
    }
    return JSON.stringify(out);
  };

  const entries = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_RECORDS);
  try {
    storage.setItem(KEY_RECORDS, serialize(entries));
    return true;
  } catch {
    // Khôi phục khi đầy quota: cắt bớt Ghost của các bản ghi cũ nhất (giữ nguyên bestSec & stars!) rồi thử lại
    const trimmed = entries.map((e) => ({ ...e }));
    for (let i = trimmed.length - 1; i >= 1; i--) {
      if (trimmed[i].bestGhost.length === 0) continue;
      trimmed[i].bestGhost = [];
      try {
        storage.setItem(KEY_RECORDS, serialize(trimmed));
        return true;
      } catch {
        // Tiếp tục cắt bản ghi cũ hơn
      }
    }
    return false;
  }
}

export function getLevelRecord(levelId: string): LevelRecord | null {
  const map = readRecordsMap();
  return map[levelId] ?? null;
}

export function recordLevelCompletion(
  levelId: string,
  elapsedSec: number,
  hazardHits: number,
  usedDropAssist: boolean,
  ghostFrames: GhostFrame[]
): { record: LevelRecord; isNewBest: boolean; starsEarned: 1 | 2 | 3 } {
  const starsEarned = computeRunStars(hazardHits, usedDropAssist);
  const roundedSec = Math.round(elapsedSec * 100) / 100;
  const map = readRecordsMap();
  const prev = map[levelId];

  // Chỉ ghi nhận Best Time + Ghost nếu là lượt chạy trung thực (không dùng drop assist)
  const prevBest = prev && typeof prev.bestSec === 'number' ? prev.bestSec : null;
  const qualifiesForTime = !usedDropAssist;
  const isNewBest = qualifiesForTime && (prevBest === null || roundedSec < prevBest);

  const compactGhost = ghostFrames.slice(0, 600).map((f) => ({
    t: Math.round(f.t * 100) / 100,
    x: Math.round(f.x),
    y: Math.round(f.y),
    angle: Math.round(f.angle * 100) / 100,
    ...(f.w1x !== undefined
      ? {
          w1x: Math.round(f.w1x),
          w1y: Math.round(f.w1y ?? 0),
          w2x: Math.round(f.w2x ?? 0),
          w2y: Math.round(f.w2y ?? 0)
        }
      : {})
  }));

  const nextRecord: LevelRecord = {
    levelId,
    bestSec: isNewBest ? roundedSec : prevBest,
    stars: prev ? (Math.max(prev.stars, starsEarned) as 1 | 2 | 3) : starsEarned,
    bestGhost: isNewBest
      ? compactGhost
      : prev && prev.bestGhost.length > 0
        ? prev.bestGhost
        : [],
    updatedAt: Date.now()
  };

  map[levelId] = nextRecord;
  writeRecordsMap(map);
  return { record: nextRecord, isNewBest, starsEarned };
}

// --- Thư viện InkVault (IndexedDB 120 bức + fallback localStorage tự động) ---
function readVaultFromLocalStorage(): VaultLevel[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(KEY_VAULT);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown[];
    if (!Array.isArray(arr)) return [];
    return sanitizeVaultEntries(arr);
  } catch {
    return [];
  }
}

function persistVault(next: VaultLevel[], mutation?: (base: VaultLevel[]) => VaultLevel[]): boolean {
  const clamped = next.slice(0, MAX_VAULT_ITEMS);
  vaultCache = clamped;
  const hasIdb = typeof indexedDB !== 'undefined' && idbAvailable;
  if (hasIdb) {
    if (idbHydrated) {
      void idbSetVault(clamped);
    } else if (mutation) {
      // Chưa đọc xong IDB: ghi nhận phép biến đổi để áp lên dữ liệu IDB gốc, tránh ghi đè xóa bức #25..#120
      pendingIdbMutations.push(mutation);
      void hydrateVaultFromIndexedDb();
    }
  }
  const storage = getStorage();
  let lsSaved = false;
  if (storage) {
    try {
      // Giữ tối đa 24 bức mới nhất trong localStorage làm bản dự phòng nhanh, toàn bộ <=120 bức lưu ở IndexedDB
      storage.setItem(KEY_VAULT, JSON.stringify(clamped.slice(0, MAX_LOCALSTORAGE_VAULT_ITEMS)));
      lsSaved = true;
    } catch {
      lsSaved = false;
    }
  }
  return lsSaved || (hasIdb && idbHydrated);
}

export function listVaultLevels(): VaultLevel[] {
  if (vaultCache !== null && (idbHydrated || typeof indexedDB !== 'undefined')) {
    return vaultCache.slice();
  }
  return readVaultFromLocalStorage();
}

export function saveVaultLevel(input: {
  name: string;
  token: string;
  isVehicle: boolean;
  segmentCount: number;
}): VaultLevel & { saved: boolean; evictedName?: string } {
  const list = listVaultLevels();
  const cleanName = input.name.trim().slice(0, 48) || `Màn vẽ ${new Date().toLocaleTimeString('vi-VN')}`;
  const entry: VaultLevel = {
    id: `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    token: input.token,
    isVehicle: input.isVehicle,
    segmentCount: input.segmentCount,
    savedAt: Date.now()
  };

  const applySave = (base: VaultLevel[]) => [entry, ...base.filter((item) => item.token !== input.token)].slice(0, MAX_VAULT_ITEMS);
  const deduped = [entry, ...list.filter((item) => item.token !== input.token)];
  const evictedName = deduped.length > MAX_VAULT_ITEMS ? deduped[MAX_VAULT_ITEMS].name : undefined;
  const next = deduped.slice(0, MAX_VAULT_ITEMS);
  const saved = persistVault(next, applySave);
  return { ...entry, saved, evictedName };
}

export function deleteVaultLevel(id: string): VaultLevel[] {
  const applyDel = (base: VaultLevel[]) => base.filter((item) => item.id !== id);
  const next = applyDel(listVaultLevels());
  persistVault(next, applyDel);
  return next;
}

export function restoreVaultLevel(entry: VaultLevel): boolean {
  const applyRestore = (base: VaultLevel[]) =>
    [entry, ...base.filter((item) => item.id !== entry.id && item.token !== entry.token)].slice(0, MAX_VAULT_ITEMS);
  const next = applyRestore(listVaultLevels());
  return persistVault(next, applyRestore);
}

export function exportVaultPackJson(): string {
  return JSON.stringify(
    {
      format: 'inkalive-pack-v1',
      exportedAt: Date.now(),
      levels: listVaultLevels()
    },
    null,
    2
  );
}

export function importVaultPackJson(rawJson: string): { imported: number; total: number; error?: string } {
  try {
    const parsed = JSON.parse(rawJson) as { levels?: unknown[] } | unknown[];
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray(parsed.levels)
        ? parsed.levels
        : null;
    if (!items) return { imported: 0, total: listVaultLevels().length, error: 'Định dạng gói JSON không hợp lệ.' };

    const existing = listVaultLevels();
    const seenTokens = new Set(existing.map((e) => e.token));
    const seenIds = new Set(existing.map((e) => e.id));
    const added: VaultLevel[] = [];

    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const v = raw as Record<string, unknown>;
      if (typeof v.token !== 'string' || v.token.length < 12) continue;
      if (seenTokens.has(v.token)) continue;
      // Kiểm tra hợp lệ token CRC-16 trước khi nạp vào InkVault (chống dữ liệu rác)
      const picture = decodePicture(v.token);
      const decoded = picture ? null : decodeLevelFromToken(v.token);
      if (!picture && !decoded) continue;

      seenTokens.add(v.token);
      let id =
        typeof v.id === 'string' && v.id && !seenIds.has(v.id)
          ? v.id
          : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      while (seenIds.has(id)) {
        id = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      }
      seenIds.add(id);

      added.push({
        id,
        name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 48) : 'Màn nhập JSON',
        token: v.token,
        isVehicle: decoded ? decoded.vehicle !== null : v.isVehicle === true,
        segmentCount: decoded ? decoded.segments.length : picture!.length,
        savedAt: typeof v.savedAt === 'number' && Number.isFinite(v.savedAt) ? v.savedAt : Date.now()
      });
    }

    const freeSlots = Math.max(0, MAX_VAULT_ITEMS - existing.length);
    const toInsert = added.slice(0, freeSlots);
    const merged = [...toInsert, ...existing];
    if (toInsert.length > 0) {
      persistVault(merged, (base) => {
        const seen = new Set(base.map((b) => b.token));
        const fresh = toInsert.filter((t) => !seen.has(t.token));
        return [...fresh, ...base].slice(0, MAX_VAULT_ITEMS);
      });
    }
    return {
      imported: toInsert.length,
      total: merged.length,
      ...(added.length > freeSlots
        ? { error: `InkVault đã đầy (${MAX_VAULT_ITEMS}/${MAX_VAULT_ITEMS}), chỉ nhập thêm ${toInsert.length} màn.` }
        : {})
    };
  } catch {
    return { imported: 0, total: listVaultLevels().length, error: 'Không thể đọc tệp JSON.' };
  }
}

// --- Hồ sơ hiệu chuẩn màu 1-chạm từ X-Ray ---
export function saveCalibrationProfile(profile: ColorCalibrationProfile): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(KEY_CALIBRATION, JSON.stringify(profile));
    return true;
  } catch {
    return false;
  }
}

export function loadCalibrationProfile(): ColorCalibrationProfile | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY_CALIBRATION);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<ColorCalibrationProfile>;
    if (
      typeof p?.hueShiftDeg !== 'number' ||
      typeof p?.wbGainR !== 'number' ||
      typeof p?.wbGainG !== 'number' ||
      typeof p?.wbGainB !== 'number'
    ) {
      return null;
    }
    return {
      hueShiftDeg: Math.max(-35, Math.min(35, p.hueShiftDeg)),
      wbGainR: Math.max(0.7, Math.min(1.4, p.wbGainR)),
      wbGainG: Math.max(0.7, Math.min(1.4, p.wbGainG)),
      wbGainB: Math.max(0.7, Math.min(1.4, p.wbGainB)),
      inkDeltaOffset: Math.max(-16, Math.min(16, Number(p.inkDeltaOffset) || 0))
    };
  } catch {
    return null;
  }
}

export function clearCalibrationProfile(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(KEY_CALIBRATION);
  } catch {
    // ignore
  }
}

// --- Auto-Save bản nháp gần nhất ---
export function saveDraftToken(token: string): void {
  const storage = getStorage();
  if (!storage || !token) return;
  try {
    storage.setItem(KEY_DRAFT, JSON.stringify({ token, savedAt: Date.now() }));
  } catch {
    // ignore
  }
}

export function loadDraftToken(): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY_DRAFT);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string };
    return typeof parsed?.token === 'string' && parsed.token.length > 10 ? parsed.token : null;
  } catch {
    return null;
  }
}

// --- Kỷ lục Chiến dịch 12 màn (Campaign Run & Huy chương) ---
export function computeCampaignMedal(
  totalSec: number,
  totalStars: number,
  totalLevels = 12
): CampaignMedal {
  const maxStars = totalLevels * 3;
  const avgPerLevel = totalSec / Math.max(1, totalLevels);
  if (avgPerLevel <= 11.25 && totalStars >= Math.round(maxStars * 0.83)) return 'gold';
  if (avgPerLevel <= 18.5 && totalStars >= Math.round(maxStars * 0.61)) return 'silver';
  return 'bronze';
}

export function loadCampaignRecord(): CampaignRecord | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY_CAMPAIGN);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<CampaignRecord>;
    if (
      typeof p?.bestTotalSec !== 'number' ||
      !Number.isFinite(p.bestTotalSec) ||
      typeof p.bestStars !== 'number'
    ) {
      return null;
    }
    const medal: CampaignMedal =
      p.medal === 'gold' || p.medal === 'silver' || p.medal === 'bronze' ? p.medal : 'bronze';
    return {
      bestTotalSec: Math.round(p.bestTotalSec * 10) / 10,
      bestStars: Math.max(0, Math.round(p.bestStars)),
      totalLevels: Math.max(1, Math.round(Number(p.totalLevels) || 12)),
      medal,
      updatedAt: Number(p.updatedAt) || Date.now()
    };
  } catch {
    return null;
  }
}

export function saveCampaignRecord(
  totalSec: number,
  totalStars: number,
  totalLevels = 12
): { record: CampaignRecord; isNewBest: boolean } {
  const roundedSec = Math.max(0.1, Math.round(totalSec * 10) / 10);
  const clampedStars = Math.max(0, Math.min(totalLevels * 3, Math.round(totalStars)));
  const prev = loadCampaignRecord();
  const isNewBest =
    !prev ||
    prev.totalLevels !== totalLevels ||
    roundedSec < prev.bestTotalSec - 0.05 ||
    (Math.abs(roundedSec - prev.bestTotalSec) <= 0.05 && clampedStars > prev.bestStars);

  const nextBestSec = isNewBest ? roundedSec : prev!.bestTotalSec;
  // Tính huy chương dựa trên CÙNG 1 lượt đạt kỷ lục thời gian (chống ghép sao lượt chậm với giờ lượt lướt)
  const starsForMedal = isNewBest ? clampedStars : prev!.bestStars;
  const record: CampaignRecord = {
    bestTotalSec: nextBestSec,
    bestStars: starsForMedal,
    totalLevels,
    medal: computeCampaignMedal(nextBestSec, starsForMedal, totalLevels),
    updatedAt: Date.now()
  };

  const storage = getStorage();
  if (storage && isNewBest) {
    try {
      storage.setItem(KEY_CAMPAIGN, JSON.stringify(record));
    } catch {
      // ignore quota error
    }
  }
  return { record, isNewBest };
}

/** Điểm bút đỏ cao nhất của từng trang, hiện ở góc trang trong quyển vở. */
export function getBestScore(recordKey: string): number | null {
  try {
    const raw = getStorage()?.getItem(KEY_SCORES);
    const value = raw ? (JSON.parse(raw) as Record<string, unknown>)[recordKey] : null;
    return typeof value === 'number' && value >= 0 && value <= 10 ? value : null;
  } catch {
    return null;
  }
}

export function saveBestScore(recordKey: string, score: number): void {
  try {
    const storage = getStorage();
    if (!storage || (getBestScore(recordKey) ?? -1) >= score) return;
    let all: Record<string, unknown> = {};
    try {
      all = JSON.parse(storage.getItem(KEY_SCORES) ?? '{}') as Record<string, unknown>;
    } catch {
      // Dữ liệu cũ hỏng thì ghi lại từ đầu
    }
    storage.setItem(KEY_SCORES, JSON.stringify({ ...all, [recordKey]: score }));
  } catch {
    // Trình duyệt không cho lưu thì vẫn chơi bình thường
  }
}
