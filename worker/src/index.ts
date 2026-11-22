import { DurableObject } from 'cloudflare:workers';
import mongoose, { Schema } from 'mongoose';

interface Env {
  BOOKINGS_DB: DurableObjectNamespace;
  MONGODB_URI: string;
  RAZORPAY_KEY_ID: string;
  RAZORPAY_KEY_SECRET: string;
  BREVO_API_KEY: string;
  ADMIN_PIN: string;
  ALLOWED_ORIGIN?: string;
}

type BookingInput = Record<string, unknown>;

const bookingSchema = new Schema({
  customerName: String, customerEmail: String, customerPhone: String,
  route: String, tripType: String, vehicleType: String, specificVehicle: String,
  date: String, time: String, passengers: Number, price: Number,
  paymentId: { type: String, unique: true, sparse: true },
  orderId: { type: String, unique: true, sparse: true },
  dateTo: String, requirements: String, bookedAt: { type: Date, default: Date.now },
  status: { type: String, default: 'Confirmed' },
  driverName: { type: String, default: '' }, driverPhone: { type: String, default: '' },
  carNumber: { type: String, default: '' }
}, { timestamps: true });

/** One Durable Object keeps the MongoDB connection warm between Worker requests. */
export class BookingsDatabase extends DurableObject<Env> {
  private Booking: mongoose.Model<any>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
  }

  private async connect() {
    if (mongoose.connection.readyState !== 1) await mongoose.connect(this.env.MONGODB_URI);
  }

  async fetch(request: Request): Promise<Response> {
    try {
      await this.connect();
      const { action, payload } = await request.json<any>();
      if (action === 'create') {
        const booking = await this.Booking.create(payload);
        return json({ booking: booking.toObject() });
      }
      if (action === 'list') return json({ bookings: await this.Booking.find().sort({ createdAt: -1 }).lean() });
      if (action === 'refund') {
        await this.Booking.findOneAndUpdate({ paymentId: payload.paymentId }, { status: 'Cancelled' });
        return json({ ok: true });
      }
      if (action === 'assignDriver') {
        const booking = await this.Booking.findOneAndUpdate({ orderId: payload.orderId }, {
          driverName: payload.driverName, driverPhone: payload.driverPhone, carNumber: payload.carNumber, status: 'Driver Assigned'
        }, { new: true }).lean();
        return json({ booking });
      }
      return json({ message: 'Unknown database action' }, 400);
    } catch (error) {
      console.error('Database error', error);
      return json({ message: 'Database unavailable' }, 503);
    }
  }
}

const json = (body: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
});

function cors(request: Request, env: Env): HeadersInit {
  const origin = request.headers.get('Origin');
  const allowed = env.ALLOWED_ORIGIN || 'https://www.mtstravelsindia.com';
  return { 'access-control-allow-origin': origin === allowed ? origin : allowed, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'Content-Type,X-Admin-Pin', 'vary': 'Origin' };
}

function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]!));
}

function bookingRecord(data: BookingInput, paymentId: string, orderId: string) {
  return {
    customerName: data.name, customerEmail: data.email, customerPhone: data.phone,
    route: data.direction || 'Wedding Car Rental', tripType: data.tripType || 'Event Booking',
    vehicleType: data.vehicleType || 'Luxury Class', specificVehicle: data.specificVehicle || data.carName || 'Premium Vehicle',
    date: data.date || data.dateFrom, time: data.time || 'TBD', passengers: data.passengers || null,
    price: data.price || 0, paymentId, orderId, dateTo: data.dateTo || '', requirements: data.requirements || '', status: 'Confirmed'
  };
}

function customerEmail(data: BookingInput) {
  return `<h2>Booking Confirmed</h2><p>Hi <strong>${escapeHtml(data.name)}</strong>, your payment of <strong>₹${escapeHtml(data.price)}</strong> was received.</p><h3>Trip summary</h3><p><strong>Route:</strong> ${escapeHtml(data.direction || 'Wedding Car Rental')}<br><strong>Vehicle:</strong> ${escapeHtml(data.specificVehicle || data.carName || 'Premium Vehicle')}<br><strong>Date:</strong> ${escapeHtml(data.date || data.dateFrom)}<br><strong>Time:</strong> ${escapeHtml(data.time || 'TBD')}</p><p>MTS Travels India</p>`;
}

function adminEmail(data: BookingInput) {
  return `<h2>New paid booking</h2><p><strong>${escapeHtml(data.name)}</strong> (${escapeHtml(data.phone)}, ${escapeHtml(data.email)}) paid ₹${escapeHtml(data.price)}.</p><p>${escapeHtml(data.direction || 'Wedding Car Rental')} — ${escapeHtml(data.date || data.dateFrom)}</p>`;
}

function driverEmail(customerName: string, driverName: string, driverPhone: string, carNumber: string) {
  return `<h2>Driver assigned</h2><p>Hi <strong>${escapeHtml(customerName)}</strong>, your driver is <strong>${escapeHtml(driverName)}</strong> (${escapeHtml(driverPhone)}), vehicle <strong>${escapeHtml(carNumber)}</strong>.</p><p>MTS Travels India</p>`;
}

async function sendEmail(env: Env, to: string, subject: string, htmlContent: string) {
  if (!env.BREVO_API_KEY) throw new Error('Brevo API key is not configured');
  const response = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { accept: 'application/json', 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ sender: { name: 'MTS Travels India', email: 'info@mtstravelsindia.com' }, to: [{ email: to }], subject, htmlContent }) });
  if (!response.ok) throw new Error(`Brevo rejected email: ${response.status}`);
}

async function razorpay(env: Env, path: string, body?: unknown) {
  const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
  const response = await fetch(`https://api.razorpay.com/v1${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error(`Razorpay request failed: ${response.status}`);
  return response.json<any>();
}

async function validSignature(orderId: string, paymentId: string, signature: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${orderId}|${paymentId}`));
  const actual = Array.from(new Uint8Array(bytes)).map(x => x.toString(16).padStart(2, '0')).join('');
  if (actual.length !== signature.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) mismatch |= actual.charCodeAt(i) ^ signature.charCodeAt(i);
  return mismatch === 0;
}

async function db(env: Env, action: string, payload: unknown) {
  return env.BOOKINGS_DB.get(env.BOOKINGS_DB.idFromName('primary')).fetch('https://bookings.internal', { method: 'POST', body: JSON.stringify({ action, payload }) });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/ping') return new Response('MTS API is awake', { headers });
    try {
      if (request.method === 'POST' && url.pathname === '/api/create-order') {
        const { amount, receipt } = await request.json<any>();
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return json({ success: false, message: 'Invalid amount' }, 400, headers);
        const order = await razorpay(env, '/orders', { amount: Math.round(Number(amount) * 100), currency: 'INR', receipt: String(receipt || `receipt_${Date.now()}`).slice(0, 40) });
        return json({ success: true, order }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/verify-payment') {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, bookingData } = await request.json<any>();
        if (!await validSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, env.RAZORPAY_KEY_SECRET)) return json({ success: false, message: 'Invalid signature.' }, 400, headers);
        const saved = await db(env, 'create', bookingRecord(bookingData, razorpay_payment_id, razorpay_order_id));
        if (!saved.ok) return json({ success: false, message: 'Payment verified, but booking storage is unavailable. Contact support.' }, 503, headers);
        await Promise.all([sendEmail(env, String(bookingData.email), `Booking Confirmed: ${bookingData.direction || 'MTS Travels'}`, customerEmail(bookingData)), sendEmail(env, 'mtstravelshelp@gmail.com', `PAID BOOKING: ${bookingData.name}`, adminEmail(bookingData))]);
        return json({ success: true, message: 'Payment verified successfully' }, 200, headers);
      }
      if (request.method === 'GET' && url.pathname === '/api/bookings') {
        if (request.headers.get('X-Admin-Pin') !== env.ADMIN_PIN) return json({ success: false, message: 'Unauthorized' }, 401, headers);
        const response = await db(env, 'list', {}); return new Response(response.body, { status: response.status, headers: { ...headers, 'content-type': 'application/json' } });
      }
      if (request.method === 'POST' && url.pathname === '/api/refund-booking') {
        if (request.headers.get('X-Admin-Pin') !== env.ADMIN_PIN) return json({ success: false, message: 'Unauthorized' }, 401, headers);
        const { paymentId, totalAmount } = await request.json<any>(); const amount = Math.round(Number(totalAmount) * 80);
        await razorpay(env, `/payments/${encodeURIComponent(paymentId)}/refund`, { amount, notes: { reason: 'Customer Cancellation - 20% Cancellation Fee Applied' } });
        await db(env, 'refund', { paymentId }); return json({ success: true, message: `Refunded ₹${(amount / 100).toFixed(2)}` }, 200, headers);
      }
      if (request.method === 'POST' && url.pathname === '/api/assign-driver') {
        if (request.headers.get('X-Admin-Pin') !== env.ADMIN_PIN) return json({ success: false, message: 'Unauthorized' }, 401, headers);
        const payload = await request.json<any>(); const response = await db(env, 'assignDriver', payload);
        if (!response.ok) return json({ success: false, message: 'Could not update booking' }, 503, headers);
        await sendEmail(env, payload.customerEmail, 'Your Driver Details - MTS Travels', driverEmail(payload.customerName, payload.driverName, payload.driverPhone, payload.carNumber));
        return json({ success: true, message: 'Driver assigned and email sent!' }, 200, headers);
      }
      return json({ message: 'Not found' }, 404, headers);
    } catch (error) {
      console.error('Request failed', error);
      return json({ success: false, message: 'Service temporarily unavailable' }, 500, headers);
    }
  }
} satisfies ExportedHandler<Env>;
