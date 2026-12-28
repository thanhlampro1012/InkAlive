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
  drawVideoCoverToContext
} from './app/cameraController';
import { CampaignController } from './app/campaignController';
import { CLIP_MAX_MS, clipFileName, ClipRecorder, exportScorecardPng, scorecardFileName } from './app/clipRecorder';
import { gradeRun } from './app/gradeSheet';
import { renderSampleSheetsList, renderVaultItemsList } from './app/libraryController';
import { QuadEditorController } from './app/quadEditorController';
import {
  clearCalibrationProfile,
  exportVaultPackJson,
  getBestScore,
  getLevelRecord,
  hashLevelKey,
  hydrateVaultFromIndexedDb,
  importVaultPackJson,
  listVaultLevels,
  loadCalibrationProfile,
  loadDraftToken,
  MAX_VAULT_ITEMS,
  recordLevelCompletion,
  saveBestScore,
  saveCalibrationProfile,
  saveDraftToken,
  saveVaultLevel
} from './game/vaultStore';
import { decodeLevelFromToken, encodeLevelToToken } from './share/levelCodec';
import { buildDrawingLink, cleanName, readDrawingLink, withoutDrawing } from './share/drawingLink';
import { decodePicture, encodePicture, paintToken } from './share/pictureCodec';
import { splitInk } from './game/inkScene';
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
  detectPaperQuad,
  smoothQuadCorners,
  warpPerspectiveImageData,
  type QuadCorners
} from './vision/homography';
import {
  scanPaperImage,
  type ColorCalibrationProfile,
  type InkScanResult
} from './vision/inkPipeline';
import { LiveArController } from './vision/liveArController';
import { fillPaperBase, drawSampleByHand, SAMPLE_SHEETS } from './vision/sampleSheets';
import { renderXrayOverlay } from './vision/xrayRenderer';

interface PaperSnapshot {
  image: ImageData;
  hasRawPhoto: boolean;
  rawSourceId: number;
}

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

const cvSummaryInline = document.getElementById('cv-summary-inline') as HTMLElement;
const gameBannerEl = document.getElementById('game-banner') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;
const toastTextEl = document.getElementById('toast-text') as HTMLElement;
const toastActionBtn = document.getElementById('toast-action') as HTMLButtonElement;
const levelTitleEl = document.getElementById('level-title') as HTMLElement;
const sheetEl = document.getElementById('sheet') as HTMLElement;
const notebookEl = document.getElementById('notebook') as HTMLElement;
const btnOpenBook = document.getElementById('btn-open-book') as HTMLButtonElement;
const btnEdit = document.getElementById('btn-edit') as HTMLButtonElement;
const btnRecord = document.getElementById('btn-record') as HTMLButtonElement;
const recordingPillEl = document.getElementById('recording-pill') as HTMLElement;
const btnLiveCamera = document.getElementById('btn-live-camera') as HTMLButtonElement;
const entityBadgeEl = document.getElementById('entity-badge') as HTMLElement;
const bestRecordBadge = document.getElementById('best-record-badge') as HTMLElement;
const entityHintEl = document.getElementById('entity-hint') as HTMLElement;
const keyHintsEl = document.getElementById('key-hints') as HTMLElement;

const liveArPillEl = document.getElementById('live-ar-pill') as HTMLElement;
const liveArTextEl = document.getElementById('live-ar-text') as HTMLElement;
const dirtyDotEl = document.getElementById('dirty-dot') as HTMLElement;

const shareBarEl = document.getElementById('share-bar') as HTMLElement;
const shareMetaEl = document.getElementById('share-meta') as HTMLElement;
const inputShareUrl = document.getElementById('input-share-url') as HTMLInputElement;
const inputShareName = document.getElementById('input-share-name') as HTMLInputElement;
const shareNameRowEl = document.getElementById('share-name-row') as HTMLElement;
let shareDrawing: { page?: string; token?: string } = {};
const qrCanvas = document.getElementById('qr-canvas') as HTMLCanvasElement;
const qrCtx = qrCanvas.getContext('2d')!;
const qrStatusEl = document.getElementById('qr-status') as HTMLElement;
const btnShareLevel = document.getElementById('btn-share-level') as HTMLButtonElement;
const btnCopyShare = document.getElementById('btn-copy-share') as HTMLButtonElement;
const btnSendShare = document.getElementById('btn-send-share') as HTMLButtonElement;
const btnDownloadCard = document.getElementById('btn-download-card') as HTMLButtonElement;
const btnSaveFromShare = document.getElementById('btn-save-from-share') as HTMLButtonElement;
const btnCopyGhostShare = document.getElementById('btn-copy-ghost-share') as HTMLButtonElement;
const btnImportGhost = document.getElementById('btn-import-ghost') as HTMLButtonElement;
const btnCloseShare = document.getElementById('btn-close-share') as HTMLButtonElement;
const ghostImportRowEl = document.getElementById('ghost-import-row') as HTMLElement;
const inputGhostToken = document.getElementById('input-ghost-token') as HTMLInputElement;
const btnApplyGhost = document.getElementById('btn-apply-ghost') as HTMLButtonElement;
const btnClearGhost = document.getElementById('btn-clear-ghost') as HTMLButtonElement;
const btnCloseGhostImport = document.getElementById('btn-close-ghost-import') as HTMLButtonElement;
const btnStartCampaign = document.getElementById('btn-start-campaign') as HTMLButtonElement;
const labelCampaignBtn = document.getElementById('label-campaign-btn') as HTMLElement;
const campaignBadgeEl = document.getElementById('campaign-badge') as HTMLElement;
const btnGhostToggle = document.getElementById('btn-ghost-toggle') as HTMLButtonElement;

const victoryCardEl = document.getElementById('victory-card') as HTMLElement;
const victoryStarsEl = document.getElementById('victory-stars') as HTMLElement;
const victoryScoreEl = document.getElementById('victory-score') as HTMLElement;
const victoryCommentEl = document.getElementById('victory-comment') as HTMLElement;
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
const toolChipButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-chip[data-tool]'));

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

// Nét vừa vẽ thêm trong lúc chạy, hiện ngay trên sân trong khi chờ máy đọc lại tờ giấy
const liveInkCanvas = document.createElement('canvas');
liveInkCanvas.width = paperCanvas.width;
liveInkCanvas.height = paperCanvas.height;
const liveInkCtx = liveInkCanvas.getContext('2d')!;

const paletteButtons = new Map<string, HTMLButtonElement>();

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
let liveArCameraInFlight = false;
let quadEditorOpen = false;
let lastScanResult: InkScanResult | null = null;
let lastShareUrl = '';
let scanEpoch = 0;
let currentSampleIndex = 0;
let activeLevelKey: string | null = SAMPLE_SHEETS[0].id;
let currentLevelId = hashLevelKey(SAMPLE_SHEETS[0].id);
let currentLevelTitle = SAMPLE_SHEETS[0].name;
const MY_DRAWING = 'Bản vẽ của tôi';
const GIFT_DRAWING = 'Có người gửi bạn';
let stage: 'draw' | 'play' = 'draw';
let liveStrokeSeq = 0;
let liveScanInFlight = false;
let liveCameraNeedsSpawn = false;

function formatBestSec(sec: number | null, digits = 1): string {
  return sec === null ? 'chưa có' : `${sec.toFixed(digits).replace('.', ',')} giây`;
}

function setLevelTitle(title: string): void {
  currentLevelTitle = title;
  levelTitleEl.textContent = title;
  queueMicrotask(syncCurrentPage);
}

/** Viền đỏ quanh trang đang mở trong quyển vở. */
function syncCurrentPage(): void {
  document.querySelectorAll<HTMLElement>('.page-item[data-key]').forEach((el) => {
    if (el.dataset.key === activeLevelKey) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
  });
}

// --- Hai trạng thái của tờ giấy: đang vẽ và đang sống ---
function setStage(next: 'draw' | 'play'): void {
  if (next === 'draw') {
    if (liveArController.isRunning()) setLiveArEnabled(false);
    if (theaterModeActive) setTheaterMode(false);
    hideVictoryCard();
    releaseAllPadButtons();
    clipRecorder.stop();
  }
  stage = next;
  document.body.dataset.stage = next;
  physicsWorld.setRunning(next === 'play');
  syncSheetTilt();
  if (next === 'play') {
    syncRenderScale();
    gameCanvas.focus({ preventScroll: true });
  }
}

/** Đánh thức bản vẽ vừa đọc xong. Tờ giấy trắng thì chưa có gì để sống dậy. */
function wakeDrawing(): boolean {
  if (!lastScanResult || lastScanResult.segments.length === 0) {
    setStage('draw');
    showToast('Tờ giấy còn trắng. Vẽ cho Mực một đường để đứng đã nhé.');
    return false;
  }
  setStage('play');
  if (homographyStatusEl.textContent?.includes('Cho chạy')) homographyStatusEl.textContent = '';
  physicsWorld.respawnPlayer(true);
  physicsWorld.wake();
  return true;
}

function syncSheetTilt(): void {
  const deg = stage === 'play' ? Number(inputTilt.value) : 0;
  sheetEl.style.setProperty('--tilt', `${(deg * 0.13).toFixed(2)}deg`);
}

function syncRenderScale(): void {
  if (gameCanvas.clientWidth > 0) {
    physicsWorld.setDisplayWidth(gameCanvas.clientWidth);
    physicsWorld.setRenderScale((gameCanvas.clientWidth * (window.devicePixelRatio || 1)) / 900);
  }
}

function setBookOpen(open: boolean): void {
  document.body.classList.toggle('book-open', open);
  btnOpenBook.setAttribute('aria-expanded', String(open));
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
  }, 1100);
}

function hideShareBar(): void {
  shareBarEl.classList.add('hidden');
  ghostImportRowEl.classList.add('hidden');
}

function getModeRecordKey(baseLevelId: string, mode: 'ball' | 'vehicle'): string {
  return `${baseLevelId}:${mode}`;
}

function getRecordForMode(baseLevelId: string, mode: 'ball' | 'vehicle') {
  return getLevelRecord(getModeRecordKey(baseLevelId, mode)) ?? getLevelRecord(baseLevelId);
}

function getScoreForMode(baseLevelId: string, mode: 'ball' | 'vehicle'): number | null {
  return getBestScore(getModeRecordKey(baseLevelId, mode));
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
  const clean = withoutDrawing(window.location.href);
  if (clean !== null) window.history.replaceState(null, '', clean);
}

function syncChallengeGhostUi(): void {
  btnClearGhost.classList.toggle('hidden', campaignCtrl.getActiveChallenge() === null);
}

function clearChallengeGhost(): void {
  if (campaignCtrl.getActiveChallenge()) {
    campaignCtrl.clearChallenge();
    physicsWorld.setChallengeGhost(null);
  }
  syncChallengeGhostUi();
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
  labelSound.textContent = muted ? 'Đang tắt tiếng' : 'Âm thanh';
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

function syncHistoryButtons(): void {
  const canUndo = paperHistory.canUndo();
  const canRedo = paperHistory.canRedo();
  btnUndo.disabled = !canUndo;
  btnRedo.disabled = !canRedo;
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
  if (!liveArController.isRunning()) setStage('draw');
  const current = capturePaperSnapshot();
  const prev = paperHistory.undo(current);
  if (!prev) return;
  paperCtx.putImageData(prev.image, 0, 0);
  hasRawPhoto = prev.hasRawPhoto && prev.rawSourceId === currentRawSourceId;
  activeLevelKey = null;
  setLevelTitle(MY_DRAWING);
  scanEpoch++;
  cancelActiveCampaign();
  syncQuadActionButtons();
  setPaperDirty(true);
  syncHistoryButtons();
  syncLivePaper();
}

function performRedo(): void {
  cancelActiveStroke();
  if (!paperHistory.canRedo() || quadEditorOpen || mediaStream !== null) return;
  if (!liveArController.isRunning()) setStage('draw');
  const current = capturePaperSnapshot();
  const next = paperHistory.redo(current);
  if (!next) return;
  paperCtx.putImageData(next.image, 0, 0);
  hasRawPhoto = next.hasRawPhoto && next.rawSourceId === currentRawSourceId;
  activeLevelKey = null;
  setLevelTitle(MY_DRAWING);
  scanEpoch++;
  cancelActiveCampaign();
  syncQuadActionButtons();
  setPaperDirty(true);
  syncHistoryButtons();
  syncLivePaper();
}

function syncBestRecordUi(): void {
  const activeType = physicsWorld.getActiveEntityType();
  const rec = getRecordForMode(currentLevelId, activeType);
  if (rec) {
    bestRecordBadge.textContent =
      rec.bestSec !== null ? `nhanh nhất ${formatBestSec(rec.bestSec, 1)}` : 'đã tới đích';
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
    labelCampaignBtn.textContent = `Dừng chơi liền (trang ${st.currentIndex + 1})`;
    physicsWorld.setCampaignHud({
      levelIndex: st.currentIndex,
      totalLevels: SAMPLE_SHEETS.length,
      elapsedTotalSec: st.accumulatedSec,
      starsEarned: st.accumulatedStars
    });
  } else {
    labelCampaignBtn.textContent = `Chơi liền ${SAMPLE_SHEETS.length} trang`;
    physicsWorld.setCampaignHud(null);
  }
  if (rec) {
    campaignBadgeEl.textContent = `Lần tốt nhất: ${formatBestSec(rec.bestTotalSec, 1)}, xếp loại ${campaignCtrl.formatMedalLabel(rec.medal)}`;
    campaignBadgeEl.classList.remove('hidden');
  } else {
    campaignBadgeEl.classList.add('hidden');
  }
}

function describeRun(summary: WinRunSummary, bestSec: number | null): string {
  const parts = [formatBestSec(summary.elapsedSec, 1)];
  if (summary.starsTotal > 0) {
    parts.push(
      summary.starsCollected === 0
        ? 'chưa nhặt ngôi sao nào'
        : summary.starsCollected === summary.starsTotal
          ? 'nhặt đủ sao'
          : `nhặt ${summary.starsCollected} trong ${summary.starsTotal} sao`
    );
  }
  if (summary.flipCount > 0) parts.push(`lộn ${summary.flipCount} vòng`);
  const best = bestSec !== null && bestSec < summary.elapsedSec - 0.05 ? ` Nhanh nhất: ${formatBestSec(bestSec, 1)}.` : '';
  return `${parts.join(', ')}.${best}`;
}

function handleWin(summary: WinRunSummary): void {
  soundEngine.playWin();
  releaseAllPadButtons();
  const activeType = physicsWorld.getActiveEntityType();
  const recordKey = getModeRecordKey(currentLevelId, activeType);
  const hadRecord = (getLevelRecord(recordKey)?.bestSec ?? null) !== null;
  const { record, isNewBest, starsEarned } = recordLevelCompletion(
    recordKey,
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
  const grade = gradeRun({
    stars: starsEarned,
    hazardHits: summary.hazardHits,
    usedDropAssist: summary.usedDropAssist,
    starsCollected: summary.starsCollected,
    starsTotal: summary.starsTotal,
    flipCount: summary.flipCount,
    elapsedSec: summary.elapsedSec,
    isNewBest,
    hadRecord
  });
  saveBestScore(recordKey, grade.score);
  syncCampaignUi();
  syncBestRecordUi();
  renderSampleList();
  renderVaultList();

  victoryScoreEl.textContent = String(grade.score);
  victoryCommentEl.textContent = grade.comment;
  victoryStarsEl.textContent = `${starsEarned} trên 3 sao`;
  victoryTitleEl.textContent = isNewBest && hadRecord ? 'Nhanh hơn lần trước!' : 'Tới đích rồi!';
  victoryStatsEl.textContent = describeRun(summary, record.bestSec);
  btnVictoryNext.textContent = 'Lật trang sau';

  if (summary.usedDropAssist && campaignCtrl.isCampaignActive()) {
    victoryStatsEl.textContent = 'Lượt này được nhấc qua nên chưa tính. Bấm Làm lại để chạy thật.';
  } else if (campOutcome.campaignFinished && campOutcome.medal) {
    soundEngine.playCampaignFanfare();
    victoryTitleEl.textContent = campOutcome.isNewBest ? 'Hết quyển vở, và nhanh nhất từ trước tới giờ!' : 'Hết quyển vở rồi!';
    victoryStatsEl.textContent = `${SAMPLE_SHEETS.length} trang trong ${formatBestSec(campOutcome.totalSec, 1)}, được ${campOutcome.totalStars} trên ${SAMPLE_SHEETS.length * 3} sao. Xếp loại ${campaignCtrl.formatMedalLabel(campOutcome.medal)}.`;
    btnVictoryNext.textContent = 'Chơi lại từ trang 1';
  } else if (campOutcome.isCampaignActive && campOutcome.nextIndex !== null) {
    victoryStatsEl.textContent = `${describeRun(summary, null)} Đã qua ${campOutcome.nextIndex} trên ${SAMPLE_SHEETS.length} trang.`;
  }
  victoryCardEl.classList.remove('hidden');
  physicsWorld.setControlsPaused(true);
  btnVictoryNext.focus({ preventScroll: true });
}

const HURT_LINES = ['Úi, gai!', 'Á đau!', 'Lại gai rồi!', 'Chừa cái gai ra!'];
let hurtCount = 0;

const physicsWorld = new InkPhysicsWorld(gameCanvas, {
  onWin: handleWin,
  onDrop: () => hideVictoryCard(),
  onHazardHit: () => {
    soundEngine.playHazard();
    showBanner(HURT_LINES[hurtCount++ % HURT_LINES.length], 'hazard');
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
  fillPaperBase(paperCtx, paperCanvas.width, paperCanvas.height);
}

let bareSheet: CanvasPattern | null = null;
let photoSheet: CanvasPattern | null = null;

/** Mực của cục tẩy là chính tờ giấy lúc chưa có nét, nên tẩy xong vẫn còn dòng kẻ và bóng đổ. */
function prepareEraser(): void {
  const sheet = document.createElement('canvas');
  sheet.width = paperCanvas.width;
  sheet.height = paperCanvas.height;
  const ctx = sheet.getContext('2d')!;
  if (hasRawPhoto) {
    const page = paperCtx.getImageData(0, 0, sheet.width, sheet.height);
    page.data.set(splitInk(page.data, sheet.width, sheet.height).paper);
    ctx.putImageData(page, 0, 0);
    photoSheet = paperCtx.createPattern(sheet, 'no-repeat');
  } else if (!bareSheet) {
    fillPaperBase(ctx, sheet.width, sheet.height);
    bareSheet = paperCtx.createPattern(sheet, 'no-repeat');
  }
}

function strokeInk(): string | CanvasPattern {
  if (!eraserActive) return activeColor;
  return (hasRawPhoto ? photoSheet : bareSheet) ?? PAPER_ERASER_COLOR;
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
  const isVehicle = physicsWorld.getActiveEntityType() === 'vehicle';
  padNitroBtn.classList.toggle('hidden', !isVehicle);
  entityBadgeEl.textContent = isVehicle ? 'Đang lái xe' : 'Đang là Mực';
  keyHintsEl.innerHTML = isVehicle
    ? '<span><kbd>A</kbd> <kbd>D</kbd> lái</span><span><kbd>Space</kbd> nhảy</span><span><kbd>Shift</kbd> phóng</span>'
    : '<span><kbd>A</kbd> <kbd>D</kbd> lăn</span><span><kbd>Space</kbd> nhảy</span>';
}

/** Nói lại bằng lời những gì máy đọc được, để biết nét nào bị nhầm. */
function updateCvStats(result: InkScanResult): void {
  const seen: string[] = [];
  seen.push(result.vehicle ? 'một chiếc xe' : 'Mực');
  const add = (n: number, label: string) => {
    if (n > 0) seen.push(`${n} ${label}`);
  };
  add(result.seesaws?.length ?? 0, 'thanh xoay');
  add(result.stars?.length ?? 0, 'ngôi sao');
  add(result.portals?.length ?? 0, 'cái cổng');
  if (result.stats.bouncePixels > 0) seen.push('lò xo');
  if ((result.stats.turboPixels ?? 0) > 0) seen.push('đường tăng tốc');
  if (result.stats.hazardPixels > 0) seen.push('gai');
  const goal = result.goalZone ? 'và đích' : 'nhưng chưa thấy đích màu xanh lá';
  cvSummaryInline.textContent = `Máy đang thấy: ${seen.join(', ')}, ${goal}.`;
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
      ? 'Mực tự chạy bộ, xe vẽ ra chỉ để ngắm.'
      : 'Hai chấm tím là xe. Một chấm tím trên thanh đen là trục xoay. Hai chấm hồng là một cặp cổng.';
}

function selectBrushByIndex(index: number): void {
  const brush = BRUSHES[index];
  if (!brush) return;
  eraserActive = false;
  activeColor = brush.color;
  lastBrushColor = brush.color;
  if (brush.id === 'wheel' && preferredEntityMode === 'ball') setEntityPreference('auto');
  if (stage === 'play' && !liveArController.isRunning()) setStage('draw');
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
}

function syncPaletteUi(): void {
  for (const brush of BRUSHES) {
    const isActive = !eraserActive && activeColor === brush.color;
    const btn = paletteButtons.get(brush.id);
    if (btn) {
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }
  btnEraser.classList.toggle('active', eraserActive);
  btnEraser.setAttribute('aria-pressed', String(eraserActive));
}

function initPalette(): void {
  brushPaletteEl.innerHTML = '';
  paletteButtons.clear();
  BRUSHES.forEach((brush, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'marker';
    btn.style.setProperty('--ink-color', brush.color);
    btn.title = `${brush.roleDesc} (phím ${index + 1})`;
    btn.setAttribute('aria-label', `${brush.label}. ${brush.roleDesc}`);
    btn.innerHTML = `<span class="marker-body"><span>${brush.label}</span></span><span class="marker-band"></span><span class="marker-neck"></span><span class="marker-nib"></span>`;
    btn.addEventListener('click', () => selectBrushByIndex(index));
    paletteButtons.set(brush.id, btn);
    brushPaletteEl.appendChild(btn);
  });
  syncPaletteUi();
}

// --- Homography 4-Corner Editor + Kính lúp Zoom 2.5× (tách sang app/quadEditorController.ts) ---
const quadEditorCtrl = new QuadEditorController({
  paperCanvas,
  paperCtx,
  rawSourceCanvas,
  rawSourceCtx,
  quadBackupCanvas,
  quadBackupCtx,
  quadEditorEl,
  editorQuadPoly,
  quadLoupeCanvas,
  quadHandleEls,
  homographyStatusEl,
  btnToggleQuad,
  btnAutoQuad,
  btnResetQuad,
  btnCancelQuad,
  btnApplyWarp,
  getHasRawPhoto: () => hasRawPhoto,
  isCameraRunning: () => mediaStream !== null,
  isDrawMode: () => activeMode === 'draw',
  isVictoryCardVisible,
  onBeforeOpen: () => {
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
  },
  onSetControlsPaused: (paused) => physicsWorld.setControlsPaused(paused),
  onSyncUiAfterToggle: (isDrawModeActive) => {
    quadEditorOpen = quadEditorCtrl.isOpen();
    paperCanvas.classList.toggle('is-draw-mode', isDrawModeActive);
    syncXrayUi();
  },
  onAfterToggleRenderOverlay: () => {
    quadEditorOpen = quadEditorCtrl.isOpen();
    renderPaperPreviewOverlay();
  },
  onCaptureBackupSnapshot: () => {
    pushPaperSnapshot(capturePaperSnapshot(quadEditorCtrl.isOpen() ? quadBackupCtx : paperCtx));
  },
  onPutWarpedImage: (img) => putImageDataOnCanvas(paperCtx, img),
  onWarpApplied: () => {
    runScanAndBuildGame(true, { saveAsDraft: true });
    wakeDrawing();
  },
  onToast: showToast
});

function syncQuadActionButtons(): void {
  quadEditorOpen = quadEditorCtrl.isOpen();
  quadEditorCtrl.syncButtons();
}

function closeQuadEditor(restorePreviousCanvas: boolean): void {
  quadEditorCtrl.closeEditor(restorePreviousCanvas);
  quadEditorOpen = quadEditorCtrl.isOpen();
}

function applyWarpFromEditableQuad(): void {
  quadEditorCtrl.applyWarp();
  quadEditorOpen = quadEditorCtrl.isOpen();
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
  setLevelTitle(label);
  activeLevelKey = options?.customLevelKey ?? null;
  const shouldSaveDraft = options?.saveAsDraft ?? true;

  const rawImg = rawSourceCtx.getImageData(0, 0, rawSourceCanvas.width, rawSourceCanvas.height);
  const det = detectPaperQuad(rawImg);
  quadEditorCtrl.setLastDetection(det);
  quadEditorCtrl.setEditableQuad(det.corners);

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
    homographyStatusEl.textContent = det.isPortrait
      ? 'Đã tự nắn phẳng và xoay ngang tờ giấy trong ảnh.'
      : 'Đã tự nắn phẳng tờ giấy trong ảnh.';
    runScanAndBuildGame(true, {
      customLevelKey: activeLevelKey,
      saveAsDraft: shouldSaveDraft
    });
    wakeDrawing();
  } else if (det.found && !chkAutoHomography.checked) {
    setPaperDirty(true);
    quadEditorCtrl.openEditor();
    showToast('Đã tìm thấy 4 góc. Xem lại rồi bấm Nắn phẳng nhé.');
  } else {
    paperCtx.drawImage(rawSourceCanvas, 0, 0, paperCanvas.width, paperCanvas.height);
    syncQuadActionButtons();
    homographyStatusEl.textContent =
      'Không thấy mép giấy nên lấy nguyên ảnh. Ảnh bị nghiêng thì bấm Vẽ tiếp rồi Chỉnh 4 góc.';
    runScanAndBuildGame(true, {
      customLevelKey: activeLevelKey,
      saveAsDraft: shouldSaveDraft
    });
    wakeDrawing();
  }
}

let draftTimer: number | null = null;

/** Cất bản nháp lúc máy rảnh tay, để bấm Cho chạy không bị khựng. */
function saveDraftSoon(): void {
  if (draftTimer !== null) window.clearTimeout(draftTimer);
  draftTimer = window.setTimeout(() => {
    draftTimer = null;
    if (activePointerId !== null) return saveDraftSoon();
    saveDraftToken(encodePicture(paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height)).token);
    syncRestoreDraftButton();
  }, 700);
}

/** Thứ cần gửi đi để người khác mở được đúng tờ giấy đang nằm trên bàn. */
function describeDrawing(): { page?: string; token?: string } {
  if (activeLevelKey && !paperDirty) {
    if (SAMPLE_SHEETS.some((sheet) => sheet.id === activeLevelKey)) return { page: activeLevelKey };
    if (decodePicture(activeLevelKey) || decodeLevelFromToken(activeLevelKey)) return { token: activeLevelKey };
  }
  return { token: encodePicture(paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height)).token };
}

function runScanAndBuildGame(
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

  currentLevelId = hashLevelKey(activeLevelKey ?? encodeLevelToToken(result, { maxCharBudget: 1520 }).token);
  if (options?.saveAsDraft && result.segments.length > 0) saveDraftSoon();

  physicsWorld.loadFromScan(result, paperCanvas);
  syncBestRecordUi();
  liveArController.resetBaseline(imgData);
  updateEntityUi();
  updateCvStats(result);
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
      liveArTextEl.textContent = 'Bật camera lên đã nhé';
      return;
    }

    if (isCameraLive) {
      if (liveArCameraInFlight || cameraVideo.videoWidth === 0 || cameraVideo.videoHeight === 0) {
        return;
      }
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
        liveArTextEl.textContent = 'Đợi tay rời khỏi tờ giấy';
        return;
      }
      if (evalRes.status === 'unchanged') {
        liveArTextEl.textContent = 'Đặt thêm bút, thước lên giấy đi';
        return;
      }

      const dispatchEpoch = ++scanEpoch;
      const scanOpts = {
        inkDeltaThreshold: Number(inputThreshold.value),
        rdpEpsilon: Number(inputEpsilon.value),
        enableVehicleDetection: preferredEntityMode !== 'ball',
        includeDebugGrid: xrayEnabled,
        calibration: activeCalibration
      };
      const isLiveValid = () =>
        dispatchEpoch === scanEpoch &&
        liveArController.isRunning() &&
        activeMode === 'camera' &&
        mediaStream !== null &&
        !quadEditorOpen;

      liveArCameraInFlight = true;
      void (async () => {
        try {
          let workingImg: { data: Uint8ClampedArray; width: number; height: number } = rawFrame;
          if (chkAutoHomography.checked) {
            const det = await cvWorkerClient.detectQuad(rawFrame, 'live-ar-quad');
            if (!isLiveValid()) return;
            if (det && det.found) {
              liveCameraQuad = smoothQuadCorners(liveCameraQuad, det.corners, 0.35);
              quadEditorCtrl.setLastDetection(det);
              renderLiveCameraQuad(liveCameraQuad);
            }
            if (liveCameraQuad) {
              const warped = await cvWorkerClient.warp(
                rawFrame,
                liveCameraQuad,
                paperCanvas.width,
                paperCanvas.height,
                'live-ar-warp'
              );
              if (!isLiveValid() || !warped) return;
              workingImg = warped;
            }
          }

          const scan = await cvWorkerClient.scan(workingImg, scanOpts, 'live-ar');
          if (!scan || !isLiveValid()) return;

          putImageDataOnCanvas(paperCtx, workingImg);
          setPaperDirty(false);
          lastScanResult = scan;

          const encoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
          activeLevelKey = null;
          currentLevelId = hashLevelKey(encoded.token);
          syncBestRecordUi();

          const info = physicsWorld.updateStaticFromScan(scan, paperCanvas);
          liveArTextEl.textContent = info.nudgedPlayer ? 'Cầu mới đã đỡ bạn lên' : 'Nét mới đã thành thật';
          if (liveCameraNeedsSpawn) {
            liveCameraNeedsSpawn = false;
            physicsWorld.respawnPlayer(true);
            physicsWorld.wake();
          }
          updateCvStats(scan);
          if (xrayEnabled) syncXrayUi();
        } catch {
          if (liveArController.isRunning()) {
            liveArTextEl.textContent = 'Chưa đọc được, đang thử lại';
          }
        } finally {
          liveArCameraInFlight = false;
        }
      })();
      return;
    }

    syncLivePaper();
  }
});

/** Đọc lại tờ giấy ảo ngay khi nhấc bút, để nét mới thành cầu, tường, lò xo thật. */
function syncLivePaper(): void {
  if (!liveArController.isRunning() || activeMode !== 'draw' || quadEditorOpen) return;
  if (!paperDirty || activePointerId !== null || liveScanInFlight) return;

  const paperImg = paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height);
  liveArController.resetBaseline(paperImg);
  const dispatchEpoch = ++scanEpoch;
  const strokeSeq = liveStrokeSeq;
  liveScanInFlight = true;
  void cvWorkerClient
    .scan(
      paperImg,
      {
        inkDeltaThreshold: Number(inputThreshold.value),
        rdpEpsilon: Number(inputEpsilon.value),
        enableVehicleDetection: preferredEntityMode !== 'ball',
        includeDebugGrid: xrayEnabled,
        calibration: activeCalibration
      },
      'live-ar'
    )
    .then((scan) => {
      if (
        !scan ||
        dispatchEpoch !== scanEpoch ||
        !liveArController.isRunning() ||
        activeMode !== 'draw' ||
        quadEditorOpen
      ) {
        return;
      }
      lastScanResult = scan;
      const encoded = encodeLevelToToken(scan, { maxCharBudget: 1520 });
      activeLevelKey = null;
      currentLevelId = hashLevelKey(encoded.token);
      syncBestRecordUi();
      if (scan.segments.length > 0) saveDraftSoon();
      physicsWorld.updateStaticFromScan(scan, paperCanvas);
      if (strokeSeq === liveStrokeSeq) {
        setPaperDirty(false);
        liveInkCtx.clearRect(0, 0, liveInkCanvas.width, liveInkCanvas.height);
      }
      liveArTextEl.textContent = 'Nét mới đã thành thật';
      updateCvStats(scan);
      if (xrayEnabled) syncXrayUi();
    })
    .finally(() => {
      liveScanInFlight = false;
    });
}

function setLiveArEnabled(enabled: boolean): void {
  const viaCamera = activeMode === 'camera' && mediaStream !== null;
  document.body.dataset.live = enabled ? '1' : '0';
  if (enabled) {
    cancelActiveCampaign();
    liveInkCtx.clearRect(0, 0, liveInkCanvas.width, liveInkCanvas.height);
    liveArController.resetBaseline(
      viaCamera ? undefined : paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height)
    );
    liveArController.start();
    physicsWorld.setLiveArActive(true);
    physicsWorld.setLiveInk(viaCamera ? null : liveInkCanvas);
    if (viaCamera) stopCameraQuadPreviewLoop(false);
  } else {
    liveArController.stop();
    physicsWorld.setLiveArActive(false);
    physicsWorld.setLiveInk(null);
    liveCameraNeedsSpawn = false;
    if (viaCamera) startCameraQuadPreviewLoop();
  }
  btnLiveAr.classList.toggle('live-active', enabled);
  btnLiveAr.setAttribute('aria-pressed', String(enabled));
  liveArPillEl.classList.toggle('hidden', !enabled);
  liveArTextEl.textContent = viaCamera
    ? 'Đặt thêm bút, thước lên giấy đi'
    : 'Cứ vẽ tiếp, nét mới sẽ thành thật';
  setPaperDirty(paperDirty);
  renderPaperPreviewOverlay();
}

/** Chơi ngay trên tờ giấy thật đang nằm trước camera. */
function startLiveCamera(): void {
  if (!mediaStream || cameraVideo.videoWidth === 0) {
    showToast('Camera chưa lên hình. Đợi một chút rồi bấm lại nhé.');
    return;
  }
  hideVictoryCard();
  hideShareBar();
  clearStaleLevelHash();
  clearChallengeGhost();
  setLevelTitle('Tờ giấy trước mặt');
  setStage('play');
  setLiveArEnabled(true);
  liveCameraNeedsSpawn = true;
}

btnLiveCamera.addEventListener('click', (e) => {
  blurMouseClickedButton(btnLiveCamera, e);
  startLiveCamera();
});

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

// --- Trang vở mẫu và bản vẽ của tôi ---
function loadSampleByIndex(index: number, withSound = true, autoPlay = true): void {
  const safeIdx = ((index % SAMPLE_SHEETS.length) + SAMPLE_SHEETS.length) % SAMPLE_SHEETS.length;
  const sample = SAMPLE_SHEETS[safeIdx];
  campaignCtrl.syncCurrentLevelIndex(safeIdx);
  currentSampleIndex = safeIdx;
  setLevelTitle(sample.name);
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
  syncQuadActionButtons();
  drawSampleByHand(sample, paperCtx, paperCanvas.width, paperCanvas.height);
  homographyStatusEl.textContent = sample.description;
  runScanAndBuildGame(withSound, { customLevelKey: sample.id, saveAsDraft: false });
  if (autoPlay) wakeDrawing();
}

function renderSampleList(): void {
  renderSampleSheetsList({
    sampleListEl,
    vaultListEl,
    vaultCountBadge,
    thumbCache: vaultThumbCache,
    getRecordForMode,
    getScoreForMode,
    formatBestSec,
    blurMouseClickedButton,
    onSelectSample: (idx) => {
      setBookOpen(false);
      loadSampleByIndex(idx, true);
    },
    onOpenVaultItem: () => {},
    onToast: showToast
  });
  syncCurrentPage();
}

function syncRestoreDraftButton(): void {
  btnRestoreDraft.classList.toggle('hidden', !loadDraftToken());
}

function loadLevelFromTokenString(token: string, title: string, isInitialBoot = false): boolean {
  const isPicture = decodePicture(token) !== null;
  const decoded = isPicture ? null : decodeLevelFromToken(token);
  if (!isPicture && !decoded) return false;

  campaignCtrl.cancelCampaign();
  clearChallengeGhost();
  syncCampaignUi();
  switchMode('draw');
  hideShareBar();
  hideVictoryCard();
  if (!isInitialBoot) pushPaperSnapshot();
  hasRawPhoto = false;
  closeQuadEditor(false);
  syncQuadActionButtons();
  if (isPicture || decoded?.vehicle) setEntityPreference('auto');

  paintToken(token, paperCtx, paperCanvas.width, paperCanvas.height);
  setLevelTitle(title);
  if (!decoded) {
    runScanAndBuildGame(false, { customLevelKey: token, saveAsDraft: false });
    return true;
  }

  // Link kiểu cũ đã có sẵn khung va chạm, dùng luôn để kỷ lục cũ vẫn khớp.
  setPaperDirty(false);
  lastScanResult = decoded;
  activeLevelKey = token;
  currentLevelId = hashLevelKey(token);
  physicsWorld.loadFromScan(decoded, paperCanvas);
  syncBestRecordUi();
  liveArController.resetBaseline(paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height));
  updateEntityUi();
  updateCvStats(decoded);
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
    getScoreForMode,
    formatBestSec,
    blurMouseClickedButton,
    onSelectSample: (idx) => {
      setBookOpen(false);
      loadSampleByIndex(idx, true);
    },
    onOpenVaultItem: (item) => {
      clearStaleLevelHash();
      if (loadLevelFromTokenString(item.token, item.name)) {
        setBookOpen(false);
        soundEngine.playScan();
        wakeDrawing();
      } else {
        showToast(`Bản vẽ "${item.name}" bị hỏng, không mở lại được.`);
      }
    },
    onToast: showToast
  });
  syncCurrentPage();
}

function saveCurrentToVault(customName?: string): void {
  if (quadEditorOpen) {
    showToast('Nắn phẳng tờ giấy xong rồi hãy cất nhé.');
    return;
  }
  const scan =
    paperDirty || !lastScanResult
      ? runScanAndBuildGame(false, { saveAsDraft: true })
      : lastScanResult;
  const picture = encodePicture(paperCtx.getImageData(0, 0, paperCanvas.width, paperCanvas.height));
  const name = customName || inputVaultName.value.trim() || currentLevelTitle || MY_DRAWING;
  const res = saveVaultLevel({
    name,
    token: describeDrawing().token ?? picture.token,
    isVehicle: scan.vehicle !== null,
    segmentCount: picture.strokeCount
  });
  inputVaultName.value = '';
  renderVaultList();
  if (!res.saved) {
    showToast('Trình duyệt không cho lưu (đang ẩn danh, hoặc đã đầy bộ nhớ).');
  } else if (res.evictedName) {
    showToast(`Đã cất "${name}". Vở đầy nên bản cũ nhất "${res.evictedName}" đã được bỏ ra.`);
  } else {
    showToast(`Đã cất "${name}" vào vở.`);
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
    showToast('Vở của bạn chưa có bản vẽ nào.');
    return;
  }
  const blob = new Blob([exportVaultPackJson()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'quyen-vo-inkalive.json';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Đã lưu ${items.length} bản vẽ ra tệp.`);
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
        ? `Đã thêm ${res.imported} bản vẽ. Vở đang có ${res.total} trên ${MAX_VAULT_ITEMS}.`
        : 'Các bản vẽ trong tệp này đã có sẵn trong vở.'
    );
  } catch {
    showToast('Tệp này không phải vở của InkAlive.');
  }
});

btnRestoreDraft.addEventListener('click', () => {
  const token = loadDraftToken();
  if (!token) return;
  clearStaleLevelHash();
  if (loadLevelFromTokenString(token, 'Bản vẽ dở lần trước')) {
    setStage('draw');
    setBookOpen(false);
    soundEngine.playScan();
  }
});

// --- Vẽ ---
/** Đổi toạ độ màn hình sang toạ độ giấy, tính cả lúc tờ giấy đang bị nghiêng. */
function clientToPaper(clientX: number, clientY: number): { x: number; y: number } | null {
  const w = paperCanvas.clientWidth;
  const h = paperCanvas.clientHeight;
  if (w <= 0 || h <= 0) return null;
  const rect = paperCanvas.getBoundingClientRect();
  const dx = clientX - (rect.left + rect.width / 2);
  const dy = clientY - (rect.top + rect.height / 2);
  const a = (-parseFloat(sheetEl.style.getPropertyValue('--tilt') || '0') * Math.PI) / 180;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return {
    x: ((lx + w / 2) / w) * paperCanvas.width,
    y: ((ly + h / 2) / h) * paperCanvas.height
  };
}

function canvasCoords(e: PointerEvent, applyGridSnap = false): { x: number; y: number } | null {
  const pt = clientToPaper(e.clientX, e.clientY);
  if (!pt) return null;
  let { x, y } = pt;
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
    previewCtx.fillStyle = 'rgba(74, 122, 176, 0.45)';
    for (let y = 20; y < previewCanvas.height; y += 20) {
      for (let x = 20; x < previewCanvas.width; x += 20) {
        previewCtx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
    previewCtx.restore();
  }

  // 2. Xem trước hình thẳng / tròn đang kéo + thông số góc/chiều dài
  if (activePointerId !== null && activeTool !== 'freehand' && drawStartPoint && lastPoint) {
    const strokeColor = strokeInk();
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

    // Góc dốc viết bằng bút chì cạnh đầu nét, để hai bên cân nhau
    const dx = lastPoint.x - drawStartPoint.x;
    const dy = lastPoint.y - drawStartPoint.y;
    if (activeTool === 'line' && Math.hypot(dx, dy) > 24) {
      const deg = Math.abs(Math.round((Math.atan2(-dy, Math.abs(dx)) * 180) / Math.PI));
      previewCtx.save();
      previewCtx.font = '26px "Patrick Hand", cursive';
      previewCtx.fillStyle = '#5d594f';
      previewCtx.strokeStyle = '#fbf8ee';
      previewCtx.lineWidth = 5;
      previewCtx.lineJoin = 'round';
      const tx = Math.min(previewCanvas.width - 52, Math.max(8, lastPoint.x + 16));
      const ty = Math.max(28, lastPoint.y - 14);
      previewCtx.strokeText(`${deg}°`, tx, ty);
      previewCtx.fillText(`${deg}°`, tx, ty);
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
      previewCtx.strokeStyle = '#5d594f';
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

// --- Hình dán: chạm để dán, hoặc kéo thả đúng chỗ mình muốn ---
interface Sticker {
  art: HTMLCanvasElement;
  homeX: number;
  homeY: number;
}
const stickers = new Map<string, Sticker>();
let stickerCount = 0;

function getSticker(kind: string): Sticker | null {
  const cached = stickers.get(kind);
  if (cached) return cached;
  const full = document.createElement('canvas');
  full.width = paperCanvas.width;
  full.height = paperCanvas.height;
  const fullCtx = full.getContext('2d', { willReadFrequently: true })!;
  stampBlueprintOnPaper(fullCtx, kind, 0);
  const { data } = fullCtx.getImageData(0, 0, full.width, full.height);
  let x0 = full.width;
  let y0 = full.height;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < full.height; y++) {
    for (let x = 0; x < full.width; x++) {
      if (data[(y * full.width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0) return null;
  const art = document.createElement('canvas');
  art.width = x1 - x0 + 1;
  art.height = y1 - y0 + 1;
  art.getContext('2d')!.drawImage(full, -x0, -y0);
  const sticker = { art, homeX: (x0 + x1) / 2, homeY: (y0 + y1) / 2 };
  stickers.set(kind, sticker);
  return sticker;
}

function placeSticker(kind: string, at: { x: number; y: number } | null): void {
  const sticker = getSticker(kind);
  if (!sticker) return;
  if (quadEditorOpen || mediaStream !== null) {
    showToast('Chụp hoặc nắn phẳng tờ giấy xong rồi hãy dán nhé.');
    return;
  }
  if (activeMode !== 'draw') switchMode('draw');
  setStage('draw');
  hideShareBar();
  clearStaleLevelHash();
  cancelActiveCampaign();
  scanEpoch++;
  pushPaperSnapshot();
  activeLevelKey = null;
  setLevelTitle(MY_DRAWING);

  const { art, homeX, homeY } = sticker;
  const step = stickerCount++ % 6;
  const cx = at ? at.x : homeX + step * 46;
  const cy = at ? at.y : homeY + (step % 3) * 34;
  const x = Math.max(4, Math.min(paperCanvas.width - art.width - 4, cx - art.width / 2));
  const y = Math.max(4, Math.min(paperCanvas.height - art.height - 4, cy - art.height / 2));
  paperCtx.drawImage(art, Math.round(x), Math.round(y));
  if (kind === 'car') setEntityPreference('auto');
  setPaperDirty(true);
}

stampButtons.forEach((btn) => {
  const kind = btn.dataset.stamp;
  if (!kind) return;
  const sticker = getSticker(kind);
  const mini = btn.querySelector('canvas');
  if (sticker && mini) {
    const { art } = sticker;
    const k = Math.min((mini.width - 12) / art.width, (mini.height - 12) / art.height, 1.5);
    mini
      .getContext('2d')!
      .drawImage(art, (mini.width - art.width * k) / 2, (mini.height - art.height * k) / 2, art.width * k, art.height * k);
  }

  let drag: { id: number; x: number; y: number; ghost: HTMLCanvasElement | null } | null = null;
  let justDragged = false;
  const endDrag = () => {
    drag?.ghost?.remove();
    drag = null;
  };

  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    justDragged = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ghost: null };
    btn.setPointerCapture(e.pointerId);
  });
  btn.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId || !sticker) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return;
      const k = paperCanvas.clientWidth / paperCanvas.width;
      const ghost = document.createElement('canvas');
      ghost.className = 'sticker-drag';
      ghost.width = sticker.art.width;
      ghost.height = sticker.art.height;
      ghost.style.width = `${sticker.art.width * k}px`;
      ghost.getContext('2d')!.drawImage(sticker.art, 0, 0);
      document.body.appendChild(ghost);
      drag.ghost = ghost;
    }
    drag.ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%) rotate(-2deg)`;
  });
  btn.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const moved = drag.ghost !== null;
    endDrag();
    if (!moved) return;
    justDragged = true;
    const pt = clientToPaper(e.clientX, e.clientY);
    if (pt && pt.x > -20 && pt.y > -20 && pt.x < paperCanvas.width + 20 && pt.y < paperCanvas.height + 20) {
      placeSticker(kind, pt);
    }
  });
  btn.addEventListener('pointercancel', endDrag);
  btn.addEventListener('click', (e) => {
    blurMouseClickedButton(btn, e);
    if (justDragged) {
      justDragged = false;
      return;
    }
    placeSticker(kind, null);
  });
});

btnGridSnap.addEventListener('click', (e) => {
  blurMouseClickedButton(btnGridSnap, e);
  gridSnapEnabled = !gridSnapEnabled;
  btnGridSnap.classList.toggle('active', gridSnapEnabled);
  btnGridSnap.setAttribute('aria-pressed', String(gridSnapEnabled));
  renderPaperPreviewOverlay();
});

btnTheaterMode.addEventListener('click', (e) => {
  blurMouseClickedButton(btnTheaterMode, e);
  closeMoreMenu();
  setTheaterMode(!theaterModeActive);
});

// --- Hiệu chuẩn màu 1-chạm trên X-Ray (dùng TARGET_HUE_BY_ROLE & computeSampleHue từ app/brushes.ts) ---

btnCalibrateXray.addEventListener('click', (e) => {
  blurMouseClickedButton(btnCalibrateXray, e);
  if (quadEditorOpen || mediaStream !== null) {
    showToast('Chụp và nắn phẳng tờ giấy xong rồi mới sửa màu được.');
    return;
  }
  xrayCalibMode = !xrayCalibMode;
  if (xrayCalibMode) {
    setStage('draw');
    setBookOpen(false);
    xrayEnabled = true;
    ensureXrayDebugGrid(true);
    syncXrayUi();
    showToast('Chạm vào nét bị đọc sai màu trên tờ giấy.');
  }
  syncCalibrationUi();
});

btnResetCalibration.addEventListener('click', (e) => {
  blurMouseClickedButton(btnResetCalibration, e);
  activeCalibration = null;
  xrayCalibMode = false;
  clearCalibrationProfile();
  syncCalibrationUi();
  runScanAndBuildGame(false, { saveAsDraft: false });
  showToast('Đã trả màu về như cũ.');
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
    runScanAndBuildGame(true, { saveAsDraft: false });
    showToast('Nhớ rồi. Từ giờ máy sẽ đọc màu bút này đúng hơn.');
  });
});

function strokeTargets(): CanvasRenderingContext2D[] {
  return liveArController.isRunning() ? [paperCtx, liveInkCtx] : [paperCtx];
}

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
      showToast('Chạm đúng vào một nét có màu nhé, nét đen và nền giấy thì không sửa được.');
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
  // Sửa trang mẫu thì nó thành bản vẽ của mình; bức đã đặt tên thì giữ tên.
  if (currentLevelTitle === GIFT_DRAWING || SAMPLE_SHEETS.some((sheet) => sheet.name === currentLevelTitle)) {
    setLevelTitle(MY_DRAWING);
  }
  activeLevelKey = null;
  activePointerId = e.pointerId;
  drawStartPoint = pt;
  lastPoint = pt;
  hoverPaperPt = pt;
  paperCanvas.setPointerCapture(e.pointerId);

  if (eraserActive) prepareEraser();
  const strokeColor = strokeInk();
  liveStrokeSeq++;
  if (activeTool === 'freehand') {
    pushPaperSnapshot();
    for (const ctx of strokeTargets()) {
      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
    }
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

  const strokeColor = strokeInk();
  if (activeTool === 'freehand') {
    // Lấy cả những điểm trình duyệt gom lại giữa hai khung hình, để nét cong không bị gãy khúc
    const samples = gridSnapEnabled ? [e] : (e.getCoalescedEvents?.() ?? []);
    const points = (samples.length > 0 ? samples : [e])
      .map((ev) => canvasCoords(ev, true))
      .filter((q): q is { x: number; y: number } => q !== null);
    for (const ctx of strokeTargets()) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(lastPoint.x, lastPoint.y);
      for (const q of points) ctx.lineTo(q.x, q.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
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
    const strokeColor = strokeInk();
    for (const ctx of strokeTargets()) {
      drawShapeOnContext(ctx, activeTool, drawStartPoint, lastPoint, strokeColor, brushSize, false);
    }
    setPaperDirty(true);
  }
  activePointerId = null;
  drawStartPoint = null;
  lastPoint = null;
  pendingStrokeSnapshot = null;
  renderPaperPreviewOverlay();
  syncLivePaper();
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
    showToast('Đây không phải ảnh. Chọn tệp JPG, PNG hoặc WebP nhé.');
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    switchMode('upload');
    ingestRawPhoto(img, 'Ảnh của tôi');
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('Ảnh này không mở được. Thử ảnh JPG, PNG hoặc WebP khác nhé.');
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
  closeMoreMenu();
});

window.addEventListener('blur', () => {
  cancelActiveStroke();
  releaseAllPadButtons();
  quadEditorCtrl.clearDrag();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelActiveStroke();
    releaseAllPadButtons();
    quadEditorCtrl.clearDrag();
  }
});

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
  btnStartCamera.textContent = 'Bật camera';
  btnLiveCamera.classList.add('hidden');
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
  document.body.dataset.input = mode;

  tabButtons.forEach((btn) => {
    const isActive = btn.dataset.mode === mode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
    btn.setAttribute('tabindex', isActive ? '0' : '-1');
  });

  if (mode !== 'camera') stopCamera();

  if (liveArController.isRunning()) setLiveArEnabled(false);

  btnTriggerUpload.classList.toggle('hidden', mode !== 'upload');
  btnStartCamera.classList.toggle('hidden', mode !== 'camera');
  btnCaptureFrame.classList.toggle('hidden', mode !== 'camera');
  syncQuadActionButtons();
  renderPaperPreviewOverlay();

  homographyStatusEl.textContent =
    mode === 'camera'
      ? 'Vẽ lên giấy trắng bằng bút dạ màu, đặt lên bàn tối rồi chụp.'
      : mode === 'upload'
        ? 'Chọn ảnh chụp bản vẽ, hoặc kéo ảnh thả vào tờ giấy.'
        : '';
}

tabButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    setStage('draw');
    switchMode(btn.dataset.mode as 'draw' | 'camera' | 'upload');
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
    setStage('draw');
    switchMode(nextBtn.dataset.mode as 'draw' | 'camera' | 'upload');
  });
});

btnStartCamera.addEventListener('click', async () => {
  if (mediaStream) {
    stopCamera();
    syncQuadActionButtons();
    return;
  }

  closeQuadEditor(true);
  stopCamera();
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    showToast(
      window.isSecureContext
        ? 'Trình duyệt này không mở được camera. Bạn chụp bằng máy khác rồi dùng Mở ảnh nhé.'
        : 'Camera chỉ mở được trên trang https. Bạn dùng Mở ảnh nhé.'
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
          showToast('Camera vừa bị ngắt.');
        }
      });
    });

    cameraVideo.srcObject = stream;
    cameraVideo.classList.remove('hidden');
    cameraGuide.classList.remove('hidden');
    syncQuadActionButtons();
    btnStartCamera.textContent = 'Tắt camera';
    btnLiveCamera.classList.remove('hidden');
    btnStartCamera.classList.add('active');
    btnStartCamera.setAttribute('aria-pressed', 'true');

    await cameraVideo.play().catch(() => {});
    if (reqId !== cameraRequestId || activeMode !== 'camera') {
      stopCamera();
      return;
    }

    startCameraQuadPreviewLoop();
  } catch (err) {
    btnStartCamera.disabled = false;
    btnStartCamera.textContent = 'Bật camera';
    btnStartCamera.setAttribute('aria-pressed', 'false');
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      showToast('Trình duyệt đang chặn camera. Bấm biểu tượng ổ khóa cạnh địa chỉ web để cho phép.');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      showToast('Máy này không có camera. Bạn dùng Mở ảnh nhé.');
    } else {
      showToast('Camera đang bận ở ứng dụng khác. Tắt ứng dụng đó rồi thử lại nhé.');
    }
  }
});

btnCaptureFrame.addEventListener('click', (e) => {
  blurMouseClickedButton(btnCaptureFrame, e);
  if (!mediaStream || cameraVideo.videoWidth === 0) {
    showToast('Camera chưa lên hình. Đợi một chút rồi bấm lại nhé.');
    return;
  }
  const ok = drawVideoCoverToContext(
    cameraVideo,
    cameraScratchCtx,
    cameraScratchCanvas.width,
    cameraScratchCanvas.height
  );
  if (!ok) return;
  stopCamera();
  ingestRawPhoto(cameraScratchCanvas, 'Tờ giấy vừa chụp');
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
    showToast('Nắn phẳng tờ giấy xong rồi hãy gửi nhé.');
    return;
  }
  if (theaterModeActive) setTheaterMode(false);
  if (paperDirty || !lastScanResult) runScanAndBuildGame(false, { saveAsDraft: true });
  shareDrawing = describeDrawing();
  // Trang trong vở đã có tên; bản vẽ riêng thì để người gửi tự đặt.
  shareNameRowEl.classList.toggle('hidden', shareDrawing.page !== undefined);
  inputShareName.value = currentLevelTitle === MY_DRAWING ? '' : currentLevelTitle;
  refreshShareLink();
  shareBarEl.classList.remove('hidden');

  if (canSendNatively) return;
  const copied = await copyTextToClipboard(lastShareUrl);
  if (copied) showToast('Đã chép link. Dán cho bạn là mở ra chơi được ngay.');
}

/** Dựng lại link và mã QR theo tên bức vẽ, kèm lời thách đấu nếu có. */
function refreshShareLink(ghost?: string): void {
  lastShareUrl = buildDrawingLink(window.location.href, { ...shareDrawing, name: inputShareName.value, ghost });
  window.history.replaceState(null, '', lastShareUrl);
  inputShareUrl.value = lastShareUrl;
  shareMetaEl.textContent = currentLevelTitle;

  const qr = generateQrMatrix(lastShareUrl);
  if (qr) {
    const cells = qr.size + 8;
    const side = cells * Math.max(3, Math.floor(640 / cells));
    qrCanvas.width = side;
    qrCanvas.height = side;
    drawQrToCanvas(qr, qrCtx, 0, 0, side, 4);
    qrStatusEl.textContent = 'Quét để mở trên điện thoại';
  } else {
    qrCanvas.width = 240;
    qrCanvas.height = 240;
    qrCtx.fillStyle = '#fbf8ee';
    qrCtx.fillRect(0, 0, qrCanvas.width, qrCanvas.height);
    qrStatusEl.textContent = 'Bản vẽ nhiều nét quá, mã QR không chứa hết. Gửi bằng link nhé.';
  }
}

inputShareName.addEventListener('input', () => {
  setLevelTitle(cleanName(inputShareName.value) || MY_DRAWING);
  refreshShareLink();
});
inputShareName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') btnCopyShare.click();
});

btnShareLevel.addEventListener('click', (e) => {
  blurMouseClickedButton(btnShareLevel, e);
  void openShareAndQrPanel();
});

const canSendNatively = typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;
btnSendShare.classList.toggle('hidden', !canSendNatively);
btnCopyShare.classList.toggle('go-btn', !canSendNatively);
btnCopyShare.classList.toggle('small', !canSendNatively);
btnCopyShare.classList.toggle('paper-btn', canSendNatively);
btnSendShare.addEventListener('click', () => {
  if (!lastShareUrl) return;
  const name = currentLevelTitle === MY_DRAWING ? 'một bức vẽ' : `bức "${currentLevelTitle}"`;
  void navigator
    .share({ title: 'InkAlive', text: `Mình gửi bạn ${name}. Mở ra là chạy được đấy.`, url: lastShareUrl })
    .catch(() => {});
});

btnCopyShare.addEventListener('click', async () => {
  if (!inputShareUrl.value) return;
  const copied = await copyTextToClipboard(inputShareUrl.value);
  showToast(copied ? 'Đã chép link.' : 'Trình duyệt không cho chép. Bôi đen ô link rồi nhấn Ctrl+C nhé.');
});

btnDownloadCard.addEventListener('click', () => {
  if (!lastShareUrl) return;
  const card = renderLevelShareCard(paperCanvas, lastShareUrl, currentLevelTitle);
  triggerCanvasPngDownload(card, 'ban-ve-inkalive.png');
  showToast('Đã tải ảnh. Ai quét mã trên ảnh cũng chơi được.');
});

btnSaveFromShare.addEventListener('click', () => {
  saveCurrentToVault(currentLevelTitle);
  setLibraryTab('vault');
  hideShareBar();
});

btnCloseShare.addEventListener('click', () => {
  hideShareBar();
  btnShareLevel.focus();
});

btnPrintA4.addEventListener('click', (e) => {
  blurMouseClickedButton(btnPrintA4, e);
  const sheet = renderPrintableA4Template();
  triggerCanvasPngDownload(sheet, 'giay-ve-inkalive-a4.png');
  showToast('Đã tải tờ mẫu. In ngang khổ A4, vẽ bằng bút dạ rồi chụp lại.');
});

// --- Victory Card Actions ---
btnVictoryReplay.addEventListener('click', (e) => {
  blurMouseClickedButton(btnVictoryReplay, e);
  hideVictoryCard(true);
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
    return;
  }
  const firstIdx = campaignCtrl.startCampaign();
  loadSampleByIndex(firstIdx, true);
  syncCampaignUi();
  setBookOpen(false);
});

btnGhostToggle.addEventListener('click', (e) => {
  blurMouseClickedButton(btnGhostToggle, e);
  const visible = campaignCtrl.toggleGhostVisible();
  physicsWorld.setGhostEnabled(visible);
  btnGhostToggle.setAttribute('aria-pressed', String(visible));
  btnGhostToggle.textContent = visible ? 'Ẩn bóng kỷ lục' : 'Hiện bóng kỷ lục';
  closeMoreMenu();
});

btnCopyGhostShare.addEventListener('click', async () => {
  const mode = physicsWorld.getActiveEntityType();
  const rec = getRecordForMode(currentLevelId, mode);
  if (!rec || rec.bestSec === null || rec.bestGhost.length < 2) {
    showToast('Tự chạy tới đích một lần đã, rồi hãy thách bạn nhé.');
    return;
  }
  const ghostToken = campaignCtrl.createChallengeToken(mode, rec.bestSec, rec.stars, rec.bestGhost);
  if (!ghostToken) {
    showToast('Lượt chạy này dài quá, không gói vào link được.');
    return;
  }
  refreshShareLink(ghostToken);
  const copied = await copyTextToClipboard(lastShareUrl);
  showToast(
    copied
      ? `Đã chép lời thách đấu: ${formatBestSec(rec.bestSec, 1)}. Gửi cho bạn đi!`
      : 'Lời thách đấu nằm trong ô link phía trên.'
  );
});

function applyInlineGhostImport(): void {
  const rawInput = inputGhostToken.value.trim();
  if (!rawInput) {
    showToast('Dán link thách đấu bạn được gửi vào ô này nhé.');
    return;
  }
  const urlMatch = rawInput.match(/[?&#]ghost=(G1_[A-Za-z0-9_-]+)/);
  const directMatch = rawInput.match(/^(G1_[A-Za-z0-9_-]+)$/);
  const token = urlMatch ? urlMatch[1] : directMatch ? directMatch[1] : rawInput;
  const ok = campaignCtrl.loadChallengeToken(token);
  if (!ok) {
    showToast('Link này bị thiếu mất một đoạn. Nhờ bạn gửi lại nhé.');
    return;
  }
  const ch = campaignCtrl.getActiveChallenge()!;
  physicsWorld.setChallengeGhost({
    label: `Bạn: ${formatBestSec(ch.timeSec, 1)}`,
    timeSec: ch.timeSec,
    frames: ch.frames
  });
  physicsWorld.setGhostEnabled(true);
  btnGhostToggle.setAttribute('aria-pressed', 'true');
  inputGhostToken.value = '';
  ghostImportRowEl.classList.add('hidden');
  syncChallengeGhostUi();
  hideShareBar();
  wakeDrawing();
  showToast(`Bạn của bạn chạy hết ${formatBestSec(ch.timeSec, 1)}. Đua thôi!`);
}

btnImportGhost.addEventListener('click', () => {
  const willShow = ghostImportRowEl.classList.contains('hidden');
  ghostImportRowEl.classList.toggle('hidden', !willShow);
  syncChallengeGhostUi();
  if (willShow) inputGhostToken.focus();
});

btnApplyGhost.addEventListener('click', () => applyInlineGhostImport());
inputGhostToken.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyInlineGhostImport();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    ghostImportRowEl.classList.add('hidden');
    btnImportGhost.focus();
  }
});
btnClearGhost.addEventListener('click', () => {
  clearChallengeGhost();
});
btnCloseGhostImport.addEventListener('click', () => {
  ghostImportRowEl.classList.add('hidden');
  btnImportGhost.focus();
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
  const link = readDrawingLink(window.location.hash, window.location.search);
  if (!link) return false;
  const address = window.location.href;

  const pageIdx = link.page ? SAMPLE_SHEETS.findIndex((sheet) => sheet.id === link.page) : -1;
  if (pageIdx >= 0) loadSampleByIndex(pageIdx, false, false);
  const ok = pageIdx >= 0 || loadLevelFromTokenString(link.token ?? '', link.name ?? GIFT_DRAWING, isInitialBoot);
  if (!ok) {
    showToast(
      isInitialBoot
        ? 'Link bạn mở bị thiếu một đoạn, nên mình mở trang đầu của vở.'
        : 'Link này bị thiếu một đoạn. Nhờ bạn gửi lại nhé.'
    );
    return false;
  }
  // Giữ địa chỉ để tải lại trang vẫn thấy đúng bức vẽ này.
  window.history.replaceState(null, '', address);

  if (link.ghost && campaignCtrl.loadChallengeToken(link.ghost)) {
    const ch = campaignCtrl.getActiveChallenge()!;
    physicsWorld.setChallengeGhost({
      label: `Bạn: ${formatBestSec(ch.timeSec, 1)}`,
      timeSec: ch.timeSec,
      frames: ch.frames
    });
    syncChallengeGhostUi();
    homographyStatusEl.textContent = `Bạn của bạn chạy hết ${formatBestSec(ch.timeSec, 1)}. Bấm Cho chạy để đua với cái bóng đó.`;
  } else {
    clearChallengeGhost();
    homographyStatusEl.textContent = 'Có người gửi bạn bản vẽ này. Bấm Cho chạy, hoặc vẽ thêm vào cũng được.';
  }
  setStage('draw');
  return true;
}

window.addEventListener('hashchange', () => {
  tryLoadLevelFromLocation(false);
});

function toggleEraser(): void {
  eraserActive = !eraserActive;
  if (!eraserActive) activeColor = lastBrushColor;
  if (stage === 'play' && !liveArController.isRunning()) setStage('draw');
  syncPaletteUi();
}

// --- Phím tắt ---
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
    } else if (document.body.classList.contains('book-open')) {
      setBookOpen(false);
      btnOpenBook.focus();
    } else if (moreMenuEl.open) {
      closeMoreMenu();
    } else if (stage === 'play') {
      setStage('draw');
    }
    return;
  }

  // Focus trap gọn trong Victory Card dialog khi đang mở
  if (e.key === 'Tab' && isVictoryCardVisible()) {
    const focusables = [btnVictoryNext, btnVictoryReplay, btnVictoryShare, btnVictoryClose];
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
  if (e.key === 'Enter' && stage === 'draw' && (target === document.body || target === null)) {
    btnScanPlay.click();
    return;
  }
  if (lower === 'r') {
    if (stage !== 'play') return;
    hideVictoryCard();
    physicsWorld.respawnPlayer(true);
    return;
  }
  if (lower === 'm') {
    const muted = soundEngine.toggleMute();
    syncSoundUi();
    showToast(muted ? 'Đã tắt tiếng.' : 'Đã bật tiếng.');
    return;
  }
  if (lower === 'f') {
    if (stage === 'play') setTheaterMode(!theaterModeActive);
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
  soundEngine.toggleMute();
  syncSoundUi();
});

btnXrayQuick.addEventListener('click', (e) => {
  blurMouseClickedButton(btnXrayQuick, e);
  if (quadEditorOpen || mediaStream !== null) {
    showToast('Chụp và nắn phẳng tờ giấy xong rồi mới xem được.');
    return;
  }
  xrayEnabled = !xrayEnabled;
  if (xrayEnabled) {
    setStage('draw');
    setBookOpen(false);
    ensureXrayDebugGrid();
  }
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
  setStage('draw');
  hideShareBar();
  clearStaleLevelHash();
  clearChallengeGhost();
  cancelActiveCampaign();
  scanEpoch++;
  if (activeMode !== 'draw') switchMode('draw');
  pushPaperSnapshot();
  hasRawPhoto = false;
  activeLevelKey = null;
  setLevelTitle(MY_DRAWING);
  lastScanResult = null;
  syncQuadActionButtons();
  clearPaperToWhite();
  setPaperDirty(true);
  homographyStatusEl.textContent =
    'Vẽ một đường đen làm mặt đất, chấm một chấm cam làm Mực, chấm xanh lá làm đích.';
  showToast('Tờ giấy mới đây.', { label: 'Lấy lại tờ cũ', onClick: performUndo, durationMs: 4200 });
});

btnModeAuto.addEventListener('click', (e) => {
  blurMouseClickedButton(btnModeAuto, e);
  if (quadEditorOpen) {
    showToast('Nắn phẳng tờ giấy xong rồi hãy đổi nhé.');
    return;
  }
  setEntityPreference('auto');
  runScanAndBuildGame(true, { saveAsDraft: false });
});

btnModeBall.addEventListener('click', (e) => {
  blurMouseClickedButton(btnModeBall, e);
  if (quadEditorOpen) {
    showToast('Nắn phẳng tờ giấy xong rồi hãy đổi nhé.');
    return;
  }
  setEntityPreference('ball');
  runScanAndBuildGame(true, { saveAsDraft: false });
});

btnLiveAr.addEventListener('click', (e) => {
  blurMouseClickedButton(btnLiveAr, e);
  setLiveArEnabled(!liveArController.isRunning());
});

btnEdit.addEventListener('click', (e) => {
  blurMouseClickedButton(btnEdit, e);
  setStage('draw');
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
      showToast('Bật camera và chụp tờ giấy đã nhé.');
      btnStartCamera.focus();
      return;
    }
  }
  clearStaleLevelHash();
  runScanAndBuildGame(true, { saveAsDraft: activeLevelKey === null });
  wakeDrawing();
});

// --- Quay lại thành phim (fallback xuất ảnh PNG scorecard khi iOS/trình duyệt không hỗ trợ MediaRecorder) ---
const clipRecorder = new ClipRecorder();
const clipSupported = ClipRecorder.isSupported();
if (!clipSupported) {
  btnRecord.textContent = 'Lưu ảnh màn chơi (PNG)';
}

void hydrateVaultFromIndexedDb().then(() => {
  renderVaultList();
});

function syncRecordUi(): void {
  const on = clipRecorder.isRecording();
  recordingPillEl.classList.toggle('hidden', !on);
  btnRecord.setAttribute('aria-pressed', String(on));
  btnRecord.textContent = clipSupported
    ? on
      ? 'Dừng quay và lưu phim'
      : 'Quay lại thành phim'
    : 'Lưu ảnh màn chơi (PNG)';
}

async function deliverClip(clip: Blob): Promise<void> {
  syncRecordUi();
  if (clip.size === 0) {
    showToast('Chưa quay được hình nào. Thử lại nhé.');
    return;
  }
  const file = new File([clip], clipFileName(currentLevelTitle, clip.type), { type: clip.type });
  const onPhone = coarseMediaQuery?.matches ?? false;
  if (onPhone && navigator.canShare?.({ files: [file] })) {
    showToast('Phim xong rồi!', {
      label: 'Gửi đi',
      durationMs: 12_000,
      onClick: () => void navigator.share({ files: [file] }).catch(() => {})
    });
    return;
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Đã lưu đoạn phim vào thư mục tải về.');
}

btnRecord.addEventListener('click', (e) => {
  blurMouseClickedButton(btnRecord, e);
  closeMoreMenu();
  if (!clipSupported) {
    void exportScorecardPng(gameCanvas).then((png) => {
      if (!png) {
        showToast('Không xuất được ảnh PNG từ khung vẽ.');
        return;
      }
      const url = URL.createObjectURL(png);
      const a = document.createElement('a');
      a.href = url;
      a.download = scorecardFileName(currentLevelTitle);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast('Đã lưu ảnh màn chơi (PNG) vào thư mục tải về.');
    });
    return;
  }
  if (clipRecorder.isRecording()) {
    clipRecorder.stop();
    return;
  }
  hideVictoryCard();
  physicsWorld.respawnPlayer(true);
  physicsWorld.wake();
  if (!clipRecorder.start(gameCanvas, (clip) => void deliverClip(clip))) {
    showToast('Trình duyệt này không quay được.');
    return;
  }
  syncRecordUi();
  gameCanvas.focus({ preventScroll: true });
  showToast(`Đang quay, tối đa ${CLIP_MAX_MS / 1000} giây. Chạm chữ "Đang quay" để dừng.`);
});
recordingPillEl.addEventListener('click', () => clipRecorder.stop());

// --- Quyển vở và danh sách "Thêm" ---
const moreMenuEl = document.querySelector('.more-menu') as HTMLDetailsElement;
function closeMoreMenu(): void {
  moreMenuEl.open = false;
}
btnOpenBook.addEventListener('click', () => {
  setBookOpen(!document.body.classList.contains('book-open'));
});
window.addEventListener('pointerdown', (e) => {
  const target = e.target as Node;
  if (moreMenuEl.open && !moreMenuEl.contains(target)) closeMoreMenu();
  if (
    document.body.classList.contains('book-open') &&
    !notebookEl.contains(target) &&
    !btnOpenBook.contains(target)
  ) {
    setBookOpen(false);
  }
});

btnRespawn.addEventListener('click', (e) => {
  blurMouseClickedButton(btnRespawn, e);
  hideVictoryCard();
  physicsWorld.respawnPlayer(true);
  gameCanvas.focus({ preventScroll: true });
});

function scheduleCvSliderRescan(): void {
  if (quadEditorOpen) return;
  setPaperDirty(true);
  if (cvRescanTimer !== null) window.clearTimeout(cvRescanTimer);
  cvRescanTimer = window.setTimeout(() => {
    cvRescanTimer = null;
    if (!quadEditorOpen && mediaStream === null) {
      runScanAndBuildGame(false, { saveAsDraft: false });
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
  labelArInterval.textContent = formatBestSec(ms / 1000, 1);
  liveArController.setIntervalMs(ms);
});

chkDebugColliders.addEventListener('change', () => {
  physicsWorld.setShowDebugColliders(chkDebugColliders.checked);
});

inputTilt.addEventListener('input', () => {
  const deg = Number(inputTilt.value);
  labelTilt.textContent = `${deg}°`;
  physicsWorld.setTiltAngle(deg);
  syncSheetTilt();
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
    syncSheetTilt();
    closeMoreMenu();
    return;
  }
  const DevOrient = DeviceOrientationEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };
  if (typeof DevOrient?.requestPermission === 'function') {
    try {
      const perm = await DevOrient.requestPermission();
      if (perm !== 'granted') {
        showToast('Điện thoại chưa cho phép đo độ nghiêng.');
        return;
      }
    } catch {
      showToast('Máy này không đo được độ nghiêng.');
      return;
    }
  }
  tiltSensorEnabled = true;
  btnTiltSensor.classList.add('active');
  btnTiltSensor.setAttribute('aria-pressed', 'true');
  closeMoreMenu();
  showToast('Giờ nghiêng điện thoại là tờ giấy nghiêng theo.');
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
  syncSheetTilt();
});

// --- Mở bàn vẽ ---
initPalette();
syncSoundUi();
syncCalibrationUi();
syncHistoryButtons();
syncTouchPadUi();
syncQuadActionButtons();
syncCampaignUi();
renderSampleList();
renderVaultList();
syncRestoreDraftButton();
setEntityPreference('auto');
setStage('draw');

if (typeof ResizeObserver === 'function') {
  new ResizeObserver(syncRenderScale).observe(gameWrapEl);
}
// Chữ viết tay trên canvas cần phông tải xong trước
void document.fonts?.load('24px "Patrick Hand"', 'Mực ơi');

if (!tryLoadLevelFromLocation(true)) {
  loadSampleByIndex(0, false, false);
  paperHistory.clear();
  syncHistoryButtons();
}

// Đăng ký PWA Service Worker chạy 100% offline trên production build (subpath-safe `./sw.js`)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
