// Shared by Studio and the Office frame. Run before styles and editor startup.
(() => {
  const key = 'magicdoc.appearance';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const office = document.currentScript.hasAttribute('data-office');
  const normalize = value => ['dark', 'light'].includes(value) ? value : 'system';
  let mode = 'system';
  try { mode = normalize(localStorage.getItem(key)); } catch {}

  function apply() {
    const dark = mode === 'dark' || (mode === 'system' && system.matches);
    const root = document.documentElement;
    root.dataset.appearance = mode;
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#111111' : '#f4f5f4');
    if (office) {
      const id = dark ? 'theme-night' : 'theme-white';
      const themes = window.Common?.UI?.Themes;
      if (themes?.api) themes.setTheme(id);
      else {
        // The native bootstrap reads this key before its controller exists.
        try { localStorage.setItem('ui-theme-id', id); } catch {}
      }
    }
    window.dispatchEvent(new Event('magicdoc:appearance'));
  }
  window.magicdocAppearance = {
    get: () => mode,
    set(value) {
      mode = normalize(value);
      try { localStorage.setItem(key, mode); } catch {}
      apply();
    },
  };
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      mode = normalize(event.newValue);
      apply();
    }
  });
})();
