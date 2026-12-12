import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSceneTarget } from '../src/scene/index.mjs';

test('a failed static map load leaves no scene nodes on the host', async (t) => {
  const nodes = new Set();
  const host = {
    append(node) {
      nodes.add(node);
    },
  };
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = {
    createElement: () => ({
      style: {},
      append() {},
      remove() {
        nodes.delete(this);
      },
      set src(value) {
        queueMicrotask(() => this.onerror());
      },
    }),
    createElementNS: () => ({ style: {}, setAttribute() {} }),
  };
  const config = { imageUrl: 'missing.png', geoBounds: [-1, -1, 1, 1] };
  await assert.rejects(createSceneTarget(host, { provider: 'static', config }), /image failed/);
  assert.equal(nodes.size, 0);
});
