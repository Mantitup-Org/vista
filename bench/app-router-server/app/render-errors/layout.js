import Link from 'vista/link'
import Counter from './counter'

export default function RenderErrorsLayout({ children }) {
  return (
    <section>
      <header>render-errors-layout</header>
      <Counter />
      <nav>
        <Link href="/render-errors/ok">ok</Link>
        <Link href="/render-errors/with-error/in-suspense">with-error-in-suspense</Link>
        <Link href="/render-errors/no-error/in-shell">no-error-in-shell</Link>
      </nav>
      {children}
    </section>
  )
}
