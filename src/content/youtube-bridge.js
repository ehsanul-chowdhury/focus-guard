// Runs in the extension's isolated world on YouTube (after common.js).
// Kept deliberately light: no timers and no page-wide observers. It injects
// one <style> holding only the rules for options that are on, handles the
// redirects on navigation, and passes the music flag to youtube-page.js
// (which does the music detection, since it needs YouTube's own page data).

globalThis.__focusGuardBridge = true; // lets the background skip re-injecting

const SUBSCRIPTIONS = "/feed/subscriptions";

// Rules per option. Anything using :has() is costly on YouTube's huge DOM, so
// those are kept few and anchored with ">" where possible — and none of this
// is in the page at all unless its option is on.
const YT_CSS = {
  ytHideHome: `
    ytd-browse[page-subtype="home"] ytd-rich-grid-renderer { display: none !important; }`,
  ytHideSidebar: `
    ytd-watch-flexy #secondary { display: none !important; }`,
  ytHideRecommended: `
    ytd-watch-flexy #related, .ytp-endscreen-content, .ytp-ce-element,
    .ytp-fullscreen-grid { display: none !important; }`,
  ytHidePlaylist: `
    ytd-watch-flexy #playlist { display: none !important; }`,
  ytHideShorts: `
    ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], grid-shelf-view-model,
    ytd-mini-guide-entry-renderer[aria-label="Shorts"], yt-tab-shape[tab-title="Shorts"],
    ytd-guide-entry-renderer:has(> a[title="Shorts"]),
    ytd-rich-section-renderer:has(> #content > ytd-rich-shelf-renderer[is-shorts]),
    ytd-video-renderer:has(a#thumbnail[href^="/shorts/"]) { display: none !important; }`,
  ytHideComments: `
    ytd-comments#comments,
    ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"],
    #comments-button { display: none !important; }`,
  ytHideMixes: `
    ytd-radio-renderer, ytd-compact-radio-renderer,
    ytd-rich-item-renderer:has(a[href*="start_radio=1"]),
    yt-lockup-view-model:has(> div > a[href*="start_radio=1"]) { display: none !important; }`,
  ytHideAi: `
    [data-fg-ai] { display: none !important; }`,
  ytHideExplore: `
    ytd-guide-entry-renderer:has(> a[href^="/feed/trending"]),
    ytd-guide-entry-renderer:has(> a[href^="/feed/explore"]),
    ytd-mini-guide-entry-renderer[aria-label="Explore"] { display: none !important; }`
};

// Always added while Block music is on (not one of YT_OPTIONS).
const MUSIC_CSS = `
  [data-fg-music] { display: none !important; }
  ytd-radio-renderer, ytd-compact-radio-renderer,
  ytd-rich-item-renderer:has(a[href*="start_radio=1"]),
  yt-lockup-view-model:has(> div > a[href*="start_radio=1"]),
  ytd-guide-entry-renderer:has(> a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"]),
  ytd-guide-entry-renderer:has(> a[href^="https://music.youtube.com"]) { display: none !important; }`;

let settings = {};
const style = document.createElement("style");
style.id = "focus-guard-youtube";

function apply() {
  style.textContent =
    YT_OPTIONS.filter((o) => settings[o.key])
      .map((o) => YT_CSS[o.key])
      .join("\n") +
    (settings.blockMusic ? MUSIC_CSS : "") +
    // Videos still being checked stay invisible (but keep their space).
    (settings.blockMusic || settings.ytHideAi ? "\n[data-fg-pending] { opacity: 0 !important; }" : "");
  if (!style.isConnected) document.documentElement.appendChild(style);

  // Flags read by youtube-page.js (YouTube's page world can't read settings).
  const ds = document.documentElement.dataset;
  if (settings.blockMusic) ds.fgBlockMusic = "1";
  else delete ds.fgBlockMusic;
  if (settings.ytHideAi) ds.fgHideAi = "1";
  else delete ds.fgHideAi;

  checkRedirect();
}

function redirectTarget(path) {
  if (settings.ytHideHome && path === "/") return SUBSCRIPTIONS;
  if (settings.ytHideExplore && /^\/feed\/(explore|trending)/.test(path)) return SUBSCRIPTIONS;
  if (settings.ytHideShorts && /^\/shorts(\/|$)/.test(path)) return SUBSCRIPTIONS;
  return null;
}

function checkRedirect() {
  const target = redirectTarget(location.pathname);
  if (target) location.replace(target);
}

// Catch clicks on the logo / Home / Shorts before YouTube navigates in-page,
// so there's no flash of the page we're about to leave.
document.addEventListener(
  "click",
  (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || a.origin !== location.origin) return;
    const target = redirectTarget(a.pathname);
    if (!target) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    location.assign(target);
  },
  true
);

document.addEventListener("yt-navigate-finish", checkRedirect);
window.addEventListener("popstate", checkRedirect);

getState().then((s) => {
  settings = s;
  apply();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const [k, v] of Object.entries(changes)) settings[k] = v.newValue;
  apply();
});
