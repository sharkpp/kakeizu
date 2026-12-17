import type {
  Ast,
  ChildLink,
  Diagnostic,
  Layout,
  LayoutEdge,
  LayoutNode,
  LayoutOptions,
} from "./types.js";

interface Block {
  members: string[];
  generation: number;
  /** Half of the block's extent along the cross axis. */
  halfExtent: number;
}

const PARTNER_GAP = 28;

export function primaryLinks(ast: Ast): Map<string, ChildLink> {
  const byChild = new Map<string, ChildLink[]>();
  for (const link of ast.children) {
    byChild.set(link.child, [...(byChild.get(link.child) ?? []), link]);
  }
  const primary = new Map<string, ChildLink>();
  for (const [child, links] of byChild) {
    primary.set(child, links.find((l) => l.relation === "biological") ?? links[0]);
  }
  return primary;
}

export function layoutKakeizu(ast: Ast, options: LayoutOptions = {}): Layout {
  const direction = options.direction ?? ast.direction;
  const nodeWidth = options.nodeWidth ?? 168;
  const nodeHeight = options.nodeHeight ?? 64;
  const crossGap = options.crossGap ?? 36;
  const generationGap = options.generationGap ?? 72;
  const padding = options.padding ?? 24;
  const includeTitle = options.includeTitle ?? Boolean(ast.title);
  const titleHeight = includeTitle && ast.title ? 44 : 0;

  const vertical = direction === "top-down" || direction === "bottom-up";
  const crossExtent = vertical ? nodeWidth : nodeHeight;
  const mainExtent = vertical ? nodeHeight : nodeWidth;

  const diagnostics: Diagnostic[] = [];
  const personById = new Map(ast.persons.map((p) => [p.id, p]));
  const declIndex = new Map(ast.persons.map((p, i) => [p.id, i]));
  const primary = primaryLinks(ast);

  const parentsOf = new Map<string, string[]>();
  const childrenOfUnion = new Map<number, string[]>();
  for (const [child, link] of primary) {
    const union = ast.unions[link.unionIndex];
    parentsOf.set(child, [...union.partners]);
    childrenOfUnion.set(link.unionIndex, [...(childrenOfUnion.get(link.unionIndex) ?? []), child]);
  }
  // Sibling order: order attr, then birth, then declaration.
  const linkOf = (child: string) => primary.get(child)!;
  for (const children of childrenOfUnion.values()) {
    children.sort((a, b) => {
      const la = linkOf(a);
      const lb = linkOf(b);
      if (la.order !== undefined || lb.order !== undefined) {
        return (la.order ?? Infinity) - (lb.order ?? Infinity);
      }
      const ba = personById.get(a)?.birth;
      const bb = personById.get(b)?.birth;
      if (ba && bb && !ba.unknown && !bb.unknown && ba.year !== bb.year) {
        return ba.year - bb.year;
      }
      return (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0);
    });
  }

  // --- Generations: partners equal, child = parent + 1 (longest path). ---
  const generation = new Map<string, number>(ast.persons.map((p) => [p.id, 0]));
  const maxIterations = ast.persons.length * 4 + 8;
  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;
    for (const union of ast.unions) {
      if (union.partners.length === 2) {
        const g = Math.max(generation.get(union.partners[0])!, generation.get(union.partners[1])!);
        for (const partner of union.partners) {
          if (generation.get(partner)! < g) {
            generation.set(partner, g);
            changed = true;
          }
        }
      }
    }
    for (const [child, parents] of parentsOf) {
      const g = Math.max(...parents.map((p) => generation.get(p)!)) + 1;
      if (generation.get(child)! < g) {
        generation.set(child, g);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const minGen = Math.min(0, ...generation.values());
  for (const [id, g] of generation) generation.set(id, g - minGen);
  for (const union of ast.unions) {
    if (
      union.partners.length === 2 &&
      generation.get(union.partners[0]) !== generation.get(union.partners[1])
    ) {
      diagnostics.push({
        severity: "warning",
        code: "W001",
        message: `パートナー同士の世代が食い違います: ${union.partners.join(" + ")}`,
        line: union.line,
        column: 1,
        endColumn: 2,
      });
    }
  }

  // --- Connected components (union + primary parent links). ---
  const neighbours = new Map<string, Set<string>>(ast.persons.map((p) => [p.id, new Set()]));
  const connect = (a: string, b: string) => {
    neighbours.get(a)?.add(b);
    neighbours.get(b)?.add(a);
  };
  for (const union of ast.unions) {
    if (union.partners.length === 2) connect(union.partners[0], union.partners[1]);
  }
  for (const [child, parents] of parentsOf) {
    for (const parent of parents) connect(child, parent);
  }
  const components: string[][] = [];
  const seen = new Set<string>();
  for (const person of ast.persons) {
    if (seen.has(person.id)) continue;
    const component: string[] = [];
    const queue = [person.id];
    seen.add(person.id);
    while (queue.length > 0) {
      const id = queue.pop()!;
      component.push(id);
      for (const next of neighbours.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    components.push(component);
  }

  // --- Per-component ordering and cross-axis coordinates. ---
  const cross = new Map<string, number>();
  let componentOffset = 0;
  let maxMain = 0;

  for (const component of components) {
    const inComponent = new Set(component);
    const generations = [...new Set(component.map((id) => generation.get(id)!))].sort(
      (a, b) => a - b,
    );

    // Blocks: a couple stays together when neither partner has another
    // same-generation union in this component.
    const unionDegree = new Map<string, number>();
    for (const union of ast.unions) {
      if (union.partners.length !== 2) continue;
      const [a, b] = union.partners;
      if (!inComponent.has(a) || !inComponent.has(b)) continue;
      if (generation.get(a) !== generation.get(b)) continue;
      unionDegree.set(a, (unionDegree.get(a) ?? 0) + 1);
      unionDegree.set(b, (unionDegree.get(b) ?? 0) + 1);
    }
    const blockOf = new Map<string, Block>();
    const blocksByGen = new Map<number, Block[]>();
    const addBlock = (members: string[]) => {
      const gen = generation.get(members[0])!;
      const extent = members.length * crossExtent + (members.length - 1) * PARTNER_GAP;
      const block: Block = { members, generation: gen, halfExtent: extent / 2 };
      for (const member of members) blockOf.set(member, block);
      blocksByGen.set(gen, [...(blocksByGen.get(gen) ?? []), block]);
    };
    for (const union of ast.unions) {
      if (union.partners.length !== 2) continue;
      const [a, b] = union.partners;
      if (!inComponent.has(a) || blockOf.has(a) || blockOf.has(b)) continue;
      if (generation.get(a) !== generation.get(b)) continue;
      if (unionDegree.get(a) === 1 && unionDegree.get(b) === 1) {
        addBlock([a, b]);
      }
    }
    for (const id of component) {
      if (!blockOf.has(id)) addBlock([id]);
    }
    for (const blocks of blocksByGen.values()) {
      blocks.sort(
        (x, y) =>
          Math.min(...x.members.map((m) => declIndex.get(m)!)) -
          Math.min(...y.members.map((m) => declIndex.get(m)!)),
      );
    }

    const blockCentre = (block: Block) =>
      block.members.reduce((sum, m) => sum + (cross.get(m) ?? 0), 0) / block.members.length;
    const shiftBlock = (block: Block, delta: number) => {
      for (const member of block.members) {
        cross.set(member, (cross.get(member) ?? 0) + delta);
      }
    };
    const placeSequentially = (blocks: Block[]) => {
      let cursor = 0;
      for (const block of blocks) {
        const centre = cursor + block.halfExtent;
        block.members.forEach((member, i) => {
          const offset = (i - (block.members.length - 1) / 2) * (crossExtent + PARTNER_GAP);
          cross.set(member, centre + offset);
        });
        cursor += block.halfExtent * 2 + crossGap;
      }
    };
    const enforceSpacing = (blocks: Block[]) => {
      for (let i = 1; i < blocks.length; i++) {
        const prev = blocks[i - 1];
        const curr = blocks[i];
        const minDistance = prev.halfExtent + crossGap + curr.halfExtent;
        const distance = blockCentre(curr) - blockCentre(prev);
        if (distance < minDistance) shiftBlock(curr, minDistance - distance);
      }
      for (let i = blocks.length - 2; i >= 0; i--) {
        const curr = blocks[i];
        const next = blocks[i + 1];
        const minDistance = curr.halfExtent + crossGap + next.halfExtent;
        const distance = blockCentre(next) - blockCentre(curr);
        if (distance < minDistance) shiftBlock(curr, distance - minDistance);
      }
    };

    for (const gen of generations) placeSequentially(blocksByGen.get(gen)!);

    // Barycentre ordering sweeps (parents, children and partners pull).
    const related = (id: string): string[] => {
      const rel: string[] = [...(parentsOf.get(id) ?? [])];
      for (const union of ast.unions) {
        if (union.partners.length === 2 && union.partners.includes(id)) {
          rel.push(union.partners.find((p) => p !== id)!);
        }
      }
      for (const [child, parents] of parentsOf) {
        if (parents.includes(id)) rel.push(child);
      }
      return rel.filter((r) => inComponent.has(r) && cross.has(r));
    };
    for (let sweep = 0; sweep < 4; sweep++) {
      const order = sweep % 2 === 0 ? generations : [...generations].reverse();
      for (const gen of order) {
        const blocks = blocksByGen.get(gen)!;
        const key = new Map<Block, number>();
        for (const block of blocks) {
          const rel = block.members.flatMap(related).filter((r) => generation.get(r) !== gen);
          key.set(
            block,
            rel.length > 0
              ? rel.reduce((s, r) => s + cross.get(r)!, 0) / rel.length
              : blockCentre(block),
          );
        }
        blocks.sort((x, y) => key.get(x)! - key.get(y)!);
        placeSequentially(blocks);
      }
    }

    // Centre parents over children and children under their union.
    const unionCentre = (unionIndex: number): number => {
      const union = ast.unions[unionIndex];
      const placed = union.partners.filter((p) => cross.has(p));
      return placed.reduce((s, p) => s + cross.get(p)!, 0) / placed.length;
    };
    for (let iter = 0; iter < 10; iter++) {
      for (const [unionIndex, children] of childrenOfUnion) {
        const union = ast.unions[unionIndex];
        if (!union.partners.some((p) => inComponent.has(p))) continue;
        const childCentre = children.reduce((s, ch) => s + cross.get(ch)!, 0) / children.length;
        const delta = (childCentre - unionCentre(unionIndex)) * 0.5;
        const partnerBlocks = new Set(
          union.partners.filter((p) => inComponent.has(p)).map((p) => blockOf.get(p)!),
        );
        for (const block of partnerBlocks) shiftBlock(block, delta);
      }
      for (const [unionIndex, children] of childrenOfUnion) {
        const union = ast.unions[unionIndex];
        if (!union.partners.some((p) => inComponent.has(p))) continue;
        const childCentre = children.reduce((s, ch) => s + cross.get(ch)!, 0) / children.length;
        const delta = (unionCentre(unionIndex) - childCentre) * 0.5;
        const childBlocks = new Set(children.map((ch) => blockOf.get(ch)!));
        for (const block of childBlocks) shiftBlock(block, delta);
      }
      for (const gen of generations) enforceSpacing(blocksByGen.get(gen)!);
    }

    // Normalise this component and pack it after the previous ones.
    const minCross = Math.min(...component.map((id) => cross.get(id)! - crossExtent / 2));
    const maxCross = Math.max(...component.map((id) => cross.get(id)! + crossExtent / 2));
    for (const id of component) {
      cross.set(id, cross.get(id)! - minCross + componentOffset);
    }
    componentOffset += maxCross - minCross + crossGap * 2;
    const maxGen = Math.max(...component.map((id) => generation.get(id)!));
    maxMain = Math.max(maxMain, (maxGen + 1) * mainExtent + maxGen * generationGap);
  }

  const totalCross = componentOffset - crossGap * 2;
  const width = Math.ceil((vertical ? totalCross : maxMain) + padding * 2);
  const height = Math.ceil((vertical ? maxMain : totalCross) + padding * 2 + titleHeight);

  const toXY = (crossPos: number, mainPos: number) => {
    switch (direction) {
      case "top-down":
        return { x: padding + crossPos, y: padding + titleHeight + mainPos };
      case "bottom-up":
        return {
          x: padding + crossPos,
          y: padding + titleHeight + (maxMain - mainPos),
        };
      case "left-right":
        return { x: padding + mainPos, y: padding + titleHeight + crossPos };
      case "right-left":
        return {
          x: padding + (maxMain - mainPos),
          y: padding + titleHeight + crossPos,
        };
    }
  };
  const mainOf = (id: string) =>
    generation.get(id)! * (mainExtent + generationGap) + mainExtent / 2;

  const nodes: LayoutNode[] = ast.persons.map((person) => {
    const centre = toXY(cross.get(person.id)!, mainOf(person.id));
    return {
      person,
      x: centre.x - nodeWidth / 2,
      y: centre.y - nodeHeight / 2,
      cx: centre.x,
      cy: centre.y,
      width: nodeWidth,
      height: nodeHeight,
      generation: generation.get(person.id)!,
    };
  });

  const edges: LayoutEdge[] = [];
  const junction = (unionIndex: number) => {
    const union = ast.unions[unionIndex];
    const crossPos = union.partners.reduce((s, p) => s + cross.get(p)!, 0) / union.partners.length;
    const mainPos = union.partners.reduce((s, p) => s + mainOf(p), 0) / union.partners.length;
    return { crossPos, mainPos };
  };

  ast.unions.forEach((union, unionIndex) => {
    if (union.partners.length !== 2) return;
    const [a, b] = union.partners;
    edges.push({
      kind: "partner",
      unionIndex,
      style: union.status,
      points: [toXY(cross.get(a)!, mainOf(a)), toXY(cross.get(b)!, mainOf(b))],
    });
  });

  const childEdge = (link: ChildLink, auxiliary: boolean): LayoutEdge => {
    const j = junction(link.unionIndex);
    const childCross = cross.get(link.child)!;
    const childMain = mainOf(link.child);
    const busMain = childMain - mainExtent / 2 - generationGap / 2;
    const points = [
      toXY(j.crossPos, j.mainPos),
      toXY(j.crossPos, busMain),
      toXY(childCross, busMain),
      toXY(childCross, childMain - mainExtent / 2),
    ];
    // Drop consecutive duplicates (single child straight below the union).
    const deduped = points.filter(
      (p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y,
    );
    return {
      kind: "child",
      unionIndex: link.unionIndex,
      childId: link.child,
      style: link.relation,
      auxiliary,
      points: deduped,
    };
  };
  for (const link of primary.values()) edges.push(childEdge(link, false));
  for (const link of ast.children) {
    if (primary.get(link.child) !== link) edges.push(childEdge(link, true));
  }

  return {
    width,
    height,
    direction,
    title: includeTitle ? ast.title : undefined,
    titleHeight,
    nodes,
    edges,
    diagnostics,
  };
}
