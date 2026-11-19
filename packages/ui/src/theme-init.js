// Applied before first paint (no flash). Loaded as an external script so the strict CSP needs no 'unsafe-inline'.
;(function () {
  var mode = 'system',
    style = 'modern'
  try {
    mode = localStorage.getItem('diu.theme') || 'system'
    style = localStorage.getItem('diu.style') || 'modern'
  } catch (e) {}
  var dark =
    mode === 'dark' ||
    (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
  document.documentElement.setAttribute('data-style', style)
})()
