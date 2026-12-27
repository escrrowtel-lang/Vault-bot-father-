# Automatic payment verification (UPI email + Binance Pay)

Two payment methods can be auto-verified: UPI (via a Gmail inbox that receives the UPI
app's own "payment received" emails) and Binance Pay (via the shop's own signed, read-only
transaction history). Either one is simply off until its own env vars are fully set; they
are independent of each other and of the owner's "Mark as paid" button, which still works
for any order regardless.

## What is automated vs. still manual

| | UPI | Binance Pay |
|---|---|---|
| Customer sees where to pay | Yes (your UPI ID, on the order screen) | Yes (your Binance Pay ID + the USDT amount, on the order screen) |
| Verification | Automatic: a background watcher polls your inbox every ~20s and settles the matching order the moment the email arrives. No customer action needed. | Semi-automatic: the customer taps "I paid via Binance" and sends the transaction ID; the bot looks it up in your own Binance Pay history and checks every field itself before settling. |
| What is trusted | Nothing from the customer. The email must come from the configured sender keyword **and** pass DKIM — a plain From header can be forged, a DKIM pass cannot. | Nothing from the customer except which transaction ID to look up. The transaction row itself (amount, currency, receiver, time) is fetched from Binance's own API with your key, never taken from what the customer claims. |
| Owner's "Mark as paid" button | Still works, as a manual override | Still works, as a manual override |

Scope note: Binance **withdrawals** (the shop paying money out) and Binance Pay **webhook**
signature verification were intentionally not ported — only the two verification paths
above. If you need those later, say so and they can be added separately.

## Enabling UPI auto-verification

1. Get a Gmail inbox that receives the UPI app's payment-notification emails (forward them
   there, or use the inbox the UPI app's own emails already land in).
2. Create a [Gmail App Password](https://myaccount.google.com/apppasswords) for that inbox
   — not the normal Gmail password.
3. Set in `.env`:
   - `UPI_ID` — your UPI ID, shown to customers as where to pay.
   - `UPI_MAIL_USER` — the Gmail address.
   - `UPI_MAIL_APP_PASSWORD` — the App Password from step 2.
   - `UPI_MAIL_SENDER` — a keyword expected in the notification email's From header (default
     `famapp`; change this if your UPI app's notifications come from a different sender).
4. Restart the bot. As the owner, send `/testupi` any time to check the inbox login works —
   it reports exactly what's wrong (bad password, wrong host, etc.) without ever printing
   the password itself.

Once all three of `UPI_ID`, `UPI_MAIL_USER` and `UPI_MAIL_APP_PASSWORD` are set, the order
screen shows your UPI ID to the customer and the background watcher starts automatically.

## Enabling Binance Pay auto-verification

1. Create a Binance API key with **read-only "Pay history" permission only** — it must not
   have withdrawal rights. This key can only look up your own past transactions.
2. Set in `.env`:
   - `BINANCE_PAY_ID` — your Binance Pay ID, shown to customers as where to pay.
   - `BINANCE_API_KEY`, `BINANCE_API_SECRET` — from step 1.
   - `BINANCE_API_BASE_URL` — leave as the default unless Binance tells you otherwise.
   - `INR_PER_USDT` — how many INR one USDT is worth right now. Plans are priced in INR;
     Binance Pay settles in USDT, so this is how an order's INR price is converted to a
     USDT amount to verify against. Update it yourself as the rate moves — there's no
     automatic feed for this.
3. Restart the bot.

Once `BINANCE_PAY_ID`, `BINANCE_API_KEY`, `BINANCE_API_SECRET` and `INR_PER_USDT` are all
set, the order screen shows the Binance Pay ID and the USDT amount, plus an "I paid via
Binance" button. Tapping it asks the customer to send the Binance transaction ID; the bot
verifies it (order type, currency, exact amount, that it was sent to your own Binance Pay
ID, and that it isn't older than the order) and settles automatically on a match, or tells
the customer exactly what didn't match so they can try again.

## Deploying this for the first time

This feature adds two new npm dependencies (`imapflow`, `mailparser`) for the IMAP side.
**The next VPS update needs `npm install`, not just `git pull && npm test`:**

```bash
sudo -u vaultdeploy bash -c 'cd /opt/vault-botfather/app && git pull --ff-only && npm install && npm test | grep -E "^# (pass|fail)"'
pm2 restart vault-botfather-staging
```

If you skip `npm install`, the bot itself still starts and runs fine — the two new
packages are only ever `require()`d when the real IMAP watcher actually runs (`UPI_MAIL_USER`
and `UPI_MAIL_APP_PASSWORD` are both set). Binance Pay needs no new dependency at all.
