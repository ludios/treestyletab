(() => {
  const w = Services.wm.getMostRecentWindow('navigator:browser');
  const strip = w.document.getElementById('TabsToolbar');
  strip.style.display = '';
  strip.style.visibility = 'collapse';
  return 'visibility: ' + w.getComputedStyle(strip).visibility + ', display: ' + w.getComputedStyle(strip).display;
})();
