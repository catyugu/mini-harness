# Model selection

Provides the replaceable default `harnessModelSelection` policy using explicit input, branch history and recent model preferences. [`@catyugu/mini-harness/model-selection`](src/index.ts) exports the policy and preference contracts and thinking inheritance rules. The policy depends only on the LLM catalog, not provider administration.

A policy receives explicit `{ models, recent }` values alongside the requested options and branch selection. `models` exposes read-only catalog lookup and resolution; the caller supplies the nearest scoped capability. The policy receives no Cordis Context and performs no dependency lookup or lifecycle work. A replacement can capture additional dependencies declared by its own plugin. The default strategy uses this same policy for pure admission checks, message delivery and Session Event delivery.

Omitting `thinkingLevel` inherits the branch choice when the model still declares it. Explicit `null` clears that choice and restores the provider default. Any explicit level, including `off`, must occur in the selected model’s `thinkingLevels`.
