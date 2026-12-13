(function initRedditCleanUiSelectors(globalScope) {
  'use strict';

  /**
   * Centralized, ordered fallback selectors for modern Reddit (Shreddit DOM).
   * Priority order for every target:
   *   1. Custom Web Component tags (e.g. shreddit-post, shreddit-comment, shreddit-feed)
   *   2. Semantic attributes, slots, ARIA roles, landmark tags
   *   3. Structural IDs as last-resort fallbacks
   */
  const SELECTORS = Object.freeze({
    appRoot: Object.freeze(['shreddit-app', 'body']),
    feedContainer: Object.freeze(['shreddit-feed', '[slot="post-feed"]', '[data-testid="posts-list"]']),
    postDomReady: Object.freeze([
      'shreddit-comment-tree',
      'comment-composer-host',
      'shreddit-post[view-context="CommentsPage"]',
    ]),
    commentTree: Object.freeze(['shreddit-comment-tree', '[data-testid="comment-tree"]']),
    post: Object.freeze(['shreddit-post', '[data-testid="post-container"]']),
    postTitle: Object.freeze(['[slot="title"]', 'h1[slot="title"]', 'h1']),
    postOrCommentHost: Object.freeze(['shreddit-post', 'shreddit-comment']),
    comments: Object.freeze(['shreddit-comment', '[data-testid="comment"]']),
    topLevelComments: Object.freeze(['shreddit-comment[depth="0"]', '[data-testid="comment"][depth="0"]']),
    feedPosts: Object.freeze(['shreddit-feed shreddit-post', '[data-testid="posts-list"] [data-testid="post-container"]']),
    authorLinks: Object.freeze(['a[href*="/user/"]', 'a[href*="/u/"]', 'a[href]']),
    commentCollapseButtons: Object.freeze([
      'button[aria-label*="Toggle comment" i]',
      'button[aria-label*="Collapse" i]',
      '[data-testid="comment-collapse-button"]',
      'summary button',
      '[data-testid="main-thread-line"]',
    ]),
    commentDetails: Object.freeze(['details']),
    rightSidebar: Object.freeze([
      'recent-posts',
      'aside[aria-label="Recent posts"]',
      '[data-testid="right-sidebar"]',
      '#right-sidebar-container',
    ]),
    leftSidebarRail: Object.freeze([
      'reddit-sidebar-nav',
      'nav[aria-label*="Primary" i]',
      '[aria-label*="navigation" i]',
      '#left-sidebar-container',
      '#flex-left-nav-container',
    ]),
    leftSidebarToggle: Object.freeze([
      'button[aria-controls="flex-left-nav-container"]',
      'button[aria-controls="left-sidebar-container"]',
      'button[aria-label*="navigation" i][aria-expanded]',
      'button[aria-label*="sidebar" i][aria-expanded]',
      '#flex-nav-collapse-button',
      '#left-nav-drawer-button',
    ]),
    headerHosts: Object.freeze(['reddit-header-large', 'reddit-header-small']),
    headerBars: Object.freeze(['header[role="banner"]', 'reddit-header-large header', 'header']),
    navShadowHosts: Object.freeze([
      'reddit-header-large',
      'reddit-header-small',
      'reddit-sidebar-nav',
      'faceplate-drawer',
    ]),
    promotedUnits: Object.freeze([
      'shreddit-ad-post',
      'shreddit-comments-page-ad',
      'shreddit-dynamic-ad-link',
      '[data-testid="promoted-comment"]',
      '[data-before-content="advertisement"]',
      'shreddit-comment[is-promoted]',
      'shreddit-post[is-promoted]',
      '[promoted="true"]',
    ]),
    promotedMarkers: Object.freeze([
      'shreddit-dynamic-ad-link',
      'shreddit-comments-page-ad',
      'shreddit-ad-post',
      '[data-testid*="promoted" i]',
      '[slot="promoted-badge"]',
      '[slot="promoted-label"]',
    ]),
    promotedHidden: Object.freeze(['[data-rcu-promoted-hidden="true"]']),
  });

  function resolveSelectorList(keyOrSelectors) {
    if (Array.isArray(keyOrSelectors)) return keyOrSelectors;
    if (typeof keyOrSelectors === 'string') {
      if (Object.prototype.hasOwnProperty.call(SELECTORS, keyOrSelectors)) {
        return SELECTORS[keyOrSelectors];
      }
      return keyOrSelectors ? [keyOrSelectors] : [];
    }
    return [];
  }

  /**
   * Returns the first element matched by an ordered fallback selector key or array.
   * Swallows invalid-selector or DOM errors so feature callers stay isolated.
   * @param {string | readonly string[]} keyOrSelectors
   * @param {ParentNode | null} [root]
   * @returns {Element | null}
   */
  function queryFirst(keyOrSelectors, root) {
    const scope = root === undefined ? (typeof document !== 'undefined' ? document : null) : root;
    if (!scope || typeof scope.querySelector !== 'function') return null;
    const selectors = resolveSelectorList(keyOrSelectors);
    for (let i = 0; i < selectors.length; i += 1) {
      const selector = selectors[i];
      if (!selector) continue;
      try {
        const match = scope.querySelector(selector);
        if (match) return match;
      } catch (_) {
        // Continue trying fallback selectors if one selector syntax fails
      }
    }
    return null;
  }

  /**
   * Returns all unique elements matched across an ordered fallback selector list.
   * Preserves priority order while deduplicating elements matched by multiple fallbacks.
   * @param {string | readonly string[]} keyOrSelectors
   * @param {ParentNode | null} [root]
   * @returns {Element[]}
   */
  function queryAll(keyOrSelectors, root) {
    const scope = root === undefined ? (typeof document !== 'undefined' ? document : null) : root;
    if (!scope) return [];
    const selectors = resolveSelectorList(keyOrSelectors);
    const seen = new Set();
    const out = [];

    for (let i = 0; i < selectors.length; i += 1) {
      const selector = selectors[i];
      if (!selector) continue;
      try {
        if (typeof scope.querySelectorAll === 'function') {
          const matches = scope.querySelectorAll(selector);
          if (matches && matches.length > 0) {
            for (let j = 0; j < matches.length; j += 1) {
              const el = matches[j];
              if (el && !seen.has(el)) {
                seen.add(el);
                out.push(el);
              }
            }
            continue;
          }
        }
        if (typeof scope.querySelector === 'function') {
          const single = scope.querySelector(selector);
          if (single && !seen.has(single)) {
            seen.add(single);
            out.push(single);
          }
        }
      } catch (_) {
        // Ignore selector errors and keep probing fallbacks
      }
    }
    return out;
  }

  /**
   * Finds the first element matching a fallback list that passes an optional predicate.
   * @param {string | readonly string[]} keyOrSelectors
   * @param {ParentNode | null} root
   * @param {(el: Element) => boolean} [predicate]
   * @returns {Element | null}
   */
  function findFirstVisible(keyOrSelectors, root, predicate) {
    const matches = queryAll(keyOrSelectors, root);
    for (let i = 0; i < matches.length; i += 1) {
      if (!predicate || predicate(matches[i])) {
        return matches[i];
      }
    }
    return null;
  }

  function collectHealthRoots(doc) {
    const entries = [];
    const visited = new Set();

    function addScope(node, scopeLabel) {
      if (!node || visited.has(node) || typeof node.querySelectorAll !== 'function') return;
      visited.add(node);
      entries.push({ node, scopeLabel });
      try {
        const all = node.querySelectorAll('*');
        if (!all) return;
        for (let i = 0; i < all.length; i += 1) {
          const sr = all[i] && all[i].shadowRoot;
          if (sr && !visited.has(sr)) {
            addScope(sr, 'shadow');
          }
        }
      } catch (_) {
        // Ignore shadow scan errors during health check
      }
    }

    addScope(doc, 'light');
    return entries;
  }

  /**
   * Tests every entry in SELECTORS across light DOM and open shadow roots on the page.
   * Returns structured diagnostics and optionally logs a compact console.table.
   * @param {ParentNode | null} [root]
   * @param {{ log?: boolean }} [options]
   */
  function runSelectorHealthCheck(root, options = {}) {
    const doc = root === undefined ? (typeof document !== 'undefined' ? document : null) : root;
    const shouldLog = options.log !== false;
    const scopes = collectHealthRoots(doc);
    const report = [];

    for (const [key, selectorList] of Object.entries(SELECTORS)) {
      const seen = new Set();
      let matchedSelector = null;
      let matchedScope = null;

      for (let i = 0; i < selectorList.length; i += 1) {
        const sel = selectorList[i];
        for (let s = 0; s < scopes.length; s += 1) {
          const { node, scopeLabel } = scopes[s];
          try {
            const matches = node.querySelectorAll(sel);
            if (matches && matches.length > 0) {
              if (!matchedSelector) {
                matchedSelector = sel;
                matchedScope = scopeLabel;
              }
              for (let m = 0; m < matches.length; m += 1) {
                seen.add(matches[m]);
              }
            }
          } catch (_) {
            // Skip invalid selector for diagnostics
          }
        }
      }

      report.push({
        key,
        status: seen.size > 0 ? 'matched' : 'missing',
        matches: seen.size,
        matchedSelector: matchedSelector || '-',
        scope: matchedScope || '-',
      });
    }

    if (shouldLog && typeof console !== 'undefined') {
      const matchedCount = report.filter((item) => item.status === 'matched').length;
      const summary = `[Reddit Clean UI] Selector Health Check (${matchedCount}/${report.length} matched)`;
      if (typeof console.groupCollapsed === 'function') console.groupCollapsed(summary);
      if (typeof console.table === 'function') console.table(report);
      else if (typeof console.log === 'function') console.log(summary, report);
      if (typeof console.groupEnd === 'function') console.groupEnd();
    }

    return report;
  }

  const api = Object.freeze({
    SELECTORS,
    queryFirst,
    queryAll,
    findFirstVisible,
    runSelectorHealthCheck,
  });

  if (globalScope && typeof globalScope === 'object') {
    globalScope.__RCU_SELECTORS__ = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
