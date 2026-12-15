const assert = require('node:assert/strict');
const { test } = require('node:test');

const React = require('react');
const { renderToString } = require('react-dom/server');

const {
  RouteErrorBoundary,
  isServerRenderError,
} = require('../../dist/components/error-boundary.js');
const { ShellErrorContext } = require('../../dist/components/ssr-error-context.js');

const h = React.createElement;
const serverError = () => Object.assign(new Error('hidden'), { digest: 'abc123' });
const Fallback = ({ error }) => h('p', null, `${error.message}|${error.digest}`);
const Fails = () => {
  throw serverError();
};

function renderWithShellError(boundaryProps, child) {
  return renderToString(
    h(
      ShellErrorContext.Provider,
      { value: { message: 'shown', digest: 'abc123' } },
      h(RouteErrorBoundary, boundaryProps, child)
    )
  );
}

test('a shell error puts the route fallback into the server HTML', () => {
  assert(renderWithShellError({ fallbackComponent: Fallback }, h(Fails)).includes('shown|abc123'));
});

test('a shell error leaves parts of the page that still render alone', () => {
  const html = renderWithShellError({ fallbackComponent: Fallback }, h('p', null, 'fine'));
  assert(html.includes('fine'));
  assert(!html.includes('shown'));
});

test('without a shell error the boundary adds nothing to the HTML', () => {
  const child = h('p', null, 'fine');
  assert.equal(renderToString(h(RouteErrorBoundary, null, child)), renderToString(child));
});

test('the default boundary handles server errors and passes on everything else', () => {
  const boundary = new RouteErrorBoundary({ serverErrorsOnly: true, children: null });

  const clientError = new Error('chunk failed to load');
  boundary.state = RouteErrorBoundary.getDerivedStateFromError(clientError);
  assert.throws(() => boundary.render(), clientError);

  boundary.state = RouteErrorBoundary.getDerivedStateFromError(serverError());
  assert(React.isValidElement(boundary.render()));
});

test('reset fetches a new payload after a server error and only re-renders otherwise', (t) => {
  let refreshes = 0;
  const updates = [];
  globalThis.window = { __VISTA_RSC_ROUTER__: { refresh: () => refreshes++ } };
  t.after(() => delete globalThis.window);

  const boundary = new RouteErrorBoundary({ children: null });
  boundary.setState = (update) => updates.push(update);

  boundary.state = { hasError: true, error: serverError() };
  boundary.reset();
  assert.equal(refreshes, 1);
  assert.equal(updates.length, 0);

  boundary.state = { hasError: true, error: new Error('client') };
  boundary.reset();
  assert.equal(refreshes, 1);
  assert.deepEqual(updates, [{ hasError: false, error: null }]);
});

test('new children clear the error, so navigating away from a failed page works', () => {
  const updates = [];
  const boundary = new RouteErrorBoundary({ children: 'next page' });
  boundary.setState = (update) => updates.push(update);
  boundary.state = { hasError: true, error: serverError() };

  boundary.componentDidUpdate({ children: 'next page' });
  assert.equal(updates.length, 0);
  boundary.componentDidUpdate({ children: 'failed page' });
  assert.equal(updates.length, 1);
});

test('only errors with a digest count as server errors', () => {
  assert.equal(isServerRenderError(serverError()), true);
  assert.equal(isServerRenderError(new Error('client')), false);
  assert.equal(isServerRenderError(null), false);
  assert.equal(isServerRenderError('text'), false);
});
