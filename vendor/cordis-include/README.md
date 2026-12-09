# Cordis Include and Profile patches

The patch evaluator and YAML expression syntax are adapted from DeepSeek Harness, revision `da0d9842537f4ce472691d53ad9467eaa5a0b0a8` (MIT). See [LICENSE](LICENSE).

`patch.ts` composes ordered insert and override rows with global Entry identities. `yaml.ts` preserves the native `!!js` tag. `index.ts` resolves the manifest's bundle files, composes user/home/CLI patches, mounts server Entries, and owns the transactional user document editor. Runtime scope resources are supplied by mini-harness's scope plugin. See [Profiles](../../docs/profiles.md).
