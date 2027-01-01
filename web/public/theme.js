// Runs before the first paint, so the page never flashes in the wrong theme.
(function () {
  var t = 'ink';
  try { t = localStorage.getItem('theme') || 'ink'; } catch (e) {}
  if (t === 'system') t = matchMedia('(prefers-color-scheme: light)').matches ? 'paper' : 'ink';
  document.documentElement.dataset.theme = t;
})();
