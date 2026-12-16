#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const React = require('react');
const { renderToString } = require('react-dom/server');

const aiPath = path.join(__dirname, '../../dist/ai/index.js');
const aiReactPath = path.join(__dirname, '../../dist/ai/react/index.js');

const { Agent, agent, InMemoryStore } = require(aiPath);
const { useAgent } = require(aiReactPath);

describe('useAgent request payload & generated route integration (#228)', () => {
  it('sends the current prompt once and stores a single user turn with session memory', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const memory = new InMemoryStore();
      const bot = agent({ name: 'support', model: 'mock:echo', memory });
      let chat;
      function Chat() {
        chat = useAgent({ sessionId: 'demo' });
        return null;
      }
      renderToString(React.createElement(Chat));

      let capturedPayload = null;
      globalThis.fetch = async (_, init) => {
        capturedPayload = JSON.parse(String(init.body));
        const { prompt, messages, sessionId } = capturedPayload;
        return bot.stream({ prompt, messages, sessionId }).toDataStreamResponse();
      };

      await chat.handleSubmit(null, { prompt: 'hello' });

      assert.deepEqual(capturedPayload, {
        prompt: 'hello',
        messages: [],
        sessionId: 'demo',
      });
      const stored = await memory.get('demo');
      assert.deepEqual(
        stored.map((m) => [m.role, m.content]),
        [
          ['user', 'hello'],
          ['assistant', 'Mock response for: "hello"'],
        ]
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves repeated identical prompts after an initial exchange without duplicating the active turn', async () => {
    const originalFetch = globalThis.fetch;
    try {
      let modelMessages = null;
      const statelessBot = new Agent({
        name: 'stateless-support',
        model: {
          provider: 'fixture',
          modelName: 'local',
          async generateText() {
            throw new Error('unused');
          },
          async *streamText({ messages }) {
            modelMessages = messages.map((m) => [m.role, m.content]);
            yield { type: 'text-delta', textDelta: 'second answer' };
            yield { type: 'done', usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 } };
          },
        },
      });

      let chat;
      function Chat() {
        chat = useAgent({
          initialMessages: [
            { role: 'user', content: 'hello' },
            { role: 'assistant', content: 'first answer' },
          ],
        });
        return null;
      }
      renderToString(React.createElement(Chat));

      globalThis.fetch = async (_, init) => {
        const { prompt, messages, sessionId } = JSON.parse(String(init.body));
        return statelessBot.stream({ prompt, messages, sessionId }).toDataStreamResponse();
      };

      await chat.handleSubmit(null, { prompt: 'hello' });

      assert.deepEqual(modelMessages, [
        ['user', 'hello'],
        ['assistant', 'first answer'],
        ['user', 'hello'],
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('replaces stale session memory turn and answer when reload() regenerates the last prompt', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const memory = new InMemoryStore();
      await memory.save('regen-session', [
        { role: 'user', content: 'explain rsc' },
        { role: 'assistant', content: 'old stale answer' },
      ]);

      let seenByModel = null;
      const memoryBot = new Agent({
        name: 'memory-support',
        memory,
        model: {
          provider: 'fixture',
          modelName: 'local',
          async generateText() {
            throw new Error('unused');
          },
          async *streamText({ messages }) {
            seenByModel = messages.map((m) => [m.role, m.content]);
            yield { type: 'text-delta', textDelta: 'regenerated fresh answer' };
            yield { type: 'done', usage: { promptTokens: 3, completionTokens: 3, totalTokens: 6 } };
          },
        },
      });

      let chat;
      function Chat() {
        chat = useAgent({
          sessionId: 'regen-session',
          initialMessages: [
            { role: 'user', content: 'explain rsc' },
            { role: 'assistant', content: 'old stale answer' },
          ],
        });
        return null;
      }
      renderToString(React.createElement(Chat));

      globalThis.fetch = async (_, init) => {
        const { prompt, messages, sessionId, replaceHistory } = JSON.parse(String(init.body));
        return memoryBot.stream({ prompt, messages, sessionId, replaceHistory }).toDataStreamResponse();
      };

      await chat.reload();

      assert.deepEqual(seenByModel, [['user', 'explain rsc']]);
      const updatedMemory = await memory.get('regen-session');
      assert.deepEqual(
        updatedMemory.map((m) => [m.role, m.content]),
        [
          ['user', 'explain rsc'],
          ['assistant', 'regenerated fresh answer'],
        ]
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
