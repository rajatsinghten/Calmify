# Run the backend as separate processes

Run `docker compose up --build` from `backend/` after creating `.env` with distinct JWT secrets. The gateway listens on port 5001. Service containers are reachable only on the private Compose network. Compose starts its own MongoDB by default. Set `COMPOSE_MONGODB_URI` to select a separate development database.

| Process | Owns |
| --- | --- |
| Gateway | Frontend API entry point and the care and administration routes |
| Identity | Registration, session credentials, account login and account profile writes |
| Messaging | Message routes and Socket.IO connections |
| Safety | Crisis and urgent response routes |
| Assistant | Assistant and legacy chatbot HTTP routes |
| Notification worker | Persists delivery attempts in the outbox and publishes crisis events to Messaging through Redis |

The gateway routes the existing URLs and their `/api/v1` equivalents. Socket.IO polling and WebSocket upgrades pass through the gateway to Messaging. Redis shares rate limits and room broadcasts. For multiple Messaging replicas, configure sticky load balancing for polling transports.

Without service URLs, `npm run dev` runs the API and Socket.IO together. To run an individual service without Compose, set `BACKEND_SERVICE` to `identity`, `messaging`, `safety`, or `assistant` and give it a distinct port. The gateway uses the matching `*_SERVICE_URL` values, which must be private HTTP origins. Trust one proxy hop on internal services and configure the public gateway's proxy trust to match its deployment.

Each process can be deployed separately, but the services still share MongoDB and JWT configuration. Some internal care and safety calls use the same repository code in the caller process. Database isolation and remote transport for those calls remain future work.

The split Compose profile enables the notification outbox. Start the worker alongside the API when setting `CRISIS_NOTIFICATION_OUTBOX_ENABLED=true`. Delivery can be retried, so consumers can deduplicate using the delivery ID. Exhausted events remain in `event_outbox` with status `failed`. Alert creation and outbox insertion are separate writes. Redis publication does not confirm that a counselor received or acknowledged the alert.

For real-time AI replies in the split deployment, set `ASSISTANT_INTERNAL_TOKEN` to the same private value on Messaging and Assistant. Set `ASSISTANT_REALTIME_URL=http://assistant:5001` on Messaging. Without the URL, Messaging uses the local generator.
