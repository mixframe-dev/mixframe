# Side by side with another engine

Runs the same calls here and in `@cesdk/engine`, and compares numbers and pixels.

```sh
npm install --prefix test/reference
npm run test:reference                      # everything
ONLY="cut|track" npm run test:reference     # some of it
STRICT=1 npm run test:reference             # fail when something differs that isn't marked
```

Pictures go to `out/`: ours, theirs, and the difference in red. The other engine is installed only in this folder and is not part of the published package. It runs without a license in its evaluation mode, which draws a mark on every picture; those pixels are left out of the comparison. Nothing is sent over the network. Read its license before you use it here, above all if you sell an editor.

In `cases.ts`, `differs` says why a result is different on purpose.
