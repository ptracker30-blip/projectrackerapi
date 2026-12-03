# projecTracker: backend

The server for projecTracker. It keeps the data, checks who is signed in and what they may do, stores uploaded files, and makes project backups.

Built with Express 5, Prisma 7 and Zod. The database is Postgres (on Neon), and files such as bills and drawings are kept on Cloudinary.

## Run it on your computer

1. Install the packages:
   ```
   npm install
   ```
2. Make a file called `.env` in this folder (see **Settings** below).
3. Set up the database and make the Prisma client:
   ```
   npx prisma migrate deploy
   npx prisma generate
   ```
4. Start it:
   ```
   npm run dev
   ```

It is ready when the log shows `Listening on :<port>`. Check http://localhost:4000/health, which should answer `{"status":"ok"}`.

The first admin account is made from `ADMIN_EMAIL` and `ADMIN_PASSWORD` when the server starts.

## Settings (`.env`)

| Name | What it is |
|---|---|
| `DATABASE_URL` | The Postgres connection string from Neon |
| `PORT` | The port to listen on, e.g. `4000` |
| `JWT_ACCESS_SECRET` | A long random text for signing logins |
| `ACCESS_TOKEN_TTL_MINUTES`, `REFRESH_TOKEN_TTL_DAYS`, `SESSION_MAX_DAYS` | How long a login lasts |
| `COOKIE_SAMESITE` | `none` when the frontend and backend are on different sites (as online) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | The first admin account |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_FOLDER` | Where uploaded files go |
| `RESEND_API_KEY`, `MAIL_FROM` | Sending emails (password reset codes) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Phone notifications |
| `APP_TIMEZONE` | e.g. `Asia/Kolkata` |

Never put `.env` in git. It is already in `.gitignore`.

## Changing the database

1. Edit `prisma/schema.prisma`.
2. Make a migration:
   ```
   npx prisma migrate dev --name what_changed
   ```
3. Online, run `npx prisma migrate deploy` (as part of the deploy).

Data is never deleted directly: items are archived first, and only archived items can be deleted.

## Where things are

| Folder | What is in it |
|---|---|
| `src/server.ts` | Starts the server |
| `src/app.ts` | Security settings and the list of routes |
| `src/modules/` | One folder per part of the app (see below) |
| `src/lib/`, `src/middleware/` | Shared helpers: login checks, permissions, uploads, errors |
| `prisma/` | The database layout and its migrations |
| `assets/fonts/` | The font used in PDF backups, so ₹ prints correctly |

**Modules:**
- `auth`, `password-reset`: signing in, signing up, password reset.
- `users`, `access`, `admin`: who can do what.
- `projects`: projects, the overview figures, project numbers and pins.
- `boqs`, `material-estimates`: the BOQ and Material estimate.
- `drawings`: project files.
- `material-purchases`: Materials and deliveries.
- `labour-simple`: Labour (attendance, bills, payments, subcontract, rate comparison).
- `equipment`: Equipment.
- `expenses`: General expenses.
- `audit`, `notifications`, `push`: recent activity and notifications.
- `backup`: project backup (ZIP, Excel, PDF), for admins only.

All routes start with `/api/v1`.

## Developer contact

Abhishek Kumar: [abhishekkp1721@hotmail.com](mailto:abhishekkp1721@hotmail.com)