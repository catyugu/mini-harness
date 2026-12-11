# File view contributions

[`web.tsx`](web.tsx) is a browser contract example used by the existing file-view browser tests. It reads actual document bytes through the preview owner's cancellable `read` capability and supplies independent native Office, PDF, spreadsheet and extension-keyed document presentations. The simple byte inspector demonstrates the boundary; it is not an Office conversion engine.

The controls exercise renderer withdrawal, reinstatement, and a retained failure callback from an older content revision. Two controlled file-tree factory occurrences select different local accessories and retain independent expansion state. The Files and File Preview READMEs own the public contracts and lifetime rules.

Install this as a browser entry beside the normal Files and File Preview plugins. It needs no Host implementation beyond an empty `apply()` and adds no default product behavior.
