interface Env { BOOKINGS_DB: D1Database; RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string; BREVO_API_KEY: string; ADMIN_PIN: string; ALLOWED_ORIGIN?: string; }
type BookingInput = Record<string, unknown>;
// Kept as a harmless export so Cloudflare can retire the old MongoDB object safely.
export class BookingsDatabase {}
const json = (body: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

function cors(request: Request, env: Env): HeadersInit {
  const origin = request.headers.get('Origin'); const allowed = env.ALLOWED_ORIGIN || 'https://www.mtstravelsindia.com';
  return { 'access-control-allow-origin': origin === allowed ? origin : allowed, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'Content-Type,X-Admin-Pin', vary: 'Origin' };
}
function escapeHtml(value: unknown) { return String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]!)); }
function bookingValues(data: BookingInput, paymentId: string, orderId: string) {
  return [crypto.randomUUID(), data.name, data.email, data.phone, data.direction || 'Wedding Car Rental', data.tripType || 'Event Booking', data.vehicleType || 'Luxury Class', data.specificVehicle || data.carName || 'Premium Vehicle', data.date || data.dateFrom || '', data.time || 'TBD', data.passengers || null, Number(data.price || 0), paymentId, orderId, data.dateTo || '', data.requirements || ''];
}
function customerEmail(data: BookingInput) { return `<h2>Booking Confirmed</h2><p>Hi <strong>${escapeHtml(data.name)}</strong>, your payment of <strong>₹${escapeHtml(data.price)}</strong> was received.</p><h3>Trip summary</h3><p><strong>Route:</strong> ${escapeHtml(data.direction || 'Wedding Car Rental')}<br><strong>Vehicle:</strong> ${escapeHtml(data.specificVehicle || data.carName || 'Premium Vehicle')}<br><strong>Date:</strong> ${escapeHtml(data.date || data.dateFrom)}<br><strong>Time:</strong> ${escapeHtml(data.time || 'TBD')}</p><p>MTS Travels India</p>`; }
function adminEmail(data: BookingInput) { return `<h2>New paid booking</h2><p><strong>${escapeHtml(data.name)}</strong> (${escapeHtml(data.phone)}, ${escapeHtml(data.email)}) paid ₹${escapeHtml(data.price)}.</p><p>${escapeHtml(data.direction || 'Wedding Car Rental')} — ${escapeHtml(data.date || data.dateFrom)}</p>`; }
function driverEmail(customerName: string, driverName: string, driverPhone: string, carNumber: string) { return `<h2>Driver assigned</h2><p>Hi <strong>${escapeHtml(customerName)}</strong>, your driver is <strong>${escapeHtml(driverName)}</strong> (${escapeHtml(driverPhone)}), vehicle <strong>${escapeHtml(carNumber)}</strong>.</p><p>MTS Travels India</p>`; }
async function sendEmail(env: Env, to: string, subject: string, htmlContent: string) {
  if (!env.BREVO_API_KEY) throw new Error('Brevo API key is not configured');
  const response = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { accept: 'application/json', 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ sender: { name: 'MTS Travels India', email: 'info@mtstravelsindia.com' }, to: [{ email: to }], subject, htmlContent }) });
  if (!response.ok) throw new Error(`Brevo rejected email: ${response.status}`);
}
async function razorpay(env: Env, path: string, body?: unknown) {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error(`Razorpay request failed: ${response.status}`); return response.json<any>();
}
async function validSignature(orderId: string, paymentId: string, signature: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${orderId}|${paymentId}`));
  const actual = Array.from(new Uint8Array(bytes)).map(x => x.toString(16).padStart(2, '0')).join(''); if (actual.length !== signature.length) return false;
  let mismatch = 0; for (let i = 0; i < actual.length; i++) mismatch |= actual.charCodeAt(i) ^ signature.charCodeAt(i); return mismatch === 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env), url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method === 'GET' && url.pathname === '/ping') return new Response('MTS API is awake', { headers });
    // Razorpay key IDs are publishable browser identifiers. Keep the secret key in a Worker secret.
    if (request.method === 'GET' && url.pathname === '/api/payment-config') return json({ keyId: env.RAZORPAY_KEY_ID }, 200, headers);
    try {
      if (request.method === 'POST' && url.pathname === '/api/create-order') {
        const { amount, receipt } = await request.json<any>();
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return json({ success: false, message: 'Invalid amount' }, 400, headers);
        return json({ success: true, order: await razorpay(env, '/orders', { amount: Math.round(Number(amount) * 100), currency: 'INR', receipt: String(receipt || `receipt_${Date.now()}`).slice(0, 40) }) }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/verify-payment') {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, bookingData } = await request.json<any>();
        if (!await validSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, env.RAZORPAY_KEY_SECRET)) return json({ success: false, message: 'Invalid signature.' }, 400, headers);
        const order = await razorpay(env, `/orders/${encodeURIComponent(razorpay_order_id)}`);
        if (order.amount !== Math.round(Number(bookingData.price) * 100)) return json({ success: false, message: 'Booking amount does not match the paid order.' }, 400, headers);
        await env.BOOKINGS_DB.prepare('INSERT INTO bookings (id,customer_name,customer_email,customer_phone,route,trip_type,vehicle_type,specific_vehicle,trip_date,trip_time,passengers,price,payment_id,order_id,date_to,requirements) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...bookingValues(bookingData, razorpay_payment_id, razorpay_order_id)).run();
        await Promise.all([sendEmail(env, String(bookingData.email), `Booking Confirmed: ${bookingData.direction || 'MTS Travels'}`, customerEmail(bookingData)), sendEmail(env, 'mtstravelshelp@gmail.com', `PAID BOOKING: ${bookingData.name}`, adminEmail(bookingData))]);
        return json({ success: true, message: 'Payment verified successfully' }, 200, headers);
      }
      if (request.headers.get('X-Admin-Pin') !== env.ADMIN_PIN) return json({ success: false, message: 'Unauthorized' }, 401, headers);
      if (request.method === 'GET' && url.pathname === '/api/bookings') {
        const result = await env.BOOKINGS_DB.prepare('SELECT id AS _id, customer_name AS customerName, customer_email AS customerEmail, customer_phone AS customerPhone, route, trip_type AS tripType, vehicle_type AS vehicleType, specific_vehicle AS specificVehicle, trip_date AS date, trip_time AS time, passengers, price, payment_id AS paymentId, order_id AS orderId, date_to AS dateTo, requirements, status, driver_name AS driverName, driver_phone AS driverPhone, car_number AS carNumber, created_at AS createdAt FROM bookings ORDER BY created_at DESC').all();
        return json({ success: true, bookings: result.results }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/refund-booking') {
        const { paymentId, totalAmount } = await request.json<any>(), amount = Math.round(Number(totalAmount) * 80);
        await razorpay(env, `/payments/${encodeURIComponent(paymentId)}/refund`, { amount, notes: { reason: 'Customer Cancellation - 20% Cancellation Fee Applied' } });
        await env.BOOKINGS_DB.prepare("UPDATE bookings SET status='Cancelled', updated_at=CURRENT_TIMESTAMP WHERE payment_id=?").bind(paymentId).run(); return json({ success: true, message: `Refunded ₹${(amount / 100).toFixed(2)}` }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/assign-driver') {
        const payload = await request.json<any>();
        await env.BOOKINGS_DB.prepare("UPDATE bookings SET driver_name=?, driver_phone=?, car_number=?, status='Driver Assigned', updated_at=CURRENT_TIMESTAMP WHERE order_id=?").bind(payload.driverName, payload.driverPhone, payload.carNumber, payload.orderId).run();
        await sendEmail(env, payload.customerEmail, 'Your Driver Details - MTS Travels', driverEmail(payload.customerName, payload.driverName, payload.driverPhone, payload.carNumber)); return json({ success: true, message: 'Driver assigned and email sent!' }, 200, headers);
      }
      return json({ message: 'Not found' }, 404, headers);
    } catch (error) { console.error('Request failed', error); return json({ success: false, message: 'Service temporarily unavailable' }, 500, headers); }
  }
} satisfies ExportedHandler<Env>;
