import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeLevelToToken } from '../src/share/levelCodec';
import {
  clearCalibrationProfile,
  computeCampaignMedal,
  computeRunStars,
  deleteVaultLevel,
  exportVaultPackJson,
  getLevelRecord,
  hashLevelKey,
  importVaultPackJson,
  listVaultLevels,
  loadCalibrationProfile,
  loadCampaignRecord,
  loadDraftToken,
  recordLevelCompletion,
  restoreVaultLevel,
  saveCalibrationProfile,
  saveCampaignRecord,
  saveDraftToken,
  saveVaultLevel
} from '../src/game/vaultStore';

function mockLocalStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null
  };
  vi.stubGlobal('window', { localStorage });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('InkVault Store (Best Time, 3 Sao, Ghost Replay & Thư viện cục bộ)', () => {
  it('chấm đúng 1–3 sao và lưu kỷ lục Best Time + Ghost Replay khi không gian lận drop', () => {
    mockLocalStorage();

    expect(computeRunStars(0, false)).toBe(3);
    expect(computeRunStars(2, false)).toBe(2);
    expect(computeRunStars(3, false)).toBe(1);
    expect(computeRunStars(0, true)).toBe(1);

    const lvlId = hashLevelKey('roller-ramp');
    expect(lvlId).toBe(hashLevelKey('roller-ramp'));

    const first = recordLevelCompletion(lvlId, 8.42, 1, false, [
      { t: 0, x: 100, y: 120, angle: 0 },
      { t: 0.5, x: 240, y: 200, angle: 0.1 }
    ]);
    expect(first.isNewBest).toBe(true);
    expect(first.starsEarned).toBe(2);
    expect(first.record.bestSec).toBe(8.42);
    expect(first.record.bestGhost.length).toBe(2);

    // Lượt chạy nhanh hơn & 0 lần chạm bẫy -> cập nhật kỷ lục mới & lên 3 sao
    const second = recordLevelCompletion(lvlId, 6.15, 0, false, [
      { t: 0, x: 100, y: 120, angle: 0 },
      { t: 0.5, x: 300, y: 220, angle: 0.2 },
      { t: 1.0, x: 600, y: 310, angle: 0 }
    ]);
    expect(second.isNewBest).toBe(true);
    expect(second.record.stars).toBe(3);
    expect(second.record.bestSec).toBe(6.15);
    expect(getLevelRecord(lvlId)!.bestGhost.length).toBe(3);

    // Lượt dùng drop assist không được phép ghi đè Best Time
    const assisted = recordLevelCompletion(lvlId, 1.2, 0, true, []);
    expect(assisted.isNewBest).toBe(false);
    expect(getLevelRecord(lvlId)!.bestSec).toBe(6.15);

    // Regression: Thắng LẦN ĐẦU bằng drop assist trên màn mới KHÔNG được khóa bestSec bằng thời gian gian lận!
    const freshId = hashLevelKey('fresh-drop-first');
    const dropFirst = recordLevelCompletion(freshId, 0.45, 0, true, [{ t: 0, x: 50, y: 50, angle: 0 }]);
    expect(dropFirst.isNewBest).toBe(false);
    expect(dropFirst.starsEarned).toBe(1);
    expect(dropFirst.record.bestSec).toBeNull();
    expect(dropFirst.record.bestGhost.length).toBe(0);

    // Lượt chơi trung thực sau đó (8.50s) phải được tính là kỷ lục mới + lưu Ghost!
    const honestNext = recordLevelCompletion(freshId, 8.5, 0, false, [
      { t: 0, x: 50, y: 50, angle: 0 },
      { t: 8.5, x: 700, y: 400, angle: 0 }
    ]);
    expect(honestNext.isNewBest).toBe(true);
    expect(honestNext.starsEarned).toBe(3);
    expect(honestNext.record.bestSec).toBe(8.5);
    expect(honestNext.record.bestGhost.length).toBe(2);
  });

  it('lưu, liệt kê, chống trùng token, xóa màn chơi InkVault và tự lưu bản nháp Draft', () => {
    mockLocalStorage();

    const mkToken = (xEnd: number, withVehicle: boolean) =>
      encodeLevelToToken({
        width: 900,
        height: 600,
        segments: [{ role: 'wall', x1: 20, y1: 420, x2: xEnd, y2: 420, thickness: 12 }],
        zones: [{ role: 'spawn', x: 80, y: 360, radius: 18 }],
        spawnPoint: { x: 80, y: 360 },
        goalZone: { role: 'goal', x: 800, y: 360, radius: 28 },
        vehicle: withVehicle
          ? {
              wheels: [
                { x: 100, y: 320, radius: 20, circularity: 0.95 },
                { x: 200, y: 320, radius: 20, circularity: 0.95 }
              ],
              chassisRects: [{ x: 150, y: 300, width: 100, height: 14 }],
              chassisCentroid: { x: 150, y: 300 },
              chassisPixels: 20,
              hasDrawnChassis: true
            }
          : null,
        stats: {
          processingMs: 1,
          wallPixels: 40,
          hazardPixels: 0,
          bouncePixels: 0,
          goalPixels: 10,
          spawnPixels: 10,
          wheelPixels: withVehicle ? 30 : 0,
          contourLoops: 1,
          finalSegments: 1
        }
      }).token;

    const a = saveVaultLevel({
      name: 'Cầu vồng giấy A4',
      token: mkToken(520, false),
      isVehicle: false,
      segmentCount: 42
    });
    const b = saveVaultLevel({
      name: 'Siêu xe địa hình',
      token: mkToken(680, true),
      isVehicle: true,
      segmentCount: 68
    });

    expect(listVaultLevels().length).toBe(2);
    expect(listVaultLevels()[0].id).toBe(b.id);

    deleteVaultLevel(a.id);
    expect(listVaultLevels().length).toBe(1);
    expect(listVaultLevels()[0].name).toBe('Siêu xe địa hình');

    saveDraftToken('DRAFT_TOKEN_XYZ_999');
    expect(loadDraftToken()).toBe('DRAFT_TOKEN_XYZ_999');

    // Kiểm tra hoàn tác xóa, Xuất/Nhập gói JSON (có xác thực CRC-16 chống rác) & hiệu chuẩn X-Ray
    expect(restoreVaultLevel(a)).toBe(true);
    expect(listVaultLevels().length).toBe(2);

    const exported = exportVaultPackJson();
    deleteVaultLevel(a.id);
    deleteVaultLevel(b.id);
    expect(listVaultLevels().length).toBe(0);

    const imp = importVaultPackJson(exported);
    expect(imp.imported).toBe(2);
    expect(listVaultLevels().length).toBe(2);

    // Từ chối token rác không hợp lệ CRC-16 khi nhập JSON
    const badImp = importVaultPackJson(JSON.stringify({ levels: [{ name: 'Rác', token: 'INVALID_GARBAGE_TOKEN_12345' }] }));
    expect(badImp.imported).toBe(0);

    saveCalibrationProfile({
      hueShiftDeg: 12,
      wbGainR: 1.05,
      wbGainG: 1.0,
      wbGainB: 1.15,
      inkDeltaOffset: -4
    });
    expect(loadCalibrationProfile()?.hueShiftDeg).toBe(12);
    clearCalibrationProfile();
    expect(loadCalibrationProfile()).toBeNull();
  });

  it('lưu kỷ lục Chiến dịch 12 màn và xếp hạng Huy chương Vàng / Bạc / Đồng', () => {
    mockLocalStorage();
    expect(computeCampaignMedal(100, 34, 12)).toBe('gold');
    expect(computeCampaignMedal(180, 26, 12)).toBe('silver');
    expect(computeCampaignMedal(280, 14, 12)).toBe('bronze');

    const first = saveCampaignRecord(190.4, 26, 12);
    expect(first.isNewBest).toBe(true);
    expect(first.record.medal).toBe('silver');
    expect(loadCampaignRecord()?.bestTotalSec).toBe(190.4);

    const slower = saveCampaignRecord(240.0, 20, 12);
    expect(slower.isNewBest).toBe(false);
    expect(loadCampaignRecord()?.bestTotalSec).toBe(190.4);

    const faster = saveCampaignRecord(112.5, 33, 12);
    expect(faster.isNewBest).toBe(true);
    expect(faster.record.medal).toBe('gold');
  });
});
