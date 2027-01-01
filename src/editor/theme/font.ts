import inter from '@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2?inline';
/** Apple devices show the interface in their own San Francisco. Everywhere else it is Inter, which is drawn along the same lines (SIL Open Font License 1.1). Fonts can't be declared inside a shadow root, so it is given to the page under a name of its own. A theme's `font` takes its place. */
let asked = false;
export function loadFont(): void {
  if (asked || typeof FontFace === 'undefined' || /Mac|iPhone|iPad/.test(navigator.platform)) {
    return;
  }
  asked = true;
  new FontFace('nle-inter', `url(${inter})`, { weight: '100 900' }).load().then(
    (f) => document.fonts.add(f),
    () => {
      /* The system's own takes over. */
    },
  );
}
