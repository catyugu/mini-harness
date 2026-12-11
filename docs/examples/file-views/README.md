# File view contributions

[`web.tsx`](web.tsx) is a browser contract example used by the existing file-view browser tests. It reads actual document bytes through the preview owner's cancellable `readOriginal` capability and supplies independent native Office, PDF, spreadsheet and named document presentations. The inspectors demonstrate the boundary; they are not an Office or PDF rendering engine.

The optional conversion capability resolves a preconverted export at `<original path>.pdf` through the source owner's authorized read capability. Its PDF presentation receives only that artifact's bytes, exposes a downloadable PDF with an occurrence-owned object URL, and never substitutes original Office bytes. The browser fixture supplies genuine DOCX/XLSX/PPTX documents and two valid one-page PDFs. Conversion controls can retain a pending result until after its request has been cancelled to exercise stale-result exclusion.

The controls exercise renderer withdrawal/reinstatement, compound suffix selection, native controls without a body, a retained failure callback, same-key memory payload changes and resource replacement inside a real RightTab. The event display distinguishes view disposal from record closure. Two controlled file-tree factory occurrences select different local accessories and retain independent expansion state. The Files and File Preview READMEs own the public contracts and lifetime rules.

Install this as a browser entry beside the normal Files and File Preview plugins. It needs no Host implementation beyond an empty `apply()` and adds no default product behavior.
