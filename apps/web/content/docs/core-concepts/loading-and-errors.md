---
category: "core-concepts"
slug: "loading-and-errors"
title: "Loading and Error States"
summary: "Show a loading state while part of a page streams in, and an error state when it fails, with loading.tsx, error.tsx and Suspense."
order: 7
updatedAt: "2026-12-15"
---

A Vista page can arrive in pieces. Add `loading.tsx` to show something while a page is being rendered, and `error.tsx` to show something when rendering fails.

## Show a loading state

`loading.tsx` covers the pages in its folder and the folders below it.

```tsx title="app/dashboard/loading.tsx"
export default function Loading() {
  return <p>Loading dashboard...</p>;
}
```

To wait for one slow part only, wrap it in `Suspense`. The rest of the page is sent right away.

```tsx title="app/dashboard/page.tsx"
import { Suspense } from 'react';
import { Revenue } from './revenue';

export default function Page() {
  return (
    <main>
      <h1>Dashboard</h1>
      <Suspense fallback={<p>Loading revenue...</p>}>
        <Revenue />
      </Suspense>
    </main>
  );
}
```

## Show an error state

`error.tsx` must be a Client Component. It replaces the page that failed. The layouts around it stay on screen and keep working.

```tsx title="app/dashboard/error.tsx"
'use client';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div>
      <h2>The dashboard could not be loaded</h2>
      {error.digest && <p>Error ID: {error.digest}</p>}
      <button onClick={reset}>Try again</button>
    </div>
  );
}
```

When a Server Component failed, `reset()` fetches the page from the server again. Otherwise it only renders the same content again.

Without an `error.tsx`, Vista shows a small default message in the same place.

## What happens when a component fails

| Where it fails | Status | What the visitor sees |
| --- | --- | --- |
| Inside `Suspense` or `loading.tsx` | 200 | The page streams as usual. Once it has finished, the nearest `error.tsx` replaces the failed page. |
| Anywhere else in the page | 500 | The nearest `error.tsx`, already in the HTML. |
| In a layout, outside `Suspense` | 500 | A plain error page. `error.tsx` does not cover layouts. |

The status is 200 in the first case because the response has already started by the time the component fails.

## Find the error in your logs

In production the browser never receives the message of a Server Component error. It gets a generic message and a `digest`. The server logs the real error with the same digest:

```bash
[vista:rsc] Error rendering /dashboard (digest: 9f3c1a7be2): Error: connect ECONNREFUSED
```

Show the digest in your `error.tsx`, and you can look up the exact error a visitor ran into.

## Related
- [Routing Overview](/docs/core-concepts/routing-overview)
- [Fast Data Fetching on the Server](/docs/core-concepts/server-data-fetching)
