import { expect, test } from "bun:test"

import { acceptsRequest, listenOnInterface, listenerUrls } from "./lan-server"

test("startup URLs use the selected IP addresses and omit the default HTTP port", () => {
  expect(listenerUrls(["127.0.0.1", "10.8.0.2"], 80)).toEqual(["http://127.0.0.1/", "http://10.8.0.2/"])
  expect(listenerUrls(["0.0.0.0"], 3000)).not.toContain("http://0.0.0.0:3000/")
})

test("each connection uses its destination address and port, including wildcard listeners", () => {
  const ip = "10.8.0.2"
  const host = ip + ":3000"
  const origin = "http://" + host
  expect(acceptsRequest(ip, 3000, "GET", { host })).toBeTrue()
  expect(acceptsRequest(ip, 80, "HEAD", { host: ip })).toBeTrue()
  expect(acceptsRequest(ip, 3000, "POST", { host, origin, "sec-fetch-site": "same-origin" })).toBeTrue()
  expect(acceptsRequest(ip, 3000, "POST", { host })).toBeFalse()
  expect(acceptsRequest(ip, 3000, "GET", { host, "sec-fetch-site": "cross-site" })).toBeFalse()
  expect(acceptsRequest("127.0.0.1", 3000, "GET", { host: "localhost:3000" })).toBeTrue()
  for (const other of ["localhost:3000", "10.8.0.2:5173", "10.8.0.3:3000", "example.org"]) {
    expect(acceptsRequest(ip, 3000, "GET", { host: other, "x-forwarded-host": host })).toBeFalse()
    expect(acceptsRequest(ip, 3000, "POST", { host, origin: "http://" + other })).toBeFalse()
  }
})

test("wildcard HTTP listener forwards same-origin requests to a separate loopback port", async () => {
  const api = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    return Response.json([request.headers.get("host"), request.headers.get("origin"), await request.text()])
  } })
  const listener = await listenOnInterface("0.0.0.0", 0, api.port!)
  try {
    const address = listener.address()
    if (!address || typeof address === "string") throw Error("Expected a TCP address")
    expect(address.address).toBe("0.0.0.0")
    const origin = "http://127.0.0.1:" + address.port
    const local = "127.0.0.1:" + api.port
    expect(await (await fetch(origin)).json()).toEqual([local, null, ""])
    const post = (from: string) => fetch(origin, { method: "POST", headers: { origin: from }, body: "test" })
    expect((await post("http://example.org")).status).toBe(403)
    expect(await (await post(origin)).json()).toEqual([local, "http://" + local, "test"])
  } finally {
    listener.close()
    await api.stop(true)
  }
})
