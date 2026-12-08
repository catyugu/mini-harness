# Third-party software

mini-harness is licensed under MIT (Copyright 2026 Catyugu).

The architecture is informed by DeepSeek Harness, which is distributed under the MIT License:

Copyright (c) 2026 DeepSeek

The folder, settings, disclosure triangle, new-chat and ellipsis icon contours in `packages/ui/ui-components/src/browser/icons.ts` are adapted from the DeepSeek Harness icon artwork (MIT), without its product branding.

The Pi model transport package (`@earendil-works/pi-ai`) is distributed under the MIT License. Copyright notices and licenses from Pi and its transitive dependencies remain in their respective npm packages. The shared Cordis runtime is based on the DeepSeek Harness fork of Cordis (MIT), including a small set of Cosmokit helpers (MIT). Its source origins and changes are recorded in [vendor/cordis](vendor/cordis/README.md), with the original notices at [Cordis LICENSE](vendor/cordis/LICENSE), [Cordis Loader LICENSE](vendor/cordis-loader/LICENSE), and [Cosmokit LICENSE](vendor/cosmokit/LICENSE).

No bundled DeepSeek commercial integrations or branding assets are used in mini-harness. When importing upstream source code into this repository, preserve its required copyright notices and license text. Installing mini-harness with npm also installs standard third-party runtime dependencies subject to their own licenses.

The npm tarball includes the framework notices under `vendor/`. The licenses for Marked (MIT), DOMPurify (Apache-2.0 OR MPL-2.0), KaTeX (MIT), and the KaTeX fonts ([SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)) are in `packages/ui/ui-markdown/src/browser/vendor/`.

The prompt editor bundles CodeMirror and its browser dependencies. Their notices are included in `packages/conversation/conversation/src/browser/vendor/` in the tarball. Profile parsing uses the `yaml` npm package (ISC).

The production browser runtime bundles React, React DOM and Scheduler (MIT). Their licenses are included in `packages/web/ui-runtime/src/browser/vendor/react/` in the tarball. The installed harness does not require these npm packages at runtime.

Native terminal support uses the `@lydell/node-pty` distribution of Microsoft node-pty (MIT). Its license is provided by the npm packages.
