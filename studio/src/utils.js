/* Shared Studio utilities and canonical file-kind metadata. */

export const FILE_KINDS = {
  rich: { label: '在线文档', color: '#7655d1' },
  docx: { label: 'Word 文档', color: '#3287ff' },
  xlsx: { label: '表格', color: '#09b87c' },
  pptx: { label: '幻灯片', color: '#ff7843' },
  pdf: { label: 'PDF', color: '#fa5365' },
  md: { label: 'Markdown', color: '#525b66' },
};

export const EXTRA_GLYPH_COLORS = {
  folder: '#efa818',
  meeting: '#efa818',
  brief: '#7564eb',
  tasks: '#00b6ae',
  budget: '#3b9ae7',
  image: '#0ea5e9',
  archive: '#d97706',
  audio: '#ec4899',
  video: '#8b5cf6',
  csv: '#09b87c',
  code: '#525b66',
  text: '#64748b',
  attachment: '#576b95',
};

const ATTACHMENT_GROUPS = [
  [['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'heic', 'avif'], 'image', '图片'],
  [['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'], 'archive', '压缩包'],
  [['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'], 'audio', '音频'],
  [['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'], 'video', '视频'],
  [['csv', 'tsv'], 'csv', '表格'],
  [['json', 'yaml', 'yml', 'xml', 'toml', 'sql', 'js', 'ts', 'jsx', 'tsx', 'py', 'go', 'java', 'c', 'cpp', 'h', 'rs', 'sh', 'html', 'css', 'less'], 'code', '代码文件'],
  [['txt', 'log', 'ini', 'conf'], 'text', '文本文件'],
];

export function describeAttachment(ext) {
  const raw = (ext || '').toLowerCase();
  const normalized = ['doc', 'xls', 'ppt'].includes(raw) ? raw + 'x' : raw;
  if (Object.hasOwn(FILE_KINDS, normalized)) {
    return { kind: normalized, label: FILE_KINDS[normalized].label };
  }
  for (const [exts, kind, suffix] of ATTACHMENT_GROUPS) {
    if (exts.includes(raw)) {
      return { kind, label: raw.toUpperCase() + ' ' + suffix };
    }
  }
  return { kind: 'attachment', label: raw ? raw.toUpperCase() + ' 文件' : '附件文件' };
}

export function formatTimestamp(value, fallback = '—') {
  if (value == null) return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  const pad = n => String(n).padStart(2, '0');
  const md = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.getFullYear() === new Date().getFullYear() ? md : `${date.getFullYear()}-${md}`;
}

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none;left:-9999px';
    document.body.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
