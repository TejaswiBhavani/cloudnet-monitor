/** Sets a new password for someone who forgot theirs: npm run reset-password */
const readline = require('readline/promises');
const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { Auth } = require('./auth');

async function main() {
  const config = loadConfig();
  if (!config.databaseUrl) {
    if (!config.embeddedDataDir) throw new Error('This installation keeps its data in memory. Restart the app to start over.');
    // The built-in database can only be opened by one program at a time.
    const running = await fetch(`http://localhost:${config.port}/health`).then(() => true, () => false);
    if (running) throw new Error('Stop CloudNet Monitor first, then run this again.');
  }
  const db = await openDatabase(config);
  const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const users = await db.query('SELECT username, role FROM users ORDER BY id');
    if (!users.length) throw new Error('There are no accounts yet. Start the app and open it to create one.');
    console.log(`Accounts: ${users.map((u) => `${u.username} (${u.role})`).join(', ')}`);
    const username = (await ask.question('Username: ')).trim().toLowerCase();
    if (!users.some((u) => u.username === username)) throw new Error('There is no account with that name.');
    const password = await ask.question('New password, at least 10 characters: ');
    if (password.length < 10 || password.length > 72) throw new Error('The password must have 10 to 72 characters.');
    await new Auth(db, config).setPassword(username, password);
    console.log('Done. Start the app and sign in with the new password.');
  } finally {
    ask.close();
    await db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
