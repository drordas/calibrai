import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "Error inesperado de renderizado",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("Uncaught React error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-sm border border-destructive/40 bg-card p-6 space-y-4 shadow-sm">
            <div className="flex items-center gap-2.5 text-destructive">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="font-serif text-lg font-bold">
                Se ha producido un error en la interfaz
              </h1>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Puedes recargar la aplicación para continuar trabajando sin perder tus datos guardados en el servidor.
            </p>
            {this.state.errorMessage && (
              <pre className="p-2.5 rounded-sm bg-muted/60 border border-border text-[11px] font-mono text-foreground overflow-x-auto whitespace-pre-wrap break-words">
                {this.state.errorMessage}
              </pre>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Recargar aplicación</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
