/** A file let go of beside the editor would make the browser leave the page, and the open work with it. Returns what stops the guard. */
export function catchStrayDrops(): () => void {
  const guard = (e: DragEvent): void => {
    const types = e.dataTransfer?.types;
    // What somebody else on the page takes has been claimed by now.
    if (e.defaultPrevented || !(types?.includes('Files') || types?.includes('text/uri-list'))) {
      return;
    }
    const at = e.composedPath()[0];
    if (at instanceof HTMLElement && at.matches('input, textarea, [contenteditable]')) {
      return;
    }
    e.preventDefault();
    if (e.type === 'dragover') {
      e.dataTransfer!.dropEffect = 'none';
    }
  };
  addEventListener('dragover', guard);
  addEventListener('drop', guard);
  return () => {
    removeEventListener('dragover', guard);
    removeEventListener('drop', guard);
  };
}
