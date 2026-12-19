import { describe, expect, it } from 'vitest';
import { rendererCsp } from './renderer-csp';

describe('rendererCsp', () => {
  it('solo permite scripts propios y conexiones al servidor de esta ventana', () => {
    const csp = rendererCsp('http://127.0.0.1:3000');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self' http://127.0.0.1:3000 ws://127.0.0.1:3000");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('con HTTPS el tiempo real usa wss', () => {
    expect(rendererCsp('https://192.168.1.10:3443')).toContain('wss://192.168.1.10:3443');
  });
});
