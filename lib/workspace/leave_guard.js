// The open editor's question before unsaved work is dropped: (go) => void, or null when nothing would be lost.
let ask = null;

// Runs `go` now, or hands it to the open editor, which runs it once the person agrees to leave.
export function leaveTo(go) {
  if (ask) ask(go);
  else go();
}

// Registers an editor's question; returns the function that takes it away again.
export function guardLeaving(onAsk) {
  ask = onAsk;
  return () => {
    if (ask === onAsk) ask = null;
  };
}

// For a record that was just deleted: its unsaved edits no longer matter.
export const forgetUnsaved = () => guardLeaving(null);
