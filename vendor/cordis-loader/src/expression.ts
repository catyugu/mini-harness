// Adapted from DSH vendor/loader/src/config/utils.ts (da0d9842537f4ce472691d53ad9467eaa5a0b0a8).
/** Evaluate trusted local YAML only when an expression is encountered. */
export function evaluate(ctx: object, expr: string) {
  // The browser also imports the loader under a CSP that forbids dynamic code.
  // eslint-disable-next-line no-new-func
  return new Function('ctx', 'expr', `
    with (ctx) {
      return eval(expr)
    }
  `)(ctx, expr)
}

/** Recursively replace YAML `!!js` expression nodes with evaluated values. */
export function interpolate(ctx: object, value: any): any {
  if (isJsExpr(value)) {
    return evaluate(ctx, value.__jsExpr)
  } else if (!value || typeof value !== 'object') {
    return value
  } else if (Array.isArray(value)) {
    return value.map(item => interpolate(ctx, item))
  } else {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, interpolate(ctx, item)]))
  }
}

/** Return true when a value is a serialized loader JavaScript expression. */
export function isJsExpr(value: any): value is JsExpr {
  return value instanceof Object && typeof value.__jsExpr === 'string'
}

/** Serialized JavaScript expression produced by the include YAML tag. */
export interface JsExpr {
  __jsExpr: string
}
