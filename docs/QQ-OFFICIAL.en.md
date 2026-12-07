# Official QQ bot

**English** · [简体中文](QQ-OFFICIAL.md)

In the WebUI, open **Settings → Connections → Add → Official QQ bot**. Open QQ's setup page and scan the QR code in the QQ mobile app. Paste `AppID:AppSecret` into the App Secret field, or fill in each field separately. Enable the connection and save to see its status. Each App ID supports one enabled adapter.

New adapters default to WebSocket and need outbound access to the QQ API and Gateway. Set `qq_sandbox = true` for the sandbox. Existing configurations use Webhook until switched in Connections. For Webhook, configure the public HTTPS callback at the QQ Open Platform, forward it through your reverse proxy, and include the domain in `--allowed-host`. For instance ID `qq-official`, the callback path is `/api/adapters/qq-official/qq-official/callback`. If QQ requires an API IP allowlist, enter the instance's outgoing IP.

Send `/id` in a private chat, or mention the bot with `/id` in a group, to see the sender and chat OpenIDs. Set `owner_id` to the owner's private OpenID. Use `friends` and `groups` to allow other chats. Private users and group members have separate OpenIDs. Enable `auto_enable_new_groups` to allow groups when QQ reports that the bot has joined. Connections shows locally discovered chats and their observed proactive messaging settings.

The adapter prefers passive replies attached to an inbound message for up to 60 minutes and up to four replies in private chats or five in groups by default. Set `qq_group_reply_limit = 50` if QQ gives the bot developer the higher group allowance. When the passive allowance is exhausted, replies can use proactive delivery. Proactive delivery also supports scheduled tasks, watches and approvals, subject to QQ's settings and rate limits.

Enable all-message reception in QQ to use regular group events for group context and Heartflow. Inbound images can reach vision models, and `qq_file_download` saves attachments. The file tool supports outbound images, video, voice and documents, including multipart uploads. With `qq_group_management` enabled, the owner can use member listing, member mutes, member removal and join approvals where QQ grants access. Group information and member listing require platform allowlisting.

Private chats can optionally show typing status, render native Markdown and stream replies. Markdown falls back to plain text when QQ denies Markdown permission. Streaming applies to tool-free model responses that can be shown directly and requires access to QQ's streaming API.

[QQ QR setup](https://q.qq.com/qqbot/openclaw/index.html) · [WebSocket gateway](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html) · [Messaging](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) · [Group member list](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_members.get.html)
