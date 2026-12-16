#!/usr/bin/env node

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const vistaSrc = path.join(repoRoot, 'packages', 'vista', 'src');

const searchRoots = [repoRoot, path.join(repoRoot, 'packages', 'vista')];
const resolveFromWorkspace = (specifier) => {
  for (const root of searchRoots) {
    try {
      return require.resolve(specifier, { paths: [root] });
    } catch {}
  }
  throw new Error(`Unable to resolve ${specifier}`);
};

function registerTypeScriptRuntime() {
  try {
    require(resolveFromWorkspace('@swc-node/register'));
    return;
  } catch {}
  try {
    require(resolveFromWorkspace('ts-node/register/transpile-only'));
    return;
  } catch {}
  throw new Error('No TypeScript runtime found.');
}

registerTypeScriptRuntime();

const { parseModelIdentifier, resolveModel, embedTexts } = require(path.join(vistaSrc, 'ai', 'index.ts'));
const { runGenerateCommand } = require(path.join(vistaSrc, 'bin', 'generate.ts'));

async function main() {
  assert.equal(parseModelIdentifier('nvidia:meta/llama-3.1-8b-instruct').provider, 'nvidia');
  assert.equal(parseModelIdentifier('groq:llama-3.1-8b-instant').provider, 'groq');

  const nvidia = resolveModel('nvidia:meta/llama-3.1-8b-instruct');
  assert.equal(nvidia.modelName, 'meta/llama-3.1-8b-instruct');
  const groq = resolveModel('groq:llama-3.1-8b-instant');
  assert.equal(groq.modelName, 'llama-3.1-8b-instant');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.match(String(input), /integrate\.api\.nvidia\.com\/v1\/embeddings/);
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, 'nvidia/nv-embedqa-e5-v5');
    return new Response(JSON.stringify({ data: [{ embedding: [1, 0], index: 0 }] }), {
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const vectors = await embedTexts(['vista'], {
      model: 'nvidia:nvidia/nv-embedqa-e5-v5',
      apiKey: 'test',
    });
    assert.deepEqual(vectors, [[1, 0]]);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-g-agent-'));
  try {
    const code = await runGenerateCommand(['agent', 'support'], { cwd, log() {} });
    assert.equal(code, 0);
    assert.equal(fs.existsSync(path.join(cwd, 'app', 'AGENTS.md')), true);
    assert.match(fs.readFileSync(path.join(cwd, 'app', 'AGENTS.md'), 'utf8'), /groq:/);

    const routeContent = fs.readFileSync(
      path.join(cwd, 'app', 'api', 'agents', 'support', 'route.ts'),
      'utf8'
    );
    assert.match(
      routeContent,
      /import \{ supportAgent \} from '\.\.\/\.\.\/\.\.\/agents\/support\/agent';/,
      'Route handler must import supportAgent from three directory levels up'
    );

    const authCode = await runGenerateCommand(['auth'], { cwd, log() {} });
    assert.equal(authCode, 0);
    const accountPageContent = fs.readFileSync(path.join(cwd, 'app', 'account', 'page.tsx'), 'utf8');
    assert.match(
      accountPageContent,
      /export const dynamic = 'force-dynamic';/,
      'Account page must export force-dynamic to prevent static prerender crash'
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }

  assert.equal(fs.existsSync(path.join(repoRoot, 'AGENTS.md')), true);

  // Regression test for issue #84: useAgent SSE error chunk handling
  const React = require(resolveFromWorkspace('react'));
  const ReactDOMServer = require(resolveFromWorkspace('react-dom/server'));
  const { useAgent } = require(path.join(vistaSrc, 'ai', 'react', 'use-agent.ts'));

  let finishCalled = false;
  let errorReceived = null;
  let hookInstance;

  function TestHookComponent() {
    hookInstance = useAgent({
      api: 'http://localhost:9999/chat',
      onError: (err) => {
        errorReceived = err;
      },
      onFinish: () => {
        finishCalled = true;
      },
    });
    return null;
  }

  ReactDOMServer.renderToString(React.createElement(TestHookComponent));

  globalThis.fetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"type":"error","error":"provider failed"}\n\ndata: [DONE]\n\n'
          )
        );
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };

  await hookInstance.handleSubmit(null, { prompt: 'test error propagation' });
  assert.equal(finishCalled, false, 'onFinish must NOT be called when SSE returns an error chunk');
  assert.ok(errorReceived, 'onError must be called when SSE returns an error chunk');
  assert.equal(errorReceived.message, 'provider failed');

  globalThis.fetch = originalFetch;

  // Regression tests for issue #249: Agent.stream() must forward provider error chunks
  // and terminate immediately without emitting step-finish/done or saving partial replies.
  const { Agent } = require(path.join(vistaSrc, 'ai', 'agent.ts'));
  const { InMemoryStore } = require(path.join(vistaSrc, 'ai', 'memory.ts'));

  {
    // 1. Partial text + yielded error chunk on empty session
    const memory = new InMemoryStore();
    const errorAgent = new Agent({
      name: 'stream-error-demo',
      memory,
      model: {
        provider: 'fixture',
        modelName: 'local',
        async generateText() {
          throw new Error('unused');
        },
        async *streamText() {
          yield { type: 'text-delta', textDelta: 'Part' };
          yield { type: 'error', error: 'Provider disconnected' };
        },
      },
    });
    const received = [];
    for await (const chunk of errorAgent.stream({ prompt: 'Hello', sessionId: 's1' })) {
      received.push(chunk);
    }
    assert.deepEqual(
      received.map((c) => c.type),
      ['text-delta', 'error']
    );
    assert.equal(received[1].error, 'Provider disconnected');
    assert.deepEqual(await memory.get('s1'), []);

    // 2. Prior completed conversation history stays intact when a subsequent turn fails
    const memory2 = new InMemoryStore();
    let turn = 0;
    const multiTurnAgent = new Agent({
      name: 'stream-history-guard',
      memory: memory2,
      model: {
        provider: 'fixture',
        modelName: 'local',
        async generateText() {
          throw new Error('unused');
        },
        async *streamText() {
          turn += 1;
          if (turn === 1) {
            yield { type: 'text-delta', textDelta: 'Complete reply' };
            yield { type: 'done', usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 } };
            return;
          }
          yield { type: 'text-delta', textDelta: 'Truncated' };
          yield { type: 'error', error: 'Upstream reset' };
        },
      },
    });
    const okChunks = [];
    for await (const c of multiTurnAgent.stream({ prompt: 'Turn 1', sessionId: 's2' })) {
      okChunks.push(c.type);
    }
    assert.deepEqual(okChunks, ['text-delta', 'step-finish', 'done']);
    const failChunks = [];
    for await (const c of multiTurnAgent.stream({ prompt: 'Turn 2', sessionId: 's2' })) {
      failChunks.push(c.type);
    }
    assert.deepEqual(failChunks, ['text-delta', 'error']);
    assert.deepEqual(await memory2.get('s2'), [
      { role: 'user', content: 'Turn 1' },
      { role: 'assistant', content: 'Complete reply' },
    ]);

    // 3. Pending tool calls in an errored provider stream must not execute
    let toolExecuted = 0;
    const toolGuardAgent = new Agent({
      name: 'stream-tool-guard',
      tools: [
        {
          name: 'dangerousWrite',
          description: 'Must not run when stream fails mid-step',
          execute() {
            toolExecuted += 1;
            return 'ran';
          },
        },
      ],
      model: {
        provider: 'fixture',
        modelName: 'local',
        async generateText() {
          throw new Error('unused');
        },
        async *streamText() {
          yield {
            type: 'tool-call',
            toolCall: { id: 'tc_1', name: 'dangerousWrite', arguments: {} },
          };
          yield { type: 'error', error: 'Stream cut during tool call' };
        },
      },
    });
    const toolChunks = [];
    for await (const c of toolGuardAgent.stream('Run tool')) {
      toolChunks.push(c.type);
    }
    assert.deepEqual(toolChunks, ['tool-call', 'error']);
    assert.equal(toolExecuted, 0);

    // 4. Thrown provider exception & mid-stream abort both emit error without done or memory write
    const abortCtrl = new AbortController();
    const abortMemory = new InMemoryStore();
    const abortAgent = new Agent({
      name: 'stream-abort-guard',
      memory: abortMemory,
      model: {
        provider: 'fixture',
        modelName: 'local',
        async generateText() {
          throw new Error('unused');
        },
        async *streamText({ abortSignal }) {
          yield { type: 'text-delta', textDelta: 'Before abort' };
          abortCtrl.abort();
          if (abortSignal && abortSignal.aborted) return;
        },
      },
    });
    const abortChunks = [];
    for await (const c of abortAgent.stream({
      prompt: 'Cancel me',
      sessionId: 's3',
      abortSignal: abortCtrl.signal,
    })) {
      abortChunks.push(c.type);
    }
    assert.deepEqual(abortChunks, ['text-delta', 'error']);
    assert.deepEqual(await abortMemory.get('s3'), []);

    // 5. SSE response via toDataStreamResponse() forwards error without step-finish or done events
    const sseText = await errorAgent.stream({ prompt: 'SSE check', sessionId: 's4' }).toDataStreamResponse().text();
    assert.match(sseText, /"type":"text-delta"/);
    assert.match(sseText, /"type":"error","error":"Provider disconnected"/);
    assert.doesNotMatch(sseText, /"type":"step-finish"/);
    assert.doesNotMatch(sseText, /"type":"done"/);
    assert.deepEqual(await memory.get('s4'), []);
  }

  console.log('[test:agents] ALL PASSED');
}

main().catch((error) => {
  console.error('[test:agents] FAILED');
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
