# Model controls

This browser plugin presents the shared model directory and provider configuration. The model backend and versioned configuration editor remain the owners of accepted data. React owns only search, popup, pane and unsaved form state.

`models.picker` is a `session-maybe` factory. Compose it with `miniSlots.factory('models.picker')` and mount the returned component with `choice`, `select`, optional `clear`, labels, `name`, `variant` and `disabled`. Each mount has its own search, focus, pane and lifetime; a mounted picker does not read the globally selected session. The composer contribution resolves its draft through `miniComposer.forScope(scope, signal, workspaceId)` and acquires the explicit session's data. Root occurrences receive an explicit workspace identity. Its picker uses the native form-control name `model`; `/model` invokes that documented control through the originating command context's `source.elements.namedItem('model')`. Replacement composers can mount the factory with the same name. The command never searches for another visible form.

The factory owns these extension positions:

| Slot                               | Kind           | Owner data                                                                                   |
| ---------------------------------- | -------------- | -------------------------------------------------------------------------------------------- |
| `conversation.input.model.options` | list           | `locked`, `dismiss`, `reportFailure`, `openPane({key,title})`                                |
| `conversation.input.model.pane`    | keyed          | `locked`, `dismiss`, `reportFailure`                                                         |
| `conversation.input.model.label`   | single, inline | provider identity/name, exact model, `placement` (`trigger`, `menu` or `option`), `selected` |

Their scope is `session-maybe`, so the same factory works for an existing conversation, an empty workspace draft and a root settings form. Model labels stay noninteractive. The shared popup opening owns the option and pane contributions' signal; closed pickers mount neither. Option contributions render keyboard reachable menu items. A pane can provide an autofocus control; otherwise its section receives focus. Escape or Shift+Tab from the first focus target returns to the originating menu item before a subsequent Escape dismisses the picker. Failure feedback belongs to the picker occurrence and remains visible when reported after its menu closes. Composer controls consume the originating draft's `locked` input contract; they do not infer a second lock from global selection.

The `settings.section` contribution with ID `models` owns:

| Slot                            | Kind   | Owner data                              |
| ------------------------------- | ------ | --------------------------------------- |
| `settings.models.provider-card` | keyed  | provider, `configured`, `keyConfigured` |
| `settings.models.sign-in`       | single | `complete`, `useApiKey`                 |
| `settings.models.footer`        | list   | none                                    |

Provider-card keys are the backend's actual adapter family, so several configured routes share the same card contribution. `configured` means an accepted provider configuration exists; `keyConfigured` means an API key resolves for that connection, independently of stored OAuth credentials or authentication readiness. The directory uses the separate `ready` fact to display availability. The optional sign-in choice is mounted before the credential editor; its fallback opens that editor directly, and it contains no bundled commercial login integration. The footer follows the add controls. Registration metadata supplies the settings navigation label and icon; there is no parallel section registry.

The provider editor uses shared `Field`, `Select`, `DisclosureRow`, `PanelHeader`, buttons and dialogs. Drag hit testing remains local to the catalog because pointer coordinates determine an actual insertion point. Browser tests cover provider save/discovery/protocol changes, actual extension mounts, picker independence and keyboard pane navigation.
