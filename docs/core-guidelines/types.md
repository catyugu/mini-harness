# T: Types

English | [中文](types.zh.md)

Public types belong to the data or behavior they describe. Their addresses and dependencies are part of the contract.

<a id="t1"></a>

## T.1: Define public types beside the capability they describe

### Reason

A detached type can outlive its actual implementation contract.

### Example, bad

Put a session snapshot in a global types package.

### Example

Define the snapshot at the persistence port that returns it.

### Enforcement

Ask which independent implementation must provide the shape.

<a id="t2"></a>

## T.2: Publish each public type at one canonical path

### Reason

Multiple addresses obscure compatibility and ownership.

### Example, bad

Export a message type from both the model root and Conversation.

### Example

Document and import only its model-owned address.

### Enforcement

Resolve declarations to original symbols and reject duplicate public addresses.

<a id="t3"></a>

## T.3: Use a types condition instead of a types subpath

### Reason

Declarations describe the same import as the value, not a parallel API.

### Example, bad

Import a browser component's props from `pkg/types`.

### Example

Import its props type from the component's browser entry.

### Enforcement

Check workspace keys and resolve the corresponding declaration from the tarball.

<a id="t4"></a>

## T.4: Do not re-export types from another owner

### Reason

Type erasure does not remove the public dependency.

### Example, bad

Use `export type { Model } from 'another-package'` for convenience.

### Example

Consumers use `import type` from the model owner.

### Enforcement

Follow TypeScript alias symbols to their declaring package.

<a id="t5"></a>

## T.5: Apply environment boundaries to type edges

### Reason

Published declarations must resolve without the Host or a provider installed.

### Example, bad

A browser service exposes a Node filesystem class in its signature.

### Example

Publish the bytes or wire shape; keep the Node implementation private.

### Enforcement

Trace emitted declarations as well as runtime code.

<a id="t6"></a>

## T.6: Keep implementation details out of public signatures

### Reason

Private source paths do not survive a supported package replacement.

### Example, bad

A storage reader returns the default provider's internal file handle.

### Example

Return the domain reader that every provider implements.

### Enforcement

Compile an external alternative against only the public contract.

<a id="t7"></a>

## T.7: Require a domain reason for a type-only package

### Reason

A declarations-only package is useful only when it defines an independent capability.

### Example, bad

Publish a bag of unrelated option interfaces with an empty JavaScript default.

### Example

Publish a replaceable execution port with a `types` condition and no runtime target.

### Enforcement

Name a second implementation or an independently consuming boundary; verify Node cannot import a fake runtime.

<a id="t8"></a>

## T.8: Derive types from the runtime schema where possible

### Reason

Two definitions of a public wire format drift independently.

### Example, bad

Mirror a schema's optional property in a hand-maintained second interface.

### Example

Use `Static<typeof Schema>` at the schema's owner.

### Enforcement

Compare actual decoded values and required/optional fields during review.

<a id="t9"></a>

## T.9: Mark type-only edges explicitly

### Reason

A seemingly harmless import can load another environment at runtime.

### Example, bad

Import a port as a value even though only its signature is used.

### Example

Use `import type` and `export type`; use a named type modifier in a genuinely mixed import.

### Enforcement

Check the source declaration and emitted JavaScript.

<a id="t10"></a>

## T.10: Do not duplicate a type to evade its dependency

### Reason

Two identical structures can silently diverge in meaning.

### Example, bad

Copy a provider's capability shape into a UI package to avoid an import.

### Example

Import the domain type from the common owner or repair the dependency direction.

### Enforcement

Review matching shapes in context; do not treat every structurally similar object as the same domain.
