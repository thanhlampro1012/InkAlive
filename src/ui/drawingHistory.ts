/**
 * Quản lý lịch sử Hoàn tác / Làm lại (Undo / Redo) gọn nhẹ, không phụ thuộc DOM:
 * Lưu tối đa `maxEntries` snapshot bản vẽ dưới dạng typed-array để hoàn tác mọi nét vẽ,
 * xóa giấy, nắn góc Homography hoặc nạp tờ mẫu.
 */

export class HistoryStack<T> {
  private readonly maxEntries: number;
  private undoList: T[] = [];
  private redoList: T[] = [];

  constructor(maxEntries = 20) {
    this.maxEntries = Math.max(2, maxEntries);
  }

  public push(state: T): void {
    this.undoList.push(state);
    if (this.undoList.length > this.maxEntries) {
      this.undoList.shift();
    }
    this.redoList.length = 0;
  }

  public canUndo(): boolean {
    return this.undoList.length > 0;
  }

  public canRedo(): boolean {
    return this.redoList.length > 0;
  }

  public undo(currentState: T): T | null {
    const prev = this.undoList.pop();
    if (prev === undefined) return null;
    this.redoList.push(currentState);
    if (this.redoList.length > this.maxEntries) {
      this.redoList.shift();
    }
    return prev;
  }

  public redo(currentState: T): T | null {
    const next = this.redoList.pop();
    if (next === undefined) return null;
    this.undoList.push(currentState);
    if (this.undoList.length > this.maxEntries) {
      this.undoList.shift();
    }
    return next;
  }

  public clear(): void {
    this.undoList.length = 0;
    this.redoList.length = 0;
  }

  public getCounts(): { undo: number; redo: number } {
    return { undo: this.undoList.length, redo: this.redoList.length };
  }
}
