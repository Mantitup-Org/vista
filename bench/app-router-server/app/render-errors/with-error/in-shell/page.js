import { FailAfter } from '../../wait'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Fails in the shell' }

export default function Page() {
  return (
    <main>
      <FailAfter ms={200} />
    </main>
  )
}
