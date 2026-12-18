// Only warm public assets. Resolving a file or requesting /example/editor
// here would start a user session and could affect recent files or drafts.
const apps = new Map([
  ['xlsx', ['spreadsheeteditor', 'cell']],
  ['docx', ['documenteditor', 'word']],
  ['pptx', ['presentationeditor', 'slide']],
]);
const warmed = new Set();
let timer;

export function cancelWarmup() {
  clearTimeout(timer);
}

export function warmOffice(ext) {
  cancelWarmup();
  const connection = navigator.connection;
  if (!apps.has(ext) || warmed.has(ext) || connection?.saveData ||
      ['slow-2g', '2g', '3g'].includes(connection?.effectiveType)) return;
  timer = setTimeout(async () => {
    if (document.hidden) return;
    warmed.add(ext);
    const [app, sdk] = apps.get(ext);
    const entry = '/web-apps/apps/' + app + '/main/index.html';
    try {
      // Follow the same version redirect as DocsAPI, including after upgrades.
      const response = await fetch(entry, { method: 'HEAD', mode: 'same-origin', priority: 'low' });
      if (!response.ok || !new URL(response.url).pathname.endsWith(entry)) return;
      for (const path of ['app.js', 'app.css', '../../../../sdkjs/' + sdk + '/sdk-all-min.js',
        '../../../../sdkjs/' + sdk + '/sdk-all.js', '../../../../sdkjs/common/libfont/engine/fonts.wasm']) {
        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.href = new URL(path, response.url).href;
        document.head.appendChild(link);
      }
    } catch {
      warmed.delete(ext);
    }
  }, 180);
}
