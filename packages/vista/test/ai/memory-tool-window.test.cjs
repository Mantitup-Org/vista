#!/usr/bin/env node

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { Agent } = require('../../dist/ai/agent');
const { InMemoryStore } = require('../../dist/ai/memory');

const user = (content) => ({ role: 'user', content });
const assistant = (content) => ({ role: 'assistant', content });
const assistantWithCalls = (content, ids) => ({
  role: 'assistant',
  content,
  toolCalls: ids.map((id) => ({ id, name: 'lookup', arguments: {} })),
});
const toolResult = (id, content = 'looked up') => ({
  role: 'tool',
  name: 'lookup',
  toolCallId: id,
  content,
});

const lookupTool = {
  name: 'lookup',
  description: 'Looks something up',
  parameters: { type: 'object', properties: {} },
  execute: async () => ({ ok: true }),
};

const roles = (messages) => messages.map((m) => m.role);

// 1. Exact two-run reproduction from #281.
test('#281: replayed session does not resend an orphaned tool result on the second run', async () => {
  const store = new InMemoryStore({ maxMessages: 2 });
  const promptsSeen = [];
  let generateCalls = 0;

  const model = {
    provider: 'mock',
    modelName: 'scripted-two-run',
    async generateText(options) {
      generateCalls += 1;
      promptsSeen.push(options.messages.slice());
      if (generateCalls === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'c1', name: 'lookup', arguments: {} }],
          finishReason: 'tool-calls',
        };
      }
      if (generateCalls === 2) return { text: 'first done', finishReason: 'stop' };
      return { text: 'second done', finishReason: 'stop' };
    },
    async *streamText() {
      yield { type: 'done' };
    },
  };

  const bot = new Agent({
    name: 'replay-bot',
    model,
    tools: [lookupTool],
    memory: store,
  });

  await bot.run({ prompt: 'first', sessionId: 's1' });

  const stored = await store.get('s1');
  assert.deepEqual(roles(stored), ['assistant'], 'orphaned tool result must not be persisted');

  const result = await bot.run({ prompt: 'second', sessionId: 's1' });
  assert.equal(result.text, 'second done');

  // The second run's first model call must see only `assistant user`.
  const secondRunPrompt = promptsSeen[2];
  assert.deepEqual(roles(secondRunPrompt), ['assistant', 'user']);
  assert.equal(secondRunPrompt[1].content, 'second');
  assert.ok(
    secondRunPrompt.every((m) => m.role !== 'tool' && !m.toolCallId),
    'no tool result may be replayed without its requesting assistant message'
  );
});

// 2. Concurrent tool calls whose requesting assistant message is trimmed away.
test('drops every leading tool result when maxMessages cuts off a multi-call assistant message', async () => {
  const store = new InMemoryStore({ maxMessages: 3 });
  await store.save('s2', [
    assistantWithCalls('', ['c1', 'c2']),
    toolResult('c1'),
    toolResult('c2'),
    assistant('final'),
  ]);

  const stored = await store.get('s2');
  assert.deepEqual(roles(stored), ['assistant']);
  assert.equal(stored[0].content, 'final');
});

// 3. Window that is entirely tool results.
test('stores an empty history when the whole window is orphaned tool results', async () => {
  const store = new InMemoryStore({ maxMessages: 2 });
  await store.save('s3', [assistantWithCalls('', ['c1']), toolResult('c1'), toolResult('c2')]);

  const stored = await store.get('s3');
  assert.deepEqual(stored, []);
});

// 4. Intact exchange that fits: nothing is dropped.
test('preserves a complete tool exchange that fits inside maxMessages', async () => {
  const store = new InMemoryStore({ maxMessages: 4 });
  const messages = [user('hi'), assistantWithCalls('', ['c1']), toolResult('c1'), assistant('final')];
  await store.save('s4', messages);

  const stored = await store.get('s4');
  assert.deepEqual(stored, messages);
  assert.deepEqual(roles(stored), ['user', 'assistant', 'tool', 'assistant']);
});

// 5. Default maxMessages boundary landing on a tool message.
test('default maxMessages boundary strips leading orphans and keeps later turns intact', async () => {
  const store = new InMemoryStore();

  const messages = [];
  for (let i = 0; i < 5; i += 1) messages.push(user(`pad-${i}`));
  messages.push(toolResult('c1'));
  messages.push(toolResult('c2'));
  for (let i = 0; i < 98; i += 1) {
    messages.push(i % 2 === 0 ? assistant(`a-${i}`) : user(`u-${i}`));
  }

  assert.equal(messages.length, 105);
  assert.equal(messages[messages.length - 100].role, 'tool');

  await store.save('s5', messages);

  const stored = await store.get('s5');
  const expected = messages.slice(7);
  assert.deepEqual(roles(stored), roles(expected));
  assert.equal(stored[0].role, 'assistant');
  assert.deepEqual(stored, expected);
});

// 6. Streaming runs with session persistence must not replay orphans either.
test('Agent.stream session persistence does not replay orphaned tool messages', async () => {
  const store = new InMemoryStore({ maxMessages: 2 });
  const promptsSeen = [];
  let streamCalls = 0;

  const model = {
    provider: 'mock',
    modelName: 'scripted-stream',
    async generateText() {
      return { text: 'unused', finishReason: 'stop' };
    },
    async *streamText(options) {
      streamCalls += 1;
      promptsSeen.push(options.messages.slice());
      if (streamCalls === 1) {
        yield { type: 'tool-call', toolCall: { id: 'c1', name: 'lookup', arguments: {} } };
        return;
      }
      yield { type: 'text-delta', textDelta: 'done' };
      yield { type: 'done' };
    },
  };

  const bot = new Agent({
    name: 'stream-replay-bot',
    model,
    tools: [lookupTool],
    memory: store,
  });

  for await (const _chunk of bot.stream({ prompt: 'first', sessionId: 's6' })) {
    // drain
  }

  const stored = await store.get('s6');
  assert.deepEqual(roles(stored), ['assistant']);

  for await (const _chunk of bot.stream({ prompt: 'second', sessionId: 's6' })) {
    // drain
  }

  const secondRunPrompt = promptsSeen[2];
  assert.deepEqual(roles(secondRunPrompt), ['assistant', 'user']);
  assert.equal(secondRunPrompt[1].content, 'second');
  assert.ok(
    secondRunPrompt.every((m) => m.role !== 'tool' && !m.toolCallId),
    'stream must not replay a tool result after discarding its call'
  );
});
