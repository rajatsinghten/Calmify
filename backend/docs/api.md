# API compatibility and versioning

Calmify keeps the existing API contract at `/api/*`. Version `1` is available at
`/api/v1/*` and is an exact compatibility alias: the same handler, validation,
authentication, rate limits, and response shape serve both paths.

For example, both `GET /api/health` and `GET /api/v1/health` return the API
readiness response. The server includes `API-Version: 1` and `X-Request-Id` on
API responses. Clients should retain the request ID when reporting an error.

## Route groups

The API is organized by domain and remains accessible through both prefixes:

| Domain | Legacy and versioned paths |
| --- | --- |
| Identity and sessions | `/api/auth/*`, `/api/v1/auth/*` |
| Care | `/api/sessions/*`, `/api/assessment/*`, `/api/questionnaires/*`, `/api/responses/*`, `/api/results/*`, `/api/notes/*` and their `/api/v1` aliases |
| Safety | `/api/crisis/*`, `/api/urgent/*` and their `/api/v1` aliases |
| Messaging | `/api/messages/*`, `/api/v1/messages/*` |
| AI assistant | `/api/ai/*`, `/api/chatbot/*` and their `/api/v1` aliases |
| Knowledge membership and review | `/api/knowledge/*`, `/api/v1/knowledge/*` |
| Health | `/api/health`, `/api/v1/health`; process liveness remains `/health` |

New breaking changes must be introduced under a new major version prefix. Do
not remove or silently repurpose an existing `/api/v1` endpoint.

## Runtime behavior

API requests share the global rate limit. AI routes have an additional,
stricter limit. A database-readiness failure returns HTTP 503 for API traffic;
the liveness endpoint remains available for the process supervisor.

The initial API reference is the route implementation in `backend/routes/`.
As endpoints are extracted into services, their OpenAPI definitions should be
published from the gateway while preserving the paths documented above.
