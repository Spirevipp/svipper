import { expect, test } from "bun:test"

import type { Task } from "../api"
import { layoutGraph, nodeHeight, nodeWidth } from "./graph"

const tasks = (rows: readonly (readonly [string, ...string[]])[]): Task[] =>
  rows.map(([id, ...prerequisiteIds], createdAt) => ({
    id, prerequisiteIds, createdAt, updatedAt: createdAt, revision: 1,
    title: id, description: "", status: "todo", priority: "normal", tags: [],
  }))

test("uncrosses parallel branches even when their tasks arrived in opposite orders", () => {
  const graph = layoutGraph(tasks([
    ["start"], ["a", "start"], ["b", "start"], ["c", "start"],
    ["3", "c"], ["2", "b"], ["1", "a"], ["finish", "1", "2", "3"],
  ]))
  const order = (column: number) => graph.nodes.filter((node) => node.column === column).map(({ task }) => task.id)
  const mates: Record<string, string> = { a: "1", b: "2", c: "3" }

  expect(order(2)).toEqual(order(1).map((id) => mates[id]!))
  expect(graph.edges).toHaveLength(9)
  const positions = new Map(graph.nodes.map((node) => [node.task.id, node]))
  expect(positions.get("start")!.y).toBe(positions.get("b")!.y)
  expect(positions.get("finish")!.y).toBe(positions.get("b")!.y)
})

test("routes dependencies through clear space in every skipped column", () => {
  const graph = layoutGraph(tasks([
    ["start"], ["middle", "start"], ["end", "middle"], ["finish", "start", "end"],
  ]))
  const shortcut = graph.edges.find(({ from, to }) => from === "start" && to === "finish")!
  const horizontalEnds = new Map<number, number>()
  let y = 0
  const route = shortcut.path.split(" M ")[0]!
  for (const [, command, values] of route.matchAll(/([MCH]) ([0-9., -]+)/g)) {
    const coordinates = values!.trim().split(/[ ,]+/).map(Number)
    if (command === "H") {
      horizontalEnds.set(coordinates[0]!, y)
    } else {
      y = coordinates.at(-1)!
    }
  }

  for (const id of ["middle", "end"]) {
    const card = graph.nodes.find(({ task }) => task.id === id)!
    const edgeY = horizontalEnds.get(card.x + nodeWidth)!
    expect(edgeY).toBeDefined()
    expect(edgeY < card.y || edgeY > card.y + nodeHeight).toBe(true)
  }
})

test("keeps components separate and stabilizes layout independently of API order", () => {
  const input = tasks([
    ["start"], ["finish", "start"], ["b"], ["c", "b"], ["loose 1"], ["loose 2"], ["loose 3"],
  ])
  const layout = layoutGraph(input)
  expect(layoutGraph(input.toReversed())).toEqual(layout)
  const [start, finish, b, c, loose1, loose2, loose3] = layout.nodes

  expect(start!.y).toBe(finish!.y)
  expect(b!.y).toBe(c!.y)
  expect(b!.y).toBeGreaterThan(start!.y + nodeHeight)
  expect(loose1!.y).toBeGreaterThan(b!.y + nodeHeight)
  expect(loose1!.y).toBe(loose2!.y)
  expect(loose3!.y).toBeGreaterThan(loose1!.y)
  expect(layout.edges.map(({ from, to }) => [from, to])).toEqual([["start", "finish"], ["b", "c"]])
})

test("preserves the direction of a feedback edge and handles missing references", () => {
  const graph = layoutGraph(tasks([["a", "c"], ["b", "a"], ["c", "b"], ["orphan", "missing"]]))
  const a = graph.nodes.find(({ task }) => task.id === "a")!
  const reverse = graph.edges.find(({ from, to }) => from === "c" && to === "a")!
  const arrowTip = a.x + nodeWidth + 4

  expect(graph.edges).toHaveLength(3)
  expect(reverse.path.startsWith(`M ${arrowTip} `)).toBe(true)
  expect(reverse.path.split(" M ").at(-1)).toContain(` L ${arrowTip} `)
  expect(graph.nodes.find(({ task }) => task.id === "orphan")?.waiting).toBe(true)
})
