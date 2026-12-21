# SMS gateway admin

Use /admin/dashboard (or /) to view SMS requests by application. Select a request ID to open its Logs tab. Both views refresh every five seconds. The filter lists configured application IDs and IDs with recorded history. Applications use an HTTP API, so this list represents identities rather than live connections.

## Configure the backend

Use one running gateway process. Provision a MySQL database and put its connection URL in backend/.env:

```dotenv
DATABASE_URL="mysql://sms_user:URL_ENCODED_PASSWORD@localhost:3306/sms_gateway"
ADMIN_COOKIE_SECURE=false
```

Use ADMIN_COOKIE_SECURE=false for local HTTP. Set it to true when deploying with HTTPS. Keep the application and device credentials. From backend run:

```sh
npm ci --include=dev
npx prisma generate
npx prisma migrate deploy
npm run build
npm start
```

Admin logins are stored in the database as salted scrypt hashes. For an existing installation, the first backend startup imports the legacy ADMIN_USERNAME / ADMIN_PASSWORD values once; then remove those two lines from backend/.env. To migrate them and remove the lines immediately, run `npm run admin:migrate-env` from backend after applying migrations. For a fresh install or additional accounts, run `npm run admin:create` in an interactive terminal. In Docker, use `docker compose exec -it backend npm run admin:create`.

The gateway records accepted SMS jobs and their status transitions starting when auditing is enabled. The live queue stays in memory. The database stores application, job ID, timestamps, statuses, modem reference or failure detail. The gateway writes history asynchronously. A database outage or abrupt process termination can leave gaps. On startup, unfinished records from an earlier process are marked unknown. With all dashboard settings omitted, the gateway continues in its original memory-only mode.

## Run the panel

From frontend run `npm ci` and `npm run dev`, or use Docker Compose. Open http://localhost:8501/ and sign in with a database admin account. Your session lasts up to eight hours and ends on sign-out or a backend restart. The interface is built with React and Next.js.

Set GATEWAY_ORIGIN in frontend/.env.local to the backend address reachable from Next.js (default http://127.0.0.1:8500). Docker uses http://backend:8500. All gateway endpoints use the /api prefix; admin operations are under /api/admin, and the frontend proxies /api requests to the backend. For Socket.IO, local frontend ports 3000 and 3400 connect directly to port 5400 to avoid development proxy resets. Set NEXT_PUBLIC_SOCKET_URL to override this; leave it unset in production when the reverse proxy serves the frontend and backend on one HTTPS origin.
