(function initRedditCleanUi() {
  'use strict';

  const selectorApi = (typeof globalThis !== 'undefined' && globalThis.__RCU_SELECTORS__)
    || (typeof require === 'function' ? require('./selectors.js') : null);
  const {
    SELECTORS,
    queryFirst,
    queryAll,
    findFirstVisible,
    runSelectorHealthCheck,
  } = selectorApi;

  /**
   * Executes an independent extension feature step inside an isolated error boundary
   * so DOM changes breaking one feature cannot disrupt any other feature.
   * @template T
   * @param {string} featureName
   * @param {() => T} fn
   * @param {T} [fallbackValue]
   * @returns {T}
   */
  function runIsolated(featureName, fn, fallbackValue) {
    try {
      return fn();
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(`[Reddit Clean UI] Feature "${featureName}" skipped:`, err);
      }
      return fallbackValue;
    }
  }

  // Phase 2 feature flag:Reading Themes (Sepia, OLED, Custom) are deferred to Phase 2.
  const ENABLE_THEMES_PHASE_2 = false;

  const DEFAULT_SETTINGS = Object.freeze({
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
  });

  const VALID_ACTIVE_PRESETS = new Set(['clean-default', 'deep-reader', 'power-wide', 'minimalist', 'custom']);
  const VALID_BASE_PRESETS = new Set(['clean-default', 'deep-reader', 'power-wide', 'minimalist']);

  const NUMERIC_BOUNDS = Object.freeze({
    readingWidth: { min: 600, max: 1000, step: 10, decimals: 0 },
    fontSize: { min: 13, max: 22, step: 1, decimals: 0 },
    lineHeight: { min: 1.3, max: 1.9, step: 0.05, decimals: 2 },
  });

  const VALID_READING_THEMES = new Set(['default', 'sepia', 'oled', 'custom']);

  const FONT_FAMILY_PRESETS = Object.freeze({
    default: '',
    sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  });

  const VALID_FONT_PRESETS = new Set(['default', 'sans', 'serif', 'mono', 'custom']);
  const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;

  const THEME_PALETTES = Object.freeze({
    sepia: {
      bg: '#F4ECD8',
      surface: '#EFE5CE',
      text: '#3B3126',
      accent: '#9C5A1E',
      muted: '#6E5D4B',
      border: 'rgba(59, 49, 38, 0.16)',
    },
    oled: {
      bg: '#000000',
      surface: '#0D0D0D',
      text: '#E0E0E0',
      accent: '#4FBCFF',
      muted: '#9A9A9A',
      border: '#1F1F1F',
    },
  });

  const POST_PATH_REGEX = /^\/r\/[^/]+\/comments\/[^/]+(?:\/|$)/;
  /**
   * Vim-order hotkeys on the free Y U I O row (Reddit natively uses J/K/H/M/etc.):
   * Y = back (left), U = next (down), I = previous (up), O = open (right).
   * U/I step through comments in a post and posts in a feed.
   */
  const NAV_KEY_DIRECTIONS = Object.freeze({ u: 1, i: -1 });
  const SHORTCUT_KEYS = Object.freeze(['y', 'u', 'i', 'o']);
  const FEED_PATH_REGEX =/^(?:\/|\/(?:best|hot|new|top|rising)\/?|\/r\/[^/]+(?:\/(?:best|hot|new|top|rising|controversial))?\/?|\/user\/[^/]+\/m\/[^/]+\/?)$/;

  function clampNumber(value, { min, max, step, decimals }) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return null;
    }
    const clamped = Math.min(max, Math.max(min, value));
    const snapped = min + Math.round((clamped - min) / step) * step;
    const factor = 10 ** decimals;
    return Math.min(max, Math.max(min, Math.round(snapped * factor) / factor));
  }

  function normalizeHexColor(value, fallback) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (HEX_COLOR_REGEX.test(trimmed)) {
        return trimmed.toLowerCase();
      }
    }
    return fallback;
  }

  function sanitizeCustomFontFamily(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw.replace(/[;:{}()<>\\/"'`\r\n]/g, '').trim();
    if (!cleaned) return '';
    const parts = cleaned
      .split(',')
      .map((token) => token.trim())
      .filter(Boolean)
      .map((token) => (/\s/.test(token) ? `"${token}"` : token));
    return parts.join(', ');
  }

  function resolveFontFamily(settings) {
    if (!settings) return '';
    const preset = VALID_FONT_PRESETS.has(settings.fontFamilyPreset) ? settings.fontFamilyPreset : 'default';
    if (preset === 'default') return '';
    if (preset === 'custom') {
      return sanitizeCustomFontFamily(settings.customFontFamily);
    }
    return FONT_FAMILY_PRESETS[preset] || '';
  }

  function resolveThemePalette(settings, mode) {
    const readingTheme = ENABLE_THEMES_PHASE_2 && VALID_READING_THEMES.has(settings?.readingTheme)
      ? settings.readingTheme
      : 'default';
    if (readingTheme === 'sepia' || readingTheme === 'oled') {
      return THEME_PALETTES[readingTheme];
    }
    if (readingTheme === 'custom') {
      return {
        bg: normalizeHexColor(settings.customThemeBg, DEFAULT_SETTINGS.customThemeBg),
        surface: normalizeHexColor(settings.customThemeSurface, DEFAULT_SETTINGS.customThemeSurface),
        text: normalizeHexColor(settings.customThemeText, DEFAULT_SETTINGS.customThemeText),
        accent: normalizeHexColor(settings.customThemeAccent, DEFAULT_SETTINGS.customThemeAccent),
        muted: 'color-mix(in srgb, var(--rcu-text) 68%, transparent)',
        border: 'color-mix(in srgb, var(--rcu-text) 16%, transparent)',
      };
    }
    return {
      bg: '',
      surface: '',
      text: mode === 'dark' ? '#D7DADC' : '#1A1A1B',
      accent: mode === 'dark' ? '#4FBCFF' : '#0079D3',
      muted: '',
      border: '',
    };
  }

  /**
   * Builds Reddit native CSS custom property overrides for token-first theming.
   * Returns null when Phase 2 themes are disabled or when 'default' theme is active.
   * @param {Record<string, boolean | number | string>} settings
   * @param {'dark' | 'light'} mode
   * @param {boolean} [useVarFallbacks]
   * @returns {Record<string, string> | null}
   */
  function resolveNativeThemeTokens(settings, mode, useVarFallbacks = false) {
    if (!ENABLE_THEMES_PHASE_2) return null;
    const readingTheme = VALID_READING_THEMES.has(settings?.readingTheme) ? settings.readingTheme : 'default';
    if (readingTheme === 'default') return null;

    const palette = resolveThemePalette(settings, mode);
    const bgVal = useVarFallbacks ? `var(--rcu-bg, ${palette.bg})` : palette.bg;
    const surfaceVal = useVarFallbacks ? `var(--rcu-surface, ${palette.surface})` : palette.surface;
    const textVal = useVarFallbacks ? `var(--rcu-text, ${palette.text})` : palette.text;
    const hoverSurface = readingTheme === 'sepia'
      ? '#E7DBBE'
      : readingTheme === 'oled'
        ? '#171717'
        : 'color-mix(in srgb, var(--rcu-surface) 88%, var(--rcu-text) 12%)';
    const strongBorder = readingTheme === 'sepia' ? 'rgba(59, 49, 38, 0.2)' : palette.border;
    const weakBorder = readingTheme === 'sepia' ? 'rgba(59, 49, 38, 0.14)' : palette.border;

    return {
      '--color-neutral-background': bgVal,
      '--color-neutral-background-medium': bgVal,
      '--color-neutral-background-strong': surfaceVal,
      '--color-neutral-background-weak': surfaceVal,
      '--color-neutral-background-container': surfaceVal,
      '--color-neutral-background-hover': hoverSurface,
      '--color-neutral-background-selected': hoverSurface,
      '--color-secondary-background': surfaceVal,
      '--color-secondary-background-hover': hoverSurface,
      '--color-button-secondary-background': surfaceVal,
      '--color-button-secondary-background-hover': hoverSurface,
      '--color-button-secondary-background-active': hoverSurface,
      '--color-button-secondary-text': textVal,
      '--color-button-secondary-border': strongBorder,
      '--color-neutral-content': textVal,
      '--color-neutral-content-strong': textVal,
      '--color-neutral-content-weak': palette.muted,
      '--color-neutral-border': strongBorder,
      '--color-neutral-border-weak': weakBorder,
      '--shreddit-content-background': bgVal,
      '--page-background-color': bgVal,
    };
  }

  const NATIVE_THEME_TOKEN_KEYS = Object.freeze([
    '--color-neutral-background',
    '--color-neutral-background-medium',
    '--color-neutral-background-strong',
    '--color-neutral-background-weak',
    '--color-neutral-background-container',
    '--color-neutral-background-hover',
    '--color-neutral-background-selected',
    '--color-secondary-background',
    '--color-secondary-background-hover',
    '--color-button-secondary-background',
    '--color-button-secondary-background-hover',
    '--color-button-secondary-background-active',
    '--color-button-secondary-text',
    '--color-button-secondary-border',
    '--color-neutral-content',
    '--color-neutral-content-strong',
    '--color-neutral-content-weak',
    '--color-neutral-border',
    '--color-neutral-border-weak',
    '--shreddit-content-background',
    '--page-background-color',
  ]);

  /**
   * Normalizes arbitrary storage data into a complete settings object.
   * @param {unknown} raw
   * @returns {Record<string, boolean | number | string>}
   */
  function normalizeSettings(raw) {
    const normalized = { ...DEFAULT_SETTINGS };
    if (!raw || typeof raw !== 'object') {
      return normalized;
    }
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const defVal = DEFAULT_SETTINGS[key];
      if (typeof defVal === 'boolean') {
        if (typeof raw[key] === 'boolean') {
          normalized[key] = raw[key];
        }
      } else if (key in NUMERIC_BOUNDS) {
        const validNum = clampNumber(raw[key], NUMERIC_BOUNDS[key]);
        if (validNum !== null) {
          normalized[key] = validNum;
        }
      } else if (key === 'readingTheme') {
        if (ENABLE_THEMES_PHASE_2 && typeof raw[key] === 'string' && VALID_READING_THEMES.has(raw[key])) {
          normalized[key] = raw[key];
        } else {
          normalized[key] = 'default';
        }
      } else if (key === 'fontFamilyPreset') {
        if (typeof raw[key] === 'string' && VALID_FONT_PRESETS.has(raw[key])) {
          normalized[key] = raw[key];
        }
      } else if (key === 'customFontFamily') {
        if (typeof raw[key] === 'string') {
          normalized[key] = raw[key].slice(0, 120);
        }
      } else if (key === 'activePreset') {
        if (typeof raw[key] === 'string') {
          const migrated = raw[key] === 'oled-focus' ? 'power-wide' : raw[key];
          if (VALID_ACTIVE_PRESETS.has(migrated)) {
            normalized[key] = migrated;
          }
        }
      } else if (key === 'basePreset') {
        if (typeof raw[key] === 'string') {
          const migrated = raw[key] === 'oled-focus' ? 'power-wide' : raw[key];
          if (VALID_BASE_PRESETS.has(migrated)) {
            normalized[key] = migrated;
          }
        }
      } else if (key.startsWith('customTheme')) {
        normalized[key] = normalizeHexColor(raw[key], defVal);
      }
    }
    return normalized;
  }

  /**
   * Checks whether the current pathname is a subreddit post/comment page.
   * @param {string} pathname
   * @returns {boolean}
   */
  function isPostPage(pathname) {
    return typeof pathname === 'string' && POST_PATH_REGEX.test(pathname);
  }

  /**
   * Checks whether an element is connected, unhidden, and laid out on screen.
   * @param {Element | null} el
   * @param {boolean} [requireBothAxes]
   * @returns {boolean}
   */
  function hasVisibleLayout(el, requireBothAxes = true) {
    if (!el) return false;
    if (typeof el.isConnected === 'boolean' && !el.isConnected) return false;
    if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return false;
    if (el.style && el.style.display === 'none') return false;
    if (typeof el.closest === 'function') {
      try {
        if (el.closest('[hidden]')) return false;
      } catch (_) {}
    }
    if (
      typeof Element !== 'undefined'
      && el instanceof Element
      && typeof window !== 'undefined'
      && typeof window.getComputedStyle === 'function'
    ) {
      const cs = window.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      return requireBothAxes
        ? rect.width > 0 && rect.height > 0
        : rect.width > 0 || rect.height > 0;
    }
    if (typeof el.offsetWidth === 'number') {
      return el.offsetWidth > 0;
    }
    return true;
  }

  /**
   * Checks whether a Shreddit feed element is currently mounted and visible.
   * @param {ParentNode | null} doc
   * @returns {boolean}
   */
  function isFeedVisible(doc) {
    return Boolean(findFirstVisible('feedContainer', doc, (el) => hasVisibleLayout(el, false)));
  }

  /**
   * Confirms the actual post DOM has mounted and any SPA feed element is gone or hidden.
   * Prevents premature post-page styling during Reddit's ~0.5s SPA transition.
   * @param {ParentNode | null} doc
   * @returns {boolean}
   */
  function isPostDomReady(doc) {
    if (!findFirstVisible('postDomReady', doc, (el) => hasVisibleLayout(el, false))) return false;
    return !isFeedVisible(doc);
  }

  /**
   * Checks whether the current page is a Reddit feed page (Home, Popular, All, Subreddit, Custom).
   * @param {string} pathname
   * @param {ParentNode | null} [doc]
   * @returns {boolean}
   */
  function isFeedPage(pathname, doc = null) {
    if (isPostPage(pathname)) return false;
    if (typeof pathname === 'string' && FEED_PATH_REGEX.test(pathname)) {
      if (doc && findFirstVisible('postDomReady', doc, (el) => hasVisibleLayout(el, false))) {
        return false;
      }
      return true;
    }
    return isFeedVisible(doc);
  }

  /**
   * Resolves effective route classes and right-sidebar suppression from BOTH URL and mounted DOM
   * so SPA pushState/popstate URL updates never flash the right sidebar before DOM swaps complete.
   * @param {string} pathname
   * @param {ParentNode | null} doc
   * @param {Record<string, boolean | number | string>} settings
   * @param {{ postActive?: boolean, routeKind?: 'init' | 'post' | 'feed' | 'other' }} [prevState]
   */
  function resolveRouteState(pathname, doc, settings, prevState = {}) {
    if (!settings || !settings.enabled) {
      return {
        urlIsPost: false,
        urlIsFeed: false,
        feedVisible: false,
        postDomReady: false,
        postActive: false,
        isLeavingPost: false,
        feedPageActive: false,
        feedSidebarCollapsed: false,
        feedSidebarExpanded: false,
        showFeedButton: false,
        hideRightSidebar: false,
        nextRouteKind: 'init',
      };
    }

    const urlIsPost = isPostPage(pathname);
    const urlIsFeed = !urlIsPost && typeof pathname === 'string' && FEED_PATH_REGEX.test(pathname);
    const feedVisible = isFeedVisible(doc);
    const postDomReady = isPostDomReady(doc);
    const postMarkerVisible = Boolean(findFirstVisible('postDomReady', doc, (el) => hasVisibleLayout(el, false)));

    const prevPostActive = Boolean(prevState && prevState.postActive);
    const prevRouteKind = (prevState && prevState.routeKind) || 'init';

    // Hold post layout/sidebar hiding during Post -> Settings / Post -> Back exits
    // until Reddit actually unmounts/hides the old post DOM or mounts a feed.
    const enteringOrOnPost = Boolean(urlIsPost && postDomReady);
    const holdingPostDuringExit = Boolean(prevPostActive && !urlIsPost && !feedVisible && postMarkerVisible);
    const postActive = Boolean(enteringOrOnPost || holdingPostDuringExit);
    const isLeavingPost = Boolean(holdingPostDuringExit);

    // When leaving a non-feed route (e.g. /settings/ -> /), wait for <shreddit-feed> to appear
    // before shrinking main-content so Settings does not narrow mid-transition.
    const rawFeedPageActive = Boolean(!urlIsPost && !postActive && isFeedPage(pathname, doc));
    const feedPageActive = Boolean(rawFeedPageActive && (prevRouteKind !== 'other' || feedVisible));

    const wantsCollapsedFeedSidebar = Boolean(settings.collapsibleFeedSidebar && settings.feedRightSidebarCollapsed);
    const wantsExpandedFeedSidebar = Boolean(settings.collapsibleFeedSidebar && !settings.feedRightSidebarCollapsed);

    const feedSidebarCollapsed = Boolean(
      wantsCollapsedFeedSidebar
      && !postActive
      && (feedPageActive || urlIsPost)
    );
    const feedSidebarExpanded = Boolean(
      wantsExpandedFeedSidebar
      && !postActive
      && (feedPageActive || (urlIsPost && feedVisible))
    );
    const showFeedButton = Boolean(
      feedPageActive
      && settings.collapsibleFeedSidebar
      && !postActive
      && hasFeedRightSidebar(doc)
    );

    let hideRightSidebar = false;
    if (postActive) {
      hideRightSidebar = Boolean(settings.centeredLayout);
    } else if (feedPageActive || feedSidebarExpanded) {
      hideRightSidebar = wantsCollapsedFeedSidebar;
    } else if (urlIsPost) {
      hideRightSidebar = Boolean(settings.centeredLayout && (wantsCollapsedFeedSidebar || !feedVisible));
    } else {
      // Non-post, non-feed routes (e.g. /settings/) and transition gaps keep right-rail CSS active
      // whenever right-sidebar suppression is configured, preventing flashes across transitions.
      hideRightSidebar = Boolean(settings.centeredLayout || wantsCollapsedFeedSidebar);
    }

    let nextRouteKind = prevRouteKind;
    if (postActive) {
      nextRouteKind = 'post';
    } else if (feedPageActive) {
      nextRouteKind = 'feed';
    } else if (!urlIsPost && !urlIsFeed) {
      nextRouteKind = 'other';
    }

    return {
      urlIsPost,
      urlIsFeed,
      feedVisible,
      postDomReady,
      postActive,
      isLeavingPost,
      feedPageActive,
      feedSidebarCollapsed,
      feedSidebarExpanded,
      showFeedButton,
      hideRightSidebar,
      nextRouteKind,
    };
  }

  /**
   * Checks whether a right sidebar container exists on a feed page.
   * @param {ParentNode | null} doc
   * @returns {boolean}
   */
  function hasFeedRightSidebar(doc) {
    return Boolean(queryFirst('rightSidebar', doc));
  }

  function getHeaderRect(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    try {
      if (typeof el.closest === 'function' && el.closest(SELECTORS.postOrCommentHost.join(', '))) {
        return null;
      }
    } catch (_) {
      // Ignore closest() failures on non-standard nodes
    }
    const rect = el.getBoundingClientRect();
    if (!rect || typeof rect.height !== 'number') return null;
    const top = typeof rect.top === 'number' ? rect.top : 0;
    if (top < -4 || top > 12 || rect.height < 36 || rect.height > 120) {
      return null;
    }
    const bottom = typeof rect.bottom === 'number' && rect.bottom > 0 ? rect.bottom : top + rect.height;
    return { el, height: Math.ceil(top > 0 ? bottom : rect.height) };
  }

  /**
   * Finds Reddit's fixed top header element and measures its viewport clearance height.
   * Ignores nested <header> elements inside posts/comments.
   * @param {ParentNode | null} doc
   * @returns {{ el: Element, height: number } | null}
   */
  function findTopHeaderMetrics(doc) {
    const hosts = queryAll('headerHosts', doc);
    for (let i = 0; i < hosts.length; i += 1) {
      const host = hosts[i];
      if (!host) continue;
      const shadowHeader = host.shadowRoot ? queryFirst('headerBars', host.shadowRoot) : null;
      const lightHeader = queryFirst('headerBars', host);
      const match = getHeaderRect(shadowHeader) || getHeaderRect(lightHeader) || getHeaderRect(host);
      if (match) return match;
    }
    const fallbacks = queryAll('headerBars', doc);
    for (let i = 0; i < fallbacks.length; i += 1) {
      const match = getHeaderRect(fallbacks[i]);
      if (match) return match;
    }
    return null;
  }

  /**
   * Measures Reddit's fixed top navbar height in pixels, defaulting to 56.
   * @param {ParentNode | null} doc
   * @returns {number}
   */
  function measureTopHeaderHeight(doc) {
    const match = findTopHeaderMetrics(doc);
    return match ? match.height : 56;
  }

  /**
   * Resolves dark vs light theme from Reddit's root/app classes or media fallback.
   * @param {Element | null} rootEl
   * @param {Element | null} appEl
   * @param {boolean} prefersDark
   * @returns {'dark' | 'light'}
   */
  function resolveTheme(rootEl, appEl, prefersDark) {
    const candidates = [rootEl, appEl];
    for (const el of candidates) {
      if (!el || !el.classList) continue;
      if (el.classList.contains('theme-dark')) return 'dark';
      if (el.classList.contains('theme-light')) return 'light';
    }
    return prefersDark ? 'dark' : 'light';
  }

  /**
   * Compares post and comment authors while ignoring missing or deleted usernames.
   * @param {string | null | undefined} postAuthor
   * @param {string | null | undefined} commentAuthor
   * @returns {boolean}
   */
  function isCommentByOp(postAuthor, commentAuthor) {
    if (typeof postAuthor !== 'string' || typeof commentAuthor !== 'string') {
      return false;
    }
    const normPost = postAuthor.trim().toLowerCase();
    const normComment = commentAuthor.trim().toLowerCase();
    if (!normPost || !normComment || normPost === '[deleted]' || normComment === '[deleted]') {
      return false;
    }
    return normPost === normComment;
  }

  /**
   * Builds CSS injected into Shreddit Shadow DOM roots based on active feature flags.
   * @param {Record<string, boolean | number | string>} settings
   * @param {boolean} isActive
   * @param {'dark' | 'light'} theme
   * @param {boolean} [isFeedSidebarCollapsed]
   * @param {boolean} [isFeedSidebarExpanded]
   * @param {boolean} [hideRightSidebar]
   * @returns {string}
   */
  function buildShadowCss(
    settings,
    isActive,
    theme,
    isFeedSidebarCollapsed = false,
    isFeedSidebarExpanded = false,
    hideRightSidebar = false
  ) {
    if (!settings || !settings.enabled) {
      return '';
    }
    const readingWidth = typeof settings.readingWidth === 'number' ? settings.readingWidth : DEFAULT_SETTINGS.readingWidth;
    const fontFamily = resolveFontFamily(settings);
    const isMonoPreset = settings.fontFamilyPreset === 'mono';
    const globalFontCss = fontFamily
      ? `
        :host {
          --rcu-font-family: ${fontFamily};
          --font-sans: var(--rcu-font-family, ${fontFamily}) !important;
          --font-display: var(--rcu-font-family, ${fontFamily}) !important;
          --font-text: var(--rcu-font-family, ${fontFamily}) !important;
          --font-body: var(--rcu-font-family, ${fontFamily}) !important;
          --font-reddit-sans: var(--rcu-font-family, ${fontFamily}) !important;
          --shreddit-font-family: var(--rcu-font-family, ${fontFamily}) !important;
          ${isMonoPreset ? `--font-mono: var(--rcu-font-family, ${fontFamily}) !important;\n          --font-monospace: var(--rcu-font-family, ${fontFamily}) !important;` : ''}
        }
        :host,
        :host *:not(code):not(code *):not(pre):not(pre *):not(kbd):not(kbd *):not(samp):not(samp *):not(svg):not(svg *),
        button,
        input,
        textarea,
        select,
        [slot="title"],
        [slot="text-body"],
        [slot="comment"],
        [slot="commentMeta"],
        [slot="credit-bar"],
        [slot="authorName"],
        [slot="flair"] {
          font-family: var(--rcu-font-family, ${fontFamily}) !important;
        }
        :host :is(code, pre, kbd, samp),
        :host :is(code, pre, kbd, samp) *,
        code,
        code *,
        pre,
        pre *,
        kbd,
        kbd *,
        samp,
        samp * {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace !important;
        }
      `
      : '';
    const widthClampCss = `min(var(--rcu-width, var(--rcu-reading-width, ${readingWidth}px)), calc(100vw - 32px))`;
    const mediaScalingCss = `
      :host(shreddit-post) [slot="post-media-container"],
      :host(shreddit-post) shreddit-gallery-carousel,
      :host(shreddit-post) faceplate-carousel,
      :host(shreddit-post) gallery-carousel,
      :host(shreddit-post) shreddit-aspect-ratio,
      :host(shreddit-post) shreddit-media-lightbox-listener,
      :host(shreddit-post) shreddit-player,
      :host(shreddit-post) shreddit-player-2,
      :host(shreddit-gallery-carousel),
      :host(faceplate-carousel),
      :host(gallery-carousel),
      :host(shreddit-aspect-ratio),
      :host(shreddit-media-lightbox-listener) {
        max-width: 100% !important;
        margin-inline: auto !important;
        box-sizing: border-box !important;
      }
      :host(shreddit-gallery-carousel) li,
      :host(faceplate-carousel) li,
      :host(gallery-carousel) li {
        max-width: 100% !important;
        box-sizing: border-box !important;
      }
    `;

    const hideRightSidebarCss = hideRightSidebar && !isFeedSidebarExpanded
      ? `
        #right-sidebar-container,
        aside[aria-label="Recent posts"],
        recent-posts,
        [data-testid="right-sidebar"] {
          display: none !important;
        }
        :host(shreddit-app) .main-container:has(#right-sidebar-container),
        #subgrid-container .main-container:has(#right-sidebar-container),
        .main-container:has(#right-sidebar-container),
        :host(shreddit-app) .main-container:has(aside[aria-label="Recent posts"]),
        .main-container:has(aside[aria-label="Recent posts"]),
        :host(shreddit-app) .main-container:has(recent-posts),
        .main-container:has(recent-posts),
        :host(shreddit-app) .main-container:has([data-testid="right-sidebar"]),
        .main-container:has([data-testid="right-sidebar"]) {
          grid-template-columns: minmax(0, 1fr) !important;
          justify-items: center !important;
        }
      `
      : '';

    if (!isActive) {
      if (!isFeedSidebarCollapsed && !isFeedSidebarExpanded) {
        return [hideRightSidebarCss, globalFontCss].filter(Boolean).join('\n');
      }
      if (isFeedSidebarCollapsed) {
        return `
          :host(shreddit-app) .main-container,
          #subgrid-container .main-container,
          .main-container:has(#right-sidebar-container) {
            grid-template-columns: minmax(0, 1fr) !important;
            justify-items: center !important;
          }
          #right-sidebar-container,
          aside[aria-label="Recent posts"],
          recent-posts {
            display: none !important;
          }
          #main-content,
          main.main,
          shreddit-feed,
          [slot="post-feed"] {
            width: ${widthClampCss} !important;
            max-width: 100% !important;
            margin-inline: auto !important;
            box-sizing: border-box !important;
          }
          ${mediaScalingCss}
          ${globalFontCss}
          @media (max-width: 1024px) {
            :host(shreddit-app) #subgrid-container,
            :host(shreddit-app) .subgrid-container {
              padding-inline: 0 !important;
            }
            :host(shreddit-app) .main-container,
            #subgrid-container .main-container,
            .main-container {
              padding-inline: 16px !important;
              box-sizing: border-box !important;
            }
            #main-content,
            main.main,
            shreddit-feed,
            [slot="post-feed"] {
              width: min(var(--rcu-width, var(--rcu-reading-width, ${readingWidth}px)), 100%) !important;
              max-width: 100% !important;
            }
            :host-context(html[data-rcu-feed-toggle="true"]) #main-content,
            :host-context(html[data-rcu-feed-toggle="true"]) main.main {
              padding-top: 44px !important;
            }
          }
        `;
      }
      return `
        :host(shreddit-app) .main-container,
        #subgrid-container .main-container,
        .main-container:has(#right-sidebar-container) {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(260px, 316px) !important;
          gap: 24px !important;
          width: min(1080px, calc(100vw - 32px)) !important;
          max-width: 100% !important;
          margin-inline: auto !important;
          align-items: start !important;
          box-sizing: border-box !important;
        }
        #main-content,
        main.main,
        shreddit-feed,
        [slot="post-feed"] {
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          margin-inline: 0 !important;
          box-sizing: border-box !important;
        }
        #right-sidebar-container,
        aside[aria-label="Recent posts"],
        recent-posts {
          display: block !important;
          width: 100% !important;
          max-width: 316px !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }
        ${mediaScalingCss}
        ${globalFontCss}
        @media (max-width: 1024px) {
          :host(shreddit-app) #subgrid-container,
          :host(shreddit-app) .subgrid-container {
            padding-inline: 0 !important;
          }
          :host(shreddit-app) .main-container,
          #subgrid-container .main-container,
          .main-container:has(#right-sidebar-container) {
            padding-inline: 16px !important;
            grid-template-columns: minmax(0, 1fr) minmax(220px, 280px) !important;
            gap: 16px !important;
            width: 100% !important;
            max-width: 100% !important;
          }
          :host-context(html[data-rcu-feed-toggle="true"]) #main-content,
          :host-context(html[data-rcu-feed-toggle="true"]) main.main,
          :host-context(html[data-rcu-feed-toggle="true"]) #right-sidebar-container {
            padding-top: 44px !important;
          }
        }
        @media (max-width: 768px) {
          :host(shreddit-app) .main-container,
          #subgrid-container .main-container,
          .main-container:has(#right-sidebar-container) {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }
      `;
    }

    const parts = [];
    const readingTheme = VALID_READING_THEMES.has(settings.readingTheme) ? settings.readingTheme : 'default';
    const fontSize = typeof settings.fontSize === 'number' ? settings.fontSize : DEFAULT_SETTINGS.fontSize;
    const lineHeight = typeof settings.lineHeight === 'number' ? settings.lineHeight : DEFAULT_SETTINGS.lineHeight;
    const palette = resolveThemePalette(settings, theme);

    if (settings.centeredLayout) {
      parts.push(`
        :host(shreddit-app) .main-container,
        #subgrid-container .main-container,
        .main-container:has(#right-sidebar-container) {
          grid-template-columns: minmax(0, 1fr) !important;
          justify-items: center !important;
        }
        #right-sidebar-container,
        [data-testid="right-sidebar"] {
          display: none !important;
        }
        #main-content,
        main.main,
        [slot="post-feed"] {
          width: ${widthClampCss} !important;
          max-width: 100% !important;
          margin-inline: auto !important;
          box-sizing: border-box !important;
        }
        ${mediaScalingCss}
        @media (max-width: 1024px) {
          :host(shreddit-app) #subgrid-container,
          :host(shreddit-app) .subgrid-container {
            padding-inline: 0 !important;
          }
          :host(shreddit-app) .main-container,
          #subgrid-container .main-container,
          .main-container {
            padding-inline: 16px !important;
            box-sizing: border-box !important;
          }
          #main-content,
          main.main,
          [slot="post-feed"] {
            width: min(var(--rcu-width, var(--rcu-reading-width, ${readingWidth}px)), 100%) !important;
            max-width: 100% !important;
          }
        }
      `);
    }

    parts.push(`
      :host(shreddit-comment) [slot="comment"],
      :host(shreddit-comment) .md,
      :host(shreddit-post) [slot="text-body"],
      :host(shreddit-post) .md,
      [id$="-comment-rtjson-content"],
      [id$="-post-rtjson-content"],
      [slot="comment"] p,
      [slot="comment"] li,
      [slot="text-body"] p,
      [slot="text-body"] li {
        font-size: var(--rcu-font-size, ${fontSize}px) !important;
        line-height: var(--rcu-line-height, ${lineHeight}) !important;
      }
    `);

    if (settings.scalePostTitles) {
      parts.push(`
        :host(shreddit-post) [slot="title"],
        :host(shreddit-post) h1[slot="title"],
        :host(shreddit-post) h1 {
          font-size: calc(var(--rcu-font-size, ${fontSize}px) * 1.45) !important;
          line-height: calc(var(--rcu-line-height, ${lineHeight}) * 0.85) !important;
        }
      `);
    }

    if (globalFontCss) {
      parts.push(globalFontCss);
    }

    if (settings.dimCommentActions) {
      parts.push(`
        [data-testid="comment-action-row"],
        shreddit-comment-action-row,
        :host(shreddit-comment) [slot="actionRow"]:not(:has(shreddit-comment-action-row)) {
          opacity: 0.55 !important;
          transition: opacity 150ms ease !important;
        }
        :host(:is(:hover, :focus-within):not(:has(shreddit-comment:is(:hover, :focus-within)))) [data-testid="comment-action-row"],
        :host(:is(:hover, :focus-within):not(:has(shreddit-comment:is(:hover, :focus-within)))) shreddit-comment-action-row,
        :host(:is(:hover, :focus-within):not(:has(shreddit-comment:is(:hover, :focus-within)))) [slot="actionRow"],
        [data-testid="comment-action-row"]:is(:hover, :focus-within),
        shreddit-comment-action-row:is(:hover, :focus-within) {
          opacity: 1 !important;
        }
      `);
    }

    if (settings.enhanceThreadLines) {
      parts.push(`
        [data-testid="main-thread-line"],
        .threadline,
        button[aria-label*="Toggle comment" i],
        button[aria-label*="Collapse" i]:has(.threadline, [data-testid="main-thread-line"]) {
          cursor: pointer !important;
          padding-inline: 5px !important;
          margin-inline: -5px !important;
          border-radius: 4px;
          transition: background-color 150ms ease, border-color 150ms ease !important;
        }
        [data-testid="main-thread-line"] > *,
        .threadline > * {
          transition: border-color 150ms ease, background-color 150ms ease !important;
        }
        [data-testid="main-thread-line"]:hover,
        .threadline:hover,
        button[aria-label*="Toggle comment" i]:hover,
        button[aria-label*="Collapse" i]:has(.threadline, [data-testid="main-thread-line"]):hover {
          --color-neutral-border: #FF4500 !important;
          --color-neutral-border-weak: #FF4500 !important;
          --color-tone-4: #FF4500 !important;
          background-color: rgba(255, 69, 0, 0.08) !important;
          border-color: #FF4500 !important;
        }
        [data-testid="main-thread-line"]:hover > *,
        .threadline:hover > * {
          border-color: #FF4500 !important;
        }
      `);
    }

    /* TODO(Phase 2): Themes - Reading themes (Warm Sepia, True Black OLED, Custom) are deferred behind ENABLE_THEMES_PHASE_2. */
    if (ENABLE_THEMES_PHASE_2 && (readingTheme === 'sepia' || readingTheme === 'oled' || readingTheme === 'custom')) {
      const palette = resolveThemePalette(settings, theme);
      const nativeTokens = resolveNativeThemeTokens(settings, theme, true) || {};
      const strongBorder = nativeTokens['--color-neutral-border'] || palette.border;
      const hostTokensCss = Object.entries(nativeTokens)
        .map(([token, val]) => `${token}: ${val} !important;`)
        .join('\n          ');

      parts.push(`
        :host {
          ${hostTokensCss}
        }
        :host(shreddit-app),
        .grid-container,
        #subgrid-container,
        .subgrid-container,
        .main-container,
        #main-content,
        main.main,
        #flex-left-nav-container,
        #left-sidebar-container,
        reddit-sidebar-nav,
        #left-sidebar,
        #right-sidebar-container {
          background-color: var(--rcu-bg, ${palette.bg}) !important;
          color: var(--rcu-text, ${palette.text}) !important;
        }
        :host(shreddit-post),
        :host(shreddit-composer),
        :host(comment-composer-host),
        :host(reddit-header-large),
        :host(reddit-header-small) {
          background-color: var(--rcu-surface, ${palette.surface}) !important;
          color: var(--rcu-text, ${palette.text}) !important;
          border-color: ${palette.border} !important;
        }
        :host(shreddit-post) .button-secondary:not([upvote]):not([downvote]),
        :host(shreddit-post) button.button-secondary:not([upvote]):not([downvote]),
        :host(shreddit-post) [data-post-click-location="vote"],
        :host(shreddit-post) [data-post-click-location="comments"],
        :host(shreddit-post) [slot="actionRow"] > *,
        :host(shreddit-post) [data-testid="post-action-bar"] > *,
        :host(reddit-search-large),
        :host(shreddit-sort-dropdown),
        :host(shreddit-sort-dropdown) button,
        :host(comment-body-header) button,
        :host(comment-body-header) input,
        reddit-search-large,
        shreddit-sort-dropdown,
        shreddit-sort-dropdown button {
          background-color: var(--rcu-surface, ${palette.surface}) !important;
          color: var(--rcu-text, ${palette.text}) !important;
          border: 1px solid ${strongBorder} !important;
        }
        :host(shreddit-post) button[upvote],
        :host(shreddit-post) button[downvote] {
          background-color: transparent !important;
          border: none !important;
        }
        :host(shreddit-comment-action-row),
        :host(shreddit-comment) [slot="actionRow"],
        [data-testid="comment-action-row"],
        shreddit-comment-action-row,
        shreddit-comment-action-row button:not([aria-pressed="true"]),
        shreddit-comment-action-row a,
        shreddit-comment-action-row span,
        shreddit-comment-action-row svg,
        shreddit-comment-action-row faceplate-number {
          color: var(--rcu-text, ${palette.text}) !important;
        }
        :host(shreddit-comment) [slot="comment"],
        :host(shreddit-comment) .md,
        :host(shreddit-post) [slot="title"],
        :host(shreddit-post) [slot="text-body"],
        :host(shreddit-post) .md,
        [id$="-comment-rtjson-content"],
        [id$="-post-rtjson-content"],
        [slot="comment"] p,
        [slot="comment"] li,
        [slot="text-body"] p,
        [slot="text-body"] li {
          color: var(--rcu-text, ${palette.text}) !important;
        }
        a,
        [slot="comment"] a,
        [slot="text-body"] a {
          color: var(--rcu-accent, ${palette.accent}) !important;
        }
      `);
    } else if (settings.highContrastText) {
      const textColor = theme === 'dark' ? '#D7DADC' : '#1A1A1B';
      parts.push(`
        :host(shreddit-comment) [slot="comment"],
        :host(shreddit-comment) .md,
        :host(shreddit-post) [slot="text-body"],
        :host(shreddit-post) .md,
        [id$="-comment-rtjson-content"],
        [id$="-post-rtjson-content"],
        [slot="comment"] p,
        [slot="comment"] li,
        [slot="text-body"] p,
        [slot="text-body"] li {
          color: ${textColor} !important;
        }
      `);
    }

    if (settings.threadSpacing) {
      parts.push(`
        :host(shreddit-post) [slot="actionRow"],
        :host(shreddit-post) .shreddit-post-action-bar,
        :host(shreddit-post) [data-testid="post-action-bar"] {
          padding-top: 2px !important;
          padding-bottom: 2px !important;
          min-height: 32px !important;
        }
        :host(shreddit-composer),
        :host(comment-composer-host),
        :host(faceplate-textarea-input) {
          --composer-padding-y: 6px;
        }
        :host(shreddit-composer) [data-testid="comment-composer"],
        :host(faceplate-textarea-input) .textarea,
        :host(faceplate-textarea-input) textarea {
          padding-top: 6px !important;
          padding-bottom: 6px !important;
          min-height: 36px !important;
        }
      `);
    }

    if (settings.hidePromotedAds) {
      parts.push(`
        shreddit-ad-post,
        shreddit-comments-page-ad,
        shreddit-dynamic-ad-link,
        [data-testid="promoted-comment"],
        [data-before-content="advertisement"],
        [is-promoted],
        [promoted="true"],
        [data-rcu-promoted-hidden="true"] {
          display: none !important;
        }
      `);
    }

    if (settings.hideVoteCounts) {
      parts.push(`
        :host(shreddit-comment-action-row) faceplate-number,
        :host(shreddit-comment-action-row) button[aria-label*="upvote" i] ~ span faceplate-number,
        :host(shreddit-comment-action-row) [data-testid="vote-count"],
        :host(shreddit-comment-action-row) [slot="vote-number"],
        :host(shreddit-comment-action-row) .score,
        :host(shreddit-post) [data-post-click-location="vote"] faceplate-number,
        :host(shreddit-post) [data-testid*="vote" i] faceplate-number,
        :host(shreddit-post) [slot="vote-button"] faceplate-number,
        :host(shreddit-post) button[upvote] ~ faceplate-number,
        :host(shreddit-post) button[upvote] ~ span faceplate-number,
        :host(shreddit-post) button[aria-label*="upvote" i] ~ faceplate-number,
        :host(shreddit-post) button[aria-label*="upvote" i] ~ span faceplate-number,
        :host(shreddit-post) [data-testid="post-score"],
        :host(shreddit-post) [data-testid="vote-count"],
        :host(shreddit-post) [slot="vote-number"],
        :host(shreddit-comment) [data-testid="comment-score"],
        shreddit-comment-action-row faceplate-number,
        [data-post-click-location="vote"] faceplate-number {
          display: none !important;
        }
      `);
    }

    if (settings.hideAvatars) {
      parts.push(`
        :host(shreddit-comment) {
          --rcu-thread-gutter: 24px;
          --rcu-thread-gap: 4px;
        }
        :host(shreddit-comment) slot[name="commentAvatar"],
        :host(shreddit-comment) ::slotted([slot="commentAvatar"]),
        :host(shreddit-comment) div:has(> slot[name="commentAvatar"]):not(:has(slot[name="commentMeta"], slot[name="comment"], .threadline, [data-testid="main-thread-line"], slot[name="children"])),
        :host(shreddit-comment) span:has(> slot[name="commentAvatar"]):not(:has(slot[name="commentMeta"], slot[name="comment"], .threadline, [data-testid="main-thread-line"], slot[name="children"])),
        :host(shreddit-comment) [data-testid="comment-author-avatar"],
        :host(shreddit-comment) [slot="commentAvatar"],
        :host(shreddit-comment) #commentAvatar,
        :host(shreddit-comment) shreddit-avatar,
        :host(shreddit-comment) faceplate-tracker[noun="user_avatar"],
        :host(shreddit-post) slot[name="authorAvatar"],
        :host(shreddit-post) ::slotted([slot="authorAvatar"]),
        :host(shreddit-post) div:has(> slot[name="authorAvatar"]):not(:has(slot[name="title"], slot[name="text-body"], slot[name="credit-bar"])),
        :host(shreddit-post) span:has(> slot[name="authorAvatar"]):not(:has(slot[name="title"], slot[name="text-body"], slot[name="credit-bar"])),
        :host(shreddit-post) [data-testid="post-author-avatar"],
        :host(shreddit-post) shreddit-avatar,
        :host(shreddit-post) [slot="authorAvatar"],
        shreddit-avatar {
          display: none !important;
          width: 0 !important;
          min-width: 0 !important;
          height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        :host(shreddit-comment) :has(> slot[name="commentAvatar"]):not(:has(.threadline, [data-testid="main-thread-line"], slot[name="children"])),
        :host(shreddit-comment) header:has(slot[name="commentAvatar"]):not(:has(.threadline, [data-testid="main-thread-line"], slot[name="children"])) {
          display: grid !important;
          grid-template-columns: var(--rcu-thread-gutter, 24px) minmax(0, 1fr) !important;
          grid-auto-flow: column !important;
          grid-auto-columns: max-content !important;
          column-gap: var(--rcu-thread-gap, 4px) !important;
          align-items: center !important;
          padding-left: 0 !important;
          margin-left: 0 !important;
          min-height: 0 !important;
        }
        :host(shreddit-comment) div:has(> .threadline, > [data-testid="main-thread-line"]):has(slot[name="comment"], slot[name="actionRow"]),
        :host(shreddit-comment) div:has(> * > .threadline, > * > [data-testid="main-thread-line"]):has(slot[name="comment"], slot[name="actionRow"]) {
          grid-template-columns: var(--rcu-thread-gutter, 24px) minmax(0, 1fr) !important;
          column-gap: var(--rcu-thread-gap, 4px) !important;
          padding-left: 0 !important;
          margin-left: 0 !important;
        }
        :host(shreddit-comment) :has(> slot[name="commentAvatar"]):not(:has(.threadline, [data-testid="main-thread-line"], slot[name="children"])) > :has(slot[name="commentMeta"]),
        :host(shreddit-comment) :has(> slot[name="commentAvatar"]):not(:has(.threadline, [data-testid="main-thread-line"], slot[name="children"])) > slot[name="commentMeta"],
        :host(shreddit-comment) header:has(slot[name="commentAvatar"]) slot[name="commentMeta"],
        :host(shreddit-comment) :has(> slot[name="commentAvatar"]):not(:has(.threadline, [data-testid="main-thread-line"], slot[name="children"])) > [data-testid="comment-author-info"],
        :host(shreddit-comment) div:has(> .threadline, > [data-testid="main-thread-line"]):has(slot[name="comment"], slot[name="actionRow"]) > div:has(slot[name="comment"], slot[name="actionRow"]) {
          grid-column-start: 2 !important;
          margin-left: 0 !important;
          padding-left: 0 !important;
        }
        :host(shreddit-comment) div:has(> slot[name="comment"]):not(:has(.threadline, [data-testid="main-thread-line"])),
        :host(shreddit-comment) div:has(> slot[name="actionRow"]):not(:has(.threadline, [data-testid="main-thread-line"])),
        :host(shreddit-comment) slot[name="commentMeta"],
        :host(shreddit-comment) ::slotted([slot="commentMeta"]),
        :host(shreddit-comment) [data-testid="comment-author-info"],
        :host(shreddit-comment) [slot="commentMeta"],
        :host(shreddit-comment) slot[name="comment"],
        :host(shreddit-comment) ::slotted([slot="comment"]),
        :host(shreddit-comment) [slot="comment"],
        :host(shreddit-comment) [id$="-comment-rtjson-content"],
        :host(shreddit-comment) slot[name="actionRow"],
        :host(shreddit-comment) ::slotted([slot="actionRow"]),
        :host(shreddit-comment) [slot="actionRow"],
        :host(shreddit-comment) shreddit-comment-action-row,
        :host(shreddit-comment) [data-testid="comment-action-row"],
        :host(shreddit-comment-action-row),
        :host(shreddit-comment-action-row) [data-testid="comment-action-row"] {
          margin-left: 0 !important;
          padding-left: 0 !important;
        }
      `);
    }

    return parts.join('\n');
  }

  /**
   * Manages shared stylesheet injection across open Shadow DOM trees.
   * @param {Document} doc
   * @param {typeof CSSStyleSheet | undefined} SheetCtor
   * @param {(shadowRoot: ShadowRoot) => void} [onShadowAttached]
   */
  function createShadowStyleManager(doc, SheetCtor, onShadowAttached) {
    const patchedRoots = new WeakSet();
    const fallbackStyles = [];
    let currentCss = null;

    let sharedSheet = null;
    if (typeof SheetCtor === 'function') {
      try {
        sharedSheet = new SheetCtor();
      } catch (_) {
        sharedSheet = null;
      }
    }

    function update(cssText) {
      const nextCss = typeof cssText === 'string' ? cssText : '';
      if (nextCss === currentCss) {
        return;
      }
      currentCss = nextCss;
      if (sharedSheet) {
        try {
          sharedSheet.replaceSync(currentCss);
        } catch (_) {
          // Ignore stylesheet parse edge cases
        }
      }
      for (let i = fallbackStyles.length - 1; i >= 0; i -= 1) {
        const entry = fallbackStyles[i];
        const styleEl = typeof entry.deref === 'function' ? entry.deref() : entry;
        if (!styleEl || styleEl.isConnected === false) {
          fallbackStyles.splice(i, 1);
          continue;
        }
        styleEl.textContent = currentCss;
      }
    }

    function attach(shadowRoot) {
      if (!shadowRoot || patchedRoots.has(shadowRoot)) {
        return false;
      }
      patchedRoots.add(shadowRoot);

      try {
        if (shadowRoot.host && typeof shadowRoot.host.setAttribute === 'function') {
          shadowRoot.host.setAttribute('data-rcu-shadow-patched', 'true');
        }
      } catch (_) {
        // Ignore restricted host attributes
      }

      let adopted = false;
      if (sharedSheet) {
        try {
          const existing = shadowRoot.adoptedStyleSheets || [];
          if (!existing.includes(sharedSheet)) {
            shadowRoot.adoptedStyleSheets = [...existing, sharedSheet];
          }
          adopted = true;
        } catch (_) {
          adopted = false;
        }
      }

      if (!adopted && doc && typeof doc.createElement === 'function') {
        try {
          const alreadyHasFallback = typeof shadowRoot.querySelector === 'function'
            && Boolean(shadowRoot.querySelector('style[data-rcu-shadow="true"]'));
          if (!alreadyHasFallback) {
            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-rcu-shadow', 'true');
            styleEl.textContent = currentCss;
            if (typeof shadowRoot.appendChild === 'function') {
              shadowRoot.appendChild(styleEl);
              fallbackStyles.push(typeof WeakRef === 'function' ? new WeakRef(styleEl) : styleEl);
            }
          }
        } catch (_) {
          // Ignore shadow DOM injection failures on restricted/reparented nodes
        }
      }

      if (typeof onShadowAttached === 'function') {
        runIsolated('shadowAttachCallback', () => onShadowAttached(shadowRoot));
      }
      return true;
    }

    function scanTree(root, visited = new Set()) {
      if (!root || visited.has(root) || typeof root.querySelectorAll !== 'function') {
        return;
      }
      visited.add(root);
      try {
        if (root.shadowRoot) {
          attach(root.shadowRoot);
          scanTree(root.shadowRoot, visited);
        }
        const elements = root.querySelectorAll('*');
        for (let i = 0; i < elements.length; i += 1) {
          const el = elements[i];
          if (el && el.shadowRoot) {
            attach(el.shadowRoot);
            scanTree(el.shadowRoot, visited);
          }
        }
      } catch (_) {
        // Guard against DOM errors while elements move between Light/Shadow DOM
      }
    }

    return { update, attach, scanTree };
  }

  const ATTRIBUTE_MAP = [
    ['centeredLayout', 'data-rcu-centered-layout'],
    ['dimCommentActions', 'data-rcu-dim-actions'],
    ['enhanceThreadLines', 'data-rcu-thread-lines'],
    ['highContrastText', 'data-rcu-high-contrast'],
    ['threadSpacing', 'data-rcu-thread-spacing'],
    ['hidePromotedAds', 'data-rcu-hide-ads'],
    ['hideVoteCounts', 'data-rcu-hide-votes'],
    ['hideAvatars', 'data-rcu-hide-avatars'],
    ['scalePostTitles', 'data-rcu-scale-titles'],
  ];

  /**
   * Synchronizes extension state attributes, rcu-post-page class, and typography/theme CSS variables onto <html>.
   * @param {Element | null} rootEl
   * @param {Record<string, boolean | number | string>} settings
   * @param {boolean} isActive
   * @param {'dark' | 'light'} theme
   * @param {boolean} [isFeedSidebarCollapsed]
   */
  const NATIVE_FONT_TOKEN_KEYS = Object.freeze([
    '--font-sans',
    '--font-display',
    '--font-text',
    '--font-body',
    '--font-reddit-sans',
    '--shreddit-font-family',
    '--font-mono',
    '--font-monospace',
  ]);

  function applyGlobalFontTokens(targetEl, fontFamily, fontPreset) {
    if (!targetEl || !targetEl.style || typeof targetEl.style.setProperty !== 'function') {
      return;
    }
    if (fontFamily) {
      targetEl.style.setProperty('--rcu-font-family', fontFamily);
      targetEl.style.setProperty('--font-sans', fontFamily);
      targetEl.style.setProperty('--font-display', fontFamily);
      targetEl.style.setProperty('--font-text', fontFamily);
      targetEl.style.setProperty('--font-body', fontFamily);
      targetEl.style.setProperty('--font-reddit-sans', fontFamily);
      targetEl.style.setProperty('--shreddit-font-family', fontFamily);
      if (fontPreset === 'mono') {
        targetEl.style.setProperty('--font-mono', fontFamily);
        targetEl.style.setProperty('--font-monospace', fontFamily);
      } else if (typeof targetEl.style.removeProperty === 'function') {
        targetEl.style.removeProperty('--font-mono');
        targetEl.style.removeProperty('--font-monospace');
      }
    } else if (typeof targetEl.style.removeProperty === 'function') {
      targetEl.style.removeProperty('--rcu-font-family');
      for (let i = 0; i < NATIVE_FONT_TOKEN_KEYS.length; i += 1) {
        targetEl.style.removeProperty(NATIVE_FONT_TOKEN_KEYS[i]);
      }
    }
  }

  function applyNativeThemeTokens(targetEl, tokens) {
    if (!targetEl || !targetEl.style || typeof targetEl.style.setProperty !== 'function') {
      return;
    }
    if (tokens) {
      for (const [tokenKey, tokenVal] of Object.entries(tokens)) {
        targetEl.style.setProperty(tokenKey, tokenVal);
      }
    } else if (typeof targetEl.style.removeProperty === 'function') {
      for (let i = 0; i < NATIVE_THEME_TOKEN_KEYS.length; i += 1) {
        targetEl.style.removeProperty(NATIVE_THEME_TOKEN_KEYS[i]);
      }
    }
  }

  function setRootClass(rootEl, className, enabled) {
    if (!rootEl || !rootEl.classList) return;
    if (typeof rootEl.classList.toggle === 'function') {
      rootEl.classList.toggle(className, Boolean(enabled));
    } else if (enabled && typeof rootEl.classList.add === 'function') {
      rootEl.classList.add(className);
    } else if (!enabled && typeof rootEl.classList.remove === 'function') {
      rootEl.classList.remove(className);
    }
  }

  /**
   * Synchronizes extension state attributes, route classes, and typography/theme CSS variables onto <html>.
   * Applies native Reddit CSS tokens directly on :root for token-first theming.
   * @param {Element | null} rootEl
   * @param {Record<string, boolean | number | string>} settings
   * @param {boolean} isActive
   * @param {'dark' | 'light'} theme
   * @param {boolean} [isFeedSidebarCollapsed]
   * @param {boolean} [isFeedSidebarExpanded]
   * @param {boolean} [showFeedToggle]
   * @param {boolean} [hideRightSidebar]
   */
  function syncHtmlAttributes(
    rootEl,
    settings,
    isActive,
    theme,
    isFeedSidebarCollapsed = false,
    isFeedSidebarExpanded = false,
    showFeedToggle = false,
    hideRightSidebar
  ) {
    if (!rootEl) return;
    const isEnabled = Boolean(settings && settings.enabled);
    const resolvedHideRightSidebar = typeof hideRightSidebar === 'boolean'
      ? hideRightSidebar
      : Boolean(isEnabled && !isFeedSidebarExpanded && ((isActive && settings.centeredLayout) || isFeedSidebarCollapsed));

    rootEl.setAttribute('data-rcu-enabled', isEnabled ? 'true' : 'false');
    rootEl.setAttribute('data-rcu-active', isActive ? 'true' : 'false');
    rootEl.setAttribute('data-rcu-theme', theme === 'dark' ? 'dark' : 'light');

    setRootClass(rootEl, 'rcu-enabled', isEnabled);
    setRootClass(rootEl, 'rcu-hide-right-sidebar', resolvedHideRightSidebar);
    setRootClass(rootEl, 'rcu-post-page', isActive);

    if (resolvedHideRightSidebar) {
      rootEl.setAttribute('data-rcu-hide-right-sidebar', 'true');
    } else {
      rootEl.removeAttribute('data-rcu-hide-right-sidebar');
    }

    if (isFeedSidebarCollapsed) {
      rootEl.setAttribute('data-rcu-feed-sidebar', 'collapsed');
    } else if (isFeedSidebarExpanded) {
      rootEl.setAttribute('data-rcu-feed-sidebar', 'expanded');
    } else {
      rootEl.removeAttribute('data-rcu-feed-sidebar');
    }

    if (showFeedToggle && (isFeedSidebarCollapsed || isFeedSidebarExpanded)) {
      rootEl.setAttribute('data-rcu-feed-toggle', 'true');
    } else {
      rootEl.removeAttribute('data-rcu-feed-toggle');
    }

    const readingTheme = ENABLE_THEMES_PHASE_2 && VALID_READING_THEMES.has(settings.readingTheme)
      ? settings.readingTheme
      : 'default';
    const fontFamily = resolveFontFamily(settings);
    const applyGlobalFont = Boolean(settings.enabled && fontFamily);
    const palette = resolveThemePalette(settings, theme);
    const nativeTokens = ENABLE_THEMES_PHASE_2 && isActive ? resolveNativeThemeTokens(settings, theme, false) : null;
    const applyCustomThemeVars = ENABLE_THEMES_PHASE_2 && isActive && readingTheme !== 'default';
    const hasLayoutWidth = Boolean(isActive || isFeedSidebarCollapsed || isFeedSidebarExpanded);

    if (applyGlobalFont) {
      rootEl.setAttribute('data-rcu-custom-font', 'true');
    } else {
      rootEl.removeAttribute('data-rcu-custom-font');
    }

    if (isActive) {
      rootEl.setAttribute('data-rcu-reading-theme', readingTheme);
    } else {
      rootEl.removeAttribute('data-rcu-reading-theme');
    }

    for (const [settingKey, attrName] of ATTRIBUTE_MAP) {
      if (isActive && settings[settingKey]) {
        rootEl.setAttribute(attrName, 'true');
      } else {
        rootEl.removeAttribute(attrName);
      }
    }

    if (rootEl.style && typeof rootEl.style.setProperty === 'function') {
      if (hasLayoutWidth) {
        const width = typeof settings.readingWidth === 'number' ? settings.readingWidth : DEFAULT_SETTINGS.readingWidth;
        rootEl.style.setProperty('--rcu-width', `${width}px`);
        rootEl.style.setProperty('--rcu-reading-width', `${width}px`);
      } else if (typeof rootEl.style.removeProperty === 'function') {
        rootEl.style.removeProperty('--rcu-width');
        rootEl.style.removeProperty('--rcu-reading-width');
      }

      applyGlobalFontTokens(rootEl, applyGlobalFont ? fontFamily : '', settings.fontFamilyPreset);

      if (isActive) {
        const size = typeof settings.fontSize === 'number' ? settings.fontSize : DEFAULT_SETTINGS.fontSize;
        const height = typeof settings.lineHeight === 'number' ? settings.lineHeight : DEFAULT_SETTINGS.lineHeight;
        rootEl.style.setProperty('--rcu-font-size', `${size}px`);
        rootEl.style.setProperty('--rcu-line-height', `${height}`);
        if (applyCustomThemeVars && palette.bg) rootEl.style.setProperty('--rcu-bg', palette.bg);
        else if (typeof rootEl.style.removeProperty === 'function') rootEl.style.removeProperty('--rcu-bg');

        if (applyCustomThemeVars && palette.surface) rootEl.style.setProperty('--rcu-surface', palette.surface);
        else if (typeof rootEl.style.removeProperty === 'function') rootEl.style.removeProperty('--rcu-surface');

        if (applyCustomThemeVars) {
          rootEl.style.setProperty('--rcu-text', palette.text);
          rootEl.style.setProperty('--rcu-accent', palette.accent);
        } else if (typeof rootEl.style.removeProperty === 'function') {
          rootEl.style.removeProperty('--rcu-text');
          rootEl.style.removeProperty('--rcu-accent');
        }
      } else if (typeof rootEl.style.removeProperty === 'function') {
        rootEl.style.removeProperty('--rcu-font-size');
        rootEl.style.removeProperty('--rcu-line-height');
        rootEl.style.removeProperty('--rcu-bg');
        rootEl.style.removeProperty('--rcu-surface');
        rootEl.style.removeProperty('--rcu-text');
        rootEl.style.removeProperty('--rcu-accent');
      }

      applyNativeThemeTokens(rootEl, nativeTokens);
    }
  }

  /**
   * True only for Reddit's logged-out "Join the most real place" panel in the left rail:
   * it contains sign-in flow elements and no navigation. A logged-in nav sidebar never matches.
   * @param {Element | null} rail
   * @returns {boolean}
   */
  function isSignupRail(rail) {
    if (!rail || typeof rail.querySelector !== 'function') return false;
    if (rail.querySelector('nav, left-nav-top-section, [aria-label*="navigation" i]')) return false;
    return Boolean(rail.querySelector('auth-flow-sso-buttons, auth-flow-link, auth-flow-modal'));
  }

  /**
   * Collapse state for the logged-out sign-up banner. Only Reddit's "Join Reddit"
   * panel qualifies (never a logged-in nav sidebar); null means leave it untouched.
   * @param {Record<string, unknown> | null} settings
   * @param {boolean} railIsSignup
   * @returns {'collapsed' | 'expanded' | null}
   */
  function resolveSignupRailState(settings, railIsSignup) {
    if (!settings || !settings.enabled || !settings.collapsibleSignupRail || !railIsSignup) return null;
    return settings.signupRailCollapsed ? 'collapsed' : 'expanded';
  }

  /** Page-owned state the popup never edits; a popup live update must not reset it. */
  const PAGE_OWNED_SETTINGS = Object.freeze(['signupRailCollapsed', 'feedRightSidebarCollapsed']);

  /**
   * Merges a popup live-settings snapshot over current settings, keeping page-owned
   * keys (remembered sidebar/banner state) when the snapshot does not include them.
   * @param {Record<string, unknown>} current
   * @param {Record<string, unknown>} incoming
   */
  function mergeLiveSettings(current, incoming) {
    const merged = { ...incoming };
    for (const key of PAGE_OWNED_SETTINGS) {
      if (!(key in merged) && current && key in current) merged[key] = current[key];
    }
    return normalizeSettings(merged);
  }

  function isElementVisible(el) {
    return hasVisibleLayout(el, true);
  }

  /**
   * Searches light DOM and header/nav shadow roots for a visible left-sidebar toggle button.
   * @param {ParentNode} root
   * @returns {Element | null}
   */
  function findSidebarToggleButton(root) {
    if (!root) return null;
    const direct = findFirstVisible('leftSidebarToggle', root, isElementVisible);
    if (direct) return direct;

    const headerHosts = queryAll('navShadowHosts', root);
    for (let i = 0; i < headerHosts.length; i += 1) {
      const sr = headerHosts[i] && headerHosts[i].shadowRoot;
      if (sr) {
        const nested = findSidebarToggleButton(sr);
        if (nested) return nested;
      }
    }
    return null;
  }

  /**
   * Ensures auto-collapsing the left sidebar runs at most once per post URL visit.
   */
  function createSidebarAutoCollapser() {
    let collapsedPath = null;

    function resetForPath(pathname) {
      if (collapsedPath !== pathname) {
        collapsedPath = null;
      }
    }

    function maybeCollapse(pathname, doc) {
      if (!pathname || collapsedPath === pathname || !doc) {
        return false;
      }
      const toggleBtn = findSidebarToggleButton(doc);
      if (!toggleBtn) {
        return false;
      }
      const expanded = toggleBtn.getAttribute('aria-expanded');
      if (expanded === 'true' && typeof toggleBtn.click === 'function') {
        toggleBtn.click();
        collapsedPath = pathname;
        return true;
      }
      if (expanded === 'false') {
        const rail = queryFirst('leftSidebarRail', doc);
        if (!rail || !isElementVisible(rail)) {
          collapsedPath = pathname;
        }
      }
      return false;
    }

    return { maybeCollapse, resetForPath };
  }

  /**
   * Tags only the first top-level comment for spacing dividers.
   * OP comments are intentionally not marked/styled (the Next OP header button
   * matches OP authors on demand via getOpComments instead); any legacy
   * `data-rcu-op` attribute from older versions is stripped.
   * @param {ParentNode} root
   */
  function markFirstTopCommentInRoot(root) {
    const comments = queryAll('comments', root);
    if (comments.length === 0) return;
    let firstTopMarked = false;
    for (let i = 0; i < comments.length; i += 1) {
      const comment = comments[i];
      if (!comment || typeof comment.getAttribute !== 'function') continue;
      if (typeof comment.hasAttribute === 'function' && comment.hasAttribute('data-rcu-op')) {
        comment.removeAttribute('data-rcu-op');
      }

      if (comment.getAttribute('depth') === '0') {
        if (!firstTopMarked) {
          firstTopMarked = true;
          if (comment.getAttribute('data-rcu-first-top') !== 'true') {
            comment.setAttribute('data-rcu-first-top', 'true');
          }
        } else if (typeof comment.hasAttribute === 'function' && comment.hasAttribute('data-rcu-first-top')) {
          comment.removeAttribute('data-rcu-first-top');
        }
      }
    }
  }

  const AUTOMOD_LINK_REGEX = /\/u(?:ser)?\/automoderator(?:\/|$|\?)/i;

  /**
   * Determines whether a comment is a pinned or top-level AutoModerator comment.
   * @param {Element | null} comment
   * @returns {boolean}
   */
  function isAutoModeratorComment(comment) {
    if (!comment || typeof comment.getAttribute !== 'function') return false;
    const depth = comment.getAttribute('depth');
    const isTopOrPinned = depth === '0'
      || depth === null
      || (typeof comment.hasAttribute === 'function'
        && (comment.hasAttribute('is-sticky') || comment.hasAttribute('pinned') || comment.hasAttribute('stickied')));
    if (!isTopOrPinned) return false;

    const authorAttr = comment.getAttribute('author');
    if (typeof authorAttr === 'string' && authorAttr.trim().toLowerCase() === 'automoderator') {
      return true;
    }

    const links = queryAll('authorLinks', comment);
    for (let i = 0; i < links.length; i += 1) {
      const link = links[i];
      const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') : '';
      if (typeof href === 'string' && AUTOMOD_LINK_REGEX.test(href)) {
        let owner = comment;
        if (typeof link.closest === 'function') {
          try {
            owner = link.closest(SELECTORS.comments.join(', '));
          } catch (_) {
            owner = comment;
          }
        }
        if (!owner || owner === comment) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Collapses pinned/top-level AutoModerator comments once per page load without
   * overriding manual expansion afterward.
   */
  function createAutoModCollapser() {
    let activePath = null;
    let handledElements = new WeakSet();
    let handledIds = new Set();

    function resetForPath(pathname) {
      if (activePath !== pathname) {
        activePath = pathname;
        handledElements = new WeakSet();
        handledIds = new Set();
      }
    }

    function getCommentKey(comment) {
      return typeof comment.getAttribute === 'function'
        ? (comment.getAttribute('thingid') || comment.getAttribute('id') || null)
        : null;
    }

    function isAlreadyHandled(comment) {
      if (handledElements.has(comment)) return true;
      const key = getCommentKey(comment);
      return Boolean(key && handledIds.has(key));
    }

    function markHandled(comment) {
      handledElements.add(comment);
      const key = getCommentKey(comment);
      if (key) handledIds.add(key);
    }

    function isCommentCollapsed(comment) {
      if (typeof comment.hasAttribute === 'function' && comment.hasAttribute('collapsed')) {
        return true;
      }
      const sr = comment.shadowRoot;
      if (sr) {
        const details = queryFirst('commentDetails', sr);
        if (details && typeof details.hasAttribute === 'function' && !details.hasAttribute('open')) {
          return true;
        }
      }
      return false;
    }

    function triggerNativeCollapse(comment) {
      const sr = comment.shadowRoot;
      if (!sr) return false;
      const buttons = queryAll('commentCollapseButtons', sr);
      for (let i = 0; i < buttons.length; i += 1) {
        const btn = buttons[i];
        if (btn && typeof btn.click === 'function') {
          btn.click();
          return true;
        }
      }
      const details = queryFirst('commentDetails', sr);
      if (details && typeof details.removeAttribute === 'function') {
        details.removeAttribute('open');
        if (typeof comment.setAttribute === 'function') {
          comment.setAttribute('collapsed', '');
        }
        return true;
      }
      return false;
    }

    function maybeCollapseInRoot(pathname, root) {
      if (!pathname || !root) return 0;
      resetForPath(pathname);

      let collapsedCount = 0;
      const comments = queryAll('comments', root);
      for (let i = 0; i < comments.length; i += 1) {
        const comment = comments[i];
        if (!isAutoModeratorComment(comment) || isAlreadyHandled(comment)) {
          continue;
        }
        if (isCommentCollapsed(comment)) {
          markHandled(comment);
          continue;
        }
        if (triggerNativeCollapse(comment)) {
          markHandled(comment);
          collapsedCount += 1;
        }
      }
      return collapsedCount;
    }

    return { maybeCollapseInRoot, resetForPath };
  }

  /**
   * Marks or unmarks promoted/ad units in a DOM subtree so CSS hides them cleanly.
   * @param {ParentNode} root
   * @param {boolean} enabled
   */
  function hidePromotedUnitsInRoot(root, enabled) {
    if (!root) return;

    if (!enabled) {
      const hidden = queryAll('promotedHidden', root);
      for (let i = 0; i < hidden.length; i += 1) {
        if (typeof hidden[i].removeAttribute === 'function') {
          hidden[i].removeAttribute('data-rcu-promoted-hidden');
        }
      }
      return;
    }

    const directUnits = queryAll('promotedUnits', root);
    for (let i = 0; i < directUnits.length; i += 1) {
      const unit = directUnits[i];
      if (unit && typeof unit.getAttribute === 'function' && unit.getAttribute('data-rcu-promoted-hidden') !== 'true') {
        unit.setAttribute('data-rcu-promoted-hidden', 'true');
      }
    }

    const comments = queryAll('comments', root);
    for (let i = 0; i < comments.length; i += 1) {
      const comment = comments[i];
      if (!comment) continue;
      const hasAdMarker = Boolean(queryFirst('promotedMarkers', comment));
      if (hasAdMarker && typeof comment.getAttribute === 'function' && comment.getAttribute('data-rcu-promoted-hidden') !== 'true') {
        comment.setAttribute('data-rcu-promoted-hidden', 'true');
      }
    }
  }

  /**
   * Collects visible OP comments in document order (used by the Next OP header button).
   * @param {ParentNode} root
   * @param {string | null} postAuthor
   * @returns {Element[]}
   */
  function getOpComments(root, postAuthor) {
    if (!root || !postAuthor) {
      return [];
    }
    const comments = queryAll('comments', root);
    const out = [];
    for (let i = 0; i < comments.length; i += 1) {
      const comment = comments[i];
      if (comment && typeof comment.getAttribute === 'function' && isCommentByOp(postAuthor, comment.getAttribute('author')) && isElementVisible(comment)) {
        out.push(comment);
      }
    }
    return out;
  }

  /**
   * Computes next OP comment target index (0-based) and next button display number (1-based).
   * @param {number} lastIndex
   * @param {number} total
   * @returns {{ targetIndex: number, nextButtonNumber: number, total: number }}
   */
  function computeNextOpJumpState(lastIndex, total) {
    if (typeof total !== 'number' || total <= 0) {
      return { targetIndex: -1, nextButtonNumber: 0, total: 0 };
    }
    const safeLast = typeof lastIndex === 'number' && lastIndex >= 0 && lastIndex < total ? lastIndex : -1;
    const targetIndex = (safeLast + 1) % total;
    return { targetIndex, nextButtonNumber: targetIndex + 1, total };
  }

  const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

  /**
   * Checks composedPath() (crossing Shadow DOM) to avoid firing shortcuts while typing.
   * @param {{ composedPath?: () => unknown[], target?: unknown }} event
   * @returns {boolean}
   */
  function isEditableEvent(event) {
    if (!event) return false;
    const path = typeof event.composedPath === 'function'
      ? event.composedPath()
      : (event.target ? [event.target] : []);

    for (let i = 0; i < path.length; i += 1) {
      const node = path[i];
      if (!node || typeof node !== 'object') continue;
      const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
      if (EDITABLE_TAGS.has(tag)) return true;
      if (node.isContentEditable === true) return true;
      if (typeof node.getAttribute === 'function') {
        const ce = node.getAttribute('contenteditable');
        const role = node.getAttribute('role');
        if (ce === '' || ce === 'true' || ce === 'plaintext-only' || role === 'textbox') {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Finds the target comment/post index for M (+1, down) or J (-1, up) navigation.
   * Uses lastIndex when active so short bottom-of-page comments still advance cleanly.
   * @param {number[]} topOffsets
   * @param {number} clearance
   * @param {1 | -1} direction
   * @param {number} [lastIndex]
   * @returns {number}
   */
  function computeNextCommentIndex(topOffsets, clearance, direction, lastIndex = -1) {
    if (!Array.isArray(topOffsets) || topOffsets.length === 0) {
      return -1;
    }
    if (typeof lastIndex === 'number' && lastIndex >= 0 && lastIndex < topOffsets.length) {
      return Math.max(0, Math.min(topOffsets.length - 1, lastIndex + direction));
    }

    const tolerance = 14;
    if (direction === 1) {
      for (let i = 0; i < topOffsets.length; i += 1) {
        if (topOffsets[i] > clearance + tolerance) {
          return i;
        }
      }
      return topOffsets.length - 1;
    }

    for (let i = topOffsets.length - 1; i >= 0; i -= 1) {
      if (topOffsets[i] < clearance - tolerance) {
        return i;
      }
    }
    return 0;
  }

  /**
   * Decides which keyboard shortcut action (if any) a keydown should trigger.
   * U/I = next/previous (comments in a post, posts in a feed), O = open the focused feed post,
   * Y = back from a post page. Returns null whenever the key must be left alone: typing,
   * modifiers, IME composition, open dialogs, already-handled events, extension/feature
   * disabled, wrong page, or a held (auto-repeating) O/Y.
   * @param {{ key?: string, onPost: boolean, onFeed: boolean, enabled: boolean, keyboardNav: boolean,
   *   repeat: boolean, modifier: boolean, composing: boolean, editable: boolean,
   *   defaultPrevented: boolean, dialogOpen: boolean, hasFocusedPost: boolean }} ctx
   * @returns {'prev' | 'next' | 'open' | 'back' | null}
   */
  function resolveShortcutAction(ctx) {
    if (!ctx || typeof ctx.key !== 'string') return null;
    const key = ctx.key.toLowerCase();
    if (!SHORTCUT_KEYS.includes(key)) return null;
    if (!ctx.enabled || !ctx.keyboardNav || ctx.modifier || ctx.composing || ctx.editable
      || ctx.defaultPrevented || ctx.dialogOpen) {
      return null;
    }
    if (key in NAV_KEY_DIRECTIONS) {
      if (!ctx.onPost && !ctx.onFeed) return null;
      return NAV_KEY_DIRECTIONS[key] === 1 ? 'next' : 'prev';
    }
    if (ctx.repeat) return null;
    if (key === 'o') return ctx.onFeed && !ctx.onPost && ctx.hasFocusedPost ? 'open' : null;
    return ctx.onPost ? 'back' : null; // y
  }

  /**
   * Where H should go from a post page: browser history when the user arrived via in-app
   * navigation, otherwise the post's subreddit (so H never leaves Reddit on a direct visit).
   * @param {string} pathname
   * @param {boolean} hasInAppHistory
   * @returns {{ type: 'history' } | { type: 'url', url: string }}
   */
  function resolveBackTarget(pathname, hasInAppHistory) {
    if (hasInAppHistory) return { type: 'history' };
    const match = typeof pathname === 'string' ? pathname.match(/^\/r\/([^/]+)\//) : null;
    return { type: 'url', url: match ? `/r/${match[1]}/` : '/' };
  }

  // Post-hydration scroll-jump guard: after opening a post, Reddit's late hydration can snap
  // the page back up while the user is already scrolling down (e.g. a late scroll reset, or a
  // momentarily shortened document clamping scrollY). For a short window we undo such jumps.
  const SCROLL_GUARD_WINDOW_MS = 3500;
  const SCROLL_GUARD_INTENT_MS = 400; // scroll events this soon after input are the user's own
  const SCROLL_GUARD_UP_INTENT_MS = 700; // upward input this recent makes an upward move legit
  const SCROLL_GUARD_MIN_JUMP_PX = 100;

  /**
   * Classifies a scroll event while the post-hydration guard may be armed.
   * @param {{ now: number, armedUntil: number, scrollY: number, lastUserY: number | null,
   *   lastIntentAt: number, lastUpIntentAt: number, lastHeight?: number,
   *   scrollHeight?: number, viewportHeight?: number }} s
   * @returns {'track' | 'restore' | null} track = record as the user's position,
   *   restore = an unexplained upward jump to undo, null = ignore.
   */
  function resolveScrollGuardAction(s) {
    if (!s || !s.armedUntil || s.now > s.armedUntil) return null;
    if (s.now - s.lastUpIntentAt <= SCROLL_GUARD_UP_INTENT_MS) return 'track';
    const jump = typeof s.lastUserY === 'number' ? s.lastUserY - s.scrollY : 0;
    if (jump > SCROLL_GUARD_MIN_JUMP_PX) {
      // Browser scroll anchoring: content above the viewport shrank and the browser moved
      // scrollY up by the same amount so what's on screen stays put. Not a jump; keep it.
      // (At the very bottom the same numbers mean the page got too short and clamped scrollY.)
      const heightDrop = Number(s.lastHeight) - Number(s.scrollHeight);
      const atBottom = s.scrollY >= Number(s.scrollHeight) - Number(s.viewportHeight) - 2;
      if (Number.isFinite(heightDrop) && !atBottom && Math.abs(heightDrop - jump) <= 4) {
        return 'track';
      }
      return 'restore';
    }
    return s.now - s.lastIntentAt <= SCROLL_GUARD_INTENT_MS ? 'track' : null;
  }

  /**
   * Maps a keydown to scroll intent: 'up', 'down', or null for keys that don't scroll.
   * @param {{ key: string, shiftKey?: boolean }} e
   * @returns {'up' | 'down' | null}
   */
  function resolveScrollKeyIntent(e) {
    if (!e || typeof e.key !== 'string') return null;
    if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') return 'up';
    if (e.key === ' ' || e.key === 'Spacebar') return e.shiftKey ? 'up' : 'down';
    if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'End') return 'down';
    return null;
  }

  /**
   * Executes an array of [featureName, fn] pairs inside isolated error boundaries.
   * @param {Array<[string, () => unknown]>} steps
   */
  function executeIsolatedSteps(steps) {
    if (!Array.isArray(steps)) return;
    for (let i = 0; i < steps.length; i += 1) {
      const entry = steps[i];
      if (!entry || typeof entry[1] !== 'function') continue;
      runIsolated(String(entry[0] || 'feature'), entry[1]);
    }
  }

  /**
   * Watches SPA URL transitions via pushState, replaceState, popstate, and navigation API.
   * @param {Window | null} win
   * @param {() => void} onRouteChange
   * @returns {() => void}
   */
  function installUrlChangeWatcher(win, onRouteChange) {
    if (!win || typeof onRouteChange !== 'function') {
      return () => {};
    }
    const notify = () => runIsolated('urlChange', onRouteChange);
    const hist = win.history;
    let origPush = null;
    let origReplace = null;

    if (hist && typeof hist.pushState === 'function' && !hist.pushState.__rcuWrapped) {
      origPush = hist.pushState;
      try {
        const wrappedPush = function rcuPushState(...args) {
          const result = origPush.apply(this, args);
          notify();
          return result;
        };
        wrappedPush.__rcuWrapped = true;
        hist.pushState = wrappedPush;
      } catch (_) {
        origPush = null;
      }
    }

    if (hist && typeof hist.replaceState === 'function' && !hist.replaceState.__rcuWrapped) {
      origReplace = hist.replaceState;
      try {
        const wrappedReplace = function rcuReplaceState(...args) {
          const result = origReplace.apply(this, args);
          notify();
          return result;
        };
        wrappedReplace.__rcuWrapped = true;
        hist.replaceState = wrappedReplace;
      } catch (_) {
        origReplace = null;
      }
    }

    if (typeof win.addEventListener === 'function') {
      win.addEventListener('popstate', notify);
    }
    const hasNavApi = Boolean(win.navigation && typeof win.navigation.addEventListener === 'function');
    if (hasNavApi) {
      win.navigation.addEventListener('navigatesuccess', notify);
    }

    return function disposeUrlWatcher() {
      if (origPush && hist) {
        try {
          hist.pushState = origPush;
        } catch (_) {}
      }
      if (origReplace && hist) {
        try {
          hist.replaceState = origReplace;
        } catch (_) {}
      }
      if (typeof win.removeEventListener === 'function') {
        win.removeEventListener('popstate', notify);
      }
      if (hasNavApi && typeof win.navigation.removeEventListener === 'function') {
        win.navigation.removeEventListener('navigatesuccess', notify);
      }
    };
  }

  function bootstrap() {
    let settings = { ...DEFAULT_SETTINGS };
    let currentPath = location.pathname;
    let theme = 'light';
    let postObserver = null;
    let observedTitleEl = null;
    let observedNavHeight = null;
    let titlePassed = false;
    let stickyHeaderEl = null;
    let feedSidebarToggleEl = null;
    let signupRailToggleEl = null;
    let rafScanPending = false;
    let needsFullScan = true;
    let lastPostActive = false;
    let lastRouteKind = 'init';
    // True once Reddit's SPA has changed route in this tab, so history.back() stays on Reddit.
    let hasInAppHistory = false;
    let lastFeedSidebarCollapsed = false;
    let lastFeedSidebarExpanded = false;
    let lastHideRightSidebar = false;
    let postExitGuardTimer = null;
    let postExitGuardStartedAt = 0;
    let kbdFocusTimer = null;
    let kbdFocusedEl = null;
    let lastNavigatedComment = null;
    let lastOpComment = null;

    const observedShadowRoots = new WeakSet();
    const pendingMutationRoots = new Set();
    const sidebarCollapser = createSidebarAutoCollapser();
    const autoModCollapser = createAutoModCollapser();

    function isPostActive() {
      return Boolean(settings.enabled && isPostPage(currentPath) && isPostDomReady(document));
    }

    const scrollGuard = (() => {
      let waitingUntil = 0; // route opened a post; waiting for it to render at the top
      let armedUntil = 0;
      let lastUserY = null;
      let lastHeight = 0;
      let lastIntentAt = -Infinity;
      let lastUpIntentAt = -Infinity;
      let restoreTarget = null;
      let rafId = 0;

      function disarm() {
        waitingUntil = 0;
        armedUntil = 0;
        lastUserY = null;
        restoreTarget = null;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
      }

      // Each frame: arm once the post has rendered and Reddit's own route reset put us at the
      // top (so scrolling the old feed mid-transition is never "restored" into the post), then
      // keep retrying a restore the document was too short to honor yet.
      function tick() {
        rafId = 0;
        const now = performance.now();
        if (!armedUntil) {
          if (now > waitingUntil) return disarm();
          if (isPostActive() && window.scrollY <= 50) {
            armedUntil = now + SCROLL_GUARD_WINDOW_MS;
            lastUserY = window.scrollY;
            lastHeight = document.documentElement.scrollHeight;
          }
        } else if (now > armedUntil) {
          return disarm();
        } else if (restoreTarget !== null) {
          if (window.scrollY >= restoreTarget - SCROLL_GUARD_MIN_JUMP_PX) {
            restoreTarget = null;
          } else {
            window.scrollTo({ top: restoreTarget, behavior: 'instant' });
          }
        } else if (Math.abs(window.scrollY - lastUserY) < 1) {
          // Keep the height current while scrollY is where the user left it, so a following
          // scroll event can recognize scroll anchoring. If scrollY already moved (an
          // anchoring/jump not yet reported), keep the older height for that comparison.
          lastHeight = document.documentElement.scrollHeight;
        }
        rafId = requestAnimationFrame(tick);
      }

      function startForRoute() {
        disarm();
        if (!settings.enabled || !isPostPage(currentPath)) return;
        waitingUntil = performance.now() + 8000;
        rafId = requestAnimationFrame(tick);
      }

      function noteIntent(up) {
        const now = performance.now();
        lastIntentAt = now;
        if (up) lastUpIntentAt = now;
        restoreTarget = null; // the user is steering again
      }

      function onScroll() {
        if (!armedUntil) return;
        const y = window.scrollY;
        const scrollHeight = document.documentElement.scrollHeight;
        const action = resolveScrollGuardAction({
          now: performance.now(), armedUntil, scrollY: y, lastUserY, lastIntentAt, lastUpIntentAt,
          lastHeight, scrollHeight, viewportHeight: window.innerHeight,
        });
        if (action === 'track') {
          lastUserY = y;
          lastHeight = scrollHeight;
        } else if (action === 'restore') {
          restoreTarget = lastUserY;
          window.scrollTo({ top: lastUserY, behavior: 'instant' });
        }
      }

      let touchY = null;
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('wheel', (e) => noteIntent(e.deltaY < 0), { passive: true, capture: true });
      window.addEventListener('touchstart', (e) => {
        touchY = e.touches && e.touches[0] ? e.touches[0].clientY : null;
        noteIntent(false);
      }, { passive: true, capture: true });
      window.addEventListener('touchmove', (e) => {
        const y = e.touches && e.touches[0] ? e.touches[0].clientY : null;
        noteIntent(y !== null && touchY !== null && y > touchY); // finger down = page up
        touchY = y;
      }, { passive: true, capture: true });
      window.addEventListener('keydown', (e) => {
        const dir = resolveScrollKeyIntent(e);
        if (dir) noteIntent(dir === 'up');
      }, true);
      // Clicks and scrollbar drags may legitimately move the page up (links, "more replies").
      window.addEventListener('pointerdown', () => noteIntent(true), { passive: true, capture: true });

      return { startForRoute, disarm };
    })();

    function getNavHeight() {
      return measureTopHeaderHeight(document);
    }

    function updateNavHeightVar() {
      const navHeight = getNavHeight();
      document.documentElement.style.setProperty('--rcu-nav-height', `${navHeight}px`);
      if (stickyHeaderEl) {
        stickyHeaderEl.style.top = `${navHeight}px`;
        const metrics = findTopHeaderMetrics(document);
        const computedZ = metrics?.el && window.getComputedStyle
          ? Number.parseInt(window.getComputedStyle(metrics.el).zIndex, 10)
          : NaN;
        if (Number.isFinite(computedZ) && computedZ >= 4) {
          stickyHeaderEl.style.zIndex = String(computedZ - 1);
        } else {
          stickyHeaderEl.style.removeProperty('z-index');
        }
      }
      return navHeight;
    }

    function getScrollClearance() {
      const stickyExtra = settings.stickyHeader ? 38 : 0;
      return getNavHeight() + stickyExtra + 12;
    }

    function clearKbdFocus() {
      if (kbdFocusedEl) kbdFocusedEl.removeAttribute('data-rcu-kbd-focus');
      kbdFocusedEl = null;
      if (kbdFocusTimer) {
        clearTimeout(kbdFocusTimer);
        kbdFocusTimer = null;
      }
    }

    function scrollToCommentWithHighlight(target) {
      if (!target) return;
      // Always align the target's top just below the nav + sticky header, so every
      // press visibly moves (block:'nearest' did nothing when the target was on screen).
      const clearance = getScrollClearance();
      scrollGuard.disarm(); // our own navigation scroll, never "restore" it
      const targetTop = window.scrollY + target.getBoundingClientRect().top - clearance;
      window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });

      clearKbdFocus();
      target.setAttribute('data-rcu-kbd-focus', 'true');
      kbdFocusedEl = target;
      kbdFocusTimer = setTimeout(() => {
        target.removeAttribute('data-rcu-kbd-focus');
        if (kbdFocusedEl === target) kbdFocusedEl = null;
      }, 900);
    }

    function handleKbdFocusClick(event) {
      if (!kbdFocusedEl) return;
      const path = event && typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (path.includes(kbdFocusedEl)) return;
      const t = event && event.target;
      if (t && typeof t.closest === 'function' && t.closest('[data-rcu-kbd-focus="true"]')) return;
      clearKbdFocus();
    }

    function syncOpJumpButton() {
      if (!stickyHeaderEl) return;
      const opBtn = stickyHeaderEl.querySelector('.rcu-next-op-btn');
      if (!opBtn) return;

      const active = settings.enabled && settings.stickyHeader && settings.opJump && isPostPage(currentPath);
      const postAuthor = queryFirst('post', document)?.getAttribute('author') || null;
      const opComments = active ? getOpComments(document, postAuthor) : [];

      if (opComments.length === 0) {
        opBtn.hidden = true;
        opBtn.tabIndex = -1;
        opBtn.textContent = '';
        return;
      }

      const lastIndex = lastOpComment ? opComments.indexOf(lastOpComment) : -1;
      const { nextButtonNumber, total } = computeNextOpJumpState(lastIndex, opComments.length);
      opBtn.hidden = false;
      opBtn.textContent = `Next OP (${nextButtonNumber}/${total})`;
      const stickyVisible = stickyHeaderEl.getAttribute('data-visible') === 'true';
      opBtn.tabIndex = stickyVisible ? 0 : -1;
    }

    function jumpToNextOpComment() {
      if (!settings.opJump || !isPostActive()) {
        return;
      }
      const postAuthor = queryFirst('post', document)?.getAttribute('author') || null;
      const opComments = getOpComments(document, postAuthor);
      if (opComments.length === 0) return;

      const lastIndex = lastOpComment ? opComments.indexOf(lastOpComment) : -1;
      const { targetIndex } = computeNextOpJumpState(lastIndex, opComments.length);
      if (targetIndex < 0) return;

      const target = opComments[targetIndex];
      lastOpComment = target;
      scrollToCommentWithHighlight(target);
      syncOpJumpButton();
    }

    function setStickyVisibility(header, visible) {
      if (!header) return;
      const flag = visible ? 'true' : 'false';
      header.setAttribute('data-visible', flag);
      header.setAttribute('aria-hidden', visible ? 'false' : 'true');
      const inner = header.querySelector('.rcu-sticky-inner');
      if (inner) {
        inner.tabIndex = visible ? 0 : -1;
      }
      const opBtn = header.querySelector('.rcu-next-op-btn');
      if (opBtn) {
        opBtn.tabIndex = visible && !opBtn.hidden ? 0 : -1;
      }
    }

    function ensureStickyHeader() {
      if (!document.body) return null;
      if (stickyHeaderEl && stickyHeaderEl.isConnected) return stickyHeaderEl;

      const wrapper = document.createElement('div');
      wrapper.id = 'rcu-sticky-header';
      wrapper.setAttribute('data-visible', 'false');
      wrapper.setAttribute('aria-hidden', 'true');

      const inner = document.createElement('div');
      inner.className = 'rcu-sticky-inner';
      inner.setAttribute('role', 'button');
      inner.tabIndex = -1;
      inner.setAttribute('title', 'Scroll back to top');

      const titleSpan = document.createElement('span');
      titleSpan.className = 'rcu-sticky-title';

      const opBtn = document.createElement('button');
      opBtn.type = 'button';
      opBtn.className = 'rcu-next-op-btn';
      opBtn.hidden = true;
      opBtn.tabIndex = -1;
      opBtn.setAttribute('title', 'Jump to next OP comment');
      opBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        jumpToNextOpComment();
      });

      const hintSpan = document.createElement('span');
      hintSpan.className = 'rcu-sticky-top-hint';
      hintSpan.textContent = '↑ Top';

      inner.appendChild(titleSpan);
      inner.appendChild(opBtn);
      inner.appendChild(hintSpan);
      wrapper.appendChild(inner);

      const scrollTop = () => {
        scrollGuard.disarm();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      inner.addEventListener('click', scrollTop);
      inner.addEventListener('keydown', (e) => {
        if (e.target !== inner) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          scrollTop();
        }
      });

      document.body.appendChild(wrapper);
      stickyHeaderEl = wrapper;
      return stickyHeaderEl;
    }

    function syncStickyHeader() {
      const active = settings.stickyHeader && isPostActive();
      if (!active) {
        setStickyVisibility(stickyHeaderEl, false);
        syncOpJumpButton();
        return;
      }

      const postEl = queryFirst('post', document);
      const titleEl = queryFirst('postTitle', postEl) || queryFirst('postTitle', document);
      const titleText = (postEl?.getAttribute('post-title') || titleEl?.textContent || '').trim();

      const header = ensureStickyHeader();
      if (!header) return;

      const navHeight = updateNavHeightVar();
      const titleSpan = header.querySelector('.rcu-sticky-title');
      if (titleSpan) {
        titleSpan.textContent = titleText;
      }

      if (titleEl && (titleEl !== observedTitleEl || navHeight !== observedNavHeight)) {
        if (postObserver) postObserver.disconnect();
        observedTitleEl = titleEl;
        observedNavHeight = navHeight;
        postObserver = new IntersectionObserver(
          (entries) => {
            runIsolated('stickyIntersection', () => {
              for (const entry of entries) {
                titlePassed = !entry.isIntersecting && entry.boundingClientRect.top < navHeight;
                const show = titlePassed && settings.enabled && settings.stickyHeader && Boolean(titleSpan?.textContent);
                setStickyVisibility(header, show);
              }
            });
          },
          { rootMargin: `-${navHeight}px 0px 0px 0px`, threshold: 0 }
        );
        postObserver.observe(titleEl);
      }

      setStickyVisibility(header, titlePassed && Boolean(titleText));
      runIsolated('opJump', syncOpJumpButton);
    }

    function teardownStickyObserver() {
      if (postObserver) {
        postObserver.disconnect();
        postObserver = null;
      }
      observedTitleEl = null;
      observedNavHeight = null;
      titlePassed = false;
      setStickyVisibility(stickyHeaderEl, false);
      if (stickyHeaderEl) {
        const titleSpan = stickyHeaderEl.querySelector('.rcu-sticky-title');
        if (titleSpan) titleSpan.textContent = '';
        const opBtn = stickyHeaderEl.querySelector('.rcu-next-op-btn');
        if (opBtn) {
          opBtn.hidden = true;
          opBtn.tabIndex = -1;
          opBtn.textContent = '';
        }
      }
    }

    // Single shared batched MutationObserver for both Light DOM and attached structural shadow roots
    const docObserver = new MutationObserver((mutations) => scheduleRefresh(mutations));

    const shadowManager = createShadowStyleManager(
      document,
      typeof CSSStyleSheet !== 'undefined' ? CSSStyleSheet : undefined,
      (shadowRoot) => {
        if (!shadowRoot || observedShadowRoots.has(shadowRoot)) return;
        observedShadowRoots.add(shadowRoot);
        runIsolated('shadowObserve', () => docObserver.observe(shadowRoot, { childList: true, subtree: true }));
      }
    );

    function renderChevronSvg(collapsed) {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 20 20');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');

      const path = document.createElementNS(svgNS, 'path');
      // Left chevron when collapsed ("Show right sidebar"), right chevron when expanded ("Hide right sidebar")
      path.setAttribute('d', collapsed ? 'M12.5 5L7.5 10L12.5 15' : 'M7.5 5L12.5 10L7.5 15');
      svg.appendChild(path);
      return svg;
    }

    function syncFeedSidebarToggle(showButton, collapsed) {
      if (!showButton || !document.body) {
        if (feedSidebarToggleEl) {
          feedSidebarToggleEl.remove();
          feedSidebarToggleEl = null;
        }
        return;
      }

      if (!feedSidebarToggleEl || !feedSidebarToggleEl.isConnected) {
        const btn = document.createElement('button');
        btn.id = 'rcu-feed-sidebar-toggle';
        btn.type = 'button';
        btn.className = 'rcu-feed-sidebar-toggle';
        btn.addEventListener('click', () => {
          const nextCollapsed = !settings.feedRightSidebarCollapsed;
          settings = normalizeSettings({ ...settings, feedRightSidebarCollapsed: nextCollapsed });
          needsFullScan = true;
          applyAllState();
          if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
            chrome.storage.sync.set({ feedRightSidebarCollapsed: nextCollapsed });
          }
        });
        document.body.appendChild(btn);
        feedSidebarToggleEl = btn;
      }

      const label = collapsed ? 'Show right sidebar' : 'Hide right sidebar';
      const stateKey = collapsed ? 'true' : 'false';
      if (feedSidebarToggleEl.getAttribute('data-collapsed') !== stateKey || feedSidebarToggleEl.childElementCount === 0) {
        feedSidebarToggleEl.replaceChildren(renderChevronSvg(collapsed));
      }
      feedSidebarToggleEl.setAttribute('data-collapsed', stateKey);
      feedSidebarToggleEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      feedSidebarToggleEl.setAttribute('aria-label', label);
      feedSidebarToggleEl.setAttribute('title', label);
    }

    /**
     * Left-edge button for the logged-out sign-up banner, mirroring the right-sidebar
     * toggle: always visible while the banner exists, remembers its state in storage.
     * @param {'collapsed' | 'expanded' | null} state
     * @param {Element | null} rail
     */
    function syncSignupRailToggle(state, rail) {
      if (!state || !document.body) {
        if (signupRailToggleEl) {
          signupRailToggleEl.remove();
          signupRailToggleEl = null;
        }
        return;
      }
      if (!signupRailToggleEl || !signupRailToggleEl.isConnected) {
        const btn = document.createElement('button');
        btn.id = 'rcu-signup-rail-toggle';
        btn.type = 'button';
        btn.addEventListener('click', () => {
          const nextCollapsed = !settings.signupRailCollapsed;
          settings = normalizeSettings({ ...settings, signupRailCollapsed: nextCollapsed });
          applyAllState();
          if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
            chrome.storage.sync.set({ signupRailCollapsed: nextCollapsed });
          }
        });
        document.body.appendChild(btn);
        signupRailToggleEl = btn;
      }
      const collapsed = state === 'collapsed';
      // Collapsed: right chevron at the left edge ("open"). Expanded: left chevron just
      // past the banner's right edge ("close").
      if (signupRailToggleEl.getAttribute('data-collapsed') !== String(collapsed) || signupRailToggleEl.childElementCount === 0) {
        signupRailToggleEl.replaceChildren(renderChevronSvg(!collapsed));
      }
      let left = 16;
      if (!collapsed && rail && typeof rail.getBoundingClientRect === 'function') {
        const r = rail.getBoundingClientRect();
        if (r.width > 0) left = Math.round(r.right + 8);
      }
      signupRailToggleEl.style.left = `${left}px`;
      const label = collapsed ? 'Show sign-up panel' : 'Hide sign-up panel';
      signupRailToggleEl.setAttribute('data-collapsed', String(collapsed));
      signupRailToggleEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      signupRailToggleEl.setAttribute('aria-label', label);
      signupRailToggleEl.setAttribute('title', label);
    }

    function applyAllState(scanTargets = null) {
      const routeState = resolveRouteState(currentPath, document, settings, {
        postActive: lastPostActive,
        routeKind: lastRouteKind,
      });
      const active = routeState.postActive;
      if (
        (active && !lastPostActive)
        || routeState.hideRightSidebar !== lastHideRightSidebar
      ) {
        needsFullScan = true;
      }
      lastPostActive = active;
      lastRouteKind = routeState.nextRouteKind;
      lastFeedSidebarCollapsed = routeState.feedSidebarCollapsed;
      lastFeedSidebarExpanded = routeState.feedSidebarExpanded;
      lastHideRightSidebar = routeState.hideRightSidebar;

      const prefersDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      const appEl = queryFirst('appRoot', document);
      theme = runIsolated('resolveTheme', () => resolveTheme(document.documentElement, appEl, prefersDark), 'light');

      runIsolated('navHeight', updateNavHeightVar);
      runIsolated('htmlAttributes', () => {
        syncHtmlAttributes(
          document.documentElement,
          settings,
          active,
          theme,
          routeState.feedSidebarCollapsed,
          routeState.feedSidebarExpanded,
          routeState.showFeedButton,
          routeState.hideRightSidebar
        );
        if (appEl && appEl !== document.body) {
          const globalFont = settings.enabled ? resolveFontFamily(settings) : '';
          applyGlobalFontTokens(appEl, globalFont, settings.fontFamilyPreset);
          applyNativeThemeTokens(appEl, active ? resolveNativeThemeTokens(settings, theme, false) : null);
        }
      });

      // The left sidebar is never hidden outright: auto-collapse goes through Reddit's own
      // toggle (maybeCollapse), so its expand control always stays on screen.
      document.documentElement.removeAttribute('data-rcu-left-sidebar-hidden');
      runIsolated('signupRail', () => {
        const rail = queryFirst('leftSidebarRail', document);
        const state = resolveSignupRailState(settings, isSignupRail(rail));
        if (state) {
          document.documentElement.setAttribute('data-rcu-signup-rail', state);
        } else {
          document.documentElement.removeAttribute('data-rcu-signup-rail');
        }
        syncSignupRailToggle(state, rail);
      });

      const hasGlobalFont = Boolean(settings.enabled && resolveFontFamily(settings));
      runIsolated('shadowStyles', () => {
        shadowManager.update(
          buildShadowCss(
            settings,
            active,
            theme,
            routeState.feedSidebarCollapsed,
            routeState.feedSidebarExpanded,
            routeState.hideRightSidebar
          )
        );
        if (active || routeState.feedSidebarCollapsed || routeState.feedSidebarExpanded || routeState.hideRightSidebar || hasGlobalFont) {
          if (needsFullScan || !scanTargets) {
            needsFullScan = false;
            shadowManager.scanTree(document);
          } else {
            for (const target of scanTargets) {
              if (target && target.isConnected !== false) {
                shadowManager.scanTree(target);
              }
            }
          }
        }
      });

      runIsolated('feedSidebarToggle', () => {
        syncFeedSidebarToggle(routeState.showFeedButton, Boolean(settings.feedRightSidebarCollapsed));
      });

      if (active) {
        const steps = [
          ['firstTopComment', () => markFirstTopCommentInRoot(document)],
          ['hidePromotedAds', () => hidePromotedUnitsInRoot(document, Boolean(settings.hidePromotedAds))],
        ];
        if (!routeState.isLeavingPost) {
          steps.push(
            ['autoCollapseAutoMod', () => {
              if (settings.autoCollapseAutoMod) autoModCollapser.maybeCollapseInRoot(currentPath, document);
            }],
            ['autoCollapseSidebar', () => {
              if (settings.autoCollapseSidebar) sidebarCollapser.maybeCollapse(currentPath, document);
            }],
            ['stickyHeader', syncStickyHeader]
          );
        } else {
          steps.push(['stickyHeaderCleanup', teardownStickyObserver]);
        }
        executeIsolatedSteps(steps);
      } else {
        if (!routeState.feedSidebarCollapsed && !routeState.feedSidebarExpanded && !routeState.hideRightSidebar) {
          needsFullScan = true;
        }
        executeIsolatedSteps([
          ['firstTopCommentCleanup', () => markFirstTopCommentInRoot(document)],
          ['hidePromotedAdsCleanup', () => hidePromotedUnitsInRoot(document, false)],
          ['stickyHeaderCleanup', teardownStickyObserver],
        ]);
      }

      if (routeState.isLeavingPost) {
        if (!postExitGuardStartedAt) {
          postExitGuardStartedAt = Date.now();
        }
        if (!postExitGuardTimer && Date.now() - postExitGuardStartedAt < 1500) {
          postExitGuardTimer = requestAnimationFrame(() => {
            postExitGuardTimer = null;
            runIsolated('postExitGuard', () => {
              if (lastPostActive && !isPostPage(currentPath)) {
                applyAllState();
              }
            });
          });
        }
      } else {
        postExitGuardStartedAt = 0;
        if (postExitGuardTimer) {
          cancelAnimationFrame(postExitGuardTimer);
          postExitGuardTimer = null;
        }
      }
    }

    function checkRouteChange() {
      if (location.pathname !== currentPath) {
        currentPath = location.pathname;
        hasInAppHistory = true;
        postExitGuardStartedAt = 0;
        needsFullScan = true;
        lastNavigatedComment = null;
        lastOpComment = null;
        sidebarCollapser.resetForPath(currentPath);
        autoModCollapser.resetForPath(currentPath);
        teardownStickyObserver();
        applyAllState();
        scrollGuard.startForRoute();
      }
    }

    function scheduleRefresh(mutations) {
      let hasChildList = false;
      if (Array.isArray(mutations)) {
        for (let i = 0; i < mutations.length; i += 1) {
          if (mutations[i].type === 'childList') {
            hasChildList = true;
          }
          const added = mutations[i].addedNodes;
          if (!added) continue;
          for (let j = 0; j < added.length; j += 1) {
            const node = added[j];
            if (node && node.nodeType === 1) {
              pendingMutationRoots.add(node);
            }
          }
        }
      }

      const routeChanged = location.pathname !== currentPath;
      if (routeChanged) {
        pendingMutationRoots.clear();
        checkRouteChange();
        return;
      }

      const nextRoute = resolveRouteState(location.pathname, document, settings, {
        postActive: lastPostActive,
        routeKind: lastRouteKind,
      });
      if (
        nextRoute.postActive !== lastPostActive
        || nextRoute.feedSidebarCollapsed !== lastFeedSidebarCollapsed
        || nextRoute.feedSidebarExpanded !== lastFeedSidebarExpanded
        || nextRoute.hideRightSidebar !== lastHideRightSidebar
      ) {
        const immediateTargets = Array.from(pendingMutationRoots);
        pendingMutationRoots.clear();
        applyAllState(immediateTargets.length > 0 ? immediateTargets : null);
        return;
      }

      if (!hasChildList && pendingMutationRoots.size === 0) {
        return;
      }
      if (rafScanPending) return;
      rafScanPending = true;
      requestAnimationFrame(() => {
        rafScanPending = false;
        const targets = Array.from(pendingMutationRoots);
        pendingMutationRoots.clear();
        runIsolated('mutationBatch', () => {
          checkRouteChange();
          applyAllState(targets.length > 0 ? targets : null);
        });
      });
    }

    const DIALOG_SELECTOR = 'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]';

    function isDialogOpen(event) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      for (let i = 0; i < path.length; i += 1) {
        const node = path[i];
        if (node && typeof node.matches === 'function' && node.matches(DIALOG_SELECTOR)) return true;
      }
      const dialogs = document.querySelectorAll(DIALOG_SELECTOR);
      for (let i = 0; i < dialogs.length; i += 1) {
        if (hasVisibleLayout(dialogs[i])) return true;
      }
      return false;
    }

    function getFocusedFeedPost() {
      const el = lastNavigatedComment;
      if (!el || !el.isConnected || !hasVisibleLayout(el)) return null;
      return queryAll('feedPosts', document).includes(el) ? el : null;
    }

    function openFeedPost(post) {
      const link = post.querySelector('a[slot="full-post-link"]')
        || post.querySelector('a[href*="/comments/"]');
      if (link) {
        link.click(); // lets Reddit's own router handle the SPA navigation
        return;
      }
      const permalink = post.getAttribute('permalink');
      if (permalink) window.location.assign(permalink);
    }

    function goBackFromPost() {
      const target = resolveBackTarget(location.pathname, hasInAppHistory);
      if (target.type === 'history') {
        history.back();
      } else {
        window.location.assign(target.url);
      }
    }

    function handleKeyDown(event) {
      const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
      if (!SHORTCUT_KEYS.includes(key)) {
        return; // cheap exit for every other key before any DOM work
      }
      const onPost = isPostActive();
      const action = resolveShortcutAction({
        key,
        onPost,
        onFeed: !onPost && isFeedPage(currentPath, document),
        enabled: Boolean(settings.enabled),
        keyboardNav: Boolean(settings.keyboardNav),
        repeat: Boolean(event.repeat),
        modifier: Boolean(event.ctrlKey || event.metaKey || event.altKey),
        composing: Boolean(event.isComposing),
        editable: isEditableEvent(event),
        defaultPrevented: Boolean(event.defaultPrevented),
        dialogOpen: isDialogOpen(event),
        hasFocusedPost: key === 'o' && Boolean(getFocusedFeedPost()),
      });
      if (!action) return;
      // We own this key here: stop any page/site handler bound to the same letter from also acting.
      event.preventDefault();
      event.stopImmediatePropagation();

      if (action === 'open') {
        runIsolated('openPostShortcut', () => {
          const post = getFocusedFeedPost();
          if (post) openFeedPost(post);
        });
        return;
      }
      if (action === 'back') {
        runIsolated('backShortcut', goBackFromPost);
        return;
      }

      const direction = action === 'next' ? 1 : -1;
      // Inside a post: top-level comments. On a feed: posts.
      const listKey = onPost ? 'topLevelComments' : 'feedPosts';

      runIsolated('keyboardNav', () => {
        const items = queryAll(listKey, document).filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.height > 0 && rect.width > 0;
        });
        if (items.length === 0) return;

        const clearance = getScrollClearance();
        const offsets = items.map((el) => el.getBoundingClientRect().top);
        const lastIndex = lastNavigatedComment ? items.indexOf(lastNavigatedComment) : -1;
        const nextIndex = computeNextCommentIndex(offsets, clearance, direction, lastIndex);
        if (nextIndex < 0) return;

        const target = items[nextIndex];
        lastNavigatedComment = target;
        scrollToCommentWithHighlight(target);
      });
    }

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      // Migration: OP Highlight was removed — purge its legacy storage key.
      try {
        chrome.storage.sync.get('opHighlight', (legacy) => {
          if (chrome.runtime && chrome.runtime.lastError) return;
          if (legacy && typeof legacy === 'object' && 'opHighlight' in legacy) {
            chrome.storage.sync.remove('opHighlight');
          }
        });
      } catch (_) {}

      chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
        if (chrome.runtime && chrome.runtime.lastError) return;
        settings = normalizeSettings(items);
        needsFullScan = true;
        applyAllState();
      });
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'sync') return;
        const next = { ...settings };
        for (const [k, change] of Object.entries(changes)) {
          if (k in DEFAULT_SETTINGS) {
            next[k] = 'newValue' in change ? change.newValue : DEFAULT_SETTINGS[k];
          }
        }
        settings = normalizeSettings(next);
        needsFullScan = true;
        applyAllState();
      });
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message) => {
        if (message && message.type === 'RCU_LIVE_SETTINGS' && message.settings) {
          const wasEnabled = settings.enabled;
          settings = mergeLiveSettings(settings, message.settings);
          if (!wasEnabled && settings.enabled) {
            needsFullScan = true;
          }
          applyAllState();
        }
      });
    }

    applyAllState();
    scrollGuard.startForRoute();

    runIsolated('devHealthCheck', () => {
      window.__rcuHealthCheck = (root = document, opts = { log: true }) => runSelectorHealthCheck(root, opts);
    });

    docObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'style'],
    });

    const clearLastNav = () => {
      lastNavigatedComment = null;
    };
    window.addEventListener('wheel', clearLastNav, { passive: true });
    window.addEventListener('touchstart', clearLastNav, { passive: true });
    window.addEventListener('pointerdown', clearLastNav, { passive: true });
    let resizeRafPending = false;
    window.addEventListener(
      'resize',
      () => {
        if (resizeRafPending) return;
        resizeRafPending = true;
        requestAnimationFrame(() => {
          resizeRafPending = false;
          runIsolated('resizeHeaderSync', () => {
            if (isPostActive()) {
              syncStickyHeader();
            } else {
              updateNavHeightVar();
            }
          });
        });
      },
      { passive: true }
    );
    installUrlChangeWatcher(window, checkRouteChange);
    document.addEventListener('click', () => queueMicrotask(checkRouteChange), true);
    // Window capture phase runs before any page handler, so site shortcuts bound to the
    // same letters cannot consume the event first. Editable targets are still skipped.
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('click', handleKbdFocusClick, false);
    document.addEventListener('DOMContentLoaded', () => {
      needsFullScan = true;
      applyAllState();
      if (typeof location !== 'undefined' && typeof location.search === 'string' && location.search.includes('rcu_debug=1')) {
        runSelectorHealthCheck(document, { log: true });
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      ENABLE_THEMES_PHASE_2,
      DEFAULT_SETTINGS,
      SELECTORS,
      queryFirst,
      queryAll,
      findFirstVisible,
      runSelectorHealthCheck,
      runIsolated,
      executeIsolatedSteps,
      installUrlChangeWatcher,
      normalizeSettings,
      isPostPage,
      isFeedVisible,
      isPostDomReady,
      isFeedPage,
      resolveRouteState,
      hasFeedRightSidebar,
      measureTopHeaderHeight,
      resolveTheme,
      resolveFontFamily,
      resolveThemePalette,
      resolveNativeThemeTokens,
      isCommentByOp,
      buildShadowCss,
      createShadowStyleManager,
      syncHtmlAttributes,
      findSidebarToggleButton,
      createSidebarAutoCollapser,
      markFirstTopCommentInRoot,
      isAutoModeratorComment,
      createAutoModCollapser,
      hidePromotedUnitsInRoot,
      isSignupRail,
      resolveSignupRailState,
      mergeLiveSettings,
      getOpComments,
      computeNextOpJumpState,
      isEditableEvent,
      computeNextCommentIndex,
      NAV_KEY_DIRECTIONS,
      resolveShortcutAction,
      resolveBackTarget,
      resolveScrollGuardAction,
      resolveScrollKeyIntent,
    };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof chrome !== 'undefined') {
    bootstrap();
  }
})();
