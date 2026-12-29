/**
 * Runs during "npm run build". Creating a database from nothing briefly needs about 600 MB of memory, more than
 * small servers have. Saving an empty one here lets the app load it instead, with less than half of that.
 */
const fs = require('fs/promises');
const { SNAPSHOT } = require('./db');

async function main() {
  const { PGlite } = require('@electric-sql/pglite');
  const pg = await PGlite.create();
  const file = await pg.dumpDataDir('gzip');
  await fs.writeFile(SNAPSHOT, Buffer.from(await file.arrayBuffer()));
  await pg.close();
  console.log(`Saved an empty database, ${Math.round(file.size / 1048576)} MB`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
