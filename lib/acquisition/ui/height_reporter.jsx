"use client";

import React, { useEffect, useRef } from "react";

// Wraps a page shown in an iframe on someone's site and tells the parent how tall it is, now and whenever
// it changes: { type: "geiger:height", id, height }. The embed script sizes the frame from it.
export function HeightReporter({ id, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || window.parent === window) return undefined;
    const report = () => window.parent.postMessage({ type: "geiger:height", id, height: Math.ceil(node.getBoundingClientRect().height) }, "*");
    const observer = new ResizeObserver(report);
    observer.observe(node);
    report();
    return () => observer.disconnect();
  }, [id]);
  return <div ref={ref}>{children}</div>;
}

export default HeightReporter;
