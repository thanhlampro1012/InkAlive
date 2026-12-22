/**
 * Quyển vở: 12 trang mẫu và các bản vẽ người chơi tự cất.
 */

import { paintToken } from '../share/pictureCodec';
import {
  deleteVaultLevel,
  hashLevelKey,
  listVaultLevels,
  MAX_VAULT_ITEMS,
  restoreVaultLevel,
  type LevelRecord,
  type VaultLevel
} from '../game/vaultStore';
import { SAMPLE_SHEETS, type SampleSheet } from '../vision/sampleSheets';
import { ICONS } from '../ui/icons';
import { scoreFromStars } from './gradeSheet';

export interface LibraryRenderDeps {
  sampleListEl: HTMLElement;
  vaultListEl: HTMLElement;
  vaultCountBadge: HTMLElement;
  thumbCache: Map<string, string>;
  getRecordForMode: (levelId: string, mode: 'ball' | 'vehicle') => LevelRecord | null;
  getScoreForMode: (levelId: string, mode: 'ball' | 'vehicle') => number | null;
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
  1: 'Lăn đi',
  2: 'Xưởng xe',
  3: 'Cổng và cửa xoay'
};

const THUMB_W = 240;
const THUMB_H = 160;
const BLANK =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='3' height='2'%3E%3Crect width='3' height='2' fill='%23fbf8ee'/%3E%3C/svg%3E";

function shrinkToUrl(source: HTMLCanvasElement): string | null {
  const thumb = document.createElement('canvas');
  thumb.width = THUMB_W;
  thumb.height = THUMB_H;
  const ctx = thumb.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, THUMB_W, THUMB_H);
  return thumb.toDataURL('image/png');
}

function drawSampleThumb(sample: SampleSheet): string | null {
  const full = document.createElement('canvas');
  full.width = 900;
  full.height = 600;
  const ctx = full.getContext('2d');
  if (!ctx) return null;
  sample.draw(ctx, full.width, full.height);
  return shrinkToUrl(full);
}

/** Vẽ hình thu nhỏ lúc máy rảnh, mỗi lần một trang, để mở web không bị khựng. */
function fillThumbsWhenIdle(jobs: Array<() => void>): void {
  const next = () => {
    jobs.shift()?.();
    if (jobs.length > 0) schedule();
  };
  const schedule = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(next, { timeout: 700 });
    } else {
      window.setTimeout(next, 30);
    }
  };
  if (jobs.length > 0) schedule();
}

function buildPage(opts: {
  key: string;
  name: string;
  thumb: string | null;
  record: LevelRecord | null;
  score: number | null;
  hint?: string;
  formatBestSec: LibraryRenderDeps['formatBestSec'];
}): { button: HTMLButtonElement; image: HTMLImageElement } {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'page-item';
  button.dataset.key = opts.key;
  if (opts.hint) button.title = opts.hint;

  const image = document.createElement('img');
  image.width = THUMB_W;
  image.height = THUMB_H;
  image.alt = '';
  image.src = opts.thumb ?? BLANK;
  button.appendChild(image);

  const name = document.createElement('span');
  name.className = 'page-name';
  name.textContent = opts.name;
  button.appendChild(name);

  if (opts.record) {
    const grade = document.createElement('span');
    grade.className = 'page-grade';
    const score = opts.score ?? scoreFromStars(opts.record.stars);
    grade.innerHTML = `<span class="sr-only">Điểm </span>${score}`;
    button.appendChild(grade);
    if (opts.record.bestSec !== null) {
      const meta = document.createElement('span');
      meta.className = 'page-meta';
      meta.textContent = opts.formatBestSec(opts.record.bestSec, 1);
      button.appendChild(meta);
    }
  }
  return { button, image };
}

export function renderSampleSheetsList(deps: LibraryRenderDeps): void {
  const { sampleListEl, thumbCache, getRecordForMode, getScoreForMode, formatBestSec } = deps;
  sampleListEl.innerHTML = '';
  let lastChapter = 0;
  const jobs: Array<() => void> = [];

  SAMPLE_SHEETS.forEach((sample, idx) => {
    if (sample.chapter !== lastChapter) {
      lastChapter = sample.chapter;
      const heading = document.createElement('h2');
      heading.className = 'chapter-heading';
      heading.textContent = CHAPTER_TITLES[sample.chapter];
      sampleListEl.appendChild(heading);
    }

    const mode = sample.prefersVehicle ? 'vehicle' : 'ball';
    const { button, image } = buildPage({
      key: sample.id,
      name: sample.name,
      hint: sample.description,
      thumb: thumbCache.get(sample.id) ?? null,
      record: getRecordForMode(hashLevelKey(sample.id), mode),
      score: getScoreForMode(hashLevelKey(sample.id), mode),
      formatBestSec
    });
    if (!thumbCache.has(sample.id)) {
      jobs.push(() => {
        const url = thumbCache.get(sample.id) ?? drawSampleThumb(sample);
        if (!url) return;
        thumbCache.set(sample.id, url);
        image.src = url;
      });
    }
    button.addEventListener('click', (e) => {
      deps.blurMouseClickedButton(button, e);
      deps.onSelectSample(idx);
    });
    sampleListEl.appendChild(button);
  });
  fillThumbsWhenIdle(jobs);
}

function getVaultThumb(token: string, cache: Map<string, string>): string | null {
  const cached = cache.get(token);
  if (cached) return cached;
  const full = document.createElement('canvas');
  full.width = 900;
  full.height = 600;
  const ctx = full.getContext('2d');
  if (!ctx) return null;
  if (!paintToken(token, ctx, full.width, full.height)) return null;
  const url = shrinkToUrl(full);
  if (url) cache.set(token, url);
  return url;
}

export function renderVaultItemsList(deps: LibraryRenderDeps): void {
  const items = listVaultLevels();
  deps.vaultCountBadge.textContent = `${items.length} trên ${MAX_VAULT_ITEMS} bản vẽ đã cất`;
  deps.vaultListEl.innerHTML = '';

  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'Chưa cất bản vẽ nào. Vẽ xong, đặt tên rồi bấm Cất vào vở.';
    deps.vaultListEl.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'vault-item';

    const mode = item.isVehicle ? 'vehicle' : 'ball';
    const { button } = buildPage({
      key: item.token,
      name: item.name,
      thumb: getVaultThumb(item.token, deps.thumbCache),
      record: deps.getRecordForMode(hashLevelKey(item.token), mode),
      score: deps.getScoreForMode(hashLevelKey(item.token), mode),
      formatBestSec: deps.formatBestSec
    });
    button.addEventListener('click', (e) => {
      deps.blurMouseClickedButton(button, e);
      deps.onOpenVaultItem(item);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'vault-del-btn';
    delBtn.innerHTML = ICONS.trash;
    delBtn.setAttribute('aria-label', `Xé bỏ bản vẽ ${item.name}`);
    delBtn.addEventListener('click', () => {
      const deletedBackup: VaultLevel = { ...item };
      deps.thumbCache.delete(item.token);
      deleteVaultLevel(item.id);
      renderVaultItemsList(deps);
      deps.onToast(`Đã xé bỏ "${item.name}".`, {
        label: 'Dán lại',
        durationMs: 4200,
        onClick: () => {
          restoreVaultLevel(deletedBackup);
          renderVaultItemsList(deps);
        }
      });
    });

    row.append(button, delBtn);
    deps.vaultListEl.appendChild(row);
  }
}
