import { assertPublicHttpsUrl } from '../http/connector-http';
import type { ToolExecutionContext } from '../types/connector.types';
import {
  pathSegment,
  bearer,
  defineConnector,
  limitArg,
  LIMIT_PARAM,
  optionalString,
  params,
  requireString,
  ToolArgumentError,
  truncate,
} from './helpers';

const enc = pathSegment;

/* ------------------------------------------------------------------ Slack */

async function slackCall<T>(
  ctx: ToolExecutionContext,
  method: string,
  options: {
    query?: Record<string, string | number | boolean | undefined>;
    json?: unknown;
  },
): Promise<T> {
  const res = await ctx.http.request<{ ok: boolean; error?: string } & T>(
    `https://slack.com/api/${method}`,
    {
      method: options.json ? 'POST' : 'GET',
      headers: options.json
        ? {
            ...bearer(ctx.credentials.token),
            'Content-Type': 'application/json; charset=utf-8',
          }
        : bearer(ctx.credentials.token),
      query: options.query,
      json: options.json,
    },
  );
  if (!res.ok) throw new Error(`Slack error: ${res.error ?? 'unknown'}`);
  return res;
}

export const slackConnector = defineConnector({
  id: 'slack',
  name: 'Slack',
  category: 'communication',
  description: 'Read channels the bot is in and post messages.',
  docsUrl: 'https://api.slack.com/apps',
  authFields: [
    {
      key: 'token',
      label: 'Bot token',
      secret: true,
      placeholder: 'xoxb-...',
      helpText: 'Scopes: channels:read, channels:history, chat:write.',
    },
  ],
  tools: [
    {
      name: 'list_channels',
      description: 'List channels in the workspace.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await slackCall<{
          channels: {
            id: string;
            name: string;
            is_member: boolean;
            num_members?: number;
          }[];
        }>(ctx, 'conversations.list', {
          query: {
            limit: limitArg(args, 50, 200),
            exclude_archived: true,
            types: 'public_channel,private_channel',
          },
        });
        return res.channels.map((c) => ({
          id: c.id,
          name: c.name,
          botIsMember: c.is_member,
          members: c.num_members,
        }));
      },
    },
    {
      name: 'read_channel',
      description:
        'Read the latest messages of a channel (the bot must be a member).',
      access: 'read',
      parameters: params(
        { channel_id: { type: 'string' }, limit: LIMIT_PARAM },
        ['channel_id'],
      ),
      async execute(args, ctx) {
        const res = await slackCall<{
          messages: { user?: string; text: string; ts: string }[];
        }>(ctx, 'conversations.history', {
          query: {
            channel: requireString(args, 'channel_id'),
            limit: limitArg(args, 10, 100),
          },
        });
        return res.messages.map((m) => ({
          user: m.user,
          text: truncate(m.text, 1000),
          at: new Date(Number(m.ts) * 1000).toISOString(),
        }));
      },
    },
    {
      name: 'post_message',
      description: 'Post a message to a channel.',
      access: 'write',
      parameters: params(
        { channel_id: { type: 'string' }, text: { type: 'string' } },
        ['channel_id', 'text'],
      ),
      async execute(args, ctx) {
        const res = await slackCall<{ ts: string; channel: string }>(
          ctx,
          'chat.postMessage',
          {
            json: {
              channel: requireString(args, 'channel_id'),
              text: requireString(args, 'text'),
            },
          },
        );
        return { posted: true, channel: res.channel, ts: res.ts };
      },
    },
  ],
});

/* ---------------------------------------------------------------- Discord */

const DISCORD_API = 'https://discord.com/api/v10';
const discordHeaders = (ctx: ToolExecutionContext) => ({
  Authorization: `Bot ${ctx.credentials.token}`,
});

export const discordConnector = defineConnector({
  id: 'discord',
  name: 'Discord',
  category: 'communication',
  description: 'Read and send messages in servers the bot has joined.',
  docsUrl: 'https://discord.com/developers/applications',
  authFields: [{ key: 'token', label: 'Bot token', secret: true }],
  tools: [
    {
      name: 'list_servers',
      description: 'List servers the bot is in.',
      access: 'read',
      parameters: params({}),
      async execute(_args, ctx) {
        const res = await ctx.http.request<{ id: string; name: string }[]>(
          `${DISCORD_API}/users/@me/guilds`,
          {
            headers: discordHeaders(ctx),
          },
        );
        return res.map((g) => ({ id: g.id, name: g.name }));
      },
    },
    {
      name: 'list_channels',
      description: 'List text channels of a server.',
      access: 'read',
      parameters: params({ server_id: { type: 'string' } }, ['server_id']),
      async execute(args, ctx) {
        const res = await ctx.http.request<
          { id: string; name: string; type: number }[]
        >(
          `${DISCORD_API}/guilds/${enc(requireString(args, 'server_id'))}/channels`,
          { headers: discordHeaders(ctx) },
        );
        return res
          .filter((c) => c.type === 0 || c.type === 5)
          .map((c) => ({ id: c.id, name: c.name }));
      },
    },
    {
      name: 'read_messages',
      description: 'Read recent messages of a channel.',
      access: 'read',
      parameters: params(
        { channel_id: { type: 'string' }, limit: LIMIT_PARAM },
        ['channel_id'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<
          { content: string; timestamp: string; author: { username: string } }[]
        >(
          `${DISCORD_API}/channels/${enc(requireString(args, 'channel_id'))}/messages`,
          {
            headers: discordHeaders(ctx),
            query: { limit: limitArg(args, 10, 100) },
          },
        );
        return res.map((m) => ({
          author: m.author.username,
          text: truncate(m.content, 1000),
          at: m.timestamp,
        }));
      },
    },
    {
      name: 'send_message',
      description: 'Send a message to a channel.',
      access: 'write',
      parameters: params(
        { channel_id: { type: 'string' }, text: { type: 'string' } },
        ['channel_id', 'text'],
      ),
      async execute(args, ctx) {
        const res = await ctx.http.request<{ id: string }>(
          `${DISCORD_API}/channels/${enc(requireString(args, 'channel_id'))}/messages`,
          {
            method: 'POST',
            headers: discordHeaders(ctx),
            json: { content: requireString(args, 'text').slice(0, 2000) },
          },
        );
        return { sent: true, messageId: res.id };
      },
    },
  ],
});

/* --------------------------------------------------------------- Telegram */

function telegramUrl(ctx: ToolExecutionContext, method: string): string {
  const token = ctx.credentials.bot_token;
  if (!/^\d+:[\w-]+$/.test(token ?? ''))
    throw new Error('Invalid Telegram bot token.');
  return `https://api.telegram.org/bot${token}/${method}`;
}

export const telegramConnector = defineConnector({
  id: 'telegram',
  name: 'Telegram',
  category: 'communication',
  description:
    'Send messages from your Telegram bot and read what people sent it.',
  docsUrl: 'https://core.telegram.org/bots/features#botfather',
  authFields: [
    {
      key: 'bot_token',
      label: 'Bot token',
      secret: true,
      placeholder: '123456:ABC...',
    },
    {
      key: 'default_chat_id',
      label: 'Default chat ID',
      secret: false,
      optional: true,
      helpText: 'Used when the AI does not name a chat.',
    },
  ],
  tools: [
    {
      name: 'send_message',
      description:
        'Send a message to a chat. Leave chat_id empty to use the default chat.',
      access: 'write',
      parameters: params(
        { chat_id: { type: 'string' }, text: { type: 'string' } },
        ['text'],
      ),
      async execute(args, ctx) {
        const chatId =
          optionalString(args, 'chat_id') ?? ctx.credentials.default_chat_id;
        if (!chatId)
          throw new ToolArgumentError(
            '"chat_id" is required (no default chat is set).',
          );
        const res = await ctx.http.request<{
          ok: boolean;
          result?: { message_id: number };
          description?: string;
        }>(telegramUrl(ctx, 'sendMessage'), {
          method: 'POST',
          json: {
            chat_id: chatId,
            text: requireString(args, 'text').slice(0, 4096),
          },
        });
        if (!res.ok) throw new Error(res.description ?? 'Telegram error');
        return { sent: true, messageId: res.result?.message_id };
      },
    },
    {
      name: 'read_updates',
      description: 'Read recent messages sent to the bot (shows chat ids).',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const res = await ctx.http.request<{
          ok: boolean;
          result: {
            message?: {
              chat: { id: number; title?: string; username?: string };
              from?: { username?: string };
              text?: string;
              date: number;
            };
          }[];
        }>(telegramUrl(ctx, 'getUpdates'), {
          query: { limit: limitArg(args, 10, 100) },
        });
        return res.result
          .filter((u) => u.message)
          .map((u) => ({
            chatId: u.message!.chat.id,
            chat: u.message!.chat.title ?? u.message!.chat.username,
            from: u.message!.from?.username,
            text: truncate(u.message!.text, 1000),
            at: new Date(u.message!.date * 1000).toISOString(),
          }));
      },
    },
  ],
});

/* ----------------------------------------------------------------- Twilio */

export const twilioConnector = defineConnector({
  id: 'twilio',
  name: 'Twilio SMS',
  category: 'communication',
  description: 'Send text messages and see recent ones.',
  docsUrl: 'https://console.twilio.com/',
  authFields: [
    {
      key: 'account_sid',
      label: 'Account SID',
      secret: false,
      placeholder: 'AC...',
    },
    { key: 'auth_token', label: 'Auth token', secret: true },
    {
      key: 'from_number',
      label: 'From number',
      secret: false,
      placeholder: '+15551234567',
    },
  ],
  tools: [
    {
      name: 'send_sms',
      description:
        'Send an SMS. "to" must be in E.164 format, e.g. +821012345678.',
      access: 'write',
      parameters: params({ to: { type: 'string' }, body: { type: 'string' } }, [
        'to',
        'body',
      ]),
      async execute(args, ctx) {
        const { account_sid, auth_token, from_number } = ctx.credentials;
        const res = await ctx.http.request<{ sid: string; status: string }>(
          `https://api.twilio.com/2010-04-01/Accounts/${enc(account_sid)}/Messages.json`,
          {
            method: 'POST',
            basicAuth: [account_sid, auth_token],
            form: {
              To: requireString(args, 'to'),
              From: from_number,
              Body: requireString(args, 'body'),
            },
          },
        );
        return { sid: res.sid, status: res.status };
      },
    },
    {
      name: 'list_messages',
      description: 'List recent sent and received messages.',
      access: 'read',
      parameters: params({ limit: LIMIT_PARAM }),
      async execute(args, ctx) {
        const { account_sid, auth_token } = ctx.credentials;
        const res = await ctx.http.request<{
          messages: {
            from: string;
            to: string;
            body: string;
            status: string;
            direction: string;
            date_sent: string | null;
          }[];
        }>(
          `https://api.twilio.com/2010-04-01/Accounts/${enc(account_sid)}/Messages.json`,
          {
            basicAuth: [account_sid, auth_token],
            query: { PageSize: limitArg(args, 10, 50) },
          },
        );
        return res.messages.map((m) => ({
          from: m.from,
          to: m.to,
          body: truncate(m.body, 500),
          status: m.status,
          direction: m.direction,
          sentAt: m.date_sent,
        }));
      },
    },
  ],
});

/* --------------------------------------------------------------- SendGrid */

export const sendgridConnector = defineConnector({
  id: 'sendgrid',
  name: 'SendGrid Email',
  category: 'communication',
  description: 'Send plain-text email from a verified sender.',
  docsUrl: 'https://app.sendgrid.com/settings/api_keys',
  authFields: [
    { key: 'api_key', label: 'API key', secret: true, placeholder: 'SG....' },
    { key: 'from_email', label: 'Verified sender email', secret: false },
  ],
  tools: [
    {
      name: 'send_email',
      description: 'Send a plain-text email.',
      access: 'write',
      parameters: params(
        {
          to: { type: 'string' },
          subject: { type: 'string' },
          text: { type: 'string' },
        },
        ['to', 'subject', 'text'],
      ),
      async execute(args, ctx) {
        await ctx.http.request('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: bearer(ctx.credentials.api_key),
          json: {
            personalizations: [{ to: [{ email: requireString(args, 'to') }] }],
            from: { email: ctx.credentials.from_email },
            subject: requireString(args, 'subject'),
            content: [
              { type: 'text/plain', value: requireString(args, 'text') },
            ],
          },
        });
        return { sent: true };
      },
    },
  ],
});

/* ---------------------------------------------------------------- Webhook */

export const webhookConnector = defineConnector({
  id: 'webhook',
  name: 'Webhook (Zapier, Make, n8n, IFTTT)',
  category: 'communication',
  description: 'Send data to an automation webhook to trigger any workflow.',
  docsUrl: 'https://help.zapier.com/hc/en-us/articles/8496288690317',
  authFields: [
    {
      key: 'url',
      label: 'Webhook URL',
      secret: true,
      placeholder: 'https://hooks.zapier.com/...',
    },
    {
      key: 'description',
      label: 'What the webhook does',
      secret: false,
      optional: true,
      placeholder: 'Adds a row to my reading list',
      helpText: 'Told to the AI so it knows when to call it.',
    },
  ],
  tools: [
    {
      name: 'trigger',
      description: 'Trigger the webhook with a message and optional data.',
      access: 'write',
      parameters: params(
        {
          message: { type: 'string' },
          data: { type: 'object', description: 'Extra fields (optional).' },
        },
        ['message'],
      ),
      async execute(args, ctx) {
        const url = await assertPublicHttpsUrl(ctx.credentials.url);
        const data =
          args.data && typeof args.data === 'object' ? args.data : undefined;
        const res = await ctx.http.request<unknown>(url.toString(), {
          method: 'POST',
          publicHostOnly: true,
          json: {
            message: requireString(args, 'message'),
            data,
            source: 'chatty',
            sentAt: new Date().toISOString(),
          },
        });
        return {
          triggered: true,
          response: typeof res === 'string' ? truncate(res, 300) : res,
        };
      },
    },
  ],
});

export const communicationConnectors = [
  slackConnector,
  discordConnector,
  telegramConnector,
  twilioConnector,
  sendgridConnector,
  webhookConnector,
];
