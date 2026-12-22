#!/usr/bin/env node

/**
 * Regression tests for Mantitup-Org/vista#294:
 * ThemeProvider must not unmount/blow up when browser storage is unavailable
 * (sandboxed iframe => SecurityError) or full (QuotaExceededError).
 *
 * jsdom is not installed in packages/vista/node_modules, so this file builds a
 * minimal window/document stub and drives the real `ThemeProvider` component
 * through React's hook dispatcher, which genuinely executes its useEffect
 * bodies (mount effect, persist effect, media + storage listeners) and
 * re-renders on state updates, exactly like a real mount.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');

const React = require('react');

const {
  ThemeProvider,
  useTheme,
  applyTheme,
} = require('../../dist/theme/theme-provider.js');

const THEME_KEY = 'vista-theme';

// ---------------------------------------------------------------------------
// Minimal DOM
// ---------------------------------------------------------------------------

function createClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (n) => set.has(n),
    toggle: (n) => (set.has(n) ? (set.delete(n), false) : (set.add(n), true)),
    get value() {
      return [...set].join(' ');
    },
    _set: set,
  };
}

function createDocument() {
  const documentElement = {
    classList: createClassList(),
    dataset: {},
    style: {},
    getAttribute: () => null,
    setAttribute: () => {},
    removeAttribute: () => {},
  };
  return {
    documentElement,
    body: null,
    head: null,
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

/**
 * A window stub with a real event-target implementation for 'storage', plus a
 * controllable matchMedia whose 'change' listeners can be fired on demand.
 */
function createWindow({ matchMedia = true } = {}) {
  const listeners = new Map(); // type -> Set<fn>
  const mediaListeners = new Set();
  const mediaState = { matches: false, addEventListener: true };

  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) fn(event);
      return true;
    },
    listenerCount: (type) => listeners.get(type)?.size ?? 0,
  };

  if (matchMedia) {
    win.matchMedia = (query) => {
      const mql = {
        media: query,
        get matches() {
          return mediaState.matches;
        },
        onchange: null,
      };
      if (mediaState.addEventListener) {
        mql.addEventListener = (type, fn) => {
          if (type === 'change') mediaListeners.add(fn);
        };
        mql.removeEventListener = (type, fn) => {
          if (type === 'change') mediaListeners.delete(fn);
        };
      } else {
        mql.addListener = (fn) => mediaListeners.add(fn);
        mql.removeListener = (fn) => mediaListeners.delete(fn);
      }
      return mql;
    };
  }

  return {
    window: win,
    mediaListeners,
    mediaState,
    /** Flip prefers-color-scheme and fire the real 'change' listeners. */
    fireMediaChange(matches) {
      mediaState.matches = matches;
      for (const fn of [...mediaListeners]) fn({ matches, media: '(prefers-color-scheme: dark)' });
    },
    fireStorage(key, newValue) {
      win.dispatchEvent({ type: 'storage', key, newValue });
    },
  };
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
    _map: map,
  };
}

function withBrowserEnv(testFn) {
  return async (t) => {
    const doc = createDocument();
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    globalThis.document = doc;
    try {
      await testFn(t, doc);
    } finally {
      globalThis.document = previousDocument;
      globalThis.window = previousWindow;
    }
  };
}

// ---------------------------------------------------------------------------
// React hook dispatcher harness
// ---------------------------------------------------------------------------
// React 19 ships no public standalone hook dispatcher, and no jsdom / react
// test renderer is installed, so we install a small dispatcher on React's
// client internals. It implements exactly the hooks ThemeProvider uses and
// models real mount semantics: effects are collected on render and flushed
// afterwards, setState triggers a re-render, and non-empty dependency arrays
// are compared by identity (so effects re-run only when deps actually change).

function installDispatcher() {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const previous = internals.H;
  const state = {
    hookStores: new Map(), // component path -> hook array
    hooks: [],
    index: 0,
    effects: [],
    renders: 0,
    effectEntries: new Map(), // "path:index" -> { deps, cleanup }
    currentPath: 'root',
  };
  let forceUpdate = () => {};

  const depsChanged = (prev, next) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    return next.some((dep, i) => !Object.is(dep, prev[i]));
  };

  function getStore(path) {
    if (!state.hookStores.has(path)) {
      state.hookStores.set(path, []);
    }
    return state.hookStores.get(path);
  }

  internals.H = {
    useState(initial) {
      const i = state.index++;
      if (!state.hooks[i]) {
        state.hooks[i] = {
          value: typeof initial === 'function' ? initial() : initial,
        };
      }
      const hook = state.hooks[i];
      const setState = (next) => {
        const nextValue = typeof next === 'function' ? next(hook.value) : next;
        if (Object.is(nextValue, hook.value)) return;
        hook.value = nextValue;
        forceUpdate();
      };
      return [hook.value, setState];
    },
    useRef(initial) {
      const i = state.index++;
      if (!state.hooks[i]) state.hooks[i] = { ref: { current: initial } };
      return state.hooks[i].ref;
    },
    useMemo(factory, deps) {
      const i = state.index++;
      const hook = state.hooks[i];
      if (!hook || depsChanged(hook.deps, deps)) {
        state.hooks[i] = { value: factory(), deps };
      }
      return state.hooks[i].value;
    },
    useCallback(fn, deps) {
      const i = state.index++;
      const hook = state.hooks[i];
      if (!hook || depsChanged(hook.deps, deps)) {
        state.hooks[i] = { value: fn, deps };
      }
      return state.hooks[i].value;
    },
    useContext(context) {
      return context._currentValue;
    },
    useEffect(fn, deps) {
      const i = state.index++;
      state.effects.push({ key: `${state.currentPath}:${i}`, fn, deps, kind: 'effect' });
    },
    useLayoutEffect(fn, deps) {
      const i = state.index++;
      state.effects.push({ key: `${state.currentPath}:${i}`, fn, deps, kind: 'layout' });
    },
  };

  function renderNode(node, path) {
    if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((child, idx) => renderNode(child, `${path}[${idx}]`));
    }
    if (typeof node !== 'object' || !node.type) {
      return node;
    }
    const { type, props } = node;
    // React 19 Context rendered as <Ctx value={...}>, React <=18 as <Ctx.Provider value={...}>.
    const typeOf = type.$$typeof;
    if (typeOf === Symbol.for('react.context') || typeOf === Symbol.for('react.provider')) {
      const ctx = type._context || type;
      const prevVal = ctx._currentValue;
      ctx._currentValue = props.value;
      try {
        return renderNode(props.children, `${path}.ctx`);
      } finally {
        ctx._currentValue = prevVal;
      }
    }
    if (typeof type === 'function') {
      state.currentPath = path;
      state.hooks = getStore(path);
      state.index = 0;
      const rendered = type(props);
      return renderNode(rendered, `${path}/${type.name || 'anon'}`);
    }
    return renderNode(props && props.children, `${path}.el`);
  }

  function flushEffects() {
    const pending = state.effects;
    state.effects = [];
    for (const entry of pending) {
      const prev = state.effectEntries.get(entry.key);
      if (prev && prev.deps && !depsChanged(prev.deps, entry.deps)) continue;
      if (prev && prev.cleanup) {
        prev.cleanup();
        prev.cleanup = undefined;
      }
      const cleanup = entry.fn();
      state.effectEntries.set(entry.key, {
        deps: entry.deps,
        cleanup: typeof cleanup === 'function' ? cleanup : undefined,
      });
    }
  }

  let isRendering = false;
  let dirty = false;

  const harness = {
    state,
    /** Render a component element tree recursively and flush its effects. */
    render(element) {
      function renderRoot() {
        if (isRendering) {
          dirty = true;
          return;
        }
        isRendering = true;
        try {
          let guard = 0;
          do {
            dirty = false;
            state.effects = [];
            state.renders += 1;
            harness.lastRender = renderNode(element, 'root');
            flushEffects();
            guard += 1;
          } while (dirty && guard < 10);
        } finally {
          isRendering = false;
        }
      }
      forceUpdate = renderRoot;
      renderRoot();
      return harness.lastRender;
    },
    /** Flush effects queued by the last render (used after state updates). */
    flush() {
      flushEffects();
    },
    unmount() {
      for (const entry of state.effectEntries.values()) {
        if (entry && typeof entry.cleanup === 'function') entry.cleanup();
      }
      state.effectEntries.clear();
      state.hookStores.clear();
      state.hooks = [];
    },
    restore() {
      internals.H = previous;
    },
  };

  return harness;
}

/** Mounts <ThemeProvider> with a probe child that captures the context value. */
function mountThemeProvider({ children = null, ...props } = {}) {
  const harness = installDispatcher();
  const captured = { value: null };

  function Probe() {
    captured.value = useTheme();
    return null;
  }

  function Root() {
    return React.createElement(
      ThemeProvider,
      props,
      React.createElement(Probe),
      children
    );
  }

  harness.render(React.createElement(Root));
  // Mount effect sets state -> re-render -> deps effect. Flush any remaining.
  harness.flush();
  harness.flush();

  return { harness, captured };
}

// ---------------------------------------------------------------------------
// 1. Sandboxed iframe: reading window.localStorage throws SecurityError
// ---------------------------------------------------------------------------

test(
  'sandboxed iframe: mounts with defaultTheme="light" and setTheme("dark") does not throw',
  withBrowserEnv(async (t, doc) => {
    const env = createWindow();
    // Throw on *any* access to window.localStorage, like a sandboxed frame.
    Object.defineProperty(env.window, 'localStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
      configurable: true,
    });
    globalThis.window = env.window;

    let mountResult;
    assert.doesNotThrow(() => {
      mountResult = mountThemeProvider({ defaultTheme: 'light' });
    }, 'ThemeProvider must not throw when localStorage access is blocked');

    const { harness, captured } = mountResult;

    assert.equal(captured.value.theme, 'light', 'defaultTheme fallback must be used');
    assert.equal(captured.value.mounted, true, 'provider must reach mounted state');
    assert.equal(doc.documentElement.dataset.theme, 'light');
    assert.ok(doc.documentElement.classList.contains('light'));
    assert.ok(!doc.documentElement.classList.contains('dark'));

    // setTheme triggers the persist effect, which must swallow the SecurityError.
    assert.doesNotThrow(() => captured.value.setTheme('dark'));
    harness.flush();
    harness.flush();

    assert.equal(captured.value.theme, 'dark');
    assert.equal(doc.documentElement.dataset.theme, 'dark');
    assert.ok(doc.documentElement.classList.contains('dark'));
    assert.ok(!doc.documentElement.classList.contains('light'));
    assert.equal(doc.documentElement.style.colorScheme, 'dark');

    harness.unmount();
    harness.restore();
  })
);

// ---------------------------------------------------------------------------
// 2. Full quota: setItem throws QuotaExceededError
// ---------------------------------------------------------------------------

test(
  'full quota: light -> dark does not throw and media change does not clobber dark',
  withBrowserEnv(async (t, doc) => {
    const env = createWindow();
    // Seed stale 'system' on disk: the old localStorage-reading media handler
    // would revert an in-memory 'dark' selection back to 'system' on media change.
    const storage = createMemoryStorage({ [THEME_KEY]: 'system' });
    storage.setItem = () => {
      throw new DOMException('quota', 'QuotaExceededError');
    };
    env.window.localStorage = storage;
    globalThis.window = env.window;

    let mountResult;
    assert.doesNotThrow(() => {
      mountResult = mountThemeProvider({ defaultTheme: 'light' });
    });

    const { harness, captured } = mountResult;
    assert.equal(captured.value.theme, 'system');
    assert.equal(doc.documentElement.dataset.theme, 'system');

    assert.doesNotThrow(() => captured.value.setTheme('dark'));
    harness.flush();
    harness.flush();

    assert.equal(captured.value.theme, 'dark');
    assert.equal(doc.documentElement.dataset.theme, 'dark');
    assert.equal(doc.documentElement.style.colorScheme, 'dark');
    assert.ok(doc.documentElement.classList.contains('dark'));
    // Nothing was persisted (quota full) - storage still holds the stale 'system'.
    assert.equal(storage._map.get(THEME_KEY), 'system');

    // Regression: firing matchMedia 'change' must consult themeRef ('dark'),
    // never the stale 'system' value still sitting in localStorage.
    assert.doesNotThrow(() => env.fireMediaChange(true));
    assert.equal(
      doc.documentElement.dataset.theme,
      'dark',
      'media change must not clobber the in-memory dark selection'
    );
    assert.ok(doc.documentElement.classList.contains('dark'));

    assert.doesNotThrow(() => env.fireMediaChange(false));
    assert.equal(doc.documentElement.dataset.theme, 'dark');
    assert.ok(doc.documentElement.classList.contains('dark'));

    harness.unmount();
    harness.restore();
  })
);

// ---------------------------------------------------------------------------
// 3. Active theme 'system' with throwing localStorage
// ---------------------------------------------------------------------------

test(
  'system theme + throwing localStorage: media change applies system cleanly',
  withBrowserEnv(async (t, doc) => {
    const env = createWindow();
    Object.defineProperty(env.window, 'localStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
      configurable: true,
    });
    globalThis.window = env.window;

    const { harness, captured } = mountThemeProvider({ defaultTheme: 'system' });
    assert.equal(captured.value.theme, 'system');

    // mediaState.matches starts false, so getSystemTheme() resolves to 'light'
    // on mount until matchMedia flips to dark.
    assert.equal(doc.documentElement.dataset.theme, 'system');
    assert.ok(doc.documentElement.classList.contains('light'));

    assert.doesNotThrow(
      () => env.fireMediaChange(true),
      'media change must not touch localStorage for the system theme'
    );
    assert.equal(doc.documentElement.dataset.theme, 'system');
    assert.equal(doc.documentElement.style.colorScheme, 'dark');
    assert.ok(doc.documentElement.classList.contains('dark'));

    assert.doesNotThrow(() => env.fireMediaChange(false));
    assert.equal(doc.documentElement.dataset.theme, 'system');

    // And explicitly switching to a concrete theme still works.
    assert.doesNotThrow(() => captured.value.setTheme('light'));
    harness.flush();
    harness.flush();
    assert.equal(captured.value.theme, 'light');
    assert.equal(doc.documentElement.dataset.theme, 'light');

    harness.unmount();
    harness.restore();
  })
);

// ---------------------------------------------------------------------------
// 4. Normal localStorage: reads, writes, and storage events
// ---------------------------------------------------------------------------

test(
  'normal localStorage: reads stored theme, writes vista-theme, responds to storage events',
  withBrowserEnv(async (t, doc) => {
    const env = createWindow();
    const storage = createMemoryStorage({ [THEME_KEY]: 'dark' });
    env.window.localStorage = storage;
    globalThis.window = env.window;

    const { harness, captured } = mountThemeProvider({ defaultTheme: 'light' });

    // Mount effect read the persisted value instead of the fallback.
    assert.equal(captured.value.theme, 'dark', 'stored theme must win over defaultTheme');
    assert.equal(doc.documentElement.dataset.theme, 'dark');
    assert.equal(storage._map.get(THEME_KEY), 'dark');

    // Writes go through to storage under the documented key.
    assert.doesNotThrow(() => captured.value.setTheme('light'));
    harness.flush();
    harness.flush();
    assert.equal(captured.value.theme, 'light');
    assert.equal(storage._map.get(THEME_KEY), 'light');
    assert.equal(doc.documentElement.dataset.theme, 'light');

    // cycleTheme works and persists too.
    captured.value.cycleTheme();
    harness.flush();
    harness.flush();
    assert.equal(captured.value.theme, 'dark');
    assert.equal(storage._map.get(THEME_KEY), 'dark');

    // Cross-tab 'storage' events are honoured - including when matchMedia is absent.
    env.fireStorage(THEME_KEY, 'system');
    harness.flush();
    harness.flush();
    assert.equal(captured.value.theme, 'system');
    assert.equal(doc.documentElement.dataset.theme, 'system');

    // Unrelated keys are ignored.
    env.fireStorage('something-else', 'dark');
    harness.flush();
    harness.flush();
    assert.equal(captured.value.theme, 'system');

    // Storage listener is registered and cleaned up on unmount.
    assert.ok(env.window.listenerCount('storage') >= 1);
    harness.unmount();
    assert.equal(env.window.listenerCount('storage'), 0, 'storage listener must be removed');

    harness.restore();
  })
);

test(
  'missing matchMedia: provider still mounts, applies theme and handles storage events',
  withBrowserEnv(async (t, doc) => {
    const env = createWindow({ matchMedia: false });
    const storage = createMemoryStorage();
    env.window.localStorage = storage;
    globalThis.window = env.window;

    const { harness, captured } = mountThemeProvider({ defaultTheme: 'dark' });
    assert.equal(captured.value.theme, 'dark');
    assert.equal(doc.documentElement.dataset.theme, 'dark');
    assert.equal(storage._map.get(THEME_KEY), 'dark');

    env.fireStorage(THEME_KEY, 'light');
    harness.flush();
    harness.flush();
    assert.equal(captured.value.theme, 'light');
    assert.equal(doc.documentElement.dataset.theme, 'light');

    assert.ok(env.window.listenerCount('storage') >= 1);
    harness.unmount();
    harness.restore();
  })
);

test('applyTheme is a no-op without a document (SSR safety)', () => {
  const previousDocument = globalThis.document;
  delete globalThis.document;
  try {
    assert.doesNotThrow(() => applyTheme('dark'));
  } finally {
    globalThis.document = previousDocument;
  }
});
