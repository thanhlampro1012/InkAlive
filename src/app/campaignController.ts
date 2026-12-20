/**
 * Bộ quản lý Chiến dịch 12 màn (3 Chapter, Huy chương Vàng/Bạc/Đồng) & Ghost Challenge (v6).
 */

import {
  computeCampaignMedal,
  loadCampaignRecord,
  saveCampaignRecord,
  type CampaignMedal,
  type CampaignRecord,
  type GhostFrame
} from '../game/vaultStore';
import { SAMPLE_SHEETS } from '../vision/sampleSheets';
import { decodeGhostChallenge, encodeGhostChallenge } from '../share/ghostCodec';

export interface CampaignState {
  active: boolean;
  currentIndex: number;
  accumulatedSec: number;
  accumulatedStars: number;
}

export interface CampaignWinOutcome {
  isCampaignActive: boolean;
  campaignFinished: boolean;
  nextIndex: number | null;
  totalSec: number;
  totalStars: number;
  medal: CampaignMedal | null;
  isNewBest: boolean;
  record: CampaignRecord | null;
}

export class CampaignController {
  private state: CampaignState = {
    active: false,
    currentIndex: 0,
    accumulatedSec: 0,
    accumulatedStars: 0
  };

  private activeChallenge: {
    label: string;
    mode: 'ball' | 'vehicle';
    timeSec: number;
    stars: 1 | 2 | 3;
    frames: GhostFrame[];
    token: string;
  } | null = null;

  private ghostVisible = true;

  public isCampaignActive(): boolean {
    return this.state.active;
  }

  public getState(): CampaignState {
    return { ...this.state };
  }

  public getRecord(): CampaignRecord | null {
    return loadCampaignRecord();
  }

  public isGhostVisible(): boolean {
    return this.ghostVisible;
  }

  public toggleGhostVisible(): boolean {
    this.ghostVisible = !this.ghostVisible;
    return this.ghostVisible;
  }

  public getActiveChallenge() {
    return this.activeChallenge;
  }

  public clearChallenge(): void {
    this.activeChallenge = null;
  }

  public loadChallengeToken(token: string, label = 'VS'): boolean {
    const decoded = decodeGhostChallenge(token);
    if (!decoded || decoded.frames.length < 2) return false;
    this.activeChallenge = {
      label,
      mode: decoded.mode,
      timeSec: decoded.timeSec,
      stars: decoded.stars,
      frames: decoded.frames,
      token: token.trim()
    };
    return true;
  }

  public createChallengeToken(
    mode: 'ball' | 'vehicle',
    timeSec: number,
    stars: 1 | 2 | 3,
    frames: GhostFrame[]
  ): string | null {
    if (frames.length < 2 || timeSec <= 0) return null;
    return encodeGhostChallenge({ mode, timeSec, stars, frames });
  }

  public startCampaign(): number {
    this.state = {
      active: true,
      currentIndex: 0,
      accumulatedSec: 0,
      accumulatedStars: 0
    };
    return 0;
  }

  public cancelCampaign(): void {
    this.state.active = false;
  }

  public syncCurrentLevelIndex(idx: number): void {
    if (this.state.active && idx !== this.state.currentIndex) {
      // Nếu người chơi tự chuyển sang màn khác ngoài thứ tự Chiến dịch -> hủy chế độ Campaign Run
      this.state.active = false;
    }
  }

  public onLevelWon(elapsedSec: number, stars: 1 | 2 | 3): CampaignWinOutcome {
    if (!this.state.active) {
      return {
        isCampaignActive: false,
        campaignFinished: false,
        nextIndex: null,
        totalSec: elapsedSec,
        totalStars: stars,
        medal: null,
        isNewBest: false,
        record: this.getRecord()
      };
    }

    this.state.accumulatedSec = Math.round((this.state.accumulatedSec + elapsedSec) * 100) / 100;
    this.state.accumulatedStars += stars;
    const totalLevels = SAMPLE_SHEETS.length;

    if (this.state.currentIndex + 1 >= totalLevels) {
      const totalSec = this.state.accumulatedSec;
      const totalStars = this.state.accumulatedStars;
      this.state.active = false;
      const saved = saveCampaignRecord(totalSec, totalStars, totalLevels);
      return {
        isCampaignActive: true,
        campaignFinished: true,
        nextIndex: null,
        totalSec,
        totalStars,
        medal: computeCampaignMedal(totalSec, totalStars, totalLevels),
        isNewBest: saved.isNewBest,
        record: saved.record
      };
    }

    return {
      isCampaignActive: true,
      campaignFinished: false,
      nextIndex: this.state.currentIndex + 1,
      totalSec: this.state.accumulatedSec,
      totalStars: this.state.accumulatedStars,
      medal: null,
      isNewBest: false,
      record: this.getRecord()
    };
  }

  public advanceToNext(): number | null {
    if (!this.state.active) return null;
    if (this.state.currentIndex + 1 >= SAMPLE_SHEETS.length) return null;
    this.state.currentIndex += 1;
    return this.state.currentIndex;
  }

  public formatMedalLabel(medal: CampaignMedal): string {
    if (medal === 'gold') return 'Huy chương VÀNG';
    if (medal === 'silver') return 'Huy chương BẠC';
    return 'Huy chương ĐỒNG';
  }
}
