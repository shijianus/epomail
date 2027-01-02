import { createRequire } from 'node:module';
import path from 'node:path';

const requireWorker = createRequire(new URL('../../mail-worker/package.json', import.meta.url));

// Read the deployment configuration with the same parser used by Wrangler.
// Runtime selection belongs to the artifact, rather than the caller's flags.
export function candidateRuntime(config) {
  const entries = { 'bundle/index.js': 'stateless', 'bundle/free-runtime.js': 'durable' };
  const runtime = Object.hasOwn(entries, config.main) ? entries[config.main] : undefined;
  if (!runtime || config.no_bundle !== true) throw new Error('Candidate requires a reviewed, prebuilt runtime entry');
  const bindings = config.durable_objects?.bindings ?? [];
  const migrations = config.migrations ?? [];
  if (!Array.isArray(bindings) || !Array.isArray(migrations)) throw new Error('Invalid candidate object configuration');
  if (runtime === 'durable') {
    if (bindings.length !== 1 || bindings[0].name !== 'FREE_MAIL_RUNTIME'
        || bindings[0].class_name !== 'FreeMailRuntime' || bindings[0].script_name !== undefined
        || bindings[0].environment !== undefined
        || migrations.length !== 1 || migrations[0].tag !== 'free-runtime-v1'
        || JSON.stringify(migrations[0].new_sqlite_classes) !== '["FreeMailRuntime"]'
        || ['new_classes', 'deleted_classes', 'renamed_classes', 'transferred_classes'].some(key => migrations[0][key] !== undefined)) {
      throw new Error('Free candidate requires its local SQLite object and reviewed migration');
    }
  } else if (bindings.length || migrations.length) {
    throw new Error('Stateless candidate cannot declare object bindings or migrations');
  }
  return { runtime, entry: config.main };
}

export function readCandidateRuntime(directory) {
  const { experimental_readRawConfig } = requireWorker('wrangler');
  const { rawConfig } = experimental_readRawConfig({ config: path.resolve(directory, 'wrangler.toml') });
  return candidateRuntime(rawConfig);
}
