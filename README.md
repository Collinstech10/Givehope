# GiveHope — Manual bank-transfer fundraising

GiveHope is a full-stack fundraising website using HTML, CSS and vanilla JavaScript on the frontend, Node.js + Express on the backend, and SQLite for persistent data. It does **not** use Supabase, Paystack, Flutterwave or an automated payment gateway.

## Features
- Five seeded fundraisers: Project (₦50,000), Poor (₦60,000), BMW (₦200,000,000), Gift (₦100,000), Christmas (₦500,000).
- Donors see the bank details, transfer money themselves, and submit their donation for review.
- Every submission is initially `pending`; only an authenticated admin can approve it.
- Public raised totals and supporter counts include approved donations only.
- Admin dashboard at `/admin` for reviewing donations, changing campaign goals/descriptions, and updating bank details.
- SQLite database and SQLite-backed admin sessions persist on the server.
- Password hashing, HTTP security headers, secure/HTTP-only session cookies, CSRF protection on admin mutations, and rate limits on login and donation submission.

## Requirements
- Node.js 20 or newer
- npm

## First-time setup
1. Extract the project and open its folder in a terminal.
2. Install packages:
   ```bash
   npm install
   ```
3. Create your environment file:
   - Windows PowerShell: `Copy-Item .env.example .env`
   - macOS/Linux: `cp .env.example .env`
4. Generate a password hash (use a strong password of at least 12 characters):
   ```bash
   npm run admin:hash -- "your-strong-admin-password"
   ```
5. Copy the resulting bcrypt hash into `ADMIN_PASSWORD_HASH` in `.env`. Change `ADMIN_USERNAME` if desired. Set `SESSION_SECRET` to a long random value (at least 32 characters).
6. Check `BANK_NAME`, `ACCOUNT_NUMBER`, and `ACCOUNT_NAME` in `.env`. The provided defaults are the bank details supplied for this project; you can change them in the admin dashboard later.
7. Start the server:
   ```bash
   npm start
   ```
8. Open `http://localhost:3000` for the public website and `http://localhost:3000/admin` for the admin dashboard.

## Donation workflow
1. A donor transfers money to the displayed account.
2. They submit the campaign, amount, name, email and optional transfer reference.
3. The record is stored as pending and does not affect public totals.
4. You independently check your bank app/statement.
5. Approve the matching record in `/admin`. Only then will the campaign's raised total and supporter count increase.

**Never approve a donation based only on a donor's claim or screenshot. Verify the credit in your own bank account first.** Reject incorrect/unmatched submissions. The site does not hold money or verify transfers automatically.

## Deployment
Deploy to a Node.js host that supports persistent disk storage (for example, a VPS or a persistent-volume service). Set all `.env` variables in the host's environment settings. Use `NODE_ENV=production`, a strong unique `SESSION_SECRET`, and HTTPS. The SQLite database and session database are written to `../givehope-private-data` relative to the app directory, outside the static website directory. You can set `DATA_DIR` to an absolute persistent-disk path on your host. Back up this directory regularly.

Do not deploy this SQLite version to a serverless/static-only host or an ephemeral filesystem: its data may be lost or unavailable between instances. For multi-instance scaling, migrate to a managed database later (not Supabase unless you choose it).

## Admin password reset
Generate a new bcrypt hash with `npm run admin:hash -- "your-new-strong-password"`, update `ADMIN_PASSWORD_HASH` in the host environment, and restart the service. Never commit `.env` or share the hash/password.
