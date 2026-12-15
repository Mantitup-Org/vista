'use client'

export default function BrowserOnly() {
  if (typeof window === 'undefined') {
    throw new Error('render-errors-secret')
  }
  return <p>browser-only-ready</p>
}
