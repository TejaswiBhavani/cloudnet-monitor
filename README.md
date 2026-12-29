# CloudNet Monitor

Watches the devices on a network over SNMP, draws the network as a live map, and tells you which fault caused an outage instead of sending one alert per device.

It starts with a simulated office network of 12 devices, so you can try everything without owning a switch.

![Overview page with the live network map](docs/overview.jpg)

## Try it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run build
npm start
```

Open http://localhost:3001 and choose **Explore the demo**. Open a device, choose **Simulate a fault**, and the monitor finds it within a minute.

To change settings and add devices, create your own account on the first screen. It is saved on your computer, so you use the same username and password next time. Forgot the password? Stop the app and run `npm run reset-password`.

## What it does

- **Polls real devices.** SNMP v1 and v2c: response time, CPU, memory, and traffic, errors and state for every interface. It recognizes Cisco, HP and Aruba, Juniper, Fortinet and H3C devices and reads their own CPU and memory values. Everything else is read through the standard MIBs.
- **Finds the cause of an outage.** Each device knows what it is connected through. If a switch fails, you get one critical alert for the switch, and the devices behind it are marked as out of reach because of it.
- **Learns what is normal.** A running average and spread per device and metric flag readings that are unusual for that device, even below any fixed limit.
- **Forecasts capacity.** It fits a line through the past day of memory and link use, and says when they will reach 90%. It stays silent if the trend is not steady.
- **Updates live** over a WebSocket. The map shows how busy each link is.
- **Alert rules** with a limit, a duration and a severity. Alerts can go to Slack, Discord or any webhook.
- **Availability reports** to print or download as CSV, and a `/metrics` address for Prometheus.
- **Accounts** with three roles: viewer, operator and administrator.

![Core switch down: one critical alert, 11 devices grouped under it](docs/outage.jpg)

## The simulated network

The 12 demo devices are real SNMP agents running on local ports. The monitor polls them exactly as it would poll hardware, so the numbers go through the whole system. Only the devices and their first 24 hours of history are invented.

**This computer** is in the list too, and it is real: its processor, memory and network traffic are read live. Delete it, or set `MONITOR_THIS_COMPUTER=false`, if you don't want it.

Set `DEMO_MODE=false` to turn the simulated devices off before you first start the app for real use.

## Monitor your own devices

1. Turn on SNMP on the device, and allow this server's address to read it.
2. Sign in as the administrator, and choose **Devices**, then **Add device**.
3. Set **Reached through** to the device it is plugged into. This is what makes the cause of an outage clear.

SNMP v1 and v2c send their community string without encryption, so keep the monitor on a trusted network. SNMP v3 is not supported yet.

## Settings

Copy `backend/.env.example` to `backend/.env`. Every setting is optional.

| Setting | What it does |
| --- | --- |
| `ADMIN_PASSWORD` | Creates the first account, named `admin`, with this password. Needed on a hosted server, where nobody can use the first-time screen |
| `JWT_SECRET` | Signs the sign-ins. Without it, the app makes one and keeps it in the database |
| `MONITOR_THIS_COMPUTER` | `false` leaves out the computer the app runs on |
| `DEMO_MODE` | `false` removes the simulated network and the demo sign-in |
| `DATABASE_URL` | A PostgreSQL address. Without it, a built-in database is used |
| `EMBEDDED_DB_DIR` | Folder for the built-in database, `backend/data` by default. `memory` saves nothing, which is the default on a hosted server |
| `POLL_INTERVAL_SECONDS` | How often to poll, 15 by default |
| `ALERT_WEBHOOK_URL` | Where to send alerts |
| `PROMETHEUS_TOKEN` | Turns on `/metrics`, with this as the bearer token |

## Deploy

**Docker**, with PostgreSQL: set `POSTGRES_PASSWORD`, `ADMIN_PASSWORD` and `JWT_SECRET`, then run `docker compose up --build`.

**Render**: [create a Blueprint from this repository](https://render.com/deploy?repo=https://github.com/TejaswiBhavani/cloudnet-monitor). It makes one free web service that runs the demo. To sign in there, use the name `admin` and the `ADMIN_PASSWORD` that Render created, shown on the service's Environment page.

## How it is built

```mermaid
flowchart LR
  D[Network devices] -- SNMP --> P[Polling engine]
  S[Simulated devices] -- SNMP --> P
  P --> A[Alerts, anomaly detection, forecasts]
  P --> DB[(PostgreSQL or built-in database)]
  A --> DB
  DB --> API[Express API]
  P -- WebSocket --> UI[React dashboard]
  API --> UI
  API --> M[Prometheus]
  A --> W[Webhook]
```

- `backend/`: Node.js, Express, net-snmp, PostgreSQL. With no database address it uses [PGlite](https://pglite.dev), which is PostgreSQL running inside the app.
- `frontend/`: React, TypeScript, Vite, Material UI, TanStack Query, D3 and Recharts.

## Develop

```bash
npm run dev     # API on port 3001, dashboard on port 3000, both reload on change
npm test
npm run lint
```

The backend tests start the whole system and poll the simulated devices over SNMP. Reading real devices was checked against recordings of Cisco, HP, Aruba, Juniper, Fortinet, Palo Alto, MikroTik, Synology and other devices from the [LibreNMS](https://github.com/librenms/librenms) project, and their published correct values. Set `TEST_DATABASE_URL` to run them on an empty PostgreSQL database instead of the built-in one.

## License

[MIT](LICENSE)
