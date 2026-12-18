const $ = (id) => document.getElementById(id);

const el = {
  status: $("status"),
  toggleEnabled: $("toggleEnabled"),
  allowInput: $("allowInput"),
  btnAddAllow: $("btnAddAllow"),
  allowList: $("allowList"),
  allowEmpty: $("allowEmpty"),
  btnRedirect: $("btnRedirect"),
  redirectPanel: $("redirectPanel"),
  redirectBadge: $("redirectBadge"),
  redirectInput: $("redirectInput"),
  btnSaveRedirect: $("btnSaveRedirect"),
  redirectNote: $("redirectNote"),
  toggleMusic: $("toggleMusic"),
  btnAllYt: $("btnAllYt"),
  btnYt: $("btnYt"),
  ytBody: $("ytBody"),
  ytSummary: $("ytSummary"),
  ytOptions: $("ytOptions")
};

// Build the YouTube option rows once, from YT_OPTIONS in common.js.
const ytRows = {};
for (const opt of YT_OPTIONS) {
  const row = document.createElement("label");
  row.className = "row" + (opt.parent ? " child" : "");
  row.innerHTML =
    '<span class="title"></span>' + '<span class="switch"><input type="checkbox" /><span class="slider"></span></span>';
  row.querySelector(".title").textContent = opt.label;
  const input = row.querySelector("input");
  input.addEventListener("change", () => setState({ [opt.key]: input.checked }));
  el.ytOptions.appendChild(row);
  ytRows[opt.key] = { row, input };
}

function render(state) {
  el.toggleEnabled.checked = state.enabled;
  el.status.textContent = state.enabled ? "Focusing" : "Off";
  el.status.classList.toggle("on", state.enabled);

  // Redirect is on whenever a link is saved; the settings button turns green.
  const redirectOn = state.autoRedirect && Boolean(normalizeRedirectUrl(state.redirectUrl));
  // Closed dropdown still shows where blocked sites go, e.g. "codeforces.com".
  el.redirectBadge.textContent = redirectOn
    ? new URL(normalizeRedirectUrl(state.redirectUrl)).hostname.replace(/^www\./, "")
    : "";
  if (document.activeElement !== el.redirectInput) el.redirectInput.value = redirectOn ? state.redirectUrl : "";
  el.redirectNote.replaceChildren();
  if (redirectOn) {
    const off = document.createElement("button");
    off.className = "link";
    off.textContent = "Turn off redirect";
    off.addEventListener("click", () => setState({ autoRedirect: false, redirectUrl: "" }));
    el.redirectNote.append("On. ", off);
  } else {
    el.redirectNote.textContent = "Off. Blocked sites show Chrome's blocked page.";
  }

  el.allowList.replaceChildren(
    ...state.allowList.map((domain) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = domain;
      const remove = document.createElement("button");
      remove.textContent = "✕";
      remove.title = `Remove ${domain}`;
      remove.addEventListener("click", () => setState({ allowList: state.allowList.filter((d) => d !== domain) }));
      li.append(name, remove);
      return li;
    })
  );
  el.allowEmpty.hidden = state.allowList.length > 0;

  el.toggleMusic.checked = state.blockMusic;
  for (const opt of YT_OPTIONS) {
    const { row, input } = ytRows[opt.key];
    input.checked = state[opt.key];
    // Sub-options do nothing while their parent hides the whole area.
    row.classList.toggle("disabled", Boolean(opt.parent && state[opt.parent]));
  }

  const onCount = [state.blockMusic, ...YT_OPTIONS.map((o) => state[o.key])].filter(Boolean).length;
  el.ytSummary.textContent = `${onCount} of ${YT_OPTIONS.length + 1} on`;

  const allOn = state.blockMusic && YT_OPTIONS.every((o) => state[o.key]);
  el.btnAllYt.textContent = allOn ? "Turn all off" : "Turn all on";
}

async function refresh() {
  render(await getState());
}

el.toggleEnabled.addEventListener("change", () => setState({ enabled: el.toggleEnabled.checked }));
el.btnRedirect.addEventListener("click", () => {
  const open = el.redirectPanel.hidden;
  el.redirectPanel.hidden = !open;
  el.btnRedirect.setAttribute("aria-expanded", String(open));
  if (open) el.redirectInput.focus();
});

async function saveRedirect() {
  const url = normalizeRedirectUrl(el.redirectInput.value);
  if (!url) {
    el.redirectNote.textContent = "That doesn't look like a link. Try leetcode.com";
    return;
  }
  el.redirectInput.blur();
  await setState({ redirectUrl: url, autoRedirect: true });
}
el.btnSaveRedirect.addEventListener("click", saveRedirect);
el.redirectInput.addEventListener("keydown", (e) => e.key === "Enter" && saveRedirect());
el.toggleMusic.addEventListener("change", () => setState({ blockMusic: el.toggleMusic.checked }));

async function addAllowed() {
  const domain = normalizeDomain(el.allowInput.value);
  if (!domain) return;
  const state = await getState();
  if (!state.allowList.includes(domain)) await setState({ allowList: [...state.allowList, domain] });
  el.allowInput.value = "";
}
el.btnAddAllow.addEventListener("click", addAllowed);
el.allowInput.addEventListener("keydown", (e) => e.key === "Enter" && addAllowed());

// Open/closed is remembered between popup opens.
function setYtOpen(open) {
  el.ytBody.hidden = !open;
  el.btnYt.setAttribute("aria-expanded", String(open));
  localStorage.setItem("ytOpen", open ? "1" : "");
}
setYtOpen(localStorage.getItem("ytOpen") === "1");
el.btnYt.addEventListener("click", () => setYtOpen(el.ytBody.hidden));

el.btnAllYt.addEventListener("click", async () => {
  const on = el.btnAllYt.textContent === "Turn all on";
  await setState({ blockMusic: on, ...Object.fromEntries(YT_OPTIONS.map((o) => [o.key, on])) });
});

// One place that redraws: any setting change (from here or elsewhere).
chrome.storage.onChanged.addListener((_, area) => area === "local" && refresh());
refresh();
