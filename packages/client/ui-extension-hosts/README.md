# Optional extension hosts

This browser plugin supplies composed connection, review, file-action and session surfaces for installed plugins. It supplies presentation and occurrence-local interaction; callers retain their data, authorization, transport, pending operations and settlement. It adds no connection backend, account provider, code-host client, dynamic-code runner or default main panel.

The private workspace remains part of the single `mini-harness` npm package. Enable the ordinary entry in the Web Profile when a plugin uses these hosts:

```yaml
- id: extension-hosts
  name: mini-harness/plugins/ui-extension-hosts
```

Import the contracts from `mini-harness/ui-extension-hosts`. The browser entry requires `miniSlots` and `locale`. Sidebar chat activates in a native Cordis subcomposition while `miniTabs` and `miniSelection` are available. The other surfaces remain available without that subcomposition. No entry is added to the default Profile.

## Mounting a host

A factory definition owns its named child positions. Obtain its component during plugin composition, then render it in an existing Slot view. Every mount has its own lifetime, focus, disclosure and unfinished form. Session factories require the actual Session scope; root factories intentionally discard an inherited Session scope. The [API](src/browser/api.ts) defines all required owner data and callbacks.

| Factory                                       | Scope   | Caller supplies                                                                      |
| --------------------------------------------- | ------- | ------------------------------------------------------------------------------------ |
| `contextMenu.button`                          | root    | Captured target and available actions                                                |
| `connector.account`                           | root    | One provider-owned account snapshot, status/section presentation and operations      |
| `settings.remoteConnection`                   | root    | Invitation, link and pairing state, owner-authorized actions and Settings close      |
| `connectors.content`                          | root    | Catalog entries, controlled detail selection and navigation                          |
| `conversation.session.panel`                  | session | Activity summaries, environment values and overlay dismissal                         |
| `conversation.session.panel.fold`, `.details` | root    | Controlled fold state or row details                                                 |
| `deliverables.file`                           | session | File identity, availability, pending state and open/reveal settlement                |
| `forge.review`                                | session | Prepared changes, annotation sources, controlled line selection and comment delivery |
| `sidechat.content`                            | session | The real Session scope and its workspace                                             |
| `tool.cordis.run`                             | session | Validated package, plugin and invocation identities with display status              |

For example, a connection provider can mount its existing read-only projection in the native Settings dialog. This helper does not duplicate that provider's state:

```tsx
import type { Context } from 'mini-harness/cordis';
import type { Observable } from 'mini-harness/ui-runtime/observable';
import type { SlotProps } from 'mini-harness/ui-slots';
import type { RemoteConnectionProps } from 'mini-harness/ui-extension-hosts';
import type {} from 'mini-harness/ui-settings';

export function registerConnectionSettings(
  ctx: Context,
  connection: Observable<Omit<RemoteConnectionProps, 'close'>>,
) {
  const RemoteConnection = ctx.miniSlots.factory('settings.remoteConnection');
  ctx.miniSlots.register(
    'settings.section',
    ctx.miniSlots.bind(
      (_owner: Observable<SlotProps<'settings.section'>>) => ({ hooks: { connection } }),
      'common',
    )(function ConnectionSettings({ close, useConnection }) {
      return <RemoteConnection {...useConnection((value) => value)} close={close} />;
    }),
    { id: 'provider-connection', metadata: { title: { en: 'Connection', zh: '连接' } } },
  );
}
```

A third party can replace `settings.remoteConnection.content` and append `settings.remoteConnection.extensions` independently. Both receive the same current owner state and actions. The native Settings launcher separately owns `settings.launcher.notifications`, whose generic `active` and `openSettings` props support a contributed notification without an account UI.

An embedded conversation uses the existing Conversation factory and its authoritative Session model and Composer draft:

```tsx
const Sidechat = ctx.miniSlots.factory('sidechat.content');
// Inside the caller's registered view, with IDs obtained from Client Sessions:
<Sidechat scope={{ kind: 'session', sessionId }} workspaceId={workspaceId} />;
```

`sidechat.conversation` replaces that embedded content. `sidebar.chat.conversation` replaces the separate native right-tab occurrence. The enabled plugin adds **Open conversation beside** to a real session-row menu. Its `session-chat` tab type stores only a validated Session ID and title in Layout's existing workspace/type/key persistence. Opening an identity twice selects its existing tab. Disabling the host removes the view and preserves restorable descriptors; re-enabling restores the actual Session. Selection owns workspace navigation, Layout owns tabs, and Conversation owns all history and drafts.

## Owner boundaries and extension behavior

Context-menu actions and `contextMenu.content` use an explicit target captured when that occurrence opens. `contextMenu.icon` is keyed by the action's icon key; content is keyed by target kind. Plugins may augment `ContextMenuTargetMap` with their own typed objects. Contributed menu rows use `role="menuitem"` and the supplied dismissal callback. The native popover handles outside dismissal and Escape; arrows, Home/End and Tab retain predictable focus. Closing, reopening or unloading aborts the opening's action signal and withdraws its custom views. Menu actions report failures in that occurrence.

Connector navigation is controlled: `connectors.actions` and `connectors.custom` share `view`/`setView`. Account status accepts provider data rather than resolving a separate account registry. Connection callbacks own access checks, expiry, cancellation and link copying. The host never persists or logs credential URLs and never invokes a privileged route on its own.

The Session panel renders Environment first, keyed activity icons and list-section metadata. Section registrations provide `metadata: {label}` and a stable id; their keyed title accessories use that id. `environment` addresses the built-in section's accessory. Sections with no rendered content leave no empty title. The fold factory receives its parent's state and callback; the panel uses it only when folding saves at least two rows. Row details share the same real values in a native disclosure. Overlay dismissal is supplied by the caller; no second application geometry or panel-visibility owner is created.

Deliverable actions receive an opaque provider-owned `actionUrl`, `available`, `pending` and `onAction(action, application?)`. The host never fetches that address or treats it as a permission. `presentation: 'delivery' | 'review'` selects the independently extensible action position. The provider distinguishes acknowledged opens/reveals, failures and deliberately skipped requests. A failed result belongs to that file identity; it cannot appear on a replacement file.

The review host consumes prepared diff lines instead of implementing another Git parser or store. It derives its `ChangesTarget.sessionId` from the actual factory scope. File menus retain the captured target; annotation keys select their source, and annotations attach at their range's final line. File-wide, missing-line and outdated annotations remain visible below the file. Comment draft and pending delivery belong to the full source target and line selection; failure retains the draft, success closes that selection, and a late result cannot close or overwrite a replacement form even when its file and range match. Toolbar contributions mount once as a bar in a wide container or, below 480 px, inside an opening-owned menu with the real dismissal callback. Closing the narrow menu releases its contributions. Change-request contributions receive their actual target/status; the conversation position reuses `conversation.content`. Workspace selection remains an owner callback, forwarded to the default conversation and available to a replacement view.

`tool.view.cordis` uses the calling plugin's stable `pluginId` as its key and receives `packageId` and `pluginRunId`. These are presentation identities, not capabilities. The trusted producer must derive them from its validated record and maintain its own execution/permission boundary. The host neither evaluates code nor exposes a runner, authorization token, global Context or service to a view.

All ordinary positions use the [UI Slots](../ui-slots/README.md) priority, ordered-list, keyed selection and unload/restoration contracts. Removing a host revokes its child declarations and resources; active foreign registration intent is admitted again when the host returns. Factories create no default whitespace until a caller mounts them. All controls remain in the same React tree using [shared components](../ui-components/README.md), locale and theme tokens.

## Verification

The installed third-party review-desk scenario in [extension-hosts.spec.ts](../../../test/browser/extension-hosts.spec.ts) mounts the families against two actual Sessions. It exercises actions, explicit keys/scopes, independent occurrences, native sidebar persistence, contribution replacement and host removal/restoration. It uses a local mock model and fixture-owned connection/review data; it does not contact a connection provider or code host. Full UI comparisons and installed-package verification use the existing browser and package gates.
