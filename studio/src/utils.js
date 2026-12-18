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
};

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
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
