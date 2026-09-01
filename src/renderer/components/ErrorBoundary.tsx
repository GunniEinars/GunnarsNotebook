import { Component, ErrorInfo, ReactNode } from 'react';
// A class component can't use the useTranslation hook, so it reads the
// global i18next instance directly — same translated strings, imperative call.
import i18n from '../i18n';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
    this.setState({ error, errorInfo });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-8">
          <div className="max-w-xl w-full bg-card rounded-lg border p-8 shadow-lg">
            <h1 className="text-2xl font-bold text-destructive mb-4">
              {i18n.t('shell:somethingWentWrongTitle')}
            </h1>
            <p className="text-muted-foreground mb-4">
              {i18n.t('shell:appEncounteredErrorIntro')}
            </p>
            <ul className="list-disc list-inside text-sm text-muted-foreground mb-6 space-y-1">
              <li>{i18n.t('shell:causeDbConnection')}</li>
              <li>{i18n.t('shell:causeMissingConfig')}</li>
              <li>{i18n.t('shell:causeNetworkConnectivity')}</li>
            </ul>

            {this.state.error && (
              <div className="mb-4">
                <p className="font-semibold text-sm mb-2">{i18n.t('shell:errorColonLabel')}</p>
                <pre className="text-xs bg-muted p-3 rounded overflow-auto max-h-32">
                  {this.state.error.message}
                </pre>
              </div>
            )}

            {this.state.errorInfo && (
              <div className="mb-4">
                <p className="font-semibold text-sm mb-2">{i18n.t('shell:componentStackLabel')}</p>
                <pre className="text-xs bg-muted p-3 rounded overflow-auto max-h-48">
                  {this.state.errorInfo.componentStack}
                </pre>
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => window.location.reload()}
                className="px-4 py-2 bg-primary text-primary-foreground rounded hover:bg-primary/90 text-sm font-medium"
              >
                {i18n.t('shell:reloadApplicationButton')}
              </button>
              <button
                onClick={() => this.setState({ hasError: false, error: null, errorInfo: null })}
                className="px-4 py-2 bg-secondary text-secondary-foreground rounded hover:bg-secondary/90 text-sm font-medium"
              >
                {i18n.t('shell:tryAgainButton')}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}


