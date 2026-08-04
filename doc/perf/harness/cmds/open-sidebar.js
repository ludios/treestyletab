(() => {
  const w = Services.wm.getMostRecentWindow('navigator:browser');
  w.SidebarController.show('treestyletab_piro_sakura_ne_jp-sidebar-action');
  return 'show requested';
})();
