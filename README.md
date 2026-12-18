# EcoTrack: Smart Waste Management and Monitoring System (Node.js + MySQL, Vercel-ready)

Residents track waste bins and request pickups; collectors complete pickups.
Stack: Node.js, Express, EJS, MySQL (`mysql2`). Runs locally and on Vercel.

## Pages
| Requirement | Route |
|---|---|
| Registration | `/register` |
| Login / Logout | `/login`, `/logout` |
| Data entry (add bin) | `/bins/new` |
| Display | `/dashboard` (bins), `/requests` (pickups) |
| Update | `/bins/:id/edit` |
| Delete | `/bins/:id/delete` (button on dashboard) |
| Transaction (resident + collector) | `/requests/:id/complete` |

**The transaction:** when a collector completes a resident's pickup, one MySQL transaction updates 4 tables
(`pickup_requests`, `collections`, `bins`, `users`) and rolls everything back if any step fails.

## Put it online (Vercel + free cloud MySQL)

Vercel runs the website but does not host MySQL, so you need a MySQL database in the cloud.
Aiven's free MySQL is being shut down, so use **TiDB Cloud Starter** (free, MySQL-compatible, no stored procedures or triggers needed by this app).

### 1. Create the database
1. Sign up at https://tidbcloud.com and create a **Starter** cluster.
2. Click **Connect** and choose "General" or "Node.js". Copy the **host, port, user and password**
   (generate the password there and save it).
3. Open the **SQL Editor** (or "Chat2Query"), create/select a database, e.g. `ecotrack`:
   ```sql
   CREATE DATABASE IF NOT EXISTS ecotrack;
   USE ecotrack;
   ```
4. Paste the whole contents of `database.sql` and run it. This creates the tables and demo accounts.

### 2. Push this folder to GitHub
Upload everything in this folder (including `api/`, `views/`, `public/`, `app.js`, `package.json`, `vercel.json`)
to a GitHub repository. Do **not** upload `node_modules` or `.env`.

### 3. Deploy on Vercel
1. Go to https://vercel.com, sign in with GitHub, click **Add New > Project**, pick your repository.
2. Leave the framework as **Other**. Do not change build settings.
3. Open **Environment Variables** and add:

   | Name | Value |
   |---|---|
   | `DB_HOST` | host from TiDB |
   | `DB_PORT` | port from TiDB (usually `4000`) |
   | `DB_USER` | user from TiDB |
   | `DB_PASSWORD` | password from TiDB |
   | `DB_NAME` | `ecotrack` |
   | `DB_SSL` | `true` |
   | `SESSION_SECRET` | any long random text |

4. Click **Deploy**. Your site will be at `https://your-project.vercel.app`; open `/login` in Chrome.

If you change environment variables later, redeploy (Deployments > ... > Redeploy).

## Run on your own computer
```
npm install
cp .env.example .env     # then fill it in; for local MySQL use DB_SSL=false
export $(grep -v '^#' .env | xargs) && npm start      # Windows: set the variables, then npm start
```
Open http://localhost:3000

## Demo accounts (password `password123`)
- Resident: `maria@ecotrack.test`
- Collector: `jose@ecotrack.test`

## Demo script
1. Register a resident, log in, add a bin (data entry), see it on the dashboard (display).
2. Update its fill level, delete a spare bin.
3. Go to Pickups and request a pickup.
4. Log in as the collector, enter the weight, click Complete (transaction).
5. Log in as the resident again: bin is empty, eco points increased.

## Security notes
Passwords hashed with bcrypt, prepared statements everywhere, output escaped by EJS, CSRF tokens on every form, signed session cookies.
