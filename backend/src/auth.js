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

  async initialize() {
    // Every start uses the same secret, so people stay signed in when the server restarts.
    await this.db.query("INSERT INTO settings (key, value) VALUES ('jwt-secret', $1) ON CONFLICT (key) DO NOTHING", [crypto.randomBytes(48).toString('hex')]);
    this.secret = this.config.jwtSecret || (await this.db.query("SELECT value FROM settings WHERE key = 'jwt-secret'"))[0].value;

    if (await this.hasUsers()) return;
    if (!this.config.adminPassword && this.config.allowSetup) {
      logger.info('No account yet. Open the app on this computer to create one.');
      return;
    }
    const password = this.config.adminPassword || crypto.randomBytes(9).toString('base64url');
    await this.createUser({ username: 'admin', password, role: 'admin' });
    if (!this.config.adminPassword) logger.info(`Created the first account. Username: admin  Password: ${password}`);
  }

  async hasUsers() {
    return (await this.db.query('SELECT 1 FROM users LIMIT 1')).length > 0;
  }

  /** Whether this visitor may create the first account: nobody has one yet, and they sit at the computer running the app. */
  async canSetUp(req) {
    const local = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress || '') && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(req.hostname);
    const proxied = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'via'].some((name) => req.headers[name]);
    return Boolean(this.config.allowSetup) && local && !proxied && !(await this.hasUsers());
  }

  async setUp(req, { username, password }) {
    if (!(await this.canSetUp(req))) throw new HttpError(403, 'There is an account already. Sign in with it.');
    const [user] = await this.db.query(
      `INSERT INTO users (username, password_hash, role) SELECT $1::text, $2::text, 'admin'
       WHERE NOT EXISTS (SELECT 1 FROM users) RETURNING id, username, role`,
      [username, await bcrypt.hash(password, 10)],
    );
    if (!user) throw new HttpError(403, 'There is an account already. Sign in with it.');
    return this.issue(user);
  }

  async setPassword(username, password) {
    const rows = await this.db.query('UPDATE users SET password_hash = $2 WHERE username = $1 RETURNING id', [username, await bcrypt.hash(password, 10)]);
    return rows.length > 0;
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
    const token = jwt.sign({ sub: String(id), demo }, this.secret, { algorithm: 'HS256', expiresIn: '12h' });
    return { token, user: { id, username, role, demo } };
  }

  async login(username, password) {
    const [user] = await this.db.query('SELECT * FROM users WHERE username = $1', [username.trim().toLowerCase()]);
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
      payload = jwt.verify(token || '', this.secret, { algorithms: ['HS256'] });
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
