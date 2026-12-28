import { createExtractionModel, describeModel } from './adapters/create-extraction-model.js';
import { buildApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { HandoverCache } from './services/handover-cache.js';

const { port, trustedProxyHops, llm, limits } = readConfig();
const modelInfo = describeModel(llm);
const app = buildApp({
  trustedProxyHops,
  handover: {
    model: createExtractionModel(llm),
    modelInfo,
    limits,
    cache: new HandoverCache({
      maxResults: limits.maxCachedResults,
      modelIdentity: JSON.stringify(modelInfo),
    }),
  },
});

try {
  // Hosts such as Render only reach the server on all interfaces, not on localhost.
  await app.listen({ port, host: '0.0.0.0' });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    // A plain message is easier to act on than a stack trace.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
