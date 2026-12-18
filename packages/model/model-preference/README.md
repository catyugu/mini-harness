# Model preference

English | [中文](README.zh.md)

`ModelPreference` exposes the last explicit choice. Its provider `harnessModelPreference` observes `conversation/input-delivered`. It persists the effective model in the plugin’s Config only for an accepted, explicit user selection. Inherited choices and programmatic messages do not overwrite it. The saved choice survives catalog changes; [Model selection](../model-selection/README.md) resolves it in the caller’s scope.
