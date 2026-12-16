#!/usr/bin/env node

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { InMemoryVectorStore, createRetrieverTool } = require('../../dist/ai/rag.js');

test('InMemoryVectorStore.search skips documents with a different vector dimension', () => {
  const store = new InMemoryVectorStore();
  store.addDocuments([
    { id: 'old', text: 'old index', vector: [1, 0, 0] },
    { id: 'current', text: 'new index', vector: [-1, 0] },
  ]);

  const matches = store.search([1, 0], 1);
  assert.deepEqual(matches.map((m) => m.id), ['current']);
  assert.equal(matches[0].score, -1);
});

test('InMemoryVectorStore.search returns no matches for an empty query vector', () => {
  const store = new InMemoryVectorStore();
  store.addDocuments([
    { id: 'old', text: 'old index', vector: [1, 0, 0] },
    { id: 'current', text: 'new index', vector: [-1, 0] },
  ]);

  assert.deepEqual(store.search([], 1), []);
});

test('InMemoryVectorStore.search skips empty document vectors but keeps orthogonal matches', () => {
  const store = new InMemoryVectorStore();
  store.addDocuments([
    { id: 'empty', text: 'no embedding', vector: [] },
    { id: 'orthogonal', text: 'orthogonal vector', vector: [0, 1] },
    { id: 'aligned', text: 'aligned vector', vector: [1, 0] },
  ]);

  const matches = store.search([1, 0], 3);
  assert.deepEqual(matches.map((m) => m.id), ['aligned', 'orthogonal']);
  assert.equal(matches[1].score, 0);
});

test('InMemoryVectorStore.search skips stored zero vectors so they cannot outrank negative matches', () => {
  const store = new InMemoryVectorStore();
  store.addDocuments([
    { id: 'zero', text: 'zero vector', vector: [0, 0] },
    { id: 'negative', text: 'opposite vector', vector: [-1, 0] },
  ]);

  const matches = store.search([1, 0], 1);
  assert.deepEqual(matches.map((m) => m.id), ['negative']);
  assert.equal(matches[0].score, -1);
});

test('createRetrieverTool ignores incompatible stored vectors and empty query embeddings', async () => {
  const store = new InMemoryVectorStore();
  store.addDocuments([
    { id: 'old', text: 'old index', vector: [1, 0, 0] },
    { id: 'current', text: 'new index', vector: [-1, 0] },
  ]);

  const retriever = createRetrieverTool({
    store,
    embed: () => [1, 0],
    topK: 1,
  });
  assert.deepEqual(await retriever.execute({ query: 'example' }), [
    { id: 'current', content: 'new index', score: -1, metadata: undefined },
  ]);

  const emptyEmbedRetriever = createRetrieverTool({
    store,
    embed: () => [],
    topK: 1,
  });
  assert.deepEqual(await emptyEmbedRetriever.execute({ query: 'example' }), []);
});

test('createRetrieverTool keyword fallback still returns matching documents', async () => {
  const store = new InMemoryVectorStore();
  store.addDocuments([
    { id: 'doc-1', text: 'alpha beta', vector: [1, 0] },
    { id: 'doc-2', text: 'gamma delta', vector: [0, 1] },
  ]);

  const retriever = createRetrieverTool({ store, topK: 1 });
  const result = await retriever.execute({ query: 'gamma' });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'doc-2');
});
