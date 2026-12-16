interface Env { BOOKINGS_DB: D1Database; RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string; BREVO_API_KEY: string; ADMIN_PIN: string; ALLOWED_ORIGIN?: string; PRIVATE_TEST_TOKEN?: string; PRIVATE_TEST_EMAIL?: string; PRIVATE_TEST_EXPIRES_AT?: string; }
type BookingInput = Record<string, unknown>;
type Booking = { name: string; email: string; phone: string; direction: string; tripType: string; vehicleType: string; specificVehicle: string; date: string; time: string; passengers: number; price: number; dateTo: string; requirements: string; };
const basePrices: Record<string, number> = { Delhi: 3499, Mussoorie: 1199, Rishikesh: 1799, Haridwar: 1799, Nainital: 4499, Shimla: 3999, Chandigarh: 2999, Manali: 7499, Jammu: 8499, Agra: 5499, Ghaziabad: 3499, Faridabad: 3499, Gurugram: 3799, Mathura: 4999, Uttarkashi: 4499, Roorkee: 1499, Saharanpur: 1999, Noida: 3499, 'Greater Noida': 3699, Jaipur: 6499 };
class ValidationError extends Error {}

// Kept as a harmless export so Cloudflare can retire the old MongoDB object safely.
export class BookingsDatabase {}

const securityHeaders: HeadersInit = { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8', 'permissions-policy': 'camera=(), geolocation=(), microphone=()', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' };
const json = (body: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(body), { status, headers: { ...securityHeaders, ...headers } });

function cors(request: Request, env: Env): HeadersInit {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGIN || 'https://www.mtstravelsindia.com').split(',').map(value => value.trim());
  return { ...securityHeaders, ...(origin && allowed.includes(origin) ? { 'access-control-allow-origin': origin } : {}), 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'Content-Type,X-Admin-Pin', vary: 'Origin' };
}
function escapeHtml(value: unknown) { return String(value ?? '').replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]!)); }
function text(value: unknown, field: string, max: number, required = true) { const result = typeof value === 'string' ? value.trim() : ''; if ((required && !result) || result.length > max) throw new ValidationError(`Invalid ${field}`); return result; }
function authoritativePrice(input: BookingInput, env: Env) {
  const tripType = text(input.tripType, 'trip type', 80), vehicleType = text(input.vehicleType, 'vehicle type', 80);
  const fare = standardFare(input, tripType, vehicleType);
  // Private ₹1 demo: a real route and car booking, priced at ₹1 only for a valid, unexpired token.
  if (input.privateTestToken) {
    const recipient = text(input.email, 'email', 254).toLowerCase(), token = text(input.privateTestToken, 'test access', 128);
    const expiresAt = Number(env.PRIVATE_TEST_EXPIRES_AT);
    if (!env.PRIVATE_TEST_TOKEN || !env.PRIVATE_TEST_EMAIL || token !== env.PRIVATE_TEST_TOKEN || recipient !== env.PRIVATE_TEST_EMAIL.toLowerCase() || !Number.isFinite(expiresAt) || Date.now() > expiresAt) throw new ValidationError('Private test is unavailable');
    return 1;
  }
  return fare;
}
function standardFare(input: BookingInput, tripType: string, vehicleType: string) {
  if (tripType === 'bike_rental') {
    const match = text(input.direction, 'rental duration', 80).match(/^(\d{1,2}) (Hour|Hours|Day|Days) Rental$/);
    if (vehicleType !== 'bike' || !match) throw new ValidationError('Invalid bike rental');
    const quantity = Number(match[1]);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 30) throw new ValidationError('Invalid rental duration');
    return quantity * (match[2].startsWith('Hour') ? 99 : 499);
  }
  if (!['one_way', 'round_trip'].includes(tripType) || !['sedan', 'muv'].includes(vehicleType)) throw new ValidationError('Online payment is unavailable for this booking');
  const from = text(input.from, 'origin', 80), to = text(input.to, 'destination', 80);
  const city = to === 'Dehradun' ? from : from === 'Dehradun' ? to : '';
  const base = basePrices[city];
  if (!base) throw new ValidationError('Online payment is unavailable for this route');
  return (base + (vehicleType === 'muv' ? 1200 : 0)) * (tripType === 'round_trip' ? 2 : 1);
}
function bookingFrom(data: unknown, env: Env): Booking {
  if (!data || typeof data !== 'object') throw new ValidationError('Invalid booking');
  const input = data as BookingInput, email = text(input.email, 'email', 254), phone = text(input.phone, 'phone', 20), price = authoritativePrice(input, env), passengers = Number(input.passengers);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Invalid email');
  if (!/^[0-9+() -]{7,20}$/.test(phone)) throw new ValidationError('Invalid phone');
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 60) throw new ValidationError('Invalid passengers');
  return { name: text(input.name, 'name', 100), email, phone, direction: text(input.direction, 'route', 200), tripType: text(input.tripType, 'trip type', 80), vehicleType: text(input.vehicleType, 'vehicle type', 80), specificVehicle: text(input.specificVehicle || input.carName, 'vehicle', 120), date: text(input.date || input.dateFrom, 'date', 32), time: text(input.time, 'time', 32), passengers, price, dateTo: text(input.dateTo, 'return date', 32, false), requirements: text(input.requirements, 'requirements', 1000, false) };
}
function bookingValues(data: Booking, paymentId: string, orderId: string) { return [crypto.randomUUID(), data.name, data.email, data.phone, data.direction, data.tripType, data.vehicleType, data.specificVehicle, data.date, data.time, data.passengers, data.price, paymentId, orderId, data.dateTo, data.requirements]; }
const emailLogo = `<img src="https://www.mtstravelsindia.com/images/brand/favicon.png" width="72" height="72" alt="MTS Travels India" style="display:block;margin:0 auto 16px;border:0;outline:none;border-radius:12px;" />`;
function emailLayout(content: string) { return `<div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,sans-serif;color:#1f2937;"><div style="max-width:560px;margin:0 auto;padding:28px;background:#ffffff;border-radius:16px;border:1px solid #e5e7eb;">${emailLogo}${content}<p style="margin:24px 0 0;color:#64748b;font-size:13px;">MTS Travels India</p></div></div>`; }
function customerEmail(data: Booking) { return emailLayout(`<h2 style="margin:0 0 16px;">Booking Confirmed</h2><p>Hi <strong>${escapeHtml(data.name)}</strong>, your payment of <strong>₹${escapeHtml(data.price)}</strong> was received.</p><h3>Trip summary</h3><p><strong>Route:</strong> ${escapeHtml(data.direction)}<br><strong>Vehicle:</strong> ${escapeHtml(data.specificVehicle)}<br><strong>Date:</strong> ${escapeHtml(data.date)}<br><strong>Time:</strong> ${escapeHtml(data.time)}</p>`); }
function adminEmail(data: Booking) { return emailLayout(`<h2 style="margin:0 0 16px;">New paid booking</h2><p><strong>${escapeHtml(data.name)}</strong> (${escapeHtml(data.phone)}, ${escapeHtml(data.email)}) paid ₹${escapeHtml(data.price)}.</p><p>${escapeHtml(data.direction)} — ${escapeHtml(data.date)}</p>`); }
function driverEmail(customerName: string, driverName: string, driverPhone: string, carNumber: string) { return emailLayout(`<h2 style="margin:0 0 16px;">Driver assigned</h2><p>Hi <strong>${escapeHtml(customerName)}</strong>, your driver is <strong>${escapeHtml(driverName)}</strong> (${escapeHtml(driverPhone)}), vehicle <strong>${escapeHtml(carNumber)}</strong>.</p>`); }
async function sendEmail(env: Env, to: string, subject: string, htmlContent: string) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error('Invalid email recipient');
  const response = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { accept: 'application/json', 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ sender: { name: 'MTS Travels India', email: 'info@mtstravelsindia.com' }, to: [{ email: to }], subject, htmlContent }) });
  if (!response.ok) throw new Error(`Brevo rejected email: ${response.status}`);
}
async function razorpay(env: Env, path: string, body?: unknown) {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error(`Razorpay request failed: ${response.status}`);
  return response.json<any>();
}
async function validSignature(orderId: string, paymentId: string, signature: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${orderId}|${paymentId}`));
  const actual = Array.from(new Uint8Array(bytes)).map(value => value.toString(16).padStart(2, '0')).join('');
  if (actual.length !== signature.length) return false;
  let mismatch = 0; for (let index = 0; index < actual.length; index++) mismatch |= actual.charCodeAt(index) ^ signature.charCodeAt(index);
  return mismatch === 0;
}
function clientId(request: Request) { return (request.headers.get('CF-Connecting-IP') || 'unknown').replace(/[^0-9a-fA-F:.]/g, '').slice(0, 64); }
async function withinRateLimit(env: Env, bucket: string, maximum: number, windowMs: number) {
  const now = Date.now();
  await env.BOOKINGS_DB.prepare(`INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END, reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END`).bind(bucket, now + windowMs, now, now).run();
  const result = await env.BOOKINGS_DB.prepare('SELECT count FROM rate_limits WHERE bucket=?').bind(bucket).first<{ count: number }>();
  return (result?.count || 0) <= maximum;
}
function validRazorpayId(value: unknown, prefix: string) { return typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9]+$`).test(value); }

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env), url = new URL(request.url), visitor = clientId(request);
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method === 'GET' && url.pathname === '/ping') return new Response('MTS API is awake', { headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
    if (request.method === 'GET' && url.pathname === '/api/payment-config') return json({ keyId: env.RAZORPAY_KEY_ID }, 200, headers);
    try {
      if (request.method === 'POST' && url.pathname === '/api/create-order') {
        if (!await withinRateLimit(env, `order:${visitor}`, 10, 60_000)) return json({ success: false, message: 'Too many requests' }, 429, headers);
        const booking = bookingFrom((await request.json<any>()).bookingData, env);
        const order = await razorpay(env, '/orders', { amount: Math.round(booking.price * 100), currency: 'INR', receipt: `mts_${crypto.randomUUID().replaceAll('-', '').slice(0, 28)}` });
        return json({ success: true, order }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/verify-payment') {
        if (!await withinRateLimit(env, `verify:${visitor}`, 10, 60_000)) return json({ success: false, message: 'Too many requests' }, 429, headers);
        const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature, bookingData } = await request.json<any>();
        if (!validRazorpayId(orderId, 'order') || !validRazorpayId(paymentId, 'pay') || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return json({ success: false, message: 'Invalid payment data.' }, 400, headers);
        const booking = bookingFrom(bookingData, env);
        if (!await validSignature(orderId, paymentId, signature, env.RAZORPAY_KEY_SECRET)) return json({ success: false, message: 'Invalid signature.' }, 400, headers);
        if (await env.BOOKINGS_DB.prepare('SELECT id FROM bookings WHERE payment_id=?').bind(paymentId).first()) return json({ success: true, message: 'Payment already verified' }, 200, headers);
        const [order, payment] = await Promise.all([razorpay(env, `/orders/${encodeURIComponent(orderId)}`), razorpay(env, `/payments/${encodeURIComponent(paymentId)}`)]);
        const expectedAmount = Math.round(booking.price * 100);
        if (order.amount !== expectedAmount || order.currency !== 'INR' || payment.order_id !== orderId || payment.amount !== expectedAmount || payment.currency !== 'INR' || payment.status !== 'captured') return json({ success: false, message: 'Payment could not be confirmed.' }, 400, headers);
        await env.BOOKINGS_DB.prepare('INSERT INTO bookings (id,customer_name,customer_email,customer_phone,route,trip_type,vehicle_type,specific_vehicle,trip_date,trip_time,passengers,price,payment_id,order_id,date_to,requirements) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...bookingValues(booking, paymentId, orderId)).run();
        await Promise.all([sendEmail(env, booking.email, `Booking Confirmed: ${booking.direction}`, customerEmail(booking)), sendEmail(env, 'mtstravelshelp@gmail.com', `PAID BOOKING: ${booking.name}`, adminEmail(booking))]);
        return json({ success: true, message: 'Payment verified successfully' }, 200, headers);
      }
      const pin = request.headers.get('X-Admin-Pin') || '';
      if (pin !== env.ADMIN_PIN) {
        if (!await withinRateLimit(env, `admin-fail:${visitor}`, 5, 10 * 60_000)) return json({ success: false, message: 'Too many failed attempts' }, 429, headers);
        return json({ success: false, message: 'Unauthorized' }, 401, headers);
      }
      if (!await withinRateLimit(env, `admin:${visitor}`, 60, 60_000)) return json({ success: false, message: 'Too many requests' }, 429, headers);
      if (request.method === 'GET' && url.pathname === '/api/bookings') {
        const result = await env.BOOKINGS_DB.prepare('SELECT id AS _id, customer_name AS customerName, customer_email AS customerEmail, customer_phone AS customerPhone, route, trip_type AS tripType, vehicle_type AS vehicleType, specific_vehicle AS specificVehicle, trip_date AS date, trip_time AS time, passengers, price, payment_id AS paymentId, order_id AS orderId, date_to AS dateTo, requirements, status, driver_name AS driverName, driver_phone AS driverPhone, car_number AS carNumber, created_at AS createdAt FROM bookings ORDER BY created_at DESC LIMIT 100').all();
        return json({ success: true, bookings: result.results }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/refund-booking') {
        const { paymentId } = await request.json<any>();
        if (!validRazorpayId(paymentId, 'pay')) return json({ success: false, message: 'Invalid payment ID' }, 400, headers);
        const booking = await env.BOOKINGS_DB.prepare('SELECT status FROM bookings WHERE payment_id=?').bind(paymentId).first<{ status: string }>();
        if (!booking || booking.status === 'Cancelled') return json({ success: false, message: 'Booking cannot be refunded' }, 400, headers);
        const payment = await razorpay(env, `/payments/${encodeURIComponent(paymentId)}`);
        if (payment.status !== 'captured' || !Number.isInteger(payment.amount) || payment.amount < 125) return json({ success: false, message: 'Payment cannot be refunded' }, 400, headers);
        const amount = Math.floor(payment.amount * 0.8);
        await razorpay(env, `/payments/${encodeURIComponent(paymentId)}/refund`, { amount, notes: { reason: 'Customer Cancellation - 20% Cancellation Fee Applied' } });
        await env.BOOKINGS_DB.prepare("UPDATE bookings SET status='Cancelled', updated_at=CURRENT_TIMESTAMP WHERE payment_id=?").bind(paymentId).run();
        return json({ success: true, message: `Refunded ₹${(amount / 100).toFixed(2)}` }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/assign-driver') {
        const payload = await request.json<any>(), orderId = validRazorpayId(payload.orderId, 'order') ? payload.orderId : '', driverName = text(payload.driverName, 'driver name', 100), driverPhone = text(payload.driverPhone, 'driver phone', 20), carNumber = text(payload.carNumber, 'car number', 32);
        if (!orderId || !/^[0-9+() -]{7,20}$/.test(driverPhone)) return json({ success: false, message: 'Invalid driver details' }, 400, headers);
        const booking = await env.BOOKINGS_DB.prepare('SELECT customer_name AS name, customer_email AS email FROM bookings WHERE order_id=?').bind(orderId).first<{ name: string; email: string }>();
        if (!booking) return json({ success: false, message: 'Booking not found' }, 404, headers);
        await env.BOOKINGS_DB.prepare("UPDATE bookings SET driver_name=?, driver_phone=?, car_number=?, status='Driver Assigned', updated_at=CURRENT_TIMESTAMP WHERE order_id=?").bind(driverName, driverPhone, carNumber, orderId).run();
        await sendEmail(env, booking.email, 'Your Driver Details - MTS Travels', driverEmail(booking.name, driverName, driverPhone, carNumber));
        return json({ success: true, message: 'Driver assigned and email sent!' }, 200, headers);
      }
      return json({ message: 'Not found' }, 404, headers);
    } catch (error) {
      if (error instanceof ValidationError) return json({ success: false, message: 'Invalid booking data' }, 400, headers);
      console.error('MTS Worker request failed', { path: url.pathname });
      return json({ success: false, message: 'Service temporarily unavailable' }, 500, headers);
    }
  },
} satisfies ExportedHandler<Env>;
