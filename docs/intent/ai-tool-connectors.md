# AI tool connectors

## Why

Chatty's AI can only talk. Connectors let it read from and act on the external
services people already use (GitHub, Notion, Slack, Jira, weather, search, ...)
during a conversation, the way Claude's connectors work. The target is broad
coverage: 30 or more popular services.

## What

- A connector catalog in the backend. Each connector declares its credentials
  and a small set of tools.
- The owner (member or guest) stores credentials per connector, encrypted at rest.
- Each chatroom chooses which connected connectors its AI may use. Write tools
  (send, create, update) stay off until the room allows them.
- The chat model calls tools through Ollama tool calling during replies.
- A frontend screen to connect and disconnect services, and a per-room toggle.

- Round 2 (user ask: "click Connect, a window opens, just sign in; real-service
  polish, with each app's icon"): services that offer OAuth connect through a
  sign-in popup; public-data APIs use the operator's server keys so users need
  nothing; only services without user sign-in keep a key form. Every app shows
  its brand icon.

## Out of scope (this round)

- Google, Spotify, Microsoft, Dropbox and Salesforce connectors (not in the
  catalog yet). Registering the OAuth apps themselves is the operator's job.
- Tool use in proactive (scheduler-initiated) messages.
- Fixing the username-only login. It is a known risk for stored credentials and
  is called out in the PR instead.
