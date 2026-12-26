import bcrypt from 'bcryptjs'
import type { RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import type { Role, User } from '../../shared/types.ts'
import type { Config } from './config.ts'
import type { Queryable } from './db.ts'

export class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

declare global {
  namespace Express { interface Request { user?: User } }
}

const COST = 10
const DUMMY_HASH = bcrypt.hashSync('no such account', COST)

export async function createUser(q: Queryable, input: { email: string; password: string; name: string }, role: Role = 'fan'): Promise<User | null> {
  const [row] = await q.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [input.email, await bcrypt.hash(input.password, COST), input.name, role],
  )
  return row ?? null
}

export async function checkLogin(q: Queryable, email: string, password: string): Promise<User | null> {
  const [row] = await q.query('SELECT * FROM users WHERE email = $1', [email])
  // Compare against something either way, so timing does not reveal which emails exist.
  const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH)
  return row && ok ? { id: row.id, email: row.email, name: row.name, role: row.role } : null
}

export const signToken = (config: Config, user: User) =>
  jwt.sign({ sub: user.id }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn as any })

/** The token only identifies the user; the role is read from the database on every request. */
export function requireUser(q: Queryable, config: Config): RequestHandler {
  return async (req, _res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
    let id: string
    try {
      id = (jwt.verify(token ?? '', config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload).sub!
    } catch {
      throw new HttpError(401, 'unauthorized', 'Sign in to do that')
    }
    const [user] = await q.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id])
    if (!user) throw new HttpError(401, 'unauthorized', 'Sign in to do that')
    req.user = user
    next()
  }
}

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'forbidden', 'Only admins can do that')
  next()
}

export async function seedAccounts(q: Queryable, config: Config) {
  if (config.admin) {
    await createUser(q, { ...config.admin, name: 'Match Admin' }, 'admin')
    // An existing fan account with this email is promoted, so ADMIN_EMAIL always names an admin.
    await q.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [config.admin.email])
  }
  if (config.fan) await createUser(q, { ...config.fan, name: 'Demo Fan' })
}
