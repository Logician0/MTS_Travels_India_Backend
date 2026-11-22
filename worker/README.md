# MTS Travels Cloudflare Worker

This Worker replaces the sleeping Render web service and stores new bookings in Cloudflare D1, which is included in the Workers Free plan and does not idle like Render's free web service.

## Secrets (never commit)

Set these with `npx wrangler secret put <NAME>`: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `BREVO_API_KEY`, `ADMIN_PIN`, and `ALLOWED_ORIGIN`.

Deploy first as `mts-travels-api-staging`, verify `/ping`, Razorpay **test-mode** checkout, booking save, and the two transactional messages. Only then change the production Worker name/route and Vercel's `VITE_API_URL`.

## Current known blockers

The configured MongoDB SRV host does not resolve. Existing MongoDB bookings remain untouched and need an Atlas login before export/import into D1. Brevo's existing `MTS Travels India` API key is deactivated; create a new least-privilege transactional API key before e-mail testing.

## Security follow-up

The old API accepted an amount directly from the browser. The Worker validates amounts and payment signatures, but a production price catalogue/quote endpoint is still needed so the server, rather than the browser, determines the amount.
