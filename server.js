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

// 🚨 SCHEMA UPDATED: Added driver fields, status, and `{ timestamps: true }`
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
    dateTo: String,
    requirements: String,
    bookedAt: { type: Date, default: Date.now },
    // --- NEW ADMIN DASHBOARD FIELDS ---
    status: { type: String, default: 'Confirmed' },
    driverName: { type: String, default: '' },
    driverPhone: { type: String, default: '' },
    carNumber: { type: String, default: '' }
}, { timestamps: true }); // 👈 THIS FIXES THE "N/A" DATE FILTER ISSUE

const Booking = mongoose.model('Booking', bookingSchema);

// ==========================================
// 2. PAYMENT SETUP
// ==========================================
const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,         
    key_secret: process.env.RAZORPAY_KEY_SECRET, 
});

// ==========================================
// 3. EMAIL SETUP (Brevo API)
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
        console.log("💰 SUCCESSFUL PAYMENT RECEIVED!");
        
        try {
            const newBooking = new Booking({
                customerName: bookingData.name,
                customerEmail: bookingData.email,
                customerPhone: bookingData.phone,
                route: bookingData.direction || 'Wedding Car Rental',
                tripType: bookingData.tripType || 'Event Booking',
                vehicleType: bookingData.vehicleType || 'Luxury Class',
                specificVehicle: bookingData.specificVehicle || bookingData.carName || 'Premium Vehicle',
                date: bookingData.date || bookingData.dateFrom, 
                time: bookingData.time || 'TBD',
                passengers: bookingData.passengers || null,
                price: bookingData.price || 0,
                paymentId: razorpay_payment_id,
                orderId: razorpay_order_id,
                dateTo: bookingData.dateTo || '',
                requirements: bookingData.requirements || '',
                status: 'Confirmed'
            });

            await newBooking.save(); 
            console.log("💾 Booking securely saved to MongoDB!");
        } catch (dbError) {
            console.error("❌ Database Save Error:", dbError);
        }

        // Customer Email
        const customerHtml = `
            <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 30px 15px; margin: 0;">
                <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 10px rgba(0,0,0,0.05); border: 1px solid #e2e8f0;">
                    <tr>
                        <td align="center" style="background-color: #111827; padding: 0; border-bottom: 4px solid #ffc800;">
<<<<<<< Updated upstream
                            <img src="https://res.cloudinary.com/dbqkbgol3/image/upload/v1774901084/ChatGPT_Image_Mar_23_2026_02_08_20_AM_gay0ec.png" alt="MTS Travels India" width="600" style="display: block; width: 100%; height: auto; border: 0;" />
=======
                            <img src="https://collection.cloudinary.com/dbqkbgol3/32dd895d1fba9063cacab1f6befcd58a" alt="MTS Travels India" width="600" style="display: block; width: 100%; height: auto; border: 0;" />
>>>>>>> Stashed changes
                        </td>
                    </tr>
                    <tr>
                        <td style="padding: 40px 30px;">
                            <h2 style="color: #111827; margin-top: 0;">Booking Confirmed! ✅</h2>
                            <p style="font-size: 16px; color: #4b5563; line-height: 1.5;">Hi <strong>${bookingData.name}</strong>,<br><br>Thank you for choosing MTS Travels India. We have successfully received your payment of <strong>₹${bookingData.price || '0'}</strong>. Your booking is officially confirmed.</p>
                            
                            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 25px; border-radius: 8px; margin-top: 25px;">
                                <h3 style="color: #0F8A7C; margin-top: 0; border-bottom: 2px solid #0F8A7C; padding-bottom: 8px; display: inline-block;">Your Trip Summary</h3>
                                
                                <table width="100%" style="font-size: 15px; color: #334155; line-height: 2;">
                                    <tr>
                                        <td width="40%"><strong>Route/Service:</strong></td>
                                        <td style="color: #111827; font-weight: 600;">${bookingData.direction || 'Wedding Car Rental'}</td>
                                    </tr>
                                    <tr>
                                        <td><strong>Trip Type:</strong></td>
                                        <td style="color: #111827; font-weight: 600; text-transform: capitalize;">${bookingData.tripType ? bookingData.tripType.replace('_', ' ') : 'Event Booking'}</td>
                                    </tr>
                                    <tr>
                                        <td><strong>Vehicle:</strong></td>
                                        <td style="color: #111827; font-weight: 600;">${bookingData.specificVehicle || bookingData.carName || 'Premium Vehicle'}</td>
                                    </tr>
                                    <tr>
                                        <td><strong>Start Date:</strong></td>
                                        <td style="color: #111827; font-weight: 600;">${bookingData.date || bookingData.dateFrom}</td>
                                    </tr>
                                    ${bookingData.dateTo ? `<tr><td><strong>End Date:</strong></td><td style="color: #111827; font-weight: 600;">${bookingData.dateTo}</td></tr>` : ''}
                                    ${bookingData.time ? `<tr><td><strong>Pickup Time:</strong></td><td style="color: #111827; font-weight: 600;">${bookingData.time}</td></tr>` : ''}
                                    ${bookingData.passengers ? `<tr><td><strong>Passengers:</strong></td><td style="color: #111827; font-weight: 600;">${bookingData.passengers}</td></tr>` : ''}
                                    ${bookingData.requirements ? `<tr><td><strong>Requirements:</strong></td><td style="color: #111827; font-weight: 600;">${bookingData.requirements}</td></tr>` : ''}
                                </table>
                            </div>

                            <div style="margin-top: 25px;">
                                <h4 style="color: #111827; margin-bottom: 10px;">Contact Details Provided:</h4>
                                <p style="margin: 0; color: #4b5563;"><strong>Phone:</strong> ${bookingData.phone}</p>
                                <p style="margin: 5px 0 0 0; color: #4b5563;"><strong>Email:</strong> ${bookingData.email}</p>
                            </div>

                            <div style="background-color: #fffbeb; border-left: 4px solid #f59e0b; padding: 15px; margin-top: 25px; border-radius: 0 4px 4px 0;">
                                <p style="margin: 0; color: #92400e; font-size: 14px;"><strong>Next Steps:</strong> Our team will assign a driver and share their contact details with you shortly before your scheduled pickup time.</p>
                            </div>

                            <p style="color: #64748b; font-size: 14px; margin-top: 30px; text-align: center;">Need to make a change? Call or WhatsApp us at <strong>+91 72176 67160</strong>.</p>
                        </td>
                    </tr>
                </table>
            </div>`;

        // Admin Email
        const adminHtml = `
            <div style="font-family: Arial, sans-serif; background-color: #f4f4f5; padding: 20px;">
                <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-top: 6px solid #10b981; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); padding: 30px;">
                    <h2 style="color: #047857; margin-top: 0;">🚨 New Paid Booking Received!</h2>
                    <p style="font-size: 16px; color: #374151;">A new booking has been successfully paid and recorded.</p>
                    
                    <div style="background-color: #f9fafb; padding: 20px; border-radius: 6px; margin-top: 20px;">
                        <h3 style="margin-top: 0; color: #111827; font-size: 18px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px;">Customer Details</h3>
                        <p style="margin: 5px 0;"><strong>Name:</strong> ${bookingData.name}</p>
                        <p style="margin: 5px 0;"><strong>Phone:</strong> <a href="tel:${bookingData.phone}" style="color: #2563eb;">${bookingData.phone}</a></p>
                        <p style="margin: 5px 0;"><strong>Email:</strong> ${bookingData.email}</p>
                    </div>

                    <div style="background-color: #f9fafb; padding: 20px; border-radius: 6px; margin-top: 20px;">
                        <h3 style="margin-top: 0; color: #111827; font-size: 18px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px;">Trip Details</h3>
                        <p style="margin: 5px 0;"><strong>Amount Paid:</strong> <span style="color: #047857; font-weight: bold; font-size: 16px;">₹${bookingData.price || '0'}</span></p>
                        <p style="margin: 5px 0;"><strong>Route/Service:</strong> ${bookingData.direction || 'Wedding Car Rental'}</p>
                        <p style="margin: 5px 0;"><strong>Trip Type:</strong> ${bookingData.tripType ? bookingData.tripType.replace('_', ' ') : 'Event Booking'}</p>
                        <p style="margin: 5px 0;"><strong>Vehicle:</strong> ${bookingData.specificVehicle || bookingData.carName || 'Premium Vehicle'}</p>
                        <p style="margin: 5px 0;"><strong>Date:</strong> ${bookingData.date || bookingData.dateFrom}</p>
                        ${bookingData.dateTo ? `<p style="margin: 5px 0;"><strong>End Date:</strong> ${bookingData.dateTo}</p>` : ''}
                        ${bookingData.time ? `<p style="margin: 5px 0;"><strong>Time:</strong> ${bookingData.time}</p>` : ''}
                    </div>
                </div>
            </div>`;

        await sendEmail(bookingData.email, `Booking Confirmed: ${bookingData.direction || 'Wedding Car Rental'}`, customerHtml);
        await sendEmail('mtstravelshelp@gmail.com', `🚨 PAID BOOKING: ${bookingData.name} - ${bookingData.direction || 'Wedding Car Rental'}`, adminHtml);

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
        const allBookings = await Booking.find().sort({ createdAt: -1 }); // 👈 Updated to sort by exact creation time
        res.json({ success: true, bookings: allBookings });
    } catch (error) {
        console.error("Error fetching data:", error);
        res.status(500).json({ success: false, message: "Failed to fetch bookings" });
    }
});

// --- API 4: CANCEL & REFUND 80% (Admin Dashboard) ---
app.post('/api/refund-booking', async (req, res) => {
    const { paymentId, totalAmount } = req.body;
    const refundAmount = totalAmount * 0.80; 

    try {
        // Razorpay API expects the amount in paise (multiply by 100)
        await razorpay.payments.refund(paymentId, {
            amount: Math.round(refundAmount * 100), 
            notes: { reason: "Customer Cancellation - 20% Cancellation Fee Applied" }
        });
        
        // Update database
        await Booking.findOneAndUpdate({ paymentId }, { status: 'Cancelled' });
        
        res.json({ success: true, message: `Successfully refunded ₹${refundAmount.toFixed(2)}` });
    } catch (error) {
        console.error("Refund Error:", error);
        res.status(500).json({ success: false, message: "Refund failed via Razorpay." });
    }
});

// --- API 5: ASSIGN DRIVER & NOTIFY CUSTOMER (Admin Dashboard) ---
app.post('/api/assign-driver', async (req, res) => {
    const { orderId, driverName, driverPhone, carNumber, customerEmail, customerName } = req.body;

    try {
        // 1. Update the booking in MongoDB
        await Booking.findOneAndUpdate(
            { orderId: orderId },
            { 
                driverName, 
                driverPhone, 
                carNumber, 
                status: 'Driver Assigned' 
            }
        );

        // 2. The Email Template
        const driverHtml = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
                <div style="background-color: #111827; padding: 20px; text-align: center; border-bottom: 4px solid #ffc800;">
                    <h2 style="color: #ffffff; margin: 0;">Driver Assigned! 🚖</h2>
                </div>
                <div style="padding: 30px; background-color: #ffffff;">
                    <p style="font-size: 16px; color: #4b5563;">Hi <strong>${customerName}</strong>,</p>
                    <p style="font-size: 16px; color: #4b5563; line-height: 1.5;">Your ride is coming up soon! Here are your driver and vehicle details. Please contact the driver directly to coordinate the exact pickup point.</p>
                    
                    <div style="background-color: #f8fafc; border-left: 4px solid #0F8A7C; padding: 20px; margin: 25px 0; border-radius: 4px; border-top: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0;">
                        <p style="margin: 5px 0; font-size: 16px; color: #1e293b;"><strong>Driver Name:</strong> ${driverName}</p>
                        <p style="margin: 10px 0; font-size: 16px; color: #1e293b;"><strong>Driver Phone:</strong> <a href="tel:${driverPhone}" style="color: #2563eb; font-weight: bold;">${driverPhone}</a></p>
                        <p style="margin: 10px 0 5px 0; font-size: 16px; color: #1e293b;"><strong>Vehicle Number:</strong> <span style="background-color: #ffc800; padding: 4px 8px; border-radius: 4px; font-weight: bold; color: #111827;">${carNumber.toUpperCase()}</span></p>
                    </div>

                    <p style="color: #64748b; font-size: 14px; text-align: center; margin-top: 30px;">Have a safe and comfortable journey with MTS Travels!</p>
                </div>
            </div>
        `;

        // 3. Send the email
        await sendEmail(customerEmail, `Your Driver Details inside! - MTS Travels`, driverHtml);

        res.json({ success: true, message: "Driver assigned and email sent!" });
    } catch (error) {
        console.error("Error assigning driver:", error);
        res.status(500).json({ success: false, message: "Failed to assign driver." });
    }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Secure Server running on port ${PORT}`));