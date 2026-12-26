import type { IncomingMessage, Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { ServerMessage } from '../../shared/types.ts'
import type { Bus } from './bus.ts'
import type { Db } from './db.ts'
import { ballsSince, getMatch } from './repo.ts'

interface Client {
  socket: WebSocket
  matchId: string
  /** Last ball put on this socket. The next one sent is always lastSeq + 1. */
  lastSeq: number
  catchingUp: boolean
  alive: boolean
}

const PAGE = 500
const MAX_BUFFERED = 4 * 1024 * 1024

export class Hub {
  private readonly rooms = new Map<string, Set<Client>>()
  /** Newest ball heard of per match. */
  private readonly newest = new Map<string, number>()
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  private readonly heartbeat: NodeJS.Timeout
  private readonly db: Db

  constructor(server: Server, db: Db, bus: Bus) {
    this.db = db
    server.on('upgrade', (req, socket, head) => {
      if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') {
        socket.end('HTTP/1.1 404 Not Found\r\n\r\n')
        return
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('error', () => ws.terminate())
        this.join(ws, req).catch((err) => {
          console.error('WebSocket join failed:', err)
          ws.close(1011, 'Server error')
        })
      })
    })
    bus.subscribe(({ matchId, message }) => this.broadcast(matchId, message))
    // Proxies drop idle sockets, and dead peers never send a close frame.
    this.heartbeat = setInterval(() => {
      for (const room of this.rooms.values()) for (const c of room) {
        if (!c.alive) { c.socket.terminate(); continue }
        c.alive = false
        c.socket.ping()
      }
    }, 25_000).unref()
  }

  private async join(socket: WebSocket, req: IncomingMessage) {
    const params = new URL(req.url!, 'http://x').searchParams
    const matchId = params.get('matchId') ?? ''
    const sinceRaw = params.get('since')
    const since = sinceRaw === null || sinceRaw === '' ? null : Number(sinceRaw)
    if (since !== null && !(Number.isInteger(since) && since >= 0)) return socket.close(4400, 'since must be a whole number, 0 or more')

    // Join the room before reading the database, so no ball falls between the two.
    const client: Client = { socket, matchId, lastSeq: 0, catchingUp: true, alive: true }
    const room = this.rooms.get(matchId) ?? new Set()
    this.rooms.set(matchId, room.add(client))
    socket.on('pong', () => { client.alive = true })
    socket.on('close', () => {
      room.delete(client)
      if (room.size === 0 && this.rooms.get(matchId) === room) this.rooms.delete(matchId)
    })

    const match = await getMatch(this.db, matchId)
    if (!match) return socket.close(4404, 'Match not found')
    // Without `since` the client only wants what comes next.
    client.lastSeq = Math.min(since ?? match.lastSeq, match.lastSeq)
    this.noteNewest(matchId, match.lastSeq)
    this.send(client, JSON.stringify({ type: 'hello', matchId, lastSeq: match.lastSeq } satisfies ServerMessage))
    await this.catchUp(client)
  }

  private noteNewest(matchId: string, seq: number) {
    this.newest.set(matchId, Math.max(seq, this.newest.get(matchId) ?? 0))
  }

  /** Reads missed balls from the database, in order, until the client is level with the live feed. */
  private async catchUp(c: Client) {
    c.catchingUp = true
    while (c.socket.readyState === WebSocket.OPEN && c.lastSeq < (this.newest.get(c.matchId) ?? 0)) {
      const page = await ballsSince(this.db, c.matchId, c.lastSeq, PAGE)
      if (page.length === 0) break
      for (const ball of page) {
        this.send(c, JSON.stringify({ type: 'ball', ...ball } satisfies ServerMessage))
        c.lastSeq = ball.seq
      }
      while (c.socket.bufferedAmount > MAX_BUFFERED / 4 && c.socket.readyState === WebSocket.OPEN) await new Promise((r) => setTimeout(r, 20))
    }
    c.catchingUp = false
  }

  private broadcast(matchId: string, message: ServerMessage) {
    const room = this.rooms.get(matchId)
    if (message.type === 'ball') this.noteNewest(matchId, message.seq)
    if (!room) return
    const raw = JSON.stringify(message)
    for (const c of room) {
      if (message.type !== 'ball') this.send(c, raw)
      else if (c.catchingUp || message.seq <= c.lastSeq) continue // catchUp will read it from the database
      else if (message.seq === c.lastSeq + 1) {
        c.lastSeq = message.seq
        this.send(c, raw)
      } else {
        this.catchUp(c).catch(() => c.socket.close(1011, 'Server error'))
      }
    }
  }

  private send(c: Client, raw: string) {
    if (c.socket.readyState !== WebSocket.OPEN) return
    // A reader this slow would hold memory for everyone; it reconnects with `since` and loses nothing.
    if (c.socket.bufferedAmount > MAX_BUFFERED) return c.socket.terminate()
    c.socket.send(raw)
  }

  close() {
    clearInterval(this.heartbeat)
    for (const c of this.wss.clients) c.terminate()
    this.wss.close()
  }
}
