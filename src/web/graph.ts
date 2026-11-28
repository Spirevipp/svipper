import type { Task } from "../api"
import { unmetPrerequisites } from "./task-status"

// Layered layout with virtual vertices and crossing reduction as described by
// Gansner et al. in https://graphviz.org/documentation/TSE93.pdf.
export const nodeWidth = 208
export const nodeHeight = 92
export const graphMargin = 32
const rowGap = 64
const nodeGap = 26
const edgeGap = 16
const componentGap = 65

type Vertex = {
  rank: number
  order: number
  x: number
  width: number
  incoming: Segment[]
  outgoing: Segment[]
}

type Segment = {
  upper: Vertex
  lower: Vertex
  upperOffset: number
  lowerOffset: number
}

type TaskNode = {
  task: Task
  waiting: boolean
  vertex: Vertex
  prerequisites: TaskNode[]
  dependents: TaskNode[]
  followUps: Set<TaskNode>
}

type Link = {
  from: TaskNode
  to: TaskNode
  reversed: boolean
  followUp: boolean
  segments: Segment[]
}

const vertex = (rank: number, width: number): Vertex => ({
  rank, order: 0, x: 0, width, incoming: [], outgoing: [],
})

const compareTasks = (a: Task, b: Task) => {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
  if (a.id === b.id) return 0
  return a.id < b.id ? -1 : 1
}

export const graphRoots = (tasks: readonly Task[]) => layoutGraph(tasks).roots

const reaches = (start: TaskNode, target: TaskNode) => {
  const visited = new Set([start])
  for (const node of visited) {
    if (node === target) return true
    for (const child of node.dependents) visited.add(child)
  }
  return false
}

const taskNodes = (tasks: readonly Task[]) => {
  const sorted = tasks.toSorted(compareTasks)
  const byId = new Map<string, TaskNode>()
  const tasksById = new Map(sorted.map((task) => [task.id, task]))
  for (const task of sorted) {
    byId.set(task.id, {
      task, vertex: vertex(0, nodeWidth), waiting: unmetPrerequisites(task, tasksById).length > 0,
      prerequisites: [], dependents: [], followUps: new Set(),
    })
  }

  for (const node of byId.values()) {
    for (const id of new Set(node.task.prerequisiteIds.toSorted())) {
      const prerequisite = byId.get(id)
      if (prerequisite === undefined || prerequisite === node) continue
      node.prerequisites.push(prerequisite)
      prerequisite.dependents.push(node)
    }
  }

  // A dependency takes precedence when the same tasks are linked in both ways.
  for (const node of byId.values()) {
    const source = node.task.sourceTaskId === null ? undefined : byId.get(node.task.sourceTaskId)
    if (source === undefined || source.dependents.includes(node) || reaches(node, source)) continue
    source.dependents.push(node)
    source.followUps.add(node)
    node.prerequisites.push(source)
  }

  return [...byId.values()]
}

const connectedComponents = (nodes: Iterable<TaskNode>) => {
  const components: TaskNode[][] = []
  const isolated: TaskNode[] = []
  const seen = new Set<TaskNode>()
  for (const node of nodes) {
    if (seen.has(node)) continue
    if (node.prerequisites.length === 0 && node.dependents.length === 0) {
      isolated.push(node)
      continue
    }
    const component = [node]
    seen.add(node)
    for (const member of component) {
      for (const neighbor of [...member.prerequisites, ...member.dependents]) {
        if (seen.has(neighbor)) continue
        seen.add(neighbor)
        component.push(neighbor)
      }
    }
    components.push(component)
  }
  return { components, isolated }
}

// Reverse DFS finish order is topological for a DAG. If stored data contains
// a cycle, lay out the back edges in reverse and keep their original arrows.
const rankNodes = (nodes: readonly TaskNode[]) => {
  const seen = new Set<TaskNode>()
  const finished: TaskNode[] = []
  for (const root of nodes) {
    if (seen.has(root)) continue
    seen.add(root)
    const stack = [{ node: root, children: root.dependents.values() }]
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!
      const child = frame.children.next()
      if (child.done) {
        finished.push(frame.node)
        stack.pop()
      } else if (!seen.has(child.value)) {
        seen.add(child.value)
        stack.push({ node: child.value, children: child.value.dependents.values() })
      }
    }
  }

  const ordered = finished.reverse()
  const positions = new Map(ordered.map((node, index) => [node, index]))
  const next = new Map(ordered.map((node) => [node, [] as TaskNode[]]))
  const links: Link[] = []
  for (const from of nodes) {
    for (const to of from.dependents) {
      const reversed = positions.get(from)! > positions.get(to)!
      next.get(reversed ? to : from)!.push(reversed ? from : to)
      links.push({ from, to, reversed, followUp: from.followUps.has(to), segments: [] })
    }
  }

  const incomingCounts = new Map<TaskNode, number>()
  for (const node of ordered) {
    for (const dependent of next.get(node)!) {
      dependent.vertex.rank = Math.max(dependent.vertex.rank, node.vertex.rank + 1)
      incomingCounts.set(dependent, (incomingCounts.get(dependent) ?? 0) + 1)
    }
  }

  // Move tasks toward their dependents where this shortens the total link span.
  // The longest path and all prerequisite ordering constraints stay fixed.
  for (const node of ordered.reverse()) {
    const dependents = next.get(node)!
    if (dependents.length <= (incomingCounts.get(node) ?? 0)) continue
    const firstDependentRank = dependents.reduce((rank, dependent) => Math.min(rank, dependent.vertex.rank), Infinity)
    node.vertex.rank = firstDependentRank - 1
  }

  return links
}

const makeLayers = (nodes: readonly TaskNode[], links: readonly Link[]) => {
  const layers: Vertex[][] = []
  const insert = (entry: Vertex) => {
    const layer = layers[entry.rank] ??= []
    entry.order = layer.length
    layer.push(entry)
  }
  for (const node of nodes) insert(node.vertex)

  // A long link gets a zero-width vertex in every intervening layer, so
  // ordering and spacing account for it just as they do for task cards.
  for (const link of links) {
    let upper = (link.reversed ? link.to : link.from).vertex
    const end = (link.reversed ? link.from : link.to).vertex
    for (let rank = upper.rank + 1; rank <= end.rank; rank++) {
      const lower = rank === end.rank ? end : vertex(rank, 0)
      if (lower !== end) insert(lower)
      const segment = { upper, lower, upperOffset: 0, lowerOffset: 0 }
      upper.outgoing.push(segment)
      lower.incoming.push(segment)
      link.segments.push(segment)
      upper = lower
    }
  }
  return layers
}

const neighborOrders = (entry: Vertex, incoming: boolean) => (
  incoming ? entry.incoming.map(({ upper }) => upper.order) : entry.outgoing.map(({ lower }) => lower.order)
).sort((a, b) => a - b)

const medianOrder = (orders: readonly number[], fallback: number) => {
  if (orders.length === 0) return fallback
  return (orders[Math.floor((orders.length - 1) / 2)]! + orders[Math.floor(orders.length / 2)]!) / 2
}

// Crossing count equals the number of inversions between adjacent layers.
// The Fenwick tree counts earlier targets to the right of each current target.
const countCrossings = (layers: readonly Vertex[][]) => {
  let crossings = 0
  for (let rank = 1; rank < layers.length; rank++) {
    const counts = new Uint32Array(layers[rank]!.length + 1)
    let placed = 0
    for (const { outgoing } of layers[rank - 1]!) {
      for (const { lower } of outgoing) {
        let atOrLeft = 0
        for (let i = lower.order + 1; i > 0; i -= i & -i) atOrLeft += counts[i]!
        crossings += placed - atOrLeft
      }
      for (const { lower } of outgoing) {
        for (let i = lower.order + 1; i < counts.length; i += i & -i) counts[i] = counts[i]! + 1
        placed++
      }
    }
  }
  return crossings
}

const crossingChange = (left: readonly number[], right: readonly number[]) => {
  let change = 0
  let less = 0
  let atMost = 0
  for (const order of left) {
    while (less < right.length && right[less]! < order) less++
    atMost = Math.max(atMost, less)
    while (atMost < right.length && right[atMost] === order) atMost++
    // Equal target positions share an endpoint and do not count as crossings.
    change += right.length - atMost - less
  }
  return change
}

const transpose = (layer: Vertex[]) => {
  const orders = new Map(layer.map((entry) => [
    entry, { incoming: neighborOrders(entry, true), outgoing: neighborOrders(entry, false) },
  ]))
  for (let i = 0; i + 1 < layer.length; i++) {
    const left = layer[i]!
    const right = layer[i + 1]!
    const a = orders.get(left)!
    const b = orders.get(right)!
    if (crossingChange(a.incoming, b.incoming) + crossingChange(a.outgoing, b.outgoing) < 0) {
      layer[i] = right
      layer[i + 1] = left
      right.order = i
      left.order = i + 1
    }
  }
}

// Median sweeps followed by adjacent swaps, keeping the best measured order.
const reduceCrossings = (layers: Vertex[][]) => {
  let bestCount = countCrossings(layers)
  let best = layers.map((layer) => [...layer])
  const reverse = layers.toReversed()
  for (let pass = 0; pass < 12 && bestCount > 0; pass++) {
    const forward = pass % 2 === 0
    const sweep = forward ? layers : reverse
    for (const layer of sweep.slice(1)) {
      const scores = new Map(layer.map((entry) => [entry, medianOrder(neighborOrders(entry, forward), entry.order)]))
      layer.sort((a, b) => scores.get(a)! - scores.get(b)! || a.order - b.order)
      layer.forEach((entry, index) => { entry.order = index })
    }
    for (const layer of sweep) transpose(layer)

    const crossings = countCrossings(layers)
    if (crossings < bestCount) {
      bestCount = crossings
      best = layers.map((layer) => [...layer])
    }
  }
  for (const layer of best) layer.forEach((entry, index) => { entry.order = index })
  return best
}

const layerOffsets = (layer: readonly Vertex[]) => {
  let offset = 0
  return layer.map((entry, index) => {
    if (index > 0) {
      const previous = layer[index - 1]!
      const gap = entry.width > 0 && previous.width > 0 ? nodeGap : edgeGap
      offset += (entry.width + previous.width) / 2 + gap
    }
    return offset
  })
}

const assignCoordinates = (layers: Vertex[][]) => {
  const rows = layers.map((layer) => {
    const offsets = layerOffsets(layer)
    const midpoint = offsets[offsets.length - 1]! / 2
    layer.forEach((entry, index) => { entry.x = offsets[index]! - midpoint })
    return { layer, offsets, midpoint }
  })
  const reverse = rows.toReversed()

  // Project each layer's preferred positions onto its minimum-spacing
  // constraints using weighted isotonic regression (pool adjacent violators).
  // Alternating sweeps align neighbors. Extra weight straightens long links.
  for (let pass = 0; pass < 24; pass++) {
    let largestMove = 0
    for (const { layer, offsets, midpoint } of pass % 2 === 0 ? rows : reverse) {
      const blocks: { end: number; weight: number; sum: number }[] = []
      for (const [index, entry] of layer.entries()) {
        let weight = 0.08
        let sum = -midpoint * weight
        const offset = offsets[index]!
        for (const { upper, lower } of [...entry.incoming, ...entry.outgoing]) {
          const neighbor = upper === entry ? lower : upper
          const strength = entry.width === 0 && neighbor.width === 0 ? 4 : 1
          weight += strength
          sum += (neighbor.x - offset) * strength
        }
        const block = { end: index + 1, weight, sum }
        while (blocks.length > 0) {
          const previous = blocks[blocks.length - 1]!
          if (previous.sum / previous.weight <= block.sum / block.weight) break
          blocks.pop()
          block.sum += previous.sum
          block.weight += previous.weight
        }
        blocks.push(block)
      }
      let index = 0
      for (const { end, weight, sum } of blocks) {
        for (; index < end; index++) {
          const entry = layer[index]!
          const x = offsets[index]! + sum / weight
          largestMove = Math.max(largestMove, Math.abs(x - entry.x))
          entry.x = x
        }
      }
    }
    if (largestMove < 0.1) break
  }
}

const assignPorts = (entry: Vertex) => {
  const incoming = entry.incoming.toSorted((a, b) => a.upper.order - b.upper.order)
  const outgoing = entry.outgoing.toSorted((a, b) => a.lower.order - b.lower.order)
  const offset = (index: number, count: number) =>
    Math.round((index - (count - 1) / 2) * Math.min(10, (nodeWidth - 28) / Math.max(1, count - 1)))
  incoming.forEach((segment, index) => { segment.lowerOffset = offset(index, incoming.length) })
  outgoing.forEach((segment, index) => { segment.upperOffset = offset(index, outgoing.length) })
}

const rowY = (rank: number) => graphMargin + rank * (nodeHeight + rowGap)

const edgePath = ({ from, to, reversed, followUp, segments }: Link) => {
  const arrowGap = 4
  const first = segments[0]!
  const last = segments[segments.length - 1]!
  const startX = first.upper.x + first.upperOffset
  const endX = last.lower.x + last.lowerOffset
  const startY = rowY(first.upper.rank) + nodeHeight + (reversed ? arrowGap : 0)
  const endY = rowY(last.lower.rank) - (reversed ? 0 : arrowGap)
  const path = [`M ${startX} ${startY}`]
  let left = startX
  let right = startX
  for (const segment of segments) {
    const { upper, lower, upperOffset, lowerOffset } = segment
    const x1 = upper.x + upperOffset
    const x2 = lower.x + lowerOffset
    left = Math.min(left, x1, x2)
    right = Math.max(right, x1, x2)
    const y1 = segment === first ? startY : rowY(upper.rank) + nodeHeight
    const y2 = segment === last ? endY : rowY(lower.rank)
    if (segment !== first) path.push(`V ${y1}`)
    if (x1 === x2) {
      path.push(`V ${y2}`)
    } else {
      const control = Math.round((y2 - y1) * 0.45)
      path.push(`C ${x1} ${y1 + control}, ${x2} ${y2 - control}, ${x2} ${y2}`)
    }
  }
  const arrowX = reversed ? startX : endX
  const arrowY = reversed ? startY : endY
  const tailY = arrowY + (reversed ? 7 : -7)
  path.push(`M ${arrowX - 4} ${tailY} L ${arrowX} ${arrowY} L ${arrowX + 4} ${tailY}`)
  return { from: from.task.id, to: to.task.id, followUp, path: path.join(" "), left, right }
}

const card = ({ task, waiting }: TaskNode, rank: number, x: number, y: number) => ({
  task, waiting, rank, x, y,
})

const computeLayout = (tasks: readonly Task[]) => {
  const taskNodesByCreation = taskNodes(tasks)
  const roots = taskNodesByCreation.filter(({ task, prerequisites }) =>
    task.prerequisiteIds.length === 0 && prerequisites.length === 0).map(({ task }) => task)
  const { components, isolated } = connectedComponents(taskNodesByCreation)
  const nodes: ReturnType<typeof card>[] = []
  const edges: ReturnType<typeof edgePath>[] = []
  let bottom = 0
  let right = 0

  for (const component of components) {
    const links = rankNodes(component)
    const layers = reduceCrossings(makeLayers(component, links))
    assignCoordinates(layers)

    let left = Infinity
    for (const layer of layers) {
      for (const entry of layer) left = Math.min(left, Math.round(entry.x) - entry.width / 2)
    }

    const offset = (right === 0 ? graphMargin : right + componentGap) - left
    for (const layer of layers) {
      for (const entry of layer) {
        entry.x = Math.round(entry.x) + offset
        right = Math.max(right, entry.x + entry.width / 2)
        if (entry.width > 0) assignPorts(entry)
      }
    }

    bottom = Math.max(bottom, rowY(layers.length - 1) + nodeHeight)
    component.sort((a, b) => a.vertex.rank - b.vertex.rank || a.vertex.order - b.vertex.order)
    for (const node of component) {
      const { rank, x } = node.vertex
      nodes.push(card(node, rank, x - nodeWidth / 2, rowY(rank)))
    }
    for (const link of links) edges.push(edgePath(link))
  }

  if (isolated.length > 0) {
    const columns = Math.min(isolated.length, 4, Math.max(2, Math.round(Math.sqrt(isolated.length))))
    const left = right === 0 ? graphMargin : right + componentGap
    for (const [index, node] of isolated.entries()) {
      const rank = Math.floor(index / columns)
      const x = left + (index % columns) * (nodeWidth + nodeGap)
      const y = graphMargin + rank * (nodeHeight + nodeGap)
      nodes.push(card(node, rank, x, y))
      right = Math.max(right, x + nodeWidth)
      bottom = Math.max(bottom, y + nodeHeight)
    }
  }

  return { nodes, edges, roots, width: right > 0 ? right + graphMargin : 0, height: bottom > 0 ? bottom + graphMargin : 0 }
}

// Keep card and edge positions consistent across the overview and filtered trees.
const layouts = new WeakMap<readonly Task[], ReturnType<typeof computeLayout>>()

export const layoutGraph = (tasks: readonly Task[]) => {
  const cached = layouts.get(tasks)
  if (cached) return cached
  const layout = computeLayout(tasks)
  layouts.set(tasks, layout)
  return layout
}

export const graphRootForTask = (layout: ReturnType<typeof layoutGraph>, taskId: string, preferredRootId: string | null) => {
  const incoming = Map.groupBy(layout.edges, (edge) => edge.to)
  const ancestors = new Set([taskId])
  for (const id of ancestors) {
    for (const { from } of incoming.get(id) ?? []) ancestors.add(from)
  }
  const roots = layout.roots.filter(({ id }) => ancestors.has(id))
  return roots.find(({ id }) => id === preferredRootId)?.id ?? roots[0]?.id ?? null
}

export const graphTree = (layout: ReturnType<typeof layoutGraph>, rootId: string) => {
  const root = layout.nodes.find(({ task }) => task.id === rootId)
  if (root === undefined || !layout.roots.some(({ id }) => id === rootId)) return null

  const outgoing = Map.groupBy(layout.edges, (edge) => edge.from)
  const taskIds = new Set([rootId])
  for (const id of taskIds) {
    for (const { to } of outgoing.get(id) ?? []) taskIds.add(to)
  }
  const nodes = layout.nodes.filter(({ task }) => taskIds.has(task.id))
  const edges = layout.edges.filter(({ from, to }) => taskIds.has(from) && taskIds.has(to))
  let left = root.x
  let top = root.y
  let right = root.x + nodeWidth
  let bottom = root.y + nodeHeight
  for (const { x, y } of nodes) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + nodeWidth)
    bottom = Math.max(bottom, y + nodeHeight)
  }
  for (const edge of edges) {
    left = Math.min(left, edge.left)
    right = Math.max(right, edge.right)
  }

  const bounds = {
    x: left - graphMargin, y: top - graphMargin,
    width: right - left + 2 * graphMargin, height: bottom - top + 2 * graphMargin,
  }
  return { nodes, edges, taskIds, bounds }
}
