# UI Markdown

Owns Markdown parsing, sanitization, mathematical notation and incremental rendering. Native views import `renderMarkdown` and `createStreamingMarkdown` from the workspace package and supply `markdownLabels` resolved by their locale face. Content styling is independent of business views; code surfaces and icons reuse [UI Components](../ui-components/README.md).

Marked parses GFM; DOMPurify sanitizes the result. KaTeX renders math with trusted commands disabled and expansion limits. Tables and display math can scroll horizontally. The incremental renderer keeps verified earlier blocks and reparses the unsettled tail. Reset it when the stream changes, and render the full text when settled.

The `core:markdown` Entry in the [Web Profile](../../../profiles/web.yml) owns the stylesheet and KaTeX font resources. The build stages pinned vendor assets under this package; no extra runtime service or npm distribution is introduced. Existing rendering browser scenarios verify sanitization, streaming and math.
