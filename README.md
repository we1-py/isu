# ESP32 MQTT + LINE + Supabase + Render

## 1. MQTT contract

The ESP32 publishes numeric payloads to separate temperature and humidity topics every 10 seconds. The ESP32 subscribes to an LED command topic, with payloads `0`, `1`, `2`. This project does not change ESP32 firmware. If the device publishes combined JSON or uses different formats, adjust `processReading` in `server.js`.

## 2. Database

Create a free Supabase project. Open SQL Editor, paste and run `schema.sql`. Under project connection settings, copy the PostgreSQL connection URI (use a pooler URI when necessary for IPv4 compatibility). Set `DATABASE_URL` as a Render environment variable. Use TLS and follow your database provider's certificate recommendations.

## 3. LINE

From your existing Messaging API channel obtain the long-lived channel access token and your personal LINE user ID (not the channel ID). Configure `LINE_CHANNEL_ACCESS_TOKEN` and `LINE_USER_ID`. Your user must be a friend of the official account. Never put tokens in the webpage or GitHub.

## 4. Render

Create a private GitHub repository with these files. In Render select New > Web Service, connect the repo, runtime Node, build command `npm install`, start command `npm start`, instance Free. Set all environment variables from `.env.example` using your actual values. Use `MQTT_URL=mqtts://hostname:8883` for MQTT TLS TCP; the Broker must be publicly reachable. A `wss://` MQTT endpoint is also supported by MQTT.js. Do not use localhost unless Broker runs in the same container.

## 5. Use

Visit your `https://...onrender.com` URL, enter `DASHBOARD_PASSWORD`, click Login. Set thresholds and use LED buttons. Search history in 31-day intervals and download CSV.

## Important limitations

Render free web service sleeps after 15 minutes without inbound web traffic. MQTT inbound messages received via an outbound connection do not reliably prevent sleep. Missing measurements and missed LINE alerts are possible. Do not use this for safety-critical 24/7 monitoring. Free Render disks are ephemeral; use Supabase for storage. Supabase free database quotas and inactivity policy apply.

Each topic message is stored as a separate row, so temperature and humidity may occupy different rows. Graph lines are independent. The last-known reading is held in process memory and resets after restart. LINE state is persisted, but notification delivery has at-most-once behavior on transition: failures are logged, not automatically retried. Threshold changes take effect on the next reading. This is a single-device, single-admin teaching prototype; no device acknowledgment is available for LED commands.

## Test checklist

1. `/health` reports service running.
2. ESP32 publishes numeric values to configured topics; Render Logs shows MQTT connected.
3. Dashboard values change within about 10 seconds.
4. LED buttons publish the exact strings 0/1/2.
5. Set temperature limit below current temperature; next reading sends one alert.
6. Wait multiple readings; no repeat alert.
7. Set temperature limit above current temperature; next reading sends recovery.
8. Query last 24 hours and export CSV.
9. Inspect `notifications` table if LINE is not delivered.
