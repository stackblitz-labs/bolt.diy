import { expect, it } from 'vitest';
import { collectSystemInfo } from './debug-environment';

it('reports writable storage without overwriting existing values', async () => {
  localStorage.setItem('test', 'local value');
  sessionStorage.setItem('test', 'session value');
  localStorage.setItem('bolt_debug_storage_probe', 'existing value');

  try {
    const info = await collectSystemInfo();
    expect(info).toMatchObject({ localStorageEnabled: true, sessionStorageEnabled: true });
    expect(localStorage.getItem('test')).toBe('local value');
    expect(sessionStorage.getItem('test')).toBe('session value');
    expect(localStorage.getItem('bolt_debug_storage_probe')).toBe('existing value');
    expect(sessionStorage.getItem('bolt_debug_storage_probe')).toBeNull();
  } finally {
    localStorage.removeItem('test');
    sessionStorage.removeItem('test');
    localStorage.removeItem('bolt_debug_storage_probe');
  }
});
