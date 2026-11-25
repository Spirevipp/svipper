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

test("keeps components separate and stabilizes layout independently of API order", () => {
  const input = tasks([
    ["start"], ["finish", "start"], ["b"], ["c", "b"], ["loose 1"], ["loose 2"], ["loose 3"],
  ])
  const layout = layoutGraph(input)
  expect(layoutGraph(input.toReversed())).toEqual(layout)
  const [start, finish, b, c, loose1, loose2, loose3] = layout.nodes

  expect(start!.x).toBe(finish!.x)
  expect(b!.x).toBe(c!.x)
  expect(b!.y).toBeGreaterThan(finish!.y + nodeHeight)
  expect(loose1!.y).toBeGreaterThan(c!.y + nodeHeight)
  expect(loose1!.y).toBe(loose2!.y)
  expect(loose3!.y).toBeGreaterThan(loose1!.y)
  expect(layout.edges.map(({ from, to }) => [from, to])).toEqual([["start", "finish"], ["b", "c"]])

  const centerX = finish!.x + nodeWidth / 2
  const arrowTip = finish!.y - 4
  expect(layout.edges[0]!.path).toBe(
    `M ${centerX} ${start!.y + nodeHeight} V ${arrowTip} M ${centerX - 4} ${arrowTip - 7} L ${centerX} ${arrowTip} L ${centerX + 4} ${arrowTip - 7}`,
  )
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
