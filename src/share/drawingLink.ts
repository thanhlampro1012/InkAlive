/**
 * Link mở một tờ giấy. Trang có sẵn trong vở chỉ cần tên trang (`#trang=whale`),
 * bản vẽ của người chơi thì mang theo toàn bộ nét bút (`#level=...`).
 */

export interface DrawingLink {
  /** Mã trang có sẵn trong vở mẫu */
  page?: string;
  /** Bản vẽ đã gói thành chuỗi */
  token?: string;
  /** Tên người gửi đặt cho bức vẽ */
  name?: string;
  /** Đường chạy kỷ lục để thách đấu */
  ghost?: string;
}

const KEYS = ['trang', 'level', 'ten', 'ghost'] as const;
const NAME_MAX = 40;

/** Tên đi qua link nên có thể bị ai đó sửa: chỉ giữ một dòng chữ ngắn. */
export function cleanName(raw: string | null | undefined): string {
  return Array.from((raw ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, NAME_MAX)
    .join('')
    .trim();
}

export function buildDrawingLink(href: string, link: DrawingLink): string {
  const base = href.split('#')[0].split('?')[0];
  const parts: string[] = [];
  if (link.page) parts.push(`trang=${encodeURIComponent(link.page)}`);
  else if (link.token) parts.push(`level=${link.token}`);
  const name = cleanName(link.name);
  if (name && !link.page) parts.push(`ten=${encodeURIComponent(name)}`);
  if (link.ghost) parts.push(`ghost=${link.ghost}`);
  return `${base}#${parts.join('&')}`;
}

export function readDrawingLink(hash: string, search: string): DrawingLink | null {
  const inHash = new URLSearchParams(hash.replace(/^#/, ''));
  const inSearch = new URLSearchParams(search);
  const get = (key: (typeof KEYS)[number]) => inHash.get(key) || inSearch.get(key) || undefined;
  const page = get('trang');
  const token = get('level');
  if (!page && !token) return null;
  return { page, token, name: cleanName(get('ten')) || undefined, ghost: get('ghost') };
}

/** Bỏ phần bản vẽ khỏi địa chỉ khi người chơi đã chuyển sang tờ khác. Trả về null nếu không có gì để bỏ. */
export function withoutDrawing(href: string): string | null {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const hashHas = KEYS.some((k) => hash.has(k));
  if (!hashHas && !KEYS.some((k) => url.searchParams.has(k))) return null;
  if (hashHas) url.hash = '';
  for (const k of KEYS) url.searchParams.delete(k);
  return `${url.pathname}${url.search}${url.hash}`;
}
