/** Desktop sidebar collapsed state, saved in localStorage and mirrored on <html>. */
export const SIDEBAR_STORAGE_KEY = "sidebar-collapsed";
/** Also named by the `sidebar-collapsed` variant in globals.css. */
export const SIDEBAR_COLLAPSED_ATTRIBUTE = "data-sidebar-collapsed";

/** Runs in <head> before first paint, so a collapsed sidebar never flashes expanded. */
export const SIDEBAR_INIT_SCRIPT = `try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_STORAGE_KEY)})==="1")document.documentElement.setAttribute(${JSON.stringify(SIDEBAR_COLLAPSED_ATTRIBUTE)},"")}catch(e){}`;
