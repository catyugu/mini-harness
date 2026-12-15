# Application composition

[Host](../../packages/app/host/README.md) selects the [YAML Profile](../profiles.md), creates the root Context and provides launch resources. It mounts the Profile Include as an ordinary plugin. The server Loader owns its application Entries and scoped Entry groups. The module resolver uses Node ESM and maps package imports to the running installation.

1. The launcher resolves the named Profile and dispatches the command; only a start acquires the instance lock. The Profile Include owns its YAML and mounts enabled Entries in one subtree. [Cordis](../cordis.md) activates consumers as their injected services become available.
2. The scope binding plugin maps its child Entry declarations to Cordis groups using domain-owned identities and ancestry. The Loader applies one recursive Entry composition and Cordis Fibers own its lifetime. See [scoped providers](../scoped-providers.md).
3. Profile edits change the selected Profile layer, or the explicit Home configuration target. A versioned editor rejects changes since its snapshot inside the Loader queue. The Loader settles the candidate root and scoped entries before the Profile writes YAML. A rejected update restores the previous declarations and leaves the file intact. External YAML changes enter the same transaction without persistence; see [Live configuration](../profiles.md#live-configuration).
4. The Web Server derives browser resources from active Fiber-owned frontend contributions and independent application selections, using the committed Loader state for configuration identity. The browser loads those resources in its own Cordis runtime and mirrors public configuration independently of the roster. Configuration-only changes preserve successful Client instances. Plugin Manager reads runtime state and submits edits through the same configuration owner.
5. During shutdown the host seals admission, quiesces domain work, drains requests and closes the Loader. Cordis releases effects with their owning Fibers.

See [configuration](../configuration.md) for ownership of other data, and [plugin packaging](../plugins.md) for declaring modules and browser resources.
