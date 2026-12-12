# UI Layout

Owns the responsive application frame: navigation drawer, main page area, header, workspace panel, tabs and dialog mounting. Features contribute content through its services and slots. Conversation selection belongs to Conversation; Layout stores only presentation state and workspace-owned tabs.

## Public services and usage

Browser plugins import [`mini-harness/ui-layout`](src/browser/api.ts) and inject the services they use:

| Service       | Contract                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| `miniPages`   | Register a page, contribute a page with navigation, and open a registered page or return to the conversation. |
| `miniTabs`    | Register a typed tab renderer, contribute a workspace-panel entry, and open or inspect content.               |
| `miniDialogs` | Create a mounted dialog or request a confirmation.                                                            |
| `miniLayout`  | Close the navigation drawer.                                                                                  |

The [browser panel example](../../../docs/examples/browser-panel/web.tsx) is a build-checked example of a page and dialog. For a workspace tab, register the type once in the plugin's lifetime and retain the returned handle:

```tsx
const notes = ctx.miniTabs.register<{ text: string }>('example.notes', {
  persistence: {
    save: ({ text }) => text,
    restore: (data) => (typeof data === 'string' ? { text: data } : undefined),
  },
  title: () => 'Notes',
  View({ data }) {
    return <p>{data.text}</p>;
  },
});

// workspaceId comes from the workspace being displayed.
notes.open({ owner: workspaceId, key: 'notes', data: { text: 'Ready' } });
```

The fragment assumes a browser plugin injecting `miniTabs` and a valid workspace ID. Use the renderer's `signal` for listeners and requests when the view needs them.

## Ownership and lifecycle

`layout` in the [web Profile](../../../profiles/web.yml) injects `miniSlots` and imports shared components and publishes the frame services. It declares application outlets such as `sidebar.actions`, `header.title`, `header.actions`, `main` and `dialog.root`; see the [slot declarations](src/browser/api.ts) for names and cardinality. `main` is the keyed body seat: the conversation contribution registers under `MAIN_CONVERSATION_KEY` (`''`, exposed to contributors as `miniPages.mainKey`), and each page registers under its page ID. The frame renders every registered key and hides the inactive entries. The conversation stays mounted and hidden while a page is open, so its local view state and Composer draft persist; page views likewise stay mounted and keep their local state when another entry is selected. `header.title` is the single title seat and has no layout fallback: the title element is rendered only by a contribution and is absent when no contribution is registered. Conversation contributes `#viewTitle`, and the title block is hidden while a page is open. In the desktop frame, the sidebar brand, main title and workspace panel controls share the same first-row alignment. The main header has a separate second row for context and actions. `header.context` contains flexible context and navigation content; `header.actions` contains independent action contributions. Both accept React contributions; contributors own their visibility. Layout gives the header's remaining width to the shared action group. Contributions that do not fit are available through an ellipsis button. Only the overflowing suffix becomes a native popover; the same mounted controls return inline as space becomes available. The frame derives actual widths and drawer modes from viewport space and user preferences, then projects those values to CSS and ARIA.

Page IDs occupy the `main` keyed slot. `miniPages.contribute` adds a titled page with a sidebar action. A page that owns its full presentation can register in `main` directly. The calling Fiber owns each registration. Removing the selected page returns to the conversation. A dialog accepts a component and exposes `open(data)` and `close()`. The caller owns the contribution and React owns the mounted content. Use `miniDialogs.confirm(message, { signal, title, confirmLabel })` for a confirmation; it resolves to `false` on cancellation or lifetime end.

A tab type can supply a `Title` component in addition to its body `View`. The keyed `panel.tab.title` seat renders that component with the current data and localized title; without a contribution it renders the title string. Like the body seat, the title can be replaced independently through `miniSlots.register`. Titles are presentation-only and must not contain interactive controls.

Tab types and panel entries belong to the registering Cordis fiber. Choose a stable, namespaced string for each type. A tab is identified by workspace, type and key. Opening the same identity selects the existing tab. An optional `signal` bounds the lifetime of a temporary tab.

The workspace panel owns open state, tab order and selection. It stores those values per workspace in browser local storage. Tab types opt in with a `persistence` codec. `save` runs when opening a tab and returns a JSON resource descriptor or `undefined` for a temporary tab. Supplying a lifetime signal always makes a tab temporary. `restore` validates the stored data and reconstructs the renderer's input using the workspace scope. Keep resource contents and view objects in the feature that owns them. When a temporary tab is active, reload selects the last restorable tab or Start.

Closing the panel keeps its tabs. When tabs overflow, the tab list scrolls independently of the Start and panel-close buttons. Opening, switching, restoring or resizing the panel brings the active tab and its close button into view. Closing a tab removes its descriptor and aborts its view. Switching workspaces releases the previous workspace's views and reads the target workspace state. A view is created when its tab first becomes visible. Unavailable types are skipped until they register. Disposing a plugin releases its views and removes temporary tabs, but retains persistent descriptors for restoration when the type registers again. An unregistered type is not an invalid descriptor. A known type validates its descriptor only during explicit restoration. Pruning a deleted workspace clears its state. Refresh releases the running views while preserving the stored descriptors.

On desktop, the navigation sidebar starts at 340 CSS pixels and can be resized from 280 to 380 pixels by dragging its inner edge or using the arrow keys on the focused separator. The browser remembers the selected width, including across reloads and collapse/expand. The sidebar width and collapse state are controlled by the user. Layout reduces the workspace panel's displayed width to reserve space for the main area, then switches it to a modal drawer if the three regions no longer fit. The panel retains its selected width and mounted tabs as space returns. On mobile the navigation remains an overlay drawer without a resize handle.

Layout has no plugin configuration. Its responsive behavior and resize state are implemented in [`layout.ts`](src/browser/layout.ts); typed tab ownership is implemented in [`right-tabs.ts`](src/browser/right-tabs.ts).

## Verification

[File-view tests](../../../test/browser/files.spec.ts) cover tabs, responsive panels and viewport constraints; [navigation tests](../../../test/browser/navigation.spec.ts) and [plugin tests](../../../test/browser/plugins.spec.ts) exercise contributions and cleanup. See [UI Slots](../ui-slots/README.md) for replacement semantics and [frontend composition](../../../docs/subsystems/frontend.md) for shared view state.
