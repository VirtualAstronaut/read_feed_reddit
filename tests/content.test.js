'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid MV3 targeting reddit.com at document_start and registers extension icons', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const expectedIcons = {
    16: 'icons/icon16.png',
    48: 'icons/icon48.png',
    128: 'icons/icon128.png',
  };

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'ReadFeed — Minimalist UI for Reddit');
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.deepEqual(manifest.icons, expectedIcons);
  assert.equal(manifest.action?.default_popup, 'popup.html');
  assert.deepEqual(manifest.action?.default_icon, expectedIcons);
  assert.equal(manifest.content_scripts?.length, 1);
  assert.deepEqual(manifest.content_scripts[0].matches, ['https://www.reddit.com/*']);
  assert.deepEqual(manifest.content_scripts[0].css, ['styles.css']);
  assert.deepEqual(manifest.content_scripts[0].js, ['selectors.js', 'content.js']);
  assert.equal(manifest.content_scripts[0].run_at, 'document_start');

  const svgText = fs.readFileSync(path.join(ROOT, 'icons', 'icon.svg'), 'utf8');
  assert.match(svgText, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);

  for (const [size, relPath] of Object.entries(expectedIcons)) {
    const buf = fs.readFileSync(path.join(ROOT, relPath));
    assert.equal(buf.subarray(0, 4).toString('hex'), '89504e47', `${relPath} missing PNG signature`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, Number(size), `${relPath} width mismatch`);
    assert.equal(height, Number(size), `${relPath} height mismatch`);
  }

  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  assert.match(popupHtml, /src="icons\/icon48\.png"/);
});

test('normalizeSettings fills missing or invalid values with defaults and clamps typography', () => {
  const { normalizeSettings } = require('../content.js');

  const expectedDefaults = {
    enabled: true,
    centeredLayout: true,
    autoCollapseSidebar: true,
    dimCommentActions: true,
    enhanceThreadLines: true,
    highContrastText: true,
    threadSpacing: true,
    stickyHeader: true,
    keyboardNav: true,
    autoCollapseAutoMod: true,
    hidePromotedAds: true,
    opJump: true,
    readingWidth: 740,
    fontSize: 15,
    lineHeight: 1.6,
    readingTheme: 'default',
    fontFamilyPreset: 'default',
    customFontFamily: '',
    scalePostTitles: true,
    customThemeBg: '#2e3440',
    customThemeSurface: '#3b4252',
    customThemeText: '#eceff4',
    customThemeAccent: '#88c0d0',
    hideVoteCounts: false,
    hideAvatars: false,
    collapsibleFeedSidebar: true,
    feedRightSidebarCollapsed: true,
    collapsibleSignupRail: true,
    signupRailCollapsed: true,
    activePreset: 'clean-default',
    basePreset: 'clean-default',
  };

  assert.deepEqual(normalizeSettings(null), expectedDefaults);
  assert.deepEqual(normalizeSettings(undefined), expectedDefaults);
  assert.deepEqual(
    normalizeSettings({
      enabled: false,
      stickyHeader: 'yes',
      opHighlight: 0,
      keyboardNav: false,
      hideVoteCounts: true,
      readingWidth: 2000,
      fontSize: 22,
      lineHeight: 1.650000001,
      readingTheme: 'custom',
      fontFamilyPreset: 'serif',
      customFontFamily: 'Inter',
      scalePostTitles: false,
      customThemeBg: '#1234AB',
    }),
    {
      ...expectedDefaults,
      enabled: false,
      keyboardNav: false,
      hideVoteCounts: true,
      readingWidth: 1000,
      fontSize: 22,
      lineHeight: 1.65,
      readingTheme: 'default',
      fontFamilyPreset: 'serif',
      customFontFamily: 'Inter',
      scalePostTitles: false,
      customThemeBg: '#1234ab',
    }
  );
  assert.equal(normalizeSettings({ readingTheme: 'sepia', activePreset: 'oled-focus' }).readingTheme, 'default');
  assert.equal(normalizeSettings({ readingTheme: 'sepia', activePreset: 'oled-focus' }).activePreset, 'power-wide');
  assert.equal(normalizeSettings({ basePreset: 'oled-focus' }).basePreset, 'power-wide');
  assert.equal(normalizeSettings({ fontSize: 8 }).fontSize, 13);
  assert.equal(normalizeSettings({ fontSize: 30 }).fontSize, 22);
  assert.equal(normalizeSettings({ readingTheme: 'invalid-theme', readingWidth: NaN }).readingTheme, 'default');
  assert.equal(normalizeSettings({ customThemeBg: 'red' }).customThemeBg, '#2e3440');
  assert.equal(normalizeSettings({ readingWidth: NaN }).readingWidth, 740);
  assert.equal(normalizeSettings({ readingWidth: 400 }).readingWidth, 600);
  assert.equal(normalizeSettings({ readingWidth: 1200 }).readingWidth, 1000);
  // Removed OP Highlight setting: stale stored values are ignored, O jump stays.
  assert.equal('opHighlight' in normalizeSettings({ opHighlight: true }), false);
  assert.equal(normalizeSettings({ opHighlight: true }).opJump, true);
});

test('isPostPage matches only /r/<subreddit>/comments/<id> routes', () => {
  const { isPostPage } = require('../content.js');

  assert.equal(isPostPage('/r/programming/comments/1abcde/some_title/'), true);
  assert.equal(isPostPage('/r/WebDev/comments/xyz123'), true);
  assert.equal(isPostPage('/r/programming/comments/1abcde/comment/999/'), true);

  assert.equal(isPostPage('/'), false);
  assert.equal(isPostPage('/r/programming/'), false);
  assert.equal(isPostPage('/r/programming/top/'), false);
  assert.equal(isPostPage('/user/someone/comments/1abcde/'), false);
  assert.equal(isPostPage('/r/programming/comments/'), false);
  assert.equal(isPostPage(null), false);
});

test('resolveTheme respects theme classes before prefers-color-scheme fallback', () => {
  const { resolveTheme } = require('../content.js');
  const makeEl = (classes) => ({ classList: { contains: (c) => classes.includes(c) } });

  assert.equal(resolveTheme(makeEl(['theme-dark']), null, false), 'dark');
  assert.equal(resolveTheme(makeEl(['theme-light']), makeEl(['theme-dark']), true), 'light');
  assert.equal(resolveTheme(makeEl([]), makeEl(['theme-dark']), false), 'dark');
  assert.equal(resolveTheme(makeEl([]), null, true), 'dark');
  assert.equal(resolveTheme(makeEl([]), null, false), 'light');
});

test('isCommentByOp matches case-insensitively and ignores deleted/empty authors', () => {
  const { isCommentByOp } = require('../content.js');

  assert.equal(isCommentByOp('Alice_Dev', 'alice_dev'), true);
  assert.equal(isCommentByOp(' Alice ', 'alice'), true);
  assert.equal(isCommentByOp('Alice', 'Bob'), false);
  assert.equal(isCommentByOp('[deleted]', '[deleted]'), false);
  assert.equal(isCommentByOp('', ''), false);
  assert.equal(isCommentByOp(null, 'alice'), false);
});

test('buildShadowCss returns empty string when inactive and toggles rules per feature', () => {
  const { DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');

  assert.equal(buildShadowCss(DEFAULT_SETTINGS, false, 'dark'), '');

  const fullDarkCss = buildShadowCss(DEFAULT_SETTINGS, true, 'dark');
  assert.match(fullDarkCss, /#D7DADC/);
  assert.match(fullDarkCss, /opacity:\s*0\.55/);
  assert.doesNotMatch(fullDarkCss, /opacity:\s*0\.25/);
  assert.match(fullDarkCss, /threadline|main-thread-line/);
  assert.match(fullDarkCss, /min\(var\(--rcu-width,\s*var\(--rcu-reading-width,\s*740px\)\),\s*calc\(100vw - 32px\)\)/);

  const minimalLightCss = buildShadowCss(
    {
      ...DEFAULT_SETTINGS,
      centeredLayout: false,
      dimCommentActions: false,
      enhanceThreadLines: false,
      highContrastText: true,
      threadSpacing: false,
    },
    true,
    'light'
  );
  assert.match(minimalLightCss, /#1A1A1B/);
  assert.doesNotMatch(minimalLightCss, /opacity:\s*0\.55/);
  assert.doesNotMatch(minimalLightCss, /740px/);
});

test('createShadowStyleManager adopts shared sheet once per shadowRoot, recurses, and falls back on error', () => {
  const { createShadowStyleManager } = require('../content.js');

  class FakeSheet {
    constructor() {
      this.css = '';
    }
    replaceSync(text) {
      this.css = text;
    }
  }

  const fakeDoc = {
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        attributes: {},
        textContent: '',
        isConnected: true,
        setAttribute(k, v) { this.attributes[k] = v; },
      };
    },
  };

  const attachedRoots = [];
  const manager = createShadowStyleManager(fakeDoc, FakeSheet, (sr) => attachedRoots.push(sr));
  manager.update('/* v1 */');

  const nestedShadow = { adoptedStyleSheets: [], querySelectorAll: () => [] };
  const innerHost = { shadowRoot: nestedShadow };
  const openShadow = { adoptedStyleSheets: [], querySelectorAll: () => [innerHost] };
  const topHost = { shadowRoot: openShadow };
  const fakeRoot = { querySelectorAll: () => [topHost] };

  manager.scanTree(fakeRoot);
  manager.scanTree(fakeRoot);

  assert.equal(attachedRoots.length, 2);
  assert.equal(openShadow.adoptedStyleSheets.length, 1);
  assert.equal(nestedShadow.adoptedStyleSheets.length, 1);
  assert.equal(nestedShadow.adoptedStyleSheets[0].css, '/* v1 */');

  manager.update('/* v2 */');
  assert.equal(openShadow.adoptedStyleSheets[0].css, '/* v2 */');

  const appended = [];
  const throwingShadow = {
    get adoptedStyleSheets() {
      throw new Error('unsupported');
    },
    set adoptedStyleSheets(_) {
      throw new Error('unsupported');
    },
    appendChild(node) {
      appended.push(node);
    },
    querySelectorAll: () => [],
  };
  assert.equal(manager.attach(throwingShadow), true);
  assert.equal(manager.attach(throwingShadow), false);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].textContent, '/* v2 */');

  manager.update('/* v3 */');
  assert.equal(appended[0].textContent, '/* v3 */');
});

test('syncHtmlAttributes sets and clears data-rcu-* attributes and typography CSS variables cleanly', () => {
  const { DEFAULT_SETTINGS, syncHtmlAttributes } = require('../content.js');

  const attrs = new Map();
  const styles = new Map();
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    style: {
      setProperty(k, v) { styles.set(k, String(v)); },
      removeProperty(k) { styles.delete(k); },
      getPropertyValue(k) { return styles.get(k) ?? ''; },
    },
  };

  syncHtmlAttributes(
    fakeHtml,
    {
      ...DEFAULT_SETTINGS,
      readingWidth: 940,
      fontSize: 17,
      lineHeight: 1.75,
      readingTheme: 'custom',
      fontFamilyPreset: 'custom',
      customFontFamily: 'IBM Plex Sans',
      customThemeBg: '#101216',
      customThemeSurface: '#181c22',
      customThemeText: '#e6edf3',
      customThemeAccent: '#58a6ff',
      opHighlight: true,
      hideVoteCounts: true,
    },
    true,
    'dark'
  );
  assert.equal(fakeHtml.getAttribute('data-rcu-active'), 'true');
  assert.equal(fakeHtml.getAttribute('data-rcu-theme'), 'dark');
  assert.equal(fakeHtml.getAttribute('data-rcu-reading-theme'), 'default');
  assert.equal(fakeHtml.getAttribute('data-rcu-custom-font'), 'true');
  assert.equal(fakeHtml.getAttribute('data-rcu-scale-titles'), 'true');
  assert.equal(fakeHtml.getAttribute('data-rcu-centered-layout'), 'true');
  // Legacy opHighlight setting is ignored: the attribute is never emitted.
  assert.equal(fakeHtml.getAttribute('data-rcu-op-highlight'), null);
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-ads'), 'true');
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-votes'), 'true');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-reading-width'), '940px');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-font-size'), '17px');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-line-height'), '1.75');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-font-family'), '"IBM Plex Sans"');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-bg'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-surface'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-text'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-accent'), '');

  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, centeredLayout: false }, false, 'light');
  assert.equal(fakeHtml.getAttribute('data-rcu-active'), 'false');
  assert.equal(fakeHtml.getAttribute('data-rcu-theme'), 'light');
  assert.equal(fakeHtml.getAttribute('data-rcu-reading-theme'), null);
  assert.equal(fakeHtml.getAttribute('data-rcu-custom-font'), null);
  assert.equal(fakeHtml.getAttribute('data-rcu-centered-layout'), null);
  assert.equal(fakeHtml.getAttribute('data-rcu-op-highlight'), null);
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-votes'), null);
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-reading-width'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-font-size'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-line-height'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-font-family'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-bg'), '');
});

test('createSidebarAutoCollapser finds shadow toggle button and collapses once per post visit', () => {
  const { createSidebarAutoCollapser, findSidebarToggleButton } = require('../content.js');

  let clickCount = 0;
  let expanded = 'true';
  const toggleBtn = {
    getAttribute(name) { return name === 'aria-expanded' ? expanded : null; },
    click() {
      clickCount += 1;
      expanded = expanded === 'true' ? 'false' : 'true';
    },
  };

  const headerShadow = {
    querySelector(sel) {
      return sel.includes('left-nav-drawer-button') ? toggleBtn : null;
    },
    querySelectorAll() { return []; },
  };
  const headerHost = { shadowRoot: headerShadow };

  const fakeDoc = {
    querySelector() { return null; },
    querySelectorAll(sel) {
      return sel.includes('reddit-header-large') ? [headerHost] : [];
    },
  };

  assert.equal(findSidebarToggleButton(fakeDoc), toggleBtn);

  const collapser = createSidebarAutoCollapser();
  assert.equal(collapser.maybeCollapse('/r/foo/comments/123/', fakeDoc), true);
  assert.equal(clickCount, 1);

  // User re-opens sidebar manually on same post page
  expanded = 'true';
  assert.equal(collapser.maybeCollapse('/r/foo/comments/123/', fakeDoc), false);
  assert.equal(clickCount, 1);

  // Navigating to feed then new post allows one collapse again
  collapser.resetForPath('/r/foo/comments/456/');
  assert.equal(collapser.maybeCollapse('/r/foo/comments/456/', fakeDoc), true);
  assert.equal(clickCount, 2);
});

test('left sidebar is never hard-hidden: no hide API and no CSS that removes the rail or its toggle', () => {
  const { createSidebarAutoCollapser } = require('../content.js');
  const collapser = createSidebarAutoCollapser();
  assert.equal(typeof collapser.maybeCollapse, 'function', 'native collapse via Reddit toggle remains');
  assert.equal(collapser.syncHiddenState, undefined, 'hard-hide decision must not exist');

  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  // The only rule allowed to hide the rail is the logged-out sign-up banner collapse,
  // which always comes with the #rcu-signup-rail-toggle button to reopen it.
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cssNoComments.matchAll(/([^{}]*#left-sidebar-container[^{]*)\{([^}]*)\}/g)) {
    if (/display:\s*none/i.test(m[2])) {
      assert.match(m[1].trim(), /^html\[data-rcu-signup-rail="collapsed"\] #left-sidebar-container$/, `ungated rail hide: ${m[1]}`);
    }
  }
  assert.doesNotMatch(css, /#flex-left-nav-container[^{]*\{[^}]*display:\s*none/i);
  assert.doesNotMatch(css, /data-rcu-left-sidebar-hidden/);
});

test('isSignupRail matches only the logged-out sign-up panel, never a logged-in nav sidebar', () => {
  const { isSignupRail } = require('../content.js');
  const railWith = (present) => ({
    querySelector(sel) {
      return sel.split(',').map((s) => s.trim()).some((s) => present.includes(s)) ? {} : null;
    },
  });
  assert.equal(isSignupRail(railWith(['auth-flow-sso-buttons', 'auth-flow-link'])), true);
  assert.equal(isSignupRail(railWith(['auth-flow-link'])), true);
  // Logged-in sidebar: navigation present -> never treated as the banner
  assert.equal(isSignupRail(railWith(['nav'])), false);
  assert.equal(isSignupRail(railWith(['left-nav-top-section', 'auth-flow-link'])), false);
  assert.equal(isSignupRail(railWith([])), false);
  assert.equal(isSignupRail(null), false);
});

test('Collapsible Sign-Up Banner: Customize-only, on by default, collapsed by default, outside loadouts', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'popup.html'), 'utf8');
  const customizeStart = html.indexOf('data-tab-panel="customize"');
  const settingAt = html.indexOf('data-setting="collapsibleSignupRail"');
  assert.ok(settingAt > 0, 'toggle exists in popup');
  assert.ok(customizeStart > 0 && settingAt > customizeStart, 'toggle lives in the Customize tab');
  assert.equal(html.indexOf('data-setting="signupRailCollapsed"'), -1, 'open/closed state is page-owned, not a popup control');

  const popupSrc = fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8');
  assert.match(popupSrc, /STANDALONE_SETTINGS = new Set\(\['collapsibleSignupRail'\]\)/);
  assert.doesNotMatch(popupSrc, /hideSignupRail/);
  const { DEFAULT_SETTINGS } = require('../content.js');
  assert.equal(DEFAULT_SETTINGS.collapsibleSignupRail, true);
  assert.equal(DEFAULT_SETTINGS.signupRailCollapsed, true);
  assert.equal(DEFAULT_SETTINGS.hideSignupRail, undefined);

  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /html\[data-rcu-signup-rail="collapsed"\] #left-sidebar-container \{\s*display: none/);
  assert.match(css, /#rcu-signup-rail-toggle \{[^}]*position: fixed/);
  assert.doesNotMatch(css, /#flex-left-nav-container[^{]*\{[^}]*display:\s*none/i);
});

test('resolveSignupRailState: only logged-out banner, honours setting and remembered state', () => {
  const { resolveSignupRailState } = require('../content.js');
  const on = { enabled: true, collapsibleSignupRail: true, signupRailCollapsed: true };
  assert.equal(resolveSignupRailState(on, true), 'collapsed');
  assert.equal(resolveSignupRailState({ ...on, signupRailCollapsed: false }, true), 'expanded');
  // Logged-in nav sidebar (not a sign-up rail): untouched, no button
  assert.equal(resolveSignupRailState(on, false), null);
  // Feature off or extension off: banner left exactly as Reddit shows it
  assert.equal(resolveSignupRailState({ ...on, collapsibleSignupRail: false }, true), null);
  assert.equal(resolveSignupRailState({ ...on, enabled: false }, true), null);
  assert.equal(resolveSignupRailState(null, true), null);
});

test('mergeLiveSettings keeps page-owned state the popup does not send', () => {
  const { mergeLiveSettings } = require('../content.js');
  const current = { enabled: true, signupRailCollapsed: false, feedRightSidebarCollapsed: false, readingWidth: 740 };
  const merged = mergeLiveSettings(current, { enabled: true, readingWidth: 680 });
  assert.equal(merged.signupRailCollapsed, false, 'remembered open banner survives a popup change');
  assert.equal(merged.feedRightSidebarCollapsed, false);
  assert.equal(merged.readingWidth, 680, 'popup values still win');
});

test('markFirstTopCommentInRoot tags only first depth=0 comment, never marks OP, strips legacy data-rcu-op', () => {
  const { markFirstTopCommentInRoot } = require('../content.js');

  function makeComment(author, depth) {
    const attrs = new Map([['author', author], ['depth', String(depth)]]);
    return {
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
    };
  }

  const c1 = makeComment('OtherUser', 0);
  const c2 = makeComment('op_name', 1);
  const c3 = makeComment('OP_Name', 0);
  const c4 = makeComment('[deleted]', 0);
  const fakeRoot = { querySelectorAll: () => [c1, c2, c3, c4] };

  // Simulate a legacy OP-highlight tag left over from an older version.
  c2.setAttribute('data-rcu-op', 'true');
  c3.setAttribute('data-rcu-op', 'true');

  markFirstTopCommentInRoot(fakeRoot);
  assert.equal(c1.getAttribute('data-rcu-op'), null);
  assert.equal(c1.getAttribute('data-rcu-first-top'), 'true');
  assert.equal(c2.getAttribute('data-rcu-op'), null);
  assert.equal(c2.getAttribute('data-rcu-first-top'), null);
  assert.equal(c3.getAttribute('data-rcu-op'), null);
  assert.equal(c3.getAttribute('data-rcu-first-top'), null);
  assert.equal(c4.getAttribute('data-rcu-op'), null);
  assert.equal(c4.getAttribute('data-rcu-first-top'), null);
});

test('styles.css parses cleanly with balanced braces and gates all page rules behind data-rcu-active', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');

  let depth = 0;
  for (const ch of stripped) {
    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
    assert.ok(depth >= 0, 'unexpected closing brace in styles.css');
  }
  assert.equal(depth, 0, 'unclosed brace in styles.css');

  function splitTopLevelCommas(input) {
    const out = [];
    let paren = 0;
    let bracket = 0;
    let current = '';
    for (const ch of input) {
      if (ch === '(') paren += 1;
      else if (ch === ')') paren -= 1;
      else if (ch === '[') bracket += 1;
      else if (ch === ']') bracket -= 1;
      if (ch === ',' && paren === 0 && bracket === 0) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) out.push(current.trim());
    return out;
  }

  function extractStyleRuleSelectors(cssText) {
    const out = [];
    const len = cssText.length;

    function skipBlock(startIdx) {
      let blockDepth = 1;
      let idx = startIdx;
      while (idx < len && blockDepth > 0) {
        if (cssText[idx] === '{') blockDepth += 1;
        else if (cssText[idx] === '}') blockDepth -= 1;
        idx += 1;
      }
      return idx;
    }

    function walk(startIdx, endIdx) {
      let cursor = startIdx;
      while (cursor < endIdx) {
        const braceOpen = cssText.indexOf('{', cursor);
        if (braceOpen === -1 || braceOpen >= endIdx) break;
        const prelude = cssText.slice(cursor, braceOpen).trim();
        const blockEnd = skipBlock(braceOpen + 1);
        if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
          walk(braceOpen + 1, blockEnd - 1);
        } else if (!prelude.startsWith('@')) {
          out.push(prelude);
        }
        cursor = blockEnd;
      }
    }

    walk(0, len);
    return out;
  }

  const selectors = extractStyleRuleSelectors(stripped);
  assert.ok(selectors.length > 5, 'expected style rules in styles.css');
  for (const selectorBlock of selectors) {
    for (const sel of splitTopLevelCommas(selectorBlock)) {
      const gated = sel.startsWith('html[data-rcu-active="true"]')
        || sel.startsWith('html.rcu-enabled.rcu-hide-right-sidebar')
        || sel.startsWith('html.rcu-enabled ')
        || sel.startsWith('html[data-rcu-feed-sidebar="collapsed"]')
        || sel.startsWith('html[data-rcu-feed-sidebar="expanded"]')
        || sel.startsWith('html[data-rcu-custom-font="true"]')
        || sel.startsWith('html[data-rcu-signup-rail="collapsed"]')
        || sel.startsWith('html[data-rcu-signup-rail="expanded"]')
        || sel.includes('#rcu-signup-rail-toggle')
        || sel.includes('#rcu-sticky-header')
        || sel.includes('#rcu-feed-sidebar-toggle');
      assert.equal(gated, true, `Ungated selector in styles.css: ${sel}`);
    }
  }
});

test('isEditableEvent suppresses shortcuts in light DOM inputs and Shadow DOM contenteditable elements', () => {
  const { isEditableEvent } = require('../content.js');

  const inputEl = { tagName: 'INPUT', isContentEditable: false, getAttribute: () => null };
  const textareaEl = { tagName: 'TEXTAREA', isContentEditable: false, getAttribute: () => null };
  const selectEl = { tagName: 'SELECT', isContentEditable: false, getAttribute: () => null };
  const shadowEditor = { tagName: 'DIV', isContentEditable: true, getAttribute: () => 'textbox' };
  const outerHost = { tagName: 'SHREDDIT-COMPOSER', isContentEditable: false, getAttribute: () => null };
  const regularComment = { tagName: 'SHREDDIT-COMMENT', isContentEditable: false, getAttribute: () => null };

  assert.equal(isEditableEvent({ composedPath: () => [inputEl] }), true);
  assert.equal(isEditableEvent({ composedPath: () => [textareaEl] }), true);
  assert.equal(isEditableEvent({ composedPath: () => [selectEl] }), true);
  assert.equal(isEditableEvent({ composedPath: () => [shadowEditor, outerHost] }), true);
  assert.equal(isEditableEvent({ composedPath: () => [regularComment] }), false);
  assert.equal(isEditableEvent({ target: regularComment }), false);
});

test('computeNextCommentIndex steps forward/backward cleanly relative to sticky clearance', () => {
  const { computeNextCommentIndex } = require('../content.js');

  const offsets = [-200, 102, 420];

  assert.equal(computeNextCommentIndex(offsets, 100, 1), 2);
  assert.equal(computeNextCommentIndex(offsets, 100, -1), 0);
  assert.equal(computeNextCommentIndex([-300, -100], 100, 1), 1);
  assert.equal(computeNextCommentIndex([200, 500], 100, -1), 0);
  assert.equal(computeNextCommentIndex([], 100, 1), -1);
});

test('Vim-order Y/U/I/O: U next (down), I previous (up); Y and O are not direction keys', () => {
  const { NAV_KEY_DIRECTIONS } = require('../content.js');
  assert.deepEqual({ ...NAV_KEY_DIRECTIONS }, { u: 1, i: -1 });
});

test('resolveShortcutAction maps Y/U/I/O to actions only in the right page and state', () => {
  const { resolveShortcutAction } = require('../content.js');
  const base = {
    key: 'o', onPost: false, onFeed: true, enabled: true, keyboardNav: true,
    repeat: false, modifier: false, composing: false, editable: false, defaultPrevented: false,
    dialogOpen: false, hasFocusedPost: true,
  };
  const post = { onPost: true, onFeed: false };
  const act = (over) => resolveShortcutAction({ ...base, ...over });

  // Happy paths: Y back (left), U next (down), I previous (up), O open (right)
  assert.equal(act({ key: 'u' }), 'next');
  assert.equal(act({ key: 'i' }), 'prev');
  assert.equal(act({ key: 'u', ...post }), 'next');
  assert.equal(act({ key: 'I', ...post }), 'prev');
  assert.equal(act({ key: 'o' }), 'open');
  assert.equal(act({ key: 'y', ...post }), 'back');

  // O only opens a post the user explicitly navigated to, and only on a feed (no OP jump anymore)
  assert.equal(act({ key: 'o', hasFocusedPost: false }), null);
  assert.equal(act({ key: 'o', ...post }), null);
  // Y only goes back from a post page
  assert.equal(act({ key: 'y' }), null);
  // Old bindings are gone; Reddit keeps its own J/K/H/M
  for (const key of ['j', 'k', 'm', 'h']) {
    assert.equal(act({ key }), null, `old key ${key} on feed`);
    assert.equal(act({ key, ...post }), null, `old key ${key} on post`);
  }
  // Pages that are neither post nor feed: nothing
  for (const key of ['y', 'u', 'i', 'o']) {
    assert.equal(act({ key, onPost: false, onFeed: false }), null, `key ${key} on other page`);
  }

  // Must never fire while typing, with modifiers, open dialogs, if already handled, or disabled
  for (const key of ['y', 'u', 'i', 'o']) {
    const ctx = key === 'y' ? post : {};
    assert.equal(act({ key, ...ctx, editable: true }), null, `${key} editable`);
    assert.equal(act({ key, ...ctx, modifier: true }), null, `${key} modifier`);
    assert.equal(act({ key, ...ctx, composing: true }), null, `${key} composing`);
    assert.equal(act({ key, ...ctx, dialogOpen: true }), null, `${key} dialog`);
    assert.equal(act({ key, ...ctx, defaultPrevented: true }), null, `${key} defaultPrevented`);
    assert.equal(act({ key, ...ctx, enabled: false }), null, `${key} disabled`);
    assert.equal(act({ key, ...ctx, keyboardNav: false }), null, `${key} keyboardNav off`);
  }
  // Held O/Y must not open or go back repeatedly; held U/I may keep stepping
  assert.equal(act({ key: 'o', repeat: true }), null);
  assert.equal(act({ key: 'y', ...post, repeat: true }), null);
  assert.equal(act({ key: 'u', repeat: true }), 'next');

  // Unrelated keys
  assert.equal(act({ key: 'x' }), null);
  assert.equal(act({ key: 'Enter' }), null);
  assert.equal(act({ key: undefined }), null);
});

test('resolveBackTarget prefers in-app history, else the post subreddit', () => {
  const { resolveBackTarget } = require('../content.js');
  assert.deepEqual(resolveBackTarget('/r/AskReddit/comments/abc/title/', true), { type: 'history' });
  assert.deepEqual(resolveBackTarget('/r/AskReddit/comments/abc/title/', false), { type: 'url', url: '/r/AskReddit/' });
  assert.deepEqual(resolveBackTarget('/comments/abc/', false), { type: 'url', url: '/' });
});

test('popup.html defines Loadouts + Customize tabs and popup.js wires one-click presets, Custom auto-detection, and Reset to Preset', async () => {
  const {
    CONTROL_SETTING_KEYS,
    LOADOUT_PRESETS,
    STORAGE_DEBOUNCE_MS,
    hydratePopup,
  } = require('../popup.js');

  assert.equal(STORAGE_DEBOUNCE_MS, 150);

  const expectedKeys = [
    'autoCollapseAutoMod',
    'autoCollapseSidebar',
    'centeredLayout',
    'collapsibleFeedSidebar',
    'collapsibleSignupRail',
    'customFontFamily',
    'customThemeAccent',
    'customThemeBg',
    'customThemeSurface',
    'customThemeText',
    'dimCommentActions',
    'enabled',
    'enhanceThreadLines',
    'fontFamilyPreset',
    'fontSize',
    'hideAvatars',
    'hidePromotedAds',
    'hideVoteCounts',
    'highContrastText',
    'keyboardNav',
    'lineHeight',
    'opJump',
    'readingTheme',
    'readingWidth',
    'scalePostTitles',
    'stickyHeader',
    'threadSpacing',
  ];

  assert.deepEqual([...CONTROL_SETTING_KEYS].sort(), expectedKeys);

  const html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  const activeHtml = html.replace(/<!--[\s\S]*?-->/g, '');
  const htmlKeys = [...new Set([...activeHtml.matchAll(/data-setting="([a-zA-Z0-9]+)"/g)].map((m) => m[1]))].sort();
  const expectedActiveKeys = expectedKeys.filter(
    (k) => k !== 'readingTheme' && !k.startsWith('customTheme')
  );
  assert.deepEqual(htmlKeys, expectedActiveKeys);

  const activePresetCards = [...activeHtml.matchAll(/data-preset="([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(activePresetCards, ['clean-default', 'deep-reader', 'power-wide', 'minimalist']);
  assert.doesNotMatch(activeHtml, /loadouts-footnote|One-click loadouts apply immediately/);
  assert.doesNotMatch(activeHtml, /Warm Sepia|True Black/);
  assert.doesNotMatch(activeHtml, /class="swatch"/);
  assert.match(activeHtml, /class="scheme-badge"/);

  const controls = [];
  const stepButtons = [];
  const presetButtons = [];
  const tabButtons = [];
  const tabPanels = [];
  const loadoutCards = [];
  const valueBadges = new Map();
  const customFontWrap = { hidden: true };
  const customThemePanel = { hidden: true };
  const customPill = { hidden: true };
  const customBanner = { hidden: true };
  const customBannerLabel = { textContent: '' };
  const resetListeners = {};
  const resetBtn = {
    disabled: false,
    addEventListener: (evt, fn) => { resetListeners[evt] = fn; },
    click: () => { if (resetListeners.click) resetListeners.click(); },
  };
  const resetPresetListeners = {};
  const resetPresetBtn = {
    disabled: false,
    addEventListener: (evt, fn) => { resetPresetListeners[evt] = fn; },
    click: () => { if (resetPresetListeners.click) resetPresetListeners.click(); },
  };

  function makeTabButton(id, selected) {
    const attrs = new Map([['data-tab-btn', id], ['aria-selected', selected ? 'true' : 'false']]);
    const listeners = {};
    const btn = {
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      addEventListener: (evt, fn) => { listeners[evt] = fn; },
      click: () => { if (listeners.click) listeners.click(); },
    };
    tabButtons.push(btn);
    return btn;
  }
  const loadoutsTabBtn = makeTabButton('loadouts', true);
  const customizeTabBtn = makeTabButton('customize', false);

  function makeTabPanel(id, hidden) {
    const panel = {
      hidden,
      getAttribute: (k) => (k === 'data-tab-panel' ? id : null),
    };
    tabPanels.push(panel);
    return panel;
  }
  const loadoutsPanel = makeTabPanel('loadouts', false);
  const customizePanel = makeTabPanel('customize', true);

  for (const id of ['clean-default', 'deep-reader', 'power-wide', 'minimalist']) {
    const attrs = new Map([['data-preset', id], ['data-active', 'false'], ['aria-pressed', 'false']]);
    const listeners = {};
    loadoutCards.push({
      disabled: false,
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      addEventListener: (evt, fn) => { listeners[evt] = fn; },
      click: () => { if (listeners.click) listeners.click(); },
    });
  }

  function makeControl(key, type, value = '', tagName = 'INPUT') {
    const listeners = {};
    const ctrl = {
      tagName,
      type,
      value: String(value),
      checked: false,
      disabled: false,
      getAttribute: (name) => (name === 'data-setting' ? key : null),
      addEventListener: (evt, fn) => { listeners[evt] = fn; },
      trigger(evt, nextVal) {
        if (type === 'checkbox' || type === 'radio') this.checked = Boolean(nextVal);
        else this.value = String(nextVal);
        if (listeners[evt]) listeners[evt]();
      },
    };
    controls.push(ctrl);
    return ctrl;
  }

  for (const key of expectedKeys) {
    if (key === 'readingWidth') {
      makeControl(key, 'range', '740');
      valueBadges.set(key, { textContent: '' });
    } else if (key === 'fontSize') {
      makeControl(key, 'range', '15');
      valueBadges.set(key, { textContent: '' });
    } else if (key === 'lineHeight') {
      makeControl(key, 'range', '1.6');
      valueBadges.set(key, { textContent: '' });
    } else if (key === 'readingTheme') {
      makeControl(key, 'radio', 'default');
      makeControl(key, 'radio', 'sepia');
      makeControl(key, 'radio', 'oled');
      makeControl(key, 'radio', 'custom');
    } else if (key === 'fontFamilyPreset') {
      makeControl(key, 'select-one', 'default', 'SELECT');
    } else if (key === 'customFontFamily') {
      makeControl(key, 'text', '');
    } else if (key.startsWith('customTheme')) {
      makeControl(key, 'color', '#2e3440');
    } else {
      makeControl(key, 'checkbox');
    }
  }

  function makeStepButton(targetKey, delta) {
    const listeners = {};
    const btn = {
      disabled: false,
      getAttribute: (name) => (name === 'data-step-for' ? targetKey : name === 'data-step' ? String(delta) : null),
      addEventListener: (evt, fn) => { listeners[evt] = fn; },
      click: () => { if (listeners.click) listeners.click(); },
    };
    stepButtons.push(btn);
    return btn;
  }

  const fontUpBtn = makeStepButton('fontSize', 1);
  const lineDownBtn = makeStepButton('lineHeight', -0.05);

  function makePresetButton(presetId) {
    const listeners = {};
    const btn = {
      disabled: false,
      getAttribute: (name) => (name === 'data-theme-preset' ? presetId : null),
      addEventListener: (evt, fn) => { listeners[evt] = fn; },
      click: () => { if (listeners.click) listeners.click(); },
    };
    presetButtons.push(btn);
    return btn;
  }

  const solarizedBtn = makePresetButton('solarized');

  const bodyAttrs = new Map();
  const fakeDoc = {
    body: {
      setAttribute: (k, v) => bodyAttrs.set(k, v),
      getAttribute: (k) => bodyAttrs.get(k) ?? null,
    },
    querySelectorAll: (sel) => {
      if (sel === '[data-setting]') return controls;
      if (sel === '[data-step-for]') return stepButtons;
      if (sel === '[data-theme-preset]') return presetButtons;
      if (sel === '[data-tab-btn]') return tabButtons;
      if (sel === '[data-tab-panel]') return tabPanels;
      if (sel === '[data-preset]') return loadoutCards;
      return [];
    },
    querySelector: (sel) => {
      if (sel === '#rcu-reset-typography') return resetBtn;
      if (sel === '#rcu-reset-preset') return resetPresetBtn;
      if (sel === '#rcu-custom-pill') return customPill;
      if (sel === '#rcu-custom-banner') return customBanner;
      if (sel === '#rcu-custom-banner-label') return customBannerLabel;
      if (sel === '#rcu-custom-font-wrap') return customFontWrap;
      if (sel === '#rcu-custom-theme-panel') return customThemePanel;
      const badgeMatch = sel.match(/^\[data-value-for="([^"]+)"\]$/);
      return badgeMatch ? valueBadges.get(badgeMatch[1]) ?? null : null;
    },
  };

  const savedWrites = [];
  const removedKeys = [];
  const fakeStorage = {
    get(defaults, cb) {
      if (typeof defaults === 'string') {
        cb(defaults === 'opHighlight' ? { opHighlight: true } : {});
        return;
      }
      cb({
        ...defaults,
        enabled: false,
        readingTheme: 'sepia',
        activePreset: 'oled-focus',
        basePreset: 'oled-focus',
      });
    },
    set(payload) {
      savedWrites.push(payload);
    },
    remove(key) {
      removedKeys.push(key);
    },
  };

  const sentMessages = [];
  const fakeTabs = {
    query(_q, cb) { cb([{ id: 42 }]); },
    sendMessage(tabId, msg, cb) {
      sentMessages.push({ tabId, msg });
      if (cb) cb();
    },
  };

  hydratePopup(fakeDoc, fakeStorage, fakeTabs);

  // Legacy opHighlight storage key is purged on popup load.
  assert.deepEqual(removedKeys, ['opHighlight']);

  assert.equal(fakeDoc.body.getAttribute('data-disabled'), 'true');
  assert.equal(resetBtn.disabled, true);
  assert.equal(customPill.hidden, true);
  assert.equal(customBanner.hidden, true);
  assert.equal(loadoutCards.find((c) => c.getAttribute('data-preset') === 'power-wide').getAttribute('data-active'), 'true');
  assert.equal(valueBadges.get('readingWidth').textContent, '740px');
  assert.equal(loadoutsPanel.hidden, false);
  assert.equal(customizePanel.hidden, true);

  const enabledBox = controls.find((c) => c.getAttribute('data-setting') === 'enabled');
  const fontSelect = controls.find((c) => c.getAttribute('data-setting') === 'fontFamilyPreset');
  const customRadio = controls.find((c) => c.getAttribute('data-setting') === 'readingTheme' && c.value === 'custom');
  const bgPicker = controls.find((c) => c.getAttribute('data-setting') === 'customThemeBg');
  const hideAvatarsBox = controls.find((c) => c.getAttribute('data-setting') === 'hideAvatars');
  const hideVotesBox = controls.find((c) => c.getAttribute('data-setting') === 'hideVoteCounts');

  // Master toggle resumes cleanly without flipping preset
  enabledBox.trigger('change', true);
  assert.equal(fakeDoc.body.getAttribute('data-disabled'), 'false');
  assert.equal(customPill.hidden, true);
  assert.deepEqual(savedWrites[0], { enabled: true });

  // Tab switching works
  customizeTabBtn.click();
  assert.equal(customizeTabBtn.getAttribute('aria-selected'), 'true');
  assert.equal(loadoutsPanel.hidden, true);
  assert.equal(customizePanel.hidden, false);
  loadoutsTabBtn.click();
  assert.equal(loadoutsPanel.hidden, false);

  // Clicking Deep Reader loadout applies its theme-free typography bundle & highlights card
  const deepCard = loadoutCards.find((c) => c.getAttribute('data-preset') === 'deep-reader');
  const powerCard = loadoutCards.find((c) => c.getAttribute('data-preset') === 'power-wide');
  const minimalistCard = loadoutCards.find((c) => c.getAttribute('data-preset') === 'minimalist');
  deepCard.click();
  assert.equal(deepCard.getAttribute('data-active'), 'true');
  assert.equal(valueBadges.get('readingWidth').textContent, '680px');
  assert.equal(valueBadges.get('fontSize').textContent, '16px');
  assert.equal(valueBadges.get('lineHeight').textContent, '1.70');
  assert.equal(hideVotesBox.checked, true);
  assert.equal(hideAvatarsBox.checked, false);
  assert.equal(customPill.hidden, true);
  assert.equal(savedWrites[savedWrites.length - 1].readingTheme, 'default');

  // Modifying a single Customize stepper switches activePreset -> 'custom' & shows Reset to Preset
  fontUpBtn.click();
  assert.equal(valueBadges.get('fontSize').textContent, '17px');
  assert.equal(customPill.hidden, false);
  assert.equal(customBanner.hidden, false);
  assert.equal(deepCard.getAttribute('data-active'), 'false');
  assert.match(customBannerLabel.textContent, /Deep Reader/);
  assert.equal(savedWrites[savedWrites.length - 1].activePreset, 'custom');

  // Clicking Reset to Preset restores Deep Reader cleanly
  resetPresetBtn.click();
  assert.equal(customPill.hidden, true);
  assert.equal(deepCard.getAttribute('data-active'), 'true');
  assert.equal(valueBadges.get('fontSize').textContent, '16px');
  assert.equal(savedWrites[savedWrites.length - 1].activePreset, 'deep-reader');

  // Clicking Power / Wide applies 920px wide reading scheme with Y/U/I/O nav
  powerCard.click();
  assert.equal(powerCard.getAttribute('data-active'), 'true');
  assert.equal(valueBadges.get('readingWidth').textContent, '920px');
  assert.equal(valueBadges.get('fontSize').textContent, '15px');
  assert.equal(valueBadges.get('lineHeight').textContent, '1.55');
  assert.equal(hideVotesBox.checked, false);
  assert.equal(savedWrites[savedWrites.length - 1].activePreset, 'power-wide');

  // Clicking Minimalist enables hideAvatars & hideVoteCounts without custom themes
  minimalistCard.click();
  assert.equal(hideAvatarsBox.checked, true);
  assert.equal(hideVotesBox.checked, true);
  assert.equal(valueBadges.get('readingWidth').textContent, '760px');
  assert.equal(valueBadges.get('fontSize').textContent, '14px');
  assert.equal(valueBadges.get('lineHeight').textContent, '1.45');
  assert.equal(savedWrites[savedWrites.length - 1].readingTheme, 'default');

  // Font select -> custom, debounced slider drag, and Reset to Defaults work cleanly without themes
  fontSelect.trigger('change', 'custom');
  assert.equal(customFontWrap.hidden, false);
  assert.equal(customPill.hidden, false);
  assert.equal(customThemePanel.hidden, true);

  lineDownBtn.click();
  assert.equal(valueBadges.get('lineHeight').textContent, '1.40');

  const widthControl = controls.find((c) => c.getAttribute('data-setting') === 'readingWidth');
  const writesBeforeDrag = savedWrites.length;
  const msgsBeforeDrag = sentMessages.length;
  widthControl.trigger('input', '800');
  assert.equal(sentMessages.length, msgsBeforeDrag + 1);
  assert.equal(sentMessages[sentMessages.length - 1].msg.settings.readingWidth, 800);
  assert.equal(sentMessages[sentMessages.length - 1].msg.settings.activePreset, 'custom');
  assert.equal(savedWrites.length, writesBeforeDrag);

  await new Promise((r) => setTimeout(r, 180));
  assert.equal(savedWrites.length, writesBeforeDrag + 1);
  assert.equal(savedWrites[savedWrites.length - 1].readingWidth, 800);
  assert.equal(savedWrites[savedWrites.length - 1].activePreset, 'custom');

  // Verify theme-free Layout & Reading Scheme bundles and Phase 2 deferral
  assert.equal(LOADOUT_PRESETS['clean-default'].readingWidth, 740);
  assert.equal('opHighlight' in LOADOUT_PRESETS['clean-default'], false);
  assert.equal(LOADOUT_PRESETS['clean-default'].opJump, true);
  assert.equal(LOADOUT_PRESETS['clean-default'].readingTheme, 'default');
  assert.equal(LOADOUT_PRESETS['deep-reader'].readingWidth, 680);
  assert.equal('opHighlight' in LOADOUT_PRESETS['deep-reader'], false);
  assert.equal(LOADOUT_PRESETS['deep-reader'].opJump, true);
  assert.equal(LOADOUT_PRESETS['deep-reader'].readingTheme, 'default');
  assert.equal(LOADOUT_PRESETS['power-wide'].readingWidth, 920);
  assert.equal(LOADOUT_PRESETS['power-wide'].lineHeight, 1.55);
  assert.equal('opHighlight' in LOADOUT_PRESETS['power-wide'], false);
  assert.equal(LOADOUT_PRESETS['power-wide'].opJump, true);
  assert.equal(LOADOUT_PRESETS['power-wide'].readingTheme, 'default');
  assert.equal(LOADOUT_PRESETS['minimalist'].readingWidth, 760);
  assert.equal(LOADOUT_PRESETS['minimalist'].lineHeight, 1.45);
  assert.equal('opHighlight' in LOADOUT_PRESETS['minimalist'], false);
  assert.equal(LOADOUT_PRESETS['minimalist'].opJump, true);
  assert.equal(LOADOUT_PRESETS['minimalist'].hideAvatars, true);
  assert.equal(LOADOUT_PRESETS['oled-focus'], undefined);

  resetBtn.click();
  assert.equal(valueBadges.get('readingWidth').textContent, '740px');
  assert.equal(valueBadges.get('fontSize').textContent, '15px');
  assert.equal(valueBadges.get('lineHeight').textContent, '1.60');
  assert.equal(customThemePanel.hidden, true);
  assert.ok(customRadio || bgPicker || solarizedBtn);
});

test('Finding 1: buildShadowCss avoids ::slotted opacity rules that override light-DOM hover restoration', () => {
  const { DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');

  const css = buildShadowCss(DEFAULT_SETTINGS, true, 'light');
  assert.doesNotMatch(css, /::slotted\([^)]*actionRow|::slotted\([^)]*shreddit-comment-action-row/);

  const lightCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(lightCss, /shreddit-comment \[slot="actionRow"\]:is\(:hover, :focus-within\)/);
});

test('Finding 2: enhanceThreadLines avoids solid #FF4500 background fill and forced position: relative !important, and styles.css clips overflow', () => {
  const { DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');

  const css = buildShadowCss(DEFAULT_SETTINGS, true, 'dark');
  assert.doesNotMatch(css, /position:\s*relative\s*!important/);
  assert.doesNotMatch(css, /background-color:\s*#FF4500\s*!important/i);
  assert.match(css, /border-color:\s*#FF4500\s*!important/i);

  const lightCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(lightCss, /overflow-x:\s*clip\s*!important/);
});

test('Finding 3: autoCollapseSidebar skips hidden mobile drawer toggle and clicks visible desktop collapse button', () => {
  const { createSidebarAutoCollapser, findSidebarToggleButton } = require('../content.js');

  let desktopClicks = 0;
  let desktopExpanded = 'true';

  const hiddenMobileBtn = {
    getAttribute: (k) => (k === 'aria-expanded' ? 'false' : null),
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    click() { throw new Error('must not click hidden button'); },
  };
  const visibleDesktopBtn = {
    getAttribute: (k) => (k === 'aria-expanded' ? desktopExpanded : null),
    getBoundingClientRect: () => ({ width: 32, height: 32 }),
    click() {
      desktopClicks += 1;
      desktopExpanded = desktopExpanded === 'true' ? 'false' : 'true';
    },
  };
  const visibleSidebarRail = {
    offsetWidth: 256,
    getBoundingClientRect: () => ({ width: 256, height: 800 }),
  };

  const fakeDoc = {
    querySelector(sel) {
      if (sel === '#left-nav-drawer-button') return hiddenMobileBtn;
      if (sel === '#flex-nav-collapse-button') return visibleDesktopBtn;
      if (sel.includes('#flex-left-nav-container')) return visibleSidebarRail;
      return null;
    },
    querySelectorAll() { return []; },
  };

  assert.equal(findSidebarToggleButton(fakeDoc), visibleDesktopBtn);

  const collapser = createSidebarAutoCollapser();
  assert.equal(collapser.maybeCollapse('/r/foo/comments/999/', fakeDoc), true);
  assert.equal(desktopClicks, 1);
});

test('Finding 4: computeNextCommentIndex advances through short bottom comments using lastIndex', () => {
  const { computeNextCommentIndex } = require('../content.js');

  // Near bottom of page, maxScrollY keeps all 3 remaining comments below clearance (100px)
  const bottomOffsets = [350, 420, 490];
  assert.equal(computeNextCommentIndex(bottomOffsets, 100, 1, 0), 1);
  assert.equal(computeNextCommentIndex(bottomOffsets, 100, 1, 1), 2);
  assert.equal(computeNextCommentIndex(bottomOffsets, 100, 1, 2), 2);
  assert.equal(computeNextCommentIndex(bottomOffsets, 100, -1, 2), 1);
  assert.equal(computeNextCommentIndex(bottomOffsets, 100, -1, 0), 0);
});

test('Finding 5: createShadowStyleManager short-circuits replaceSync when CSS text is unchanged', () => {
  const { createShadowStyleManager } = require('../content.js');

  let replaceCalls = 0;
  class CountingSheet {
    replaceSync(text) {
      replaceCalls += 1;
      this.css = text;
    }
  }

  const manager = createShadowStyleManager(null, CountingSheet);
  manager.update('/* same */');
  manager.update('/* same */');
  assert.equal(replaceCalls, 1);

  manager.update('/* changed */');
  assert.equal(replaceCalls, 2);
});

test('Finding 6: styles.css hides #rcu-sticky-header with visibility: hidden and keeps z-index below header menus', () => {
  const lightCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(lightCss, /#rcu-sticky-header\s*\{[^}]*visibility:\s*hidden/);
  assert.match(lightCss, /#rcu-sticky-header\[data-visible="true"\]\s*\{[^}]*visibility:\s*visible/);
  const zMatch = lightCss.match(/#rcu-sticky-header\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(zMatch && Number(zMatch[1]) <= 10, 'expected #rcu-sticky-header z-index <= 10');
});

test('isAutoModeratorComment detects pinned/top-level AutoModerator by attribute or owned author link', () => {
  const { isAutoModeratorComment } = require('../content.js');

  function makeComment({ author = null, depth = '0', sticky = false, links = [] }) {
    return {
      getAttribute: (k) => (k === 'author' ? author : k === 'depth' ? depth : null),
      hasAttribute: (k) => (sticky && k === 'is-sticky'),
      querySelectorAll: () => links,
    };
  }

  assert.equal(isAutoModeratorComment(makeComment({ author: 'AutoModerator', depth: '0' })), true);
  assert.equal(isAutoModeratorComment(makeComment({ author: 'automoderator', depth: '1', sticky: true })), true);
  assert.equal(isAutoModeratorComment(makeComment({ author: 'AutoModerator', depth: '1', sticky: false })), false);
  assert.equal(isAutoModeratorComment(makeComment({ author: 'RegularUser', depth: '0' })), false);

  const ownedLink = {
    getAttribute: (k) => (k === 'href' ? 'https://www.reddit.com/user/AutoModerator/' : null),
    closest: null,
  };
  const commentWithLink = makeComment({ author: null, depth: '0', links: [ownedLink] });
  ownedLink.closest = () => commentWithLink;
  assert.equal(isAutoModeratorComment(commentWithLink), true);

  const nestedChildLink = {
    getAttribute: (k) => (k === 'href' ? '/u/AutoModerator' : null),
    closest: () => ({ other: true }),
  };
  assert.equal(isAutoModeratorComment(makeComment({ author: 'Human', depth: '0', links: [nestedChildLink] })), false);
});

test('createAutoModCollapser collapses AutoModerator once per page load and respects manual expansion', () => {
  const { createAutoModCollapser } = require('../content.js');

  let collapseClicks = 0;
  let detailsOpen = true;
  const detailsEl = {
    hasAttribute: (k) => (k === 'open' ? detailsOpen : false),
  };
  const toggleBtn = {
    click() {
      collapseClicks += 1;
      detailsOpen = !detailsOpen;
    },
  };
  const autoModComment = {
    getAttribute: (k) => (k === 'author' ? 'AutoModerator' : k === 'depth' ? '0' : k === 'thingid' ? 't1_mod1' : null),
    hasAttribute: () => false,
    querySelectorAll: () => [],
    shadowRoot: {
      querySelector(sel) {
        if (sel === 'details') return detailsEl;
        if (sel.includes('comment-collapse-button')) return toggleBtn;
        return null;
      },
    },
  };
  const fakeRoot = { querySelectorAll: () => [autoModComment] };

  const collapser = createAutoModCollapser();
  assert.equal(collapser.maybeCollapseInRoot('/r/sub/comments/abc/', fakeRoot), 1);
  assert.equal(collapseClicks, 1);
  assert.equal(detailsOpen, false);

  // User manually clicks to re-expand AutoModerator on the same page
  detailsOpen = true;
  assert.equal(collapser.maybeCollapseInRoot('/r/sub/comments/abc/', fakeRoot), 0);
  assert.equal(collapseClicks, 1);
  assert.equal(detailsOpen, true);

  // Navigating to a different post resets and collapses that post's AutoModerator once
  assert.equal(collapser.maybeCollapseInRoot('/r/sub/comments/def/', fakeRoot), 1);
  assert.equal(collapseClicks, 2);
});

test('hidePromotedUnitsInRoot marks ad elements and unmarks when disabled', () => {
  const { hidePromotedUnitsInRoot } = require('../content.js');

  function makeNode(hasAdChild = false) {
    const attrs = new Map();
    return {
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      querySelector: () => (hasAdChild ? {} : null),
    };
  }

  const adBanner = makeNode();
  const promotedComment = makeNode(true);
  const regularComment = makeNode(false);

  const fakeRoot = {
    querySelectorAll(sel) {
      if (sel.includes('shreddit-ad-post')) return [adBanner];
      if (sel === 'shreddit-comment') return [promotedComment, regularComment];
      if (sel === '[data-rcu-promoted-hidden="true"]') {
        return [adBanner, promotedComment, regularComment].filter((n) => n.getAttribute('data-rcu-promoted-hidden') === 'true');
      }
      return [];
    },
  };

  hidePromotedUnitsInRoot(fakeRoot, true);
  assert.equal(adBanner.getAttribute('data-rcu-promoted-hidden'), 'true');
  assert.equal(promotedComment.getAttribute('data-rcu-promoted-hidden'), 'true');
  assert.equal(regularComment.getAttribute('data-rcu-promoted-hidden'), null);

  hidePromotedUnitsInRoot(fakeRoot, false);
  assert.equal(adBanner.getAttribute('data-rcu-promoted-hidden'), null);
  assert.equal(promotedComment.getAttribute('data-rcu-promoted-hidden'), null);
});

test('getOpComments and computeNextOpJumpState cycle through visible OP comments cleanly', () => {
  const { getOpComments, computeNextOpJumpState } = require('../content.js');

  const visibleOp1 = {
    getAttribute: (k) => (k === 'author' ? 'OriginalPoster' : null),
    getBoundingClientRect: () => ({ width: 500, height: 80 }),
  };
  const hiddenOp = {
    getAttribute: (k) => (k === 'author' ? 'originalposter' : null),
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
  };
  const visibleOther = {
    getAttribute: (k) => (k === 'author' ? 'Commenter' : null),
    getBoundingClientRect: () => ({ width: 500, height: 80 }),
  };
  const visibleOp2 = {
    getAttribute: (k) => (k === 'author' ? 'originalposter' : null),
    getBoundingClientRect: () => ({ width: 500, height: 120 }),
  };

  const fakeRoot = {
    querySelectorAll: () => [visibleOp1, hiddenOp, visibleOther, visibleOp2],
  };

  assert.deepEqual(getOpComments(fakeRoot, 'OriginalPoster'), [visibleOp1, visibleOp2]);
  assert.deepEqual(computeNextOpJumpState(-1, 0), { targetIndex: -1, nextButtonNumber: 0, total: 0 });
  assert.deepEqual(computeNextOpJumpState(-1, 3), { targetIndex: 0, nextButtonNumber: 1, total: 3 });
  assert.deepEqual(computeNextOpJumpState(0, 3), { targetIndex: 1, nextButtonNumber: 2, total: 3 });
  assert.deepEqual(computeNextOpJumpState(1, 3), { targetIndex: 2, nextButtonNumber: 3, total: 3 });
  assert.deepEqual(computeNextOpJumpState(2, 3), { targetIndex: 0, nextButtonNumber: 1, total: 3 });
});

test('buildShadowCss defers Phase 2 themes while preserving high-contrast text, ad hiding, and vote hiding', () => {
  const { ENABLE_THEMES_PHASE_2, DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');

  assert.equal(ENABLE_THEMES_PHASE_2, false);

  const staleSepiaCss = buildShadowCss({ ...DEFAULT_SETTINGS, readingTheme: 'sepia' }, true, 'dark');
  assert.doesNotMatch(staleSepiaCss, /#F4ECD8|#EFE5CE|#3B3126|--rcu-bg|--rcu-surface|--color-neutral-background/);
  assert.match(staleSepiaCss, /#D7DADC/);

  const staleOledCss = buildShadowCss(
    { ...DEFAULT_SETTINGS, readingTheme: 'oled', hideVoteCounts: true, hidePromotedAds: true },
    true,
    'light'
  );
  assert.doesNotMatch(staleOledCss, /#000000|#0D0D0D|#1F1F1F|--rcu-bg|--color-neutral-background/);
  assert.match(staleOledCss, /#1A1A1B/);
  assert.match(staleOledCss, /shreddit-comments-page-ad/);
  assert.match(staleOledCss, /faceplate-number/);

  const defaultNoHideVotes = buildShadowCss({ ...DEFAULT_SETTINGS, hideVoteCounts: false }, true, 'light');
  assert.doesNotMatch(defaultNoHideVotes, /faceplate-number/);
});

test('isPostDomReady gates post-page activation on mounted post DOM and absent/hidden shreddit-feed', () => {
  const { isFeedVisible, isPostDomReady } = require('../content.js');

  function makeFeed({ hidden = false, display = '', rect = { width: 800, height: 1200 }, connected = true } = {}) {
    return {
      isConnected: connected,
      hasAttribute: (k) => (k === 'hidden' ? hidden : false),
      style: { display },
      getBoundingClientRect: () => rect,
    };
  }

  function makeDoc({ hasPost = false, feeds = [] } = {}) {
    return {
      querySelector: (sel) => (hasPost && sel.includes('shreddit-comment-tree') ? {} : null),
      querySelectorAll: (sel) => (sel === 'shreddit-feed' ? feeds : []),
    };
  }

  // Case 1: URL updated to /comments/* while home feed is still mounted and post has not mounted
  assert.equal(isPostDomReady(makeDoc({ hasPost: false, feeds: [makeFeed()] })), false);

  // Case 2: Post mounted briefly while old shreddit-feed is still visible
  assert.equal(isFeedVisible(makeDoc({ feeds: [makeFeed()] })), true);
  assert.equal(isPostDomReady(makeDoc({ hasPost: true, feeds: [makeFeed()] })), false);

  // Case 3: Post mounted and shreddit-feed removed or hidden
  assert.equal(isPostDomReady(makeDoc({ hasPost: true, feeds: [] })), true);
  assert.equal(isPostDomReady(makeDoc({ hasPost: true, feeds: [makeFeed({ hidden: true })] })), true);
  assert.equal(isPostDomReady(makeDoc({ hasPost: true, feeds: [makeFeed({ display: 'none' })] })), true);
  assert.equal(isPostDomReady(makeDoc({ hasPost: true, feeds: [makeFeed({ rect: { width: 0, height: 0 } })] })), true);
});

test('syncHtmlAttributes toggles rcu-post-page class and data-rcu-feed-sidebar attribute cleanly', () => {
  const { DEFAULT_SETTINGS, syncHtmlAttributes } = require('../content.js');

  const attrs = new Map();
  const classes = new Set();
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    classList: {
      toggle(name, force) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
      contains(name) { return classes.has(name); },
    },
  };

  // Feed page with right sidebar collapsed: rcu-post-page must NOT be present
  syncHtmlAttributes(fakeHtml, DEFAULT_SETTINGS, false, 'light', true);
  assert.equal(fakeHtml.classList.contains('rcu-post-page'), false);
  assert.equal(fakeHtml.getAttribute('data-rcu-active'), 'false');
  assert.equal(fakeHtml.getAttribute('data-rcu-feed-sidebar'), 'collapsed');

  // Entering post page once DOM ready: rcu-post-page added, feed sidebar attribute cleared
  syncHtmlAttributes(fakeHtml, DEFAULT_SETTINGS, true, 'dark', false);
  assert.equal(fakeHtml.classList.contains('rcu-post-page'), true);
  assert.equal(fakeHtml.getAttribute('data-rcu-active'), 'true');
  assert.equal(fakeHtml.getAttribute('data-rcu-feed-sidebar'), null);

  // Navigating back to feed: rcu-post-page removed immediately
  syncHtmlAttributes(fakeHtml, DEFAULT_SETTINGS, false, 'dark', false);
  assert.equal(fakeHtml.classList.contains('rcu-post-page'), false);
  assert.equal(fakeHtml.getAttribute('data-rcu-active'), 'false');
});

test('isFeedPage, hasFeedRightSidebar, and buildShadowCss support collapsible feed right sidebar', () => {
  const {
    DEFAULT_SETTINGS,
    isFeedPage,
    hasFeedRightSidebar,
    buildShadowCss,
  } = require('../content.js');

  assert.equal(isFeedPage('/'), true);
  assert.equal(isFeedPage('/hot/'), true);
  assert.equal(isFeedPage('/r/popular/'), true);
  assert.equal(isFeedPage('/r/programming/top/'), true);
  assert.equal(isFeedPage('/r/programming/comments/abc123/title/'), false);
  assert.equal(isFeedPage('/settings/account'), false);

  const feedDocWithRail = {
    querySelector: (sel) => (sel.includes('Recent posts') ? {} : null),
    querySelectorAll: () => [],
  };
  assert.equal(hasFeedRightSidebar(feedDocWithRail), true);
  assert.equal(hasFeedRightSidebar({ querySelector: () => null }), false);

  const feedShadowCss = buildShadowCss(DEFAULT_SETTINGS, false, 'dark', true);
  assert.match(feedShadowCss, /#right-sidebar-container/);
  assert.match(feedShadowCss, /Recent posts/);
  assert.match(feedShadowCss, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.equal(buildShadowCss(DEFAULT_SETTINGS, false, 'dark', false), '');
});

test('resolveFontFamily handles presets and sanitizes custom font strings against CSS injection', () => {
  const { resolveFontFamily } = require('../content.js');

  assert.equal(resolveFontFamily({ fontFamilyPreset: 'default', customFontFamily: 'Inter' }), '');
  assert.match(resolveFontFamily({ fontFamilyPreset: 'sans' }), /Segoe UI/);
  assert.match(resolveFontFamily({ fontFamilyPreset: 'serif' }), /Georgia/);
  assert.match(resolveFontFamily({ fontFamilyPreset: 'mono' }), /ui-monospace/);
  assert.equal(
    resolveFontFamily({ fontFamilyPreset: 'custom', customFontFamily: 'Inter, IBM Plex Sans' }),
    'Inter, "IBM Plex Sans"'
  );
  assert.equal(
    resolveFontFamily({ fontFamilyPreset: 'custom', customFontFamily: 'Inter; } body { color: red' }),
    '"Inter  body  color red"'
  );
  assert.equal(resolveFontFamily({ fontFamilyPreset: 'custom', customFontFamily: '   ' }), '');
});

test('buildShadowCss preserves typography variables without emitting Phase 2 color variables', () => {
  const { DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');

  const customTypographyCss = buildShadowCss(
    {
      ...DEFAULT_SETTINGS,
      readingTheme: 'custom',
      customThemeBg: '#282828',
      customThemeSurface: '#3c3836',
      customThemeText: '#ebdbb2',
      customThemeAccent: '#fe8019',
      fontFamilyPreset: 'serif',
      scalePostTitles: true,
    },
    true,
    'dark'
  );
  assert.doesNotMatch(customTypographyCss, /#282828|#3c3836|--rcu-bg|--rcu-surface|--rcu-accent/);
  assert.match(customTypographyCss, /--rcu-font-family/);
  assert.match(customTypographyCss, /calc\(var\(--rcu-font-size,\s*15px\) \* 1\.45\)/);
  assert.match(customTypographyCss, /#D7DADC/);

  const unscaledCss = buildShadowCss(
    { ...DEFAULT_SETTINGS, scalePostTitles: false, fontFamilyPreset: 'default' },
    true,
    'light'
  );
  assert.doesNotMatch(unscaledCss, /calc\(var\(--rcu-font-size/);
  assert.doesNotMatch(unscaledCss, /--rcu-font-family/);
});

test('buildShadowCss and syncHtmlAttributes support hideAvatars toggle cleanly', () => {
  const { DEFAULT_SETTINGS, buildShadowCss, syncHtmlAttributes } = require('../content.js');

  const cssWithAvatarsHidden = buildShadowCss({ ...DEFAULT_SETTINGS, hideAvatars: true }, true, 'light');
  assert.match(cssWithAvatarsHidden, /shreddit-avatar/);
  assert.match(cssWithAvatarsHidden, /commentAvatar/);

  const cssWithAvatarsShown = buildShadowCss({ ...DEFAULT_SETTINGS, hideAvatars: false }, true, 'light');
  assert.doesNotMatch(cssWithAvatarsShown, /shreddit-avatar/);

  const attrs = new Map();
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
  };
  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, hideAvatars: true }, true, 'light');
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-avatars'), 'true');
  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, hideAvatars: false }, true, 'light');
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-avatars'), null);
});

test('legible 0.55 dimmed action bars stay active while Phase 2 theme CSS is commented out in styles.css', () => {
  const { DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');
  const cssFile = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const activeCss = cssFile.replace(/\/\*[\s\S]*?\*\//g, '');

  assert.match(activeCss, /opacity:\s*0\.55\s*!important/);
  assert.doesNotMatch(activeCss, /opacity:\s*0\.25/);
  assert.doesNotMatch(activeCss, /\[data-rcu-reading-theme="(?:sepia|oled|custom)"\]/);
  assert.match(activeCss, /\[data-rcu-theme="light"\] #rcu-sticky-header/);
  assert.match(activeCss, /\[data-rcu-theme="dark"\] #rcu-sticky-header/);

  for (const readingTheme of ['sepia', 'oled', 'custom']) {
    const shadowCss = buildShadowCss({ ...DEFAULT_SETTINGS, readingTheme }, true, 'light');
    assert.match(shadowCss, /opacity:\s*0\.55\s*!important/);
    assert.doesNotMatch(shadowCss, /--rcu-bg|--rcu-surface|--color-neutral-background/);
  }
});

test('measureTopHeaderHeight ignores nested post headers, reads shadow headers, and handles offsets/fallback', () => {
  const { measureTopHeaderHeight } = require('../content.js');

  assert.equal(measureTopHeaderHeight(null), 56);

  const nestedPostHeader = {
    closest: (sel) => (sel.includes('shreddit-post') ? {} : null),
    getBoundingClientRect: () => ({ top: 0, bottom: 44, height: 44 }),
  };
  const docWithNestedOnly = {
    querySelectorAll: (sel) => (sel.includes('header') && !sel.startsWith('reddit-header') ? [nestedPostHeader] : []),
  };
  assert.equal(measureTopHeaderHeight(docWithNestedOnly), 56);

  const shadowHeaderEl = {
    closest: () => null,
    getBoundingClientRect: () => ({ top: 0, bottom: 64, height: 64 }),
  };
  const headerHostWithZeroRect = {
    closest: () => null,
    getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }),
    shadowRoot: { querySelector: (sel) => (sel === 'header' ? shadowHeaderEl : null) },
  };
  const docWithShadowHeader = {
    querySelectorAll: (sel) => (sel.includes('reddit-header-large') ? [headerHostWithZeroRect] : []),
  };
  assert.equal(measureTopHeaderHeight(docWithShadowHeader), 64);

  const offsetBannerHeader = {
    closest: () => null,
    getBoundingClientRect: () => ({ top: 2.2, bottom: 62.2, height: 60 }),
  };
  const docWithOffsetHeader = {
    querySelectorAll: (sel) => (sel.includes('reddit-header-large') ? [offsetBannerHeader] : []),
  };
  assert.equal(measureTopHeaderHeight(docWithOffsetHeader), 63);
});

test('hideAvatars aligns username, comment body, and action row cleanly beside the threadline', () => {
  const { DEFAULT_SETTINGS, buildShadowCss } = require('../content.js');
  const cssFile = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

  assert.match(cssFile, /\[data-testid="comment-author-avatar"\]/);
  assert.match(cssFile, /\[slot="commentMeta"\][\s\S]*\[slot="comment"\][\s\S]*\[slot="actionRow"\][\s\S]*margin-left:\s*0\s*!important/);

  const shadowCss = buildShadowCss({ ...DEFAULT_SETTINGS, hideAvatars: true }, true, 'light');
  assert.match(shadowCss, /slot\[name="commentAvatar"\]/);
  assert.match(shadowCss, /::slotted\(\[slot="commentAvatar"\]\)/);
  assert.match(shadowCss, /div:has\(> slot\[name="commentAvatar"\]\):not\(:has\(slot\[name="commentMeta"\]/);
  assert.match(shadowCss, /--rcu-thread-gutter:\s*24px/);
  assert.match(shadowCss, /grid-template-columns:\s*var\(--rcu-thread-gutter,\s*24px\)\s*minmax\(0,\s*1fr\)\s*!important/);
  assert.match(shadowCss, /grid-column-start:\s*2\s*!important/);
  assert.match(shadowCss, /slot\[name="comment"\][\s\S]*slot\[name="actionRow"\][\s\S]*padding-left:\s*0\s*!important/);
});

test('responsive centered layout caps feed and post widths at 740px default, 1080px expanded 2-col, and <=1024px breakpoints', () => {
  const { DEFAULT_SETTINGS, buildShadowCss, syncHtmlAttributes } = require('../content.js');
  const cssFile = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');

  assert.match(popupHtml, /id="rcu-width"[^>]*min="600"[^>]*max="1000"[^>]*step="10"[^>]*value="740"/);
  assert.match(popupHtml, /data-preset="clean-default"[\s\S]*?<span>740px<\/span>[\s\S]*?Clean Default/);
  assert.doesNotMatch(popupHtml, /loadout-desc/, 'loadout cards carry no subtitle line');

  const attrs = new Map();
  const styles = new Map();
  const classes = new Set();
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    classList: {
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    style: {
      setProperty(k, v) { styles.set(k, v); },
      removeProperty(k) { styles.delete(k); },
      getPropertyValue(k) { return styles.get(k) ?? ''; },
    },
  };

  // Collapsed feed page: sets --rcu-width and data-rcu-feed-sidebar="collapsed"
  syncHtmlAttributes(fakeHtml, DEFAULT_SETTINGS, false, 'light', true, false, true);
  assert.equal(fakeHtml.getAttribute('data-rcu-feed-sidebar'), 'collapsed');
  assert.equal(fakeHtml.getAttribute('data-rcu-feed-toggle'), 'true');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-width'), '740px');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-reading-width'), '740px');

  // Expanded feed page: sets data-rcu-feed-sidebar="expanded"
  syncHtmlAttributes(fakeHtml, DEFAULT_SETTINGS, false, 'dark', false, true, true);
  assert.equal(fakeHtml.getAttribute('data-rcu-feed-sidebar'), 'expanded');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-width'), '740px');

  // Feed collapsed shadow CSS caps feed width cleanly and lets Reddit size media images natively
  const feedCollapsedShadow = buildShadowCss(DEFAULT_SETTINGS, false, 'light', true, false);
  assert.match(feedCollapsedShadow, /shreddit-feed/);
  assert.match(feedCollapsedShadow, /min\(var\(--rcu-width,\s*var\(--rcu-reading-width,\s*740px\)\),\s*calc\(100vw - 32px\)\)/);
  assert.match(feedCollapsedShadow, /shreddit-gallery-carousel/);
  assert.doesNotMatch(feedCollapsedShadow, /height:\s*auto\s*!important/);
  assert.doesNotMatch(feedCollapsedShadow, /max-height:\s*640px/);
  assert.doesNotMatch(feedCollapsedShadow, /img\.media-lightbox-img/);
  assert.match(feedCollapsedShadow, /@media\s*\(max-width:\s*1024px\)[\s\S]*padding-inline:\s*16px\s*!important/);

  // Feed expanded shadow CSS switches cleanly to centered 2-column 1080px layout
  const feedExpandedShadow = buildShadowCss(DEFAULT_SETTINGS, false, 'light', false, true);
  assert.match(feedExpandedShadow, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(260px,\s*316px\)\s*!important/);
  assert.match(feedExpandedShadow, /width:\s*min\(1080px,\s*calc\(100vw - 32px\)\)\s*!important/);
  assert.match(feedExpandedShadow, /@media\s*\(max-width:\s*768px\)/);

  // Light-DOM CSS verifies feed clamp, expanded 1080px layout, toggle headroom on <=1024px, and no img dimension overrides
  assert.match(cssFile, /html\[data-rcu-feed-sidebar="collapsed"\] #main-content/);
  assert.match(cssFile, /html\[data-rcu-feed-sidebar="expanded"\] \.main-container/);
  assert.match(cssFile, /width:\s*min\(1080px,\s*calc\(100vw - 32px\)\)\s*!important/);
  assert.match(cssFile, /@media\s*\(max-width:\s*1024px\)[\s\S]*padding-top:\s*44px\s*!important/);
  assert.match(cssFile, /faceplate-carousel/);
  assert.doesNotMatch(cssFile, /img\.media-lightbox-img|img:not\(\[role="presentation"\]\)|height:\s*auto\s*!important/);
});

test('SELECTORS centralizes fallback arrays in web-component -> attribute -> ID priority without brittle utility selectors', () => {
  const { SELECTORS, queryFirst, queryAll, findFirstVisible } = require('../selectors.js');
  const cssFile = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

  // Verify priority ordering (tag/component first, ARIA/slot middle, structural ID last)
  assert.equal(SELECTORS.rightSidebar[0], 'recent-posts');
  assert.equal(SELECTORS.rightSidebar[SELECTORS.rightSidebar.length - 1], '#right-sidebar-container');
  assert.equal(SELECTORS.leftSidebarRail[0], 'reddit-sidebar-nav');
  assert.equal(SELECTORS.leftSidebarRail[SELECTORS.leftSidebarRail.length - 1], '#flex-left-nav-container');
  assert.equal(SELECTORS.leftSidebarToggle[SELECTORS.leftSidebarToggle.length - 1], '#left-nav-drawer-button');

  // Verify no brittle Tailwind utilities or nth-child chains exist in SELECTORS or styles.css
  const flatSelectors = Object.values(SELECTORS).flat().join('\n');
  assert.doesNotMatch(flatSelectors, /\b(?:px-|bg-neutral-|mt-)|:nth-child/);
  assert.doesNotMatch(cssFile, /\.(?:px-|bg-neutral-|mt-)[a-z0-9-]+|:nth-child|div\s*>\s*div/);

  // Fallback query helpers tolerate invalid selectors and deduplicate elements
  const targetA = { id: 'a' };
  const targetB = { id: 'b' };
  const fakeRoot = {
    querySelector(sel) {
      if (sel === 'bad[') throw new SyntaxError('invalid');
      return sel === '[data-ok]' ? targetB : null;
    },
    querySelectorAll(sel) {
      if (sel === 'bad[') throw new SyntaxError('invalid');
      if (sel === 'first') return [targetA];
      if (sel === 'second') return [targetA, targetB];
      return [];
    },
  };

  assert.equal(queryFirst(['bad[', '[data-ok]'], fakeRoot), targetB);
  assert.deepEqual(queryAll(['bad[', 'first', 'second'], fakeRoot), [targetA, targetB]);
  assert.equal(findFirstVisible(['first', 'second'], fakeRoot, (el) => el.id === 'b'), targetB);
});

test('per-feature fault isolation prevents one broken feature from stopping others', () => {
  const { runIsolated, executeIsolatedSteps } = require('../content.js');

  const originalWarn = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    const res = runIsolated('brokenStep', () => {
      throw new Error('DOM mismatch');
    }, 'safe-fallback');
    assert.equal(res, 'safe-fallback');

    const executed = [];
    executeIsolatedSteps([
      ['featureA', () => { executed.push('A'); throw new TypeError('null ref'); }],
      ['featureB', () => { executed.push('B'); }],
      ['featureC', () => { executed.push('C'); }],
    ]);
    assert.deepEqual(executed, ['A', 'B', 'C']);
    assert.equal(warned.length, 2);
  } finally {
    console.warn = originalWarn;
  }
});

test('Phase 2 deferral suppresses all theme color CSS variables and native Reddit token overrides on :root', () => {
  const { DEFAULT_SETTINGS, resolveNativeThemeTokens, syncHtmlAttributes } = require('../content.js');

  for (const themeChoice of ['default', 'sepia', 'oled', 'custom']) {
    assert.equal(resolveNativeThemeTokens({ ...DEFAULT_SETTINGS, readingTheme: themeChoice }, 'dark'), null);
  }

  const attrs = new Map();
  const styles = new Map([
    ['--rcu-bg', '#111111'],
    ['--rcu-surface', '#222222'],
    ['--rcu-accent', '#333333'],
    ['--color-neutral-background', '#111111'],
  ]);
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    style: {
      setProperty(k, v) { styles.set(k, v); },
      removeProperty(k) { styles.delete(k); },
      getPropertyValue(k) { return styles.get(k) ?? ''; },
    },
  };

  syncHtmlAttributes(
    fakeHtml,
    { ...DEFAULT_SETTINGS, readingTheme: 'oled', fontFamilyPreset: 'serif', fontSize: 16, lineHeight: 1.7, readingWidth: 700 },
    true,
    'dark'
  );
  assert.equal(fakeHtml.getAttribute('data-rcu-reading-theme'), 'default');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-bg'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-surface'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-text'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-accent'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--color-neutral-background'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-width'), '700px');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-font-size'), '16px');
  assert.equal(fakeHtml.style.getPropertyValue('--rcu-line-height'), '1.7');
  assert.match(fakeHtml.style.getPropertyValue('--rcu-font-family'), /Georgia/);
});

test('SPA URL watcher hooks pushState, replaceState, and popstate; shadow manager guards duplicate injection', () => {
  const { installUrlChangeWatcher, createShadowStyleManager } = require('../content.js');

  const listeners = new Map();
  const calls = [];
  const origPush = (state, title, url) => calls.push(['origPush', url]);
  const origReplace = (state, title, url) => calls.push(['origReplace', url]);
  let routeCount = 0;

  const fakeWin = {
    history: { pushState: origPush, replaceState: origReplace },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };

  const dispose = installUrlChangeWatcher(fakeWin, () => { routeCount += 1; });
  fakeWin.history.pushState({}, '', '/r/test/comments/abc/');
  fakeWin.history.replaceState({}, '', '/r/test/comments/abc/edit/');
  listeners.get('popstate')?.();
  assert.equal(routeCount, 3);
  assert.deepEqual(calls, [['origPush', '/r/test/comments/abc/'], ['origReplace', '/r/test/comments/abc/edit/']]);

  dispose();
  assert.equal(fakeWin.history.pushState, origPush);
  assert.equal(fakeWin.history.replaceState, origReplace);

  // Shadow manager deduplicates via WeakSet and existing [data-rcu-shadow="true"] marker & catches errors
  let appended = 0;
  const fakeDoc = {
    createElement: () => ({
      setAttribute() {},
      textContent: '',
      isConnected: true,
    }),
  };
  const manager = createShadowStyleManager(fakeDoc, undefined);
  manager.update('/* test */');

  const hostAttrs = new Map();
  const fakeShadow = {
    host: { setAttribute: (k, v) => hostAttrs.set(k, v) },
    querySelector: (sel) => (appended > 0 && sel.includes('data-rcu-shadow') ? {} : null),
    appendChild() { appended += 1; },
  };
  assert.equal(manager.attach(fakeShadow), true);
  assert.equal(manager.attach(fakeShadow), false);
  assert.equal(appended, 1);
  assert.equal(hostAttrs.get('data-rcu-shadow-patched'), 'true');

  // Fresh manager instance on reparented shadowRoot still refuses duplicate fallback <style>
  const manager2 = createShadowStyleManager(fakeDoc, undefined);
  manager2.update('/* test */');
  assert.equal(manager2.attach(fakeShadow), true);
  assert.equal(appended, 1);

  // Hostile/throwing shadowRoot is safely ignored without crashing scanTree
  assert.doesNotThrow(() => manager.scanTree({
    shadowRoot: { get adoptedStyleSheets() { throw new Error('detached'); } },
    querySelectorAll: () => [],
  }));
});

test('runSelectorHealthCheck scans Light DOM and open Shadow DOM and returns matched/missing report', () => {
  const { runSelectorHealthCheck, SELECTORS } = require('../selectors.js');

  const postEl = { tagName: 'SHREDDIT-POST' };
  const shadowBtn = { tagName: 'BUTTON' };
  const shadowRoot = {
    querySelectorAll: (sel) => (sel === '*' ? [] : sel.includes('Collapse') ? [shadowBtn] : []),
  };
  const commentHost = { shadowRoot };
  const fakeDoc = {
    querySelectorAll: (sel) => {
      if (sel === '*') return [commentHost];
      if (sel === 'shreddit-post') return [postEl];
      return [];
    },
  };

  const report = runSelectorHealthCheck(fakeDoc, { log: false });
  assert.equal(report.length, Object.keys(SELECTORS).length);

  const postEntry = report.find((r) => r.key === 'post');
  assert.deepEqual(postEntry, {
    key: 'post',
    status: 'matched',
    matches: 1,
    matchedSelector: 'shreddit-post',
    scope: 'light',
  });

  const collapseEntry = report.find((r) => r.key === 'commentCollapseButtons');
  assert.equal(collapseEntry.status, 'matched');
  assert.equal(collapseEntry.scope, 'shadow');

  const feedEntry = report.find((r) => r.key === 'feedContainer');
  assert.equal(feedEntry.status, 'missing');
  assert.equal(feedEntry.matches, 0);
});

test('global font override styles whole Reddit UI on feed and post pages while preserving code/pre/kbd monospace', () => {
  const { DEFAULT_SETTINGS, buildShadowCss, syncHtmlAttributes } = require('../content.js');
  const cssFile = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

  assert.match(cssFile, /html\[data-rcu-custom-font="true"\],\s*\nhtml\[data-rcu-custom-font="true"\] body/);
  assert.match(cssFile, /not\(code\):not\(code \*\):not\(pre\):not\(pre \*\):not\(kbd\):not\(kbd \*\)/);
  assert.match(cssFile, /:is\(code, pre, kbd, samp\)/);

  const attrs = new Map();
  const styles = new Map();
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    style: {
      setProperty(k, v) { styles.set(k, v); },
      removeProperty(k) { styles.delete(k); },
      getPropertyValue(k) { return styles.get(k) ?? ''; },
    },
  };

  // Feed page with Serif preset sets global custom font attribute & sans token overrides, keeps --font-mono unset
  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, fontFamilyPreset: 'serif' }, false, 'light', true, false, true);
  assert.equal(fakeHtml.getAttribute('data-rcu-custom-font'), 'true');
  assert.match(fakeHtml.style.getPropertyValue('--rcu-font-family'), /Georgia/);
  assert.match(fakeHtml.style.getPropertyValue('--font-sans'), /Georgia/);
  assert.match(fakeHtml.style.getPropertyValue('--font-reddit-sans'), /Georgia/);
  assert.equal(fakeHtml.style.getPropertyValue('--font-mono'), '');

  // Mono preset also sets --font-mono
  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, fontFamilyPreset: 'mono' }, true, 'dark');
  assert.match(fakeHtml.style.getPropertyValue('--font-mono'), /ui-monospace/);

  // Shadow CSS emits global UI selectors & token overrides on feed pages too
  const feedSerifShadow = buildShadowCss({ ...DEFAULT_SETTINGS, fontFamilyPreset: 'serif' }, false, 'light', true, false);
  assert.match(feedSerifShadow, /--font-sans:/);
  assert.doesNotMatch(feedSerifShadow, /--font-mono:/);
  assert.match(feedSerifShadow, /:is\(code, pre, kbd, samp\)/);

  // Disabled state cleans up font attribute and native font tokens
  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, enabled: false, fontFamilyPreset: 'serif' }, false, 'light');
  assert.equal(fakeHtml.getAttribute('data-rcu-custom-font'), null);
  assert.equal(fakeHtml.style.getPropertyValue('--font-sans'), '');
  assert.equal(fakeHtml.style.getPropertyValue('--font-mono'), '');
});

test('SPA route transitions keep right sidebar suppressed and sync post classes to DOM swap', () => {
  const {
    DEFAULT_SETTINGS,
    resolveRouteState,
    syncHtmlAttributes,
    buildShadowCss,
  } = require('../content.js');
  const cssFile = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

  function makeBox({ hidden = false, display = '', rect = { width: 740, height: 800 } } = {}) {
    return {
      isConnected: true,
      hasAttribute: (k) => (k === 'hidden' ? hidden : false),
      style: { display },
      closest: () => null,
      getBoundingClientRect: () => rect,
    };
  }

  function makeDom({ hasPost = false, postBox = null, hasFeed = false, feedBox = null, hasSidebar = false } = {}) {
    const resolvedPost = postBox || (hasPost ? makeBox() : null);
    const resolvedFeed = feedBox || (hasFeed ? makeBox() : null);
    return {
      querySelector(sel) {
        if (resolvedPost && sel.includes('shreddit-comment-tree')) return resolvedPost;
        if (hasSidebar && sel.includes('right-sidebar')) return makeBox();
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'shreddit-comment-tree' && resolvedPost) return [resolvedPost];
        if (sel === 'shreddit-feed' && resolvedFeed) return [resolvedFeed];
        if (hasSidebar && sel.includes('right-sidebar')) return [makeBox()];
        return [];
      },
    };
  }

  // 1. Feed -> Post: right sidebar stays suppressed continuously through URL change, empty gap, and post mount
  const feedDoc = makeDom({ hasFeed: true, hasSidebar: true });
  const feedState = resolveRouteState('/', feedDoc, DEFAULT_SETTINGS, { postActive: false, routeKind: 'init' });
  assert.equal(feedState.postActive, false);
  assert.equal(feedState.feedSidebarCollapsed, true);
  assert.equal(feedState.hideRightSidebar, true);

  // URL changed to /comments/ before feed unmounts: postActive waits for DOM swap, sidebar stays suppressed
  const feedToPostUrlOnly = resolveRouteState(
    '/r/prog/comments/abc/title/',
    feedDoc,
    DEFAULT_SETTINGS,
    { postActive: feedState.postActive, routeKind: feedState.nextRouteKind }
  );
  assert.equal(feedToPostUrlOnly.postActive, false);
  assert.equal(feedToPostUrlOnly.hideRightSidebar, true);

  // Intermediate unmount frame (feed removed right before comment tree mounts): right sidebar still suppressed
  const emptyTransitionDoc = makeDom({ hasSidebar: true });
  const intermediatePost = resolveRouteState(
    '/r/prog/comments/abc/title/',
    emptyTransitionDoc,
    DEFAULT_SETTINGS,
    { postActive: feedToPostUrlOnly.postActive, routeKind: feedToPostUrlOnly.nextRouteKind }
  );
  assert.equal(intermediatePost.postActive, false);
  assert.equal(intermediatePost.feedSidebarCollapsed, true);
  assert.equal(intermediatePost.hideRightSidebar, true);

  // Post DOM mounts: postActive flips true seamlessly
  const postDoc = makeDom({ hasPost: true, hasSidebar: true });
  const postState = resolveRouteState(
    '/r/prog/comments/abc/title/',
    postDoc,
    DEFAULT_SETTINGS,
    { postActive: intermediatePost.postActive, routeKind: intermediatePost.nextRouteKind }
  );
  assert.equal(postState.postActive, true);
  assert.equal(postState.hideRightSidebar, true);

  // 2. Post -> Settings: hold postActive while old post DOM is still visible after URL changes to /settings/account
  const leavingToSettings = resolveRouteState(
    '/settings/account',
    postDoc,
    DEFAULT_SETTINGS,
    { postActive: postState.postActive, routeKind: postState.nextRouteKind }
  );
  assert.equal(leavingToSettings.postActive, true);
  assert.equal(leavingToSettings.isLeavingPost, true);
  assert.equal(leavingToSettings.hideRightSidebar, true);

  // Once old post DOM unmounts (or hides via 0x0 / hidden) on Settings, postActive turns off cleanly while sidebar suppression persists
  const hiddenPostDoc = makeDom({ postBox: makeBox({ hidden: true }) });
  const settingsMounted = resolveRouteState(
    '/settings/account',
    hiddenPostDoc,
    DEFAULT_SETTINGS,
    { postActive: leavingToSettings.postActive, routeKind: leavingToSettings.nextRouteKind }
  );
  assert.equal(settingsMounted.postActive, false);
  assert.equal(settingsMounted.isLeavingPost, false);
  assert.equal(settingsMounted.hideRightSidebar, true);
  assert.equal(settingsMounted.nextRouteKind, 'other');

  // Shadow CSS and styles.css still suppress stale right-sidebar rules even when !isActive && !feedSidebarCollapsed
  const settingsShadow = buildShadowCss(
    DEFAULT_SETTINGS,
    settingsMounted.postActive,
    'light',
    settingsMounted.feedSidebarCollapsed,
    settingsMounted.feedSidebarExpanded,
    settingsMounted.hideRightSidebar
  );
  assert.match(settingsShadow, /#right-sidebar-container/);
  assert.match(cssFile, /html\.rcu-enabled\.rcu-hide-right-sidebar:not\(\[data-rcu-feed-sidebar="expanded"\]\) #right-sidebar-container/);

  // Settings -> Feed: waits until <shreddit-feed> actually mounts before narrowing feed layout
  const settingsToFeedLoading = resolveRouteState(
    '/',
    makeDom({}),
    DEFAULT_SETTINGS,
    { postActive: settingsMounted.postActive, routeKind: settingsMounted.nextRouteKind }
  );
  assert.equal(settingsToFeedLoading.feedPageActive, false);
  assert.equal(settingsToFeedLoading.hideRightSidebar, true);

  const settingsToFeedReady = resolveRouteState(
    '/',
    feedDoc,
    DEFAULT_SETTINGS,
    { postActive: settingsToFeedLoading.postActive, routeKind: settingsToFeedLoading.nextRouteKind }
  );
  assert.equal(settingsToFeedReady.feedPageActive, true);
  assert.equal(settingsToFeedReady.feedSidebarCollapsed, true);
  assert.equal(settingsToFeedReady.hideRightSidebar, true);

  // 3. Post -> Back to Feed: even when user explicitly prefers expanded feed right sidebar, postActive holds during exit until feed swaps in
  const expandedPrefSettings = { ...DEFAULT_SETTINGS, feedRightSidebarCollapsed: false };
  const holdingBeforeFeedMounts = resolveRouteState(
    '/',
    postDoc,
    expandedPrefSettings,
    { postActive: true, routeKind: 'post' }
  );
  assert.equal(holdingBeforeFeedMounts.postActive, true);
  assert.equal(holdingBeforeFeedMounts.hideRightSidebar, true);

  const feedRestored = resolveRouteState(
    '/',
    feedDoc,
    expandedPrefSettings,
    { postActive: holdingBeforeFeedMounts.postActive, routeKind: holdingBeforeFeedMounts.nextRouteKind }
  );
  assert.equal(feedRestored.postActive, false);
  assert.equal(feedRestored.feedSidebarExpanded, true);
  assert.equal(feedRestored.hideRightSidebar, false);

  // Sync HTML attributes applies & cleans up rcu-enabled / rcu-hide-right-sidebar classes properly
  const attrs = new Map();
  const classes = new Set();
  const fakeHtml = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    classList: {
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
  };
  syncHtmlAttributes(fakeHtml, DEFAULT_SETTINGS, false, 'dark', false, false, false, true);
  assert.equal(fakeHtml.classList.contains('rcu-enabled'), true);
  assert.equal(fakeHtml.classList.contains('rcu-hide-right-sidebar'), true);
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-right-sidebar'), 'true');

  syncHtmlAttributes(fakeHtml, expandedPrefSettings, false, 'dark', false, true, true, false);
  assert.equal(fakeHtml.classList.contains('rcu-enabled'), true);
  assert.equal(fakeHtml.classList.contains('rcu-hide-right-sidebar'), false);
  assert.equal(fakeHtml.getAttribute('data-rcu-hide-right-sidebar'), null);

  syncHtmlAttributes(fakeHtml, { ...DEFAULT_SETTINGS, enabled: false }, false, 'dark', false, false, false, false);
  assert.equal(fakeHtml.classList.contains('rcu-enabled'), false);
  assert.equal(fakeHtml.classList.contains('rcu-hide-right-sidebar'), false);
  assert.equal(fakeHtml.getAttribute('data-rcu-enabled'), 'false');
});

test('bootstrap runtime holds route classes and sidebar suppression across Post->Settings, Post->Back, and Feed->Post SPA transitions', () => {
  const vm = require('node:vm');
  const selectorsSrc = fs.readFileSync(path.join(ROOT, 'selectors.js'), 'utf8');
  const contentSrc = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');

  let domMode = 'feed'; // 'feed' | 'post' | 'settings' | 'empty'
  let hasSidebar = true;
  const htmlAttrs = new Map();
  const htmlClasses = new Set();
  const htmlStyles = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const observerCallbacks = [];
  const rafQueue = [];

  const htmlEl = {
    setAttribute(k, v) { htmlAttrs.set(k, String(v)); },
    removeAttribute(k) { htmlAttrs.delete(k); },
    getAttribute(k) { return htmlAttrs.get(k) ?? null; },
    classList: {
      toggle(name, force) {
        const next = force === undefined ? !htmlClasses.has(name) : Boolean(force);
        if (next) htmlClasses.add(name);
        else htmlClasses.delete(name);
        return next;
      },
      add(name) { htmlClasses.add(name); },
      remove(name) { htmlClasses.delete(name); },
      contains(name) { return htmlClasses.has(name); },
    },
    style: {
      setProperty(k, v) { htmlStyles.set(k, String(v)); },
      removeProperty(k) { htmlStyles.delete(k); },
      getPropertyValue(k) { return htmlStyles.get(k) ?? ''; },
    },
  };

  const makeBox = () => ({
    isConnected: true,
    hasAttribute: () => false,
    style: {},
    closest: () => null,
    getBoundingClientRect: () => ({ width: 740, height: 800, top: 0, bottom: 800 }),
  });

  const postBox = makeBox();
  const feedBox = makeBox();
  const sidebarBox = makeBox();

  const fakeLocation = { pathname: '/', search: '' };
  const fakeHistory = {
    pushState(_state, _title, url) {
      if (typeof url === 'string') fakeLocation.pathname = url;
    },
    replaceState(_state, _title, url) {
      if (typeof url === 'string') fakeLocation.pathname = url;
    },
  };

  const fakeDoc = {
    documentElement: htmlEl,
    body: {
      appendChild() {},
      remove() {},
    },
    querySelector(sel) {
      if (domMode === 'post' && sel.includes('shreddit-comment-tree')) return postBox;
      if (domMode === 'feed' && sel.includes('shreddit-feed')) return feedBox;
      if (hasSidebar && sel.includes('right-sidebar')) return sidebarBox;
      return null;
    },
    querySelectorAll(sel) {
      if (domMode === 'post' && sel === 'shreddit-comment-tree') return [postBox];
      if (domMode === 'feed' && sel === 'shreddit-feed') return [feedBox];
      if (hasSidebar && sel.includes('right-sidebar')) return [sidebarBox];
      return [];
    },
    createElement() {
      const attrs = new Map();
      return {
        style: { setProperty() {}, removeProperty() {} },
        className: '',
        hidden: false,
        tabIndex: 0,
        textContent: '',
        childElementCount: 0,
        isConnected: true,
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        appendChild() {},
        replaceChildren() {},
        addEventListener() {},
        querySelector() { return null; },
        remove() {},
      };
    },
    createElementNS() {
      return { setAttribute() {}, appendChild() {} };
    },
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type) { docListeners.delete(type); },
  };

  const fakeWin = {
    location: fakeLocation,
    history: fakeHistory,
    scrollY: 0,
    matchMedia: () => ({ matches: false }),
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type) { winListeners.delete(type); },
    scrollTo() {},
  };
  fakeWin.window = fakeWin;

  class FakeMutationObserver {
    constructor(cb) { observerCallbacks.push(cb); }
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    window: fakeWin,
    globalThis: null,
    document: fakeDoc,
    location: fakeLocation,
    MutationObserver: FakeMutationObserver,
    chrome: {
      runtime: { lastError: null, onMessage: { addListener() {} } },
      storage: {
        sync: {
          get(defaults, cb) { cb({ ...defaults }); },
        },
        onChanged: { addListener() {} },
      },
    },
    requestAnimationFrame(cb) {
      const id = rafQueue.length + 1;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame() {},
    setTimeout,
    clearTimeout,
    queueMicrotask,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(selectorsSrc, sandbox);
  vm.runInNewContext(contentSrc, sandbox);

  const fireDomSwap = (newMode, sidebarPresent = true) => {
    domMode = newMode;
    hasSidebar = sidebarPresent;
    for (const cb of observerCallbacks) {
      cb([{ type: 'childList', addedNodes: [], removedNodes: [] }]);
    }
  };

  // Start on Feed: right sidebar hidden, not post page
  assert.equal(htmlClasses.has('rcu-enabled'), true);
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);
  assert.equal(htmlClasses.has('rcu-post-page'), false);
  assert.equal(htmlAttrs.get('data-rcu-feed-sidebar'), 'collapsed');

  // A. Feed -> Post: pushState before feed unmounts must NOT prematurely set rcu-post-page OR flash sidebar
  fakeWin.history.pushState({}, '', '/r/prog/comments/123/test/');
  assert.equal(htmlClasses.has('rcu-post-page'), false);
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // Intermediate unmount gap (feed removed before comment tree mounts): sidebar still suppressed
  fireDomSwap('empty', true);
  assert.equal(htmlClasses.has('rcu-post-page'), false);
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // Post DOM mounts: rcu-post-page applies immediately on swap, sidebar remains suppressed
  fireDomSwap('post', true);
  assert.equal(htmlClasses.has('rcu-post-page'), true);
  assert.equal(htmlAttrs.get('data-rcu-active'), 'true');
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // B. Post -> Settings: pushState to /settings/account while old post DOM still visible MUST keep rcu-post-page & sidebar hidden
  fakeWin.history.pushState({}, '', '/settings/account');
  assert.equal(htmlClasses.has('rcu-post-page'), true);
  assert.equal(htmlAttrs.get('data-rcu-active'), 'true');
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // When Reddit swaps out post DOM for Settings: rcu-post-page clears cleanly, rcu-hide-right-sidebar remains consistent
  fireDomSwap('settings', false);
  assert.equal(htmlClasses.has('rcu-post-page'), false);
  assert.equal(htmlAttrs.get('data-rcu-active'), 'false');
  assert.equal(htmlClasses.has('rcu-enabled'), true);
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // Navigate back to Post for Post -> Back to Feed check
  fakeLocation.pathname = '/r/prog/comments/456/next/';
  winListeners.get('popstate')?.();
  fireDomSwap('post', true);
  assert.equal(htmlClasses.has('rcu-post-page'), true);
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // C. Post -> Back to Feed: popstate to '/' while old post DOM still mounted keeps BOTH rcu-post-page & rcu-hide-right-sidebar active
  fakeLocation.pathname = '/';
  winListeners.get('popstate')?.();
  assert.equal(htmlClasses.has('rcu-post-page'), true);
  assert.equal(htmlAttrs.get('data-rcu-active'), 'true');
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);

  // DOM swaps from Post to Feed: rcu-post-page swaps cleanly to collapsed feed sidebar without ever dropping suppression
  fireDomSwap('feed', true);
  assert.equal(htmlClasses.has('rcu-post-page'), false);
  assert.equal(htmlAttrs.get('data-rcu-active'), 'false');
  assert.equal(htmlAttrs.get('data-rcu-feed-sidebar'), 'collapsed');
  assert.equal(htmlClasses.has('rcu-hide-right-sidebar'), true);
});

test('build:zip script excludes tests/ and node_modules/ from Chrome Web Store archive', () => {
  const { execFileSync } = require('node:child_process');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-zip.mjs')], { cwd: ROOT, stdio: 'pipe' });
  const zipEntries = execFileSync('unzip', ['-Z1', path.join(ROOT, 'dist', 'readfeed.zip')], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean);

  assert.ok(zipEntries.includes('manifest.json'));
  assert.ok(zipEntries.includes('content.js'));
  assert.ok(zipEntries.includes('popup.html'));
  assert.equal(zipEntries.some((e) => e.startsWith('tests/') || e.startsWith('node_modules/') || e.includes('package.json') || e.toLowerCase().endsWith('.svg')), false);
  assert.ok(zipEntries.includes('icons/icon16.png'));
  assert.ok(zipEntries.includes('icons/icon48.png'));
  assert.ok(zipEntries.includes('icons/icon128.png'));
});

test('resolveScrollGuardAction undoes unexplained upward jumps after opening a post', () => {
  const { resolveScrollGuardAction } = require('../content.js');
  const base = {
    now: 1000, armedUntil: 3000, scrollY: 900, lastUserY: 900,
    lastIntentAt: -Infinity, lastUpIntentAt: -Infinity,
    lastHeight: 5000, scrollHeight: 5000, viewportHeight: 900,
  };
  // Not armed / window over: ignore everything.
  assert.equal(resolveScrollGuardAction({ ...base, armedUntil: 0, scrollY: 0 }), null);
  assert.equal(resolveScrollGuardAction({ ...base, now: 3001, scrollY: 0 }), null);
  // The user scrolling down is tracked.
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 1200, lastIntentAt: 900 }), 'track');
  // Snap toward the top while the user was scrolling down: restore.
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 0, lastIntentAt: 900 }), 'restore');
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 0 }), 'restore');
  // Page got too short and clamped scrollY at the bottom: still a jump to undo.
  assert.equal(resolveScrollGuardAction({
    ...base, scrollY: 0, lastUserY: 249, lastHeight: 1149, scrollHeight: 900,
  }), 'restore');
  // Small moves are not jumps.
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 850 }), null);
  // Recent upward wheel/key/touch/click: the user moved up on purpose.
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 0, lastUpIntentAt: 500 }), 'track');
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 0, lastUpIntentAt: 200 }), 'restore');
  // Scroll anchoring (content above shrank by the same amount): keep it.
  assert.equal(resolveScrollGuardAction({ ...base, scrollY: 600, scrollHeight: 4700 }), 'track');
});

test('resolveScrollKeyIntent maps scrolling keys to a direction', () => {
  const { resolveScrollKeyIntent } = require('../content.js');
  for (const key of ['ArrowUp', 'PageUp', 'Home']) assert.equal(resolveScrollKeyIntent({ key }), 'up');
  for (const key of ['ArrowDown', 'PageDown', 'End']) assert.equal(resolveScrollKeyIntent({ key }), 'down');
  assert.equal(resolveScrollKeyIntent({ key: ' ' }), 'down');
  assert.equal(resolveScrollKeyIntent({ key: ' ', shiftKey: true }), 'up');
  for (const key of ['u', 'i', 'y', 'o', 'a', 'Enter']) assert.equal(resolveScrollKeyIntent({ key }), null);
});
