const { WebSocketServer, WebSocket } = require('ws');
const logger = require('./logger');

/**
 * Tells signed-in browsers when there is something new; they then fetch it through the API.
 * The token comes in the first message, because addresses end up in server logs.
 */
function createLive(server, auth) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
  wss.on('error', (error) => logger.error(error));

  wss.on('connection', (socket) => {
    socket.ready = false;
    socket.alive = true;
    const deadline = setTimeout(() => { if (!socket.ready) socket.close(4401, 'Sign in first'); }, 5000);
    socket.on('pong', () => { socket.alive = true; });
    socket.on('close', () => clearTimeout(deadline));
    socket.on('error', () => socket.terminate());
    socket.once('message', async (data) => {
      try {
        await auth.verify(JSON.parse(data.toString()).token);
        socket.ready = true;
        socket.send(JSON.stringify({ type: 'ready' }));
      } catch {
        socket.close(4401, 'Sign in first');
      }
    });
  });

  // Drop connections that went away without saying so.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.alive) socket.terminate();
      else { socket.alive = false; socket.ping(); }
    }
  }, 30000);

  return {
    broadcast(message) {
      const data = JSON.stringify(message);
      for (const socket of wss.clients) if (socket.ready && socket.readyState === WebSocket.OPEN) socket.send(data);
    },
    close() {
      clearInterval(heartbeat);
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    },
  };
}

module.exports = { createLive };
