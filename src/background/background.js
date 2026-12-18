importScripts("/src/shared/common.js");

function buildRules(state) {
  const rules = [];
  let id = 1;

  const redirectUrl = state.autoRedirect ? normalizeRedirectUrl(state.redirectUrl) : "";
  const defaultAction = redirectUrl ? { type: "redirect", redirect: { url: redirectUrl } } : { type: "block" };

  // YouTube rules work on their own, with or without Focus Mode. They redirect
  // at the network level, so the page we're leaving never loads at all.
  // Priority 3 so the allow list can't override them. (In-page clicks that
  // don't reload are handled by youtube-bridge.js / youtube-page.js.)
  const toSubs = { type: "redirect", redirect: { url: YT_SUBSCRIPTIONS_URL } };
  const ytPages = [];
  if (state.ytHideHome) ytPages.push("/?(\\?.*)?");
  if (state.ytHideShorts) ytPages.push("/shorts(/.*)?");
  if (state.ytHideExplore) ytPages.push("/feed/(explore|trending).*");
  if (ytPages.length) {
    rules.push({
      id: id++,
      priority: 3,
      action: toSubs,
      condition: {
        regexFilter: `^https://(www\\.|m\\.)?youtube\\.com(${ytPages.join("|")})$`,
        resourceTypes: ["main_frame"]
      }
    });
  }

  if (state.blockMusic) {
    rules.push({
      id: id++,
      priority: 3,
      action: toSubs,
      condition: { requestDomains: MUSIC_SITES, resourceTypes: ["main_frame"] }
    });
  }

  if (!state.enabled) return rules;

  // Block (or redirect) everything by default.
  rules.push({
    id: id++,
    priority: 1,
    action: defaultAction,
    condition: { resourceTypes: ["main_frame"] }
  });

  // Let the allowed sites through, plus the redirect target itself (so it
  // doesn't bounce back into the default rule above). One rule covers every
  // domain via requestDomains — far cheaper to store/match/update than one
  // urlFilter rule per domain.
  const allowDomains = [...state.allowList];
  if (redirectUrl) allowDomains.push(new URL(redirectUrl).hostname);
  if (allowDomains.length) {
    rules.push({
      id: id++,
      priority: 2,
      action: { type: "allow" },
      condition: { requestDomains: allowDomains, resourceTypes: ["main_frame"] }
    });
  }

  // AI sites can never be allow-listed. They still get redirected (instead of
  // a blank blocked page) when auto-redirect is on, same as everything else —
  // but this rule's priority beats the allow-list rule above, so adding an
  // AI site to the allow list can't let it through. One rule for the whole
  // AI_SITES list, same requestDomains trick.
  rules.push({
    id: id++,
    priority: 3,
    action: defaultAction,
    condition: { requestDomains: AI_SITES, resourceTypes: ["main_frame"] }
  });

  // AI features bolted onto otherwise-fine sites (e.g. Google Search's "AI
  // Mode"), matched by URL pattern instead of domain so the rest of the host
  // site stays usable. Patterns can't be merged into one rule like domains
  // can, but there are few enough of these that it doesn't matter.
  for (const pattern of AI_URL_PATTERNS) {
    rules.push({
      id: id++,
      priority: 3,
      action: defaultAction,
      condition: { urlFilter: pattern, resourceTypes: ["main_frame"] }
    });
  }

  return rules;
}

// Skip the update entirely if the rules we'd install are identical to what's
// already active — avoids a round trip to Chrome on every unrelated storage
// write (e.g. re-rendering after a no-op change).
let lastRulesJSON = null;

async function syncRulesNow(state) {
  const newRules = buildRules(state);
  const newRulesJSON = JSON.stringify(newRules);

  if (newRulesJSON === lastRulesJSON) return;

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules: newRules
  });

  lastRulesJSON = newRulesJSON;
}

// ---- YouTube content scripts -----------------------------------------------
// Registered only while an option that needs them is on, so YouTube tabs carry
// no extension code at all otherwise. The heavier page-world script is
// registered only for Block music / Hide AI slop.

const YT_MATCHES = ["https://www.youtube.com/*", "https://m.youtube.com/*"];

const YT_SCRIPTS = {
  bridge: {
    id: "yt-bridge",
    matches: YT_MATCHES,
    js: ["src/shared/common.js", "src/content/youtube-bridge.js"],
    runAt: "document_start",
    // Set by the script itself; used to avoid injecting it twice into a tab.
    marker: "__focusGuardBridge",
    world: "ISOLATED"
  },
  page: {
    id: "yt-page",
    matches: YT_MATCHES,
    js: ["src/content/youtube-page.js"],
    runAt: "document_start",
    marker: "__focusGuardPage",
    world: "MAIN"
  }
};

function wantedScripts(state) {
  const wanted = [];
  if (state.blockMusic || YT_OPTIONS.some((o) => state[o.key])) wanted.push(YT_SCRIPTS.bridge);
  if (state.blockMusic || state.ytHideAi) wanted.push(YT_SCRIPTS.page);
  return wanted;
}

async function syncScriptsNow(state) {
  const wanted = wantedScripts(state);
  const registered = await chrome.scripting.getRegisteredContentScripts();
  const registeredIds = new Set(registered.map((s) => s.id));
  const wantedIds = new Set(wanted.map((s) => s.id));

  const remove = [...registeredIds].filter((id) => !wantedIds.has(id));
  const add = wanted.filter((s) => !registeredIds.has(s.id));

  if (remove.length) await chrome.scripting.unregisterContentScripts({ ids: remove });
  if (add.length) {
    await chrome.scripting.registerContentScripts(
      add.map(({ id, matches, js, runAt, world }) => ({ id, matches, js, runAt, world }))
    );
    await injectIntoOpenTabs(add);
  }
}

// Registered scripts only reach pages loaded afterwards, so add newly
// enabled ones to YouTube tabs that are already open (skipping tabs that
// still have a copy running from earlier).
async function injectIntoOpenTabs(scripts) {
  const tabs = await chrome.tabs.query({ url: YT_MATCHES });
  for (const tab of tabs) {
    for (const s of scripts) {
      const target = { tabId: tab.id };
      try {
        const [res] = await chrome.scripting.executeScript({
          target,
          world: s.world,
          func: (marker) => Boolean(globalThis[marker]),
          args: [s.marker]
        });
        if (!res?.result) await chrome.scripting.executeScript({ target, world: s.world, files: s.js });
      } catch {
        // Tab closed or not scriptable right now; it gets the script on reload.
      }
    }
  }
}

// ---- Sync ------------------------------------------------------------------

// Storage changes can fire in quick succession (toggle + edit in the popup).
// Running a sync concurrently is unsafe: two calls can both read the same
// "existing rules" snapshot and then both try to add the same rule ids, so
// the second update fails and some rules silently never get applied. Chain
// every call onto the previous one so they always run one at a time.
let syncChain = Promise.resolve();
function sync() {
  syncChain = syncChain
    .then(async () => {
      const state = await getState();
      await syncRulesNow(state);
      await syncScriptsNow(state);
    })
    .catch((err) => console.error("Focus Guard: failed to sync", err));
  return syncChain;
}

chrome.runtime.onInstalled.addListener(async () => {
  // Re-register from scratch so an update never keeps stale script definitions.
  const registered = await chrome.scripting.getRegisteredContentScripts();
  if (registered.length) await chrome.scripting.unregisterContentScripts();
  sync();
});
chrome.runtime.onStartup.addListener(sync);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") sync();
});
