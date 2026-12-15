# Cordis Include and Profile patches

The patch evaluator and YAML expression syntax are adapted from DeepSeek Harness, revision `da0d9842537f4ce472691d53ad9467eaa5a0b0a8` (MIT). See [LICENSE](LICENSE).

`patch.ts` composes ordered insert and override rows with global Entry identities. `yaml.ts` preserves the native `!!js` tag. `index.ts` resolves the manifest's bundle files, composes user/home/CLI patches, mounts server Entries, and owns the transactional Profile/Home document editor. Runtime scope resources are supplied by mini-harness's scope plugin. See [Profiles](../../docs/profiles.md).

The caller selects a runtime and supplies the default for declarations that omit one. Include selects entries by exact runtime identity and passes ordinary EntryOptions to the Loader. Its transaction covers declaration validation, the selected Loader and YAML persistence. Other runtimes consume the accepted declaration in their own lifecycle.

## Configuration edits

Include owns file observation for the resolved YAML layers and routes invalidations through the same Loader transaction as editor changes. Its watchers follow the Include activation and stop at drain. See [Live configuration](../../docs/profiles.md#live-configuration) for the observable contract.

`harnessProfile.configuration(id, target)` reads accepted raw current, inherited and target-owned configuration independently, together with an Entry version and editability. The inherited composition removes only that target's configuration fields, retaining declarations, other fields, raw expressions and other layers.

`editConfig` accepts optional `{ version, target, restore }` editor options. Inside the native Loader queue it reloads source layers, checks the same Entry version, rejects higher-layer masking, validates/reconciles the complete candidate and writes the selected YAML document atomically. The Loader rolls back accepted runtime changes if activation or persistence fails. `restore` removes the target's own configuration and reveals the original inherited source. User-facing field contracts live in the native Config schema, outside this layer.

## 配置编辑

`harnessProfile` 是 Profile 与 Home patch 的唯一持久化拥有者。读取接口分别返回当前原始配置、去掉本层覆盖后的继承配置、本层覆盖、条目版本和可编辑性。编辑在 Loader 串行队列内重新读取文件并检查版本，验证、运行时协调与原子落盘属于同一次事务。失败时回滚运行时，恢复继承时直接移除本层覆盖，并保留原始表达式和其他条目的配置。
