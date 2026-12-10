# UI Markdown

Owns Markdown parsing, sanitization, mathematical notation, incremental rendering and the localization of its own controls. The `miniMarkdown` capability binds Locale once at plugin activation. Consumers inject its `mount` action into views; History, Checkpoint and File Preview supply content and their DOM lifetime without passing translated copy-button or table labels. Content styling is independent of business views; code surfaces and icons reuse [UI Components](../ui-components/README.md).

The public [`mini-harness/ui-markdown`](src/browser/api.ts) contract exposes `mount(target, signal, linkIcon?)`, which returns `render(text)`, `append(chunk)` and `reset()`. Mount the renderer from the view's DOM Effect. Locale changes re-render its current content using the new labels. Aborting the view or unloading the Markdown plugin removes the locale subscription, clears feedback timers, detaches controls and releases the rendered DOM. The optional icon callback remains a rendering option; workspace navigation stays with its owning feature.

Marked parses GFM; DOMPurify sanitizes the result. KaTeX renders math with trusted commands disabled and expansion limits. Tables and display math can scroll horizontally. The incremental renderer keeps verified earlier blocks and reparses the unsettled tail. Reset it when the stream changes, and render the full text when settled.

The `core:markdown` Entry in the [Web Profile](../../../profiles/web.yml) owns the rendering capability, stylesheet and KaTeX font resources. The build stages pinned vendor assets under this package and retains one npm distribution. Existing [rendering scenarios](../../../test/browser/rendering.spec.ts) verify sanitization, stable streamed blocks, math, live locale changes and DOM disposal.
