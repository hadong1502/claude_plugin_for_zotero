// The showThinking preference (#16): "Show Claude's thinking and steps", a
// boolean on by default. Zotero.Prefs is faked with an in-memory map of full
// Gecko keys, as in prefs.test.ts.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PREF_DEFAULTS, PREF_KEYS } from '../../src/core/prefs-schema';
import { getPref, setPref } from '../../src/modules/prefs';

let store: Map<string, string | number | boolean>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('Zotero', {
    Prefs: {
      get: (key: string, global?: boolean) => (global ? store.get(key) : undefined),
      set: (key: string, value: string | number | boolean, global?: boolean) => {
        if (global) store.set(key, value);
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('showThinking preference (#16)', () => {
  it('defaults to true', () => {
    expect(PREF_DEFAULTS.showThinking).toBe(true);
  });

  it('lives under the plugin branch', () => {
    expect(PREF_KEYS.showThinking).toBe('extensions.claude-for-zotero.showThinking');
  });

  it('addon/prefs.js declares it true', () => {
    const source = readFileSync(new URL('../../addon/prefs.js', import.meta.url), 'utf-8');
    expect(source).toMatch(/^pref\("extensions\.claude-for-zotero\.showThinking", true\);\s*$/m);
  });

  it('reads as true when nothing is stored', () => {
    expect(getPref('showThinking')).toBe(true);
  });

  it('reads a stored false as false', () => {
    store.set('extensions.claude-for-zotero.showThinking', false);
    expect(getPref('showThinking')).toBe(false);
  });

  it('a malformed stored value reads as the default', () => {
    store.set('extensions.claude-for-zotero.showThinking', 'no');
    expect(getPref('showThinking')).toBe(true);
  });

  it('setPref stores false on the plugin branch', () => {
    setPref('showThinking', false);
    expect(store.get('extensions.claude-for-zotero.showThinking')).toBe(false);
  });
});
