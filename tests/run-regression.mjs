import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function loadPlaywright() {
  const req = createRequire(import.meta.url);
  try {
    return req('playwright');
  } catch (_) {
    const npxRoot = path.join(os.homedir(), '.npm', '_npx');
    if (fs.existsSync(npxRoot)) {
      for (const entry of fs.readdirSync(npxRoot)) {
        const candidate = path.join(npxRoot, entry, 'node_modules', 'playwright', 'index.mjs');
        if (fs.existsSync(candidate)) {
          return await import(pathToFileURL(candidate).href);
        }
      }
    }
    throw new Error(
      'Playwright is not installed. Run `npm install` (with PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 if using local Chrome/Brave) first.'
    );
  }
}

function findCachedChromeForTesting() {
  const puppeteerCache = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome');
  if (!fs.existsSync(puppeteerCache)) return null;
  for (const versionDir of fs.readdirSync(puppeteerCache).sort().reverse()) {
    const base = path.join(puppeteerCache, versionDir);
    if (!fs.statSync(base).isDirectory()) continue;
    for (const archDir of fs.readdirSync(base)) {
      const candidate = path.join(
        base,
        archDir,
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing'
      );
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function resolveBrowserExecutable(chromium) {
  const candidates = [
    process.env.RCU_BROWSER_PATH,
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    path.join(os.homedir(), 'Applications', 'Brave Browser.app', 'Contents', 'MacOS', 'Brave Browser'),
    typeof chromium.executablePath === 'function' ? chromium.executablePath() : null,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    findCachedChromeForTesting(),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('No Chromium/Brave/Chrome executable found for Playwright.');
}

async function discoverExtensionId(context) {
  const page = await context.newPage();
  try {
    await page.goto('chrome://extensions', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const items = await page.evaluate(() => {
      const mgr = document.querySelector('extensions-manager');
      const list = mgr?.shadowRoot?.querySelector('extensions-item-list');
      const cards = list?.shadowRoot?.querySelectorAll('extensions-item') || [];
      return [...cards].map((item) => ({
        id: item.id,
        name: item.shadowRoot?.querySelector('#name')?.textContent?.trim() || '',
      }));
    });
    const match = items.find((item) => String(item.name || '').startsWith('ReadFeed')) || items[0];
    if (!match || !match.id) {
      throw new Error(`Could not locate ReadFeed in chrome://extensions (${JSON.stringify(items)})`);
    }
    return match.id;
  } finally {
    await page.close();
  }
}

function attachErrorCollector(page, label, store) {
  page.on('pageerror', (err) => {
    const message = err?.stack || err?.message || String(err);
    // Errors thrown entirely inside Reddit's own bundles (e.g. an intermittent
    // "e.setVisibility is not a function" seen with and without the extension)
    // are not extension errors. Extension failures are caught by runIsolated and
    // surface as "[ReadFeed]" console messages, handled below.
    const frames = [...String(message).matchAll(/\((https?:\/\/[^)\s]+|chrome-extension:\/\/[^)\s]+)\)|at (https?:\/\/\S+|chrome-extension:\/\/\S+)/g)]
      .map((m) => m[1] || m[2]);
    const siteOnly = frames.length > 0
      && frames.every((f) => /^https:\/\/([a-z0-9-]+\.)*(redditstatic\.com|reddit\.com)\//i.test(f));
    if (siteOnly) {
      console.warn(`[ignored site error on ${label}] ${String(message).split('\n')[0]}`);
      return;
    }
    store.push({ source: `${label}:pageerror`, message });
  });
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    const loc = msg.location()?.url || '';
    const isExtMsg = loc.startsWith('chrome-extension://') || text.includes('[ReadFeed]');
    if (isExtMsg && (type === 'error' || (type === 'warning' && text.includes('skipped:')))) {
      store.push({ source: `${label}:console.${type}`, message: `${text} (${loc})` });
    }
  });
}

async function dismissBlockingRedditOverlays(page) {
  await page.evaluate(() => {
    const selectors = [
      'button[aria-label="Close"]',
      'faceplate-modal button[aria-label*="Close" i]',
      '[data-testid="bottom-bar"] button',
    ];
    for (const sel of selectors) {
      const btn = document.querySelector(sel);
      if (btn && typeof btn.click === 'function') {
        const dialog = btn.closest('dialog, faceplate-modal, [role="dialog"]');
        if (dialog) btn.click();
      }
    }
  }).catch(() => {});
}

async function waitForRedditAccessIfChallenged(page, timeoutMs = 180000) {
  await page.waitForTimeout(800);
  const readChallengeState = () =>
    page.evaluate(() => {
      const t = `${document.title}\n${(document.body?.innerText || '').slice(0, 500)}`.toLowerCase();
      return {
        title: document.title,
        url: location.href,
        blocked:
          t.includes('prove your humanity')
          || t.includes('complete the challenge below')
          || t.includes('whoa there, pardner')
          || t.includes('verify you are human')
          || t.includes('blocked by network security')
          || t.includes('enable javascript and cookies to continue'),
        ready: Boolean(document.querySelector('shreddit-feed shreddit-post, shreddit-comment-tree')),
      };
    });

  const initial = await readChallengeState();
  if (!initial.blocked) return;

  await page.bringToFront().catch(() => {});
  console.log(
    `\n[ACTION REQUIRED] Reddit showed "${initial.title}" in the visible Chrome window. `
    + `Complete verification there to continue (waiting up to ${Math.round(timeoutMs / 1000)}s)...`
  );

  await page.waitForFunction(
    () => {
      const t = `${document.title}\n${(document.body?.innerText || '').slice(0, 500)}`.toLowerCase();
      const stillBlocked = t.includes('prove your humanity')
        || t.includes('complete the challenge below')
        || t.includes('whoa there, pardner')
        || t.includes('verify you are human')
        || t.includes('blocked by network security')
        || t.includes('enable javascript and cookies to continue');
      return !stillBlocked && Boolean(document.querySelector('shreddit-feed shreddit-post, shreddit-comment-tree'));
    },
    null,
    { timeout: timeoutMs, polling: 1000 }
  );
  await page.waitForTimeout(800);
}

async function assertNotBlockedByChallenge(page) {
  await waitForRedditAccessIfChallenged(page, 180000);
  const info = await page.evaluate(() => ({
    url: location.href,
    title: document.title,
    bodyText: (document.body?.innerText || '').slice(0, 400),
  }));
  const combined = `${info.title}\n${info.bodyText}`.toLowerCase();
  if (
    combined.includes('prove your humanity')
    || combined.includes('complete the challenge below')
    || combined.includes('whoa there, pardner')
    || combined.includes('blocked by network security')
    || combined.includes('verify you are human')
    || combined.includes('enable javascript and cookies to continue')
  ) {
    throw new Error(`BLOCKED by Reddit anti-bot challenge ("${info.title}") at ${info.url}`);
  }
}

async function runIsolatedHealthCheck(page, extId) {
  const client = await page.context().newCDPSession(page);
  const contexts = [];
  client.on('Runtime.executionContextCreated', (evt) => {
    if (evt?.context) contexts.push(evt.context);
  });
  try {
    await client.send('Runtime.enable');
    await page.waitForTimeout(150);
    const expectedOrigin = `chrome-extension://${extId}`;
    const extCtx = contexts.find(
      (ctx) => ctx.origin === expectedOrigin || String(ctx.name || '').startsWith('ReadFeed')
    );
    if (!extCtx) {
      throw new Error(
        `Unable to locate isolated extension execution context (${expectedOrigin}) among ${JSON.stringify(
          contexts.map((c) => ({ id: c.id, name: c.name, origin: c.origin }))
        )}`
      );
    }
    const evalRes = await client.send('Runtime.evaluate', {
      contextId: extCtx.id,
      expression: 'typeof window.__rcuHealthCheck === "function" ? window.__rcuHealthCheck(document, { log: false }) : { missingFn: true }',
      returnByValue: true,
    });
    return evalRes?.result?.value;
  } finally {
    await client.detach().catch(() => {});
  }
}

async function openLoadoutsAndSelect(popupPage, presetId) {
  await popupPage.click('[data-tab-btn="loadouts"]');
  await popupPage.click(`.loadout-card[data-preset="${presetId}"]`);
  await popupPage.waitForFunction(
    (expected) =>
      new Promise((resolve) => {
        chrome.storage.sync.get(['activePreset'], (res) => resolve(res.activePreset === expected));
      }),
    presetId
  );
  await popupPage.waitForTimeout(200);
}

async function setCustomizeToggle(popupPage, settingKey, desired) {
  await popupPage.click('[data-tab-btn="customize"]');
  const isChecked = await popupPage.$eval(`input[data-setting="${settingKey}"]`, (el) => el.checked);
  if (isChecked !== desired) {
    await popupPage.$eval(`input[data-setting="${settingKey}"]`, (el) => el.click());
  }
  await popupPage.waitForFunction(
    ({ key, val }) =>
      new Promise((resolve) => {
        chrome.storage.sync.get([key], (res) => resolve(res[key] === val));
      }),
    { key: settingKey, val: desired }
  );
  await popupPage.waitForTimeout(200);
}

async function setMasterEnabled(popupPage, desired) {
  const isChecked = await popupPage.$eval('input[data-setting="enabled"]', (el) => el.checked);
  if (isChecked !== desired) {
    await popupPage.$eval('input[data-setting="enabled"]', (el) => el.click());
  }
  await popupPage.waitForFunction(
    (val) =>
      new Promise((resolve) => {
        chrome.storage.sync.get(['enabled'], (res) => resolve(res.enabled === val));
      }),
    desired
  );
  await popupPage.waitForTimeout(200);
}

async function waitForFeedReady(page) {
  await page.waitForFunction(
    () => Boolean(document.querySelector('shreddit-feed shreddit-post')),
    null,
    { timeout: 25000 }
  );
  await page.waitForTimeout(400);
}

async function waitForPostReady(page) {
  await page.waitForFunction(
    () => Boolean(document.querySelector('shreddit-comment-tree, shreddit-post[view-context="CommentsPage"]')),
    null,
    { timeout: 25000 }
  );
  await page.waitForTimeout(450);
}

async function findPostUrlOnSubreddit(page, subUrl, predicateJs) {
  await page.goto(subUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await assertNotBlockedByChallenge(page);
  await waitForFeedReady(page);
  for (let scroll = 0; scroll < 3; scroll += 1) {
    const candidate = await page.evaluate(predicateJs);
    if (candidate) return candidate;
    await page.evaluate(() => window.scrollBy(0, window.innerHeight));
    await page.waitForTimeout(600);
  }
  return null;
}

async function runSuite() {
  const { chromium } = await loadPlaywright();
  const executablePath = resolveBrowserExecutable(chromium);
  const customProfileDir = process.env.RCU_USER_DATA_DIR;
  const userDataDir = customProfileDir || path.join(os.homedir(), '.cache', 'rcu-e2e-profile');
  fs.mkdirSync(userDataDir, { recursive: true });

  console.log(`Using browser: ${executablePath}`);
  console.log(`Using profile: ${userDataDir}`);
  console.log(`Loading extension: ${ROOT}`);

  const popupErrors = [];
  const redditErrors = [];
  const results = [];

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    executablePath,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${ROOT}`,
      `--load-extension=${ROOT}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  const extId = await discoverExtensionId(context);
  console.log(`Extension ID: ${extId}`);

  const popupUrl = `chrome-extension://${extId}/popup.html`;
  const popupPage = await context.newPage();
  attachErrorCollector(popupPage, 'popup', popupErrors);
  await popupPage.goto(popupUrl, { waitUntil: 'domcontentloaded' });
  await popupPage.waitForSelector('.loadout-card[data-preset="clean-default"]');

  const redditPage = await context.newPage();
  attachErrorCollector(redditPage, 'reddit', redditErrors);

  async function recordCase(name, fn) {
    const started = Date.now();
    try {
      const details = await fn();
      results.push({ name, status: 'PASS', ms: Date.now() - started, details: details || 'OK' });
    } catch (err) {
      results.push({
        name,
        status: 'FAIL',
        ms: Date.now() - started,
        details: err?.stack || err?.message || String(err),
      });
    }
  }

  let redditBlockReason = null;
  let samplePostHref = null;
  let progPostUrl = null;

  async function ensureRedditFeedOpen() {
    if (redditBlockReason) throw new Error(redditBlockReason);
    await redditPage.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    try {
      await assertNotBlockedByChallenge(redditPage);
    } catch (err) {
      redditBlockReason = err.message;
      throw err;
    }
    await waitForFeedReady(redditPage);
    await dismissBlockingRedditOverlays(redditPage);
  }

  try {
    // 1. Zero-Leakage Isolation (Non-Reddit Sites)
    await recordCase('1. Zero-Leakage Isolation (example.com)', async () => {
      const page = await context.newPage();
      const nonRedditErrors = [];
      attachErrorCollector(page, 'example', nonRedditErrors);
      try {
        await page.goto('https://example.com/', { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(300);
        const audit = await page.evaluate(() => {
          const html = document.documentElement;
          const body = document.body;
          const htmlRcuClasses = [...html.classList].filter((c) => c.startsWith('rcu-'));
          const bodyRcuClasses = body ? [...body.classList].filter((c) => c.startsWith('rcu-')) : [];
          const htmlRcuAttrs = [...html.attributes]
            .map((a) => a.name)
            .filter((name) => name.toLowerCase().includes('rcu'));
          const bodyRcuAttrs = body
            ? [...body.attributes].map((a) => a.name).filter((name) => name.toLowerCase().includes('rcu'))
            : [];
          const inlineVars = [];
          for (let i = 0; i < html.style.length; i += 1) {
            const prop = html.style[i];
            if (prop.startsWith('--rcu-')) inlineVars.push(prop);
          }
          const cs = getComputedStyle(html);
          const computedVars = ['--rcu-width', '--rcu-font-size', '--rcu-line-height', '--rcu-font-family']
            .map((v) => [v, cs.getPropertyValue(v).trim()])
            .filter(([, val]) => Boolean(val));
          const injectedNodes = [...document.querySelectorAll('#rcu-sticky-header, #rcu-feed-sidebar-toggle')].length;
          return { htmlRcuClasses, bodyRcuClasses, htmlRcuAttrs, bodyRcuAttrs, inlineVars, computedVars, injectedNodes };
        });

        assert.deepEqual(audit.htmlRcuClasses, [], `Unexpected html rcu-* classes: ${JSON.stringify(audit)}`);
        assert.deepEqual(audit.bodyRcuClasses, [], `Unexpected body rcu-* classes: ${JSON.stringify(audit)}`);
        assert.deepEqual(audit.htmlRcuAttrs, [], `Unexpected html data-rcu-* attrs: ${JSON.stringify(audit)}`);
        assert.deepEqual(audit.bodyRcuAttrs, [], `Unexpected body data-rcu-* attrs: ${JSON.stringify(audit)}`);
        assert.deepEqual(audit.inlineVars, [], `Unexpected --rcu-* inline vars: ${JSON.stringify(audit)}`);
        assert.deepEqual(audit.computedVars, [], `Unexpected computed --rcu-* vars: ${JSON.stringify(audit)}`);
        assert.equal(audit.injectedNodes, 0, 'Unexpected RCU DOM nodes on example.com');
        assert.deepEqual(nonRedditErrors, [], `Extension console errors on example.com: ${JSON.stringify(nonRedditErrors)}`);
        return 'No rcu-* classes, --rcu-* vars, or errors on example.com';
      } finally {
        await page.close();
      }
    });

    // Navigate redditPage early and wait if Reddit asks human verification in the visible Chrome UI
    await redditPage.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    try {
      await assertNotBlockedByChallenge(redditPage);
    } catch (err) {
      redditBlockReason = err.message;
    }

    // 2. Popup Loadouts & Storage Resilience
    await recordCase('2. Popup Loadouts & Storage Resilience', async () => {
      await openLoadoutsAndSelect(popupPage, 'clean-default');

      const presetExpectations = {
        'clean-default': { readingWidth: 740, fontFamilyPreset: 'default', fontSize: 15, lineHeight: 1.6, opJump: true, hideVoteCounts: false, hideAvatars: false },
        'deep-reader': { readingWidth: 680, fontFamilyPreset: 'serif', fontSize: 16, lineHeight: 1.7, opJump: true, hideVoteCounts: true, hideAvatars: false },
        'power-wide': { readingWidth: 920, fontFamilyPreset: 'sans', fontSize: 15, lineHeight: 1.55, opJump: true, hideVoteCounts: false, hideAvatars: false },
        minimalist: { readingWidth: 760, fontFamilyPreset: 'sans', fontSize: 14, lineHeight: 1.45, opJump: true, hideVoteCounts: true, hideAvatars: true },
      };

      for (const [presetId, expected] of Object.entries(presetExpectations)) {
        await openLoadoutsAndSelect(popupPage, presetId);
        const stored = await popupPage.evaluate(
          () => new Promise((resolve) => chrome.storage.sync.get(null, resolve))
        );
        for (const [key, val] of Object.entries(expected)) {
          assert.equal(stored[key], val, `Preset "${presetId}" mismatch for ${key}: got ${stored[key]}, expected ${val}`);
        }
        assert.equal(stored.activePreset, presetId);
        // OP Highlight was removed: presets must never write the legacy key.
        assert.equal('opHighlight' in stored, false, `Preset "${presetId}" still writes opHighlight`);
      }

      // Master Enable/Disable OFF -> ON reflects live on open Reddit tab
      await setMasterEnabled(popupPage, false);
      await redditPage.waitForFunction(
        () =>
          !document.documentElement.classList.contains('rcu-enabled')
          && document.documentElement.getAttribute('data-rcu-enabled') === 'false',
        null,
        { timeout: 5000 }
      );
      await setMasterEnabled(popupPage, true);
      await redditPage.waitForFunction(
        () =>
          document.documentElement.classList.contains('rcu-enabled')
          && document.documentElement.getAttribute('data-rcu-enabled') === 'true',
        null,
        { timeout: 5000 }
      );

      // Legacy / corrupted storage fallback
      await popupPage.evaluate(
        () =>
          new Promise((resolve) => {
            chrome.storage.sync.set(
              {
                activePreset: 'oled-focus',
                basePreset: 'oled-focus',
                theme: 'sepia',
                readingTheme: 'sepia',
                readingWidth: 9999,
                fontSize: 1,
                lineHeight: 9.9,
              },
              resolve
            );
          })
      );
      await popupPage.reload({ waitUntil: 'domcontentloaded' });
      await popupPage.waitForSelector('.loadout-card[data-preset="power-wide"][data-active="true"]');
      const uiControls = await popupPage.evaluate(() => ({
        width: document.querySelector('#rcu-width')?.value,
        fontSize: document.querySelector('#rcu-font-size')?.value,
        lineHeight: document.querySelector('#rcu-line-height')?.value,
      }));
      assert.equal(uiControls.width, '1000', `Width slider failed to clamp: ${JSON.stringify(uiControls)}`);
      assert.equal(uiControls.fontSize, '13', `FontSize slider failed to clamp: ${JSON.stringify(uiControls)}`);
      assert.equal(uiControls.lineHeight, '1.9', `LineHeight slider failed to clamp: ${JSON.stringify(uiControls)}`);

      const redditFallbackState = await redditPage.evaluate(() => ({
        readingThemeAttr: document.documentElement.getAttribute('data-rcu-reading-theme'),
        hasSepiaClass: document.documentElement.classList.contains('rcu-theme-sepia'),
        bgVar: getComputedStyle(document.documentElement).getPropertyValue('--rcu-bg').trim(),
      }));
      assert.notEqual(redditFallbackState.readingThemeAttr, 'sepia', `Sepia leaked onto page: ${JSON.stringify(redditFallbackState)}`);
      assert.equal(redditFallbackState.hasSepiaClass, false, `Sepia class leaked: ${JSON.stringify(redditFallbackState)}`);
      assert.equal(redditFallbackState.bgVar, '', `Phase 2 --rcu-bg var leaked: ${JSON.stringify(redditFallbackState)}`);

      await openLoadoutsAndSelect(popupPage, 'clean-default');
      assert.deepEqual(popupErrors, [], `Popup console errors: ${JSON.stringify(popupErrors)}`);
      return 'All 4 loadouts persisted; Master OFF/ON detached & re-attached; legacy/corrupted storage clamped safely';
    });

    // 3. Centered Layout & Media Alignment (Feed)
    await recordCase('3. Centered Layout & Media Alignment (Feed)', async () => {
      await openLoadoutsAndSelect(popupPage, 'clean-default');
      await ensureRedditFeedOpen();
      await redditPage.evaluate(() => window.scrollTo(0, 0));
      await redditPage.waitForTimeout(800);

      const layout = await redditPage.evaluate(() => {
        const container = document.querySelector('#main-content, main.main, shreddit-feed');
        const containerRect = container?.getBoundingClientRect();
        const rail = document.querySelector('#left-sidebar-container');
        const railRect = rail?.getBoundingClientRect();
        const railShown = Boolean(rail && getComputedStyle(rail).display !== 'none'
          && getComputedStyle(rail).visibility !== 'hidden' && railRect.width > 0);
        return {
          width: containerRect?.width || 0,
          left: containerRect?.left ?? null,
          right: containerRect?.right ?? null,
          innerWidth: window.innerWidth,
          leftSidebarHidden: document.documentElement.getAttribute('data-rcu-left-sidebar-hidden'),
          railExists: Boolean(rail),
          railShown,
          railRight: railShown ? railRect.right : 0,
          signupRail: document.documentElement.getAttribute('data-rcu-signup-rail'),
          signupToggleShown: (() => {
            const b = document.getElementById('rcu-signup-rail-toggle');
            const r = b?.getBoundingClientRect();
            return Boolean(b && r.width > 0 && getComputedStyle(b).display !== 'none');
          })(),
        };
      });

      assert.ok(layout.width > 300 && layout.width <= 760, `Feed width out of range [301..760]: ${JSON.stringify(layout)}`);
      // Feeds must keep Reddit's left sidebar: never hidden by the extension.
      assert.equal(
        layout.leftSidebarHidden,
        null,
        `Left sidebar hidden on a feed page (data-rcu-left-sidebar-hidden): ${JSON.stringify(layout)}`
      );
      // The rail may only be hidden when it is the logged-out sign-up banner, collapsed
      // behind the always-visible left toggle button.
      assert.ok(
        !layout.railExists || layout.railShown || (layout.signupRail === 'collapsed' && layout.signupToggleShown),
        `Left sidebar hidden on feed without the sign-up toggle: ${JSON.stringify(layout)}`
      );
      // Column is centered in the space to the right of the sidebar.
      assert.ok(
        layout.left !== null
          && Math.abs((layout.left - layout.railRight) - (layout.innerWidth - layout.right)) <= 24,
        `Feed column not centered beside the left sidebar: ${JSON.stringify(layout)}`
      );

      // Scroll to find visible image posts (supporting both shreddit-aspect-ratio and [slot="post-media-container"])
      const mediaDiagnostics = [];
      for (let step = 0; step < 6; step += 1) {
        await redditPage.evaluate(() => {
          const mediaBoxes = [...document.querySelectorAll('shreddit-post shreddit-aspect-ratio, shreddit-post [slot="post-media-container"]')];
          for (const box of mediaBoxes) {
            const imgs = [...box.querySelectorAll('img')].filter(
              (img) =>
                img.getAttribute('role') !== 'presentation'
                && img.getAttribute('aria-hidden') !== 'true'
                && !/post-background-image-filter|blurred/i.test(img.className || '')
                && !/[?&]blur=\d/i.test(img.currentSrc || img.src || '') // blurred backdrop placeholders
            );
            const fg = imgs.find((img) => {
              const r = img.getBoundingClientRect();
              return r.width > 80 && r.height > 80;
            });
            if (fg) {
              box.scrollIntoView({ block: 'center', behavior: 'instant' });
              break;
            }
          }
        });
        await redditPage.waitForTimeout(800);

        const batch = await redditPage.evaluate(() => {
          const out = [];
          const containers = [
            ...document.querySelectorAll('shreddit-post shreddit-aspect-ratio, shreddit-post [slot="post-media-container"]'),
          ];
          for (const container of containers) {
            const imgs = [...container.querySelectorAll('img')].filter(
              (img) =>
                img.getAttribute('role') !== 'presentation'
                && img.getAttribute('aria-hidden') !== 'true'
                && !/post-background-image-filter|blurred/i.test(img.className || '')
                && !/[?&]blur=\d/i.test(img.currentSrc || img.src || '') // blurred backdrop placeholders
            );
            const fg = imgs.find((img) => {
              const ir = img.getBoundingClientRect();
              return ir.width > 80 && ir.height > 80;
            });
            if (!fg) continue;
            const frame = fg.closest('shreddit-aspect-ratio, [slot="post-media-container"] > div, [slot="post-media-container"]') || container;
            const frameRect = frame.getBoundingClientRect();
            const fgRect = fg.getBoundingClientRect();
            if (frameRect.width < 120 || frameRect.height < 80) continue;
            const cs = getComputedStyle(fg);
            out.push({
              src: fg.currentSrc || fg.src || '',
              complete: fg.complete,
              naturalWidth: fg.naturalWidth,
              naturalHeight: fg.naturalHeight,
              objectFit: cs.objectFit,
              frameRect: {
                left: frameRect.left,
                top: frameRect.top,
                right: frameRect.right,
                bottom: frameRect.bottom,
                width: frameRect.width,
                height: frameRect.height,
              },
              imgRect: {
                left: fgRect.left,
                top: fgRect.top,
                right: fgRect.right,
                bottom: fgRect.bottom,
                width: fgRect.width,
                height: fgRect.height,
              },
            });
          }
          return out;
        });

        for (const item of batch) {
          if (item.complete && item.naturalWidth > 0 && !mediaDiagnostics.some((m) => m.src === item.src)) {
            mediaDiagnostics.push(item);
          }
        }
        if (mediaDiagnostics.length >= 2) break;
        await redditPage.evaluate(() => window.scrollBy(0, window.innerHeight * 0.9));
        await redditPage.waitForTimeout(700);
      }

      assert.ok(mediaDiagnostics.length >= 1, 'Expected at least 1 loaded image post on feed');
      for (const item of mediaDiagnostics.slice(0, 3)) {
        const topGap = item.imgRect.top - item.frameRect.top;
        const bottomGap = item.frameRect.bottom - item.imgRect.bottom;
        const leftGap = item.imgRect.left - item.frameRect.left;
        const rightGap = item.frameRect.right - item.imgRect.right;
        const vDiff = Math.abs(topGap - bottomGap);
        const hDiff = Math.abs(leftGap - rightGap);
        const detail = JSON.stringify({ topGap, bottomGap, leftGap, rightGap, item });
        // The extension only controls horizontal sizing/centering of media (styles.css §8),
        // so horizontal symmetry and containment are always enforced.
        assert.ok(hDiff <= 8, `Foreground img not horizontally centered in media frame (hDiff=${hDiff.toFixed(1)}px): ${detail}`);
        assert.ok(
          topGap >= -1 && bottomGap >= -1 && leftGap >= -1 && rightGap >= -1,
          `Foreground img overflows its media frame: ${detail}`
        );
        // Reddit natively top-anchors images in frames taller than the image (verified identical
        // with the extension disabled). Accept that letterbox only when the image is pinned to the
        // top, fills the frame width, and keeps its natural aspect ratio; otherwise require centering.
        const renderedRatio = item.imgRect.width / item.imgRect.height;
        const naturalRatio = item.naturalWidth / item.naturalHeight;
        const nativeTopAnchored = Math.abs(topGap) <= 1
          && Math.abs(item.imgRect.width - item.frameRect.width) <= 2
          && Math.abs(renderedRatio - naturalRatio) / naturalRatio <= 0.03;
        assert.ok(
          vDiff <= 8 || nativeTopAnchored,
          `Foreground img vertically misaligned inside media frame (vDiff=${vDiff.toFixed(1)}px): ${detail}`
        );
      }
      return `Feed width=${Math.round(layout.width)}px centered; checked ${Math.min(3, mediaDiagnostics.length)} image posts`;
    });

    // 4. SPA Route Transition / Back-Button Flicker Guard
    await recordCase('4. SPA Route Transition / Back-Button Flicker Guard', async () => {
      await ensureRedditFeedOpen();
      samplePostHref = await redditPage.evaluate(() => {
        const links = [...document.querySelectorAll('shreddit-post a[href*="/comments/"]')];
        for (const a of links) {
          const href = a.getAttribute('href') || '';
          if (/^\/r\/[^/]+\/comments\/[^/]+\//.test(href)) return href;
        }
        return null;
      });
      assert.ok(samplePostHref, 'Could not find a post link on homepage feed');
      await redditPage.evaluate(() => window.scrollTo(0, 0));

      const startSidebarSampler = async () => {
        await redditPage.evaluate(() => {
          if (window.__rcuFlickerTimer) clearInterval(window.__rcuFlickerTimer);
          window.__rcuFlickerSamples = [];
          const sample = () => {
            const selectors = [
              '#right-sidebar-container',
              'aside[aria-label="Recent posts"]',
              'recent-posts',
              '[data-testid="right-sidebar"]',
            ];
            let visible = false;
            const details = [];
            for (const sel of selectors) {
              for (const el of document.querySelectorAll(sel)) {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                const isVis = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
                if (isVis) visible = true;
                details.push({ sel, display: cs.display, width: r.width, height: r.height, isVis });
              }
            }
            window.__rcuFlickerSamples.push({
              t: Date.now(),
              pathname: location.pathname,
              visible,
              details,
              rcuPostPage: document.documentElement.classList.contains('rcu-post-page'),
              rcuHideSidebar: document.documentElement.classList.contains('rcu-hide-right-sidebar'),
              hasCommentTree: Boolean(document.querySelector('shreddit-comment-tree')),
              hasFeed: Boolean(document.querySelector('shreddit-feed')),
            });
          };
          sample();
          window.__rcuFlickerTimer = setInterval(sample, 50);
        });
      };

      const stopSidebarSampler = async () =>
        await redditPage.evaluate(() => {
          if (window.__rcuFlickerTimer) {
            clearInterval(window.__rcuFlickerTimer);
            window.__rcuFlickerTimer = null;
          }
          return window.__rcuFlickerSamples || [];
        });

      // A. Feed -> Post
      await startSidebarSampler();
      await redditPage.evaluate((href) => {
        const link = document.querySelector(`shreddit-post a[href="${CSS.escape(href)}"]`)
          || document.querySelector('shreddit-post a[href*="/comments/"]');
        if (!link) throw new Error('Feed post link not found to click');
        link.click();
      }, samplePostHref);
      await waitForPostReady(redditPage);
      await redditPage.waitForTimeout(850);
      const feedToPostSamples = await stopSidebarSampler();
      const feedToPostFlash = feedToPostSamples.filter((s) => s.visible);
      assert.equal(feedToPostFlash.length, 0, `Right sidebar flashed during Feed->Post: ${JSON.stringify(feedToPostFlash)}`);

      // B. Post -> Back to Feed
      await startSidebarSampler();
      await redditPage.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await redditPage.waitForTimeout(900);
      await waitForFeedReady(redditPage);
      const postToBackSamples = await stopSidebarSampler();
      const postToBackFlash = postToBackSamples.filter((s) => s.visible);
      assert.equal(postToBackFlash.length, 0, `Right sidebar flashed during Post->Back: ${JSON.stringify(postToBackFlash)}`);

      // Verify postToBackSamples held suppression while comment tree was mounted without feed
      const badHold = postToBackSamples.filter(
        (s) => s.hasCommentTree && !s.hasFeed && !s.rcuHideSidebar
      );
      assert.equal(badHold.length, 0, `rcu-hide-right-sidebar dropped early during Post->Back: ${JSON.stringify(badHold)}`);

      // C. Post -> Settings/Other SPA route via link click
      await redditPage.evaluate(() => {
        const link = document.querySelector('shreddit-post a[href*="/comments/"]');
        if (link) link.click();
      });
      await waitForPostReady(redditPage);
      await startSidebarSampler();
      const clickedNav = await redditPage.evaluate(() => {
        const findDeep = (root, predicate) => {
          const walk = (scope) => {
            if (!scope || typeof scope.querySelectorAll !== 'function') return null;
            for (const el of scope.querySelectorAll('*')) {
              if (predicate(el)) return el;
              if (el.shadowRoot) {
                const nested = walk(el.shadowRoot);
                if (nested) return nested;
              }
            }
            return null;
          };
          return walk(root);
        };
        const navLink =
          findDeep(document, (el) => el.tagName === 'A' && /\/settings(?:\/|$)/.test(el.getAttribute('href') || ''))
          || findDeep(document, (el) => el.tagName === 'A' && el.getAttribute('href') === '/r/popular/')
          || findDeep(document, (el) => el.tagName === 'A' && el.getAttribute('href') === '/');
        if (!navLink) return null;
        const href = navLink.getAttribute('href');
        navLink.click();
        return href;
      });
      assert.ok(clickedNav, 'Expected SPA nav link for Post->Other transition');
      await redditPage.waitForTimeout(900);
      const postToOtherSamples = await stopSidebarSampler();
      const postToOtherFlash = postToOtherSamples.filter((s) => s.visible);
      assert.equal(postToOtherFlash.length, 0, `Right sidebar flashed during Post->Other transition: ${JSON.stringify(postToOtherFlash)}`);

      return `Sampled ${feedToPostSamples.length} (Feed->Post), ${postToBackSamples.length} (Post->Back), ${postToOtherSamples.length} (Post->Other) frames @ 50ms: 0 flashes`;
    });

    // 5. Deep Reader & Minimalist Typography / Alignment
    await recordCase('5. Deep Reader & Minimalist Typography / Alignment', async () => {
      if (redditBlockReason) throw new Error(redditBlockReason);
      progPostUrl = await findPostUrlOnSubreddit(
        redditPage,
        'https://www.reddit.com/r/learnprogramming/',
        () => {
          const posts = [...document.querySelectorAll('shreddit-post')];
          for (const p of posts) {
            const count = Number.parseInt(p.getAttribute('comment-count') || '0', 10);
            const link = p.querySelector('a[href*="/comments/"]');
            if (count >= 5 && link) return link.href;
          }
          const anyLink = document.querySelector('shreddit-post a[href*="/comments/"]');
          return anyLink ? anyLink.href : null;
        }
      );
      assert.ok(progPostUrl, 'Could not find a post with comments on /r/learnprogramming/');
      await redditPage.goto(progPostUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await assertNotBlockedByChallenge(redditPage);
      await waitForPostReady(redditPage);

      // Deep Reader serif font check
      await openLoadoutsAndSelect(popupPage, 'deep-reader');
      await redditPage.waitForFunction(
        () => document.documentElement.getAttribute('data-rcu-custom-font') === 'true',
        null,
        { timeout: 5000 }
      );
      await redditPage.waitForTimeout(300);

      const serifAudit = await redditPage.evaluate(async () => {
        const titleEl = document.querySelector('shreddit-post [slot="title"], h1[slot="title"], shreddit-post h1');
        const bodyEl = document.querySelector('shreddit-comment:not([collapsed]) [slot="comment"], shreddit-post [slot="text-body"]');
        const userEl = document.querySelector('shreddit-comment:not([collapsed]) [slot="authorName"] a, shreddit-comment:not([collapsed]) [slot="commentMeta"] a, shreddit-post [slot="authorName"] a');
        const metaEl = document.querySelector('shreddit-comment:not([collapsed]) [slot="commentMeta"], shreddit-post faceplate-timeago, shreddit-post [slot="credit-bar"]');

        // Prefer a real code/pre/kbd already rendered on the page. When none is
        // loaded, append a synthetic probe directly to document.body: a
        // connected light-DOM node under <html data-rcu-custom-font="true">.
        // (Appending into a slotted [slot="comment"] host projects the probe
        // into shreddit-comment's shadow tree, where getComputedStyle()
        // returned "" even though the CSS rule itself is correct.)
        const syntheticProbes = [];
        const probeFor = (tag, realEl, text) => {
          if (realEl) return { el: realEl, synthetic: false };
          const probe = document.createElement(tag);
          probe.textContent = text;
          probe.setAttribute('data-rcu-test-probe', tag);
          document.body.appendChild(probe);
          syntheticProbes.push(probe);
          return { el: probe, synthetic: true };
        };

        const codeProbe = probeFor(
          'code',
          document.querySelector('shreddit-comment:not([collapsed]) [slot="comment"] code, shreddit-post [slot="text-body"] code'),
          'const rcuProbe = 1;'
        );
        const preProbe = probeFor(
          'pre',
          document.querySelector('shreddit-comment:not([collapsed]) [slot="comment"] pre, shreddit-post [slot="text-body"] pre'),
          'const rcuProbe = 1;'
        );
        const kbdProbe = probeFor('kbd', document.querySelector('kbd'), 'Ctrl+K');

        // Flush style/layout for the just-inserted probes and let one frame
        // render before measuring (still connected at measure time).
        void document.body.offsetHeight;
        await Promise.race([
          new Promise((resolve) => requestAnimationFrame(resolve)),
          new Promise((resolve) => setTimeout(resolve, 500)),
        ]);
        void document.body.offsetHeight;

        const fontOf = (el) => (el ? getComputedStyle(el).fontFamily : null);
        try {
          return {
            title: fontOf(titleEl),
            body: fontOf(bodyEl),
            username: fontOf(userEl),
            meta: fontOf(metaEl),
            code: fontOf(codeProbe.el),
            pre: fontOf(preProbe.el),
            kbd: fontOf(kbdProbe.el),
            codeConnected: codeProbe.el ? codeProbe.el.isConnected : null,
            preConnected: preProbe.el ? preProbe.el.isConnected : null,
            kbdConnected: kbdProbe.el ? kbdProbe.el.isConnected : null,
            createdSyntheticCode: codeProbe.synthetic,
            createdSyntheticPre: preProbe.synthetic,
            createdSyntheticKbd: kbdProbe.synthetic,
          };
        } finally {
          // Remove probes only after their computed styles have been read.
          for (const probe of syntheticProbes) probe.remove();
        }
      });

      const isSerif = (f) => typeof f === 'string' && /georgia|iowan|times|serif/i.test(f);
      const isMono = (f) => typeof f === 'string'
        && f.length > 0
        && /ui-monospace|monospace|sfmono|menlo|monaco|consolas|courier/i.test(f)
        && !/georgia|iowan|times|serif/i.test(f);

      assert.ok(isSerif(serifAudit.title), `Deep Reader post title is not serif: ${JSON.stringify(serifAudit)}`);
      assert.ok(isSerif(serifAudit.body), `Deep Reader body is not serif: ${JSON.stringify(serifAudit)}`);
      assert.ok(isSerif(serifAudit.username), `Deep Reader username is not serif: ${JSON.stringify(serifAudit)}`);
      assert.ok(isSerif(serifAudit.meta), `Deep Reader metadata is not serif: ${JSON.stringify(serifAudit)}`);
      assert.ok(isMono(serifAudit.code), `Deep Reader code lost monospace: ${JSON.stringify(serifAudit)}`);
      assert.ok(isMono(serifAudit.pre), `Deep Reader pre lost monospace: ${JSON.stringify(serifAudit)}`);
      assert.ok(isMono(serifAudit.kbd), `Deep Reader kbd lost monospace: ${JSON.stringify(serifAudit)}`);

      // Minimalist avatar hiding + comment alignment check
      await openLoadoutsAndSelect(popupPage, 'minimalist');
      await redditPage.waitForFunction(
        () => document.documentElement.getAttribute('data-rcu-hide-avatars') === 'true',
        null,
        { timeout: 5000 }
      );
      await redditPage.waitForTimeout(350);

      const minimalistAudit = await redditPage.evaluate(() => {
        const avatarEls = [
          ...document.querySelectorAll('shreddit-comment [slot="commentAvatar"], shreddit-comment [data-testid="comment-author-avatar"]'),
        ];
        const visibleAvatars = avatarEls.filter((el) => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && r.width > 0 && r.height > 0;
        });

        const topComments = [...document.querySelectorAll('shreddit-comment[depth="0"]')].slice(0, 5);
        const alignments = [];
        for (const c of topComments) {
          const meta = c.querySelector('[slot="commentMeta"]');
          const body = c.querySelector('[slot="comment"]');
          const action = c.querySelector('[slot="actionRow"]');
          if (!meta || !body || !action) continue;
          const mr = meta.getBoundingClientRect();
          const br = body.getBoundingClientRect();
          const ar = action.getBoundingClientRect();
          if (mr.height === 0 || br.height === 0 || ar.height === 0) continue;
          alignments.push({
            metaLeft: mr.left,
            bodyLeft: br.left,
            actionLeft: ar.left,
            spread: Math.max(mr.left, br.left, ar.left) - Math.min(mr.left, br.left, ar.left),
          });
        }
        return { totalAvatars: avatarEls.length, visibleAvatars: visibleAvatars.length, alignments };
      });

      assert.equal(
        minimalistAudit.visibleAvatars,
        0,
        `Avatars still visible in Minimalist mode: ${JSON.stringify(minimalistAudit)}`
      );
      assert.ok(minimalistAudit.alignments.length >= 1, 'Expected visible top-level comments to check Minimalist alignment');
      for (const row of minimalistAudit.alignments) {
        assert.ok(
          row.spread <= 2,
          `Minimalist comment left alignment spread > 2px (${row.spread.toFixed(2)}px): ${JSON.stringify(row)}`
        );
      }

      return `Serif verified globally (+ monospace code); Minimalist hid ${minimalistAudit.totalAvatars} avatars with max alignment spread=${Math.max(...minimalistAudit.alignments.map((a) => a.spread)).toFixed(2)}px`;
    });

    // 6. Noise Removal & Health Check (OP Highlight removed; Next OP header button kept)
    await recordCase('6. Noise Removal & Health Check', async () => {
      if (redditBlockReason) throw new Error(redditBlockReason);
      await openLoadoutsAndSelect(popupPage, 'clean-default');

      // OP Highlight toggle/storage/attribute are gone; Next OP header button remains.
      const popupControls = await popupPage.evaluate(() => ({
        hasOpHighlight: Boolean(document.querySelector('[data-setting="opHighlight"]')),
        hasOpJump: Boolean(document.querySelector('[data-setting="opJump"]')),
      }));
      assert.equal(popupControls.hasOpHighlight, false, 'Removed OP Highlight toggle still present in popup');
      assert.equal(popupControls.hasOpJump, true, 'Next OP toggle missing from popup');
      const storedAfterClean = await popupPage.evaluate(
        () => new Promise((resolve) => chrome.storage.sync.get(null, resolve))
      );
      assert.equal('opHighlight' in storedAfterClean, false, 'opHighlight still present in stored settings');

      // Open a post with comments to exercise ad-hiding + health check.
      await redditPage.goto('https://www.reddit.com/r/AMA/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await assertNotBlockedByChallenge(redditPage);
      await waitForFeedReady(redditPage);
      const amaCandidates = await redditPage.evaluate(() =>
        [...document.querySelectorAll('shreddit-post')]
          .filter((p) => Number.parseInt(p.getAttribute('comment-count') || '0', 10) >= 20)
          .slice(0, 5)
          .map((p) => p.querySelector('a[href*="/comments/"]')?.href)
          .filter(Boolean)
      );
      assert.ok(amaCandidates.length > 0, 'No /r/AMA/ posts with >= 20 comments found');
      await redditPage.goto(amaCandidates[0], { waitUntil: 'domcontentloaded', timeout: 30000 });
      await assertNotBlockedByChallenge(redditPage);
      await waitForPostReady(redditPage);
      await redditPage.waitForTimeout(1200);

      // Post pages must never hard-hide the left sidebar (or its expand control).
      const leftRail = await redditPage.evaluate(() => {
        const rail = document.querySelector('#left-sidebar-container');
        const nav = document.querySelector('#flex-left-nav-container');
        const shown = (el) => !el || (getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');
        return {
          hiddenAttr: document.documentElement.getAttribute('data-rcu-left-sidebar-hidden'),
          railExists: Boolean(rail),
          railShown: shown(rail),
          navShown: shown(nav),
          signupRail: document.documentElement.getAttribute('data-rcu-signup-rail'),
          signupToggleShown: Boolean(document.getElementById('rcu-signup-rail-toggle')),
        };
      });
      assert.ok(
        leftRail.hiddenAttr === null && leftRail.navShown
          && (leftRail.railShown || (leftRail.signupRail === 'collapsed' && leftRail.signupToggleShown)),
        `Left sidebar hard-hidden on post page: ${JSON.stringify(leftRail)}`
      );

      const noiseAudit = await redditPage.evaluate(() => {
        const ads = [...document.querySelectorAll('shreddit-ad-post, shreddit-comments-page-ad, [data-rcu-promoted-hidden="true"]')];
        const visibleAds = ads.filter((ad) => {
          const cs = getComputedStyle(ad);
          const r = ad.getBoundingClientRect();
          return cs.display !== 'none' && r.height > 0;
        });
        return {
          totalAds: ads.length,
          visibleAds: visibleAds.length,
          opHighlightAttr: document.documentElement.hasAttribute('data-rcu-op-highlight'),
          taggedOpComments: document.querySelectorAll('shreddit-comment[data-rcu-op="true"]').length,
        };
      });

      assert.equal(noiseAudit.opHighlightAttr, false, `data-rcu-op-highlight attribute present after removal: ${JSON.stringify(noiseAudit)}`);
      assert.equal(noiseAudit.taggedOpComments, 0, `OP comments still tagged after removal: ${JSON.stringify(noiseAudit)}`);
      assert.equal(noiseAudit.visibleAds, 0, `Visible ad units remained: ${JSON.stringify(noiseAudit)}`);

      // Run window.__rcuHealthCheck() in extension isolated context on active post page
      await redditPage.evaluate(() => window.scrollTo(0, 0));
      const healthReport = await runIsolatedHealthCheck(redditPage, extId);
      assert.ok(Array.isArray(healthReport), `Expected array from __rcuHealthCheck(), got ${JSON.stringify(healthReport)}`);
      const criticalKeys = ['appRoot', 'post', 'postTitle', 'comments', 'topLevelComments', 'commentTree', 'headerHosts'];
      const missingCritical = healthReport.filter((r) => criticalKeys.includes(r.key) && r.status !== 'matched');
      assert.deepEqual(missingCritical, [], `Critical selectors missing in __rcuHealthCheck(): ${JSON.stringify(missingCritical)}`);

      // Restore clean-default
      await openLoadoutsAndSelect(popupPage, 'clean-default');
      return `No OP-highlight toggle/attr/tags (Next OP button kept); ${noiseAudit.totalAds} ads hidden; __rcuHealthCheck critical OK`;
    });

    // 7. Stability & Runaway Observer Check
    await recordCase('7. Stability & Runaway Observer Check', async () => {
      await openLoadoutsAndSelect(popupPage, 'clean-default');
      await ensureRedditFeedOpen();

      for (let i = 0; i < 8; i += 1) {
        await redditPage.evaluate(() => window.scrollBy(0, window.innerHeight * 0.85));
        await redditPage.waitForTimeout(450);
      }

      // Observe idle RCU attribute/shadow-style churn + event loop responsiveness over 4s
      const idleStats = await redditPage.evaluate(
        () =>
          new Promise((resolve) => {
            let rcuAttrMutations = 0;
            let shadowStyleMutations = 0;
            let rafTicks = 0;
            let stopped = false;

            const obs = new MutationObserver((list) => {
              for (const m of list) {
                if (m.type === 'attributes' && m.attributeName && m.attributeName.includes('rcu')) {
                  rcuAttrMutations += 1;
                }
                if (m.type === 'childList') {
                  for (const n of m.addedNodes) {
                    if (n.nodeType === 1 && n.matches?.('style[data-rcu-shadow]')) {
                      shadowStyleMutations += 1;
                    }
                  }
                }
              }
            });
            obs.observe(document.documentElement, {
              subtree: true,
              childList: true,
              attributes: true,
              attributeFilter: ['data-rcu-active', 'data-rcu-enabled', 'data-rcu-feed-sidebar', 'data-rcu-hide-right-sidebar', 'class'],
            });

            const tick = () => {
              rafTicks += 1;
              if (!stopped) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);

            setTimeout(() => {
              stopped = true;
              obs.disconnect();
              resolve({ rcuAttrMutations, shadowStyleMutations, rafTicks });
            }, 4000);
          })
      );

      assert.ok(
        idleStats.rcuAttrMutations <= 5 && idleStats.shadowStyleMutations <= 5,
        `Runaway RCU mutation activity while idle: ${JSON.stringify(idleStats)}`
      );
      assert.ok(idleStats.rafTicks >= 40, `Main thread stalled during idle check (rAF ticks=${idleStats.rafTicks})`);
      assert.deepEqual(
        redditErrors,
        [],
        `Extension errors occurred during live Reddit checks: ${JSON.stringify(redditErrors)}`
      );
      return `8 scrolls + 4s idle stable (rcuAttrMutations=${idleStats.rcuAttrMutations}, rafTicks=${idleStats.rafTicks}, errors=0)`;
    });
  } finally {
    await context.close().catch(() => {});
  }

  console.log('\n=== ReadFeed — E2E Regression Results ===\n');
  console.log('| Test Case | Status | Duration | Details |');
  console.log('|---|---|---|---|');
  for (const r of results) {
    const cleanDetail = String(r.details).replace(/\s+/g, ' ').slice(0, 180);
    console.log(`| ${r.name} | ${r.status} | ${r.ms}ms | ${cleanDetail} |`);
  }

  const failures = results.filter((r) => r.status === 'FAIL');
  if (failures.length > 0) {
    console.log('\n=== Failure Stack Traces / Details ===');
    for (const f of failures) {
      console.error(`\n[FAIL] ${f.name}\n${f.details}`);
    }
    process.exitCode = 1;
  } else {
    console.log(`\nALL ${results.length}/${results.length} E2E REGRESSION TESTS PASSED.`);
  }
}

runSuite().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
