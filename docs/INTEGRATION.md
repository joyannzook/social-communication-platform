# Activepieces Integration

## Inbound — SM-00C
Endpoint: `{{SM_00C_WEBHOOK_URL}}`
Auth: `X-Webhook-Secret: {{SM_00C_WEBHOOK_SECRET}}`

Envelope produced by `website-inbound`:
```json
{
  "schema_version": "1.0",
  "event_type": "USER_MESSAGE",
  "request_id": "<uuid>",
  "client_request_id": "<website_message_id>",
  "origin": {
    "channel": "website",
    "receiver_flow": "SM-00C",
    "requester_id": "<auth.users.id>",
    "conversation_id": "<uuid>",
    "provider_message_id": "<client_message_id>",
    "route_id": "website:<uuid>"
  },
  "message": { "text": "...", "format": "text" },
  "received_at": "<ISO>"
}
