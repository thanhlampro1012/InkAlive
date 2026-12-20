import './style.css';
import {
  InkPhysicsWorld,
  type PlayEntityMode,
  type VirtualControlAction,
  type WinRunSummary
} from './game/physicsWorld';
import { InkSoundEngine } from './game/soundEngine';
import {
  BRUSHES,
  drawShapeOnContext,
  PAPER_ERASER_COLOR,
  snapLineEnd,
  stampBlueprintOnPaper,
  TARGET_HUE_BY_ROLE,
  computeSampleHue,
  type DrawTool
} from './app/brushes';
import {
  CameraQuadLoop,
  drawContainOnDarkDesk,
  drawVideoCoverToContext,
  isQuadConvex,
  renderQuadLoupeCanvas
} from './app/cameraController';
import { CampaignController } from './app/campaignController';
import { renderSampleSheetsList, renderVaultItemsList } from './app/libraryController';
import {
  clearCalibrationProfile,
  exportVaultPackJson,
  getLevelRecord,
  hashLevelKey,
  importVaultPackJson,
  listVaultLevels,
  loadCalibrationProfile,
  loadDraftToken,
  MAX_VAULT_ITEMS,
  recordLevelCompletion,
  saveCalibrationProfile,
  saveDraftToken,
  saveVaultLevel
} from './game/vaultStore';
import { extractGhostTokenFromLocation } from './share/ghostCodec';
import {
  decodeLevelFromToken,
  encodeLevelToToken,
  extractLevelTokenFromLocation,
  renderLevelPreviewToPaper
} from './share/levelCodec';
import {
  renderLevelShareCard,
  renderPrintableA4Template,
  triggerCanvasPngDownload
} from './share/printableSheet';
import { drawQrToCanvas, generateQrMatrix } from './share/qrCode';
import { HistoryStack } from './ui/drawingHistory';
import { ICONS, type IconName } from './ui/icons';
import { CvWorkerClient } from './vision/cvWorkerClient';
import {
  createFullFrameCorners,
  detectPaperQuad,
  orderQuadCorners,
  smoothQuadCorners,
  warpPerspectiveImageData,
  type PaperQuadDetection,
  type QuadCorners
} from './vision/homography';
import {
  scanPaperImage,
  type ColorCalibrationProfile,
  type InkScanResult
} from './vision/inkPipeline';
import { LiveArController } from './vision/liveArController';
import { SAMPLE_SHEETS } from './vision/sampleSheets';
import { renderXrayOverlay } from './vision/xrayRenderer';

interface PaperSnapshot {
  image: ImageData;
  hasRawPhoto: boolean;
  rawSourceId: number;
}

// Gắn SVG icon sạch
const brandIconEl = document.getElementById('brand-icon');
if (brandIconEl) brandIconEl.innerHTML = ICONS.ink;
document.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
  const key = el.dataset.icon as IconName;
  if (key && ICONS[key]) el.innerHTML = ICONS[key];
});

const paperWrapEl = document.getElementById('paper-wrap') as HTMLElement;
const paperCanvas = document.getElementById('paper-canvas') as HTMLCanvasElement;
const paperCtx = paperCanvas.getContext('2d', { willReadFrequently: true })!;
const xrayCanvas = document.getElementById('xray-canvas') as HTMLCanvasElement;
const xrayCtx = xrayCanvas.getContext('2d')!;
const previewCanvas = document.getElementById('paper-preview-canvas') as HTMLCanvasElement;
const previewCtx = previewCanvas.getContext('2d')!;
const gamePanelEl = document.getElementById('game-panel') as HTMLElement;
const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const gameWrapEl = document.getElementById('game-wrap') as HTMLElement;
const cameraVideo = document.getElementById('camera-video') as HTMLVideoElement;
const cameraGuide = document.getElementById('camera-guide') as HTMLElement;
const dropOverlayEl = document.getElementById('drop-overlay') as HTMLElement;
const xrayCalibBarEl = document.getElementById('xray-calib-bar') as HTMLElement;
const btnCloseCalib = document.getElementById('btn-close-calib') as HTMLButtonElement;
const calibRoleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-calib-role]'));
const cameraQuadSvg = document.getElementById('camera-quad-svg') as unknown as SVGSVGElement;
const cameraQuadPoly = document.getElementById('camera-quad-poly') as unknown as SVGPolygonElement;

const quadEditorEl = document.getElementById('quad-editor') as HTMLElement;
const editorQuadPoly = document.getElementById('editor-quad-poly') as unknown as SVGPolygonElement;
const quadLoupeCanvas = document.getElementById('quad-loupe-canvas') as HTMLCanvasElement;
const quadHandleEls = Array.from(
  document.querySelectorAll<HTMLButtonElement>('.quad-handle')
);
const homographyStatusEl = document.getElementById('homography-status') as HTMLElement;

const brushPaletteEl = document.getElementById('brush-palette') as HTMLElement;
const mobileQuickBarEl = document.getElementById('mobile-quick-bar') as HTMLElement;
const sampleListEl = document.getElementById('sample-list') as HTMLElement;
const vaultPanelEl = document.getElementById('vault-panel') as HTMLElement;
const vaultListEl = document.getElementById('vault-list') as HTMLElement;
const vaultCountBadge = document.getElementById('vault-count-badge') as HTMLElement;
const inputVaultName = document.getElementById('input-vault-name') as HTMLInputElement;
const btnVaultSave = document.getElementById('btn-vault-save') as HTMLButtonElement;
const btnVaultExport = document.getElementById('btn-vault-export') as HTMLButtonElement;
const btnVaultImport = document.getElementById('btn-vault-import') as HTMLButtonElement;
const fileVaultImport = document.getElementById('file-vault-import') as HTMLInputElement;
const btnRestoreDraft = document.getElementById('btn-restore-draft') as HTMLButtonElement;
const btnTabSamples = document.getElementById('btn-tab-samples') as HTMLButtonElement;
const btnTabVault = document.getElementById('btn-tab-vault') as HTMLButtonElement;

const cvStatsEl = document.getElementById('cv-stats') as HTMLElement;
const cvSummaryInline = document.getElementById('cv-summary-inline') as HTMLElement;
const gameBannerEl = document.getElementById('game-banner') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;
const toastTextEl = document.getElementById('toast-text') as HTMLElement;
const toastActionBtn = document.getElementById('toast-action') as HTMLButtonElement;
const inputPanelTitle = document.getElementById('input-panel-title') as HTMLElement;
const entityBadgeEl = document.getElementById('entity-badge') as HTMLElement;
const bestRecordBadge = document.getElementById('best-record-badge') as HTMLElement;
const entityHintEl = document.getElementById('entity-hint') as HTMLElement;
const keyHintsEl = document.getElementById('key-hints') as HTMLElement;

const liveArPillEl = document.getElementById('live-ar-pill') as HTMLElement;
const liveArTextEl = document.getElementById('live-ar-text') as HTMLElement;
const labelLiveArBtn = document.getElementById('label-live-ar-btn') as HTMLElement;
const dirtyDotEl = document.getElementById('dirty-dot') as HTMLElement;

const shareBarEl = document.getElementById('share-bar') as HTMLElement;
const shareMetaEl = document.getElementById('share-meta') as HTMLElement;
const inputShareUrl = document.getElementById('input-share-url') as HTMLInputElement;
const qrCanvas = document.getElementById('qr-canvas') as HTMLCanvasElement;
const qrCtx = qrCanvas.getContext('2d')!;
const qrStatusEl = document.getElementById('qr-status') as HTMLElement;
const btnShareLevel = document.getElementById('btn-share-level') as HTMLButtonElement;
const btnCopyShare = document.getElementById('btn-copy-share') as HTMLButtonElement;
const btnDownloadCard = document.getElementById('btn-download-card') as HTMLButtonElement;
const btnSaveFromShare = document.getElementById('btn-save-from-share') as HTMLButtonElement;
const btnCopyGhostShare = document.getElementById('btn-copy-ghost-share') as HTMLButtonElement;
const btnImportGhost = document.getElementById('btn-import-ghost') as HTMLButtonElement;
const btnCloseShare = document.getElementById('btn-close-share') as HTMLButtonElement;
const btnStartCampaign = document.getElementById('btn-start-campaign') as HTMLButtonElement;
const labelCampaignBtn = document.getElementById('label-campaign-btn') as HTMLElement;
const campaignBadgeEl = document.getElementById('campaign-badge') as HTMLElement;
const btnGhostToggle = document.getElementById('btn-ghost-toggle') as HTMLButtonElement;

const victoryCardEl = document.getElementById('victory-card') as HTMLElement;
const victoryStarsEl = document.getElementById('victory-stars') as HTMLElement;
const victoryTitleEl = document.getElementById('victory-title') as HTMLElement;
const victoryStatsEl = document.getElementById('victory-stats') as HTMLElement;
const btnVictoryReplay = document.getElementById('btn-victory-replay') as HTMLButtonElement;
const btnVictoryNext = document.getElementById('btn-victory-next') as HTMLButtonElement;
const btnVictoryShare = document.getElementById('btn-victory-share') as HTMLButtonElement;
const btnVictoryClose = document.getElementById('btn-victory-close') as HTMLButtonElement;

const btnSoundToggle = document.getElementById('btn-sound-toggle') as HTMLButtonElement;
const soundIconSlot = document.getElementById('sound-icon-slot') as HTMLElement;
const labelSound = document.getElementById('label-sound') as HTMLElement;

const inputBrush = document.getElementById('input-brush') as HTMLInputElement;
const labelBrush = document.getElementById('label-brush') as HTMLElement;
const inputThreshold = document.getElementById('input-threshold') as HTMLInputElement;
const labelThreshold = document.getElementById('label-threshold') as HTMLElement;
const inputEpsilon = document.getElementById('input-epsilon') as HTMLInputElement;
const labelEpsilon = document.getElementById('label-epsilon') as HTMLElement;
const inputArInterval = document.getElementById('input-ar-interval') as HTMLInputElement;
const labelArInterval = document.getElementById('label-ar-interval') as HTMLElement;
const chkXrayOverlay = document.getElementById('chk-xray-overlay') as HTMLInputElement;
const chkAutoHomography = document.getElementById('chk-auto-homography') as HTMLInputElement;
const chkAutoShutter = document.getElementById('chk-auto-shutter') as HTMLInputElement;
const chkDebugColliders = document.getElementById('chk-debug-colliders') as HTMLInputElement;
const btnCalibrateXray = document.getElementById('btn-calibrate-xray') as HTMLButtonElement;
const btnResetCalibration = document.getElementById('btn-reset-calibration') as HTMLButtonElement;
const btnPrintA4 = document.getElementById('btn-print-a4') as HTMLButtonElement;
const inputTilt = document.getElementById('input-tilt') as HTMLInputElement;
const labelTilt = document.getElementById('label-tilt') as HTMLElement;

const btnScanPlay = document.getElementById('btn-scan-play') as HTMLButtonElement;
const btnXrayQuick = document.getElementById('btn-xray-quick') as HTMLButtonElement;
const btnGridSnap = document.getElementById('btn-grid-snap') as HTMLButtonElement;
const btnTheaterMode = document.getElementById('btn-theater-mode') as HTMLButtonElement;
const stampButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-stamp]'));
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
const btnEraser = document.getElementById('btn-eraser') as HTMLButtonElement;
const btnClearPaper = document.getElementById('btn-clear-paper') as HTMLButtonElement;
const btnModeAuto = document.getElementById('btn-mode-auto') as HTMLButtonElement;
const btnModeBall = document.getElementById('btn-mode-ball') as HTMLButtonElement;
const btnLiveAr = document.getElementById('btn-live-ar') as HTMLButtonElement;
const btnTouchPad = document.getElementById('btn-touch-pad') as HTMLButtonElement;
const touchGamepadEl = document.getElementById('touch-gamepad') as HTMLElement;
const padNitroBtn = document.getElementById('pad-nitro') as HTMLButtonElement;
const padButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.pad-btn'));
const toolChipButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-chip'));

const btnRespawn = document.getElementById('btn-respawn') as HTMLButtonElement;
const btnTiltSensor = document.getElementById('btn-tilt-sensor') as HTMLButtonElement;
const btnTriggerUpload = document.getElementById('btn-trigger-upload') as HTMLButtonElement;
const fileUpload = document.getElementById('file-upload') as HTMLInputElement;
const btnStartCamera = document.getElementById('btn-start-camera') as HTMLButtonElement;
const btnCaptureFrame = document.getElementById('btn-capture-frame') as HTMLButtonElement;
const btnToggleQuad = document.getElementById('btn-toggle-quad') as HTMLButtonElement;
const btnAutoQuad = document.getElementById('btn-auto-quad') as HTMLButtonElement;
const btnResetQuad = document.getElementById('btn-reset-quad') as HTMLButtonElement;
const btnCancelQuad = document.getElementById('btn-cancel-quad') as HTMLButtonElement;
const btnApplyWarp = document.getElementById('btn-apply-warp') as HTMLButtonElement;
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab-btn'));

// Canvas phụ cho ảnh gốc chưa nắn góc, camera & backup quad
const rawSourceCanvas = document.createElement('canvas');
rawSourceCanvas.width = paperCanvas.width;
rawSourceCanvas.height = paperCanvas.height;
const rawSourceCtx = rawSourceCanvas.getContext('2d', { willReadFrequently: true })!;

const cameraScratchCanvas = document.createElement('canvas');
cameraScratchCanvas.width = paperCanvas.width;
cameraScratchCanvas.height = paperCanvas.height;
const cameraScratchCtx = cameraScratchCanvas.getContext('2d', { willReadFrequently: true })!;

const quadBackupCanvas = document.createElement('canvas');
quadBackupCanvas.width = paperCanvas.width;
quadBackupCanvas.height = paperCanvas.height;
const quadBackupCtx = quadBackupCanvas.getContext('2d')!;

const paletteButtons = new Map<string, HTMLButtonElement>();
const quickSwatchButtons = new Map<string, HTMLButtonElement>();
const quickToolButtons = new Map<DrawTool, HTMLButtonElement>();
let quickUndoBtn: HTMLButtonElement | null = null;
let quickRedoBtn: HTMLButtonElement | null = null;
let quickEraserBtn: HTMLButtonElement | null = null;

const soundEngine = new InkSoundEngine();
const paperHistory = new HistoryStack<PaperSnapshot>(20);
const cvWorkerClient = new CvWorkerClient();
const campaignCtrl = new CampaignController();

let activeColor = BRUSHES[0].color;
let lastBrushColor = BRUSHES[0].color;
let eraserActive = false;
let activeTool: DrawTool = 'freehand';
let brushSize = Number(inputBrush.value);
let activePointerId: number | null = null;
let drawStartPoint: { x: number; y: number } | null = null;
let lastPoint: { x: number; y: number } | null = null;
let pendingStrokeSnapshot: PaperSnapshot | null = null;
let activeMode: 'draw' | 'camera' | 'upload' = 'draw';
let preferredEntityMode: PlayEntityMode = 'auto';
let paperDirty = false;
let touchPadMode: 'auto' | 'show' | 'hide' = 'auto';
let xrayEnabled = false;
let gridSnapEnabled = false;
let theaterModeActive = false;
let hoverPaperPt: { x: number; y: number } | null = null;
let stampPlaceCount = 0;

let activeCalibration: ColorCalibrationProfile | null = loadCalibrationProfile();
let xrayCalibMode = false;
let pendingCalibSample: { r: number; g: number; b: number; bgR: number; bgG: number; bgB: number } | null = null;

let mediaStream: MediaStream | null = null;
let cameraRequestId = 0;
let liveCameraQuad: QuadCorners | null = null;

const vaultThumbCache = new Map<string, string>();
let pendingToastAction: (() => void) | null = null;

let tiltSensorEnabled = false;
let toastTimer: number | null = null;
let bannerTimer: number | null = null;
let cvRescanTimer: number | null = null;
let xrayRefreshTimer: number | null = null;

let hasRawPhoto = false;
let currentRawSourceId = 0;
let quadEditorOpen = false;
let editableQuad: QuadCorners = createFullFrameCorners(paperCanvas.width, paperCanvas.height);
let lastQuadDetection: PaperQuadDetection | null = null;
let lastScanResult: InkScanResult | null = null;
let lastShareKbText = '0.00 KB';
let lastShareUrl = '';
let scanEpoch = 0;
let currentSampleIndex = 0;
let activeLevelKey: string | null = SAMPLE_SHEETS[0].id;
let currentLevelId = hashLevelKey(SAMPLE_SHEETS[0].id);
let currentLevelTitle = SAMPLE_SHEETS[0].name;
let virtualLiveArCount = 0;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBestSec(sec: number | null, digits = 1): string {
  return sec === null ? '—' : `${sec.toFixed(digits)}s`;
}

function showToast(msg: string, action?: { label: string; onClick: () => void; durationMs?: number }): void {
  toastTextEl.textContent = msg;
  pendingToastAction = action?.onClick ?? null;
  if (action) {
    toastActionBtn.textContent = action.label;
    toastActionBtn.classList.remove('hidden');
    toastEl.classList.add('has-action');
  } else {
    toastActionBtn.classList.add('hidden');
    toastEl.classList.remove('has-action');
  }
  toastEl.classList.add('visible');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('visible', 'has-action');
    toastActionBtn.classList.add('hidden');
    pendingToastAction = null;
  }, action?.durationMs ?? 2800);
}

toastActionBtn.addEventListener('click', () => {
  const fn = pendingToastAction;
  pendingToastAction = null;
  toastEl.classList.remove('visible', 'has-action');
  toastActionBtn.classList.add('hidden');
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  fn?.();
});

function setTheaterMode(enabled: boolean): void {
  theaterModeActive = enabled;
  gamePanelEl.classList.toggle('theater-mode', enabled);
  document.body.classList.toggle('theater-active', enabled);
  btnTheaterMode.classList.toggle('active', enabled);
  btnTheaterMode.setAttribute('aria-pressed', String(enabled));
}

function showBanner(msg: string, tone: 'win' | 'hazard'): void {
  gameBannerEl.textContent = msg;
  gameBannerEl.className = `game-banner ${tone}`;
  if (bannerTimer) window.clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => {
    gameBannerEl.classList.add('hidden');
  }, 2400);
}

function hideShareBar(): void {
  shareBarEl.classList.add('hidden');
}

function getModeRecordKey(baseLevelId: string, mode: 'ball' | 'vehicle'): string {
  return `${baseLevelId}:${mode}`;
}

function getRecordForMode(baseLevelId: string, mode: 'ball' | 'vehicle') {
  return getLevelRecord(getModeRecordKey(baseLevelId, mode)) ?? getLevelRecord(baseLevelId);
}

function isVictoryCardVisible(): boolean {
  return !victoryCardEl.classList.contains('hidden');
}

function hideVictoryCard(restoreFocus = false): void {
  const wasVisible = isVictoryCardVisible();
  victoryCardEl.classList.add('hidden');
  if (wasVisible && !quadEditorOpen) {
    physicsWorld.setControlsPaused(false);
    if (restoreFocus) {
      gameCanvas.focus();
    }
  }
}

function clearStaleLevelHash(): void {
  const hasHash =
    window.location.hash.includes('level=') || window.location.hash.includes('ghost=');
  const hasQuery =
    window.location.search.includes('level=') || window.location.search.includes('ghost=');
  if (hasHash || hasQuery) {
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('level');
      u.searchParams.delete('ghost');
      if (u.hash.includes('level=') || u.hash.includes('ghost=')) u.hash = '';
      window.history.replaceState(null, '', `${u.pathname}${u.search}${u.hash}`);
    } catch {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }
}

function clearChallengeGhost(): void {
  if (campaignCtrl.getActiveChallenge()) {
    campaignCtrl.clearChallenge();
    physicsWorld.setChallengeGhost(null);
  }
}

function cancelActiveCampaign(reason?: string): void {
  if (campaignCtrl.isCampaignActive()) {
    campaignCtrl.cancelCampaign();
    syncCampaignUi();
    if (reason) showToast(reason);
  }
}

function blurMouseClickedButton(btn: HTMLElement, e: MouseEvent): void {
  if (e.detail > 0) btn.blur();
}

function setPaperDirty(dirty: boolean): void {
  paperDirty = dirty;
  const hideForLiveAr = liveArController.isRunning() && activeMode === 'draw';
  dirtyDotEl.classList.toggle('hidden', !dirty || hideForLiveAr);

  // Tự động làm mới lớp phủ X-Ray khi người dùng vẽ/tẩy/hoàn tác để không hiện dữ liệu CV cũ
  if (dirty && xrayEnabled && !quadEditorOpen && mediaStream === null) {
    if (xrayRefreshTimer !== null) window.clearTimeout(xrayRefreshTimer);
    xrayRefreshTimer = window.setTimeout(() => {
      xrayRefreshTimer = null;
      if (xrayEnabled && !quadEditorOpen && mediaStream === null) {
        ensureXrayDebugGrid(true);
        syncXrayUi();
      }
    }, 180);
  }
}

function syncSoundUi(): void {
  const muted = soundEngine.isMuted();
  soundIconSlot.innerHTML = muted ? ICONS.volumeOff : ICONS.volumeOn;
  labelSound.textContent = muted ? 'Tắt tiếng' : 'Âm thanh';
  btnSoundToggle.setAttribute('aria-pressed', String(!muted));
  btnSoundToggle.classList.toggle('is-muted', muted);
}

function ensureXrayDebugGrid(forceRefresh = false): void {
  if (!xrayEnabled || quadEditorOpen || mediaStream !== null) return;
  if (forceRefresh || paperDirty || !lastScanResult || !lastScanResult.debugGrid) {
    const imgData = paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height);
    const dbgScan = scanPaperImage(imgData, {
      inkDeltaThreshold: Number(inputThreshold.value),
      rdpEpsilon: Number(inputEpsilon.value),
      enableVehicleDetection: preferredEntityMode !== 'ball',
      includeDebugGrid: true,
      calibration: activeCalibration
    });
    if (lastScanResult) {
      lastScanResult = { ...lastScanResult, debugGrid: dbgScan.debugGrid };
    } else {
      lastScanResult = dbgScan;
    }
  }
}

function syncCalibrationUi(): void {
  btnCalibrateXray.classList.toggle('active', xrayCalibMode);
  btnCalibrateXray.setAttribute('aria-pressed', String(xrayCalibMode));
  btnResetCalibration.classList.toggle('hidden', activeCalibration === null);
  if (!xrayCalibMode) {
    xrayCalibBarEl.classList.add('hidden');
    pendingCalibSample = null;
  }
}

function syncXrayUi(): void {
  const blocked = quadEditorOpen || mediaStream !== null;
  if (!xrayEnabled || blocked) {
    if (xrayCalibMode) {
      xrayCalibMode = false;
      syncCalibrationUi();
    }
  }
  chkXrayOverlay.checked = xrayEnabled;
  chkXrayOverlay.disabled = blocked;
  btnXrayQuick.disabled = blocked;
  btnXrayQuick.classList.toggle('active', xrayEnabled && !blocked);
  btnXrayQuick.setAttribute('aria-pressed', String(xrayEnabled && !blocked));
  const visible = xrayEnabled && !blocked;
  xrayCanvas.classList.toggle('hidden', !visible);
  if (visible && lastScanResult?.debugGrid) {
    renderXrayOverlay(lastScanResult.debugGrid, xrayCtx, xrayCanvas.width, xrayCanvas.height);
  } else {
    xrayCtx.clearRect(0, 0, xrayCanvas.width, xrayCanvas.height);
  }
}

function syncMobileQuickBarVisibility(): void {
  const shouldHide = activeMode !== 'draw' || quadEditorOpen;
  mobileQuickBarEl.classList.toggle('hidden', shouldHide);
}

function syncHistoryButtons(): void {
  const canUndo = paperHistory.canUndo();
  const canRedo = paperHistory.canRedo();
  btnUndo.disabled = !canUndo;
  btnRedo.disabled = !canRedo;
  if (quickUndoBtn) quickUndoBtn.disabled = !canUndo;
  if (quickRedoBtn) quickRedoBtn.disabled = !canRedo;
}

function capturePaperSnapshot(ctx: CanvasRenderingContext2D = paperCtx): PaperSnapshot {
  return {
    image: ctx.getImageData(0, 0, paperCanvas.width, paperCanvas.height),
    hasRawPhoto,
    rawSourceId: currentRawSourceId
  };
}

function pushPaperSnapshot(snap?: PaperSnapshot): void {
  paperHistory.push(snap ?? capturePaperSnapshot());
  syncHistoryButtons();
}

function cancelActiveStroke(): void {
  if (activePointerId !== null || pendingStrokeSnapshot) {
    activePointerId = null;
    drawStartPoint = null;
    lastPoint = null;
    pendingStrokeSnapshot = null;
  }
  renderPaperPreviewOverlay();
}

function performUndo(): void {
  cancelActiveStroke();
  if (!paperHistory.canUndo() || quadEditorOpen || mediaStream !== null) return;
  const current = capturePaperSnapshot();
  const prev = paperHistory.undo(current);
  if (!prev) return;
  paperCtx.putImageData(prev.image, 0, 0);
  hasRawPhoto = prev.hasRawPhoto && prev.rawSourceId === currentRawSourceId;
  activeLevelKey = null;
  currentLevelTitle = 'Bản vẽ tùy chỉnh';
  scanEpoch++;
  cancelActiveCampaign();
  syncQuadActionButtons();
  setPaperDirty(true);
  syncHistoryButtons();
  showToast('Đã hoàn tác nét vẽ.');
}

function performRedo(): void {
  cancelActiveStroke();
  if (!paperHistory.canRedo() || quadEditorOpen || mediaStream !== null) return;
  const current = capturePaperSnapshot();
  const next = paperHistory.redo(current);
  if (!next) return;
  paperCtx.putImageData(next.image, 0, 0);
  hasRawPhoto = next.hasRawPhoto && next.rawSourceId === currentRawSourceId;
  activeLevelKey = null;
  currentLevelTitle = 'Bản vẽ tùy chỉnh';
  scanEpoch++;
  cancelActiveCampaign();
  syncQuadActionButtons();
  setPaperDirty(true);
  syncHistoryButtons();
  showToast('Đã làm lại nét vẽ.');
}

function renderStarsHtml(count: number): string {
  let html = '';
  for (let i = 1; i <= 3; i++) {
    html += i <= count ? ICONS.starFilled : ICONS.starEmpty;
  }
  return html;
}

function syncBestRecordUi(): void {
  const activeType = physicsWorld.getActiveEntityType();
  const rec = getRecordForMode(currentLevelId, activeType);
  if (rec) {
    bestRecordBadge.textContent =
      rec.bestSec !== null ? `★${rec.stars} • ${formatBestSec(rec.bestSec, 1)}` : `★${rec.stars}`;
    bestRecordBadge.classList.remove('hidden');
    // Chỉ phát Ghost nếu đúng loại thực thể (bi với bi, xe với xe)
    const ghostIsVehicle = rec.bestGhost.length > 0 && rec.bestGhost[0].w1x !== undefined;
    const ghostMatches = rec.bestGhost.length >= 2 && ghostIsVehicle === (activeType === 'vehicle');
    physicsWorld.setBestGhost(ghostMatches ? rec.bestGhost : null, rec.bestSec);
  } else {
    bestRecordBadge.classList.add('hidden');
    physicsWorld.setBestGhost(null, null);
  }
}

function syncCampaignUi(): void {
  const rec = campaignCtrl.getRecord();
  if (campaignCtrl.isCampaignActive()) {
    const st = campaignCtrl.getState();
    labelCampaignBtn.textContent = `Hủy Chiến dịch (${st.currentIndex + 1}/${SAMPLE_SHEETS.length})`;
    physicsWorld.setCampaignHud({
      levelIndex: st.currentIndex,
      totalLevels: SAMPLE_SHEETS.length,
      elapsedTotalSec: st.accumulatedSec,
      starsEarned: st.accumulatedStars
    });
  } else {
    labelCampaignBtn.textContent = `Chơi Chiến dịch ${SAMPLE_SHEETS.length} màn`;
    physicsWorld.setCampaignHud(null);
  }
  if (rec) {
    const medalIcon = rec.medal === 'gold' ? '🥇' : rec.medal === 'silver' ? '🥈' : '🥉';
    campaignBadgeEl.textContent = `${medalIcon} ${formatBestSec(rec.bestTotalSec, 1)} • ★${rec.bestStars}/${rec.totalLevels * 3}`;
    campaignBadgeEl.classList.remove('hidden');
  } else {
    campaignBadgeEl.classList.add('hidden');
  }
}

function handleWin(summary: WinRunSummary): void {
  soundEngine.playWin();
  releaseAllPadButtons();
  const activeType = physicsWorld.getActiveEntityType();
  const { record, isNewBest, starsEarned } = recordLevelCompletion(
    getModeRecordKey(currentLevelId, activeType),
    summary.elapsedSec,
    summary.hazardHits,
    summary.usedDropAssist,
    summary.ghostFrames
  );

  const campOutcome = summary.usedDropAssist
    ? {
        isCampaignActive: campaignCtrl.isCampaignActive(),
        campaignFinished: false,
        nextIndex: null,
        totalSec: summary.elapsedSec,
        totalStars: starsEarned,
        medal: null,
        isNewBest: false,
        record: campaignCtrl.getRecord()
      }
    : campaignCtrl.onLevelWon(summary.elapsedSec, starsEarned);
  syncCampaignUi();
  syncBestRecordUi();
  renderSampleList();
  renderVaultList();

  victoryStarsEl.innerHTML = renderStarsHtml(starsEarned);
  if (summary.usedDropAssist && campaignCtrl.isCampaignActive()) {
    victoryTitleEl.textContent = 'Cần chạy thật để tính Chiến dịch!';
    victoryStatsEl.textContent = `Đã dùng thả bi (${summary.elapsedSec.toFixed(2)}s) — Nhấn "Chơi lại (R)" để tính kỷ lục Chiến dịch!`;
    btnVictoryNext.textContent = 'Màn tiếp';
  } else if (campOutcome.campaignFinished && campOutcome.medal) {
    soundEngine.playCampaignFanfare();
    victoryTitleEl.textContent = `Hoàn tất Chiến dịch! ${campaignCtrl.formatMedalLabel(campOutcome.medal)}`;
    victoryStatsEl.textContent = `Tổng ${campOutcome.totalSec.toFixed(1)}s • ${campOutcome.totalStars}/${SAMPLE_SHEETS.length * 3} sao${campOutcome.isNewBest ? ' • Kỷ lục Chiến dịch mới!' : ''}`;
    btnVictoryNext.textContent = 'Chơi lại từ màn 1';
  } else if (campOutcome.isCampaignActive && campOutcome.nextIndex !== null) {
    victoryTitleEl.textContent = isNewBest ? 'Kỷ lục mới!' : 'Về đích thành công!';
    const assistNote = summary.usedDropAssist ? ' • Thả bi' : '';
    victoryStatsEl.textContent = `Chiến dịch ${campOutcome.nextIndex}/${SAMPLE_SHEETS.length} • Tổng ${campOutcome.totalSec.toFixed(1)}s • ${starsEarned}/3 sao${assistNote}`;
    btnVictoryNext.textContent = `Màn tiếp (${campOutcome.nextIndex + 1}/${SAMPLE_SHEETS.length})`;
  } else {
    victoryTitleEl.textContent = isNewBest ? 'Kỷ lục mới!' : 'Về đích thành công!';
    const assistNote = summary.usedDropAssist ? ' • Chế độ thả bi' : '';
    const starsNote =
      summary.starsTotal > 0 ? ` • ★ ${summary.starsCollected}/${summary.starsTotal}` : '';
    const flipNote = summary.flipCount > 0 ? ` • ${summary.flipCount} Flip` : '';
    const bestLabel = record.bestSec !== null ? formatBestSec(record.bestSec, 2) : 'Chưa có';
    victoryStatsEl.textContent = `${starsEarned}/3 sao${starsNote}${flipNote} • ${summary.elapsedSec.toFixed(2)}s • Kỷ lục: ${bestLabel}${assistNote}`;
    btnVictoryNext.textContent = 'Màn tiếp';
  }
  victoryCardEl.classList.remove('hidden');
  physicsWorld.setControlsPaused(true);
  btnVictoryReplay.focus();
}

const physicsWorld = new InkPhysicsWorld(gameCanvas, {
  onWin: handleWin,
  onDrop: () => hideVictoryCard(),
  onHazardHit: () => {
    soundEngine.playHazard();
    const label = physicsWorld.getActiveEntityType() === 'vehicle' ? 'xe ghép' : 'viên bi';
    showBanner(`Chạm bẫy đỏ — Đã hồi sinh ${label}!`, 'hazard');
  },
  onBounce: () => soundEngine.playBounce(),
  onJump: (isAirJump) => soundEngine.playJump(isAirJump),
  onFlip: () => soundEngine.playFlip(),
  onImpact: (intensity) => soundEngine.playImpact(intensity),
  onStarCollect: (collected) => soundEngine.playStarCollect(collected - 1),
  onTurbo: () => soundEngine.playTurbo(),
  onNitro: () => soundEngine.playNitro(),
  onFlipBonus: () => soundEngine.playFlipBonus(),
  onPortalWarp: () => soundEngine.playPortalWarp()
});

function clearPaperToWhite(): void {
  paperCtx.fillStyle = PAPER_ERASER_COLOR;
  paperCtx.fillRect(0, 0, paperCanvas.width, paperCanvas.height);
}

function putImageDataOnCanvas(
  ctx: CanvasRenderingContext2D,
  img: { data: Uint8ClampedArray; width: number; height: number }
): void {
  const nativeData = ctx.createImageData(img.width, img.height);
  nativeData.data.set(img.data);
  ctx.putImageData(nativeData, 0, 0);
}

function updateEntityUi(): void {
  const activeType = physicsWorld.getActiveEntityType();
  padNitroBtn.classList.toggle('hidden', activeType !== 'vehicle');
  if (activeType === 'vehicle') {
    entityBadgeEl.textContent = 'Xe ghép 2 bánh';
    entityBadgeEl.className = 'badge-soft purple';
    keyHintsEl.innerHTML = `
      <span><kbd>A/D</kbd> Lái xe</span>
      <span><kbd>Shift</kbd> Nitro</span>
      <span><kbd>Space</kbd> Nhảy / Lật</span>
      <span><kbd>F</kbd> Toàn màn</span>
    `;
  } else {
    entityBadgeEl.textContent = 'Viên bi';
    entityBadgeEl.className = 'badge-soft cyan';
    keyHintsEl.innerHTML = `
      <span><kbd>A/D</kbd> Lăn bi</span>
      <span><kbd>Space</kbd> Nhảy</span>
      <span><kbd>R</kbd> Hồi sinh</span>
      <span><kbd>F</kbd> Toàn màn</span>
    `;
  }
}

function updateCvStats(
  result: InkScanResult,
  sourceLabel?: string,
  skipUrlEncode = false
): void {
  if (!skipUrlEncode) {
    const encodedPreview = encodeLevelToToken(result, { maxCharBudget: 1520 });
    lastShareKbText = `${(encodedPreview.charLength / 1024).toFixed(2)} KB`;
  }
  const vehicleLine = result.vehicle
    ? `Đã ghép xe (${result.vehicle.hasDrawnChassis ? `${result.vehicle.chassisRects.length} mảnh khung` : 'thanh nối'})`
    : 'Viên bi';
  const seesawCount = result.seesaws?.length ?? 0;
  const starCount = result.stars?.length ?? 0;
  const portalCount = result.portals?.length ?? 0;
  const homographyLine = lastQuadDetection?.found
    ? `A4 (${Math.round(lastQuadDetection.confidence * 100)}%, ${lastQuadDetection.processingMs} ms)`
    : 'Phẳng trực tiếp';
  const workerBadge = cvWorkerClient.isWorkerActive() ? ' • Worker' : '';

  cvSummaryInline.textContent = `${result.stats.processingMs}ms • ${result.stats.finalSegments} cạnh${workerBadge}`;
  const safeSource = sourceLabel ? ` • ${escapeHtml(sourceLabel)}` : '';
  cvStatsEl.innerHTML = `
    <div><strong>Thời gian CV:</strong> ${result.stats.processingMs} ms${safeSource}${workerBadge}</div>
    <div><strong>Homography 3×3:</strong> ${homographyLine}</div>
    <div><strong>Collider:</strong> ${result.stats.finalSegments} cạnh (${result.stats.contourLoops} vòng)${seesawCount > 0 ? ` • ${seesawCount} Bập bênh/Cửa` : ''}</div>
    <div><strong>Draw &amp; Weld:</strong> ${vehicleLine}${starCount > 0 ? ` • ${starCount} Sao` : ''}${portalCount > 0 ? ` • ${portalCount} Cổng Hồng` : ''}</div>
    <div><strong>Mực:</strong> Tường ${result.stats.wallPixels} • Lò xo ${result.stats.bouncePixels} • Turbo ${result.stats.turboPixels ?? 0} • Bẫy ${result.stats.hazardPixels}</div>
    <div><strong>Đích:</strong> ${result.goalZone ? 'Có' : 'Chưa vẽ'} • <strong>URL:</strong> ${lastShareKbText}</div>
  `;
}

function setEntityPreference(mode: PlayEntityMode): void {
  preferredEntityMode = mode;
  physicsWorld.setPreferredMode(mode);
  btnModeAuto.classList.toggle('active', mode !== 'ball');
  btnModeAuto.setAttribute('aria-pressed', String(mode !== 'ball'));
  btnModeBall.classList.toggle('active', mode === 'ball');
  btnModeBall.setAttribute('aria-pressed', String(mode === 'ball'));

  entityHintEl.textContent =
    mode === 'ball'
      ? 'Đang khóa chế độ Viên bi cổ điển (vẫn hỗ trợ Bập Bênh, Cửa Xoay, Cổng Hồng & Turbo).'
      : '2 chấm tím = Xe • 1 chấm tím = Bập Bênh / Cửa Xoay • 2 chấm hồng = Cổng; phím 1–9 đổi màu.';
}

function selectBrushByIndex(index: number): void {
  const brush = BRUSHES[index];
  if (!brush) return;
  eraserActive = false;
  activeColor = brush.color;
  lastBrushColor = brush.color;
  if (brush.id === 'wheel' && preferredEntityMode === 'ball') {
    setEntityPreference('auto');
    showToast('Đã bật chế độ Tự động / Ghép xe cho bút màu tím.');
  }
  syncPaletteUi();
}

function setDrawTool(tool: DrawTool): void {
  cancelActiveStroke();
  activeTool = tool;
  toolChipButtons.forEach((btn) => {
    const isActive = btn.dataset.tool === tool;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
  quickToolButtons.forEach((btn, t) => {
    const isActive = t === tool;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

function syncPaletteUi(): void {
  for (const brush of BRUSHES) {
    const isActive = !eraserActive && activeColor === brush.color;
    const btn = paletteButtons.get(brush.id);
    if (btn) {
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
    const qBtn = quickSwatchButtons.get(brush.id);
    if (qBtn) {
      qBtn.classList.toggle('active', isActive);
      qBtn.setAttribute('aria-pressed', String(isActive));
    }
  }
  btnEraser.classList.toggle('active', eraserActive);
  btnEraser.setAttribute('aria-pressed', String(eraserActive));
  if (quickEraserBtn) {
    quickEraserBtn.classList.toggle('active', eraserActive);
    quickEraserBtn.setAttribute('aria-pressed', String(eraserActive));
  }
}

function initPalette(): void {
  brushPaletteEl.innerHTML = '';
  mobileQuickBarEl.innerHTML = '';
  paletteButtons.clear();
  quickSwatchButtons.clear();
  quickToolButtons.clear();

  const row1 = document.createElement('div');
  row1.className = 'mobile-quick-row';
  const row2 = document.createElement('div');
  row2.className = 'mobile-quick-row';

  BRUSHES.forEach((brush, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'brush-item';
    btn.setAttribute('aria-pressed', 'false');
    btn.title = `${brush.label} (${brush.roleDesc}) — Phím ${index + 1}`;
    btn.innerHTML = `
      <span class="swatch" style="background:${brush.color}"></span>
      <span class="brush-text">
        <span class="brush-label">${brush.label} <kbd>${index + 1}</kbd></span>
        <span class="brush-role">${brush.roleDesc}</span>
      </span>
    `;
    btn.addEventListener('click', () => selectBrushByIndex(index));
    paletteButtons.set(brush.id, btn);
    brushPaletteEl.appendChild(btn);

    const qBtn = document.createElement('button');
    qBtn.type = 'button';
    qBtn.className = 'quick-swatch-btn';
    qBtn.style.background = brush.color;
    qBtn.setAttribute('aria-label', `Chọn bút ${brush.label} (${brush.roleDesc})`);
    qBtn.setAttribute('aria-pressed', 'false');
    qBtn.addEventListener('click', () => selectBrushByIndex(index));
    quickSwatchButtons.set(brush.id, qBtn);
    row1.appendChild(qBtn);
  });

  // Đưa Tẩy / Lùi / Tới xuống Hàng 2 để Hàng 1 (6 nút màu = 283px) vừa khít điện thoại 360px không tràn ngang
  quickEraserBtn = document.createElement('button');
  quickEraserBtn.type = 'button';
  quickEraserBtn.className = 'quick-swatch-btn';
  quickEraserBtn.innerHTML = ICONS.eraser;
  quickEraserBtn.setAttribute('aria-label', 'Bật hoặc tắt tẩy trắng');
  quickEraserBtn.setAttribute('aria-pressed', 'false');
  quickEraserBtn.addEventListener('click', () => toggleEraser());
  row2.appendChild(quickEraserBtn);

  quickUndoBtn = document.createElement('button');
  quickUndoBtn.type = 'button';
  quickUndoBtn.className = 'quick-swatch-btn';
  quickUndoBtn.innerHTML = ICONS.undo;
  quickUndoBtn.setAttribute('aria-label', 'Hoàn tác nét vẽ');
  quickUndoBtn.disabled = true;
  quickUndoBtn.addEventListener('click', () => performUndo());
  row2.appendChild(quickUndoBtn);

  quickRedoBtn = document.createElement('button');
  quickRedoBtn.type = 'button';
  quickRedoBtn.className = 'quick-swatch-btn';
  quickRedoBtn.innerHTML = ICONS.redo;
  quickRedoBtn.setAttribute('aria-label', 'Làm lại nét vẽ');
  quickRedoBtn.disabled = true;
  quickRedoBtn.addEventListener('click', () => performRedo());
  row2.appendChild(quickRedoBtn);

  const mobileTools: ReadonlyArray<{ id: DrawTool; label: string; icon: IconName }> = [
    { id: 'freehand', label: 'Bút', icon: 'pen' },
    { id: 'line', label: 'Thẳng', icon: 'line' },
    { id: 'circle', label: 'Tròn', icon: 'circle' }
  ];
  for (const t of mobileTools) {
    const tBtn = document.createElement('button');
    tBtn.type = 'button';
    tBtn.className = `tool-chip ${t.id === activeTool ? 'active' : ''}`;
    tBtn.setAttribute('aria-pressed', String(t.id === activeTool));
    tBtn.innerHTML = `<span class="icon-slot">${ICONS[t.icon]}</span><span>${t.label}</span>`;
    tBtn.addEventListener('click', () => setDrawTool(t.id));
    quickToolButtons.set(t.id, tBtn);
    row2.appendChild(tBtn);
  }

  mobileQuickBarEl.appendChild(row1);
  mobileQuickBarEl.appendChild(row2);
  syncPaletteUi();
}

// --- Homography 4-Corner Editor + Kính lúp Zoom 2.5× + Kiểm tra tứ giác lồi realtime ---
function isEditableQuadConvex(quad: QuadCorners): boolean {
  return isQuadConvex(quad);
}

function renderQuadLoupe(cornerX: number, cornerY: number): void {
  renderQuadLoupeCanvas(rawSourceCanvas, quadLoupeCanvas, cornerX, cornerY);
}

function hideQuadLoupe(): void {
  quadLoupeCanvas.classList.add('hidden');
}

function renderQuadEditorOverlay(): void {
  const polyPoints = editableQuad
    .map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)
    .join(' ');
  editorQuadPoly.setAttribute('points', polyPoints);

  const valid = isEditableQuadConvex(editableQuad);
  editorQuadPoly.classList.toggle('invalid', !valid);
  btnApplyWarp.disabled = !valid;
  if (!valid) {
    homographyStatusEl.textContent =
      'Tứ giác bị lõm/tự cắt — Hãy kéo lại góc hoặc nhấn "Đặt lại"!';
  } else if (quadEditorOpen) {
    homographyStatusEl.textContent =
      'Kéo 4 góc (có kính lúp 2.5×) hoặc dùng phím mũi tên, Esc để hủy, rồi nhấn "Nắn phẳng".';
  }

  quadHandleEls.forEach((handle, idx) => {
    const pt = editableQuad[idx];
    handle.style.left = `${(pt.x / paperCanvas.width) * 100}%`;
    handle.style.top = `${(pt.y / paperCanvas.height) * 100}%`;
  });
}

function syncQuadActionButtons(): void {
  const canShowQuad = hasRawPhoto && mediaStream === null;
  const editorVisible = canShowQuad && quadEditorOpen;

  btnToggleQuad.classList.toggle('hidden', !canShowQuad);
  btnToggleQuad.classList.toggle('active', editorVisible);
  btnToggleQuad.setAttribute('aria-pressed', String(editorVisible));
  btnAutoQuad.classList.toggle('hidden', !editorVisible);
  btnResetQuad.classList.toggle('hidden', !editorVisible);
  btnCancelQuad.classList.toggle('hidden', !editorVisible);
  btnApplyWarp.classList.toggle('hidden', !editorVisible);
  quadEditorEl.classList.toggle('hidden', !editorVisible);
  paperCanvas.classList.toggle('is-draw-mode', activeMode === 'draw' && !editorVisible);
  syncMobileQuickBarVisibility();
  syncXrayUi();
}

function openQuadEditor(): void {
  if (!hasRawPhoto || mediaStream !== null) return;
  if (theaterModeActive) setTheaterMode(false);
  if (liveArController.isRunning()) setLiveArEnabled(false);
  if (xrayCalibMode) {
    xrayCalibMode = false;
    syncCalibrationUi();
  }
  hideVictoryCard();
  hideShareBar();
  cancelActiveStroke();
  releaseAllPadButtons();
  if (!quadEditorOpen) {
    quadBackupCtx.drawImage(paperCanvas, 0, 0, quadBackupCanvas.width, quadBackupCanvas.height);
  }
  quadEditorOpen = true;
  physicsWorld.setControlsPaused(true);
  paperCtx.drawImage(rawSourceCanvas, 0, 0, paperCanvas.width, paperCanvas.height);
  renderQuadEditorOverlay();
  syncQuadActionButtons();
  renderPaperPreviewOverlay();
  homographyStatusEl.textContent =
    'Kéo 4 góc (có kính lúp 2.5×) hoặc dùng phím mũi tên, Esc để hủy, rồi nhấn "Nắn phẳng".';
}

function closeQuadEditor(restorePreviousCanvas: boolean): void {
  draggingCornerIdx = null;
  hideQuadLoupe();
  if (!quadEditorOpen) return;
  quadEditorOpen = false;
  if (!isVictoryCardVisible()) {
    physicsWorld.setControlsPaused(false);
  }
  if (restorePreviousCanvas) {
    paperCtx.drawImage(quadBackupCanvas, 0, 0, paperCanvas.width, paperCanvas.height);
  }
  syncQuadActionButtons();
  renderPaperPreviewOverlay();
}

function applyWarpFromEditableQuad(): void {
  if (!hasRawPhoto) return;
  if (!isEditableQuadConvex(editableQuad)) {
    showToast('Tứ giác chưa hợp lệ — hãy chỉnh lại 4 góc không tự cắt.');
    return;
  }
  pushPaperSnapshot(capturePaperSnapshot(quadEditorOpen ? quadBackupCtx : paperCtx));
  const rawImg = rawSourceCtx.getImageData(0, 0, rawSourceCanvas.width, rawSourceCanvas.height);
  const ordered = orderQuadCorners(editableQuad);
  editableQuad = ordered;

  const t0 = performance.now();
  const warped = warpPerspectiveImageData(rawImg, ordered, paperCanvas.width, paperCanvas.height, {
    autoRotatePortrait: true
  });
  const warpMs = Math.round((performance.now() - t0) * 10) / 10;

  putImageDataOnCanvas(paperCtx, warped);
  closeQuadEditor(false);

  lastQuadDetection = {
    found: true,
    corners: ordered,
    areaRatio: lastQuadDetection?.areaRatio ?? 0.65,
    confidence: lastQuadDetection?.confidence ?? 0.95,
    processingMs: warpMs,
    isPortrait: lastQuadDetection?.isPortrait ?? false
  };
  homographyStatusEl.textContent = `Đã nắn phẳng tờ A4 bằng Homography 3×3 (${warpMs} ms).`;

  runScanAndBuildGame('Homography 3×3', true, { saveAsDraft: true });
  showToast('Đã nắn phẳng tờ giấy A4 và dựng màn chơi!');
}

function ingestRawPhoto(
  source: CanvasImageSource,
  label: string,
  options?: { customLevelKey?: string | null; saveAsDraft?: boolean }
): void {
  closeQuadEditor(false);
  hideShareBar();
  hideVictoryCard();
  clearStaleLevelHash();
  clearChallengeGhost();
  cancelActiveCampaign();
  scanEpoch++;
  pushPaperSnapshot();
  drawContainOnDarkDesk(source, rawSourceCtx, rawSourceCanvas.width, rawSourceCanvas.height);
  currentRawSourceId++;
  hasRawPhoto = true;
  currentLevelTitle = label;
  activeLevelKey = options?.customLevelKey ?? null;
  const shouldSaveDraft = options?.saveAsDraft ?? true;

  const rawImg = rawSourceCtx.getImageData(0, 0, rawSourceCanvas.width, rawSourceCanvas.height);
  const det = detectPaperQuad(rawImg);
  lastQuadDetection = det;
  editableQuad = det.corners;

  if (det.found && chkAutoHomography.checked) {
    const warped = warpPerspectiveImageData(
      rawImg,
      det.corners,
      paperCanvas.width,
      paperCanvas.height,
      { autoRotatePortrait: true }
    );
    putImageDataOnCanvas(paperCtx, warped);
    syncQuadActionButtons();
    homographyStatusEl.textContent = `Homography 3×3: Đã tự tìm 4 góc A4 (${Math.round(det.confidence * 100)}%, ${det.processingMs} ms)${det.isPortrait ? ' • Đã xoay ngang' : ''}.`;
    runScanAndBuildGame('Auto-Homography', true, {
      customLevelKey: activeLevelKey,
      saveAsDraft: shouldSaveDraft
    });
    showToast(`${label} — Đã tự nắn phẳng tờ A4 (${Math.round(det.confidence * 100)}%)!`);
  } else if (det.found && !chkAutoHomography.checked) {
    quadBackupCtx.drawImage(rawSourceCanvas, 0, 0, quadBackupCanvas.width, quadBackupCanvas.height);
    setPaperDirty(true);
    openQuadEditor();
    showToast('Đã nhận diện 4 góc A4 — Hãy kiểm tra rồi bấm "Nắn phẳng".');
  } else {
    paperCtx.drawImage(rawSourceCanvas, 0, 0, paperCanvas.width, paperCanvas.height);
    syncQuadActionButtons();
    homographyStatusEl.textContent =
      'Ảnh đã phẳng toàn khung. Bạn vẫn có thể bấm "Chỉnh 4 góc" để tinh chỉnh thủ công.';
    runScanAndBuildGame(undefined, true, {
      customLevelKey: activeLevelKey,
      saveAsDraft: shouldSaveDraft
    });
    showToast(`Đã quét ảnh: ${label}`);
  }
}

function runScanAndBuildGame(
  sourceLabel?: string,
  playSound = false,
  options?: { customLevelKey?: string | null; saveAsDraft?: boolean }
): InkScanResult {
  hideShareBar();
  hideVictoryCard();
  scanEpoch++;
  if (options && 'customLevelKey' in options) {
    activeLevelKey = options.customLevelKey ?? null;
  }

  const imgData = paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height);
  const result = scanPaperImage(imgData, {
    inkDeltaThreshold: Number(inputThreshold.value),
    rdpEpsilon: Number(inputEpsilon.value),
    enableVehicleDetection: preferredEntityMode !== 'ball',
    includeDebugGrid: true,
    calibration: activeCalibration
  });

  setPaperDirty(false);
  lastScanResult = result;

  // Thống nhất ngân sách QR 1520 ký tự để levelId của người tạo khớp 100% với link/QR chia sẻ
  const encoded = encodeLevelToToken(result, { maxCharBudget: 1520 });
  lastShareKbText = `${(encoded.charLength / 1024).toFixed(2)} KB`;
  currentLevelId = hashLevelKey(activeLevelKey ?? encoded.token);
  if (options?.saveAsDraft && result.segments.length > 0) {
    saveDraftToken(encoded.token);
    syncRestoreDraftButton();
  }

  physicsWorld.loadFromScan(result, paperCanvas);
  syncBestRecordUi();
  liveArController.resetBaseline(imgData);
  updateEntityUi();
  updateCvStats(result, sourceLabel, true);
  syncXrayUi();
  if (playSound) soundEngine.playScan();
  return result;
}

// --- Bộ điều khiển Live-AR ---
const liveArController = new LiveArController({
  intervalMs: Number(inputArInterval.value),
  onTick: () => {
    if (quadEditorOpen || activePointerId !== null) return;

    const isCameraLive =
      activeMode === 'camera' && mediaStream !== null && cameraVideo.videoWidth > 0;

    if (activeMode === 'camera' && !isCameraLive) {
      liveArTextEl.textContent = 'LIVE-AR • Hãy bật Camera để bắt đầu quét giấy';
      return;
    }

    if (isCameraLive) {
      if (cameraVideo.videoWidth === 0 || cameraVideo.videoHeight === 0) return;
      drawVideoCoverToContext(
        cameraVideo,
        cameraScratchCtx,
        cameraScratchCanvas.width,
        cameraScratchCanvas.height
      );

      const rawFrame = cameraScratchCtx.getImageData(
        0,
        0,
        cameraScratchCanvas.width,
        cameraScratchCanvas.height
      );

      const evalRes = liveArController.evaluateAndCommit(rawFrame, {
        ignoreOcclusion: false
      });

      if (evalRes.status === 'motion-occluded') {
        liveArTextEl.textContent = 'LIVE-AR • Chờ tay rời khỏi khung giấy...';
        return;
      }
      if (evalRes.status === 'unchanged') {
        const sec = (liveArController.getIntervalMs() / 1000).toFixed(1);
        liveArTextEl.textContent = `LIVE-AR • Ổn định (${sec}s)`;
        return;
      }

      let workingImg: { data: Uint8ClampedArray; width: number; height: number } = rawFrame;
      if (chkAutoHomography.checked) {
        const det = detectPaperQuad(rawFrame);
        if (det.found) {
          liveCameraQuad = smoothQuadCorners(liveCameraQuad, det.corners, 0.35);
          lastQuadDetection = det;
          renderLiveCameraQuad(liveCameraQuad);
        }
        if (liveCameraQuad) {
          workingImg = warpPerspectiveImageData(
            rawFrame,
            liveCameraQuad,
            paperCanvas.width,
            paperCanvas.height,
            { preserveCornerOrder: true, autoRotatePortrait: true }
          );
        }
      }

      putImageDataOnCanvas(paperCtx, workingImg);
      const dispatchEpoch = ++scanEpoch;
      const scanOpts = {
        inkDeltaThreshold: Number(inputThreshold.value),
        rdpEpsilon: Number(inputEpsilon.value),
        enableVehicleDetection: preferredEntityMode !== 'ball',
        includeDebugGrid: xrayEnabled,
        calibration: activeCalibration
      };
      void cvWorkerClient.scan(workingImg, scanOpts, 'live-ar').then((scan) => {
        if (
          !scan ||
          dispatchEpoch !== scanEpoch ||
          !liveArController.isRunning() ||
          activeMode !== 'camera' ||
          quadEditorOpen
        ) {
          return;
        }
        setPaperDirty(false);
        lastScanResult = scan;

        const encoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
        lastShareKbText = `${(encoded.charLength / 1024).toFixed(2)} KB`;
        activeLevelKey = null;
        currentLevelId = hashLevelKey(encoded.token);
        syncBestRecordUi();

        const info = physicsWorld.updateStaticFromScan(scan, paperCanvas);
        const stats = liveArController.getStats();
        liveArTextEl.textContent = `LIVE-AR #${stats.updateCount} • ${info.segmentCount} cạnh (${scan.stats.processingMs} ms)${info.nudgedPlayer ? ' • Đã nâng cầu' : ''}`;
        updateCvStats(scan, 'Live-AR Camera', true);
        if (xrayEnabled) syncXrayUi();
      });
      return;
    }

    const sec = (liveArController.getIntervalMs() / 1000).toFixed(1);
    if (!paperDirty) {
      liveArTextEl.textContent = `LIVE-AR Giấy ảo • Đang nghe nét vẽ mới (${sec}s)`;
      return;
    }

    const paperImg = paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height);
    liveArController.resetBaseline(paperImg);

    const dispatchEpoch = ++scanEpoch;
    const scanOpts = {
      inkDeltaThreshold: Number(inputThreshold.value),
      rdpEpsilon: Number(inputEpsilon.value),
      enableVehicleDetection: preferredEntityMode !== 'ball',
      includeDebugGrid: xrayEnabled,
      calibration: activeCalibration
    };
    void cvWorkerClient.scan(paperImg, scanOpts, 'live-ar').then((scan) => {
      if (
        !scan ||
        dispatchEpoch !== scanEpoch ||
        !liveArController.isRunning() ||
        activeMode !== 'draw' ||
        quadEditorOpen
      ) {
        return;
      }
      setPaperDirty(false);
      lastScanResult = scan;
      virtualLiveArCount++;

      const encoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
      lastShareKbText = `${(encoded.charLength / 1024).toFixed(2)} KB`;
      activeLevelKey = null;
      currentLevelId = hashLevelKey(encoded.token);
      syncBestRecordUi();
      if (scan.segments.length > 0) {
        saveDraftToken(encoded.token);
        syncRestoreDraftButton();
      }

      const info = physicsWorld.updateStaticFromScan(scan, paperCanvas);
      liveArTextEl.textContent = `LIVE-AR #${virtualLiveArCount} • Cập nhật ${info.segmentCount} cạnh (${scan.stats.processingMs} ms)`;
      updateCvStats(scan, 'Live-AR', true);
      if (xrayEnabled) syncXrayUi();
    });
  }
});

function setLiveArEnabled(enabled: boolean): void {
  if (enabled) {
    if (quadEditorOpen) {
      showToast('Hãy bấm "Nắn phẳng" hoặc "Hủy" trước khi bật Live-AR.');
      return;
    }
    cancelActiveCampaign('Đã tạm thoát Chiến dịch khi bật Live-AR chỉnh sửa bản vẽ.');
    virtualLiveArCount = 0;
    const baseImg = paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height);
    liveArController.resetBaseline(activeMode === 'camera' && mediaStream ? undefined : baseImg);
    liveArController.start();
    physicsWorld.setLiveArActive(true);
    btnLiveAr.classList.add('live-active');
    btnLiveAr.setAttribute('aria-pressed', 'true');
    liveArPillEl.classList.remove('hidden');
    setPaperDirty(paperDirty);

    if (activeMode === 'camera' && mediaStream) {
      stopCameraQuadPreviewLoop(false);
    }

    const sec = (liveArController.getIntervalMs() / 1000).toFixed(1);
    liveArTextEl.textContent =
      activeMode === 'camera' && mediaStream
        ? `LIVE-AR Camera • Quét cầu/thước mỗi ${sec}s`
        : `LIVE-AR Giấy ảo • Vẽ thêm cầu trực tiếp (${sec}s)`;
    showToast(
      activeMode === 'camera' && mediaStream
        ? `Đã bật Live-AR (${sec}s): đặt thêm bút/thước lên tờ giấy để làm cầu tạm!`
        : `Đã bật Live-AR (${sec}s): vẽ thêm cầu bên trái trong lúc bi/xe đang lăn!`
    );
  } else {
    liveArController.stop();
    physicsWorld.setLiveArActive(false);
    btnLiveAr.classList.remove('live-active');
    btnLiveAr.setAttribute('aria-pressed', 'false');
    liveArPillEl.classList.add('hidden');
    setPaperDirty(paperDirty);

    if (activeMode === 'camera' && mediaStream) {
      startCameraQuadPreviewLoop();
    }
  }
}

function renderLiveCameraQuad(quad: QuadCorners | null): void {
  if (!quad || activeMode !== 'camera' || !mediaStream) {
    cameraQuadSvg.classList.add('hidden');
    return;
  }
  const pts = quad.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ');
  cameraQuadPoly.setAttribute('points', pts);
  cameraQuadSvg.classList.remove('hidden');
}

const cameraQuadLoop = new CameraQuadLoop({
  cvClient: cvWorkerClient,
  video: cameraVideo,
  scratchCanvas: cameraScratchCanvas,
  scratchCtx: cameraScratchCtx,
  quadSvg: cameraQuadSvg,
  quadPoly: cameraQuadPoly,
  guideEl: cameraGuide,
  statusEl: homographyStatusEl,
  isActive: () => mediaStream !== null && !liveArController.isRunning(),
  isAutoHomography: () => chkAutoHomography.checked,
  isAutoShutter: () => chkAutoShutter.checked,
  onQuadUpdate: (quad) => {
    liveCameraQuad = quad;
    renderLiveCameraQuad(quad);
  },
  onAutoCapture: () => btnCaptureFrame.click()
});

function startCameraQuadPreviewLoop(): void {
  stopCameraQuadPreviewLoop(false);
  if (liveArController.isRunning()) return;
  cameraQuadLoop.start();
}

function stopCameraQuadPreviewLoop(resetQuad = true): void {
  cameraQuadLoop.stop(resetQuad);
}

// --- Danh sách 5 giấy mẫu + InkVault ---
function loadSampleByIndex(index: number, withSound = true): void {
  const safeIdx = ((index % SAMPLE_SHEETS.length) + SAMPLE_SHEETS.length) % SAMPLE_SHEETS.length;
  const sample = SAMPLE_SHEETS[safeIdx];
  campaignCtrl.syncCurrentLevelIndex(safeIdx);
  currentSampleIndex = safeIdx;
  currentLevelTitle = sample.name;
  clearChallengeGhost();
  syncCampaignUi();
  clearStaleLevelHash();

  if (sample.prefersVehicle) {
    setEntityPreference('auto');
  }

  if (sample.isTiltedPhoto) {
    switchMode('upload');
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = paperCanvas.width;
    tempCanvas.height = paperCanvas.height;
    const tCtx = tempCanvas.getContext('2d')!;
    sample.draw(tCtx, tempCanvas.width, tempCanvas.height);
    ingestRawPhoto(tempCanvas, sample.name, { customLevelKey: sample.id, saveAsDraft: false });
    return;
  }

  switchMode('draw');
  pushPaperSnapshot();
  hasRawPhoto = false;
  closeQuadEditor(false);
  lastQuadDetection = null;
  syncQuadActionButtons();
  sample.draw(paperCtx, paperCanvas.width, paperCanvas.height);
  homographyStatusEl.textContent = sample.prefersVehicle
    ? 'Mẫu Draw & Weld: Dùng phím A/D lái xe vượt vực & Space bật nhảy / lật xe!'
    : 'Đang dùng giấy mẫu phẳng — Vẽ thêm nét hoặc bật Live-AR (1.0s) để nối cầu trực tiếp.';
  runScanAndBuildGame(sample.prefersVehicle ? 'Draw & Weld' : undefined, withSound, {
    customLevelKey: sample.id,
    saveAsDraft: false
  });
  showToast(`Đã nạp giấy mẫu: ${sample.name}`);
}

function renderSampleList(): void {
  renderSampleSheetsList({
    sampleListEl,
    vaultListEl,
    vaultCountBadge,
    thumbCache: vaultThumbCache,
    getRecordForMode,
    formatBestSec,
    blurMouseClickedButton,
    onSelectSample: (idx) => loadSampleByIndex(idx, true),
    onOpenVaultItem: () => {},
    onToast: showToast
  });
}

function syncRestoreDraftButton(): void {
  btnRestoreDraft.classList.toggle('hidden', !loadDraftToken());
}

function loadLevelFromTokenString(token: string, title: string, isInitialBoot = false): boolean {
  const decoded = decodeLevelFromToken(token);
  if (!decoded) return false;

  campaignCtrl.cancelCampaign();
  clearChallengeGhost();
  syncCampaignUi();
  switchMode('draw');
  hideShareBar();
  hideVictoryCard();
  if (!isInitialBoot) pushPaperSnapshot();
  hasRawPhoto = false;
  closeQuadEditor(false);
  lastQuadDetection = null;
  syncQuadActionButtons();

  if (decoded.vehicle) setEntityPreference('auto');

  renderLevelPreviewToPaper(decoded, paperCtx, paperCanvas.width, paperCanvas.height);
  setPaperDirty(false);
  lastScanResult = decoded;
  currentLevelTitle = title;
  activeLevelKey = token;
  currentLevelId = hashLevelKey(token);

  physicsWorld.loadFromScan(decoded, paperCanvas);
  syncBestRecordUi();
  liveArController.resetBaseline(
    paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height)
  );
  updateEntityUi();
  updateCvStats(decoded, title, false);
  if (xrayEnabled) ensureXrayDebugGrid();
  syncXrayUi();
  return true;
}

function renderVaultList(): void {
  renderVaultItemsList({
    sampleListEl,
    vaultListEl,
    vaultCountBadge,
    thumbCache: vaultThumbCache,
    getRecordForMode,
    formatBestSec,
    blurMouseClickedButton,
    onSelectSample: (idx) => loadSampleByIndex(idx, true),
    onOpenVaultItem: (item) => {
      clearStaleLevelHash();
      if (loadLevelFromTokenString(item.token, item.name)) {
        soundEngine.playScan();
        showToast(`Đã mở màn "${item.name}" từ InkVault!`);
      } else {
        showToast(`Dữ liệu màn "${item.name}" bị lỗi không thể giải mã.`);
      }
    },
    onToast: showToast
  });
}

function saveCurrentToVault(customName?: string): void {
  if (quadEditorOpen) {
    showToast('Hãy bấm "Nắn phẳng" hoặc "Hủy" trước khi lưu vào InkVault.');
    return;
  }
  const scan =
    paperDirty || !lastScanResult
      ? runScanAndBuildGame(undefined, false, { saveAsDraft: true })
      : lastScanResult;
  const encoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
  const name = customName || inputVaultName.value.trim() || currentLevelTitle || 'Màn vẽ giấy A4';
  const res = saveVaultLevel({
    name,
    token: encoded.token,
    isVehicle: scan.vehicle !== null,
    segmentCount: encoded.segmentCount
  });
  inputVaultName.value = '';
  renderVaultList();
  if (!res.saved) {
    showToast('Bộ nhớ trình duyệt bị khóa hoặc đầy — Không thể lưu vào InkVault.');
  } else if (res.evictedName) {
    showToast(`Đã lưu "${name}" (đã thay thế màn cũ nhất "${res.evictedName}").`);
  } else {
    showToast(`Đã lưu "${name}" vào InkVault!`);
  }
}

function setLibraryTab(tab: 'samples' | 'vault'): void {
  btnTabSamples.classList.toggle('active', tab === 'samples');
  btnTabSamples.setAttribute('aria-pressed', String(tab === 'samples'));
  btnTabVault.classList.toggle('active', tab === 'vault');
  btnTabVault.setAttribute('aria-pressed', String(tab === 'vault'));
  sampleListEl.classList.toggle('hidden', tab !== 'samples');
  vaultPanelEl.classList.toggle('hidden', tab !== 'vault');
}

btnTabSamples.addEventListener('click', () => setLibraryTab('samples'));
btnTabVault.addEventListener('click', () => {
  setLibraryTab('vault');
  syncRestoreDraftButton();
  renderVaultList();
});

btnVaultSave.addEventListener('click', () => saveCurrentToVault());
inputVaultName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveCurrentToVault();
  }
});

btnVaultExport.addEventListener('click', () => {
  const items = listVaultLevels();
  if (items.length === 0) {
    showToast('InkVault đang trống — Hãy lưu ít nhất 1 màn trước khi xuất JSON.');
    return;
  }
  const blob = new Blob([exportVaultPackJson()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'inkalive_vault_pack.json';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Đã xuất gói ${items.length} màn chơi InkVault (.json)!`);
});

btnVaultImport.addEventListener('click', () => fileVaultImport.click());
fileVaultImport.addEventListener('change', async () => {
  const file = fileVaultImport.files?.[0];
  fileVaultImport.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const res = importVaultPackJson(text);
    if (res.error) {
      showToast(res.error);
      return;
    }
    renderVaultList();
    showToast(
      res.imported > 0
        ? `Đã nhập ${res.imported} màn mới vào InkVault (tổng ${res.total}/${MAX_VAULT_ITEMS})!`
        : 'Tất cả màn trong tệp JSON đã có sẵn trong InkVault.'
    );
  } catch {
    showToast('Không thể đọc tệp gói JSON đã chọn.');
  }
});

btnRestoreDraft.addEventListener('click', () => {
  const token = loadDraftToken();
  if (!token) return;
  clearStaleLevelHash();
  if (loadLevelFromTokenString(token, 'Bản nháp đã lưu')) {
    soundEngine.playScan();
    showToast('Đã khôi phục bản nháp gần nhất!');
  }
});

// --- Công cụ vẽ Studio Pro v5 (Vòng cọ live, Lưới Snap 20px, Quick Stamps & Hiệu chuẩn X-Ray 1-chạm) ---
function canvasCoords(e: PointerEvent, applyGridSnap = false): { x: number; y: number } | null {
  const rect = paperCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  let x = ((e.clientX - rect.left) / rect.width) * paperCanvas.width;
  let y = ((e.clientY - rect.top) / rect.height) * paperCanvas.height;
  if (applyGridSnap && gridSnapEnabled) {
    x = Math.round(x / 20) * 20;
    y = Math.round(y / 20) * 20;
  }
  return { x, y };
}

function renderPaperPreviewOverlay(): void {
  previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
  if (activeMode !== 'draw' || quadEditorOpen) return;

  // 1. Lưới chấm 20px nhẹ (chỉ nằm trên previewCanvas nên 0% ảnh hưởng ảnh CV!)
  if (gridSnapEnabled) {
    previewCtx.save();
    previewCtx.fillStyle = 'rgba(56, 189, 248, 0.32)';
    for (let y = 20; y < previewCanvas.height; y += 20) {
      for (let x = 20; x < previewCanvas.width; x += 20) {
        previewCtx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
    previewCtx.restore();
  }

  // 2. Xem trước hình thẳng / tròn đang kéo + thông số góc/chiều dài
  if (activePointerId !== null && activeTool !== 'freehand' && drawStartPoint && lastPoint) {
    const strokeColor = eraserActive ? PAPER_ERASER_COLOR : activeColor;
    drawShapeOnContext(
      previewCtx,
      activeTool,
      drawStartPoint,
      lastPoint,
      strokeColor,
      brushSize,
      true,
      eraserActive
    );

    const dx = lastPoint.x - drawStartPoint.x;
    const dy = lastPoint.y - drawStartPoint.y;
    const dist = Math.round(Math.hypot(dx, dy));
    if (dist > 6) {
      const deg = Math.round((Math.atan2(-dy, dx) * 180) / Math.PI);
      const badge = activeTool === 'line' ? `${dist}px • ${deg}°` : `r = ${dist}px`;
      previewCtx.save();
      previewCtx.font = '600 12px "JetBrains Mono", monospace';
      const tw = previewCtx.measureText(badge).width + 12;
      const bx = Math.min(previewCanvas.width - tw - 6, Math.max(6, lastPoint.x + 12));
      const by = Math.max(24, lastPoint.y - 14);
      previewCtx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      previewCtx.fillRect(bx, by - 16, tw, 20);
      previewCtx.fillStyle = '#bae6fd';
      previewCtx.fillText(badge, bx + 6, by - 2);
      previewCtx.restore();
    }
    return;
  }

  // 3. Vòng tròn kích thước bút/tẩy thực ngay dưới con trỏ
  if (hoverPaperPt && !xrayCalibMode) {
    previewCtx.save();
    previewCtx.beginPath();
    previewCtx.arc(hoverPaperPt.x, hoverPaperPt.y, Math.max(3, brushSize * 0.5), 0, Math.PI * 2);
    if (eraserActive) {
      previewCtx.strokeStyle = '#0284c7';
      previewCtx.setLineDash([4, 3]);
      previewCtx.lineWidth = 2;
    } else {
      previewCtx.strokeStyle = activeColor === '#facc15' ? '#ca8a04' : activeColor;
      previewCtx.lineWidth = 2;
    }
    previewCtx.stroke();
    previewCtx.restore();
  }
}

function applyQuickStamp(kind: string): void {
  if (quadEditorOpen || mediaStream !== null) {
    showToast('Hãy đóng chỉnh 4 góc / tắt Camera trước khi dán mẫu nhanh.');
    return;
  }
  if (activeMode !== 'draw') switchMode('draw');
  hideVictoryCard();
  hideShareBar();
  clearStaleLevelHash();
  cancelActiveCampaign();
  scanEpoch++;
  pushPaperSnapshot();
  activeLevelKey = null;
  currentLevelTitle = 'Bản vẽ tùy chỉnh';

  const msg = stampBlueprintOnPaper(paperCtx, kind, stampPlaceCount++);
  if (kind === 'car') setEntityPreference('auto');
  setPaperDirty(true);
  if (msg) showToast(msg);
}

stampButtons.forEach((btn) => {
  btn.addEventListener('click', (e) => {
    blurMouseClickedButton(btn, e);
    const kind = btn.dataset.stamp;
    if (kind) applyQuickStamp(kind);
  });
});

btnGridSnap.addEventListener('click', (e) => {
  blurMouseClickedButton(btnGridSnap, e);
  gridSnapEnabled = !gridSnapEnabled;
  btnGridSnap.classList.toggle('active', gridSnapEnabled);
  btnGridSnap.setAttribute('aria-pressed', String(gridSnapEnabled));
  renderPaperPreviewOverlay();
  showToast(gridSnapEnabled ? 'Đã bật Lưới chấm & hít lưới 20px.' : 'Đã tắt Lưới hít.');
});

btnTheaterMode.addEventListener('click', (e) => {
  blurMouseClickedButton(btnTheaterMode, e);
  setTheaterMode(!theaterModeActive);
});

// --- Hiệu chuẩn màu 1-chạm trên X-Ray (dùng TARGET_HUE_BY_ROLE & computeSampleHue từ app/brushes.ts) ---

btnCalibrateXray.addEventListener('click', (e) => {
  blurMouseClickedButton(btnCalibrateXray, e);
  if (quadEditorOpen || mediaStream !== null) {
    showToast('Chỉ hiệu chuẩn X-Ray khi đã đóng chỉnh 4 góc và tắt Camera.');
    return;
  }
  xrayCalibMode = !xrayCalibMode;
  if (xrayCalibMode) {
    xrayEnabled = true;
    ensureXrayDebugGrid(true);
    syncXrayUi();
    showToast('Chạm trực tiếp vào 1 nét mực bị sai màu trên khung giấy để hiệu chuẩn!');
  }
  syncCalibrationUi();
});

btnResetCalibration.addEventListener('click', (e) => {
  blurMouseClickedButton(btnResetCalibration, e);
  activeCalibration = null;
  xrayCalibMode = false;
  clearCalibrationProfile();
  syncCalibrationUi();
  runScanAndBuildGame('Màu mặc định', false, { saveAsDraft: false });
  showToast('Đã đặt lại cấu hình màu mực mặc định.');
});

btnCloseCalib.addEventListener('click', () => {
  xrayCalibMode = false;
  syncCalibrationUi();
});

calibRoleButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetRole = btn.dataset.calibRole;
    if (!targetRole || !pendingCalibSample) return;
    const targetHue = TARGET_HUE_BY_ROLE[targetRole];
    if (targetHue === undefined) return;

    const { r, g, b, bgR, bgG, bgB } = pendingCalibSample;
    const currentHue = computeSampleHue(r, g, b, bgR, bgG, bgB);
    let deltaHue = ((targetHue - currentHue + 540) % 360) - 180;
    deltaHue = Math.max(-35, Math.min(35, Math.round(deltaHue)));

    activeCalibration = {
      hueShiftDeg: deltaHue,
      wbGainR: 1,
      wbGainG: 1,
      wbGainB: 1,
      inkDeltaOffset: 0
    };
    saveCalibrationProfile(activeCalibration);
    xrayCalibMode = false;
    syncCalibrationUi();
    runScanAndBuildGame(`Hiệu chuẩn Hue ${deltaHue >= 0 ? '+' : ''}${deltaHue}°`, true, {
      saveAsDraft: false
    });
    showToast(`Đã hiệu chuẩn màu (dịch sắc độ ${deltaHue >= 0 ? '+' : ''}${deltaHue}°) & lưu tự động!`);
  });
});

paperCanvas.addEventListener('pointerdown', (e) => {
  // Nhánh Hiệu chuẩn 1-chạm trên X-Ray: lấy mẫu màu pixel vừa bấm thay vì vẽ
  if (xrayCalibMode && xrayEnabled && !quadEditorOpen && mediaStream === null) {
    const pt = canvasCoords(e, false);
    if (!pt) return;
    e.preventDefault();
    const px = Math.max(0, Math.min(paperCanvas.width - 1, Math.round(pt.x)));
    const py = Math.max(0, Math.min(paperCanvas.height - 1, Math.round(pt.y)));
    const sample = paperCtx.getImageData(px, py, 1, 1).data;
    // Lấy nền giấy sáng gần nhất quanh điểm chạm (bán kính 36px)
    const sx0 = Math.max(0, px - 36);
    const sy0 = Math.max(0, py - 36);
    const sw = Math.min(paperCanvas.width - sx0, 72);
    const sh = Math.min(paperCanvas.height - sy0, 72);
    const patch = paperCtx.getImageData(sx0, sy0, sw, sh).data;
    let bgR = 245;
    let bgG = 245;
    let bgB = 240;
    let maxL = -1;
    for (let i = 0; i < patch.length; i += 16) {
      const l = 0.299 * patch[i] + 0.587 * patch[i + 1] + 0.114 * patch[i + 2];
      if (l > maxL) {
        maxL = l;
        bgR = patch[i];
        bgG = patch[i + 1];
        bgB = patch[i + 2];
      }
    }
    // Kiểm tra điểm chạm phải thực sự có sắc độ màu (tránh chấm nhầm nền giấy trắng/mực đen làm lệch ±35° cả 8 màu!)
    const wbR = Math.min(255, (sample[0] / Math.max(36, bgR)) * 255);
    const wbG = Math.min(255, (sample[1] / Math.max(36, bgG)) * 255);
    const wbB = Math.min(255, (sample[2] / Math.max(36, bgB)) * 255);
    const wbMax = Math.max(wbR, wbG, wbB);
    const wbMin = Math.min(wbR, wbG, wbB);
    const wbChroma = wbMax - wbMin;
    const wbSat = wbMax > 0 ? wbChroma / wbMax : 0;
    if (wbChroma < 24 || wbSat < 0.16) {
      showToast('Hãy chấm đúng lên 1 nét mực CÓ MÀU (không phải nền giấy trắng hay nét đen).');
      return;
    }
    pendingCalibSample = { r: sample[0], g: sample[1], b: sample[2], bgR, bgG, bgB };
    xrayCalibBarEl.classList.remove('hidden');
    return;
  }

  if (activeMode !== 'draw' || quadEditorOpen) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (activePointerId !== null) return;
  const pt = canvasCoords(e, true);
  if (!pt) return;

  if (document.activeElement instanceof HTMLElement && document.activeElement !== paperCanvas) {
    document.activeElement.blur();
  }
  e.preventDefault();
  clearStaleLevelHash();
  activeLevelKey = null;
  currentLevelTitle = 'Bản vẽ tùy chỉnh';
  activePointerId = e.pointerId;
  drawStartPoint = pt;
  lastPoint = pt;
  hoverPaperPt = pt;
  paperCanvas.setPointerCapture(e.pointerId);

  const strokeColor = eraserActive ? PAPER_ERASER_COLOR : activeColor;
  if (activeTool === 'freehand') {
    pushPaperSnapshot();
    paperCtx.fillStyle = strokeColor;
    paperCtx.beginPath();
    paperCtx.arc(lastPoint.x, lastPoint.y, brushSize / 2, 0, Math.PI * 2);
    paperCtx.fill();
    setPaperDirty(true);
  } else {
    pendingStrokeSnapshot = capturePaperSnapshot();
    scanEpoch++;
    cancelActiveCampaign();
    clearChallengeGhost();
    renderPaperPreviewOverlay();
  }
});

paperCanvas.addEventListener('pointermove', (e) => {
  if (activeMode !== 'draw' || quadEditorOpen) return;
  const pt = canvasCoords(e, true);
  if (!pt) return;
  hoverPaperPt = pt;

  if (activePointerId !== e.pointerId || !lastPoint) {
    renderPaperPreviewOverlay();
    return;
  }

  const strokeColor = eraserActive ? PAPER_ERASER_COLOR : activeColor;
  if (activeTool === 'freehand') {
    paperCtx.strokeStyle = strokeColor;
    paperCtx.lineWidth = brushSize;
    paperCtx.lineCap = 'round';
    paperCtx.lineJoin = 'round';
    paperCtx.beginPath();
    paperCtx.moveTo(lastPoint.x, lastPoint.y);
    paperCtx.lineTo(pt.x, pt.y);
    paperCtx.stroke();
    lastPoint = pt;
    setPaperDirty(true);
    renderPaperPreviewOverlay();
  } else if (drawStartPoint) {
    const target = activeTool === 'line' ? snapLineEnd(drawStartPoint, pt, e.shiftKey) : pt;
    lastPoint = target;
    renderPaperPreviewOverlay();
  }
});

paperCanvas.addEventListener('pointerleave', () => {
  hoverPaperPt = null;
  if (activePointerId === null) renderPaperPreviewOverlay();
});

const finishPaperStroke = (e: PointerEvent) => {
  if (activePointerId !== e.pointerId) return;
  if (activeTool !== 'freehand' && drawStartPoint && lastPoint) {
    if (pendingStrokeSnapshot) {
      pushPaperSnapshot(pendingStrokeSnapshot);
      pendingStrokeSnapshot = null;
    }
    const strokeColor = eraserActive ? PAPER_ERASER_COLOR : activeColor;
    drawShapeOnContext(paperCtx, activeTool, drawStartPoint, lastPoint, strokeColor, brushSize, false);
    setPaperDirty(true);
  }
  activePointerId = null;
  drawStartPoint = null;
  lastPoint = null;
  pendingStrokeSnapshot = null;
  renderPaperPreviewOverlay();
};

paperCanvas.addEventListener('pointerup', finishPaperStroke);
paperCanvas.addEventListener('pointercancel', (e) => {
  if (activePointerId !== e.pointerId) return;
  cancelActiveStroke();
});
paperCanvas.addEventListener('lostpointercapture', (e) => {
  if (activePointerId !== e.pointerId) return;
  cancelActiveStroke();
});

// --- Kéo-thả ảnh (Drag & Drop) trực tiếp vào khung giấy A4 ---
function loadImageFile(file: File): void {
  if (!file.type.startsWith('image/')) {
    showToast('Vui lòng thả tệp hình ảnh (JPG, PNG, WebP).');
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    switchMode('upload');
    ingestRawPhoto(img, file.name);
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast(`Không đọc được ảnh "${file.name}". Hãy chọn ảnh JPG, PNG hoặc WebP.`);
  };
  img.src = url;
}

// Chặn thả ảnh lệch ra ngoài khung giấy làm trình duyệt mở tệp và mất bản vẽ
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
    e.preventDefault();
  }
});
window.addEventListener('drop', (e) => {
  if (!paperWrapEl.contains(e.target as Node | null)) {
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      e.preventDefault();
      loadImageFile(file);
    }
  }
});

paperWrapEl.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types || !Array.from(e.dataTransfer.types).includes('Files')) return;
  e.preventDefault();
  paperWrapEl.classList.add('drag-over');
  dropOverlayEl.classList.remove('hidden');
});

paperWrapEl.addEventListener('dragleave', (e) => {
  if (e.relatedTarget instanceof Node && paperWrapEl.contains(e.relatedTarget)) return;
  paperWrapEl.classList.remove('drag-over');
  dropOverlayEl.classList.add('hidden');
});

paperWrapEl.addEventListener('drop', (e) => {
  e.preventDefault();
  paperWrapEl.classList.remove('drag-over');
  dropOverlayEl.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file) loadImageFile(file);
});

// --- Tay cầm cảm ứng đa chạm ---
const activePadPointers = new Map<number, { btn: HTMLButtonElement; action: VirtualControlAction }>();
const coarseMediaQuery =
  typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;

function releaseAllPadButtons(): void {
  for (const entry of activePadPointers.values()) {
    entry.btn.classList.remove('pressed');
  }
  activePadPointers.clear();
  physicsWorld.setVirtualControl('left', false);
  physicsWorld.setVirtualControl('right', false);
  physicsWorld.setVirtualControl('jump', false);
  physicsWorld.setVirtualControl('nitro', false);
}

function syncTouchPadUi(): void {
  const isCoarse = coarseMediaQuery?.matches ?? false;
  const visible = touchPadMode === 'show' || (touchPadMode === 'auto' && isCoarse);
  touchGamepadEl.classList.toggle('force-show', touchPadMode === 'show');
  touchGamepadEl.classList.toggle('force-hide', touchPadMode === 'hide');
  gameWrapEl.classList.toggle('has-touch-pad', visible);
  btnTouchPad.classList.toggle('active', visible);
  btnTouchPad.setAttribute('aria-pressed', String(visible));
}

coarseMediaQuery?.addEventListener('change', () => syncTouchPadUi());

padButtons.forEach((btn) => {
  const action = btn.dataset.control as VirtualControlAction;
  if (!action) return;

  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (quadEditorOpen || isVictoryCardVisible()) return;
    e.preventDefault();
    e.stopPropagation();
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('pressed');
    activePadPointers.set(e.pointerId, { btn, action });
    physicsWorld.setVirtualControl(action, true);
  });

  const releasePad = (e: PointerEvent) => {
    const entry = activePadPointers.get(e.pointerId);
    if (!entry) return;
    activePadPointers.delete(e.pointerId);
    entry.btn.classList.remove('pressed');
    const stillHeld = Array.from(activePadPointers.values()).some((v) => v.action === entry.action);
    if (!stillHeld) {
      physicsWorld.setVirtualControl(entry.action, false);
    }
  };

  btn.addEventListener('pointerup', releasePad);
  btn.addEventListener('pointercancel', releasePad);
  btn.addEventListener('lostpointercapture', releasePad);
});

btnTouchPad.addEventListener('click', (e) => {
  blurMouseClickedButton(btnTouchPad, e);
  const isCoarse = coarseMediaQuery?.matches ?? false;
  const currentlyVisible = touchPadMode === 'show' || (touchPadMode === 'auto' && isCoarse);
  touchPadMode = currentlyVisible ? 'hide' : 'show';
  if (touchPadMode === 'hide') releaseAllPadButtons();
  syncTouchPadUi();
});

window.addEventListener('blur', () => {
  cancelActiveStroke();
  releaseAllPadButtons();
  draggingCornerIdx = null;
  hideQuadLoupe();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelActiveStroke();
    releaseAllPadButtons();
    draggingCornerIdx = null;
    hideQuadLoupe();
  }
});

// --- Kéo & tinh chỉnh 4 góc Homography + Kính lúp 2.5× ---
let draggingCornerIdx: number | null = null;

quadHandleEls.forEach((handle, idx) => {
  handle.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    draggingCornerIdx = idx;
    handle.setPointerCapture(e.pointerId);
    renderQuadLoupe(editableQuad[idx].x, editableQuad[idx].y);
  });

  handle.addEventListener('pointermove', (e) => {
    if (draggingCornerIdx !== idx) return;
    const rect = paperCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(
      0,
      Math.min(paperCanvas.width - 1, ((e.clientX - rect.left) / rect.width) * paperCanvas.width)
    );
    const y = Math.max(
      0,
      Math.min(paperCanvas.height - 1, ((e.clientY - rect.top) / rect.height) * paperCanvas.height)
    );
    editableQuad[idx] = { x, y };
    renderQuadEditorOverlay();
    renderQuadLoupe(x, y);
  });

  const endCornerDrag = () => {
    if (draggingCornerIdx !== idx) return;
    draggingCornerIdx = null;
    hideQuadLoupe();
  };
  handle.addEventListener('pointerup', endCornerDrag);
  handle.addEventListener('pointercancel', endCornerDrag);
  handle.addEventListener('lostpointercapture', endCornerDrag);

  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 2 : 8;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      applyWarpFromEditableQuad();
      return;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeQuadEditor(true);
      btnToggleQuad.focus();
      return;
    } else {
      return;
    }

    e.preventDefault();
    editableQuad[idx] = {
      x: Math.max(0, Math.min(paperCanvas.width - 1, editableQuad[idx].x + dx)),
      y: Math.max(0, Math.min(paperCanvas.height - 1, editableQuad[idx].y + dy))
    };
    renderQuadEditorOverlay();
    renderQuadLoupe(editableQuad[idx].x, editableQuad[idx].y);
  });

  handle.addEventListener('blur', () => hideQuadLoupe());
});

btnToggleQuad.addEventListener('click', () => {
  if (!hasRawPhoto) return;
  if (quadEditorOpen) {
    closeQuadEditor(true);
  } else {
    openQuadEditor();
  }
});

btnCancelQuad.addEventListener('click', () => {
  closeQuadEditor(true);
  homographyStatusEl.textContent = 'Đã hủy chỉnh 4 góc A4.';
  btnToggleQuad.focus();
});

btnResetQuad.addEventListener('click', () => {
  const padX = Math.round(paperCanvas.width * 0.08);
  const padY = Math.round(paperCanvas.height * 0.08);
  editableQuad = [
    { x: padX, y: padY },
    { x: paperCanvas.width - padX, y: padY },
    { x: paperCanvas.width - padX, y: paperCanvas.height - padY },
    { x: padX, y: paperCanvas.height - padY }
  ];
  renderQuadEditorOverlay();
  homographyStatusEl.textContent = 'Đã đặt lại 4 góc về khung chữ nhật chuẩn.';
});

btnAutoQuad.addEventListener('click', () => {
  if (!hasRawPhoto) return;
  const rawImg = rawSourceCtx.getImageData(0, 0, rawSourceCanvas.width, rawSourceCanvas.height);
  const det = detectPaperQuad(rawImg);
  lastQuadDetection = det;
  editableQuad = det.corners;
  renderQuadEditorOverlay();
  showToast(
    det.found
      ? `Đã tự tìm lại 4 góc A4 (độ tin cậy ${Math.round(det.confidence * 100)}%).`
      : 'Không thấy rõ viền bàn tối — Đã đặt 4 góc về toàn khung.'
  );
});

btnApplyWarp.addEventListener('click', () => applyWarpFromEditableQuad());

// --- Quản lý vòng đời Camera ---
function stopCamera(): void {
  cameraRequestId++;
  stopCameraQuadPreviewLoop(true);
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  cameraVideo.srcObject = null;
  cameraVideo.classList.add('hidden');
  cameraGuide.classList.add('hidden');
  btnStartCamera.textContent = 'Bật Camera';
  btnStartCamera.classList.remove('active');
  btnStartCamera.setAttribute('aria-pressed', 'false');
}

function switchMode(mode: 'draw' | 'camera' | 'upload'): void {
  cancelActiveStroke();
  if (quadEditorOpen) closeQuadEditor(true);
  if (xrayCalibMode) {
    xrayCalibMode = false;
    syncCalibrationUi();
  }
  activeMode = mode;

  tabButtons.forEach((btn) => {
    const isActive = btn.dataset.mode === mode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
    btn.setAttribute('tabindex', isActive ? '0' : '-1');
  });

  if (mode !== 'camera') stopCamera();

  if (liveArController.isRunning()) {
    if (mode === 'upload') {
      setLiveArEnabled(false);
    } else {
      const sec = (liveArController.getIntervalMs() / 1000).toFixed(1);
      liveArController.resetBaseline(
        mode === 'draw'
          ? paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height)
          : undefined
      );
      liveArTextEl.textContent =
        mode === 'camera'
          ? 'LIVE-AR • Hãy bật Camera để bắt đầu quét giấy'
          : `LIVE-AR Giấy ảo • Vẽ thêm cầu trực tiếp (${sec}s)`;
    }
  }

  btnTriggerUpload.classList.toggle('hidden', mode !== 'upload');
  btnStartCamera.classList.toggle('hidden', mode !== 'camera');
  btnCaptureFrame.classList.toggle('hidden', mode !== 'camera');
  syncQuadActionButtons();
  renderPaperPreviewOverlay();

  if (mode === 'draw') {
    inputPanelTitle.textContent = '1. Tờ giấy ảo (Vẽ trực tiếp rồi bấm Quét)';
  } else if (mode === 'camera') {
    inputPanelTitle.textContent = '1. Quét giấy A4 qua Camera (Homography + Live-AR)';
  } else {
    inputPanelTitle.textContent = '1. Tải hoặc kéo-thả ảnh giấy A4 (Tự nắn 3×3)';
  }
}

tabButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode as 'draw' | 'camera' | 'upload';
    switchMode(mode);
  });

  btn.addEventListener('keydown', (e) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabButtons.length - 1;
    else return;

    e.preventDefault();
    const nextBtn = tabButtons[nextIdx];
    nextBtn.focus();
    switchMode(nextBtn.dataset.mode as 'draw' | 'camera' | 'upload');
  });
});

btnStartCamera.addEventListener('click', async () => {
  if (mediaStream) {
    stopCamera();
    syncQuadActionButtons();
    showToast('Đã tắt camera.');
    return;
  }

  closeQuadEditor(true);
  stopCamera();
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    showToast(
      window.isSecureContext
        ? 'Trình duyệt không hỗ trợ Camera. Hãy tải hoặc kéo-thả ảnh giấy A4.'
        : 'Camera yêu cầu kết nối HTTPS hoặc localhost. Hãy dùng tab Tải ảnh A4.'
    );
    return;
  }

  const reqId = ++cameraRequestId;
  btnStartCamera.disabled = true;
  btnStartCamera.textContent = 'Đang mở...';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });

    btnStartCamera.disabled = false;
    if (reqId !== cameraRequestId || activeMode !== 'camera') {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    mediaStream = stream;
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        if (mediaStream === stream) {
          stopCamera();
          syncQuadActionButtons();
          showToast('Kết nối camera đã ngắt.');
        }
      });
    });

    cameraVideo.srcObject = stream;
    cameraVideo.classList.remove('hidden');
    cameraGuide.classList.remove('hidden');
    syncQuadActionButtons();
    btnStartCamera.textContent = 'Tắt Camera';
    btnStartCamera.classList.add('active');
    btnStartCamera.setAttribute('aria-pressed', 'true');

    await cameraVideo.play().catch(() => {});
    if (reqId !== cameraRequestId || activeMode !== 'camera') {
      stopCamera();
      return;
    }

    if (liveArController.isRunning()) {
      liveArController.resetBaseline();
      const sec = (liveArController.getIntervalMs() / 1000).toFixed(1);
      liveArTextEl.textContent = `LIVE-AR Camera • Quét cầu/thước mỗi ${sec}s`;
    } else {
      startCameraQuadPreviewLoop();
    }
    showToast('Camera đã bật — Đưa tờ giấy A4 vào khung rồi bấm "Chụp & Quét" hoặc bật Live-AR!');
  } catch (err) {
    btnStartCamera.disabled = false;
    btnStartCamera.textContent = 'Bật Camera';
    btnStartCamera.setAttribute('aria-pressed', 'false');
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      showToast('Bạn đã từ chối quyền Camera — Hãy cho phép trong cài đặt trình duyệt hoặc kéo-thả ảnh.');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      showToast('Không tìm thấy webcam/camera trên thiết bị. Hãy dùng tab Tải ảnh A4.');
    } else {
      showToast('Không mở được camera. Bạn có thể thử mẫu "Ảnh giấy A4 nghiêng" hoặc kéo-thả ảnh.');
    }
  }
});

btnCaptureFrame.addEventListener('click', (e) => {
  blurMouseClickedButton(btnCaptureFrame, e);
  if (!mediaStream || cameraVideo.videoWidth === 0) {
    showToast('Camera chưa sẵn sàng khung hình — Hãy đợi 1 giây hoặc bấm "Bật Camera"!');
    return;
  }
  const ok = drawVideoCoverToContext(
    cameraVideo,
    cameraScratchCtx,
    cameraScratchCanvas.width,
    cameraScratchCanvas.height
  );
  if (!ok) return;
  if (liveArController.isRunning()) setLiveArEnabled(false);
  stopCamera();
  ingestRawPhoto(cameraScratchCanvas, 'Ảnh chụp Camera');
});

  window.addEventListener('pagehide', () => {
    cancelActiveStroke();
    releaseAllPadButtons();
    stopCamera();
    liveArController.stop();
    cvWorkerClient.dispose();
    soundEngine.dispose();
  });

const unlockAudioOnce = () => {
  soundEngine.unlock();
};
window.addEventListener('pointerdown', unlockAudioOnce, { once: true, passive: true });
window.addEventListener('keydown', unlockAudioOnce, { once: true, passive: true });

btnTriggerUpload.addEventListener('click', () => fileUpload.click());

fileUpload.addEventListener('change', () => {
  const file = fileUpload.files?.[0];
  if (file) loadImageFile(file);
  fileUpload.value = '';
});

// --- Chia sẻ màn chơi qua URL + QR Code Offline thuần TS + Thẻ PNG ---
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback
  }
  try {
    inputShareUrl.focus();
    inputShareUrl.select();
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

async function openShareAndQrPanel(): Promise<void> {
  if (quadEditorOpen) {
    showToast('Hãy bấm "Nắn phẳng" hoặc "Hủy" trước khi chia sẻ màn chơi.');
    return;
  }
  if (theaterModeActive) setTheaterMode(false);
  const scan = paperDirty || !lastScanResult ? runScanAndBuildGame(undefined, false, { saveAsDraft: true }) : lastScanResult;
  // Nén 1 lần duy nhất vừa ngân sách QR (< 1.52 KB) để camera điện thoại quét 100%
  const qrEncoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
  const finalToken = qrEncoded.token;
  const cleanBase = window.location.href.split('#')[0].split('?')[0];
  const shareUrl = `${cleanBase}#level=${finalToken}`;
  const kbText = `${(finalToken.length / 1024).toFixed(2)} KB`;

  lastShareUrl = shareUrl;
  window.history.replaceState(null, '', `${window.location.pathname}#level=${finalToken}`);

  inputShareUrl.value = shareUrl;
  shareMetaEl.textContent = `${kbText} • ${qrEncoded.segmentCount} cạnh${scan.vehicle ? ' + Xe ghép' : ''}${qrEncoded.budgetCompressed ? ' • Nén QR' : ''}`;

  const qr = generateQrMatrix(shareUrl);
  if (qr) {
    // Khóa độ phân giải nguyên >= 2px/ô + Quiet Zone chuẩn ISO = 4 ô để điện thoại quét sắc nét 100%
    const quietZone = 4;
    const totalCells = qr.size + quietZone * 2;
    const scale = Math.max(2, Math.floor(320 / totalCells));
    const pixelDim = totalCells * scale;
    qrCanvas.width = pixelDim;
    qrCanvas.height = pixelDim;
    drawQrToCanvas(qr, qrCtx, 0, 0, pixelDim, quietZone);
    qrStatusEl.textContent = `QR v${qr.version} • Quét điện thoại`;
  } else {
    qrCanvas.width = 240;
    qrCanvas.height = 240;
    qrCtx.fillStyle = '#0f172a';
    qrCtx.fillRect(0, 0, qrCanvas.width, qrCanvas.height);
    qrStatusEl.textContent = 'URL quá dài cho QR';
  }

  shareBarEl.classList.remove('hidden');
  shareBarEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const copied = await copyTextToClipboard(shareUrl);
  showToast(
    copied
      ? `Đã sao chép link & tạo mã QR offline (${kbText})!`
      : `Đã tạo link & mã QR (${kbText}) — Nhấn "Sao chép link" ở thanh trên.`
  );
}

btnShareLevel.addEventListener('click', (e) => {
  blurMouseClickedButton(btnShareLevel, e);
  void openShareAndQrPanel();
});

btnCopyShare.addEventListener('click', async () => {
  if (!inputShareUrl.value) return;
  const copied = await copyTextToClipboard(inputShareUrl.value);
  showToast(copied ? 'Đã sao chép đường dẫn vào clipboard!' : 'Hãy bôi đen ô URL và nhấn Ctrl+C.');
});

btnDownloadCard.addEventListener('click', () => {
  if (!lastShareUrl) return;
  const card = renderLevelShareCard(paperCanvas, lastShareUrl, currentLevelTitle);
  triggerCanvasPngDownload(card, 'inkalive_level_qr_card.png');
  showToast('Đã tải thẻ màn chơi kèm mã QR (PNG)!');
});

btnSaveFromShare.addEventListener('click', () => {
  saveCurrentToVault(currentLevelTitle);
  setLibraryTab('vault');
});

btnCloseShare.addEventListener('click', () => {
  hideShareBar();
  btnShareLevel.focus();
});

btnPrintA4.addEventListener('click', (e) => {
  blurMouseClickedButton(btnPrintA4, e);
  const sheet = renderPrintableA4Template();
  triggerCanvasPngDownload(sheet, 'inkalive_mau_giay_A4_in.png');
  showToast('Đã tải tờ mẫu A4 9 màu chuẩn quét (1800×1200 PNG) sẵn sàng in!');
});

// --- Victory Card Actions ---
btnVictoryReplay.addEventListener('click', (e) => {
  blurMouseClickedButton(btnVictoryReplay, e);
  hideVictoryCard();
  physicsWorld.respawnPlayer(true);
});

btnVictoryNext.addEventListener('click', (e) => {
  blurMouseClickedButton(btnVictoryNext, e);
  hideVictoryCard();
  if (campaignCtrl.isCampaignActive()) {
    const nextIdx = campaignCtrl.advanceToNext();
    if (nextIdx !== null) {
      loadSampleByIndex(nextIdx, true);
      return;
    }
  }
  loadSampleByIndex(currentSampleIndex + 1, true);
});

btnStartCampaign.addEventListener('click', (e) => {
  blurMouseClickedButton(btnStartCampaign, e);
  if (campaignCtrl.isCampaignActive()) {
    campaignCtrl.cancelCampaign();
    syncCampaignUi();
    showToast('Đã thoát chế độ Chiến dịch.');
    return;
  }
  const firstIdx = campaignCtrl.startCampaign();
  loadSampleByIndex(firstIdx, true);
  syncCampaignUi();
  showToast(`Bắt đầu Chiến dịch ${SAMPLE_SHEETS.length} màn — Chạy nhanh & ít chạm bẫy để giành Huy chương VÀNG!`);
});

btnGhostToggle.addEventListener('click', (e) => {
  blurMouseClickedButton(btnGhostToggle, e);
  const visible = campaignCtrl.toggleGhostVisible();
  physicsWorld.setGhostEnabled(visible);
  btnGhostToggle.classList.toggle('active', visible);
  btnGhostToggle.setAttribute('aria-pressed', String(visible));
  showToast(visible ? 'Đã bật bóng ma Ghost đua song song.' : 'Đã ẩn bóng ma Ghost.');
});

btnCopyGhostShare.addEventListener('click', async () => {
  const mode = physicsWorld.getActiveEntityType();
  const rec = getRecordForMode(currentLevelId, mode);
  if (!rec || rec.bestSec === null || rec.bestGhost.length < 2) {
    showToast('Hãy hoàn thành màn chơi này ít nhất 1 lần (không thả bi) để có Ghost chia sẻ!');
    return;
  }
  const ghostToken = campaignCtrl.createChallengeToken(mode, rec.bestSec, rec.stars, rec.bestGhost);
  if (!ghostToken) {
    showToast('Không thể nén dữ liệu Ghost hiện tại.');
    return;
  }
  const scan = paperDirty || !lastScanResult ? runScanAndBuildGame(undefined, false, { saveAsDraft: true }) : lastScanResult;
  const lvlEncoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
  const cleanBase = window.location.href.split('#')[0].split('?')[0];
  const challengeUrl = `${cleanBase}#level=${lvlEncoded.token}&ghost=${ghostToken}`;
  inputShareUrl.value = challengeUrl;
  lastShareUrl = challengeUrl;
  window.history.replaceState(null, '', `${window.location.pathname}#level=${lvlEncoded.token}&ghost=${ghostToken}`);
  const copied = await copyTextToClipboard(challengeUrl);
  showToast(
    copied
      ? `Đã sao chép Link + Ghost Challenge (${formatBestSec(rec.bestSec, 2)})!`
      : `Mã Ghost (${ghostToken.length} ký tự) đã sẵn sàng trong ô chia sẻ.`
  );
});

btnImportGhost.addEventListener('click', () => {
  const raw = window.prompt('Dán mã Ghost đối thủ (bắt đầu bằng G1_...):');
  if (!raw) return;
  const ok = campaignCtrl.loadChallengeToken(raw.trim(), 'VS');
  if (!ok) {
    showToast('Mã Ghost không hợp lệ hoặc bị hỏng.');
    return;
  }
  const ch = campaignCtrl.getActiveChallenge()!;
  physicsWorld.setChallengeGhost({
    label: `VS ${formatBestSec(ch.timeSec, 1)}`,
    timeSec: ch.timeSec,
    frames: ch.frames
  });
  physicsWorld.setGhostEnabled(true);
  btnGhostToggle.classList.add('active');
  btnGhostToggle.setAttribute('aria-pressed', 'true');
  showToast(`Đã nạp Ghost đối thủ (${formatBestSec(ch.timeSec, 2)}) — Nhấn R để đua ngay!`);
});

btnVictoryShare.addEventListener('click', (e) => {
  blurMouseClickedButton(btnVictoryShare, e);
  hideVictoryCard();
  void openShareAndQrPanel();
});

btnVictoryClose.addEventListener('click', (e) => {
  blurMouseClickedButton(btnVictoryClose, e);
  hideVictoryCard(true);
});

function tryLoadLevelFromLocation(isInitialBoot: boolean): boolean {
  const token = extractLevelTokenFromLocation(window.location.hash, window.location.search);
  if (!token) return false;

  const ok = loadLevelFromTokenString(token, 'Màn chơi chia sẻ', isInitialBoot);
  if (!ok) {
    showToast(
      isInitialBoot
        ? 'Link màn chơi không hợp lệ hoặc bị cắt cụt. Đã nạp màn mẫu mặc định.'
        : 'Link màn chơi trong URL không hợp lệ hoặc bị cắt cụt.'
    );
    return false;
  }

  const ghostToken = extractGhostTokenFromLocation(window.location.hash, window.location.search);
  if (ghostToken && campaignCtrl.loadChallengeToken(ghostToken, 'VS')) {
    const ch = campaignCtrl.getActiveChallenge()!;
    physicsWorld.setChallengeGhost({
      label: `VS ${formatBestSec(ch.timeSec, 1)}`,
      timeSec: ch.timeSec,
      frames: ch.frames
    });
    showToast(`Đã mở màn chia sẻ kèm Ghost Challenge (${formatBestSec(ch.timeSec, 2)})!`);
  } else {
    campaignCtrl.clearChallenge();
    physicsWorld.setChallengeGhost(null);
    showToast('Đã mở màn chơi chia sẻ thành công!');
  }

  homographyStatusEl.textContent =
    'Đã mở màn chơi từ đường dẫn / mã QR — Chơi ngay hoặc vẽ thêm nét mới bên trên!';
  return true;
}

window.addEventListener('hashchange', () => {
  tryLoadLevelFromLocation(false);
});

function toggleEraser(): void {
  eraserActive = !eraserActive;
  if (!eraserActive) activeColor = lastBrushColor;
  syncPaletteUi();
}

// --- Phím tắt toàn Studio ---
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (quadEditorOpen) {
      closeQuadEditor(true);
      btnToggleQuad.focus();
    } else if (xrayCalibMode) {
      xrayCalibMode = false;
      syncCalibrationUi();
    } else if (isVictoryCardVisible()) {
      hideVictoryCard(true);
    } else if (theaterModeActive) {
      setTheaterMode(false);
    } else if (!shareBarEl.classList.contains('hidden')) {
      hideShareBar();
      btnShareLevel.focus();
    }
    return;
  }

  // Focus trap gọn trong Victory Card dialog khi đang mở
  if (e.key === 'Tab' && isVictoryCardVisible()) {
    const focusables = [btnVictoryReplay, btnVictoryNext, btnVictoryShare, btnVictoryClose];
    const idx = focusables.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();
    const nextIdx = e.shiftKey
      ? (idx <= 0 ? focusables.length - 1 : idx - 1)
      : (idx + 1) % focusables.length;
    focusables[nextIdx].focus();
    return;
  }

  const target = e.target as HTMLElement | null;
  if (
    target &&
    typeof target.closest === 'function' &&
    target.closest('input, textarea, select, [contenteditable="true"]')
  ) {
    return;
  }

  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault();
      performUndo();
      return;
    }
    if ((k === 'z' && e.shiftKey) || k === 'y') {
      e.preventDefault();
      performRedo();
      return;
    }
  }

  if (e.ctrlKey || e.metaKey || e.altKey || quadEditorOpen || e.repeat) return;

  const lower = e.key.toLowerCase();
  if (lower === 'r') {
    hideVictoryCard();
    physicsWorld.respawnPlayer(true);
    return;
  }
  if (lower === 'm') {
    const muted = soundEngine.toggleMute();
    syncSoundUi();
    showToast(muted ? 'Đã tắt âm thanh.' : 'Đã bật hiệu ứng âm thanh.');
    return;
  }
  if (lower === 'f') {
    setTheaterMode(!theaterModeActive);
    return;
  }

  if (isVictoryCardVisible()) return;

  if (e.key >= '1' && e.key <= '9') {
    if (activeMode !== 'draw' || activePointerId !== null) return;
    selectBrushByIndex(Number(e.key) - 1);
    return;
  }

  if (lower === 'e') {
    if (activeMode !== 'draw' || activePointerId !== null) return;
    toggleEraser();
  }
});

// --- Sự kiện nút công cụ & cấu hình ---
toolChipButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const tool = btn.dataset.tool as DrawTool;
    if (tool) setDrawTool(tool);
  });
});

btnUndo.addEventListener('click', () => performUndo());
btnRedo.addEventListener('click', () => performRedo());

btnSoundToggle.addEventListener('click', (e) => {
  blurMouseClickedButton(btnSoundToggle, e);
  const muted = soundEngine.toggleMute();
  syncSoundUi();
  showToast(muted ? 'Đã tắt âm thanh.' : 'Đã bật hiệu ứng âm thanh.');
});

btnXrayQuick.addEventListener('click', (e) => {
  blurMouseClickedButton(btnXrayQuick, e);
  if (quadEditorOpen || mediaStream !== null) {
    showToast('Chỉ xem X-Ray khi đã đóng chỉnh 4 góc và tắt Camera.');
    return;
  }
  xrayEnabled = !xrayEnabled;
  if (xrayEnabled) ensureXrayDebugGrid();
  syncXrayUi();
});

chkXrayOverlay.addEventListener('change', () => {
  if (quadEditorOpen || mediaStream !== null) {
    chkXrayOverlay.checked = xrayEnabled;
    return;
  }
  xrayEnabled = chkXrayOverlay.checked;
  if (xrayEnabled) ensureXrayDebugGrid();
  syncXrayUi();
});

btnEraser.addEventListener('click', () => toggleEraser());

btnClearPaper.addEventListener('click', (e) => {
  blurMouseClickedButton(btnClearPaper, e);
  cancelActiveStroke();
  closeQuadEditor(false);
  hideShareBar();
  hideVictoryCard();
  clearStaleLevelHash();
  clearChallengeGhost();
  cancelActiveCampaign();
  scanEpoch++;
  if (activeMode !== 'draw') switchMode('draw');
  pushPaperSnapshot();
  hasRawPhoto = false;
  activeLevelKey = null;
  currentLevelTitle = 'Bản vẽ tùy chỉnh';
  lastQuadDetection = null;
  lastScanResult = null;
  syncQuadActionButtons();
  clearPaperToWhite();
  setPaperDirty(true);
  homographyStatusEl.textContent = 'Đã xóa sạch tờ giấy. Vẽ bản đồ mới rồi nhấn Quét & Chơi.';
  showToast('Đã xóa sạch tờ giấy (Ctrl+Z để khôi phục).');
});

btnModeAuto.addEventListener('click', (e) => {
  blurMouseClickedButton(btnModeAuto, e);
  if (quadEditorOpen) {
    showToast('Hãy bấm "Nắn phẳng" hoặc "Hủy" trước khi đổi chế độ.');
    return;
  }
  setEntityPreference('auto');
  runScanAndBuildGame(undefined, true, { saveAsDraft: false });
});

btnModeBall.addEventListener('click', (e) => {
  blurMouseClickedButton(btnModeBall, e);
  if (quadEditorOpen) {
    showToast('Hãy bấm "Nắn phẳng" hoặc "Hủy" trước khi đổi chế độ.');
    return;
  }
  setEntityPreference('ball');
  runScanAndBuildGame(undefined, true, { saveAsDraft: false });
});

btnLiveAr.addEventListener('click', (e) => {
  blurMouseClickedButton(btnLiveAr, e);
  setLiveArEnabled(!liveArController.isRunning());
});

btnScanPlay.addEventListener('click', (e) => {
  blurMouseClickedButton(btnScanPlay, e);
  if (quadEditorOpen) {
    applyWarpFromEditableQuad();
    return;
  }
  if (activeMode === 'camera') {
    if (mediaStream) {
      btnCaptureFrame.click();
      return;
    }
    if (!hasRawPhoto) {
      showToast('Hãy bấm "Bật Camera" để chụp tờ giấy A4 trước khi quét.');
      btnStartCamera.focus();
      return;
    }
  }
  clearStaleLevelHash();
  if (activeLevelKey === null) {
    currentLevelTitle = 'Bản vẽ tùy chỉnh';
  }
  runScanAndBuildGame(undefined, true, { saveAsDraft: activeLevelKey === null });
  showToast('Đã chuyển nét vẽ thành màn chơi vật lý!');
});

btnRespawn.addEventListener('click', (e) => {
  blurMouseClickedButton(btnRespawn, e);
  hideVictoryCard();
  physicsWorld.respawnPlayer(true);
});

function scheduleCvSliderRescan(): void {
  if (quadEditorOpen) return;
  setPaperDirty(true);
  if (cvRescanTimer !== null) window.clearTimeout(cvRescanTimer);
  cvRescanTimer = window.setTimeout(() => {
    cvRescanTimer = null;
    if (!quadEditorOpen && mediaStream === null) {
      runScanAndBuildGame('Tinh chỉnh CV', false, { saveAsDraft: false });
    }
  }, 160);
}

inputBrush.addEventListener('input', () => {
  brushSize = Number(inputBrush.value);
  labelBrush.textContent = `${brushSize} px`;
});

inputThreshold.addEventListener('input', () => {
  labelThreshold.textContent = inputThreshold.value;
  scheduleCvSliderRescan();
});

inputEpsilon.addEventListener('input', () => {
  labelEpsilon.textContent = Number(inputEpsilon.value).toFixed(1);
  scheduleCvSliderRescan();
});

inputArInterval.addEventListener('input', () => {
  const ms = Number(inputArInterval.value);
  const sec = (ms / 1000).toFixed(1);
  labelArInterval.textContent = `${sec} s`;
  labelLiveArBtn.textContent = `Live-AR (${sec}s)`;
  liveArController.setIntervalMs(ms);
  if (liveArController.isRunning()) {
    liveArTextEl.textContent =
      activeMode === 'camera' && mediaStream
        ? `LIVE-AR Camera • Chu kỳ ${sec}s`
        : `LIVE-AR Giấy ảo • Chu kỳ ${sec}s`;
  }
});

chkDebugColliders.addEventListener('change', () => {
  physicsWorld.setShowDebugColliders(chkDebugColliders.checked);
});

inputTilt.addEventListener('input', () => {
  const deg = Number(inputTilt.value);
  labelTilt.textContent = `${deg}°`;
  physicsWorld.setTiltAngle(deg);
});

btnTiltSensor.addEventListener('click', async (e) => {
  blurMouseClickedButton(btnTiltSensor, e);
  if (tiltSensorEnabled) {
    tiltSensorEnabled = false;
    btnTiltSensor.classList.remove('active');
    btnTiltSensor.setAttribute('aria-pressed', 'false');
    inputTilt.value = '0';
    labelTilt.textContent = '0°';
    physicsWorld.setTiltAngle(0);
    showToast('Đã tắt cảm biến nghiêng và đưa trọng lực về 0°.');
    return;
  }
  const DevOrient = DeviceOrientationEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };
  if (typeof DevOrient?.requestPermission === 'function') {
    try {
      const perm = await DevOrient.requestPermission();
      if (perm !== 'granted') {
        showToast('Trình duyệt từ chối quyền cảm biến nghiêng.');
        return;
      }
    } catch {
      showToast('Không thể xin quyền cảm biến nghiêng.');
      return;
    }
  }
  tiltSensorEnabled = true;
  btnTiltSensor.classList.add('active');
  btnTiltSensor.setAttribute('aria-pressed', 'true');
  showToast('Đã bật cảm biến nghiêng (hoạt động trên điện thoại/tablet).');
});

window.addEventListener('deviceorientation', (e) => {
  if (!tiltSensorEnabled) return;
  const orientAngle =
    typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : 0;
  let rawDeg: number | null = e.gamma;
  if (orientAngle === 90) rawDeg = e.beta;
  else if (orientAngle === 270 || orientAngle === -90) rawDeg = e.beta !== null ? -e.beta : null;
  if (rawDeg === null) return;

  const clamped = Math.max(-45, Math.min(45, Math.round(rawDeg)));
  inputTilt.value = String(clamped);
  labelTilt.textContent = `${clamped}°`;
  physicsWorld.setTiltAngle(clamped);
});

// Khởi chạy ứng dụng v6 Studio Pro (Web Worker CV + 9 Màu + 12 Màn Chiến Dịch)
initPalette();
syncSoundUi();
syncCalibrationUi();
syncHistoryButtons();
syncTouchPadUi();
syncMobileQuickBarVisibility();
syncQuadActionButtons();
syncCampaignUi();
renderSampleList();
renderVaultList();
syncRestoreDraftButton();
setEntityPreference('auto');

if (!tryLoadLevelFromLocation(true)) {
  SAMPLE_SHEETS[0].draw(paperCtx, paperCanvas.width, paperCanvas.height);
  runScanAndBuildGame(undefined, false, {
    customLevelKey: SAMPLE_SHEETS[0].id,
    saveAsDraft: false
  });
}
