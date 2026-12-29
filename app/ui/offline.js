// Says whether the app will really open without a connection.
export function watchOffline(node) {
  const set = (text, state) => { node.textContent = text; node.dataset.state = state; };
  if (location.protocol === "file:") return set("Works offline: this is one file", "yes");
  // The single-file copy has no manifest link and no service worker beside it.
  if (!document.querySelector('link[rel="manifest"]')) return set("One file: save it to use offline", "part");
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return set("Needs this server: offline copy not available here", "no");

  let saved = false;
  const show = () => {
    if (saved) set(navigator.onLine ? "Works offline: saved on this device" : "Offline now, using the saved copy", "yes");
    else set("Saving a copy for offline use", "part");
  };
  addEventListener("online", show);
  addEventListener("offline", show);
  show();
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
    .then(() => navigator.serviceWorker.ready)
    .then(() => { saved = true; show(); })
    .catch(() => set("Offline copy could not be saved", "no"));
}
