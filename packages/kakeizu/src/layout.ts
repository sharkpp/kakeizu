import type {
  Ast,
  ChildLink,
  Diagnostic,
  Layout,
  LayoutEdge,
  LayoutNode,
  LayoutOptions,
} from "./types.js";
import { layoutTimeline } from "./timeline.js";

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
    primary.set(
      child,
      links.find((l) => l.primary) ?? links.find((l) => l.relation === "biological") ?? links[0],
    );
  }
  return primary;
}

export function layoutKakeizu(ast: Ast, options: LayoutOptions = {}): Layout {
  if ((options.mode ?? ast.mode) === "timeline") {
    return layoutTimeline(ast, {
      ...options,
      includeTitle: options.includeTitle ?? Boolean(ast.title),
    });
  }
  const direction = options.direction ?? ast.direction;
  const writing = options.writing ?? ast.writing;
  const crossGap = options.crossGap ?? 54;
  const generationGap = options.generationGap ?? 88;
  const padding = options.padding ?? 24;
  const includeTitle = options.includeTitle ?? Boolean(ast.title);
  const titleHeight = includeTitle && ast.title ? 44 : 0;
  const includeLegend = options.includeLegend ?? ast.legend;
  const legendHeight = includeLegend ? 42 : 0;

  const vertical = direction === "top-down" || direction === "bottom-up";
  // Node sizes vary: vertical writing is narrow and tall, and `shape=square`
  // persons are small unlabelled squares.
  const sizeOf = (person: (typeof ast.persons)[number]) => {
    if (person.shape === "square") return { width: 30, height: 30 };
    if (writing === "vertical") {
      // Size the box to the name (and furigana) instead of a fixed height.
      const nameChars = Math.max(...person.name.split("\n").map((line) => [...line].length));
      const noteChars = person.note ? [...person.note.split("\n")[0]].length : 0;
      const readingHeight = person.reading ? [...person.reading].length * 11 : 0;
      const contentHeight = Math.max(
        nameChars * 19 + (noteChars ? noteChars * 15 + 12 : 0),
        readingHeight,
      );
      return {
        width:
          options.nodeWidth ??
          Math.max(person.reading ? 64 : 46, person.birth || person.death ? 62 : 46),
        height: options.nodeHeight ?? Math.min(320, Math.max(64, contentHeight + 34)),
      };
    }
    return {
      width: options.nodeWidth ?? 168,
      height: options.nodeHeight ?? 64,
    };
  };

  const diagnostics: Diagnostic[] = [];
  const personById = new Map(ast.persons.map((p) => [p.id, p]));
  // Sizes never change during a layout, and the optimiser asks for
  // them inside its innermost loops, so compute each once.
  const sizeById = new Map(ast.persons.map((p) => [p.id, sizeOf(p)]));
  const crossExtentOf = (id: string) => {
    const size = sizeById.get(id)!;
    return vertical ? size.width : size.height;
  };
  const mainExtentOf = (id: string) => {
    const size = sizeById.get(id)!;
    return vertical ? size.height : size.width;
  };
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

  // --- Generations: partners equal, child = parent + 1 (longest path).
  // A person with a pinned generation (`generation=N`) never moves;
  // everyone else relaxes around them. Conflicts involving a pin are
  // the author's explicit intent, so they do not warn. ---
  const pinned = new Set(ast.persons.filter((p) => p.generation !== undefined).map((p) => p.id));
  const generation = new Map<string, number>(ast.persons.map((p) => [p.id, p.generation ?? 0]));
  // Marriage side by side: a pinned person's partner joins their
  // generation, unless the partner's own parents in the diagram place
  // them elsewhere (e.g. wives who are another man's daughters).
  for (const union of ast.unions) {
    if (union.partners.length !== 2) continue;
    const [a, b] = union.partners;
    for (const [pinnedId, other] of [
      [a, b],
      [b, a],
    ] as const) {
      if (pinned.has(pinnedId) && !pinned.has(other) && !parentsOf.has(other)) {
        generation.set(other, generation.get(pinnedId)!);
      }
    }
  }
  const maxIterations = ast.persons.length * 4 + 8;
  // Conflicting constraints (a person who is both child and partner
  // in a cycle) must not push generations to absurd values.
  const generationCap = ast.persons.length + 1;
  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;
    for (const union of ast.unions) {
      if (union.partners.length === 2) {
        const g = Math.min(
          generationCap,
          Math.max(generation.get(union.partners[0])!, generation.get(union.partners[1])!),
        );
        for (const partner of union.partners) {
          if (!pinned.has(partner) && generation.get(partner)! < g) {
            generation.set(partner, g);
            changed = true;
          }
        }
      }
    }
    for (const [child, parents] of parentsOf) {
      const g = Math.min(generationCap, Math.max(...parents.map((p) => generation.get(p)!)) + 1);
      if (!pinned.has(child) && generation.get(child)! < g) {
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
      generation.get(union.partners[0]) !== generation.get(union.partners[1]) &&
      !union.partners.some((p) => pinned.has(p))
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
  for (const [child, parents] of parentsOf) {
    const parentGen = Math.max(...parents.map((p) => generation.get(p)!));
    if (
      generation.get(child)! <= parentGen &&
      !pinned.has(child) &&
      !parents.some((p) => pinned.has(p))
    ) {
      diagnostics.push({
        severity: "warning",
        code: "W001",
        message: `子の世代が親と食い違います: ${child}`,
        line: personById.get(child)?.line ?? 1,
        column: 1,
        endColumn: 2,
      });
    }
  }

  // Generation rows: each row is as tall as its tallest node.
  const genHeight = new Map<number, number>();
  for (const person of ast.persons) {
    const gen = generation.get(person.id)!;
    genHeight.set(gen, Math.max(genHeight.get(gen) ?? 0, mainExtentOf(person.id)));
  }
  const maxGen = Math.max(...generation.values());
  const emptyRowHeight = vertical
    ? writing === "vertical"
      ? 96
      : 64
    : writing === "vertical"
      ? 64
      : 168;
  for (let gen = 0; gen <= maxGen; gen++) {
    if (!genHeight.has(gen)) genHeight.set(gen, emptyRowHeight);
  }
  const genCentre = new Map<number, number>();
  const genTop = new Map<number, number>();
  let mainCursor = 0;
  for (const gen of [...genHeight.keys()].sort((a, b) => a - b)) {
    genTop.set(gen, mainCursor);
    genCentre.set(gen, mainCursor + genHeight.get(gen)! / 2);
    mainCursor += genHeight.get(gen)! + generationGap;
  }
  const maxMain = mainCursor - generationGap;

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
      const extent =
        members.reduce((sum, m) => sum + crossExtentOf(m), 0) + (members.length - 1) * PARTNER_GAP;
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

    const blockCentre = (block: Block) => {
      const edges = block.members.flatMap((m) => [
        (cross.get(m) ?? 0) - crossExtentOf(m) / 2,
        (cross.get(m) ?? 0) + crossExtentOf(m) / 2,
      ]);
      return (Math.min(...edges) + Math.max(...edges)) / 2;
    };
    const shiftBlock = (block: Block, delta: number) => {
      for (const member of block.members) {
        cross.set(member, (cross.get(member) ?? 0) + delta);
      }
    };
    const placeSequentially = (blocks: Block[]) => {
      let cursor = 0;
      for (const block of blocks) {
        let memberCursor = cursor;
        for (const member of block.members) {
          cross.set(member, memberCursor + crossExtentOf(member) / 2);
          memberCursor += crossExtentOf(member) + PARTNER_GAP;
        }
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
    for (let sweep = 0; sweep < 8; sweep++) {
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
        // Marriage side by side: partners in this generation should be
        // neighbours, with nobody unrelated between them.
        for (let pass = 0; pass < 3; pass++) {
          for (const union of ast.unions) {
            if (union.partners.length !== 2) continue;
            const [a, b] = union.partners;
            if (!inComponent.has(a) || !inComponent.has(b)) continue;
            if (generation.get(a) !== gen || generation.get(b) !== gen) continue;
            const blockA = blockOf.get(a)!;
            const blockB = blockOf.get(b)!;
            if (blockA === blockB) continue;
            const indexA = blocks.indexOf(blockA);
            const indexB = blocks.indexOf(blockB);
            if (Math.abs(indexA - indexB) <= 1) continue;
            blocks.splice(indexB, 1);
            const target = blocks.indexOf(blockA) + (indexB > indexA ? 1 : 0);
            blocks.splice(target, 0, blockB);
          }
        }
        placeSequentially(blocks);
      }
    }

    // Centre parents over children and children under their union.
    const unionCentre = (unionIndex: number): number => {
      const union = ast.unions[unionIndex];
      const placed = union.partners.filter((p) => cross.has(p));
      return placed.reduce((s, p) => s + cross.get(p)!, 0) / placed.length;
    };
    const relax = (iterations: number) => {
      for (let iter = 0; iter < iterations; iter++) {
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
        // Partners pull toward each other, so a spouse is not stranded
        // far from the person they connect to (e.g. several wives of one
        // husband). Spacing enforcement keeps blocks from overlapping.
        for (const union of ast.unions) {
          if (union.partners.length !== 2) continue;
          const [a, b] = union.partners;
          if (!inComponent.has(a) || !inComponent.has(b)) continue;
          const blockA = blockOf.get(a)!;
          const blockB = blockOf.get(b)!;
          if (blockA === blockB) continue;
          const gap = cross.get(b)! - cross.get(a)!;
          const ideal = crossExtentOf(a) / 2 + PARTNER_GAP + crossExtentOf(b) / 2;
          if (Math.abs(gap) > ideal) {
            const pull = ((Math.abs(gap) - ideal) / 2) * 0.55 * Math.sign(gap);
            shiftBlock(blockA, pull);
            shiftBlock(blockB, -pull);
          }
        }
        // A single child aligns under the union centre, so the drop is
        // one straight vertical line.
        for (const [unionIndex, children] of childrenOfUnion) {
          if (children.length !== 1) continue;
          const union = ast.unions[unionIndex];
          if (!union.partners.some((p) => inComponent.has(p))) continue;
          const child = children[0];
          const delta = unionCentre(unionIndex) - cross.get(child)!;
          if (Math.abs(delta) < 1) continue;
          shiftBlock(blockOf.get(child)!, delta * 1.0);
          const partnerBlocks = new Set(
            union.partners.filter((p) => inComponent.has(p)).map((p) => blockOf.get(p)!),
          );
          for (const block of partnerBlocks) shiftBlock(block, -delta * 0.5);
        }
        for (const gen of generations) enforceSpacing(blocksByGen.get(gen)!);
      }
    };
    relax(30);

    const eldestFirstSign = writing === "vertical" ? -1 : 1;
    const straighten = () => {
      // Straighten: compactness is not a goal. Shift whole blocks so
      // lines run straight instead of bending around and coming back.
      for (let pass = 0; pass < 8; pass++) {
        // A single child sits exactly under the union centre.
        for (const [unionIndex, children] of childrenOfUnion) {
          if (children.length !== 1) continue;
          const union = ast.unions[unionIndex];
          if (!union.partners.some((p) => inComponent.has(p))) continue;
          const child = children[0];
          const delta = unionCentre(unionIndex) - cross.get(child)!;
          if (Math.abs(delta) > 0.5) shiftBlock(blockOf.get(child)!, delta);
        }
        // A vertical trunk must not pass through a person standing in
        // between: shift that person's whole block aside to clear a
        // straight channel.
        for (const [unionIndex, children] of childrenOfUnion) {
          const union = ast.unions[unionIndex];
          if (!union.partners.some((p) => inComponent.has(p))) continue;
          const partnerGens = union.partners.map((p) => generation.get(p)!);
          const fromGen = Math.min(...partnerGens);
          const own = new Set([...union.partners, ...children]);
          for (const child of children) {
            // A single child's trunk snaps to the child, so that is the
            // channel to clear; otherwise the trunk is at the centre.
            const trunkCross = children.length === 1 ? cross.get(child)! : unionCentre(unionIndex);
            const childGen = generation.get(child)!;
            for (const id of inComponent) {
              if (own.has(id)) continue;
              const gen = generation.get(id)!;
              if (gen < fromGen || gen >= childGen) continue;
              const centre = cross.get(id)!;
              const half = crossExtentOf(id) / 2;
              if (trunkCross <= centre - half + 2 || trunkCross >= centre + half - 2) {
                continue;
              }
              const shiftRight = trunkCross + 16 - (centre - half);
              const shiftLeft = trunkCross - 16 - (centre + half);
              // Shift toward the side with room, so spacing enforcement
              // does not push the block straight back.
              const row = blocksByGen.get(gen)!;
              const block = blockOf.get(id)!;
              const index = row.indexOf(block);
              const slack = (other: Block | undefined) =>
                other === undefined
                  ? Number.POSITIVE_INFINITY
                  : Math.abs(blockCentre(other) - blockCentre(block)) -
                    (block.halfExtent + crossGap + other.halfExtent);
              const slackLeft = slack(row[index - 1]);
              const slackRight = slack(row[index + 1]);
              const canLeft = Math.abs(shiftLeft) <= slackLeft;
              const canRight = shiftRight <= slackRight;
              const shift =
                canLeft && canRight
                  ? Math.abs(shiftRight) <= Math.abs(shiftLeft)
                    ? shiftRight
                    : shiftLeft
                  : canRight
                    ? shiftRight
                    : canLeft
                      ? shiftLeft
                      : slackRight >= slackLeft
                        ? shiftRight
                        : shiftLeft;
              shiftBlock(block, shift);
            }
          }
        }
        // Marriage lines are horizontal: nobody stands between the
        // partners in the lower partner's generation (the upper
        // partner's box stretches down to that row). Shift whole blocks
        // out of the interval instead of bending the line.
        for (const union of ast.unions) {
          if (union.partners.length !== 2) continue;
          const [a, b] = union.partners;
          if (!inComponent.has(a) || !inComponent.has(b)) continue;
          if (generation.get(a) === generation.get(b)) continue;
          const lower = generation.get(a)! > generation.get(b)! ? a : b;
          const upper = lower === a ? b : a;
          const intervalMin = Math.min(cross.get(a!)!, cross.get(b!)!);
          const intervalMax = Math.max(cross.get(a!)!, cross.get(b!)!);
          const upperHalf = crossExtentOf(upper) / 2;
          for (const id of inComponent) {
            if (id === a || id === b) continue;
            if (generation.get(id) !== generation.get(lower)) continue;
            const centre = cross.get(id)!;
            const half = crossExtentOf(id) / 2;
            const inInterval = centre + half > intervalMin + 2 && centre - half < intervalMax - 2;
            const hitsUpperBox =
              centre + half > cross.get(upper)! - upperHalf &&
              centre - half < cross.get(upper)! + upperHalf;
            if (!inInterval && !hitsUpperBox) continue;
            const leftTarget = Math.min(intervalMin, cross.get(upper)! - upperHalf) - half - 16;
            const rightTarget = Math.max(intervalMax, cross.get(upper)! + upperHalf) + half + 16;
            // Swap to the side matching declaration order relative to
            // the lower partner, so siblings keep their order instead
            // of lines wrapping around the long way.
            const shift =
              declIndex.get(id)! < declIndex.get(lower)!
                ? leftTarget - centre
                : rightTarget - centre;
            shiftBlock(blockOf.get(id)!, shift);
          }
        }
        for (const gen of generations) {
          const row = blocksByGen.get(gen)!;
          row.sort((x, y) => blockCentre(x) - blockCentre(y));
          enforceSpacing(row);
        }
      }
    };
    const repairSiblingOrder = () => {
      // Sibling order direction is fixed by the writing mode: vertical
      // writing reads right-to-left, so the eldest sibling is rightmost;
      // horizontal writing reads left-to-right, eldest leftmost. The
      // barycentre sweeps do not guarantee this, so repair inversions by
      // swapping whole blocks.
      for (let pass = 0; pass < 12; pass++) {
        let swapped = false;
        for (const children of childrenOfUnion.values()) {
          const sibs = children.filter((c) => inComponent.has(c));
          for (let i = 1; i < sibs.length; i++) {
            const elder = sibs[i - 1];
            const younger = sibs[i];
            if (generation.get(elder) !== generation.get(younger)) continue;
            const diff = (cross.get(younger)! - cross.get(elder)!) * eldestFirstSign;
            if (diff > 0) continue;
            const blockElder = blockOf.get(elder)!;
            const blockYounger = blockOf.get(younger)!;
            if (blockElder === blockYounger) continue;
            const delta = cross.get(younger)! - cross.get(elder)!;
            shiftBlock(blockElder, delta);
            shiftBlock(blockYounger, -delta);
            swapped = true;
          }
        }
        for (const gen of generations) {
          const row = blocksByGen.get(gen)!;
          row.sort((x, y) => blockCentre(x) - blockCentre(y));
          enforceSpacing(row);
        }
        if (!swapped) break;
      }
    };
    // Minimise line crossings (hops) and detours by local search:
    // try swapping every pair of blocks within a generation row and
    // keep the swap when the total cost drops. Cost counts crossings
    // between different unions' lines first, then lines passing
    // through a person's box, then total line length and bends.
    // Sibling order direction is a hard constraint.
    const optimizeLayout = (maxIterations = 12): { cost: number; crossings: number } => {
      interface Seg {
        union: number;
        c1: number;
        m1: number;
        c2: number;
        m2: number;
        own: Set<string>;
      }
      // Main-axis geometry (generation row, box extent, stretched
      // partner box) is fixed while only cross positions move, so
      // resolve it once instead of inside every cost evaluation.
      const mainCentreOf = new Map(
        component.map((id) => [id, genCentre.get(generation.get(id)!)!]),
      );
      const halfCrossOf = new Map(component.map((id) => [id, crossExtentOf(id) / 2]));
      const halfMainOf = new Map(component.map((id) => [id, mainExtentOf(id) / 2]));
      const boxMain = new Map(
        component.map((id) => {
          const m = mainCentreOf.get(id)!;
          let m2 = m + mainExtentOf(id) / 2;
          for (const union of ast.unions) {
            if (union.partners.length !== 2 || !union.partners.includes(id)) continue;
            const other = union.partners.find((p) => p !== id)!;
            const otherMain = genCentre.get(generation.get(other)!)!;
            if (otherMain > m) m2 = Math.max(m2, otherMain + 20);
          }
          return [id, { m1: m - mainExtentOf(id) / 2, m2 }] as const;
        }),
      );
      // Static groupings the segment builder needs on every cost
      // evaluation; only cross positions change between calls.
      const mainOfId = (id: string) => genCentre.get(generation.get(id)!)!;
      const partnersInComponent = ast.unions.map((union) =>
        union.partners.filter((p) => inComponent.has(p)),
      );
      const junctionMain = partnersInComponent.map((partners) =>
        partners.length > 0 ? Math.max(...partners.map(mainOfId)) : 0,
      );
      const busGroups = (() => {
        const byChildGen = new Map<number, number[]>();
        for (const unionIndex of childrenOfUnion.keys()) {
          const children = childrenOfUnion.get(unionIndex)!;
          if (!children.some((c) => inComponent.has(c))) continue;
          const gen = Math.min(...children.map((c) => generation.get(c)!));
          byChildGen.set(gen, [...(byChildGen.get(gen) ?? []), unionIndex]);
        }
        return [...byChildGen.entries()];
      })();
      const laneGroups = (() => {
        const byPersonMain = new Map<string, number[]>();
        ast.unions.forEach((union, unionIndex) => {
          if (union.partners.length !== 2) return;
          const [a, b] = union.partners;
          if (!inComponent.has(a) || !inComponent.has(b)) return;
          const lowerMain = Math.max(mainOfId(a), mainOfId(b));
          for (const partner of union.partners) {
            const key = `${partner}|${lowerMain}`;
            byPersonMain.set(key, [...(byPersonMain.get(key) ?? []), unionIndex]);
          }
        });
        return [...byPersonMain.values()].filter((g) => g.length >= 2);
      })();
      const marriageUnions = ast.unions.flatMap((union, unionIndex) => {
        if (union.partners.length !== 2) return [];
        const [a, b] = union.partners;
        if (!inComponent.has(a) || !inComponent.has(b)) return [];
        return [
          {
            unionIndex,
            a,
            b,
            main: Math.max(mainOfId(a), mainOfId(b)),
            own: new Set(union.partners),
          },
        ];
      });
      const orderedLinks = [
        ...[...primary.values()].filter((l) => inComponent.has(l.child)),
        ...ast.children.filter((l) => inComponent.has(l.child) && primary.get(l.child) !== l),
      ]
        .filter((link) => partnersInComponent[link.unionIndex].length > 0)
        .map((link) => ({
          link,
          own: new Set([...ast.unions[link.unionIndex].partners, link.child]),
        }));
      const buildSegments = (): Seg[] => {
        // Mirror the final edge construction (bus staggering, trunk
        // snapping, marriage lanes, auxiliary entry offset and the
        // detour around boxes) in cross/main coordinates, so the cost
        // matches the drawn result.
        const junctionOf = (unionIndex: number) => {
          const partners = partnersInComponent[unionIndex];
          return {
            crossPos: partners.reduce((sum, p) => sum + cross.get(p)!, 0) / partners.length,
            mainPos: junctionMain[unionIndex],
          };
        };
        const busMainByUnion = new Map<number, number>();
        {
          for (const [gen, unionIndexes] of busGroups) {
            const ranges = unionIndexes.map((unionIndex) => {
              const j = junctionOf(unionIndex);
              const childCrosses = childrenOfUnion
                .get(unionIndex)!
                .map((c) => cross.get(c) ?? j.crossPos);
              return {
                unionIndex,
                min: Math.min(j.crossPos, ...childCrosses),
                max: Math.max(j.crossPos, ...childCrosses),
              };
            });
            ranges.sort((a, b) => a.min - b.min);
            const levelEnds: number[] = [];
            for (const range of ranges) {
              let level = levelEnds.findIndex((end) => end < range.min - 4);
              if (level === -1) {
                level = levelEnds.length;
                levelEnds.push(range.max);
              } else {
                levelEnds[level] = range.max;
              }
              const levels = Math.max(1, Math.floor(generationGap / 16));
              busMainByUnion.set(
                range.unionIndex,
                genTop.get(gen)! - generationGap + 14 + (level % levels) * 16,
              );
            }
          }
        }
        const trunkByUnion = new Map<number, number>();
        for (const [unionIndex, children] of childrenOfUnion) {
          if (partnersInComponent[unionIndex].length === 0) continue;
          // The trunk may drop anywhere along the marriage line, so
          // put it over the children's centre (clamped to the
          // partners' span) instead of forcing the union centre.
          const partnerCrosses = partnersInComponent[unionIndex].map((p) => cross.get(p)!);
          const lo = Math.min(...partnerCrosses);
          const hi = Math.max(...partnerCrosses);
          const childCentre = children.reduce((sum, c) => sum + cross.get(c)!, 0) / children.length;
          let trunk = Math.max(lo, Math.min(hi, childCentre));
          // Never snap a single parent's trunk away from their centre:
          // the vertical line must leave the person unshifted.
          if (children.length > 1 && partnerCrosses.length > 1) {
            let nearest: number | null = null;
            for (const child of children) {
              const childCross = cross.get(child)!;
              if (
                Math.abs(childCross - trunk) <= 20 &&
                (nearest === null || Math.abs(childCross - trunk) < Math.abs(nearest - trunk))
              ) {
                nearest = childCross;
              }
            }
            if (nearest !== null) trunk = nearest;
          }
          trunkByUnion.set(unionIndex, trunk);
        }
        const laneOffset = new Map<number, number>();
        {
          const rangeOf = (unionIndex: number) => {
            const [a, b] = ast.unions[unionIndex].partners;
            return [
              Math.min(cross.get(a!)!, cross.get(b!)!),
              Math.max(cross.get(a!)!, cross.get(b!)!),
            ] as const;
          };
          for (const unionIndexes of laneGroups) {
            const overlapping = unionIndexes.filter((u, i) =>
              unionIndexes.some((v, j) => {
                if (i === j) return false;
                const [a1, a2] = rangeOf(u);
                const [b1, b2] = rangeOf(v);
                return Math.min(a2, b2) - Math.max(a1, b1) > 4;
              }),
            );
            overlapping.forEach((unionIndex, i) => {
              if (!laneOffset.has(unionIndex)) {
                laneOffset.set(unionIndex, (i - (overlapping.length - 1) / 2) * 16);
              }
            });
          }
        }
        interface Poly {
          union: number;
          pts: { c: number; m: number }[];
          own: Set<string>;
        }
        const polys: Poly[] = [];
        for (const { unionIndex, a, b, main: baseMain, own } of marriageUnions) {
          const main = baseMain + (laneOffset.get(unionIndex) ?? 0);
          polys.push({
            union: unionIndex,
            pts: [
              { c: cross.get(a)!, m: main },
              { c: cross.get(b)!, m: main },
            ],
            own,
          });
        }
        const auxCount = new Map<string, number>();
        for (const { link, own } of orderedLinks) {
          const auxiliary = primary.get(link.child) !== link;
          const j = junctionOf(link.unionIndex);
          const trunk = trunkByUnion.get(link.unionIndex) ?? j.crossPos;
          let childCross = cross.get(link.child)!;
          if (auxiliary) {
            const n = auxCount.get(link.child) ?? 0;
            auxCount.set(link.child, n + 1);
            const side = trunk < childCross ? -1 : trunk > childCross ? 1 : n % 2 === 0 ? -1 : 1;
            const maxOffset = Math.max(0, crossExtentOf(link.child) / 2 - 8);
            childCross += side * Math.min(16 + n * 12, maxOffset);
          }
          const busMain =
            busMainByUnion.get(link.unionIndex) ??
            genTop.get(generation.get(link.child)!)! - generationGap / 2;
          const childTop = mainOfId(link.child) - mainExtentOf(link.child) / 2;
          const pts = [
            { c: trunk, m: j.mainPos },
            { c: trunk, m: busMain },
            { c: childCross, m: busMain },
            { c: childCross, m: childTop },
          ].filter((p, i, all) => i === 0 || p.c !== all[i - 1].c || p.m !== all[i - 1].m);
          polys.push({ union: link.unionIndex, pts, own });
        }
        // Detour around boxes in one straight channel, as drawn.
        const rectOf = (id: string) => {
          const c = cross.get(id)!;
          const halfCross = crossExtentOf(id) / 2;
          const { m1, m2 } = boxMain.get(id)!;
          return { c1: c - halfCross, c2: c + halfCross, m1, m2 };
        };
        const rectList = component.map((id) => ({ id, ...rectOf(id) }));
        const hits = (
          a: { c: number; m: number },
          b: { c: number; m: number },
          r: { c1: number; c2: number; m1: number; m2: number },
        ) => {
          const margin = -8;
          if (a.c === b.c) {
            return (
              a.c > r.c1 + margin &&
              a.c < r.c2 - margin &&
              Math.max(Math.min(a.m, b.m), r.m1 + margin) <
                Math.min(Math.max(a.m, b.m), r.m2 - margin)
            );
          }
          if (a.m === b.m) {
            return (
              a.m > r.m1 + margin &&
              a.m < r.m2 - margin &&
              Math.max(Math.min(a.c, b.c), r.c1 + margin) <
                Math.min(Math.max(a.c, b.c), r.c2 - margin)
            );
          }
          return false;
        };
        for (const poly of polys) {
          for (let attempt = 0; attempt < 24; attempt++) {
            let detoured = false;
            for (let i = 1; i < poly.pts.length && !detoured; i++) {
              const a = poly.pts[i - 1];
              const b = poly.pts[i];
              const blockers = rectList.filter((r) => !poly.own.has(r.id) && hits(a, b, r));
              if (blockers.length === 0) continue;
              const clearance = 16;
              let detour: { c: number; m: number }[];
              if (a.c === b.c) {
                const top = Math.min(a.m, b.m);
                const bottom = Math.max(a.m, b.m);
                const leftC = Math.min(...blockers.map((r) => r.c1)) - clearance;
                const rightC = Math.max(...blockers.map((r) => r.c2)) + clearance;
                const channelHits = (c: number) => {
                  let count = 0;
                  for (const r of rectList) {
                    if (
                      !poly.own.has(r.id) &&
                      c > r.c1 + 2 &&
                      c < r.c2 - 2 &&
                      Math.max(top, r.m1 + 2) < Math.min(bottom, r.m2 - 2)
                    ) {
                      count++;
                    }
                  }
                  return count;
                };
                const leftHits = channelHits(leftC);
                const rightHits = channelHits(rightC);
                const detourC =
                  leftHits < rightHits ||
                  (leftHits === rightHits && Math.abs(a.c - leftC) <= Math.abs(a.c - rightC))
                    ? leftC
                    : rightC;
                const m1 = Math.max(top, Math.min(...blockers.map((r) => r.m1)) - clearance);
                const m2 = Math.min(bottom, Math.max(...blockers.map((r) => r.m2)) + clearance);
                detour =
                  a.m <= b.m
                    ? [
                        { c: a.c, m: m1 },
                        { c: detourC, m: m1 },
                        { c: detourC, m: m2 },
                        { c: a.c, m: m2 },
                      ]
                    : [
                        { c: a.c, m: m2 },
                        { c: detourC, m: m2 },
                        { c: detourC, m: m1 },
                        { c: a.c, m: m1 },
                      ];
              } else {
                const left = Math.min(a.c, b.c);
                const right = Math.max(a.c, b.c);
                const topM = Math.min(...blockers.map((r) => r.m1)) - clearance;
                const bottomM = Math.max(...blockers.map((r) => r.m2)) + clearance;
                const channelHits = (m: number) => {
                  let count = 0;
                  for (const r of rectList) {
                    if (
                      !poly.own.has(r.id) &&
                      m > r.m1 + 2 &&
                      m < r.m2 - 2 &&
                      Math.max(left, r.c1 + 2) < Math.min(right, r.c2 - 2)
                    ) {
                      count++;
                    }
                  }
                  return count;
                };
                const topHits = channelHits(topM);
                const bottomHits = channelHits(bottomM);
                const detourM =
                  topHits < bottomHits ||
                  (topHits === bottomHits && Math.abs(a.m - topM) <= Math.abs(a.m - bottomM))
                    ? topM
                    : bottomM;
                const c1 = Math.max(left, Math.min(...blockers.map((r) => r.c1)) - clearance);
                const c2 = Math.min(right, Math.max(...blockers.map((r) => r.c2)) + clearance);
                detour =
                  a.c <= b.c
                    ? [
                        { c: c1, m: a.m },
                        { c: c1, m: detourM },
                        { c: c2, m: detourM },
                        { c: c2, m: a.m },
                      ]
                    : [
                        { c: c2, m: a.m },
                        { c: c2, m: detourM },
                        { c: c1, m: detourM },
                        { c: c1, m: a.m },
                      ];
              }
              poly.pts.splice(i, 0, ...detour);
              detoured = true;
            }
            if (!detoured) break;
          }
          poly.pts = poly.pts.filter(
            (p, i, all) => i === 0 || p.c !== all[i - 1].c || p.m !== all[i - 1].m,
          );
        }
        const segs: Seg[] = [];
        lastBends = polys.reduce((sum, poly) => sum + Math.max(0, poly.pts.length - 2), 0);
        for (const poly of polys) {
          for (let i = 1; i < poly.pts.length; i++) {
            segs.push({
              union: poly.union,
              c1: poly.pts[i - 1].c,
              m1: poly.pts[i - 1].m,
              c2: poly.pts[i].c,
              m2: poly.pts[i].m,
              own: poly.own,
            });
          }
        }
        return segs;
      };
      let lastBends = 0;
      let lastCrossings = 0;
      const layoutCost = (): number => {
        const segs = buildSegments();
        let crossings = 0;
        let throughBox = 0;
        let length = 0;
        for (const s of segs) length += Math.abs(s.c1 - s.c2) + Math.abs(s.m1 - s.m2);
        const bounds = segs.map((s) => ({
          cLo: Math.min(s.c1, s.c2),
          cHi: Math.max(s.c1, s.c2),
          mLo: Math.min(s.m1, s.m2),
          mHi: Math.max(s.m1, s.m2),
        }));
        for (let i = 0; i < segs.length; i++) {
          for (let j = i + 1; j < segs.length; j++) {
            const s = segs[i];
            const t = segs[j];
            if (s.union === t.union) continue;
            // Ranges separated by more than the collinear tolerance
            // (0.01) can neither cross nor overlap.
            const sb = bounds[i];
            const tb = bounds[j];
            if (
              sb.cHi + 0.01 <= tb.cLo ||
              tb.cHi + 0.01 <= sb.cLo ||
              sb.mHi + 0.01 <= tb.mLo ||
              tb.mHi + 0.01 <= sb.mLo
            ) {
              continue;
            }
            const sVert = s.c1 === s.c2;
            const tVert = t.c1 === t.c2;
            if (sVert === tVert) {
              // Collinear overlapping lines from different unions
              // merge into one and must be avoided.
              if (sVert && Math.abs(s.c1 - t.c1) < 0.01) {
                const overlap =
                  Math.min(Math.max(s.m1, s.m2), Math.max(t.m1, t.m2)) -
                  Math.max(Math.min(s.m1, s.m2), Math.min(t.m1, t.m2));
                if (overlap > 2) crossings += 4;
              }
              if (!sVert && Math.abs(s.m1 - t.m1) < 0.01) {
                const overlap =
                  Math.min(Math.max(s.c1, s.c2), Math.max(t.c1, t.c2)) -
                  Math.max(Math.min(s.c1, s.c2), Math.min(t.c1, t.c2));
                if (overlap > 2) crossings += 4;
              }
              continue;
            }
            const v = sVert ? s : t;
            const h = sVert ? t : s;
            if (
              v.c1 > Math.min(h.c1, h.c2) + 0.5 &&
              v.c1 < Math.max(h.c1, h.c2) - 0.5 &&
              h.m1 > Math.min(v.m1, v.m2) + 0.5 &&
              h.m1 < Math.max(v.m1, v.m2) - 0.5
            ) {
              crossings++;
            }
          }
        }
        for (const s of segs) {
          for (const id of component) {
            if (s.own.has(id)) continue;
            const c = cross.get(id)!;
            const halfCross = halfCrossOf.get(id)!;
            const m = mainCentreOf.get(id)!;
            const halfMain = halfMainOf.get(id)!;
            if (s.c1 === s.c2) {
              if (
                s.c1 > c - halfCross + 2 &&
                s.c1 < c + halfCross - 2 &&
                Math.max(Math.min(s.m1, s.m2), m - halfMain) <
                  Math.min(Math.max(s.m1, s.m2), m + halfMain)
              ) {
                throughBox++;
              }
            } else if (
              s.m1 > m - halfMain + 2 &&
              s.m1 < m + halfMain - 2 &&
              Math.max(Math.min(s.c1, s.c2), c - halfCross) <
                Math.min(Math.max(s.c1, s.c2), c + halfCross)
            ) {
              throughBox++;
            }
          }
        }
        const crosses = component.map((id) => cross.get(id)!);
        const span = Math.max(...crosses) - Math.min(...crosses);
        // Boxes must not overlap each other (a stretched partner box
        // can otherwise cover a person in the row below).
        let boxOverlaps = 0;
        const rects = component.map((id) => {
          const c = cross.get(id)!;
          const halfCross = halfCrossOf.get(id)!;
          const { m1, m2 } = boxMain.get(id)!;
          return { c1: c - halfCross, c2: c + halfCross, m1, m2 };
        });
        for (let i = 0; i < rects.length; i++) {
          for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i];
            const b = rects[j];
            if (
              Math.min(a.c2, b.c2) - Math.max(a.c1, b.c1) > 2 &&
              Math.min(a.m2, b.m2) - Math.max(a.m1, b.m1) > 2
            ) {
              boxOverlaps++;
            }
          }
        }
        lastCrossings = crossings;
        // Parents should sit over their children's centre.
        let centering = 0;
        for (const [unionIndex, children] of childrenOfUnion) {
          const union = ast.unions[unionIndex];
          const partners = union.partners.filter((p) => inComponent.has(p));
          if (partners.length === 0) continue;
          const partnerCentre =
            partners.reduce((sum, p) => sum + cross.get(p)!, 0) / partners.length;
          const childCentre =
            children.reduce((sum, c) => sum + (cross.get(c) ?? partnerCentre), 0) / children.length;
          centering += Math.abs(partnerCentre - childCentre);
        }
        return (
          crossings * 6000 +
          centering * 6 +
          throughBox * 8000 +
          boxOverlaps * 30000 +
          lastBends * 1000 +
          length +
          span * 20
        );
      };
      const siblingOrderOk = (): boolean => {
        for (const children of childrenOfUnion.values()) {
          const sibs = children.filter((c) => inComponent.has(c));
          for (let i = 1; i < sibs.length; i++) {
            if (generation.get(sibs[i - 1]) !== generation.get(sibs[i])) continue;
            if ((cross.get(sibs[i])! - cross.get(sibs[i - 1])!) * eldestFirstSign <= 0) {
              return false;
            }
          }
        }
        return true;
      };
      const snapshot = () => new Map(component.map((id) => [id, cross.get(id)!]));
      const restore = (snap: Map<string, number>) => {
        for (const [id, value] of snap) cross.set(id, value);
      };
      let bestCost = layoutCost();
      const tryMove = (apply: () => void, relaxIterations = 3): boolean => {
        const snap = snapshot();
        apply();
        relax(relaxIterations);
        const cost = siblingOrderOk() ? layoutCost() : Number.POSITIVE_INFINITY;
        if (cost < bestCost - 1) {
          bestCost = cost;
          return true;
        }
        restore(snap);
        return false;
      };
      const permutations = <T>(items: T[]): T[][] => {
        if (items.length <= 1) return [items];
        const out: T[][] = [];
        for (let i = 0; i < items.length; i++) {
          const rest = [...items.slice(0, i), ...items.slice(i + 1)];
          for (const perm of permutations(rest)) out.push([items[i], ...perm]);
        }
        return out;
      };
      for (let iter = 0; iter < maxIterations; iter++) {
        let improved = false;
        for (const gen of generations) {
          const row = [...blocksByGen.get(gen)!].sort((x, y) => blockCentre(x) - blockCentre(y));
          // Pairwise swaps.
          for (let i = 0; i < row.length; i++) {
            for (let j = i + 1; j < row.length; j++) {
              const moved = tryMove(() => {
                const delta = blockCentre(row[j]) - blockCentre(row[i]);
                shiftBlock(row[i], delta);
                shiftBlock(row[j], -delta);
              });
              if (moved) improved = true;
            }
          }
          // Reorder the row: every permutation for small rows,
          // single-block insertions for larger ones.
          const current = [...blocksByGen.get(gen)!].sort(
            (x, y) => blockCentre(x) - blockCentre(y),
          );
          const orders =
            current.length <= 7 && component.length <= 80
              ? permutations(current)
              : current.flatMap((block, i) =>
                  current.map((_, j) => {
                    const order = current.filter((_, k) => k !== i);
                    order.splice(j, 0, block);
                    return order;
                  }),
                );
          for (const order of orders) {
            if (order.every((block, i) => block === current[i])) continue;
            const moved = tryMove(() => placeSequentially(order), 2);
            if (moved) improved = true;
          }
          // Continuous shifts: align a block with a relative's
          // column, or nudge it sideways. This finds arrangements
          // like the hand-drawn charts, where a parent, child and
          // grandchild share one straight vertical line.
          const rowNow = [...blocksByGen.get(gen)!].sort((x, y) => blockCentre(x) - blockCentre(y));
          for (const block of rowNow) {
            const deltas = new Set<number>([-160, -80, -40, 40, 80, 160]);
            for (const member of block.members) {
              for (const rel of related(member)) {
                deltas.add(cross.get(rel)! - cross.get(member)!);
              }
            }
            for (const delta of deltas) {
              if (Math.abs(delta) < 4) continue;
              const moved = tryMove(() => {
                shiftBlock(block, delta);
                const sorted = [...blocksByGen.get(gen)!].sort(
                  (x, y) => blockCentre(x) - blockCentre(y),
                );
                enforceSpacing(sorted);
              }, 0);
              if (moved) improved = true;
            }
          }
        }
        if (!improved) break;
      }
      for (const gen of generations) {
        const row = blocksByGen.get(gen)!;
        row.sort((x, y) => blockCentre(x) - blockCentre(y));
        enforceSpacing(row);
      }
      repairSiblingOrder();
      const cost = layoutCost();
      return { cost, crossings: lastCrossings };
    };

    // Several layout strategies are tried as candidates and scored
    // on multiple criteria (crossings, lines through boxes, box
    // overlaps, bends/detours, line length, width, parent centring);
    // the best-scoring candidate wins. Strategies differ in their
    // initial row order: the barycentre result, its mirror image,
    // declaration order, reverse declaration order, and barycentre
    // order. Each then goes through straightening, sibling-order
    // repair and local-search optimisation. Person boxes may
    // stretch when that avoids a detour; the score accounts for the
    // stretched box and penalises box overlaps.
    {
      const snapshotAll = () => new Map(component.map((id) => [id, cross.get(id)!]));
      const restoreAll = (snap: Map<string, number>) => {
        for (const [id, value] of snap) cross.set(id, value);
      };
      const runPipeline = (maxIterations = 12): { cost: number; crossings: number } => {
        straighten();
        repairSiblingOrder();
        return optimizeLayout(maxIterations);
      };
      const initialSnap = snapshotAll();
      const base = runPipeline(component.length <= 20 ? 12 : 5);
      let bestCost = base.cost;
      let bestSnap = snapshotAll();
      // With no crossings left, other strategies can only trade
      // length against centring, so skip them for speed.
      if (component.length <= 40 && base.crossings > 0) {
        const declKey = (block: Block) => Math.min(...block.members.map((m) => declIndex.get(m)!));
        const strategies: { name: string; setup: () => void }[] = [
          {
            name: "mirror",
            setup: () => {
              restoreAll(bestSnap);
              const values = component.map((id) => cross.get(id)!);
              const maxCross = Math.max(...values);
              const minCross = Math.min(...values);
              for (const id of component) {
                cross.set(id, maxCross + minCross - cross.get(id)!);
              }
              relax(10);
            },
          },
          {
            name: "declaration order",
            setup: () => {
              for (const gen of generations) {
                placeSequentially(
                  [...blocksByGen.get(gen)!].sort((x, y) => declKey(x) - declKey(y)),
                );
              }
              relax(20);
            },
          },
          {
            name: "reverse declaration order",
            setup: () => {
              for (const gen of generations) {
                placeSequentially(
                  [...blocksByGen.get(gen)!].sort((x, y) => declKey(y) - declKey(x)),
                );
              }
              relax(20);
            },
          },
          {
            name: "barycentre order",
            setup: () => {
              restoreAll(initialSnap);
              for (const gen of generations) {
                const key = (block: Block) => {
                  const rel = block.members
                    .flatMap(related)
                    .filter((r) => generation.get(r) !== gen);
                  return rel.length > 0
                    ? rel.reduce((sum, r) => sum + cross.get(r)!, 0) / rel.length
                    : blockCentre(block);
                };
                placeSequentially([...blocksByGen.get(gen)!].sort((x, y) => key(x) - key(y)));
              }
              relax(20);
            },
          },
        ];
        for (const strategy of strategies) {
          strategy.setup();
          const { cost } = runPipeline(5);
          if (cost < bestCost - 1) {
            bestCost = cost;
            bestSnap = snapshotAll();
          }
        }
        restoreAll(bestSnap);
      }
    }

    // Normalise this component and pack it after the previous ones.
    const minCross = Math.min(...component.map((id) => cross.get(id)! - crossExtentOf(id) / 2));
    const maxCross = Math.max(...component.map((id) => cross.get(id)! + crossExtentOf(id) / 2));
    for (const id of component) {
      cross.set(id, cross.get(id)! - minCross + componentOffset);
    }
    componentOffset += maxCross - minCross + crossGap * 2;
  }

  const totalCross = componentOffset - crossGap * 2;
  const width = Math.ceil((vertical ? totalCross : maxMain) + padding * 2);
  const height = Math.ceil(
    (vertical ? maxMain : totalCross) + padding * 2 + titleHeight + legendHeight,
  );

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
  const baseMainOf = (id: string) => genCentre.get(generation.get(id)!)!;
  // Marriage lines that would overlap (e.g. two wives on the same
  // side of one husband, both lines at her row) are separated by
  // shifting the person's box a little along the generation axis,
  // never by offsetting the horizontal line from the name centre.
  // The box may stretch to cover the shifted position.
  const mainOffset = new Map<string, number>();
  {
    const byPersonMain = new Map<string, number[]>();
    ast.unions.forEach((union, unionIndex) => {
      if (union.partners.length !== 2) return;
      const lowerMain = Math.max(baseMainOf(union.partners[0]!), baseMainOf(union.partners[1]!));
      for (const partner of union.partners) {
        const key = `${partner}|${lowerMain}`;
        byPersonMain.set(key, [...(byPersonMain.get(key) ?? []), unionIndex]);
      }
    });
    const rangeOf = (unionIndex: number) => {
      const [a, b] = ast.unions[unionIndex].partners;
      return [
        Math.min(cross.get(a!)!, cross.get(b!)!),
        Math.max(cross.get(a!)!, cross.get(b!)!),
      ] as const;
    };
    const laneOffset = new Map<number, number>();
    for (const unionIndexes of byPersonMain.values()) {
      if (unionIndexes.length < 2) continue;
      const overlapping = unionIndexes.filter((u, i) =>
        unionIndexes.some((v, j) => {
          if (i === j) return false;
          const [a1, a2] = rangeOf(u);
          const [b1, b2] = rangeOf(v);
          return Math.min(a2, b2) - Math.max(a1, b1) > 4;
        }),
      );
      overlapping.forEach((unionIndex, i) => {
        if (!laneOffset.has(unionIndex)) {
          laneOffset.set(unionIndex, (i - (overlapping.length - 1) / 2) * 32);
        }
      });
    }
    for (const [unionIndex, offset] of laneOffset) {
      if (offset === 0) continue;
      const [a, b] = ast.unions[unionIndex].partners;
      // Shift the lower partner; if both share a row, shift the one
      // with fewer unions (the shared person stays put).
      let target: string;
      if (baseMainOf(a!) !== baseMainOf(b!)) {
        target = baseMainOf(a!) > baseMainOf(b!) ? a! : b!;
      } else {
        const degree = (id: string) => ast.unions.filter((u) => u.partners.includes(id)).length;
        target = degree(a!) <= degree(b!) ? a! : b!;
      }
      if (!mainOffset.has(target)) mainOffset.set(target, offset);
    }
  }
  const mainOf = (id: string) => baseMainOf(id) + (mainOffset.get(id) ?? 0);

  // A partner in an earlier generation stretches their box (and name)
  // down to the other partner's row, so the marriage line is
  // horizontal instead of bending through the gap.
  const extendedMainEnd = new Map<string, number>();
  for (const union of ast.unions) {
    if (union.partners.length !== 2) continue;
    const [a, b] = union.partners;
    if (mainOf(a) === mainOf(b)) continue;
    const upper = mainOf(a) < mainOf(b) ? a : b;
    const lower = upper === a ? b : a;
    const end = mainOf(lower) + 20;
    extendedMainEnd.set(upper, Math.max(extendedMainEnd.get(upper) ?? 0, end));
  }
  const nodes: LayoutNode[] = ast.persons.map((person) => {
    const crossCentre = cross.get(person.id)!;
    const crossHalf = crossExtentOf(person.id) / 2;
    const mainStart = mainOf(person.id) - mainExtentOf(person.id) / 2;
    const mainEnd = Math.max(
      mainOf(person.id) + mainExtentOf(person.id) / 2,
      extendedMainEnd.get(person.id) ?? 0,
    );
    const cornerA = toXY(crossCentre - crossHalf, mainStart);
    const cornerB = toXY(crossCentre + crossHalf, mainEnd);
    const x = Math.min(cornerA.x, cornerB.x);
    const y = Math.min(cornerA.y, cornerB.y);
    const width = Math.abs(cornerB.x - cornerA.x);
    const height = Math.abs(cornerB.y - cornerA.y);
    return {
      person,
      x,
      y,
      cx: x + width / 2,
      cy: y + height / 2,
      width,
      height,
      generation: generation.get(person.id)!,
    };
  });

  const edges: LayoutEdge[] = [];
  const junction = (unionIndex: number) => {
    const union = ast.unions[unionIndex];
    if (union.partners.length === 2 && mainOf(union.partners[0]!) !== mainOf(union.partners[1]!)) {
      // Partners in different generations: the marriage line is
      // horizontal at the lower partner's row (the upper partner's
      // box stretches down to it), and the child trunk drops from
      // its centre.
      const [a, b] = union.partners;
      return {
        crossPos: (cross.get(a)! + cross.get(b)!) / 2,
        mainPos: Math.max(mainOf(a), mainOf(b)),
      };
    }
    const crossPos = union.partners.reduce((s, p) => s + cross.get(p)!, 0) / union.partners.length;
    const mainPos = union.partners.reduce((s, p) => s + mainOf(p), 0) / union.partners.length;
    return { crossPos, mainPos };
  };

  ast.unions.forEach((union, unionIndex) => {
    if (union.partners.length !== 2) return;
    const [a, b] = union.partners;
    // Marriage lines are horizontal. Partners in different
    // generations connect at the lower partner's row, where the
    // upper partner's stretched box reaches.
    const lowerMain = Math.max(mainOf(a), mainOf(b));
    const points = [toXY(cross.get(a)!, lowerMain), toXY(cross.get(b)!, lowerMain)];
    edges.push({ kind: "partner", unionIndex, style: union.status, points });
  });

  // Stagger sibling buses within the generation gap so that buses from
  // different unions do not merge into one line (which would read as
  // "all these children share the same parents").
  const busMainByUnion = new Map<number, number>();
  {
    const byChildGen = new Map<number, number[]>();
    for (const unionIndex of childrenOfUnion.keys()) {
      const children = childrenOfUnion.get(unionIndex)!;
      // Siblings can sit in different generations (a partner pulls one
      // deeper). The bus belongs above the shallowest child, otherwise
      // the trunk overshoots that child and reads as a line to someone
      // further down.
      const gen = Math.min(...children.map((child) => generation.get(child)!));
      byChildGen.set(gen, [...(byChildGen.get(gen) ?? []), unionIndex]);
    }
    for (const [gen, unionIndexes] of byChildGen) {
      const ranges = unionIndexes.map((unionIndex) => {
        const j = junction(unionIndex);
        const childCrosses = childrenOfUnion.get(unionIndex)!.map((child) => cross.get(child)!);
        return {
          unionIndex,
          min: Math.min(j.crossPos, ...childCrosses),
          max: Math.max(j.crossPos, ...childCrosses),
        };
      });
      ranges.sort((a, b) => a.min - b.min);
      const levelEnds: number[] = [];
      for (const range of ranges) {
        let level = levelEnds.findIndex((end) => end < range.min - 4);
        if (level === -1) {
          level = levelEnds.length;
          levelEnds.push(range.max);
        } else {
          levelEnds[level] = range.max;
        }
        const levels = Math.max(1, Math.floor(generationGap / 16));
        const slot = level % levels;
        busMainByUnion.set(range.unionIndex, genTop.get(gen)! - generationGap + 14 + slot * 16);
      }
    }
  }

  // Trunk position per union: from the centre, snapped to a child's
  // drop when it is close, so the bus does not jog a few pixels and
  // come straight back. A single child gets a straight drop whenever
  // the child's centre is over the partners' span.
  const trunkCrossByUnion = new Map<number, number>();
  for (const [unionIndex, children] of childrenOfUnion) {
    const union = ast.unions[unionIndex];
    const j = junction(unionIndex);
    let trunkCross = j.crossPos;
    // The trunk drops from the partners' centres span only: for a
    // single parent that is exactly their centre, so the vertical
    // line is never offset from the person it leaves.
    const span = union.partners.map((partner) => cross.get(partner)!);
    // The trunk may drop anywhere along the marriage line: put it
    // over the children's centre, clamped to the partners' span,
    // snapped to a child's drop when close.
    const childCentre = children.reduce((sum, c) => sum + cross.get(c)!, 0) / children.length;
    trunkCross = Math.min(Math.max(childCentre, Math.min(...span)), Math.max(...span));
    // Never snap a single parent's trunk away from their centre.
    if (children.length > 1 && union.partners.length > 1) {
      let nearest: number | null = null;
      for (const child of children) {
        const childCross = cross.get(child)!;
        if (
          Math.abs(childCross - trunkCross) <= 20 &&
          (nearest === null || Math.abs(childCross - trunkCross) < Math.abs(nearest - trunkCross))
        ) {
          nearest = childCross;
        }
      }
      if (nearest !== null) trunkCross = nearest;
    }
    trunkCrossByUnion.set(unionIndex, trunkCross);
  }

  // Auxiliary parent links enter the child's box offset from the
  // centre, so they never overlap the primary link's final segment
  // (e.g. an adopted double line plus a biological single line would
  // otherwise merge into what looks like a triple line).
  const auxCountByChild = new Map<string, number>();
  const childEdge = (link: ChildLink, auxiliary: boolean): LayoutEdge => {
    const j = junction(link.unionIndex);
    const trunkCross = trunkCrossByUnion.get(link.unionIndex) ?? j.crossPos;
    let childCross = cross.get(link.child)!;
    if (auxiliary) {
      const n = auxCountByChild.get(link.child) ?? 0;
      auxCountByChild.set(link.child, n + 1);
      const side =
        trunkCross < childCross ? -1 : trunkCross > childCross ? 1 : n % 2 === 0 ? -1 : 1;
      const maxOffset = Math.max(0, crossExtentOf(link.child) / 2 - 8);
      childCross += side * Math.min(16 + n * 12, maxOffset);
    }
    const childMain = mainOf(link.child);
    const busMain =
      busMainByUnion.get(link.unionIndex) ??
      genTop.get(generation.get(link.child)!)! - generationGap / 2;
    const childTop = childMain - mainExtentOf(link.child) / 2;
    const points = [
      toXY(trunkCross, j.mainPos),
      toXY(trunkCross, busMain),
      toXY(childCross, busMain),
      toXY(childCross, childTop),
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

  // No line may pass through a person's box. Detour segments around
  // any box they would cross (the edge's own persons are exempt).
  const exemptOf = (edge: LayoutEdge): Set<string> => {
    const union = ast.unions[edge.unionIndex];
    const ids = new Set<string>(union.partners);
    if (edge.childId) ids.add(edge.childId);
    return ids;
  };
  const segmentHitsNode = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    node: LayoutNode,
  ): boolean => {
    const margin = -8;
    if (a.x === b.x) {
      return (
        a.x > node.x + margin &&
        a.x < node.x + node.width - margin &&
        Math.max(Math.min(a.y, b.y), node.y + margin) <
          Math.min(Math.max(a.y, b.y), node.y + node.height - margin)
      );
    }
    if (a.y === b.y) {
      return (
        a.y > node.y + margin &&
        a.y < node.y + node.height - margin &&
        Math.max(Math.min(a.x, b.x), node.x + margin) <
          Math.min(Math.max(a.x, b.x), node.x + node.width - margin)
      );
    }
    return false;
  };
  for (const edge of edges) {
    const exempt = exemptOf(edge);
    for (let attempt = 0; attempt < 24; attempt++) {
      let detoured = false;
      for (let i = 1; i < edge.points.length && !detoured; i++) {
        const a = edge.points[i - 1];
        const b = edge.points[i];
        const blockers = nodes.filter(
          (node) => !exempt.has(node.person.id) && segmentHitsNode(a, b, node),
        );
        if (blockers.length > 0) {
          const clearance = 16;
          let detour: { x: number; y: number }[];
          if (a.x === b.x) {
            // Detour around every blocking box in one straight channel,
            // so a long auxiliary line runs vertically beside the column
            // instead of hugging each box contour.
            const top = Math.min(a.y, b.y);
            const bottom = Math.max(a.y, b.y);
            const leftX = Math.min(...blockers.map((n) => n.x)) - clearance;
            const rightX = Math.max(...blockers.map((n) => n.x + n.width)) + clearance;
            const channelHits = (x: number) =>
              nodes.filter(
                (n) =>
                  !exempt.has(n.person.id) &&
                  x > n.x + 2 &&
                  x < n.x + n.width - 2 &&
                  Math.max(top, n.y + 2) < Math.min(bottom, n.y + n.height - 2),
              ).length;
            const leftHits = channelHits(leftX);
            const rightHits = channelHits(rightX);
            const detourX =
              leftHits < rightHits ||
              (leftHits === rightHits && Math.abs(a.x - leftX) <= Math.abs(a.x - rightX))
                ? leftX
                : rightX;
            const y1 = Math.max(top, Math.min(...blockers.map((n) => n.y)) - clearance);
            const y2 = Math.min(
              bottom,
              Math.max(...blockers.map((n) => n.y + n.height)) + clearance,
            );
            detour =
              a.y <= b.y
                ? [
                    { x: a.x, y: y1 },
                    { x: detourX, y: y1 },
                    { x: detourX, y: y2 },
                    { x: a.x, y: y2 },
                  ]
                : [
                    { x: a.x, y: y2 },
                    { x: detourX, y: y2 },
                    { x: detourX, y: y1 },
                    { x: a.x, y: y1 },
                  ];
          } else {
            const left = Math.min(a.x, b.x);
            const right = Math.max(a.x, b.x);
            const topY = Math.min(...blockers.map((n) => n.y)) - clearance;
            const bottomY = Math.max(...blockers.map((n) => n.y + n.height)) + clearance;
            const channelHits = (y: number) =>
              nodes.filter(
                (n) =>
                  !exempt.has(n.person.id) &&
                  y > n.y + 2 &&
                  y < n.y + n.height - 2 &&
                  Math.max(left, n.x + 2) < Math.min(right, n.x + n.width - 2),
              ).length;
            const topHits = channelHits(topY);
            const bottomHits = channelHits(bottomY);
            const detourY =
              topHits < bottomHits ||
              (topHits === bottomHits && Math.abs(a.y - topY) <= Math.abs(a.y - bottomY))
                ? topY
                : bottomY;
            const x1 = Math.max(left, Math.min(...blockers.map((n) => n.x)) - clearance);
            const x2 = Math.min(right, Math.max(...blockers.map((n) => n.x + n.width)) + clearance);
            detour =
              a.x <= b.x
                ? [
                    { x: x1, y: a.y },
                    { x: x1, y: detourY },
                    { x: x2, y: detourY },
                    { x: x2, y: a.y },
                  ]
                : [
                    { x: x2, y: a.y },
                    { x: x2, y: detourY },
                    { x: x1, y: detourY },
                    { x: x1, y: a.y },
                  ];
          }
          edge.points.splice(i, 0, ...detour);
          detoured = true;
          break;
        }
      }
      if (!detoured) break;
    }
    // Drop consecutive duplicates and collinear middle points.
    edge.points = edge.points.filter(
      (point, i, all) => i === 0 || point.x !== all[i - 1].x || point.y !== all[i - 1].y,
    );
  }

  return {
    width,
    height,
    direction,
    title: includeTitle ? ast.title : undefined,
    titleHeight,
    legendHeight,
    nodes,
    edges,
    diagnostics,
  };
}
