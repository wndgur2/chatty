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

## Out of scope (this round)

- OAuth sign-in flows (Google Calendar/Gmail/Drive, Spotify, Microsoft, Dropbox,
  Salesforce). The first round uses API keys and personal access tokens only.
- Tool use in proactive (scheduler-initiated) messages.
- Fixing the username-only login. It is a known risk for stored credentials and
  is called out in the PR instead.
