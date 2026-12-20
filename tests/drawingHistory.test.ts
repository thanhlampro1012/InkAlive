import { describe, expect, it } from 'vitest';
import { HistoryStack } from '../src/ui/drawingHistory';

describe('HistoryStack (Undo / Redo cho Studio Vẽ)', () => {
  it('hoàn tác và làm lại đúng thứ tự, xóa nhánh redo khi có thao tác vẽ mới', () => {
    const stack = new HistoryStack<string>(5);
    expect(stack.canUndo()).toBe(false);
    expect(stack.canRedo()).toBe(false);

    stack.push('S0');
    stack.push('S1');
    expect(stack.canUndo()).toBe(true);

    const afterUndo1 = stack.undo('S2');
    expect(afterUndo1).toBe('S1');
    expect(stack.canRedo()).toBe(true);

    const afterUndo2 = stack.undo('S1');
    expect(afterUndo2).toBe('S0');
    expect(stack.canUndo()).toBe(false);

    const afterRedo1 = stack.redo('S0');
    expect(afterRedo1).toBe('S1');

    // Khi vẽ nét mới từ S1, nhánh redo ('S2') phải bị xóa sạch
    stack.push('S1');
    expect(stack.canRedo()).toBe(false);
  });

  it('giới hạn bộ nhớ đúng theo maxEntries để không rò rỉ RAM', () => {
    const stack = new HistoryStack<number>(3);
    stack.push(1);
    stack.push(2);
    stack.push(3);
    stack.push(4);
    expect(stack.getCounts().undo).toBe(3);

    expect(stack.undo(5)).toBe(4);
    expect(stack.undo(4)).toBe(3);
    expect(stack.undo(3)).toBe(2);
    expect(stack.undo(2)).toBeNull();
  });
});
