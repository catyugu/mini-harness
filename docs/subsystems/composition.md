# Application composition

[Host](../../packages/host/README.md) selects the [YAML Profile](../profiles.md), creates the root Context and provides launch resources. Its server Loader owns application Entries and scoped Entry groups. The module resolver uses Node ESM and maps SDK imports to the running installation.

1. The launcher acquires the instance lock. The Loader mounts enabled Entries in one root tree. [Cordis](../cordis.md) activates consumers as their injected services become available.
2. The scope binding plugin uses identities and ancestry from domain owners to provide child Contexts. The same Loader mounts Entries into those Contexts. See [scoped providers](../scoped-providers.md).
3. Profile edits change the user layer. The Loader settles the candidate root and scoped entries before the Profile writes YAML. A rejected update restores the previous declarations and leaves the file intact.
4. The Web Gateway derives browser resources from the committed declarations and Loader state. The browser loads those resources in its own Cordis runtime. Plugin Manager reads runtime state and submits edits through the same configuration owner.
5. During shutdown the host seals admission, quiesces domain work, drains requests and closes the Loader. Cordis releases effects with their owning Fibers.

See [configuration](../configuration.md) for ownership of other data, and [plugin packaging](../plugins.md) for declaring modules and browser resources.
