# PawsRescue environments: a practical walkthrough

## 1. The idea: three separate notebooks

Development is your practice notebook. Staging is the team's rehearsal notebook. Production is the real customer notebook. The code can be the same; the settings decide which notebook it reads and writes.

The frontend is the screen; the backend handles requests; MongoDB stores records:

    Browser → frontend's VITE_API_URL → backend → backend's MONGODB_URI → database

Creating a user or animal saves into the database used by the receiving backend. Environment names do not route data by themselves. Even a backend named "staging" would write into production if someone gave it a production MongoDB URI. Always check the URI's database name.

No records are copied when you change environments. A staging user does not automatically exist in production.

## 2. Who chooses APP_ENV?

You or the deployment service choose it BEFORE the backend starts. It is not inferred from a Git branch, a public URL, or the contents of the three files.

In backend package.json:

    npm run dev                 → APP_ENV=development
    npm run dev:staging         → APP_ENV=staging
    npm run dev:production      → APP_ENV=production
    npm run start:development   → APP_ENV=development, without automatic reload
    npm run start:staging       → APP_ENV=staging, without automatic reload
    npm run start:production    → APP_ENV=production, NODE_ENV=production

For example, `APP_ENV=staging node --watch src/app.js` means "give this process an APP_ENV setting of staging, then start it."

src/config/environment.js reads that setting first and loads the matching file from the backend root:

    development → .env.development
    staging     → .env.staging
    production  → .env.production

When APP_ENV is absent, NODE_ENV=production selects production. Otherwise the default is development. Invalid environment names stop startup.

Do not put APP_ENV inside these files expecting it to choose its own file. That would be like putting the address of a house inside the house and expecting it to guide you there. The command supplies the address first.

Next: choose one command for the environment you want. Stop a running backend with Ctrl+C before switching.

## 3. Backend files and what each setting means

Files are in pawsrescue-backend/:

- package.json: the startup commands above.
- src/config/environment.js: selects the file, checks required settings, supplies cookie settings.
- src/app.js: loads configuration first and allows the frontend URL through CORS.
- src/config/database.js: connects MongoDB using MONGODB_URI.
- src/routes/auth.js: uses shared cookie options for signup, login, and logout.
- .env.development, .env.staging, .env.production: private configuration files.
- .env.example: safe template that new engineers receive through Git.

Each private file needs:

    PORT=7000
    MONGODB_URI=<connection string for this environment>
    JWT_SECRET=<secret for this environment>
    FRONTEND_URL=http://localhost:5173
    COOKIE_SECURE=false
    COOKIE_SAME_SITE=lax

The angle-bracket text is an instruction to replace, not a working value.

Existing local settings:

| File | Port | Database |
| --- | --- | --- |
| .env.development | 7000 | pawsrescue_dev |
| .env.staging | 7001 | pawsrescue_staging |
| .env.production | 7000 | pawsrescue |

Existing database credentials were preserved. Production FRONTEND_URL is a placeholder: https://your-domain.com. Replace it before deployment. Development and production both use port 7000, so do not run them there simultaneously.

Next: keep local development/staging FRONTEND_URL as http://localhost:5173 if that is your browser address. If Vite uses another port, stop the conflicting process or update FRONTEND_URL and restart the backend.

## 4. How the frontend picks a file without a URL in .env

Frontend selection is separate from backend selection. Vite reads the mode chosen by the command:

| Frontend command | Mode/file | Current API address |
| --- | --- | --- |
| npm run dev | development / .env.development | http://localhost:7000 |
| npm run dev:staging | staging / .env.staging | http://localhost:7001 |
| npm run dev:production | production / .env.production | https://api.your-domain.com (placeholder) |
| npm run build | production / .env.production | production address |
| npm run build:production | production / .env.production | production address |
| npm run build:staging | staging / .env.staging | staging address |

These commands live in frontend package.json. The staging scripts pass --mode staging. Vite's normal dev command defaults to development and its normal build command defaults to production.

Vite still reads .env if present, but the selected .env.<mode> takes priority for the same setting. An environment variable supplied by your terminal or hosting build service has higher priority. .env.local and .env.<mode>.local can also provide overrides; check those if results are unexpected.

The original frontend .env now only contains a comment. It does not need VITE_API_URL because the selected mode file supplies it. src/constants/api.ts reads that value and all API callers use it.

Next: restart Vite after changing env files. For a deployed site, rebuild and redeploy: Vite puts the API address into the generated JavaScript at build time. Changing a hosting variable after the build does not change an already-built frontend.

Never put MONGODB_URI or JWT_SECRET in frontend files. VITE_ settings are public browser configuration.

## 5. Run development on your laptop

Terminal 1:

    cd "/Users/rupeshsharma21/Desktop/web projects/pawsrescue/pawsrescue-backend"
    npm install
    npm run dev

Terminal 2:

    cd "/Users/rupeshsharma21/Desktop/web projects/pawsrescue/pawsrescue-frontend"
    npm install
    npm run dev

Next: open the frontend address printed by Vite (normally http://localhost:5173). Sign up and create a clearly named test animal. Check pawsrescue_dev in MongoDB. You need a development account; staging accounts are separate.

## 6. Switch to staging on your laptop

Stop both processes with Ctrl+C. In the backend terminal:

    npm run dev:staging

In the frontend terminal:

    npm run dev:staging

Next: refresh the browser and log in with a staging account. Requests should go to http://localhost:7001 and records should appear in pawsrescue_staging. If testing multiple environments on localhost, log out and back in after switching because browser cookies can overlap across ports.

Frontend mode does not switch a backend that is already running. You must start the matching backend too.

## 7. Deploy production for real visitors

You need a public frontend address and a public backend address. Example addresses below are placeholders, not existing deployments.

A. Deploy the backend. In the backend hosting service's environment settings, set:

    APP_ENV=production
    NODE_ENV=production
    MONGODB_URI=<production connection string ending in /pawsrescue>
    JWT_SECRET=<production-only random secret>
    FRONTEND_URL=https://your-domain.com
    COOKIE_SECURE=true
    COOKIE_SAME_SITE=lax

Use `npm start` as its start command, with APP_ENV supplied above. Alternatively use `npm run start:production`. Allow the hosting platform to supply PORT when it requires that. Environment variables provided by the host take precedence over dotenv file values. Private .env files are ignored by Git and need not be uploaded when the host supplies all required settings.

Next: configure MongoDB network access so the hosted backend can connect, and give its database user access to the production database. Check backend deployment logs for successful database connection and environment production. Do not print credentials in logs.

B. Deploy the frontend. In the frontend hosting service's build settings, set:

    VITE_API_URL=https://api.your-domain.com

Use build command `npm run build:production` and publish directory `dist`. If building locally instead, replace the placeholder in frontend .env.production first. The hosting build variable overrides that placeholder when building on the host.

Next: rebuild/deploy, open the real website, and check the browser Network panel to confirm requests go to the real public backend. localhost must not be used for a public site's API: it refers to each visitor's own computer.

C. Cookies: for HTTPS deployments, COOKIE_SECURE must be true. A frontend such as https://www.example.com and API such as https://api.example.com can use lax because they share a site. For unrelated sites (for example different hosting-provider domains), set COOKIE_SAME_SITE=none and COOKIE_SECURE=true on the backend. Browser third-party cookie restrictions can still affect unrelated sites; using a shared parent domain is preferable. CORS FRONTEND_URL must exactly match the frontend origin, including scheme and port, without a path or trailing slash.

Next: verify signup, login, refresh while logged in, and logout on the actual domains. Changes to backend settings require restarting/redeploying the backend.

D. Once the production frontend calls the production backend, normal signups and animal posts save automatically into pawsrescue. No special production API routes are needed. Coordinate any production verification records deliberately because they are real data.

## 8. Deploy a separate online staging environment

Keep production running. Create separate staging backend and frontend deployments.

Staging backend settings:

    APP_ENV=staging
    NODE_ENV=production
    MONGODB_URI=<staging connection string ending in /pawsrescue_staging>
    JWT_SECRET=<staging-only secret>
    FRONTEND_URL=https://staging.your-domain.com
    COOKIE_SECURE=true
    COOKIE_SAME_SITE=lax

Start with npm start. NODE_ENV=production here means deployed Node runtime behavior; APP_ENV=staging still selects the staging database configuration.

Staging frontend build settings:

    VITE_API_URL=https://staging-api.your-domain.com

Build with npm run build:staging and publish dist. If building locally, replace the localhost URL in frontend .env.staging with the hosted staging API address first (or supply a build-time environment variable).

Next: test on the staging website and check pawsrescue_staging. Both deployments stay live independently. Deploying code to production does not move staging records into production.

## 9. A new backend engineer joins: where do secrets come from?

Git provides source code and .env.example. It intentionally does not provide backend .env.development, .env.staging, or .env.production. Your backend .gitignore already excludes them.

The engineer should:

1. Clone the repositories and run npm install in each.
2. In the backend, run `cp .env.example .env.development`.
3. Obtain a development MongoDB connection string through your company's approved password manager or secret manager, with access granted by an administrator. Or use a local MongoDB installation with the localhost URI in the template.
4. Generate an independent local JWT secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and paste it into their local .env.development. Do not commit or post the output. This command only prints a value; it does not edit the file.
5. Use npm run dev in both repositories, then create their own development account.

The JWT secret signs login tokens. Every backend instance serving the SAME deployed environment needs the same secret so tokens work across instances. Independent local environments can have different secrets. Rotating a deployed JWT secret makes existing tokens fail verification, so plan for users to log in again.

An administrator manages staging credentials separately and gives access only to engineers who need it. Production credentials should normally stay in the deployment platform/secret manager, with access limited to authorized staff and deployment automation. Use separate MongoDB users with permissions limited to the appropriate database; merely using different database names with one powerful shared credential does not isolate access.

Next: establish a shared password/secret manager and a short onboarding checklist. Never put backend secrets in Git, frontend VITE_ settings, screenshots, or the Markdown guide. If a credential was previously committed, ignoring it now does not remove Git history; rotate it and handle repository history separately.

## 10. Quick checks when something seems wrong

- Wrong database: check the backend startup command, its APP_ENV, and the database name in the effective MONGODB_URI. Host/shell variables override file values.
- Wrong API: inspect the browser Network panel and the frontend mode/build variable. Rebuild if deployed.
- Connection refused: check the backend is running on the port the frontend calls.
- Browser CORS error: compare the actual frontend origin with backend FRONTEND_URL.
- Login disappears: check matching cookie settings, HTTPS, and domain layout; clear old localhost cookies when switching environments.
- Missing configuration: backend startup now stops with the missing variable's name rather than running with incomplete settings.

Reference for Vite mode/file selection: https://vite.dev/guide/env-and-mode

## 11. Toolchain note

Verification succeeded with the installed dependencies, but Vite warned that the current Node 20.18.2 is older than its supported minimum. Use Node 20.19+ or 22.12+ for local work and hosting builds. No live database writes or production deployments were performed as part of this configuration change.

## AWS deployment checks

Use Node 24 and a clean checkout. Run `npm ci`, `npm test` and `npm audit`.
Build the Dockerfile from the backend root. The container listens on port 7000
by default. Use GET /health for the target group and terminate HTTPS at the
load balancer. Restrict inbound app traffic to the load balancer security group.

- Set FRONTEND_URL to the real HTTPS browser origin with no path or trailing
  slash. Set COOKIE_SECURE=true and choose COOKIE_SAME_SITE as described above.
- Inject JWT_SECRET and MONGODB_URI from separate AWS Secrets Manager secrets
  for each environment. Grant the deployment role access only to its secrets.
  Never use build arguments or upload local environment files.
- Generate each JWT_SECRET with `openssl rand -hex 64`. Update all instances
  together and restart them on rotation. Previously issued cookies become invalid.
- Revoke historical Atlas credentials. Give each environment a dedicated user
  with readWrite on its own database only. Restrict database network access
  to the application network. Test with staging data before switching traffic.
- When using a reverse proxy, set TRUSTED_PROXY_CIDRS to the comma-separated
  private subnet CIDRs of trusted proxies only. Otherwise the login limiter
  sees the proxy as one client. The limiter is per process. Use an AWS WAF
  rate rule for a fleet-wide limit.
- Browser writes require the configured Origin. Cookie-based API clients
  must also send that Origin. Sign in again after key rotation.
