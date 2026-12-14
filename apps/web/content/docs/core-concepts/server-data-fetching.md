---
category: "core-concepts"
slug: "server-data-fetching"
title: "Fast Data Fetching on the Server"
summary: "Vista deduplicates identical fetch() calls, shares one API call between concurrent visitors, and follows your API's Cache-Control headers. No setup needed."
order: 6
updatedAt: "2026-12-14"
---

Call `fetch()` in Server Components, layouts, route handlers and Server Actions the normal way. Vista makes those calls cheaper without any new API.

## What Vista does automatically

- Identical GET requests made while rendering one page run once. A layout and a page can both fetch `/api/user` and the API is called a single time.
- Identical GET requests in flight at the same moment share one API call. If 500 visitors open the same page while it loads, your API sees one request, not 500.
- When your API sends `Cache-Control`, Vista follows it: responses are reused while fresh, and with `stale-while-revalidate` an older copy is served instantly while a fresh one loads in the background.

Every caller still gets its own `Response` object, so reading the body twice or in two places works as usual.

## Let your API decide freshness

Caching is driven by the API's own headers, not by a framework default. An API that sends nothing is called every time.

```ts title="app/api/products/route.ts"
export async function GET() {
  const products = await db.products.list();
  return Response.json(products, {
    headers: {
      // Fresh for 60s; after that served instantly for up to 10 minutes while it refreshes.
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=600',
    },
  });
}
```

`s-maxage` takes priority over `max-age`, as in any shared cache.

## What is never shared or stored

- Requests that are not GET or HEAD, or that have a body.
- Requests with an `AbortSignal`, so one caller cancelling never cancels another.
- Responses to requests that send `Authorization` or `Cookie` headers are never stored. Requests with different headers never share a response.
- Responses marked `private`, `no-store` or `no-cache`, responses that set cookies, `Vary: *`, and non-200 responses.
- Event streams, NDJSON and other streamed bodies, and bodies over 5 MB. These are passed through as streams.

## Cached responses survive restarts

Stored responses are also written to `.vista/.cache/fetch`. When the server restarts or a deploy rolls out, the first visitors get cached data instead of waiting on your API. Several server processes on one machine (a cluster, PM2, or several containers sharing a volume) share the same folder, so an API response fetched by one process is reused by the others.

- Entries are deleted once they are older than `max-age` plus `stale-while-revalidate`. The folder holds at most 1,000 entries and 256 MB; the oldest are removed first.
- `vista deploy` never copies `.cache` folders, so cached API responses are not shipped with your build.
- On a read-only or full disk, Vista keeps the cache in memory only and carries on.

| Variable | Effect |
| --- | --- |
| `VISTA_FETCH_CACHE=memory` | Keep the cache in memory only. Nothing is written to disk. |
| `VISTA_FETCH_CACHE_DIR=/path` | Store the cache in another folder, such as a volume shared by several containers. |

## Opting out

Use `cache: 'no-store'` on a single call to always reach the API. Identical calls within the same render are still shared, so one page render sees consistent data.

```ts
const quote = await fetch('https://api.example.com/stock/ACME', { cache: 'no-store' });
```

To opt out for a whole route, use the route config:

```ts title="app/dashboard/live/page.tsx"
export const fetchCache = 'force-no-store';
```

## Related
- [API Routes vs Typed API](/docs/core-concepts/api-routes-vs-typed-api)
- [Routing Overview](/docs/core-concepts/routing-overview)
