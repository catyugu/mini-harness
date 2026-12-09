// Adapted from DSH vendor/include/src/index.ts (da0d9842537f4ce472691d53ad9467eaa5a0b0a8).
import { isJsExpr } from 'mini-harness/cordis';
import {
  Scalar,
  parseDocument,
  stringify,
  isAlias,
  hasAnchor,
  isNode,
  visit,
  type Alias,
  type Document,
  type Node,
  type ScalarTag,
  type SchemaOptions,
} from 'yaml';
import { stringifyString } from 'yaml/util';

const JsExpr: ScalarTag = {
  tag: 'tag:yaml.org,2002:js',
  identify: isJsExpr,
  resolve: (source) => ({ __jsExpr: source }),
  // quoted like any other string
  stringify: (item, ctx, onComment, onChompKeep) => {
    const scalar = new Scalar((item.value as any).__jsExpr);
    return stringifyString(Object.assign(scalar, { type: item.type }), ctx, onComment, onChompKeep);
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

export type NodePath = (string | number)[];

function independent(document: Document, alias: Alias) {
  const node = document.createNode(alias.toJS(document), { aliasDuplicateObjects: false });
  node.comment = alias.comment;
  node.commentBefore = alias.commentBefore;
  node.spaceBefore = alias.spaceBefore;
  return node;
}

/** Each declaration owns its value. Editing an anchor must not edit its other consumers. */
export function writableNode(document: Document, path: NodePath) {
  const anchors = new Set<Node>();
  for (let i = 0; i <= path.length; i++) {
    const prefix = path.slice(0, i);
    let node = prefix.length ? document.getIn(prefix, true) : document.contents;
    if (isAlias(node) && i < path.length) {
      node = independent(document, node);
      document.setIn(prefix, node);
    }
    if (hasAnchor(node)) anchors.add(node);
    if (i === path.length && isNode(node)) {
      visit(node, {
        Node(_, child) {
          if (hasAnchor(child)) anchors.add(child);
        },
      });
    }
  }
  if (anchors.size) {
    visit(document, {
      Alias(_, alias) {
        const source = alias.resolve(document);
        if (source && anchors.has(source)) return independent(document, alias);
      },
    });
  }
  return document.getIn(path, true);
}
