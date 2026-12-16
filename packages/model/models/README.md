# Models

English | [中文](README.zh.md)

Models presents a provider-independent directory and composer picker. Discovery and transport use the [LLM contract](../llm/README.md); [Pi](../provider-pi/README.md) is optional.

## Contributions

Inject `harnessModels`. A `ModelSource` lists discoverable choices and resolves each to capabilities. It may resolve dynamic IDs not listed and use `available()` for asynchronous discovery. Register source and adapter together as in [Add a model provider](../../../docs/cookbook/adding-a-model-provider.md). Use `registerOverride` only to replace transport while retaining the selected definition.

Mutable sources emit `models/source-changed` with `catalog` for structure or `auth` for authentication. The runtime propagates catalog changes through `models/catalog-changed`. List and resolution must agree on ordered, unique `thinkingLevels`. A new image needs an image-capable model; historical images can become text references.

## Selection in the browser

`miniModels` projects the directory; the Host admits requests. A new draft follows the visible configured [recent choice](../model-preference/README.md) unless explicitly overridden. Without one it shows **Choose model**. Existing conversations retain branch choices. [Model selection](../model-selection/README.md) owns resolution.

Search matches every word, case-insensitively, across provider and model names or IDs. Clearing restores provider groups. The model and thinking panes are separate. Extensions can contribute to `conversation.model.label`, `conversation.model.options` and `conversation.model.pane`.
