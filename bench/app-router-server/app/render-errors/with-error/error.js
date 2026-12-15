'use client'

export default function RenderErrorsFallback({ error, reset }) {
  return (
    <div>
      <p id="fallback">render-errors-fallback</p>
      <p id="message">{error.message}</p>
      <p id="digest">{error.digest}</p>
      <button id="reset" onClick={() => reset()}>
        retry
      </button>
    </div>
  )
}
