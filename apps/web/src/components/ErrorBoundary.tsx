import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { error?: Error };

export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Clipforge UI error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="app-error-boundary" role="alert">
          <div className="empty-project-icon">!</div>
          <h1>Something went wrong</h1>
          <p>The editor hit an unexpected error. Reload the page to continue.</p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload Clipforge
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}
