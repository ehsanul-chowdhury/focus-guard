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

async function syncRulesNow() {
  const state = await getState();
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

// Storage changes can fire in quick succession (toggle + edit in the popup).
// Running syncRulesNow concurrently is unsafe: two calls can both read the
// same "existing rules" snapshot and then both try to add the same rule ids,
// so the second update fails and some rules silently never get applied.
// Chain every call onto the previous one so they always run one at a time.
let syncChain = Promise.resolve();
function syncRules() {
  syncChain = syncChain.then(syncRulesNow).catch((err) => console.error("Focus Guard: failed to sync rules", err));
  return syncChain;
}

chrome.runtime.onInstalled.addListener(syncRules);
chrome.runtime.onStartup.addListener(syncRules);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") syncRules();
});
