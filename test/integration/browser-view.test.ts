import { readdirSync, readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

describe('the browser view', () => {
  let app: FastifyInstance;
  const get = (url: string) => app.inject({ method: 'GET', url });

  beforeEach(() => {
    app = buildApp({ logger: false });
  });
  afterEach(async () => {
    await app.close();
  });

  it('is served at the root', async () => {
    const response = await get('/');

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('<!doctype html>');
  });

  it('finds every script and style that the page and its scripts refer to', async () => {
    const page = (await get('/')).body;
    const linked = [...page.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1] ?? '');
    const imported = readdirSync('public')
      .filter((file) => file.endsWith('.js'))
      .flatMap((file) => [...readFileSync(`public/${file}`, 'utf8').matchAll(/from '\.\/([^']+)'/g)])
      .map((match) => `/${match[1] ?? ''}`);

    expect(linked.length).toBeGreaterThan(1);
    for (const url of [...linked, ...imported]) {
      expect(url, 'only files of our own').toMatch(/^\/[\w.-]+$/);
      expect((await get(url)).statusCode, url).toBe(200);
    }
  });

  it('hides the running seconds from screen readers, which would repeat them every second', async () => {
    expect((await get('/')).body).toMatch(/<p id="elapsed"[^>]*aria-hidden="true"/);
  });

  it('forbids scripts from anywhere else, and scripts inside the page', async () => {
    const policy = String((await get('/')).headers['content-security-policy']);

    expect(policy).toContain("default-src 'self'");
    expect(policy).not.toContain('unsafe');
  });

  it.each(['/.env', '/package.json', '/../package.json', '/%2e%2e/.env', '/data/events.json', '/nothing.js'])(
    'does not serve %s',
    async (url) => {
      const response = await get(url);

      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: 'not_found' } });
    },
  );
});

describe('the browser code', () => {
  const files = readdirSync('public').map((name) => ({ name, content: readFileSync(`public/${name}`, 'utf8') }));

  it.each([
    ['writes HTML from text', /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|DOMParser|srcdoc/],
    ['runs text as code', /\beval\(|new Function|\son\w+=|javascript:/],
    ['uses the timezone of the computer', /toLocale|getTimezoneOffset|\.get(?:FullYear|Month|Date|Day|Hours|Minutes)\(|Intl\./],
    ['claims that everything is fine', /all clear|nothing to do|everything is (?:fine|ok)/i],
  ])('never %s', (_name, forbidden) => {
    for (const { name, content } of files) expect(content, name).not.toMatch(forbidden);
  });
});
