/**
 * Render danh sách 12 màn World Tour (3 Chapter) & Visual InkVault tách khỏi main.ts (v6).
 */

import { decodeLevelFromToken, renderLevelPreviewToPaper } from '../share/levelCodec';
import {
  deleteVaultLevel,
  hashLevelKey,
  listVaultLevels,
  MAX_VAULT_ITEMS,
  restoreVaultLevel,
  type LevelRecord,
  type VaultLevel
} from '../game/vaultStore';
import { SAMPLE_SHEETS } from '../vision/sampleSheets';
import { ICONS } from '../ui/icons';

export interface LibraryRenderDeps {
  sampleListEl: HTMLElement;
  vaultListEl: HTMLElement;
  vaultCountBadge: HTMLElement;
  thumbCache: Map<string, string>;
  getRecordForMode: (levelId: string, mode: 'ball' | 'vehicle') => LevelRecord | null;
  formatBestSec: (sec: number, digits?: number) => string;
  blurMouseClickedButton: (btn: HTMLButtonElement, e: MouseEvent) => void;
  onSelectSample: (index: number) => void;
  onOpenVaultItem: (item: VaultLevel) => void;
  onToast: (
    msg: string,
    action?: { label: string; durationMs?: number; onClick: () => void }
  ) => void;
}

const CHAPTER_TITLES: Record<1 | 2 | 3, string> = {
  1: 'Chặng 1 • Bi Lăn & Cơ cấu Giấy',
  2: 'Chặng 2 • Xưởng Xe Draw & Weld',
  3: 'Chặng 3 • Cổng Hồng & Cơ Khí v6'
};

export function renderSampleSheetsList(deps: LibraryRenderDeps): void {
  const { sampleListEl, getRecordForMode, formatBestSec, blurMouseClickedButton, onSelectSample } =
    deps;
  sampleListEl.innerHTML = '';
  let lastChapter = 0;

  SAMPLE_SHEETS.forEach((sample, idx) => {
    if (sample.chapter !== lastChapter) {
      lastChapter = sample.chapter;
      const heading = document.createElement('div');
      heading.className = 'chapter-heading';
      heading.textContent = CHAPTER_TITLES[sample.chapter];
      sampleListEl.appendChild(heading);
    }

    const rec = getRecordForMode(hashLevelKey(sample.id), sample.prefersVehicle ? 'vehicle' : 'ball');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sample-btn';
    const badgeColor =
      sample.chapter === 3 ? 'pink' : sample.prefersVehicle ? 'purple' : 'amber';
    const badgeHtml = sample.badge
      ? `<span class="badge-soft ${badgeColor}">${sample.badge}</span>`
      : '';
    const recHtml = rec
      ? `<div class="sample-meta-row"><span>${'★'.repeat(rec.stars)}${'☆'.repeat(3 - rec.stars)}</span><span>${rec.bestSec !== null ? `Kỷ lục: ${formatBestSec(rec.bestSec, 1)}` : 'Đã qua màn'}</span></div>`
      : '';
    btn.innerHTML = `
      <div class="sample-title-row">
        <strong>${sample.name}</strong>
        ${badgeHtml}
      </div>
      <span class="sample-desc">${sample.description}</span>
      ${recHtml}
    `;
    btn.addEventListener('click', (e) => {
      blurMouseClickedButton(btn, e);
      onSelectSample(idx);
    });
    sampleListEl.appendChild(btn);
  });
}

function getVaultThumb(token: string, cache: Map<string, string>): string | null {
  const cached = cache.get(token);
  if (cached) return cached;
  const decoded = decodeLevelFromToken(token);
  if (!decoded) return null;
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 116;
  thumbCanvas.height = 78;
  const tCtx = thumbCanvas.getContext('2d');
  if (!tCtx) return null;
  renderLevelPreviewToPaper(decoded, tCtx, thumbCanvas.width, thumbCanvas.height);
  const url = thumbCanvas.toDataURL('image/png');
  cache.set(token, url);
  return url;
}

export function renderVaultItemsList(deps: LibraryRenderDeps): void {
  const items = listVaultLevels();
  deps.vaultCountBadge.textContent =
    items.length > 0
      ? `${SAMPLE_SHEETS.length} màn • ${items.length}/${MAX_VAULT_ITEMS}`
      : `${SAMPLE_SHEETS.length} màn`;
  deps.vaultListEl.innerHTML = '';

  if (items.length === 0) {
    deps.vaultListEl.innerHTML = `<p class="muted">Chưa có màn nào trong InkVault. Đặt tên rồi bấm "Lưu" hoặc "Nhập JSON"!</p>`;
    return;
  }

  for (const item of items) {
    const rec = deps.getRecordForMode(hashLevelKey(item.token), item.isVehicle ? 'vehicle' : 'ball');
    const row = document.createElement('div');
    row.className = 'vault-item';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'sample-btn';

    const wrap = document.createElement('div');
    wrap.className = 'vault-thumb-wrap';

    const thumbUrl = getVaultThumb(item.token, deps.thumbCache);
    if (thumbUrl) {
      const imgEl = document.createElement('img');
      imgEl.className = 'vault-thumb';
      imgEl.src = thumbUrl;
      imgEl.alt = '';
      wrap.appendChild(imgEl);
    }

    const textCol = document.createElement('div');
    textCol.className = 'vault-text-col';

    const titleRow = document.createElement('div');
    titleRow.className = 'sample-title-row';
    const strongEl = document.createElement('strong');
    strongEl.textContent = item.name;
    titleRow.appendChild(strongEl);
    if (item.isVehicle) {
      const badge = document.createElement('span');
      badge.className = 'badge-soft purple';
      badge.textContent = 'Xe';
      titleRow.appendChild(badge);
    }

    const descEl = document.createElement('span');
    descEl.className = 'sample-desc';
    const recText = rec
      ? rec.bestSec !== null
        ? ` • ★${rec.stars} (${deps.formatBestSec(rec.bestSec, 1)})`
        : ` • ★${rec.stars}`
      : '';
    descEl.textContent = `${item.segmentCount} cạnh${recText}`;

    textCol.appendChild(titleRow);
    textCol.appendChild(descEl);
    wrap.appendChild(textCol);
    openBtn.appendChild(wrap);
    openBtn.addEventListener('click', (e) => {
      deps.blurMouseClickedButton(openBtn, e);
      deps.onOpenVaultItem(item);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'vault-del-btn';
    delBtn.innerHTML = ICONS.trash;
    delBtn.setAttribute('aria-label', `Xóa màn ${item.name}`);
    delBtn.addEventListener('click', () => {
      const deletedBackup: VaultLevel = { ...item };
      deps.thumbCache.delete(item.token);
      deleteVaultLevel(item.id);
      renderVaultItemsList(deps);
      deps.onToast(`Đã xóa "${item.name}".`, {
        label: 'Hoàn tác',
        durationMs: 4200,
        onClick: () => {
          restoreVaultLevel(deletedBackup);
          renderVaultItemsList(deps);
          deps.onToast(`Đã khôi phục "${deletedBackup.name}"!`);
        }
      });
    });

    row.appendChild(openBtn);
    row.appendChild(delBtn);
    deps.vaultListEl.appendChild(row);
  }
}
