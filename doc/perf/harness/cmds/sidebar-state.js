(() => {
  const w = Services.wm.getMostRecentWindow('navigator:browser');
  const sc = w.SidebarController;
  return JSON.stringify({ isOpen: sc.isOpen, current: sc.currentID });
})();
