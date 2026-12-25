import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Resets error state automatically when this key changes (e.g. route pathname or project slug). */
  resetKey?: string | number | null;
  /** Compact fallback for one section, leaving the rest of the page in place. */
  inline?: boolean;
  /** Dialog fallback, for a crashed dialog, so it stays visible and can be closed. */
  overlay?: boolean;
  /** Noun phrase used in the message (e.g. "this page", "the join dialog"). */
  label?: string;
  /** Closes the crashed dialog; also clears the error. */
  onDismiss?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.error('Unhandled UI error caught by ErrorBoundary:', error, info.componentStack);
    }
  }

  handleRetry = (): void => {
    this.setState({ hasError: false });
  };

  handleDismiss = (): void => {
    this.setState({ hasError: false });
    this.props.onDismiss?.();
  };

  handleReload = (): void => {
    window.location.reload();
  };

  handleHome = (): void => {
    window.location.assign('/');
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const target = this.props.label?.trim() || (this.props.overlay ? 'this dialog' : 'this section');

    if (this.props.overlay) {
      return (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget && this.props.onDismiss) this.handleDismiss();
          }}
        >
          <div className="dialog crash" role="alertdialog" aria-modal="true" aria-labelledby="crash-title">
            <h2 id="crash-title">We could not show {target}</h2>
            <p>The rest of the site still works. Try again, or reload the page.</p>
            <div className="crash-actions">
              <button type="button" className="btn is-small" onClick={this.handleRetry}>
                Try again
              </button>
              {this.props.onDismiss && (
                <button type="button" className="btn is-small is-line" onClick={this.handleDismiss}>
                  Close
                </button>
              )}
              <button type="button" className="btn is-small is-line" onClick={this.handleReload}>
                Reload page
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (this.props.inline) {
      return (
        <div className="crash wrap" role="alert">
          <h2>We could not show {target}</h2>
          <p>The rest of the site still works. Try again, or reload the page.</p>
          <div className="crash-actions">
            <button type="button" className="btn is-small" onClick={this.handleRetry}>
              Try again
            </button>
            {this.props.onDismiss && (
              <button type="button" className="btn is-small is-line" onClick={this.handleDismiss}>
                Close
              </button>
            )}
            <button type="button" className="btn is-small is-line" onClick={this.handleReload}>
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="crash wrap" role="alert">
        <h1>We could not show this page</h1>
        <p>Something broke while drawing it. Reload the page, or go back to the home page.</p>
        <div className="crash-actions">
          <button type="button" className="btn is-small" onClick={this.handleReload}>
            Reload page
          </button>
          <button type="button" className="btn is-small is-line" onClick={this.handleHome}>
            Go to the home page
          </button>
        </div>
      </div>
    );
  }
}
