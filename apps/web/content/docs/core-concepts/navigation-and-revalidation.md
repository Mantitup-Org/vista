---
category: "core-concepts"
slug: "navigation-and-revalidation"
title: "Instant Navigation and Revalidation"
summary: "Vista shows pages you have already loaded instantly, refreshes them in the background, and updates the page after every Server Action. No setup needed."
order: 5
updatedAt: "2026-12-14"
---

Vista keeps your app feeling instant without extra code. Pages you have already loaded show immediately, stale data refreshes in the background, and the page updates by itself after a mutation. This is built in: you don't import anything to get it.

## What happens by default

- Links prefetch the next page when they scroll into view and when you hover them (in production).
- A page you visited or prefetched in the last 30 seconds opens instantly, with no request.
- An older page (up to 5 minutes) still opens instantly, and a fresh copy loads in the background and swaps in when it's ready.
- Back and forward work the same way, so they are instant too.
- After any Server Action, the current page refreshes and every cached page is dropped, so the UI shows the new data without a manual `router.refresh()`.

## Choosing how fresh a page must be

Export `staleTime` from a page or layout to control how long the browser reuses it. The value is in seconds.

```tsx title="app/docs/[slug]/page.tsx"
// Docs rarely change: reuse for 5 minutes without refetching.
export const staleTime = 300;
```

```tsx title="app/dashboard/live/page.tsx"
// Real-time data: never show a cached copy, always fetch.
export const staleTime = 0;
```

The deepest segment wins, so a page can override its layout. Without the export, pages stay fresh for 30 seconds.

## Mutations refresh the page

When a Server Action finishes, Vista refreshes the page you are on. This is the same default Remix uses for form actions, and it means a dashboard shows the saved value right after "Save".

```tsx title="app/orders/actions.ts"
'use server';

import { revalidateTag } from 'vista/server';

export async function markShipped(id: string) {
  await db.orders.update(id, { status: 'shipped' });
  revalidateTag('orders'); // also clears server-side caches tagged 'orders'
}
```

You don't need to call `revalidateTag` or `revalidatePath` just to update the page in the browser. Use them when server-side caches (`unstable_cache`, `'use cache'`, prerendered pages) also hold the old data.

## Read-only actions

Some actions only read data, such as search-as-you-type or address lookups. Refreshing the page after each one would waste requests, so opt out with `skipRevalidation()`.

```tsx title="app/search/actions.ts"
'use server';

import { skipRevalidation } from 'vista/server';

export async function suggest(query: string) {
  skipRevalidation();
  return searchIndex.suggest(query);
}
```

If the same action also calls `revalidatePath` or `revalidateTag`, the page still refreshes.

## Related
- [Routing Overview](/docs/core-concepts/routing-overview)
- [API Routes vs Typed API](/docs/core-concepts/api-routes-vs-typed-api)
