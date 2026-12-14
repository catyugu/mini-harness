// Selected utilities from DSH’s vendored Cosmokit 1.10.0. See ../LICENSE and ../../cordis/README.md.
/** String/symbol keyed dictionary type. */
export type Dict<T = any, K extends string | symbol = string> = { [key in K]: T }

/** Wrap a value in `Promise`, preserving the resolved type of existing promises. */
export type Promisify<T> = Promise<T extends Promise<infer S> ? S : T>
/** Accept a value or promise unless the value type is already promise-like. */
export type Awaitable<T> = [T] extends [Promise<unknown>] ? T : T | Promise<T>

/** Return true when a value is `null` or `undefined`. */
export function isNullable(value: any): value is null | undefined | void {
  return value === null || value === undefined
}

/** Filter object entries with a key type guard. */
export function filterKeys<T, K extends string, U extends K>(object: Dict<T, K>, filter: (key: K, value: T) => key is U): Dict<T, U>
/** Filter object entries with a boolean predicate. */
export function filterKeys<T, K extends string>(object: Dict<T, K>, filter: (key: K, value: T) => boolean): Dict<T, K>
/** Filter object entries and return a new object. */
export function filterKeys(object: {}, filter: (key: string, value: any) => boolean) {
  return Object.fromEntries(Object.entries(object).filter(([key, value]) => filter(key, value)))
}

/** Map object values while preserving the original key set. */
export function mapValues<U, T, K extends string>(object: Dict<T, K>, transform: (value: T, key: K) => U) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, (transform as any)(value, key)])) as Dict<U, K>
}

/** Define a non-enumerable writable property with a typed key. */
export function defineProperty<T, K extends keyof T>(object: T, key: K, value: T[K]): T
/** Define a non-enumerable writable property with an arbitrary key. */
export function defineProperty<T, K extends keyof any>(object: T, key: K, value: any): T
/** Define a non-enumerable writable property and return the object. */
export function defineProperty<T, K extends keyof any>(object: T, key: K, value: any) {
  return Object.defineProperty(object, key, { writable: true, value, enumerable: false })
}

/** Return true when every item in `array2` is present in `array1`. */
export function contain(array1: readonly any[], array2: readonly any[]) {
  return array2.every(item => array1.includes(item))
}

/** Remove one item from an array and report whether it was found. */
export function remove<T>(list: T[], item: T) {
  const index = list?.indexOf(item)
  if (index >= 0) {
    list.splice(index, 1)
    return true
  } else {
    return false
  }
}

// Retain the logger’s existing name conversion.
export function hyphenate(value: string): string {
  return value.replace(/([A-Z])/g, '-$1').toLowerCase()
}

type GlobalConstructorNames = keyof {
  [K in keyof typeof globalThis as typeof globalThis[K] extends abstract new (...args: any) => any ? K : never]: K
}

/** Create a predicate for a global constructor name. */
function is<K extends GlobalConstructorNames>(type: K): (value: any) => value is InstanceType<typeof globalThis[K]>
/** Test whether a value matches a global constructor name. */
function is<K extends GlobalConstructorNames>(type: K, value: any): value is InstanceType<typeof globalThis[K]>
/** Test values using `instanceof` with a `toStringTag` fallback. */
function is<K extends GlobalConstructorNames>(type: K, value?: any): any {
  if (arguments.length === 1) return (value: any) => is(type, value)
  return type in globalThis && value instanceof (globalThis[type] as any)
    || Object.prototype.toString.call(value).slice(8, -1) === type
}

function isArrayBufferLike(value: any): value is ArrayBufferLike {
  return is('ArrayBuffer', value) || is('SharedArrayBuffer', value)
}

/**
 * Compare values recursively.
 * Strict comparison distinguishes null/undefined, treats opaque objects by identity,
 * compares URLs by normalized href, treats array holes as undefined, and considers distinct cyclic structures unequal.
 * @param a - first value.
 * @param b - second value.
 * @param strict - whether to require strict data equality 
 * @returns whether the values compare equal.
 */
export function deepEqual(a: any, b: any, strict?: boolean): boolean {
  const ancestors = new Set<object>()
  function compare(a: any, b: any): boolean {
    if (a === b) return true
    if (!strict && isNullable(a) && isNullable(b)) return true
    if (typeof a !== typeof b || typeof a !== 'object' || !a || !b) return false
    if (ancestors.has(a)) return false

    function check<T>(test: (x: any) => x is T, then: (a: T, b: T) => boolean) {
      return test(a) ? test(b) ? then(a, b) : false : test(b) ? false : undefined
    }

    ancestors.add(a)
    try {
      return check(Array.isArray, (a, b) => {
        if (a.length !== b.length) return false
        for (let index = 0; index < a.length; index++) {
          if (!compare(a[index], b[index])) return false
        }
        return true
      })
        ?? check(is('Date'), (a, b) => a.valueOf() === b.valueOf())
        ?? check(is('URL'), (a, b) => a.href === b.href)
        ?? check(is('RegExp'), (a, b) => a.source === b.source && a.flags === b.flags)
        ?? check(isArrayBufferLike, (a, b) => {
          if (a.byteLength !== b.byteLength) return false
          const viewA = new Uint8Array(a)
          const viewB = new Uint8Array(b)
          for (let i = 0; i < viewA.length; i++) {
            if (viewA[i] !== viewB[i]) return false
          }
          return true
        })
        ?? ((!strict || [a, b].every(value => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null))
          && Object.keys({ ...a, ...b }).every(key => compare(a[key], b[key])))
    } finally {
      ancestors.delete(a)
    }
  }
  return compare(a, b)
}
