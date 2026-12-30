import { Component, type ReactNode } from 'react'

/** Keeps one broken screen from turning the whole app into a blank page. */
export class ErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.error(error)
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="auth-gate">
        <div className="auth-card panel" role="alert">
          <h1>That screen didn’t load</h1>
          <p className="auth-loading">Your saved workouts are still here.</p>
          <button
            className="primary-button"
            onClick={() => {
              window.location.hash = ''
              window.location.reload()
            }}
          >
            Reload
          </button>
        </div>
      </div>
    )
  }
}
