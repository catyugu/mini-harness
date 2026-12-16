# Architecture

English | [中文](architecture.zh.md)

One npm package ships a launcher and Cordis plugins. A private workspace defines [source ownership](packages.md), its exports define module dependencies, [Profiles](profiles.md) select plugins and a Fiber owns each activation. A directory, an installed package and a running plugin are different things.

## Library and feature boundaries

A library supplies reusable mechanisms. A feature owns business decisions. Host and browser use separate [Cordis](cordis.md) graphs, with shared schemas rather than shared service instances.

```mermaid
flowchart TD
  Client[Client Feature] --> Shared[Shared endpoint and Config schemas]
  Host[Host Feature] --> Shared
  Client --> Renderer[Library: Renderer]
  Client --> Transport[Library: Client Transport]
  Host --> Runtime[Library: Cordis and domain-neutral transport]
  View[React business view] --> Props[Injected props, hooks and commands]
  Renderer --> Props
```

| Consumer        | Allowed dependency                                     | Keep out                                         |
| --------------- | ------------------------------------------------------ | ------------------------------------------------ |
| Library         | Neutral vocabulary and other libraries                 | Feature-specific policy                          |
| Host feature    | Host services and shared schemas                       | Browser implementations and React                |
| Browser feature | Browser services and shared wire contracts             | Node resources and Host implementations          |
| React view      | Injected selectors, data, localized labels and actions | Context, domain services and direct remote calls |

## Composition and replacement

The [Host](../packages/app/host/README.md) owns the process and Home. Profile boots Include and Loader. A service requirement permits another provider; an Entry requirement names an essential activation. GUI switches are separate policy. Replace a provider and disable its predecessor in one transaction. [Scope groups](scoped-providers.md) inherit according to resource ancestry, not the selected browser tab.

[Web App](../packages/app/web-app/README.md) publishes active browser companions and independently selected `frontend/browser` entries. [Transport](subsystems/transport.md) validates both sides of each endpoint. [UI Runtime](../packages/client/ui-runtime/README.md) mirrors public configuration by Host Entry ID. The Profile validates and commits each edit. Ordinary values and language changes need not rebuild the browser graph.

## State ownership

1. [Sessions](subsystems/sessions.md) owns durable history and identity. [Conversation](../packages/conversation/conversation/README.md) distinguishes accepted input, delivered input, timeline and model context. [Tasks](../packages/tasks/README.md) schedules work; a Run uses one exclusive conversation lane.
2. The default [execution strategy](subsystems/execution.md) resolves [Models](../packages/model/models/README.md), Agent and Tools in scope. A request binds a provider generation. Replacing one Pi connection withdraws that generation without taking over other providers.
3. The [browser](subsystems/frontend.md) selects IDs and retains a model for each observed session. That model owns history, replay, queue, errors and mutation guards. The composer owns drafts. [Layout](../packages/client/ui-layout/README.md) owns tabs. A projection is not another mutable authority.

## Terminology

| Term            | Meaning                                                        |
| --------------- | -------------------------------------------------------------- |
| Entry           | Plugin declaration and its Loader identity                     |
| Fiber           | Resource owner for one activation                              |
| Model           | Domain or client state owner, distinct from an LLM choice      |
| Observable      | Read-only `getSnapshot` and `subscribe`                        |
| Renderer        | Slot selection, hook injection, localization and view lifetime |
| Config override | Raw value authored in one patch layer                          |
| Endpoint        | Method, path and validated input/output schemas                |

For the installed release, use [Documentation](../packages/documentation/README.md). Its reference comes from formal exports and declarations, not the live instance. To extend a capability, [create a plugin](cookbook/creating-a-plugin.md) and [publish ordinary exports](plugins.md).
