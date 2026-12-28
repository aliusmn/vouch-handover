import { z } from 'zod';

const requiredText = z.string({ error: 'is required' });

const wholeNumber = (defaultValue: number, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .regex(/^\d+$/, 'must be a whole number above zero')
    .transform(Number)
    .refine((value) => value > 0 && value <= max, {
      error:
        max === Number.MAX_SAFE_INTEGER
          ? 'must be a whole number above zero'
          : `must be a whole number from 1 to ${String(max)}`,
    })
    .default(defaultValue);

const settingsSchema = z.object({
  LLM_PROVIDER: z.enum(['anthropic', 'openai'], {
    error: ({ input }) => (input === undefined ? 'is required' : 'must be anthropic or openai'),
  }),
  LLM_MODEL: requiredText,
  // Taken from the variable of the chosen provider.
  apiKey: requiredText,
  PORT: wholeNumber(3000, 65_535),
  TRUSTED_PROXY_HOPS: z
    .string()
    .regex(/^\d{1,2}$/, 'must be a whole number, or zero')
    .transform(Number)
    .default(0),
  MAX_REQUEST_MB: wholeNumber(1),
  REQUESTS_PER_MINUTE: wholeNumber(10),
  // Node fires a timer at once when its delay is too long, so this needs an upper limit.
  MODEL_TIMEOUT_SECONDS: wholeNumber(120, 600),
  MAX_CACHED_RESULTS: wholeNumber(100),
});

const configSchema = settingsSchema.transform((settings) => ({
  port: settings.PORT,
  trustedProxyHops: settings.TRUSTED_PROXY_HOPS,
  llm: {
    provider: settings.LLM_PROVIDER,
    model: settings.LLM_MODEL,
    apiKey: settings.apiKey,
  },
  limits: {
    maxRequestBytes: settings.MAX_REQUEST_MB * 1024 * 1024,
    requestsPerMinute: settings.REQUESTS_PER_MINUTE,
    modelTimeoutMs: settings.MODEL_TIMEOUT_SECONDS * 1000,
    maxCachedResults: settings.MAX_CACHED_RESULTS,
  },
}));

export type Config = z.infer<typeof configSchema>;

// Throws one error that names every wrong setting. It never repeats a value, because a key may
// have been put in the wrong variable.
export function loadConfig(env: Record<string, string | undefined>): Config {
  const values = withoutEmptyValues(env);
  const keyName = values.LLM_PROVIDER === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
  const result = configSchema.safeParse({ ...values, apiKey: values[keyName] });
  if (result.success) return result.data;

  const problems = result.error.issues.map(({ path, message }) => {
    const name = path.join('.');
    return `- ${name === 'apiKey' ? keyName : name} ${message}`;
  });
  throw new Error(`Some settings are wrong:\n${problems.join('\n')}`);
}

function withoutEmptyValues(env: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) => {
      const trimmed = value?.trim();
      return trimmed ? [[name, trimmed]] : [];
    }),
  );
}
