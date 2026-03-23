require('dotenv').config(); // 🚨 UNLOCKS THE VAULT
const express = require('express');
const cors = require('cors');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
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
// 3. EMAIL SETUP (Updated for Render - IPv4 Fix)
// ==========================================
const transporter = nodemailer.createTransport({
    host: 'smtp.hostinger.com',
    port: 587,             
    secure: false,         
    auth: {
        user: process.env.EMAIL_USER, 
        pass: process.env.EMAIL_PASS  
    },
    tls: {                 
        rejectUnauthorized: false 
    },
    family: 4  // 👈 THE FIX: Forces IPv4 connection to bypass Render's IPv6 block
});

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

        const mailOptionsCustomer = {
            from: 'MTS Travels India <info@mtstravelsindia.com>',
            to: bookingData.email, 
            subject: `Booking Confirmed: ${bookingData.direction} - MTS Travels India`,
            html: `
                <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 30px 15px; margin: 0;">
                    <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 10px rgba(0,0,0,0.05); border: 1px solid #e2e8f0;">
                        
                        <tr>
                            <td align="center" style="background-color: #111827; padding: 0; border-bottom: 4px solid #ffc800;">
                                <a href="https://mtstravelsindia.com" target="_blank" style="display: block;">
                                    <img 
                                        src="https://i.ibb.co/ZRZp0j5z/Chat-GPT-Image-Mar-23-2026-02-08-20-AM.png" 
                                        alt="MTS Travels India - Booking Confirmed" 
                                        width="600" 
                                        style="display: block; width: 100%; max-width: 600px; height: auto; border: 0;"
                                    />
                                </a>
                            </td>
                        </tr>

                        <tr>
                            <td style="padding: 40px 30px;">
                                <p style="margin: 0 0 20px 0; font-size: 16px; color: #334155; line-height: 1.6;">
                                    Hi <strong>${bookingData.name}</strong>,<br><br>
                                    Thank you for choosing MTS Travels India. We have securely received your payment of <strong style="color: #059669; font-size: 18px;">₹${bookingData.price}</strong>. Your cab is officially booked! 🎉
                                </p>
                                
                                <div style="background-color: #f1f5f9; border-left: 4px solid #0F8A7C; border-radius: 6px; padding: 25px; margin: 30px 0;">
                                    <h3 style="margin: 0 0 15px 0; color: #0F8A7C; font-size: 18px; text-transform: uppercase; letter-spacing: 1px;">Trip Summary</h3>
                                    
                                    <table width="100%" border="0" cellpadding="8" cellspacing="0" style="font-size: 15px; color: #475569;">
                                        <tr>
                                            <td width="40%" style="border-bottom: 1px solid #e2e8f0;"><strong>Route:</strong></td>
                                            <td style="border-bottom: 1px solid #e2e8f0; color: #0f172a; font-weight: 500;">${bookingData.direction}</td>
                                        </tr>
                                        <tr>
                                            <td style="border-bottom: 1px solid #e2e8f0;"><strong>Date & Time:</strong></td>
                                            <td style="border-bottom: 1px solid #e2e8f0; color: #0f172a; font-weight: 500;">${bookingData.date} at ${bookingData.time}</td>
                                        </tr>
                                        <tr>
                                            <td style="border-bottom: 1px solid #e2e8f0;"><strong>Vehicle:</strong></td>
                                            <td style="border-bottom: 1px solid #e2e8f0; color: #0f172a; font-weight: 500;">${bookingData.specificVehicle} (${bookingData.vehicleType})</td>
                                        </tr>
                                        <tr>
                                            <td style="border-bottom: 1px solid #e2e8f0;"><strong>Trip Type:</strong></td>
                                            <td style="border-bottom: 1px solid #e2e8f0; color: #0f172a; font-weight: 500; text-transform: capitalize;">${bookingData.tripType.replace('_', ' ')}</td>
                                        </tr>
                                        <tr>
                                            <td><strong>Passengers:</strong></td>
                                            <td style="color: #0f172a; font-weight: 500;">${bookingData.passengers}</td>
                                        </tr>
                                    </table>
                                </div>

                                <p style="margin: 0 0 20px 0; font-size: 16px; color: #334155; line-height: 1.6;">
                                    <strong style="color: #111827;">What happens next?</strong><br>
                                    We will assign a professional driver for your trip and share their contact details and vehicle number with you shortly before your scheduled pickup.
                                </p>

                                <p style="margin: 0; font-size: 16px; color: #334155; line-height: 1.6;">
                                    Safe travels,<br>
                                    <strong style="color: #111827;">The MTS Travels Team</strong>
                                </p>
                            </td>
                        </tr>

                        <tr>
                            <td style="background-color: #f8fafc; padding: 30px; text-align: center; border-top: 1px solid #e2e8f0;">
                                <p style="margin: 0 0 10px 0; font-size: 14px; color: #64748b;">
                                    Need assistance? Call us 24/7 at <br>
                                    <a href="tel:+917217667160" style="color: #0F8A7C; text-decoration: none; font-size: 18px; font-weight: bold; display: inline-block; margin-top: 5px;">+91 72176 67160</a>
                                </p>
                                <p style="margin: 15px 0 0 0; font-size: 12px; color: #94a3b8;">
                                    © ${new Date().getFullYear()} MTS Travels India. All rights reserved.
                                </p>
                            </td>
                        </tr>
                    </table>
                </div>
            `
        };

        const mailOptionsAdmin = {
            from: 'MTS Website <info@mtstravelsindia.com>',
            to: 'mtstravelshelp@gmail.com', 
            subject: `🚨 NEW BOOKING: ${bookingData.direction} (₹${bookingData.price})`,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 2px solid #ffc800; border-radius: 10px;">
                    <h2 style="color: #d97706; margin-top: 0;">🚨 New Paid Booking Received!</h2>
                    
                    <h3 style="border-bottom: 1px solid #eee; padding-bottom: 5px;">Customer Details</h3>
                    <p><strong>Name:</strong> ${bookingData.name}</p>
                    <p><strong>Phone:</strong> <a href="tel:${bookingData.phone}">${bookingData.phone}</a></p>
                    <p><strong>Email:</strong> ${bookingData.email}</p>
                    <p><strong>Passengers:</strong> ${bookingData.passengers}</p>
                    
                    <h3 style="border-bottom: 1px solid #eee; padding-bottom: 5px;">Trip Details</h3>
                    <p><strong>Route:</strong> ${bookingData.direction}</p>
                    <p><strong>Trip Type:</strong> ${bookingData.tripType}</p>
                    <p><strong>Vehicle Requested:</strong> ${bookingData.specificVehicle} (${bookingData.vehicleType})</p>
                    <p><strong>Date:</strong> ${bookingData.date}</p>
                    <p><strong>Time:</strong> ${bookingData.time}</p>
                    
                    <h3 style="border-bottom: 1px solid #eee; padding-bottom: 5px;">Payment</h3>
                    <p><strong>Amount Paid:</strong> ₹${bookingData.price}</p>
                    <p><strong>Payment ID:</strong> ${razorpay_payment_id}</p>
                </div>
            `
        };

        transporter.sendMail(mailOptionsCustomer, (error, info) => {
            if (error) console.log("Customer Email Error:", error);
            else console.log("✅ Customer Receipt Sent!");
        });

        transporter.sendMail(mailOptionsAdmin, (error, info) => {
            if (error) console.log("Admin Email Error:", error);
            else console.log("✅ Admin Alert Sent to mtstravelshelp@gmail.com!");
        });

        res.json({ success: true, message: "Payment verified successfully" });
    } else {
        res.status(400).json({ success: false, message: "Invalid Signature." });
    }
});

// --- API 3: GET ALL BOOKINGS (Admin Only) ---
app.get('/api/bookings', async (req, res) => {
    const secretPin = req.query.pin;

    // ✅ Securely checking PIN from .env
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