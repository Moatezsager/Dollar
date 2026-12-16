try {
  const saved = localStorage.getItem('colorTheme');
  // A saved manual choice wins; otherwise respect the phone's setting.
  document.documentElement.dataset.theme =
    saved === 'light' || saved === 'dark'
      ? saved
      : (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
} catch {
  // Embedded browsers may deny persistent storage; default stays dark.
}
