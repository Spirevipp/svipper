import { once } from "node:events"
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http"
import { networkInterfaces } from "node:os"
import type { ViteDevServer } from "vite"

const authority = (address: string, port: number) => port === 80 ? address : `${address}:${port}`

// Enumerate addresses only for the startup message. A wildcard listener also
// accepts connections on interfaces that come up later.
export function listenerUrls(addresses: readonly string[], port: number) {
  const ips = addresses.includes("0.0.0.0")
    ? Object.values(networkInterfaces()).flatMap(entries => entries?.filter(ip => ip.family === "IPv4").map(ip => ip.address) ?? [])
    : addresses
  return [...new Set(ips)].map(ip => `http://${authority(ip, port)}/`)
}

// On a wildcard socket the destination IP may change with every connection.
// Validate the browser's authority against the socket, never forwarded headers.
export function acceptsRequest(
  address: string | undefined, port: number | undefined, method: string | undefined, headers: IncomingMessage["headers"],
) {
  const { host, origin } = headers
  const site = headers["sec-fetch-site"]
  if (!address || !port) return false
  const localhost = address === "127.0.0.1" && host === authority("localhost", port)
  if (!localhost && host !== authority(address, port)) return false
  return (origin === `http://${host}` || (origin === undefined && (method === "GET" || method === "HEAD")))
    && (site === undefined || site === "same-origin" || site === "none")
}

// Stream the built UI and API through the existing server so all listeners
// share one router, database and worker queue.
function forward(req: IncomingMessage, res: ServerResponse, port: number) {
  const upstream = request({
    hostname: "127.0.0.1", port, method: req.method, path: req.url, headers: req.headers,
  }, response => {
    res.writeHead(response.statusCode ?? 502, response.headers)
    response.on("error", () => res.destroy())
    response.pipe(res)
  })
  upstream.on("error", () => {
    if (res.headersSent) res.destroy()
    else res.writeHead(502).end()
  })
  res.on("close", () => upstream.destroy())
  req.pipe(upstream)
}

export async function listenOnInterface(address: string, port: number, apiPort: number, vite?: ViteDevServer) {
  const accepts = (req: IncomingMessage) =>
    req.url?.startsWith("/") && acceptsRequest(req.socket.localAddress, req.socket.localPort, req.method, req.headers)
  const server = createServer((req, res) => {
    if (!accepts(req)) {
      res.writeHead(403).end("Invalid host or origin.")
      return
    }
    // Normalize only after validation. The internal API remains loopback-only.
    req.headers.host = authority("127.0.0.1", apiPort)
    if (req.headers.origin) req.headers.origin = `http://${req.headers.host}`
    if (vite) vite.middlewares(req, res)
    else forward(req, res, apiPort)
  })
  if (vite) server.on("upgrade", (req, socket, head) => {
    if (!req.headers.origin || !accepts(req) || !vite.httpServer?.emit("upgrade", req, socket, head)) socket.destroy()
  })
  const listening = once(server, "listening")
  server.listen(port, address)
  await listening
  return server
}
