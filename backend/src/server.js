const { loadConfig } = require('./config');
const { createServer } = require('./app');
const logger = require('./logger');

async function main() {
  const config = loadConfig();
  const app = await createServer(config);
  app.server.on('error', (error) => {
    logger.error(error);
    process.exit(1);
  });
  app.server.listen(config.port, () => logger.info(`CloudNet Monitor is running at http://localhost:${config.port}`));
  app.monitor.start();

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    logger.info('Shutting down');
    setTimeout(() => process.exit(1), 10000).unref();
    app.close().then(() => process.exit(0), (error) => { logger.error(error); process.exit(1); });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  logger.error(error);
  process.exit(1);
});
