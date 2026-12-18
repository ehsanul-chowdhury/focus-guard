# Focus Guard

A Chrome extension (Manifest V3) that helps you stay focused: lock the browser down to only the sites you allow, keep AI tools out of reach, and strip YouTube of its distractions.

## Features

### Focus Mode

- **Allow list only.** When Focus Mode is on, every site is blocked except the domains you add (for example `leetcode.com` or `codeforces.com`).
- **AI sites always blocked.** ChatGPT, Claude, Gemini, Copilot, Perplexity and about 50 other AI tools stay blocked while Focus Mode is on, **even if you add them to the allow list**. AI features inside normal sites (Google Search "AI Mode", Bing Chat, DuckDuckGo AI Chat) are blocked by URL pattern, so the rest of those sites still works.
- **Redirect instead of block.** You can send blocked pages to a URL of your choice instead of Chrome's "blocked" page.

### YouTube cleanup

Each option works on its own, with or without Focus Mode:

| Option                  | What it does                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Block music             | Hides music videos, artist channels and Mixes. Music videos you open, and YouTube Music, go to Subscriptions                             |
| Hide home               | Sends the home feed to Subscriptions                                                                                                     |
| Hide Shorts             | Removes Shorts shelves, tabs and links, and redirects `/shorts`                                                                          |
| Hide video sidebar      | Hides the whole sidebar next to the player                                                                                               |
| Hide recommended        | Hides related videos and end screens                                                                                                     |
| Hide playlist           | Hides the playlist panel on watch pages                                                                                                  |
| Hide comments           | Hides the comments section                                                                                                               |
| Hide Mixes              | Hides auto-generated Mix playlists                                                                                                       |
| Hide AI slop            | Hides AI-generated videos: YouTube's own "altered or synthetic" label, clear AI hashtags and titles, and channels that keep posting them |
| Hide Explore & Trending | Removes Explore/Trending and redirects those pages                                                                                       |

## Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/ehsanul-chowdhury/focus-guard.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the cloned folder (the one that contains `manifest.json`).

## Usage

Click the Focus Guard icon in the toolbar to open the popup:

- Turn on **Focus Mode** and add the sites you want to keep using.
- Open **Send blocked sites to** to set a redirect target.
- Expand **YouTube** to switch individual cleanup options on or off, or use **Turn all on**.

Settings are saved in `chrome.storage.local` and take effect right away.

## Project structure

```
.
├── manifest.json               # Extension manifest (MV3)
├── icons/                      # Toolbar and store icons
└── src/
    ├── background/
    │   └── background.js       # Service worker: builds declarativeNetRequest rules
    ├── content/
    │   ├── youtube-bridge.js   # Isolated world: injects CSS, handles redirects
    │   └── youtube-page.js     # Page world: detects music / AI videos
    ├── popup/
    │   ├── popup.html
    │   ├── popup.css
    │   └── popup.js            # Settings UI
    └── shared/
        └── common.js           # Shared constants, defaults and storage helpers
```

## How it works

- **Site blocking** uses Chrome's [`declarativeNetRequest`](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) API. The service worker rebuilds the dynamic rules whenever settings change. Rule priorities make sure AI sites and the YouTube redirects can't be overridden by the allow list.
- **YouTube cleanup** has two content scripts. `youtube-bridge.js` reads your settings and injects only the CSS for the options that are on. `youtube-page.js` runs in YouTube's page context and checks each video's category and AI disclosure with lightweight, field-masked requests. Results are cached, so each video is only checked once.
- **Zero cost when off.** The YouTube scripts are registered on demand with `chrome.scripting`. With every YouTube option off, YouTube tabs get no extension code at all. The heavier detection script only loads while Block music or Hide AI slop is on, and it pauses in background tabs.

## Permissions

| Permission               | Why                                                      |
| ------------------------ | -------------------------------------------------------- |
| `storage`                | Save your settings                                       |
| `declarativeNetRequest`  | Block and redirect sites                                 |
| `scripting`              | Load the YouTube scripts only while their options are on |
| `<all_urls>` host access | Apply Focus Mode to any site you visit                   |

The extension collects no data and sends nothing anywhere. The only network requests it makes are to YouTube's own API, to classify videos while you browse YouTube.

## Development

There is no build step. After you edit a file, click the reload button on the extension's card in `chrome://extensions`.

Code is formatted with [Prettier](https://prettier.io/):

```bash
npx prettier --write .
```

## License

[MIT](LICENSE)
