# Third-party software

mini-harness is licensed under MIT (Copyright 2026 Catyugu).

The architecture is informed by DeepSeek Harness, which is distributed under the MIT License:

Copyright (c) 2026 DeepSeek

The folder, settings, disclosure triangle, new-chat and ellipsis icon contours in `packages/client/ui-components/src/browser/icons.ts` are adapted from the DeepSeek Harness icon artwork (MIT), without its product branding.

File and directory icons use the Symbols icon theme, version 0.0.25, pinned to commit `a405d32cca082d838ad7739b6d0044dea9dbbb79` of [miguelsolorio/vscode-symbols](https://github.com/miguelsolorio/vscode-symbols). The original manifest, 371 SVG files and MIT license are preserved under [the bundled Symbols directory](packages/client/ui-components/src/browser/symbols/). The browser adapter reads the upstream filename, extension and folder associations directly; it does not run the VS Code extension. The assets and notice are included in the npm package.

The Pi model transport package (`@earendil-works/pi-ai`) is distributed under the MIT License. Copyright notices and licenses from Pi and its transitive dependencies remain in their respective npm packages. The shared Cordis runtime is based on the DeepSeek Harness fork of Cordis (MIT), including a small set of Cosmokit helpers (MIT). Its source origins and changes are recorded in [vendor/cordis](vendor/cordis/README.md), with the original notices at [Cordis LICENSE](vendor/cordis/LICENSE), [Cordis Loader LICENSE](vendor/cordis-loader/LICENSE), and [Cosmokit LICENSE](vendor/cosmokit/LICENSE).

No bundled DeepSeek commercial integrations or branding assets are used in mini-harness. When importing upstream source code into this repository, preserve its required copyright notices and license text. Installing mini-harness with npm also installs standard third-party runtime dependencies subject to their own licenses.

The npm tarball includes the framework notices under `vendor/`. The licenses for Marked (MIT), DOMPurify (Apache-2.0 OR MPL-2.0), KaTeX (MIT), and the KaTeX fonts ([SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)) are in `packages/client/ui-markdown/src/browser/vendor/`.

The shared browser runtime bundles React, React DOM, and Scheduler (MIT). Their licenses are in `vendor/react/` in the tarball.

The prompt editor bundles CodeMirror and its browser dependencies. Their notices are included in `packages/conversation/conversation/src/browser/vendor/` in the tarball. Profile parsing uses the `yaml` npm package (ISC).

Native terminal support uses the `@lydell/node-pty` distribution of Microsoft node-pty (MIT). Its license is provided by the npm packages.

The Cordis patch evaluator and YAML expression tag, and the credentials document parser/editor, are adapted from DeepSeek Harness (MIT, Copyright (c) 2026 DeepSeek), pinned at `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`. The full MIT notice is included in [vendor/cordis-include/LICENSE](vendor/cordis-include/LICENSE).
