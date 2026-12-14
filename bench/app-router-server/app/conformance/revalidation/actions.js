'use server'

import { skipRevalidation } from 'vista/server'

// A mutation: the browser refreshes the page afterwards (default behaviour).
export async function mutateRevalidation() {
  return { ok: true, kind: 'revalidation-mutate' }
}

// A read-only lookup: opts out of the automatic refresh.
export async function readOnlyRevalidation() {
  skipRevalidation()
  return { ok: true, kind: 'revalidation-read-only' }
}
