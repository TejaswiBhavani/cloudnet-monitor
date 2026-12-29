const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { HttpError } = require('./errors');
const logger = require('./logger');

const RANK = { viewer: 1, operator: 2, admin: 3 };
const DEMO_USER = { id: 0, username: 'demo', role: 'operator', demo: true };

class Auth {
  constructor(db, config) {
    this.db = db;
    this.config = config;
  }

  /** Creates the first administrator. Without ADMIN_PASSWORD, a random one is printed once. */
  async initialize() {
    const [{ count }] = await this.db.query('SELECT count(*)::int AS count FROM users');
    if (count) return;
    const password = this.config.adminPassword || crypto.randomBytes(9).toString('base64url');
    await this.createUser({ username: 'admin', password, role: 'admin' });
    if (!this.config.adminPassword) logger.info(`Created the first account. Username: admin  Password: ${password}`);
  }

  async createUser({ username, password, role }) {
    const [user] = await this.db.query(
      'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING RETURNING id, username, role, created_at',
      [username, await bcrypt.hash(password, 10), role],
    );
    if (!user) throw new HttpError(409, 'That username is taken');
    return user;
  }

  issue(user) {
    const { id, username, role, demo = false } = user;
    const token = jwt.sign({ sub: String(id), demo }, this.config.jwtSecret, { algorithm: 'HS256', expiresIn: '12h' });
    return { token, user: { id, username, role, demo } };
  }

  async login(username, password) {
    const [user] = await this.db.query('SELECT * FROM users WHERE username = $1', [username]);
    // Compare against a dummy hash too, so timing does not reveal which usernames exist.
    const matches = await bcrypt.compare(password, user?.password_hash || '$2a$10$CwTycUXWue0Thq9StjUM0uJ8r1VgDkqYkYF5o4l3l3l3l3l3l3l3l');
    if (!user || !matches) throw new HttpError(401, 'Wrong username or password');
    return this.issue(user);
  }

  demo() {
    if (!this.config.demoMode) throw new HttpError(404, 'The demo is turned off');
    return this.issue(DEMO_USER);
  }

  /** Looks the user up again each time, so a deleted account or changed role applies at once. */
  async verify(token) {
    let payload;
    try {
      payload = jwt.verify(token || '', this.config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw new HttpError(401, 'Please sign in');
    }
    if (payload.demo) {
      if (!this.config.demoMode) throw new HttpError(401, 'Please sign in');
      return DEMO_USER;
    }
    const [user] = await this.db.query('SELECT id, username, role FROM users WHERE id = $1::int', [Number(payload.sub)]);
    if (!user) throw new HttpError(401, 'Please sign in');
    return { ...user, demo: false };
  }

  async changePassword(user, current, next) {
    const [row] = await this.db.query('SELECT password_hash FROM users WHERE id = $1::int', [user.id]);
    if (!row || !(await bcrypt.compare(current, row.password_hash))) throw new HttpError(400, 'The current password is wrong');
    await this.db.query('UPDATE users SET password_hash = $2 WHERE id = $1::int', [user.id, await bcrypt.hash(next, 10)]);
  }

  required() {
    return (req, res, next) => {
      const [scheme, token] = (req.get('authorization') || '').split(' ');
      this.verify(scheme === 'Bearer' ? token : null).then((user) => { req.user = user; next(); }, next);
    };
  }
}

/** Lets a request through only for this role or a higher one. */
const atLeast = (role) => (req, res, next) => (
  RANK[req.user.role] >= RANK[role] ? next() : next(new HttpError(403, `Only ${role === 'admin' ? 'an administrator' : 'an operator'} can do this`)));

module.exports = { Auth, atLeast };
