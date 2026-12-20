# RESTful API Documentation: Chatty

Contracts below match the NestJS backend (`backend/src`). **Numeric identifiers** (`id`, `userId`, `chatroomId`, `messageId`, etc.) are serialized as **strings** in JSON because responses pass through a BigInt-safe serializer.

---

## 0. Authentication

Protected routes use `Authorization: Bearer <accessToken>`. The token may be either a **user** token (`typ: "user"`) or a **guest** token (`typ: "guest"`). The Passport strategy resolves the bearer into an `AuthPrincipal`:

- `{ mode: "user", userId }` — member account.
- `{ mode: "guest", guestSessionId }` — anonymous session backed by a `guest_sessions` row that has not been merged.

Most ownership-scoped routes (chatrooms, messages) accept either principal and scope results by owner. A few routes require a member token explicitly (marked **Member-only** below) and respond `403 Forbidden` for guests.

**Public (no JWT):**

- `GET /api/health-check`
- `POST /api/auth/login`
- `POST /api/auth/guest-session`

All other `/api/**` routes require a valid JWT unless explicitly marked public elsewhere.

WebSocket `joinRoom` / `leaveRoom` handlers do **not** enforce JWT at the gateway today; treat the socket surface accordingly for your threat model.

### 0.1 Login (Issue User JWT)

Idempotent: creates the user on first use, otherwise returns a token for the existing record.

- **Method:** `POST`
- **URL:** `/api/auth/login`
- **Parameters:** None
- **Request Body:**
  ```json
  {
    "username": "my-username"
  }
  ```
- **Response:** `201 Created` (NestJS default for `POST`)
- **Example:**
  ```json
  {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": {
      "id": "1",
      "username": "my-username"
    }
  }
  ```

### 0.2 Create Guest Session (Issue Guest JWT)

Issues a single-use guest token bound to a fresh `guest_sessions` row. Use the token in `Authorization: Bearer …` to access chatroom/messaging routes anonymously.

- **Method:** `POST`
- **URL:** `/api/auth/guest-session`
- **Parameters:** None
- **Request Body:** None
- **Response:** `201 Created`
- **Example:**
  ```json
  {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "guestSessionId": "0d7f5b1c-3f4c-4ad8-9c34-5d3e8b3e1234"
  }
  ```

A guest token is rejected after the underlying session has been merged (see §0.3).

### 0.3 Merge Guest Session into Member (Member-only)

Atomically reassigns the chatrooms, memories, and registered FCM device tokens (`user_devices`) owned by a guest session to the authenticated member, then marks the guest session as merged. Subsequent guest authentications with that token return `401 Unauthorized`.

- **Method:** `POST`
- **URL:** `/api/auth/merge-guest`
- **Headers:**
  - `Authorization: Bearer <member accessToken>`
  - `X-Guest-Token: <guest accessToken>`
- **Parameters:** None
- **Request Body:** None
- **Response:** `201 Created`
- **Example:**
  ```json
  { "success": true }
  ```
- **Errors:**
  - `400 Bad Request` — `X-Guest-Token` missing, malformed, not of `typ: "guest"`, or the referenced session is unknown / already merged.
  - `403 Forbidden` — the caller is a guest principal.

### 0.4 Health Check

- **Method:** `GET`
- **URL:** `/api/health-check`
- **Response:** `200 OK`
- **Example:** `"Hello World!"`

---

## 1. Chatroom Management

Chatroom JSON includes scheduling fields used by proactive AI (`currentDelaySeconds`, `nextEvaluationTime`). Shapes are produced by `serializeChatroom` from Prisma rows.

**Ownership:** exactly one of `userId` (member-owned) or `guestSessionId` (guest-owned) is non-null on every chatroom; the other is `null`. List/CRUD endpoints scope results to the calling principal — guest principals only see guest-owned rows, members only see their own.

### 1.1 Retrieve All Chatrooms

- **Method:** `GET`
- **URL:** `/api/chatrooms`
- **Headers:** `Authorization: Bearer <accessToken>` (user or guest)
- **Parameters:** None
- **Request Body:** None
- **Response:** `200 OK`
- **Example:**
  ```json
  [
    {
      "id": "1",
      "userId": "1",
      "guestSessionId": null,
      "name": "General Chat",
      "basePrompt": "You are a helpful assistant.",
      "profileImageUrl": "https://example.com/ai-1.png",
      "currentDelaySeconds": 60,
      "nextEvaluationTime": "2026-04-05T10:02:00.000Z",
      "createdAt": "2026-04-05T10:00:00.000Z",
      "updatedAt": "2026-04-05T10:01:00.000Z"
    }
  ]
  ```

### 1.2 Create Chatroom

- **Method:** `POST`
- **URL:** `/api/chatrooms`
- **Headers:** `Authorization: Bearer <accessToken>` (user or guest)
- **Parameters:** None
- **Request Body:** `multipart/form-data`
  - `name` (string, **required**): The name of the chatroom.
  - `basePrompt` (string, **required**): The base prompt for the AI (`@IsNotEmpty()` on `CreateChatroomDto`).
  - `profileImage` (file/blob, optional): The profile image file for the AI.
- **Response:** `201 Created`
- **Example (guest-owned):**
  ```json
  {
    "id": "2",
    "userId": null,
    "guestSessionId": "0d7f5b1c-3f4c-4ad8-9c34-5d3e8b3e1234",
    "name": "Project Discussion",
    "basePrompt": "You are a strict project manager AI.",
    "profileImageUrl": "https://example.com/manager.png",
    "currentDelaySeconds": 60,
    "nextEvaluationTime": null,
    "createdAt": "2026-04-05T10:05:00.000Z",
    "updatedAt": "2026-04-05T10:05:00.000Z"
  }
  ```

### 1.3 Retrieve a Specific Chatroom

- **Method:** `GET`
- **URL:** `/api/chatrooms/{chatroomId}`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the chatroom.
- **Request Body:** None
- **Response:** `200 OK`
- **Example:** Same shape as create response for a single object.

### 1.4 Update Chatroom (AI Customization)

- **Method:** `PATCH`
- **URL:** `/api/chatrooms/{chatroomId}`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the chatroom.
- **Request Body:** `multipart/form-data`
  - `name` (string, optional): The update name for the AI.
  - `basePrompt` (string, optional): The updated base prompt for the AI.
  - `profileImage` (file/blob, optional): The updated profile image file for the AI.
- **Response:** `200 OK`
- **Example:** Same chatroom object shape as above (including `updatedAt`).

### 1.5 Delete Chatroom

- **Method:** `DELETE`
- **URL:** `/api/chatrooms/{chatroomId}`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the chatroom.
- **Request Body:** None
- **Response:** `200 OK` with empty body

---

## 2. Cloning & Branching Chatrooms

### 2.1 Clone Chatroom

Create a new chatroom from an existing one, copying **only** configuration (name suffix `(Clone)`, prompt, profile image URL).

- **Method:** `POST`
- **URL:** `/api/chatrooms/{chatroomId}/clone`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the source chatroom.
- **Request Body:** None
- **Response:** `201 Created`
- **Example:** Chatroom object (same fields as §1.2).

### 2.2 Branch Chatroom

Create a new chatroom from an existing one, copying **both** configuration (name suffix `(Branch)`) and message history.

- **Method:** `POST`
- **URL:** `/api/chatrooms/{chatroomId}/branch`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the source chatroom.
- **Request Body:** None
- **Response:** `201 Created`
- **Example:** Chatroom object (same fields as §1.2).

---

## 3. Messaging

### 3.0 Backend storage note

AI-authored messages may have a 1:1 row in `ai_message_metadata` (`read_at`, `delivery_mode`, `trigger_reason`, optional `trigger_context`). That persistence is **not** expanded into the REST list/send payloads in this contract; message bodies remain `id`, `chatroomId`, `sender`, `content`, `createdAt`.

### 3.1 Retrieve Message History

- **Method:** `GET`
- **URL:** `/api/chatrooms/{chatroomId}/messages`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the chatroom.
  - `limit` (query, optional): Page size. Valid range **1–100** when provided. Default **50** when omitted.
  - `offset` (query, optional): Offset for pagination. Minimum **0**. Default **0** when omitted.
- **Request Body:** None
- **Response:** `200 OK` — array ordered **oldest → newest** within the window.
- **Example:**
  ```json
  [
    {
      "id": "101",
      "chatroomId": "2",
      "sender": "user",
      "content": "Hello, AI!",
      "createdAt": "2026-04-05T10:25:00.000Z"
    },
    {
      "id": "102",
      "chatroomId": "2",
      "sender": "ai",
      "content": "Hello! How can I help you today?",
      "createdAt": "2026-04-05T10:25:05.000Z"
    }
  ]
  ```

`sender` is one of `user` | `ai` (JSON string).

### 3.2 Send Message to AI (HTTP trigger)

Send a message from the user to the AI. The assistant reply is **streamed over Socket.IO**, not returned in this HTTP body.

- **Method:** `POST`
- **URL:** `/api/chatrooms/{chatroomId}/messages`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Parameters:**
  - `chatroomId` (path parameter): The ID of the chatroom.
- **Request Body:**
  ```json
  {
    "content": "Tell me a joke."
  }
  ```
- **Response:** `202 Accepted`
- **Example:**
  ```json
  {
    "messageId": "103",
    "status": "processing",
    "message": {
      "id": "103",
      "chatroomId": "2",
      "sender": "user",
      "content": "Tell me a joke.",
      "createdAt": "2026-04-05T10:30:00.000Z"
    }
  }
  ```

---

## 3A. AI Tool Connectors

The AI can call external services (45 connectors: GitHub, Notion, Slack, Jira, Linear, Weather, ...) while it answers a user message. A user connects a service once, then turns connectors on per chatroom. Each connector has an `authType`: `oauth` (the user signs in to the service in a popup), `key` (the service has no sign-in for apps, so the user pastes a key) or `none` (no account needed; public-data APIs use the operator's server keys). Tools that change something (create an issue, send a message) run only when the chatroom allows actions for that connector. Proactive messages never use tools.

Keys are encrypted with AES-256-GCM using `CONNECTOR_SECRET_KEY`. Without that variable, `credentialsEnabled` is `false` and only connectors that need no key can be used.

### 3A.1 List connectors

- **Method:** `GET /api/connectors`
- **Response:** `{ "credentialsEnabled": true, "connectors": [ { "id", "name", "category", "description", "docsUrl", "authFields": [ { "key", "label", "secret", "optional", "placeholder", "helpText" } ], "tools": [ { "name", "description", "access": "read" | "write" } ], "requiresCredentials", "authType": "none" | "oauth" | "key", "preFields": [ /* asked before sign-in, e.g. Shopify store */ ], "connectedVia": "oauth" | "key" | null, "account": "name of the connected account" | null, "connected", "needsReconnect", "values": { /* saved non-secret fields only */ } } ] }`

### 3A.2 Save connector credentials

- **Method:** `PUT /api/connectors/:connectorId`
- **Body:** `{ "credentials": { "token": "..." } }` (keys from `authFields`). A blank secret field keeps the stored value, unless a non-secret field (such as a self-hosted URL) changed: then the secret must be entered again.
- **Errors:** `400` unknown or missing field, `404` unknown connector, `503` when `CONNECTOR_SECRET_KEY` is not set.

### 3A.2a Sign in to a connector (OAuth)

- **Method:** `POST /api/connectors/:connectorId/oauth/start`
- **Body:** `{ "fields": { "shop": "my-store.myshopify.com" } }` (only `preFields`; usually `{}`)
- **Response:** `{ "url": "https://provider/authorize?..." }`. The frontend opens it in a popup. `state` is encrypted, bound to the user and connector, and expires in 10 minutes; PKCE is used where the provider supports it.
- **Callback (public):** `GET /api/connectors/oauth/callback` exchanges the code, stores the encrypted token (and refresh token), and returns a page that posts `{ source: "chatty-connector", ok, connectorId, account, error }` to `window.opener` (target origin `PUBLIC_ORIGIN`) and closes itself.
- **Trello (public):** `GET /api/connectors/oauth/fragment` reads the token from the URL fragment and posts it to `POST /api/connectors/oauth/fragment` `{ state, token }`.
- **Errors:** `400` when sign-in is not available (unknown service, or its `*_CLIENT_ID`/`*_CLIENT_SECRET` or `CONNECTOR_SECRET_KEY` is not set) or a field is bad, `503` when `PUBLIC_ORIGIN` is not set.

### 3A.3 Remove connector credentials

- **Method:** `DELETE /api/connectors/:connectorId`
- **Response:** `200 { "success": true }`

### 3A.4 Get / set chatroom connectors

- **Method:** `GET /api/chatrooms/:chatroomId/connectors`
- **Method:** `PUT /api/chatrooms/:chatroomId/connectors`
- **Body:** `{ "connectors": [ { "connectorId": "github", "allowWrite": false } ] }` (replaces the whole list)
- **Response:** `{ "connectors": [ { "connectorId", "name", "allowWrite", "ready" } ] }` where `ready` is `false` when a needed key is missing.

---

## 4. Notifications

### 4.1 Register FCM Device Token

Registers or updates the caller’s FCM `device_token` (unique per row). **Member** principals bind the token to `user_id`. **Guest** principals bind it to `guest_session_id` until `POST /api/auth/merge-guest`, which moves all tokens for that guest session onto the merging member in the same transaction as chatrooms/memories.

- **Method:** `POST`
- **URL:** `/api/notifications/register`
- **Headers:** `Authorization: Bearer <user or guest accessToken>`
- **Parameters:** None
- **Request Body:**
  ```json
  {
    "deviceToken": "dpXm_..._example_token_from_fcm"
  }
  ```
- **Response:** `201 Created` (NestJS default for `POST`)
- **Example:**
  ```json
  {
    "status": "success",
    "message": "FCM token registered successfully."
  }
  ```

### 4.2 Send test notification (by chatroom)

Triggers a test push for the **owner** of the given chatroom (member or guest), used for integration checks when FCM is configured. The payload includes `data.username`; guest-owned rooms use the placeholder `Guest`.

- **Method:** `POST`
- **URL:** `/api/notifications/test`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Request Body:**
  ```json
  {
    "chatroomId": "2"
  }
  ```
- **Response:** `201 Created` (Nest default)
- **Example:**
  ```json
  {
    "status": "success",
    "message": "Test notification sent."
  }
  ```
- **Errors:**
  - `404 Not Found` — chatroom does not exist, or has neither a member owner nor a guest session owner.

---

## 5. WebSocket Events (Socket.IO)

### 5.1 Connection

- **Transport:** Socket.IO (CORS origin controlled by `CORS_ORIGIN` env var — same as the HTTP API; defaults to `*` when unset).
- **Gateway:** `MessagesGateway` (`backend/src/messages/gateways/messages.gateway.ts`)
- **Auth:** No JWT guard on `joinRoom` / `leaveRoom` (see §0).

### 5.2 Client → Server Events

#### `joinRoom`

- **Payload:**
  ```json
  { "chatroomId": 2 }
  ```
- **Ack response:**
  ```json
  { "event": "joined", "data": { "room": 2 } }
  ```

#### `leaveRoom`

- **Payload:**
  ```json
  { "chatroomId": 2 }
  ```
- **Ack response:**
  ```json
  { "event": "left", "data": { "room": 2 } }
  ```

### 5.3 Server → Client Events

#### `ai_typing_state`

- **Payload:**
  ```json
  { "chatroomId": 2, "isTyping": true }
  ```

#### `ai_message_chunk`

- **Payload:**
  ```json
  { "chatroomId": 2, "chunk": "current full content so far" }
  ```
- **Streaming semantics:** `chunk` is **cumulative**, not delta. Example sequence: `"a"` → `"ab"` → `"abc"` (not per-token deltas).

#### `ai_message_complete`

- **Payload:**
  ```json
  { "chatroomId": 2, "content": "final message", "messageId": 123, "toolCalls": [] }
  ```

`messageId` is emitted as a **number** from the gateway (see `messages.gateway.ts`). `toolCalls` lists the connector tools the reply used (same shape as below, status `done` or `failed`).

#### `ai_message_discarded`

Sent instead of `ai_message_complete` when the server drops a streamed AI message without saving it (a follow-up that repeats the previous AI message word for word). Clear any streamed text.

- **Payload:**
  ```json
  { "chatroomId": 2 }
  ```

#### `ai_tool_call`

Sent when a connector tool starts (`running`) and when it finishes (`done` / `failed`) during a reply. `id` is stable within the reply.

- **Payload:**
  ```json
  { "chatroomId": 2, "call": { "id": "1", "connectorId": "github", "connectorName": "GitHub", "title": "Search issues", "access": "read", "status": "running" } }
  ```

`GET /api/chatrooms/:id/messages` also returns `toolCalls` (same shape) on AI messages that used tools.


## Buddy model settings

`POST /api/chatrooms` and `PATCH /api/chatrooms/:id` (multipart) accept optional fields:

| Field | Values | Default when empty |
|---|---|---|
| `chatModel` | an installed model id from `GET /api/models` | server default (`OLLAMA_CHAT_MODEL`) |
| `creativity` | number 0 to 1.5 (sampling temperature) | 0.8 |
| `replyLength` | `short`, `normal`, `long` | `normal` |

Send `""` to reset a field to the default. A model that is not installed is rejected with 400; a buddy whose model was later removed falls back to the default.

### `GET /api/models`

Free models (`tier: "free"`, on the server's Ollama) come first, then paid ones (`tier: "paid"`) from OpenAI, Anthropic and Google for which the server has a key. Paid ids are OpenRouter ids such as `anthropic/claude-sonnet-5.5`.

```json
{
  "defaultModel": "qwen2.5:1.5b",
  "paidDailyLimit": 100,
  "models": [
    { "id": "qwen2.5:1.5b", "label": "Qwen2.5 1.5B", "tier": "free", "sizeBytes": 986061892, "supportsTools": true },
    { "id": "anthropic/claude-sonnet-5.5", "label": "Claude Sonnet 5.5", "tier": "paid", "provider": "anthropic", "supportsTools": true, "pricePerMillion": { "input": 2, "output": 10 } }
  ]
}
```

Only signed-in users can set a paid model (guests get 400 "Sign in to use paid models."). Each paid reply counts toward `paidDailyLimit` per user per UTC day; past it the buddy answers with the free model.

## Scheduled messages

The server sends a scheduled message as the user at `sendAt`, the buddy replies, and a push notification goes out when the reply is ready. Open chats hear about it through the `user_message_created` socket event (`{ chatroomId, messageId }`, no text) and reload the messages. If the buddy is still replying in that chat, the send waits for the next 10-second tick.

- `GET /api/chatrooms/:id/scheduled-messages` lists pending ones, soonest first.
- `POST /api/chatrooms/:id/scheduled-messages` with `{ "content": "...", "sendAt": "2026-12-21T00:00:00Z", "repeat": "none|daily|weekdays|weekly", "timezone": "Asia/Seoul" }`. `sendAt` must carry `Z` or an offset, be in the future and within a year; up to 20 per chat. A weekday schedule picked for Saturday or Sunday starts on Monday.
- `DELETE /api/chatrooms/:id/scheduled-messages/:scheduledId` cancels one (204).

A one-off is removed once sent (a failed send is retried a minute later); a repeating one moves to its next time (same local time of day in `timezone`, weekends skipped for `weekdays`). Missed runs while the server was down are sent once, not once per missed day.

## Credits and payments

Signed-in users only (guests get 403). Amounts are in won.

### `GET /api/billing`
Balance, credit packs, whether payments are set up, and the last 50 credit changes.
```json
{ "balanceWon": 10466, "wonPerUsd": 1885,
  "packs": [{ "id": "won10000", "priceWon": 10000, "creditWon": 10500 }],
  "payments": { "enabled": true, "testMode": true },
  "transactions": [{ "id": "3", "kind": "usage", "amountWon": -17, "balanceAfterWon": 10466,
    "model": "anthropic/claude-sonnet-5.5", "inputTokens": 3120, "outputTokens": 284,
    "createdAt": "2026-12-21T01:35:15.000Z" }] }
```
`kind` is `purchase`, `usage`, `grant` or `refund`.

### `POST /api/billing/orders`
Body `{ "packId": "won10000" }`. Returns `{ orderId, orderName, amount, clientKey, customerKey }` for the Toss Payments window. 503 when payments are not set up.

### `POST /api/billing/confirm`
Body `{ paymentKey, orderId, amount }` from the Toss success redirect. Approves the payment with Toss and adds the credit once; calling it again for the same order returns the same result. Returns `{ status: "paid" | "pending", creditWon, balanceWon }`; `pending` means Toss did not answer and the page should retry. 400 with Toss's reason when the card is refused or the amount does not match.

