// A file, not an inline script: the site's CSP allows none. Runs before first paint; ui/theme.ts writes the key.
try {
  var t = localStorage.getItem('shots.theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch {
  // Storage refused (private mode, a sandbox): the media query decides.
}
