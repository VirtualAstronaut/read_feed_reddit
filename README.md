# Reddit Clean UI

A Manifest V3 Chrome Extension that improves reading ergonomics, layout focus, and visual hierarchy on modern Reddit (`www.reddit.com`) post and comment pages (`/r/*/comments/*`).

## Files

- `manifest.json` — Manifest V3 extension configuration
- `content.js` — SPA route & DOM-readiness listener, Shadow DOM stylesheet injector, collapsible feed right sidebar toggle, Next OP header button, collapsible logged-out sign-up banner (left-edge toggle, on by default, remembered), AutoModerator collapse, ad/vote hiding, sticky post header, reading themes, typography variables, sidebar auto-collapse, and Vim-order keyboard navigation on `Y U I O`: `U` down / `I` up across comments in a post and posts in a feed, `O` to open the selected feed post, `Y` to go back from a post (these letters don't clash with Reddit's own J/K/H/M shortcuts) (shortcuts are ignored while typing, with modifier keys, or while a dialog is open)
- `styles.css` — Light-DOM rules gated by extension state attributes
- `popup.html` & `popup.js` — Preset-first **Loadouts** (`Clean Default`, `Deep Reader`, `OLED Focus`, `Minimalist`) + **Customize** tab with live tab preview and `chrome.storage.sync` persistence

## Load as an Unpacked Extension in Chrome

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Turn on **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked**.
4. Select this directory (`/Volumes/OneTeabee/Workspace/personal/beddit`).
5. Visit any Reddit post (`https://www.reddit.com/r/.../comments/...`) and click the **Reddit Clean UI** toolbar icon to adjust toggles, sliders, and reading themes live.

## Running Automated Verification

```bash
node --check content.js
node --check popup.js
node --test tests/content.test.js
```
