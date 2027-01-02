import assert from 'node:assert/strict';
import test from 'node:test';
import { candidateRuntime } from '../scripts/lib/candidate-runtime.mjs';
import { candidateConfig } from '../scripts/candidate-config.mjs';

const free = () => ({ main: 'bundle/free-runtime.js', no_bundle: true,
  durable_objects: { bindings: [{ name: 'FREE_MAIL_RUNTIME', class_name: 'FreeMailRuntime' }] },
  migrations: [{ tag: 'free-runtime-v1', new_sqlite_classes: ['FreeMailRuntime'] }] });

test('artifact runtime follows the prebuilt entry, local object binding and SQLite migration', () => {
  assert.deepEqual(candidateRuntime({ main: 'bundle/index.js', no_bundle: true }), { runtime: 'stateless', entry: 'bundle/index.js' });
  assert.deepEqual(candidateRuntime(free()), { runtime: 'durable', entry: 'bundle/free-runtime.js' });
  assert.match(candidateConfig('main="src/free-runtime.js"', { entry: 'free-runtime.js' }), /bundle\/free-runtime.js/);
  assert.throws(() => candidateConfig('main="src/index.js"', { entry: '../unreviewed.js' }), /Unexpected/);
});

test('missing, external or mismatched runtime components fail closed', () => {
  for (const config of [
    { ...free(), main: 'bundle/index.js' }, { ...free(), main: '../free-runtime.js' },
    { ...free(), no_bundle: false }, { ...free(), durable_objects: {} }, { ...free(), migrations: [] },
    { ...free(), migrations: [{ tag: 'free-runtime-v1', new_classes: ['FreeMailRuntime'] }] },
    { ...free(), migrations: [...free().migrations, { tag: 'other' }] },
    ...['script_name', 'environment', 'class_name', 'name'].map(key => ({ ...free(),
      durable_objects: { bindings: [{ ...free().durable_objects.bindings[0], [key]: 'unreviewed' }] } })),
    ...['new_classes', 'deleted_classes', 'renamed_classes', 'transferred_classes'].map(key => ({ ...free(),
      migrations: [{ ...free().migrations[0], [key]: [] }] }))
  ]) assert.throws(() => candidateRuntime(config), /candidate|Candidate/);
});
