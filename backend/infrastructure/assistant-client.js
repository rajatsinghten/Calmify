const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TEXT_LENGTH = 20_000;

class AssistantRemoteError extends Error {
  constructor(message, { cause, status } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AssistantRemoteError';
    this.status = status;
  }
}

function asPlainJson(value, field) {
  const plain = value && typeof value.toObject === 'function' ? value.toObject() : value;
  try {
    return JSON.parse(JSON.stringify(plain));
  } catch (error) {
    throw new TypeError(`${field} must be JSON serializable`);
  }
}

function validateRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Assistant request must be an object');
  }
  const { message, session, user } = value;
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw new TypeError('Assistant request.message must be an object');
  }
  const text = message.message ?? message.content?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH) {
    throw new TypeError(`Assistant request message must be a non-empty string up to ${MAX_TEXT_LENGTH} characters`);
  }
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('Assistant request.session must be an object');
  }
  if (!user || typeof user !== 'object' || Array.isArray(user)) {
    throw new TypeError('Assistant request.user must be an object');
  }
  return { message, session, user };
}

function idValue(value) {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value.toString === 'function') {
    const stringValue = value.toString();
    if (stringValue && stringValue !== '[object Object]') return stringValue;
  }
  return undefined;
}

function toTransportRequest(message, session, user) {
  const text = message?.message ?? message?.content?.text;
  const tenantId = typeof session?.tenantId === 'string' && session.tenantId.trim()
    ? session.tenantId.trim()
    : (typeof user?.tenantId === 'string' && user.tenantId.trim() ? user.tenantId.trim() : undefined);
  const userId = idValue(user?._id ?? user?.id);
  const request = {
    message: { message: text },
    session: {
      _id: idValue(session?._id ?? session?.id),
      ...(tenantId ? { tenantId } : {}),
    },
    user: {
      ...(userId ? { _id: userId } : {}),
      role: typeof user?.role === 'string' ? user.role : undefined,
      anonymousId: Boolean(user?.anonymousId),
    },
  };
  return validateRequest(request);
}

function validateResponse(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !value.content || typeof value.content !== 'object' || Array.isArray(value.content)) {
    throw new AssistantRemoteError('Assistant service returned an invalid response');
  }
  const text = value.content.text;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH) {
    throw new AssistantRemoteError('Assistant service returned invalid response content');
  }
  if (value.metadata !== undefined) asPlainJson(value.metadata, 'Assistant response metadata');
  return value.metadata === undefined ? { content: { text } } : { content: { text }, metadata: value.metadata };
}

function resolveConfig(env) {
  const baseUrl = env.ASSISTANT_REALTIME_URL;
  const token = env.ASSISTANT_INTERNAL_TOKEN;
  // Assistant receivers need the token but no outbound URL. In that role the
  // caller remains local, while createInternalAssistantRouter authenticates it.
  if (!baseUrl) return null;
  if (!token) throw new Error('ASSISTANT_INTERNAL_TOKEN is required with ASSISTANT_REALTIME_URL');
  const url = new URL('/internal/v1/realtime-response', baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('ASSISTANT_REALTIME_URL must be an HTTP(S) origin without credentials');
  }
  const timeoutMs = Number(env.ASSISTANT_REQUEST_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new Error('ASSISTANT_REQUEST_TIMEOUT_MS must be an integer between 100 and 60000');
  }
  return { url: url.toString(), token, timeoutMs };
}

function createAssistantClient({ env = process.env, localGenerator, fetchImpl = globalThis.fetch } = {}) {
  if (typeof localGenerator !== 'function') throw new TypeError('localGenerator must be a function');
  const config = resolveConfig(env);
  if (config && typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required for assistant transport');

  return Object.freeze({
    isRemote: Boolean(config),
    async generate(message, session, user) {
      if (!config) return localGenerator(message, session, user);

      const request = toTransportRequest(message, session, user);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
      try {
        const response = await fetchImpl(config.url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.token}`,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify(request),
          signal: controller.signal,
          redirect: 'error',
        });
        let payload;
        try {
          payload = await response.json();
        } catch (error) {
          throw new AssistantRemoteError('Assistant service returned invalid JSON', { cause: error, status: response.status });
        }
        if (!response.ok) {
          throw new AssistantRemoteError('Assistant service request failed', { status: response.status });
        }
        return validateResponse(payload);
      } catch (error) {
        if (error instanceof AssistantRemoteError) throw error;
        const message = error.name === 'AbortError' ? 'Assistant service request timed out' : 'Assistant service request failed';
        throw new AssistantRemoteError(message, { cause: error });
      } finally {
        clearTimeout(timeout);
      }
    },
  });
}

module.exports = {
  AssistantRemoteError,
  createAssistantClient,
  resolveConfig,
  toTransportRequest,
  validateRequest,
  validateResponse,
};
