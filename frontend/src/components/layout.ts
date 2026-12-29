import { hierarchy, tree } from 'd3-hierarchy';
import { linkHorizontal } from 'd3-shape';
import type { MapLink, MapNode, Topology } from '../api';

interface Item { id: string; node: MapNode | null; children: Item[] }
export interface Placed { node: MapNode; x: number; y: number }
export interface Path { link: MapLink; d: string }

const COLUMN = 190;
const ROW = 78;

/** Places every device left to right by how many hops away it is. Several separate networks can share the map. */
export function layout({ nodes, links }: Topology): { placed: Placed[]; paths: Path[]; width: number; height: number } {
  const items = new Map<string, Item>(nodes.map((node) => [node.id, { id: node.id, node, children: [] }]));
  const hasParent = new Set<string>();
  for (const link of links) {
    const child = items.get(link.target);
    if (child && items.has(link.source)) {
      items.get(link.source)!.children.push(child);
      hasParent.add(link.target);
    }
  }
  const top: Item = { id: '', node: null, children: [...items.values()].filter((i) => !hasParent.has(i.id)) };
  if (!top.children.length) return { placed: [], paths: [], width: 0, height: 0 };

  const root = tree<Item>().nodeSize([ROW, COLUMN]).separation(() => 1)(hierarchy(top));
  const all = root.descendants().filter((d) => d.data.node);
  const minX = Math.min(...all.map((d) => d.x));
  const maxX = Math.max(...all.map((d) => d.x));
  // The invisible top level that joins separate networks takes one column; shift it away.
  const placed = all.map((d) => ({ node: d.data.node!, x: d.y - COLUMN + 60, y: d.x - minX + 26 }));
  const at = new Map(placed.map((p) => [p.node.id, p]));
  const draw = linkHorizontal<unknown, [number, number]>();
  const paths = links.flatMap((link) => {
    const a = at.get(link.source);
    const b = at.get(link.target);
    return a && b ? [{ link, d: draw({ source: [a.x, a.y], target: [b.x, b.y] }) ?? '' }] : [];
  });
  return { placed, paths, width: Math.max(...placed.map((p) => p.x)) + 66, height: maxX - minX + 84 };
}
