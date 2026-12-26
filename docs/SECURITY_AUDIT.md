# Vault BotFather: security audit (Stage 12, staging bot)

Scope: `apps/bot` as of commit that adds Stage 12 slice 1. Database, Docker and payment provider are out of scope until they exist.

## Checked in code (automated tests cover these)
- Owner gate: owner-only actions (`/health`, `/reply`, `/close`, `/tickets`, `/expiring`, price edits, bot registry add/edit, mark-paid, owner price view) are refused for every other Telegram id. Owner identity comes only from `from.id`.
- Payment: only the owner can mark an order paid. Customer messages cannot confirm payment. Double confirmation is refused.
- Renewal ownership: a customer cannot renew another customer's licence.
- Money: prices are integer paise. Rupee input is parsed as text, never as float.
- Inputs: callback data is parsed against known prefixes. Price callbacks require an enabled plan and a valid duration. Bot repository URLs must match the GitHub repository rule. Support messages are capped at 2000 characters.
- Secrets in logs: the bot logs only fixed messages and error text. Telegram network errors report the error class, not the request URL (which contains the token). Logger redacts token shapes and database URLs.
- Health endpoint: binds to `127.0.0.1` only, returns counters and times only (no ids, tokens or error text).
- Webhook: not used. Long polling means no public inbound port.

## Found and fixed in this audit
1. Price callback accepted any duration code and could cause an internal error on text input. Now rejected up front.
2. Network errors could echo the request URL containing the bot token. Now reported as a class only.

## Known gaps (accepted for staging, must close before production)
- Data is in-memory. Restarts clear orders, licences, prices, the bot registry and tickets. Fix: database layer with RLS (Stage 2 schema).
- Owner identity is a single Telegram id from `.env`. No second factor, no audit log of owner actions yet. Fix: audit_logs table in Stage 2 schema.
- Support ticket content is forwarded to the owner as plain text. Customers cannot see each other's tickets because ticket ids are only sent to the owner and the customer who opened them.
- Telegram token rotation is manual. If the token is ever pasted in chat or a log, rotate it with BotFather and update `.env`.
- The bot process runs under the root user's PM2 daemon. Move to a dedicated PM2 home for `vaultdeploy` before production.
- No rate limiting on customer commands yet.

## Production test checklist (run on staging with a real Telegram account)
- [ ] `/start` as a customer shows only customer buttons.
- [ ] Owner account shows owner buttons. Customer account does not.
- [ ] Customer tries `/health`, `/expiring`, `/reply 1 test`: no reply, no owner action.
- [ ] Price set and buy flow: order created, owner notified, mark-paid gives licence and customer message.
- [ ] Mark-paid twice on the same order is refused.
- [ ] Support ticket round trip works and `/close` stops replies.
- [ ] `/healthz` returns `ok`; `lastUpdateAgoSeconds` changes after a message.
- [ ] `pm2 logs` never shows the bot token or `DATABASE_URL`.
- [ ] Existing VPS apps (`setanbot`, `vault-panel`, `welcome-thaka`, `welcome-thaka-v2`) are still online after restart.
