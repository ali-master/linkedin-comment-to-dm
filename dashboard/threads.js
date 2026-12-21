import { norm } from '../rules.js';

// Build once across all API pages. A parent can arrive after its replies.
export function threads(comments, search, onlyAudience, limit) {
  const query = norm(search);
  const nodes = new Map();
  for (const comment of comments) {
    const match = !query || norm(comment.name + ' ' + comment.body).includes(query);
    nodes.set(comment.id, { ...comment, children: [], match });
  }
  const roots = [];
  for (const node of nodes.values()) {
    let parent = nodes.get(node.parentId);
    for (let p = parent; p; p = p.parent) {
      if (p === node) {
        parent = null;
        break;
      }
    }
    node.parent = parent;
    (parent ? parent.children : roots).push(node);
  }
  let count = 0;
  function visit(node) {
    delete node.parent;
    if (onlyAudience && node.mine) return node.children.flatMap(visit);
    const visible = node.match && ++count <= limit;
    node.children = node.children.flatMap(visit);
    return visible || node.children.length ? [node] : [];
  }
  return { roots: roots.flatMap(visit), count };
}
