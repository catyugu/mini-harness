# UI Layout

English | [中文](README.zh.md)

`profiles/web.patch.yml` mounts `layout` from `@catyugu/mini-harness/ui-layout/frontend/browser`. Import `@catyugu/mini-harness/ui-layout` in browser code, not as a Node runtime. Layout owns the responsive frame, not conversation selection.

| Service       | Use                                                                |
| ------------- | ------------------------------------------------------------------ |
| `miniPages`   | Select a keyed `main` page; omit the key to return to Conversation |
| `miniTabs`    | Register a type and workspace-panel entry, then open a tab         |
| `miniDialogs` | Request confirmation; cancellation or lifetime end returns false   |
| `miniLayout`  | Close the navigation drawer                                        |

## Contribute a tab

Inject `miniTabs` and `miniSlots`, and use the workspace being displayed. Keep the type handle for the plugin lifetime. For a page and a dialog, see [Workbench](../../../examples/workbench/src/panel.tsx).

```tsx
const notes = ctx.miniTabs.register<{ text: string }>('example.notes', {
  persistence: {
    save: ({ text }) => text,
    restore: (data) => (typeof data === 'string' ? { text: data } : undefined),
  },
  title: () => 'Notes',
});
ctx.miniSlots.inject('panel.tab', () =>
  ctx.miniSlots.register({ name: 'panel.tab', key: 'example.notes' }, function Notes({ data }) {
    return <p>{(data as { text: string }).text}</p>;
  }),
);

// workspaceId comes from the workspace being displayed.
notes.open({ owner: workspaceId, key: 'notes', data: { text: 'Ready' } });
```

`panel.tab` and optional `panel.tab.title` use the type as key. Titles are presentation only. Panel actions provide `iconUrl`. A workspace, type and key identify one tab. Opening it again selects it. Sidebar actions use `sidebar.actions`; see [Slots](../ui-slots/README.md).

## Restoration

`persistence.save` stores a JSON descriptor, not view data. `restore` validates it in the target workspace. A lifetime `signal` always makes a tab temporary. Closing the panel preserves its tabs. Closing a tab aborts its view and removes its descriptor. A missing type is skipped until registered again; deleting a workspace clears its saved state.

Drag the desktop separator or focus it and use arrow keys. The sidebar starts at 340 CSS pixels and accepts 280–380. The panel narrows, then becomes a modal drawer when space runs out. Mobile navigation uses an overlay without a resize handle.
