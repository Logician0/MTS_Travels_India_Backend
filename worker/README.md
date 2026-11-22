# MTS Travels Cloudflare Worker

This Worker replaces the sleeping Render web service while retaining the existing MongoDB booking collection. It uses a Durable Object to reuse the MongoDB connection; this avoids a new connection on every request.

## Secrets (never commit)

Set these with `npx wrangler secret put <NAME>`: `MONGODB_URI`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `BREVO_API_KEY`, `ADMIN_PIN`, and `ALLOWED_ORIGIN`.

Deploy first as `mts-travels-api-staging`, verify `/ping`, Razorpay **test-mode** checkout, booking save, and the two transactional messages. Only then change the production Worker name/route and Vercel's `VITE_API_URL`.

## Current known blockers

The configured MongoDB SRV host does not resolve, so no deployment can save bookings until a valid Atlas connection string is supplied. Brevo's existing `MTS Travels India` API key is deactivated; create a new least-privilege transactional API key before e-mail testing.

## Security follow-up

The old API accepted an amount directly from the browser. The Worker validates amounts and payment signatures, but a production price catalogue/quote endpoint is still needed so the server, rather than the browser, determines the amount.
