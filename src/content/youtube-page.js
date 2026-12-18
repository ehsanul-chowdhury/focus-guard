// Runs in YouTube's own page world (it needs YouTube's player and API config).
// Handles two switches, read from <html> attributes set by youtube-bridge.js:
//   data-fg-block-music  -> Block music
//   data-fg-hide-ai      -> Hide AI slop
// For each: an open matching video stops and goes to Subscriptions, and
// matching videos in lists are tagged data-fg-music / data-fg-ai, which the
// bridge's CSS hides. Music artist channel pages go to Subscriptions too.
//
// Accuracy: each video is looked up once and the answer is remembered.
//   Music  = YouTube's own category is "Music" (or it's an official music
//            video / Topic / VEVO channel), plus unmistakable song titles.
//   AI     = YouTube's own "altered or fully generated" disclosure, or clear
//            AI-generation signs in title/hashtags/description (not counted
//            for tutorials or Education / Science & Tech videos), or a
//            channel that already had 2+ AI videos.
// Each lookup asks YouTube for only the few fields needed (a field mask), so
// it is a few hundred bytes, not the full ~500 KB page data.
//
// Cost: nothing runs while both switches are off or the tab is in the
// background. Only new or changed list items are looked at.
(() => {
  if (window.__focusGuardPage) return; // already running in this tab
  window.__focusGuardPage = true;

  const SUBSCRIPTIONS = "/feed/subscriptions";
  const ds = document.documentElement.dataset;
  const musicOn = () => ds.fgBlockMusic === "1";
  const aiOn = () => ds.fgHideAi === "1";
  const anyOn = () => musicOn() || aiOn();

  // Videos that are always allowed, even with Block music / Hide AI slop on.
  // Add more by their video ID (the part after "watch?v=").
  const ALLOWED_VIDEOS = new Set(["UfcAVejslrU"]);

  // ---- Signals -------------------------------------------------------------

  // Titles that are music no matter what category the uploader picked.
  const MUSIC_TITLE = new RegExp(
    [
      "official (music )?video",
      "official (lyric|audio|visuali[sz]er)",
      "\\blyrics?\\b",
      "[(\\[](official )?audio[)\\]]",
      "visuali[sz]er",
      "music video",
      "\\bm/v\\b",
      "[(\\[]mv[)\\]]",
      "\\b(ft|feat)\\.",
      "\\bremix\\b",
      "\\blo-?fi\\b",
      "nightcore",
      "slowed",
      "8d audio",
      "\\bsongs?\\b",
      "\\bkaraoke\\b",
      "full album",
      "\\bjukebox\\b",
      "\\bgaan\\b",
      "\\bnasheed\\b",
      "\\bmashup\\b",
      "\\bplaylist\\b.*\\b(hits|vibes|chill)\\b"
    ].join("|"),
    "i"
  );
  const MUSIC_CHANNEL = / - topic\b|vevo\b/i;
  const ARTIST_BADGE = ".badge-style-type-verified-artist";

  // Signs that a video *is* AI-generated (not that it talks about AI).
  const AI_MADE = new RegExp(
    [
      "#ai(video|videos|animation|art|generated|story|stories|shorts?|film|movie|cat|cats|baby|music|song|cover|asmr|comedy|cartoon|kids?)\\b",
      "#(sora|sora2|veo|veo3|midjourney|klingai|kling|runwayml|hailuo|pika|luma|aigc)\\b",
      "\\bai[- ]generated\\b",
      "\\bgenerated (with|by|using) ai\\b",
      "\\bmade (with|by|using) ai\\b",
      "\\bcreated (with|by|using) ai\\b",
      "\\b(fully|digitally) generated\\b",
      "\\bai[- ](animation|animated|story|stories|cat|baby|movie|film|short film|cartoon|asmr)\\b"
    ].join("|"),
    "i"
  );
  // ...but leave tutorials/news about AI tools alone.
  const AI_ABOUT =
    /\b(tutorial|how to|course|explained|lecture|review|news|guide|tips|step by step|in hindi|for beginners)\b/i;
  const AI_SAFE_CATEGORY = new Set(["Education", "Science & Technology", "Howto & Style", "News & Politics"]);

  const looksAI = (text) => AI_MADE.test(text) && !AI_ABOUT.test(text);
  // YouTube's own disclosure: "Sounds or visuals were altered or fully
  // generated" / "Made with AI". ("Auto-dubbed" notes don't count.)
  const AI_LABEL = /altered or fully generated|made with ai/i;

  // ---- Cache: videoId -> bits --------------------------------------------
  const MUSIC = 1,
    AI = 2,
    AI_CHECKED = 4;
  const CACHE_KEY = "fgVideoCache2";
  const CACHE_MAX = 2000;
  const CHANNEL_KEY = "fgAiChannels"; // channel -> number of AI videos seen
  const load = (k) => {
    try {
      return new Map(Object.entries(JSON.parse(localStorage.getItem(k) || "{}")));
    } catch {
      return new Map();
    }
  };
  const cache = load(CACHE_KEY);
  const aiChannels = load(CHANNEL_KEY);
  for (const old of ["fgMusicCache", "fgVideoCache"]) localStorage.removeItem(old); // older caches

  // Written to localStorage only when the tab is hidden or closed, not after
  // every lookup, so the whole cache isn't re-serialized while browsing.
  let dirty = false;
  function save() {
    dirty = true;
  }
  function flush() {
    if (!dirty) return;
    dirty = false;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(cache)));
      localStorage.setItem(CHANNEL_KEY, JSON.stringify(Object.fromEntries(aiChannels)));
    } catch {}
  }
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());

  function remember(id, bits, channel) {
    cache.set(id, bits);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    if (channel && bits & AI) aiChannels.set(channel, (aiChannels.get(channel) || 0) + 1);
    save();
  }
  const channelIsAI = (channel) => channel && (aiChannels.get(channel) || 0) >= 2;

  // ---- Lookups (max 4 at a time, de-duplicated) -----------------------------

  const queue = [];
  const waiting = new Map(); // id -> callbacks
  let active = 0;

  function lookup(id, needAI, channel, cb) {
    if (waiting.has(id)) return waiting.get(id).push(cb);
    waiting.set(id, [cb]);
    queue.push([id, needAI, channel]);
    pump();
  }

  function pump() {
    while (active < 4 && queue.length) {
      const [id, needAI, channel] = queue.shift();
      active++;
      fetchInfo(id, needAI)
        .then((bits) => {
          if (bits !== null) remember(id, bits, channel);
          for (const cb of waiting.get(id) || []) cb(bits);
        })
        .finally(() => {
          waiting.delete(id);
          active--;
          pump();
        });
    }
  }

  async function innertube(endpoint, videoId, mask) {
    const context = window.ytcfg?.get?.("INNERTUBE_CONTEXT");
    if (!context) throw new Error("no context");
    const res = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-FieldMask": mask },
      body: JSON.stringify({ context, videoId })
    });
    if (!res.ok) throw new Error(res.status);
    return res.json();
  }

  // Returns bits, or null if YouTube couldn't be asked.
  async function fetchInfo(videoId, needAI) {
    try {
      const [player, next] = await Promise.all([
        innertube(
          "player",
          videoId,
          "videoDetails(videoId,author,title,shortDescription,musicVideoType),microformat.playerMicroformatRenderer.category"
        ),
        needAI
          ? innertube(
              "next",
              videoId,
              "engagementPanels.engagementPanelSectionListRenderer.content.structuredDescriptionContentRenderer.items.howThisWasMadeSectionViewModel.bodyText.content"
            )
          : null
      ]);
      let bits = isMusicData(player) ? MUSIC : 0;
      if (needAI) {
        bits |= AI_CHECKED;
        // The same "How this was made" box also carries "Auto-dubbed" notes,
        // so match only YouTube's AI wording, not the box itself.
        if ((next && AI_LABEL.test(JSON.stringify(next))) || isAIData(player)) bits |= AI;
      }
      return bits;
    } catch {
      return null;
    }
  }

  function isMusicData(r) {
    return (
      r?.microformat?.playerMicroformatRenderer?.category === "Music" ||
      Boolean(r?.videoDetails?.musicVideoType) ||
      MUSIC_CHANNEL.test(r?.videoDetails?.author || "")
    );
  }

  function isAIData(r) {
    const category = r?.microformat?.playerMicroformatRenderer?.category;
    if (AI_SAFE_CATEGORY.has(category)) return false;
    const d = r?.videoDetails || {};
    return looksAI(`${d.title || ""}\n${d.shortDescription || ""}`);
  }

  // ---- 1. The open video ---------------------------------------------------

  let leaving = false;
  function leave() {
    if (leaving) return;
    leaving = true;
    for (const m of document.querySelectorAll("video, audio")) {
      m.muted = true;
      m.pause();
    }
    location.replace(SUBSCRIPTIONS);
  }

  const blocked = (bits) => (musicOn() && bits & MUSIC) || (aiOn() && bits & AI);
  const complete = (bits) => bits !== undefined && (!aiOn() || bits & AI_CHECKED);

  function currentVideoId() {
    if (location.pathname === "/watch") return new URLSearchParams(location.search).get("v");
    const m = location.pathname.match(/^\/(?:shorts|live)\/([\w-]+)/);
    return m ? m[1] : null;
  }

  function playerResponse(id, navDetail) {
    const candidates = [navDetail?.response?.playerResponse, window.ytInitialPlayerResponse];
    const player = document.getElementById("movie_player");
    try {
      if (player?.getPlayerResponse) candidates.push(player.getPlayerResponse());
    } catch {}
    return candidates.find((r) => r?.videoDetails?.videoId === id) || null;
  }

  function checkOpenVideo(navDetail) {
    if (leaving || !anyOn()) return;
    const id = currentVideoId();
    if (!id || ALLOWED_VIDEOS.has(id)) return;
    const known = cache.get(id);
    if (known !== undefined && blocked(known)) return leave();
    if (complete(known)) return;
    // Instant answer from data the page already has.
    const resp = playerResponse(id, navDetail);
    if (resp && ((musicOn() && isMusicData(resp)) || (aiOn() && isAIData(resp)))) return leave();
    // Otherwise (or for YouTube's AI label) ask once.
    lookup(id, aiOn(), null, (bits) => bits !== null && blocked(bits) && currentVideoId() === id && leave());
  }

  // ---- 2. Lists ------------------------------------------------------------

  const ITEM_SELECTOR = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-grid-video-renderer",
    "yt-lockup-view-model",
    "ytd-playlist-renderer",
    "ytd-compact-playlist-renderer",
    "ytd-grid-playlist-renderer",
    "ytd-channel-renderer",
    "ytd-guide-entry-renderer",
    "ytm-shorts-lockup-view-model",
    "ytd-reel-item-renderer",
    "yt-chip-cloud-chip-renderer"
  ].join(",");
  const VIDEO_LINK = 'a[href*="/watch?v="], a[href^="/shorts/"]';
  const CHANNEL_LINK = 'a[href^="/@"], a[href^="/channel/"]';
  const lastKey = new WeakMap(); // element -> what it showed (and which switches) when last checked

  function videoIdOf(el) {
    const href = el.querySelector(VIDEO_LINK)?.getAttribute("href");
    if (!href) return null;
    const m = href.match(/[?&]v=([\w-]{11})/) || href.match(/^\/shorts\/([\w-]{11})/);
    return m ? m[1] : null;
  }

  // Only the title and channel name: tiles also hold YouTube's own "AI-generated
  // video summary" and description snippets, which would mislead the checks.
  const TITLE_PARTS = "#video-title, h3, #channel-name, ytd-channel-name, " + CHANNEL_LINK;
  function tileText(el) {
    const parts = el.querySelectorAll(TITLE_PARTS);
    if (!parts.length) return el.textContent;
    let t = "";
    for (const p of parts) t += p.textContent + "\n";
    return t;
  }

  function mark(el, music, ai) {
    delete el.dataset.fgPending;
    if (music) el.dataset.fgMusic = "1";
    else delete el.dataset.fgMusic;
    if (ai) el.dataset.fgAi = "1";
    else delete el.dataset.fgAi;
  }

  function checkItem(el, mode) {
    if (el.tagName === "YT-CHIP-CLOUD-CHIP-RENDERER") {
      const t = el.textContent.trim();
      if (lastKey.get(el) === t + mode) return;
      lastKey.set(el, t + mode);
      return mark(el, musicOn() && /^music$/i.test(t), aiOn() && /^ai$/i.test(t));
    }

    const id = videoIdOf(el);
    if (id && ALLOWED_VIDEOS.has(id)) {
      lastKey.set(el, id + mode);
      return mark(el, false, false);
    }
    const key = (id || el.querySelector("a[href]")?.getAttribute("href") || el.textContent.slice(0, 80)) + mode;
    if (lastKey.get(el) === key) return; // unchanged since last check
    lastKey.set(el, key);

    const text = tileText(el);
    const channel = el.querySelector(CHANNEL_LINK)?.getAttribute("href") || null;
    const quickMusic =
      musicOn() && (Boolean(el.querySelector(ARTIST_BADGE)) || MUSIC_CHANNEL.test(text) || MUSIC_TITLE.test(text));
    const quickAI = aiOn() && (channelIsAI(channel) || looksAI(text));

    // Playlists, channels, menu entries: by their text only.
    if (!id) {
      const title = el.querySelector("#title, h3, #video-title, #channel-title")?.textContent || "";
      return mark(el, quickMusic || (musicOn() && /\bmusic\b/i.test(title)), quickAI);
    }

    const known = cache.get(id);
    if (quickMusic || quickAI)
      return mark(el, quickMusic || (musicOn() && known & MUSIC), quickAI || (aiOn() && known & AI));
    if (complete(known)) return mark(el, musicOn() && known & MUSIC, aiOn() && known & AI);

    el.dataset.fgPending = "1"; // invisible (keeps its space) until we know
    lookup(id, aiOn(), channel, (bits) => {
      if (lastKey.get(el) !== key) return; // item was reused for another video
      mark(el, bits !== null && musicOn() && bits & MUSIC, bits !== null && aiOn() && bits & AI);
    });
  }

  function scan() {
    if (!anyOn()) return;
    const mode = (musicOn() ? "m" : "") + (aiOn() ? "a" : "");
    for (const el of document.querySelectorAll(ITEM_SELECTOR)) checkItem(el, mode);
    checkChannelPage();
  }

  // ---- 3. Channel pages ----------------------------------------------------

  function checkChannelPage() {
    if (!/^\/(@|channel\/|c\/|user\/)/.test(location.pathname)) return;
    const header = document.querySelector("yt-page-header-renderer, ytd-c4-tabbed-header-renderer, #page-header");
    if (!header) return;
    const name = (header.querySelector("h1, #channel-name, yt-dynamic-text-view-model") || header).textContent;
    const handle = location.pathname.split("/").slice(0, 2).join("/");
    if (musicOn() && (MUSIC_CHANNEL.test(name) || header.querySelector(ARTIST_BADGE))) location.replace(SUBSCRIPTIONS);
    else if (aiOn() && channelIsAI(handle)) location.replace(SUBSCRIPTIONS);
  }

  // ---- Wiring: only while a switch is on and the tab is visible -------------

  const IGNORED_AREAS =
    "#movie_player, ytd-comments, ytd-engagement-panel-section-list-renderer[target-id*='comments']";
  let observer = null;
  let scanTimer = 0;
  const scheduleScan = () => {
    if (!scanTimer)
      scanTimer = setTimeout(() => {
        scanTimer = 0;
        scan();
      }, 300);
  };

  function onMutations(records) {
    if (scanTimer) return;
    for (const r of records) {
      // New elements, or a reused item's link changed — outside the player and
      // comments, which change constantly but never hold video tiles.
      if ((r.type === "attributes" || r.addedNodes.length) && !r.target.closest?.(IGNORED_AREAS)) {
        return scheduleScan();
      }
    }
  }

  function update() {
    const run = anyOn() && document.visibilityState === "visible" && document.body;
    if (run && !observer) {
      observer = new MutationObserver(onMutations);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
    } else if (!run && observer) {
      observer.disconnect();
      observer = null;
      clearTimeout(scanTimer);
      scanTimer = 0;
    }
    if (run) {
      scan();
      checkOpenVideo();
    }
    if (!anyOn()) {
      for (const el of document.querySelectorAll("[data-fg-pending]")) delete el.dataset.fgPending;
    }
  }

  document.addEventListener("yt-navigate-finish", (e) => {
    checkOpenVideo(e.detail);
    if (observer) scheduleScan();
  });
  // Autoplay / next video / Shorts swipe.
  document.addEventListener("play", () => anyOn() && checkOpenVideo(), true);
  document.addEventListener("visibilitychange", update);
  document.addEventListener("DOMContentLoaded", update);
  // Switches flipped in the popup.
  new MutationObserver(update).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-fg-block-music", "data-fg-hide-ai"]
  });
  if (document.body) update();
})();
