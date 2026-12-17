# mini-harness Core Guidelines

English | [中文](README.zh.md)

Adapted from [DSH Core Guidelines](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/core-guidelines), under the [MIT license](LICENSE). Rule IDs are preserved. G.3 requires fixing existing violations instead of recording exemptions. DSH-specific examples illustrate the original designs; use the corresponding mini-harness contracts, not DSH imports. External links refer to the pinned upstream reference, not locally implemented mechanisms.

## Summary

Rules for writing mini-harness code, in the style of the [C++ Core Guidelines](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines). Each rule has a stable ID and the parts that [G.1](general.md#g1) defines.

## Sections

- [G: General](general.md)
  - [G.1: Write every rule in the standard format](general.md#g1)
  - [G.2: Avoid callbacks in public interface parameters](general.md#g2)
  - [G.3: Add a gate with every new rule that a script can check](general.md#g3)
  - [G.4: Store only state, and compute derived values with a function or method](general.md#g4)
  - [G.5: Never nest a conditional expression, and keep its operands literal-level](general.md#g5)
  - [G.6: Do not implement a specific business need inside infrastructure](general.md#g6)
  - [G.7: Translate external data into domain types at the integration point](general.md#g7)
  - [G.8: Make invalid states unrepresentable](general.md#g8)
- [F: Frontend](frontend.md)
  - [F.1: Use CSS and browser mechanisms for layout and animation instead of real-time JS calibration](frontend.md#f1)
- [B: Backend](backend.md)
  - [B.1: Drive plugin work from lifecycle events, not loops that poll Agent state](backend.md#b1)
  - [B.2: Register independent entries through a registry instead of listing them in one plugin's config](backend.md#b2)
- [D: Data exchange](data-exchange.md)
- [P: Prompt](prompt.md)
  - [P.1: Describe a tool in its schema description, not in a system prompt section](prompt.md#p1)
- [P: Packages](packages.md)
  - [P.1: Keep one responsibility per package](packages.md#p1)
  - [P.2: Publish only the four standard first-party code roots](packages.md#p2)
  - [P.3: Give independent capabilities independent package identities](packages.md#p3)
  - [P.4: Give every identity and state one owner](packages.md#p4)
  - [P.5: Import another package only at its declared address](packages.md#p5)
  - [P.6: Point implementations toward their contract](packages.md#p6)
  - [P.7: Keep shared and client closures independent of Host implementations](packages.md#p7)
  - [P.8: Do not collect unrelated helpers in an importable toolbox](packages.md#p8)
  - [P.9: Do not forward another package's exports](packages.md#p9)
  - [P.10: Declare actual lifecycle dependencies](packages.md#p10)
  - [P.11: Use one registration mechanism per capability](packages.md#p11)
  - [P.12: Remove intermediaries that only relay calls](packages.md#p12)
  - [P.13: Keep one-consumer implementation details private](packages.md#p13)
  - [P.14: Make activation explicit](packages.md#p14)
  - [P.15: Preserve capability and environment boundaries when splitting packages](packages.md#p15)
  - [P.16: Make published capabilities discoverable in the installed version](packages.md#p16)
- [T: Types](types.md)
  - [T.1: Define public types beside the capability they describe](types.md#t1)
  - [T.2: Publish each public type at one canonical path](types.md#t2)
  - [T.3: Use a types condition instead of a types subpath](types.md#t3)
  - [T.4: Do not re-export types from another owner](types.md#t4)
  - [T.5: Apply environment boundaries to type edges](types.md#t5)
  - [T.6: Keep implementation details out of public signatures](types.md#t6)
  - [T.7: Require a domain reason for a type-only package](types.md#t7)
  - [T.8: Derive types from the runtime schema where possible](types.md#t8)
  - [T.9: Mark type-only edges explicitly](types.md#t9)
  - [T.10: Do not duplicate a type to evade its dependency](types.md#t10)

## Status and scope

These guidelines are to mini-harness what the C++ Core Guidelines are to C++: the repository's coding standard for how to write code, independent of what the code does.

A rule belongs here when it would still apply if the code implemented a different feature. Examples are rules about interfaces, types, errors, resource ownership, concurrency, state, component structure, and data formats.

Business-domain rules do not belong here. A rule that describes what one feature, subsystem, or product decision must do lives with its owner: the package README, the [subsystem page](../README.md#system-reference), or an [Agent Note](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/.agents/notes/README.md). Review checks for one artifact's known bug classes live in [defensive patterns](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/defensive-patterns/README.md).

## Introduction

Skills and other free-form instructions often describe a principle at a level too high and abstract to tell a reader what to do in a specific change. These guidelines adopt the C++ Core Guidelines format so that each principle becomes an actionable rule: [G.1](general.md#g1) requires every rule to give its reason, a bad or compliant example, and its enforcement, and defines optional headings for alternatives and exceptions.

Before you write code, read the [General](general.md) rules and the section for each area the change touches, and follow them as you write.

Before you finish a change, review the code it adds or modifies against every rule in these guidelines. Fix each violation, or state in the change why the rule does not apply. Review-only rules do not require migrating untouched code. Mechanically checked rules apply repository-wide ([G.3](general.md#g3)).

Cite a rule by its ID, for example "violates G.2". Read the [defensive patterns](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/defensive-patterns/README.md) for the artifacts you change as well.
