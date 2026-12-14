import ActionProbe from '../action-probe'
import { mutateRevalidation, readOnlyRevalidation } from './actions'

// Real-time page: the client router must never show a cached copy.
export const staleTime = 0
export const dynamic = 'force-dynamic'

export default function RevalidationPage() {
  return (
    <main>
      <h2>Revalidation</h2>
      <p id="revalidation-ready">revalidation-ready</p>
      <ActionProbe label="revalidation-mutate" action={mutateRevalidation} />
      <ActionProbe label="revalidation-read-only" action={readOnlyRevalidation} />
    </main>
  )
}
