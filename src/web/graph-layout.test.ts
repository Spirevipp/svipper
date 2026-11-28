import { expect, test } from "bun:test"

import type { Task } from "../api"
import { graphRootForTask, graphRoots, graphTree, layoutGraph, nodeHeight, nodeWidth } from "./graph"

const tasks = (rows: readonly (readonly [string, ...string[]])[]): Task[] =>
  rows.map(([id, ...prerequisiteIds], createdAt) => ({
    sourceTaskId: null,
    id, prerequisiteIds, createdAt, updatedAt: createdAt, revision: 1,
    title: id, description: "", status: "todo", priority: "normal", tags: [],
  }))

test("uncrosses parallel branches even when their tasks arrived in opposite orders", () => {
  const graph = layoutGraph(tasks([
    ["start"], ["a", "start"], ["b", "start"], ["c", "start"],
    ["3", "c"], ["2", "b"], ["1", "a"], ["finish", "1", "2", "3"],
  ]))
  const order = (rank: number) => graph.nodes.filter((node) => node.rank === rank).map(({ task }) => task.id)
  const mates: Record<string, string> = { a: "1", b: "2", c: "3" }

  expect(order(2)).toEqual(order(1).map((id) => mates[id]!))
  expect(graph.edges).toHaveLength(9)
  const positions = new Map(graph.nodes.map((node) => [node.task.id, node]))
  expect(positions.get("start")!.x).toBe(positions.get("b")!.x)
  expect(positions.get("finish")!.x).toBe(positions.get("b")!.x)
  for (const { from, to } of graph.edges) {
    expect(positions.get(to)!.y).toBeGreaterThan(positions.get(from)!.y + nodeHeight)
  }
})

test("routes dependencies through clear space in every skipped row", () => {
  const graph = layoutGraph(tasks([
    ["start"], ["middle", "start"], ["end", "middle"], ["finish", "start", "end"],
  ]))
  const shortcut = graph.edges.find(({ from, to }) => from === "start" && to === "finish")!
  const verticalSegments = new Map<number, { x: number; top: number }>()
  let x = 0
  let y = 0
  const route = shortcut.path.split(" M ")[0]!
  for (const [, command, values] of route.matchAll(/([MCV]) ([0-9., -]+)/g)) {
    const coordinates = values!.trim().split(/[ ,]+/).map(Number)
    if (command === "V") {
      const endY = coordinates[0]!
      verticalSegments.set(endY, { x, top: y })
      y = endY
    } else {
      x = coordinates.at(-2)!
      y = coordinates.at(-1)!
    }
  }

  for (const id of ["middle", "end"]) {
    const card = graph.nodes.find(({ task }) => task.id === id)!
    const segment = verticalSegments.get(card.y + nodeHeight)!
    expect(segment.top).toBeLessThanOrEqual(card.y)
    expect(segment.x < card.x || segment.x > card.x + nodeWidth).toBe(true)
  }
})

test("places disconnected trees side by side in stable order", () => {
  const input = tasks([
    ["start"], ["middle", "start"], ["finish", "middle"],
    ["b"], ["c", "b"], ["d", "b"], ["loose 1"], ["loose 2"], ["loose 3"],
  ])
  const layout = layoutGraph(input)
  expect(layoutGraph(input.toReversed())).toEqual(layout)
  const [start, middle, finish, b, c, d, loose1, loose2, loose3] = layout.nodes

  expect(start!.x).toBe(finish!.x)
  expect(b!.y).toBe(start!.y)
  expect(c!.y).toBe(middle!.y)
  expect(Math.min(b!.x, c!.x, d!.x)).toBeGreaterThan(finish!.x + nodeWidth)
  expect(loose1!.x).toBeGreaterThan(Math.max(b!.x, c!.x, d!.x) + nodeWidth)
  expect(loose1!.y).toBe(start!.y)
  expect(loose1!.y).toBe(loose2!.y)
  expect(loose3!.y).toBeGreaterThan(loose1!.y)
  expect(layout.height).toBe(finish!.y + nodeHeight + start!.y)
  expect(layout.width).toBe(loose2!.x + nodeWidth + start!.x)
  expect(layout.edges.map(({ from, to }) => [from, to])).toEqual([
    ["start", "middle"], ["middle", "finish"], ["b", "c"], ["b", "d"],
  ])

  const centerX = c!.x + nodeWidth / 2
  const arrowTip = c!.y - 4
  expect(layout.edges[2]!.path).toEndWith(`L ${centerX} ${arrowTip} L ${centerX + 4} ${arrowTip - 7}`)

  const tree = graphTree(layout, "b")!
  const { bounds } = tree
  expect(bounds).toMatchObject({ y: 0, height: c!.y + nodeHeight + start!.y })
  expect(tree.nodes).toEqual([b!, c!, d!])
  expect(bounds.x).toBeGreaterThan(finish!.x + nodeWidth)
  expect(bounds.x + bounds.width).toBeLessThan(loose1!.x)
})

test("preserves the direction of a feedback edge and handles missing references", () => {
  const graph = layoutGraph(tasks([["a", "c"], ["b", "a"], ["c", "b"], ["orphan", "missing"]]))
  const a = graph.nodes.find(({ task }) => task.id === "a")!
  const reverse = graph.edges.find(({ from, to }) => from === "c" && to === "a")!
  const arrowTip = a.y + nodeHeight + 4

  expect(graph.edges).toHaveLength(3)
  const [start] = reverse.path.split(/ [CV] /)
  const arrow = reverse.path.split(" M ").at(-1)!
  expect(Number(start!.split(" ").at(-1))).toBe(arrowTip)
  expect(Number(arrow.split(" L ")[1]!.split(" ").at(-1))).toBe(arrowTip)
  expect(Number(arrow.split(" ").at(-1))).toBeGreaterThan(arrowTip)
  expect(graph.nodes.find(({ task }) => task.id === "orphan")?.waiting).toBe(true)
})

test("shows only the selected root and its dependents with full prerequisite readiness", () => {
  const input = tasks([
    ["root"], ["other-complete"], ["other-pending"], ["standalone"],
    ["shared", "root", "other-complete"], ["waiting", "root", "other-pending"],
    ["finish", "shared"], ["other-branch", "other-complete"],
  ]).map((task): Task => task.id === "root" || task.id === "other-complete" ? { ...task, status: "done" } : task)

  expect(graphRoots(input.toReversed()).map(({ id }) => id)).toEqual(["root", "other-complete", "other-pending", "standalone"])
  const overview = layoutGraph(input)
  const tree = graphTree(overview, "root")!
  expect(tree.nodes.map(({ task }) => task.id).sort()).toEqual(["finish", "root", "shared", "waiting"])
  expect(tree.edges.map(({ from, to }) => [from, to]).sort()).toEqual([
    ["root", "shared"], ["root", "waiting"], ["shared", "finish"],
  ])
  expect(tree.nodes.find(({ task }) => task.id === "shared")?.waiting).toBe(false)
  expect(tree.nodes.find(({ task }) => task.id === "waiting")?.waiting).toBe(true)

  expect(graphTree(overview, "standalone")?.nodes.map(({ task }) => task.id)).toEqual(["standalone"])
  expect(graphTree(overview, "missing")).toBeNull()

  expect(graphRootForTask(overview, "finish", "standalone")).toBe("root")
  expect(graphRootForTask(overview, "finish", "other-complete")).toBe("other-complete")
  expect(graphRootForTask(overview, "standalone", "root")).toBe("standalone")
  expect(graphRootForTask(overview, "missing", "root")).toBeNull()
})

test("shows follow-up provenance without changing dependency order or readiness", () => {
  const input = tasks([
    ["source", "prerequisite"], ["prerequisite"], ["independent"], ["dependent", "source"],
  ]).map((task): Task => task.id === "source" ? task : { ...task, sourceTaskId: "source" })

  const layout = layoutGraph(input)
  expect(layout.roots.map(({ id }) => id)).toEqual(["prerequisite"])
  expect(layout.edges.map(({ from, to, followUp }) => [from, to, followUp]).sort()).toEqual([
    ["prerequisite", "source", false], ["source", "dependent", false], ["source", "independent", true],
  ])
  expect(graphTree(layout, "prerequisite")?.taskIds).toEqual(new Set(input.map(({ id }) => id)))
  expect(graphRootForTask(layout, "independent", null)).toBe("prerequisite")
  expect(layout.nodes.find(({ task }) => task.id === "independent")?.waiting).toBe(false)
  expect(layout.nodes.find(({ task }) => task.id === "source")?.waiting).toBe(true)
  expect(layout.nodes.find(({ task }) => task.id === "dependent")?.waiting).toBe(true)
})
