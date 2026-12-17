# P: Packages

English | [中文](packages.zh.md)

A package owns one capability. Public addresses distinguish environments of that capability, not unrelated responsibilities.

<a id="p1"></a>

## P.1: Keep one responsibility per package

### Reason

Separate lifetimes need separate owners.

### Example, bad

A file lease module also owns plugin settings.

### Example

The lease package acquires and releases leases; settings consumes it.

### Enforcement

Describe the state, consumer and lifetime in one sentence during review.

<a id="p2"></a>

## P.2: Publish only the four standard first-party code roots

### Reason

Environment is not a reason to invent business subpaths.

### Example, bad

Publish both `./runtime` and `./frontend/browser/services`.

### Example

Publish the independent runtime at its package root and its browser companion at `./frontend/browser`.

### Enforcement

Compare keys, conditions and source targets in the workspace and the packed archive.

<a id="p3"></a>

## P.3: Give independent capabilities independent package identities

### Reason

Replacing a store must not replace session ownership.

### Example, bad

Register both a file store and the session manager from one default plugin.

### Example

Select the file store and the session manager independently in the Profile.

### Enforcement

Replace one provider in an installed Profile; remove it and restore the original.

<a id="p4"></a>

## P.4: Give every identity and state one owner

### Reason

A second writable copy can diverge after replay or cancellation.

### Example, bad

Both the UI and the log allocate an ID for the same committed message.

### Example

The log owns the committed ID; the UI derives its view from that record.

### Enforcement

Identify the writer and show how each projection can be rebuilt.

<a id="p5"></a>

## P.5: Import another package only at its declared address

### Reason

A private relative path can work in the checkout but fail after relocation.

### Example, bad

Import `../../another/src/private.ts` or use a paths alias to reach it.

### Example

Import the named symbol from its owner's documented package entry.

### Enforcement

Resolve static, dynamic and declaration references, then install the tarball outside the checkout.

<a id="p6"></a>

## P.6: Point implementations toward their contract

### Reason

A consumer of a store should not inherit its filesystem implementation.

### Example, bad

The persistence interface imports the JSONL writer class.

### Example

The JSONL writer implements the store port defined without a filesystem.

### Enforcement

Check both value and type edges; compile a second provider without the first.

<a id="p7"></a>

## P.7: Keep shared and client closures independent of Host implementations

### Reason

A browser condition cannot repair a Host-only import inside shared code.

### Example, bad

A shared schema imports a module that starts a Node server.

### Example

Define the wire schema without Node; let the HTTP handler import it.

### Enforcement

Trace all static, type and lazy imports from each environment.

<a id="p8"></a>

## P.8: Do not collect unrelated helpers in an importable toolbox

### Reason

An umbrella module obscures real dependencies.

### Example, bad

One `platform` root exports leases, image signatures and credential files.

### Example

Use a directory as navigation; import the precise capability instead.

### Enforcement

Review whether each consumer is forced to see unrelated capabilities.

<a id="p9"></a>

## P.9: Do not forward another package's exports

### Reason

Aliases give the same symbol two public identities.

### Example, bad

A conversation root re-exports the model's message type.

### Example

Import that type directly from the model owner.

### Enforcement

Resolve aliases to their original declaration, including type-only aliases.

<a id="p10"></a>

## P.10: Declare actual lifecycle dependencies

### Reason

Profile order is not a stable service contract.

### Example, bad

Read a service during module load and assume its provider ran first.

### Example

Declare required injection or bind optional work to the providing lifetime.

### Enforcement

Disable, replace and re-enable the provider; compare optional and required dependencies.

<a id="p11"></a>

## P.11: Use one registration mechanism per capability

### Reason

A hard-coded catalog diverges from actual registrations.

### Example, bad

Maintain a list of first-party factories beside the public extension table.

### Example

Index the declarations on the extension table, regardless of the contributor's name.

### Enforcement

Exercise an unknown third-party name and verify replacement and removal.

<a id="p12"></a>

## P.12: Remove intermediaries that only relay calls

### Reason

Forwarders hide ownership and create unnecessary sequencing.

### Example, bad

A manager takes a file and forwards it unchanged to another manager.

### Example

Let the consumer call the service that owns the operation.

### Enforcement

For each intermediary, identify the state or policy only it owns.

<a id="p13"></a>

## P.13: Keep one-consumer implementation details private

### Reason

Publishing helpers commits other packages to incidental decisions.

### Example, bad

Export a private search formatter only used by one HTTP route.

### Example

Keep it beside that route and export the endpoint contract, if needed.

### Enforcement

Check real value, type, Profile and external readers before removing or publishing an entry.

<a id="p14"></a>

## P.14: Make activation explicit

### Reason

Reading an export must not start background work.

### Example, bad

Importing the plugin opens a server or registers a listener.

### Example

Export the plugin; allocate the server or listener in its Cordis lifetime.

### Enforcement

Import without applying, then activate and dispose independently.

<a id="p15"></a>

## P.15: Preserve capability and environment boundaries when splitting packages

### Reason

More directories do not imply less coupling.

### Example, bad

A browser client gains a dependency on the default filesystem provider after a move.

### Example

Depend on the existing client protocol and keep provider code out of the bundle.

### Enforcement

Compare direct and transitive graphs, injections and Profile ordering against the pinned base.

<a id="p16"></a>

## P.16: Make published capabilities discoverable in the installed version

### Reason

Workspace source is not part of an external author's contract.

### Example, bad

Document a factory by linking to an unshipped private source file.

### Example

Expose its owner, declaration and example through installed Document/Inspect.

### Enforcement

From a clean install, locate the relevant contract and compile and exercise a consumer.
