(() => {
  const w = Services.wm.getMostRecentWindow('navigator:browser');
  const strip = w.document.getElementById('TabsToolbar');
  strip.style.display = 'none';
  return 'hidden: ' + w.getComputedStyle(strip).display;
})();
