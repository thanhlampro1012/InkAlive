import { describe, expect, it } from 'vitest';
import { buildDrawingLink, cleanName, readDrawingLink, withoutDrawing } from '../src/share/drawingLink';

const HOME = 'https://vidu.vn/InkAlive/?x=1#level=cu';
const read = (url: string) => readDrawingLink(new URL(url).hash, new URL(url).search);

describe('link bản vẽ', () => {
  it('trang có sẵn chỉ cần tên trang', () => {
    const url = buildDrawingLink(HOME, { page: 'whale', name: 'bỏ qua' });
    expect(url).toBe('https://vidu.vn/InkAlive/#trang=whale');
    expect(read(url)).toEqual({ page: 'whale', token: undefined, name: undefined, ghost: undefined });
  });

  it('bản vẽ riêng mang theo nét, tên và lời thách đấu', () => {
    const url = buildDrawingLink(HOME, { token: 'QAbc-_9', name: 'Con mèo & cá', ghost: 'G1_xyz' });
    expect(read(url)).toEqual({ page: undefined, token: 'QAbc-_9', name: 'Con mèo & cá', ghost: 'G1_xyz' });
  });

  it('đọc được link kiểu cũ và kiểu đặt sau dấu hỏi', () => {
    expect(read('https://vidu.vn/#level=AwJ1&ghost=G1_a')?.token).toBe('AwJ1');
    expect(read('https://vidu.vn/?level=AwJ1')?.token).toBe('AwJ1');
    expect(read('https://vidu.vn/#ghost=G1_a')).toBeNull();
  });

  it('tên quá dài hoặc có ký tự lạ thì được làm gọn', () => {
    expect(cleanName('  một\n\tdòng  ')).toBe('một dòng');
    expect(Array.from(cleanName('ê'.repeat(90)))).toHaveLength(40);
    expect(cleanName(null)).toBe('');
  });

  it('gỡ bản vẽ khỏi địa chỉ mà giữ phần khác', () => {
    expect(withoutDrawing('https://vidu.vn/a/?ref=1&level=b#trang=whale')).toBe('/a/?ref=1');
    expect(withoutDrawing('https://vidu.vn/a/?ref=1')).toBeNull();
  });
});
