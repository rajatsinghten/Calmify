// Define allowed origins
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:8080",
  "http://localhost:8081",
  "http://localhost:5173",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:8080",
  "http://127.0.0.1:8081",
  "http://127.0.0.1:5173"
];

// Add origins from environment variable if set (never allow wildcard '*' with credentials)
if (process.env.ALLOWED_ORIGINS) {
  const envOrigins = process.env.ALLOWED_ORIGINS.split(',')
    .map(origin => origin.trim())
    .filter(origin => origin && origin !== '*');
  allowedOrigins.push(...envOrigins);
}

if (process.env.SOCKET_ORIGIN) {
  const envOrigins = process.env.SOCKET_ORIGIN.split(',')
    .map(origin => origin.trim())
    .filter(origin => origin && origin !== '*');
  allowedOrigins.push(...envOrigins);
}

const corsOriginValidator = (origin, callback) => {
  if (!origin) return callback(null, true);
  if (allowedOrigins.includes(origin)) {
    return callback(null, true);
  }
  if (
    ['development', 'test'].includes(process.env.NODE_ENV) &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return callback(null, true);
  }
  return callback(new Error('Not allowed by CORS'));
};

module.exports = { corsOriginValidator };
