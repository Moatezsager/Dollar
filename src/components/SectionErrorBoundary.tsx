import React, { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Local boundary for one page section (e.g. the USD chart): a render
 * failure there degrades that section only instead of taking the whole
 * visitor page to the full-screen ErrorBoundary.
 */
export class SectionErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  public static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  public componentDidCatch(error: Error) {
    // Section-local: log for diagnosis, do not page the admin alert path
    // that the full-page boundary feeds.
    console.error("[SectionErrorBoundary]", error);
  }

  public render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

export default SectionErrorBoundary;
