// Adapted from DSH vendor/include/src/index.ts (da0d9842537f4ce472691d53ad9467eaa5a0b0a8).
import { isJsExpr } from '@catyugu/mini-harness/cordis-loader';
import { Scalar, parseDocument, stringify, type ScalarTag, type SchemaOptions } from 'yaml';
import { stringifyString } from 'yaml/util';

const JsExpr: ScalarTag = {
  tag: 'tag:yaml.org,2002:js',
  identify: isJsExpr,
  resolve: (source) => ({ __jsExpr: source }),
  // quoted like any other string
  stringify: (item, ctx, onComment, onChompKeep) => {
    const scalar = new Scalar((item.value as any).__jsExpr);
    if (item.type !== undefined) scalar.type = item.type;
    return stringifyString(scalar, ctx, onComment, onChompKeep);
  },
};

const yamlOptions: SchemaOptions = {
  schema: 'core',
  customTags: [JsExpr],
};

export function entryDocument(content: string) {
  const document = parseDocument(content, yamlOptions);
  const issue = document.errors[0] ?? document.warnings[0];
  if (issue) throw issue;
  return document;
}

export function stringifyEntryYaml(value: unknown): string {
  return stringify(value, { ...yamlOptions, aliasDuplicateObjects: false, singleQuote: true });
}
