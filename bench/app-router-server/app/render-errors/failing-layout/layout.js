import { FailAfter } from '../wait'

export default function FailingLayout({ children }) {
  return (
    <div>
      <FailAfter ms={20} />
      {children}
    </div>
  )
}
