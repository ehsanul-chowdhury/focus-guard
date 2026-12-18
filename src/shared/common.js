// Shared helpers used by both the background service worker and the popup.

// Hardcoded — always blocked whenever Focus Mode is on. Not user-editable,
// so it can never be accidentally bypassed.
const AI_SITES = [
  "chat.openai.com",
  "chatgpt.com",
  "openai.com",
  "claude.ai",
  "anthropic.com",
  "gemini.google.com",
  "bard.google.com",
  "aistudio.google.com",
  "notebooklm.google.com",
  "labs.google",
  "copilot.microsoft.com",
  "perplexity.ai",
  "poe.com",
  "character.ai",
  "you.com",
  "pi.ai",
  "inflection.ai",
  "grok.com",
  "x.ai",
  "meta.ai",
  "deepseek.com",
  "phind.com",
  "blackbox.ai",
  "mistral.ai",
  "le-chat.mistral.ai",
  "cohere.com",
  "huggingface.co",
  "together.ai",
  "groq.com",
  "qwen.ai",
  "tongyi.com",
  "kimi.moonshot.cn",
  "chatglm.cn",
  "yiyan.baidu.com",
  "githubcopilot.com",
  "cursor.com",
  "cursor.sh",
  "v0.dev",
  "replit.com",
  "windsurf.com",
  "codeium.com",
  "stability.ai",
  "civitai.com",
  "midjourney.com",
  "runwayml.com",
  "leonardo.ai",
  "ideogram.ai",
  "suno.com",
  "udio.com",
  "elevenlabs.io",
  "synthesia.io",
  "jasper.ai",
  "copy.ai",
  "writesonic.com",
  "quillbot.com",
  "otter.ai",
  "fireflies.ai"
];

// URL substrings (not full domains) that identify an AI feature bolted onto a
// site that otherwise has to stay reachable — e.g. Google's "AI Mode" tab
// lives at google.com/search?...udm=50, so blocking google.com outright
// would take down normal search too. Matched as a plain urlFilter substring.
const AI_URL_PATTERNS = [
  "udm=50", // Google Search "AI Mode"
  "udm=51", // Google Search AI Mode variants
  "google.com/search?*ai_mode",
  "bing.com/chat",
  "bing.com/copilot",
  "duckduckgo.com/?*ia=chat",
  "duckduckgo.com/duckchat"
];

// Music Block Mode: the YouTube Music site itself is blocked by domain. Music
// videos on regular YouTube are caught by youtube-page.js.
const MUSIC_SITES = ["music.youtube.com"];

// Where blocked YouTube pages and music go.
const YT_SUBSCRIPTIONS_URL = "https://www.youtube.com/feed/subscriptions";

// Clean YouTube options, shown in the popup in this order. youtube-bridge.js
// injects the CSS for an option only while it is on.
const YT_OPTIONS = [
  { key: "ytHideHome", label: "Hide home (go to Subscriptions)" },
  { key: "ytHideShorts", label: "Hide Shorts" },
  { key: "ytHideSidebar", label: "Hide video sidebar" },
  { key: "ytHideRecommended", label: "Hide recommended", parent: "ytHideSidebar" },
  { key: "ytHidePlaylist", label: "Hide playlist", parent: "ytHideSidebar" },
  { key: "ytHideComments", label: "Hide comments" },
  { key: "ytHideMixes", label: "Hide Mixes" },
  { key: "ytHideAi", label: "Hide AI slop" },
  { key: "ytHideExplore", label: "Hide Explore & Trending" }
];

const DEFAULT_STATE = {
  enabled: false,
  blockMusic: false,
  ...Object.fromEntries(YT_OPTIONS.map((o) => [o.key, false])),
  allowList: [],
  autoRedirect: false,
  redirectUrl: ""
};

function normalizeRedirectUrl(input) {
  let s = input.trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    return new URL(s).href;
  } catch {
    return "";
  }
}

function normalizeDomain(input) {
  let s = input.trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^https?:\/\//, "");
  s = s.replace(/^www\./, "");
  s = s.split("/")[0];
  s = s.split("?")[0];
  s = s.split(":")[0];
  return s;
}

async function getState() {
  const stored = await chrome.storage.local.get(DEFAULT_STATE);
  return { ...DEFAULT_STATE, ...stored };
}

async function setState(partial) {
  const current = await getState();
  const next = { ...current, ...partial };
  await chrome.storage.local.set(next);
  return next;
}
