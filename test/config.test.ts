import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const KEY = 'test-key-that-must-stay-secret';
const required = { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'some-model', ANTHROPIC_API_KEY: KEY };

function startupError(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof Error) return error.message;
  }
  throw new Error('Expected the settings to be rejected');
}

describe('loadConfig', () => {
  it('needs only the provider, model and key, and uses the limits from the spec', () => {
    expect(loadConfig(required)).toEqual({
      port: 3000,
      trustedProxyHops: 0,
      llm: { provider: 'anthropic', model: 'some-model', apiKey: KEY },
      limits: {
        maxRequestBytes: 1024 * 1024,
        requestsPerMinute: 10,
        modelTimeoutMs: 120_000,
        maxCachedResults: 100,
      },
    });
  });

  it('reads every other setting', () => {
    const config = loadConfig({
      ...required,
      PORT: '8080',
      MAX_REQUEST_MB: '2',
      REQUESTS_PER_MINUTE: '30',
      MODEL_TIMEOUT_SECONDS: '90',
      MAX_CACHED_RESULTS: '5',
    });

    expect(config).toMatchObject({
      port: 8080,
      limits: {
        maxRequestBytes: 2 * 1024 * 1024, requestsPerMinute: 30, modelTimeoutMs: 90_000, maxCachedResults: 5,
      },
    });
  });

  it('ignores spaces around a value, and variables it does not know', () => {
    const config = loadConfig({ ...required, LLM_MODEL: ' some-model ', PATH: '/usr/bin' });

    expect(config.llm.model).toBe('some-model');
  });

  describe('stops with a message that names the variable', () => {
    it.each(['LLM_PROVIDER', 'LLM_MODEL', 'ANTHROPIC_API_KEY'])('when %s is missing or empty', (name) => {
      for (const value of [undefined, '', '  ']) {
        const message = startupError({ ...required, [name]: value });

        expect(message).toContain(name);
        expect(message).toMatch(/required/i);
      }
    });

    it.each(['OpenAI', 'Anthropic', 'other'])('when the provider is %s, saying what is supported', (provider) => {
      const message = startupError({ ...required, LLM_PROVIDER: provider });

      expect(message).toContain('LLM_PROVIDER');
      expect(message).toContain('anthropic');
    });

    it.each(['PORT', 'MAX_REQUEST_MB', 'REQUESTS_PER_MINUTE', 'MODEL_TIMEOUT_SECONDS', 'MAX_CACHED_RESULTS'])(
      'when %s is not a whole number above zero',
      (name) => {
        for (const value of ['ten', '1.5', '-1', '0', '10s', '1e3']) {
          expect(startupError({ ...required, [name]: value })).toContain(name);
        }
      },
    );

    it('when the port does not exist', () => {
      expect(startupError({ ...required, PORT: '70000' })).toContain('PORT');
    });

    it('when the model may take longer than ten minutes', () => {
      expect(startupError({ ...required, MODEL_TIMEOUT_SECONDS: '601' })).toMatch(/MODEL_TIMEOUT_SECONDS .* 600/);
      expect(loadConfig({ ...required, MODEL_TIMEOUT_SECONDS: '600' }).limits.modelTimeoutMs).toBe(600_000);
    });

    it('for every problem at once', () => {
      const message = startupError({ LLM_PROVIDER: 'anthropic', PORT: 'x' });

      for (const name of ['LLM_MODEL', 'ANTHROPIC_API_KEY', 'PORT']) expect(message).toContain(name);
    });
  });

  it('trusts no proxy unless told how many there are', () => {
    expect(loadConfig(required)).toMatchObject({ trustedProxyHops: 0 });
    expect(loadConfig({ ...required, TRUSTED_PROXY_HOPS: '0' })).toMatchObject({ trustedProxyHops: 0 });
    expect(loadConfig({ ...required, TRUSTED_PROXY_HOPS: '2' })).toMatchObject({ trustedProxyHops: 2 });
    for (const value of ['true', '-1', '1.5']) {
      expect(startupError({ ...required, TRUSTED_PROXY_HOPS: value })).toContain('TRUSTED_PROXY_HOPS');
    }
  });

  describe('with OpenAI', () => {
    const openai = { LLM_PROVIDER: 'openai', LLM_MODEL: 'some-model', OPENAI_API_KEY: KEY };

    it('needs only the key of OpenAI', () => {
      expect(loadConfig(openai).llm).toEqual({ provider: 'openai', model: 'some-model', apiKey: KEY });
    });

    it('does not accept the key of the other provider', () => {
      const message = startupError({ ...openai, OPENAI_API_KEY: undefined, ANTHROPIC_API_KEY: KEY });

      expect(message).toMatch(/OPENAI_API_KEY is required/);
      expect(message).not.toContain('ANTHROPIC_API_KEY');
    });

    it('ignores a key that is set for the provider that is not used', () => {
      expect(loadConfig({ ...required, OPENAI_API_KEY: 'other' }).llm.apiKey).toBe(KEY);
      expect(loadConfig({ ...openai, ANTHROPIC_API_KEY: 'other' }).llm.apiKey).toBe(KEY);
    });
  });

  it('uses the default for an optional setting that is left empty', () => {
    expect(loadConfig({ ...required, PORT: '' }).port).toBe(3000);
  });

  it('never repeats a value, in case a key was put in the wrong place', () => {
    expect(startupError({ ...required, LLM_PROVIDER: KEY, PORT: KEY, MAX_REQUEST_MB: KEY })).not.toContain(KEY);
  });
});
