import { isAlias, isNode, visit, type Alias, type Document, type Node } from 'yaml';

export type NodePath = (string | number)[];

function anchored(node: unknown): node is Node {
  return isNode(node) && 'anchor' in node && typeof node.anchor === 'string';
}

function independent(document: Document, alias: Alias) {
  const node = document.createNode(alias.toJS(document), { aliasDuplicateObjects: false });
  if (alias.comment !== undefined) node.comment = alias.comment;
  if (alias.commentBefore !== undefined) node.commentBefore = alias.commentBefore;
  if (alias.spaceBefore !== undefined) node.spaceBefore = alias.spaceBefore;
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
    if (anchored(node)) anchors.add(node);
    if (i === path.length && isNode(node)) {
      visit(node, {
        Node(_, child) {
          if (anchored(child)) anchors.add(child);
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
