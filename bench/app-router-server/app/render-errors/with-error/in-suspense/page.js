import { Suspense } from 'react'
import { FailAfter, ReadyAfter } from '../../wait'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Fails in Suspense' }

export default function Page() {
  return (
    <main>
      <p>page-shell</p>
      <Suspense fallback={<p>loading-failing</p>}>
        <FailAfter ms={300} />
      </Suspense>
      <Suspense fallback={<p>loading-sibling</p>}>
        <ReadyAfter ms={600} text="sibling-ready" />
      </Suspense>
    </main>
  )
}
