import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  parseThemeMode,
  resolveTheme,
} from '@/lib/theme';

function runInitScript(options: {
  storedValue?: string | null;
  throwOnStorage?: boolean;
  systemPrefersDark?: boolean;
}) {
  const classes = new Set<string>();
  const style: { colorScheme?: string } = {};

  const sandbox = {
    window: {
      matchMedia: (query: string) => ({
        matches:
          query === '(prefers-color-scheme: dark)'
            ? Boolean(options.systemPrefersDark)
            : false,
      }),
    },
    document: {
      documentElement: {
        style,
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force) {
              classes.add(name);
              return true;
            }
            classes.delete(name);
            return false;
          },
        },
      },
    },
    localStorage: {
      getItem: (key: string) => {
        if (options.throwOnStorage) throw new Error('SecurityError');
        return key === THEME_STORAGE_KEY ? (options.storedValue ?? null) : null;
      },
    },
  };

  vm.runInNewContext(THEME_INIT_SCRIPT, sandbox);
  return {
    isDark: classes.has('dark'),
    colorScheme: style.colorScheme,
  };
}

// parseThemeMode
assert.equal(parseThemeMode('dark'), 'dark');
assert.equal(parseThemeMode('light'), 'light');
assert.equal(parseThemeMode('system'), 'system');
assert.equal(parseThemeMode(null), 'light');
assert.equal(parseThemeMode(undefined), 'light');
assert.equal(parseThemeMode('midnight'), 'light');
assert.equal(parseThemeMode(123), 'light');

// resolveTheme
assert.equal(resolveTheme('light', false), 'light');
assert.equal(resolveTheme('light', true), 'light');
assert.equal(resolveTheme('dark', false), 'dark');
assert.equal(resolveTheme('dark', true), 'dark');
assert.equal(resolveTheme('system', false), 'light');
assert.equal(resolveTheme('system', true), 'dark');

// THEME_INIT_SCRIPT
assert.deepEqual(runInitScript({ storedValue: 'dark', systemPrefersDark: false }), {
  isDark: true,
  colorScheme: 'dark',
});
assert.deepEqual(runInitScript({ storedValue: 'light', systemPrefersDark: true }), {
  isDark: false,
  colorScheme: 'light',
});
assert.deepEqual(runInitScript({ storedValue: 'system', systemPrefersDark: true }), {
  isDark: true,
  colorScheme: 'dark',
});
assert.deepEqual(runInitScript({ storedValue: 'system', systemPrefersDark: false }), {
  isDark: false,
  colorScheme: 'light',
});
assert.deepEqual(runInitScript({ storedValue: null, systemPrefersDark: false }), {
  isDark: false,
  colorScheme: 'light',
});
assert.deepEqual(runInitScript({ storedValue: null, systemPrefersDark: true }), {
  isDark: false,
  colorScheme: 'light',
});
assert.deepEqual(runInitScript({ storedValue: 'invalid', systemPrefersDark: false }), {
  isDark: false,
  colorScheme: 'light',
});
assert.deepEqual(runInitScript({ throwOnStorage: true, systemPrefersDark: true }), {
  isDark: false,
  colorScheme: undefined,
});

console.log('theme.test.ts: all assertions passed');
