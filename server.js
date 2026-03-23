require('dotenv').config(); // 🚨 UNLOCKS THE VAULT
const express = require('express');
const cors = require('cors');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const mongoose = require('mongoose'); 

const app = express();
app.use(cors()); 
app.use(express.json()); 

// ==========================================
// 0. KEEP-ALIVE PING ROUTE (For Cron Job)
// ==========================================
app.get('/ping', (req, res) => {
    res.status(200).send('Server is awake and running!');
});

// ==========================================
// 1. DATABASE SETUP
// ==========================================
mongoose.connect(process.env.MONGO_URI) 
    .then(() => console.log("📂 Connected to MongoDB Database!"))
    .catch((err) => console.log("❌ DB Connection Error:", err));

const bookingSchema = new mongoose.Schema({
    customerName: String,
    customerEmail: String,
    customerPhone: String,
    route: String,
    tripType: String,
    vehicleType: String,
    specificVehicle: String,
    date: String,
    time: String,
    passengers: Number,
    price: Number,
    paymentId: String,
    orderId: String,
    bookedAt: { type: Date, default: Date.now }
});

const Booking = mongoose.model('Booking', bookingSchema);

// ==========================================
// 2. PAYMENT SETUP
// ==========================================
const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,         
    key_secret: process.env.RAZORPAY_KEY_SECRET, 
});

// ==========================================
// 3. EMAIL SETUP (Brevo API - Firewall Proof)
// ==========================================
const sendEmail = async (to, subject, htmlContent) => {
    try {
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'accept': 'application/json',
                'api-key': process.env.BREVO_API_KEY,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: "MTS Travels India", email: "info@mtstravelsindia.com" },
                to: [{ email: to }],
                subject: subject,
                htmlContent: htmlContent
            })
        });
        const result = await response.json();
        console.log(`📩 Email to ${to}:`, result.messageId ? "✅ SUCCESS" : "❌ FAILED", result);
    } catch (error) {
        console.error("❌ Email API Error:", error);
    }
};

// --- API 1: CREATE AN ORDER ---
app.post('/api/create-order', async (req, res) => {
    try {
        const { amount, receipt } = req.body;
        const options = {
            amount: amount * 100, 
            currency: "INR",
            receipt: receipt || `receipt_${Date.now()}`,
        };
        const order = await razorpay.orders.create(options);
        res.json({ success: true, order });
    } catch (error) {
        console.error("Order Creation Error:", error);
        res.status(500).json({ success: false, message: "Something went wrong" });
    }
});

// --- API 2: VERIFY PAYMENT, SAVE DB, & SEND EMAILS ---
app.post('/api/verify-payment', async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, bookingData } = req.body;

    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSignature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET) 
        .update(body.toString())
        .digest('hex');

    if (expectedSignature === razorpay_signature) {
        console.log("================================");
        console.log("💰 SUCCESSFUL PAYMENT RECEIVED!");
        console.log("================================");
        
        try {
            const newBooking = new Booking({
                customerName: bookingData.name,
                customerEmail: bookingData.email,
                customerPhone: bookingData.phone,
                route: bookingData.direction,
                tripType: bookingData.tripType,
                vehicleType: bookingData.vehicleType,
                specificVehicle: bookingData.specificVehicle,
                date: bookingData.date,
                time: bookingData.time,
                passengers: bookingData.passengers,
                price: bookingData.price,
                paymentId: razorpay_payment_id,
                orderId: razorpay_order_id
            });

            await newBooking.save(); 
            console.log("💾 Booking securely saved to MongoDB!");
        } catch (dbError) {
            console.error("❌ Database Save Error:", dbError);
        }

        const customerHtml = `
            <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 30px 15px; margin: 0;">
                <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 10px rgba(0,0,0,0.05); border: 1px solid #e2e8f0;">
                    <tr>
                        <td align="center" style="background-color: #111827; padding: 0; border-bottom: 4px solid #ffc800;">
                            <img src="https://i.ibb.co/ZRZp0j5z/Chat-GPT-Image-Mar-23-2026-02-08-20-AM.png" alt="MTS Travels India" width="600" style="display: block; width: 100%; height: auto; border: 0;" />
                        </td>
                    </tr>
                    <tr>
                        <td style="padding: 40px 30px;">
                            <p style="font-size: 16px; color: #334155;">Hi <strong>${bookingData.name}</strong>,<br><br>Your cab is officially booked! We received your payment of <strong>₹${bookingData.price}</strong>.</p>
                            <div style="background-color: #f1f5f9; padding: 25px; border-radius: 6px;">
                                <h3 style="color: #0F8A7C;">Trip Summary</h3>
                                <p><strong>Route:</strong> ${bookingData.direction}</p>
                                <p><strong>Date:</strong> ${bookingData.date} at ${bookingData.time}</p>
                                <p><strong>Vehicle:</strong> ${bookingData.specificVehicle}</p>
                            </div>
                        </td>
                    </tr>
                </table>
            </div>`;

        const adminHtml = `
            <div style="font-family: Arial; padding: 20px; border: 2px solid #ffc800;">
                <h2 style="color: #d97706;">🚨 New Paid Booking!</h2>
                <p><strong>Name:</strong> ${bookingData.name}</p>
                <p><strong>Route:</strong> ${bookingData.direction}</p>
                <p><strong>Payment ID:</strong> ${razorpay_payment_id}</p>
            </div>`;

        // 🔥 Triggering the new Brevo API Emails
        await sendEmail(bookingData.email, `Booking Confirmed: ${bookingData.direction}`, customerHtml);
        await sendEmail('mtstravelshelp@gmail.com', `🚨 NEW BOOKING: ${bookingData.direction}`, adminHtml);

        res.json({ success: true, message: "Payment verified successfully" });
    } else {
        res.status(400).json({ success: false, message: "Invalid Signature." });
    }
});

// --- API 3: GET ALL BOOKINGS (Admin Only) ---
app.get('/api/bookings', async (req, res) => {
    const secretPin = req.query.pin;
    if (secretPin !== process.env.ADMIN_PIN) {
        return res.status(401).json({ success: false, message: "Unauthorized: Incorrect PIN" });
    }
    try {
        const allBookings = await Booking.find().sort({ bookedAt: -1 });
        res.json({ success: true, bookings: allBookings });
    } catch (error) {
        console.error("Error fetching data:", error);
        res.status(500).json({ success: false, message: "Failed to fetch bookings" });
    }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Secure Server running on port ${PORT}`));