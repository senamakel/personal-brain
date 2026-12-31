import { Component, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useBrain } from '@/store'

type Props = { children: ReactNode; /** Shown instead of what broke. `again` tries it once more. */ fallback?: (again: () => void, error: Error) => ReactNode }

/** Keeps an error while rendering from taking the whole app down. Give it a `key`, so that something else gets a new chance. */
export class Boundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError = (error: Error) => ({ error })
  again = () => {
    // Asks for everything anew, because the answer may be what it broke on.
    useBrain.getState().retry()
    this.setState({ error: null })
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (this.props.fallback ?? ((again, error) => <Broken what="This page" again={again} error={error} />))(this.again, error)
  }
}

export const Broken = ({ what, again, error }: { what: string; again: () => void; error: Error }) => (
  <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 p-4 text-sm">
    <p className="break-words">{what} ran into a problem. {error.message}</p>
    <Button variant="outline" size="sm" onClick={again}>
      <RotateCw className="text-again" /> Try again
    </Button>
  </div>
)
