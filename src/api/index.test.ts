// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { errMsg, getToken, setToken, AuthError, isAuthError } from './index';

describe('errMsg', () => {
  it('extracts message from Error', () => {
    expect(errMsg(new Error(' boom '))).toBe(' boom ');
  });

  it('stringifies non-Error values', () => {
    expect(errMsg('plain')).toBe('plain');
    expect(errMsg(42)).toBe('42');
    expect(errMsg(null)).toBe('null');
    expect(errMsg(undefined)).toBe('undefined');
  });
});

describe('token storage', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('returns empty string when no token stored', () => {
    expect(getToken()).toBe('');
  });

  it('round trips through sessionStorage', () => {
    setToken('secret-1');
    expect(getToken()).toBe('secret-1');
  });
});

describe('AuthError', () => {
  it('is distinguishable via isAuthError', () => {
    expect(isAuthError(new AuthError('x'))).toBe(true);
    expect(isAuthError(new Error('x'))).toBe(false);
    expect(isAuthError('x')).toBe(false);
  });
});
