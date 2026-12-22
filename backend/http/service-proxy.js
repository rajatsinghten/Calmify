const httpProxy = require('http-proxy');

function createServiceProxy(env) {
  const endpoints = [
    ['/api/auth', env.IDENTITY_SERVICE_URL],
    ['/api/messages', env.MESSAGING_SERVICE_URL],
    ['/api/crisis', env.SAFETY_SERVICE_URL],
    ['/api/urgent', env.SAFETY_SERVICE_URL],
    ['/api/ai', env.ASSISTANT_SERVICE_URL],
    ['/api/knowledge', env.ASSISTANT_SERVICE_URL],
    ['/api/chatbot', env.ASSISTANT_SERVICE_URL],
    ['/socket.io', env.MESSAGING_SERVICE_URL]
  ].filter(([, target]) => target).map(([prefix, target]) => {
    const url = new URL(target);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Service URLs must be HTTP origins');
    }
    return [prefix, url.origin];
  });

  const proxy = httpProxy.createProxyServer({ changeOrigin: true, proxyTimeout: 45_000 });
  const targetFor = path => endpoints.find(([prefix]) => path === prefix || path.startsWith(prefix + '/'))?.[1];

  function forwardAddress(req) {
    req.headers['x-forwarded-for'] = req.ip || req.socket.remoteAddress;
    req.headers['x-request-id'] = req.requestId;
  }
  function unavailable(_error, _req, response) {
    if (!response || response.destroyed) return;
    if (typeof response.writeHead !== 'function') {
      response.destroy();
      return;
    }
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(503, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: 'Service temporarily unavailable' }));
  }

  return {
    proxiesSockets: Boolean(env.MESSAGING_SERVICE_URL),
    middleware(req, res, next) {
      const target = targetFor(req.path.toLowerCase());
      if (!target) return next();
      forwardAddress(req);
      proxy.web(req, res, { target }, unavailable);
    },
    attach(server) {
      if (!env.MESSAGING_SERVICE_URL) return;
      server.on('upgrade', (req, socket, head) => {
        if (!req.url.startsWith('/socket.io/')) return;
        delete req.headers['x-forwarded-for'];
        proxy.ws(req, socket, head, { target: targetFor('/socket.io') }, unavailable);
      });
    }
  };
}

module.exports = { createServiceProxy };
