(function initPopup() {
  'use strict';

  // Phase 2 feature flag: Reading Themes & Custom Theme Builder deferred to Phase 2.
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
    collapsibleSignupRail: true,
    activePreset: 'clean-default',
    basePreset: 'clean-default',
  });

  // Settings that live only in Customize and are never part of (or changed by) a loadout.
  const STANDALONE_SETTINGS = new Set(['collapsibleSignupRail']);

  const SHARED_LOADOUT_BASE = Object.freeze({
    centeredLayout: true,
    autoCollapseSidebar: true,
    collapsibleFeedSidebar: true,
    dimCommentActions: true,
    enhanceThreadLines: true,
    highContrastText: true,
    threadSpacing: true,
    stickyHeader: true,
    opJump: true,
    keyboardNav: true,
    autoCollapseAutoMod: true,
    hidePromotedAds: true,
    scalePostTitles: true,
    customFontFamily: '',
  });

  const LOADOUT_PRESETS = Object.freeze({
    'clean-default': Object.freeze({
      ...SHARED_LOADOUT_BASE,
      readingWidth: 740,
      readingTheme: 'default',
      fontFamilyPreset: 'default',
      fontSize: 15,
      lineHeight: 1.6,
      hideVoteCounts: false,
      hideAvatars: false,
    }),
    'deep-reader': Object.freeze({
      ...SHARED_LOADOUT_BASE,
      readingWidth: 680,
      readingTheme: 'default',
      fontFamilyPreset: 'serif',
      fontSize: 16,
      lineHeight: 1.7,
      hideVoteCounts: true,
      hideAvatars: false,
    }),
    'power-wide': Object.freeze({
      ...SHARED_LOADOUT_BASE,
      readingWidth: 920,
      readingTheme: 'default',
      fontFamilyPreset: 'sans',
      fontSize: 15,
      lineHeight: 1.55,
      hideVoteCounts: false,
      hideAvatars: false,
    }),
    minimalist: Object.freeze({
      ...SHARED_LOADOUT_BASE,
      readingWidth: 760,
      readingTheme: 'default',
      fontFamilyPreset: 'sans',
      fontSize: 14,
      lineHeight: 1.45,
      hideVoteCounts: true,
      hideAvatars: true,
    }),
  });

  const PRESET_LABELS = Object.freeze({
    'clean-default': 'Clean Default',
    'deep-reader': 'Deep Reader',
    'power-wide': 'Power / Wide',
    minimalist: 'Minimalist',
  });

  const LEGACY_PRESET_MIGRATIONS = Object.freeze({
    'oled-focus': 'power-wide',
  });

  const TYPOGRAPHY_AND_COLOR_DEFAULTS = Object.freeze({
    readingWidth: 740,
    fontSize: 15,
    lineHeight: 1.6,
    fontFamilyPreset: 'default',
    customFontFamily: '',
    scalePostTitles: true,
    /* TODO(Phase 2): Themes — keep default color values preserved for storage compatibility. */
    customThemeBg: '#2e3440',
    customThemeSurface: '#3b4252',
    customThemeText: '#eceff4',
    customThemeAccent: '#88c0d0',
  });

  const CUSTOM_THEME_PRESETS = Object.freeze({
    nord: {
      customThemeBg: '#2e3440',
      customThemeSurface: '#3b4252',
      customThemeText: '#eceff4',
      customThemeAccent: '#88c0d0',
    },
    solarized: {
      customThemeBg: '#fdf6e3',
      customThemeSurface: '#eee8d5',
      customThemeText: '#586e75',
      customThemeAccent: '#268bd2',
    },
    gruvbox: {
      customThemeBg: '#282828',
      customThemeSurface: '#3c3836',
      customThemeText: '#ebdbb2',
      customThemeAccent: '#fe8019',
    },
  });

  const NUMERIC_BOUNDS = Object.freeze({
    readingWidth: { min: 600, max: 1000, step: 10, decimals: 0 },
    fontSize: { min: 13, max: 22, step: 1, decimals: 0 },
    lineHeight: { min: 1.3, max: 1.9, step: 0.05, decimals: 2 },
  });

  const VALID_THEMES = new Set(['default', 'sepia', 'oled', 'custom']);
  const VALID_FONT_PRESETS = new Set(['default', 'sans', 'serif', 'mono', 'custom']);
  const VALID_ACTIVE_PRESETS = new Set([...Object.keys(LOADOUT_PRESETS), 'custom']);
  const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;
  const STORAGE_DEBOUNCE_MS = 150;
  const SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS));
  const CONTROL_SETTING_KEYS = Object.freeze(
    SETTING_KEYS.filter((k) => k !== 'activePreset' && k !== 'basePreset')
  );

  function sanitizeNumeric(key, rawValue) {
    const bounds = NUMERIC_BOUNDS[key];
    const parsed = typeof rawValue === 'number' ? rawValue : Number(rawValue);
    if (!bounds || !Number.isFinite(parsed)) {
      return DEFAULT_SETTINGS[key];
    }
    const clamped = Math.min(bounds.max, Math.max(bounds.min, parsed));
    const snapped = bounds.min + Math.round((clamped - bounds.min) / bounds.step) * bounds.step;
    const factor = 10 ** bounds.decimals;
    return Math.min(bounds.max, Math.max(bounds.min, Math.round(snapped * factor) / factor));
  }

  function sanitizeHexColor(rawValue, fallback) {
    if (typeof rawValue === 'string') {
      const trimmed = rawValue.trim();
      if (HEX_COLOR_REGEX.test(trimmed)) {
        return trimmed.toLowerCase();
      }
    }
    return fallback;
  }

  function formatDisplayValue(key, value) {
    if (key === 'readingWidth' || key === 'fontSize') {
      return `${value}px`;
    }
    if (key === 'lineHeight') {
      return Number(value).toFixed(2);
    }
    return String(value);
  }

  function sendLiveSettingsToActiveTab(settings, tabsApi) {
    const api = tabsApi || (typeof chrome !== 'undefined' ? chrome.tabs : null);
    if (!api || typeof api.query !== 'function' || typeof api.sendMessage !== 'function') {
      return;
    }
    try {
      api.query({ active: true, currentWindow: true }, (tabs) => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
          return;
        }
        const activeTab = Array.isArray(tabs) ? tabs[0] : null;
        if (!activeTab || typeof activeTab.id !== 'number') {
          return;
        }
        api.sendMessage(activeTab.id, { type: 'RCU_LIVE_SETTINGS', settings: { ...settings } }, () => {
          if (typeof chrome !== 'undefined' && chrome.runtime) {
            void chrome.runtime.lastError;
          }
        });
      });
    } catch (_) {
      // Ignore messaging outside extension context
    }
  }

  function updateMasterVisualState(doc, enabled, subControls) {
    if (doc && doc.body) {
      doc.body.setAttribute('data-disabled', enabled ? 'false' : 'true');
    }
    if (Array.isArray(subControls)) {
      for (const el of subControls) {
        if (el.getAttribute('data-setting') !== 'enabled') {
          el.disabled = !enabled;
        }
      }
    }
  }

  /**
   * Hydrates Loadouts + Customize tabs, handles one-click presets, automatic Custom
   * state detection, debounced storage sync, and live active-tab messaging.
   * @param {Document} [doc]
   * @param {{ get: Function, set: Function }} [syncStorage]
   * @param {{ query: Function, sendMessage: Function }} [tabsApi]
   */
  function hydratePopup(doc, syncStorage, tabsApi) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    const storage = syncStorage || (typeof chrome !== 'undefined' ? chrome.storage?.sync : null);
    if (!targetDoc || !storage) return;

    const controls = Array.from(targetDoc.querySelectorAll('[data-setting]'));
    const tabButtons = Array.from(targetDoc.querySelectorAll('[data-tab-btn]'));
    const tabPanels = Array.from(targetDoc.querySelectorAll('[data-tab-panel]'));
    const loadoutCards = Array.from(targetDoc.querySelectorAll('[data-preset]'));
    const stepButtons = Array.from(targetDoc.querySelectorAll('[data-step-for]'));
    const presetButtons = Array.from(targetDoc.querySelectorAll('[data-theme-preset]'));

    const q = (sel) => (typeof targetDoc.querySelector === 'function' ? targetDoc.querySelector(sel) : null);
    const resetBtn = q('#rcu-reset-typography');
    const resetPresetBtn = q('#rcu-reset-preset');
    const customPill = q('#rcu-custom-pill');
    const customBanner = q('#rcu-custom-banner');
    const customBannerLabel = q('#rcu-custom-banner-label');
    const customFontWrap = q('#rcu-custom-font-wrap');
    const customThemePanel = q('#rcu-custom-theme-panel');

    let currentSettings = { ...DEFAULT_SETTINGS };
    let pendingWriteTimer = null;
    let queuedPatch = {};

    function setActiveTab(tabId) {
      for (const btn of tabButtons) {
        const selected = btn.getAttribute('data-tab-btn') === tabId;
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      for (const panel of tabPanels) {
        panel.hidden = panel.getAttribute('data-tab-panel') !== tabId;
      }
    }

    function flushStoragePatch() {
      if (pendingWriteTimer !== null) {
        clearTimeout(pendingWriteTimer);
        pendingWriteTimer = null;
      }
      const keys = Object.keys(queuedPatch);
      if (keys.length === 0) return;
      const payload = queuedPatch;
      queuedPatch = {};
      storage.set(payload);
    }

    function scheduleStoragePatch(patch, immediate) {
      Object.assign(currentSettings, patch);
      sendLiveSettingsToActiveTab(currentSettings, tabsApi);

      Object.assign(queuedPatch, patch);
      if (immediate) {
        flushStoragePatch();
        return;
      }
      if (pendingWriteTimer !== null) {
        clearTimeout(pendingWriteTimer);
      }
      pendingWriteTimer = setTimeout(flushStoragePatch, STORAGE_DEBOUNCE_MS);
    }

    function setValueDisplay(key, value) {
      const badge = q(`[data-value-for="${key}"]`);
      if (badge) {
        badge.textContent = formatDisplayValue(key, value);
      }
    }

    function syncPresetStatusUI(settings) {
      const isCustom = settings.activePreset === 'custom';
      if (customPill) customPill.hidden = !isCustom;
      if (customBanner) customBanner.hidden = !isCustom;
      if (customBannerLabel && isCustom) {
        const baseName = PRESET_LABELS[settings.basePreset] || PRESET_LABELS['clean-default'];
        customBannerLabel.textContent = `Custom tweaks (from ${baseName})`;
      }
      for (const card of loadoutCards) {
        const isMatch = !isCustom && card.getAttribute('data-preset') === settings.activePreset;
        card.setAttribute('data-active', isMatch ? 'true' : 'false');
        card.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
      }
    }

    function syncConditionalPanels(settings) {
      if (customFontWrap) {
        customFontWrap.hidden = settings.fontFamilyPreset !== 'custom';
      }
      if (customThemePanel) {
        customThemePanel.hidden = !ENABLE_THEMES_PHASE_2 || settings.readingTheme !== 'custom';
      }
    }

    function syncInteractiveDisabled(enabled) {
      updateMasterVisualState(targetDoc, enabled, controls);
      if (resetBtn) resetBtn.disabled = !enabled;
      if (resetPresetBtn) resetPresetBtn.disabled = !enabled;
      for (const card of loadoutCards) card.disabled = !enabled;
      for (const btn of stepButtons) btn.disabled = !enabled;
      for (const btn of presetButtons) btn.disabled = !enabled;
    }

    function applyToControls(settings) {
      syncInteractiveDisabled(Boolean(settings.enabled));
      syncConditionalPanels(settings);
      syncPresetStatusUI(settings);

      for (const control of controls) {
        const key = control.getAttribute('data-setting');
        if (!key || !(key in settings)) continue;
        if (control.type === 'checkbox') {
          control.checked = Boolean(settings[key]);
        } else if (control.type === 'radio') {
          control.checked = control.value === settings[key];
        } else if (control.type === 'range') {
          control.value = String(settings[key]);
          setValueDisplay(key, settings[key]);
        } else {
          control.value = String(settings[key]);
        }
      }
    }

    function applyPreset(presetId) {
      const bundle = LOADOUT_PRESETS[presetId];
      if (!bundle) return;
      const patch = {
        ...bundle,
        activePreset: presetId,
        basePreset: presetId,
      };
      Object.assign(currentSettings, patch);
      applyToControls(currentSettings);
      scheduleStoragePatch(patch, true);
    }

    function applyCustomizePatch(patch, immediate) {
      const nextPatch = {
        ...patch,
        activePreset: 'custom',
        basePreset: currentSettings.basePreset in LOADOUT_PRESETS
          ? currentSettings.basePreset
          : 'clean-default',
      };
      Object.assign(currentSettings, nextPatch);
      syncConditionalPanels(currentSettings);
      syncPresetStatusUI(currentSettings);
      scheduleStoragePatch(nextPatch, immediate);
    }

    for (const btn of tabButtons) {
      btn.addEventListener('click', () => {
        const targetTab = btn.getAttribute('data-tab-btn');
        if (targetTab) setActiveTab(targetTab);
      });
    }

    for (const card of loadoutCards) {
      card.addEventListener('click', () => {
        const presetId = card.getAttribute('data-preset');
        if (presetId) applyPreset(presetId);
      });
    }

    if (resetPresetBtn) {
      resetPresetBtn.addEventListener('click', () => {
        const fallbackPreset = currentSettings.basePreset in LOADOUT_PRESETS
          ? currentSettings.basePreset
          : 'clean-default';
        applyPreset(fallbackPreset);
      });
    }

    // Migration: OP Highlight was removed — purge its legacy storage key so
    // upgraded profiles don't keep carrying (or resurrecting) the dead setting.
    try {
      if (typeof storage.get === 'function') {
        storage.get('opHighlight', (legacy) => {
          if (legacy && typeof legacy === 'object' && 'opHighlight' in legacy && typeof storage.remove === 'function') {
            storage.remove('opHighlight');
          }
        });
      }
    } catch (_) {}

    storage.get(DEFAULT_SETTINGS, (stored) => {
      const hasError = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError;
      const settings = { ...DEFAULT_SETTINGS };
      if (!hasError && stored && typeof stored === 'object') {
        for (const key of SETTING_KEYS) {
          const defVal = DEFAULT_SETTINGS[key];
          if (typeof defVal === 'boolean') {
            if (typeof stored[key] === 'boolean') settings[key] = stored[key];
          } else if (key in NUMERIC_BOUNDS) {
            settings[key] = sanitizeNumeric(key, stored[key]);
          } else if (key === 'readingTheme') {
            if (ENABLE_THEMES_PHASE_2 && typeof stored[key] === 'string' && VALID_THEMES.has(stored[key])) {
              settings[key] = stored[key];
            } else {
              settings[key] = 'default';
            }
          } else if (key === 'fontFamilyPreset') {
            if (typeof stored[key] === 'string' && VALID_FONT_PRESETS.has(stored[key])) {
              settings[key] = stored[key];
            }
          } else if (key === 'customFontFamily') {
            if (typeof stored[key] === 'string') {
              settings[key] = stored[key];
            }
          } else if (key === 'activePreset') {
            if (typeof stored[key] === 'string') {
              const migrated = LEGACY_PRESET_MIGRATIONS[stored[key]] || stored[key];
              if (VALID_ACTIVE_PRESETS.has(migrated)) {
                settings[key] = migrated;
              }
            }
          } else if (key === 'basePreset') {
            if (typeof stored[key] === 'string') {
              const migrated = LEGACY_PRESET_MIGRATIONS[stored[key]] || stored[key];
              if (migrated in LOADOUT_PRESETS) {
                settings[key] = migrated;
              }
            }
          } else if (key.startsWith('customTheme')) {
            settings[key] = sanitizeHexColor(stored[key], defVal);
          }
        }
        if (!ENABLE_THEMES_PHASE_2) {
          settings.readingTheme = 'default';
        }
        if (settings.activePreset !== 'custom') {
          settings.activePreset = settings.activePreset in LOADOUT_PRESETS ? settings.activePreset : 'clean-default';
          settings.basePreset = settings.activePreset;
        }
        if (!(settings.basePreset in LOADOUT_PRESETS)) {
          settings.basePreset = 'clean-default';
        }
      }
      currentSettings = settings;
      applyToControls(settings);
    });

    for (const control of controls) {
      const key = control.getAttribute('data-setting');
      if (!key || !(key in DEFAULT_SETTINGS)) continue;

      if (control.type === 'range') {
        control.addEventListener('input', () => {
          const val = sanitizeNumeric(key, control.value);
          setValueDisplay(key, val);
          applyCustomizePatch({ [key]: val }, false);
        });
        control.addEventListener('change', () => {
          const val = sanitizeNumeric(key, control.value);
          setValueDisplay(key, val);
          applyCustomizePatch({ [key]: val }, true);
        });
      } else if (control.type === 'color') {
        control.addEventListener('input', () => {
          const hex = sanitizeHexColor(control.value, DEFAULT_SETTINGS[key]);
          applyCustomizePatch({ [key]: hex }, false);
        });
        control.addEventListener('change', () => {
          const hex = sanitizeHexColor(control.value, DEFAULT_SETTINGS[key]);
          applyCustomizePatch({ [key]: hex }, true);
        });
      } else if (control.type === 'text') {
        control.addEventListener('input', () => {
          applyCustomizePatch({ [key]: String(control.value || '').slice(0, 120) }, false);
        });
        control.addEventListener('change', () => {
          applyCustomizePatch({ [key]: String(control.value || '').slice(0, 120) }, true);
        });
      } else if (control.tagName === 'SELECT') {
        control.addEventListener('change', () => {
          const presetVal = VALID_FONT_PRESETS.has(control.value) ? control.value : 'default';
          applyCustomizePatch({ [key]: presetVal }, true);
        });
      } else {
        control.addEventListener('change', () => {
          if (control.type === 'checkbox') {
            const value = Boolean(control.checked);
            if (key === 'enabled') {
              syncInteractiveDisabled(value);
              scheduleStoragePatch({ enabled: value }, true);
              return;
            }
            if (STANDALONE_SETTINGS.has(key)) {
              // Independent of loadouts: saved as-is, never switches the preset to Custom.
              currentSettings[key] = value;
              scheduleStoragePatch({ [key]: value }, true);
              return;
            }
            applyCustomizePatch({ [key]: value }, true);
          } else if (control.type === 'radio' && control.checked) {
            const themeVal = VALID_THEMES.has(control.value) ? control.value : 'default';
            applyCustomizePatch({ [key]: themeVal }, true);
          }
        });
      }
    }

    for (const stepBtn of stepButtons) {
      stepBtn.addEventListener('click', () => {
        const key = stepBtn.getAttribute('data-step-for');
        const delta = Number(stepBtn.getAttribute('data-step'));
        if (!key || !(key in NUMERIC_BOUNDS) || !Number.isFinite(delta)) return;
        const nextVal = sanitizeNumeric(key, Number(currentSettings[key]) + delta);
        setValueDisplay(key, nextVal);
        for (const control of controls) {
          if (control.getAttribute('data-setting') === key) {
            control.value = String(nextVal);
          }
        }
        applyCustomizePatch({ [key]: nextVal }, true);
      });
    }

    for (const presetBtn of presetButtons) {
      presetBtn.addEventListener('click', () => {
        const presetId = presetBtn.getAttribute('data-theme-preset');
        const palette = CUSTOM_THEME_PRESETS[presetId];
        if (!palette) return;
        applyCustomizePatch({ ...palette }, true);
        applyToControls(currentSettings);
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        applyCustomizePatch({ ...TYPOGRAPHY_AND_COLOR_DEFAULTS }, true);
        applyToControls(currentSettings);
      });
    }

    if (targetDoc.defaultView && typeof targetDoc.defaultView.addEventListener === 'function') {
      targetDoc.defaultView.addEventListener('pagehide', flushStoragePatch);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      ENABLE_THEMES_PHASE_2,
      DEFAULT_SETTINGS,
      LOADOUT_PRESETS,
      TYPOGRAPHY_AND_COLOR_DEFAULTS,
      CUSTOM_THEME_PRESETS,
      SETTING_KEYS,
      CONTROL_SETTING_KEYS,
      STORAGE_DEBOUNCE_MS,
      hydratePopup,
      sendLiveSettingsToActiveTab,
    };
  }

  if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.storage?.sync) {
    document.addEventListener('DOMContentLoaded', () => hydratePopup(document, chrome.storage.sync, chrome.tabs));
  }
})();
