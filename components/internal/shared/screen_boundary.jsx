"use client";

import React from "react";
import { TriangleAlert } from "lucide-react";
import { Button, EmptyState } from "@geiger/ui";

// Keeps the menu and top bar alive when one screen breaks. Moving to another place (`place` changes) clears the error.
export class ScreenBoundary extends React.Component {
  state = { broken: false, place: this.props.place };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  static getDerivedStateFromProps(props, state) {
    return props.place === state.place ? null : { broken: false, place: props.place };
  }

  componentDidCatch(error, info) {
    console.error("[screen]", this.props.title, error, info?.componentStack);
  }

  render() {
    if (!this.state.broken) return this.props.children;
    const { title, onHome } = this.props;
    return (
      <EmptyState
        icon={TriangleAlert}
        title={title ? `${title} stopped working` : "This screen stopped working"}
        description="What you saved is safe. Try again, or open another screen."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {onHome ? (
              <Button variant="outline" className="border-border bg-surface-card hover:bg-surface-active" onClick={onHome}>
                Go to Overview
              </Button>
            ) : null}
            <Button onClick={() => this.setState({ broken: false })}>Try again</Button>
          </div>
        }
      />
    );
  }
}

export default ScreenBoundary;
