export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function FailAfter({ ms }) {
  await wait(ms)
  throw new Error('render-errors-secret')
}

export async function ReadyAfter({ ms, text }) {
  await wait(ms)
  return <p>{text}</p>
}
