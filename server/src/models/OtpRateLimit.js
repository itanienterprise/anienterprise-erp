const mongoose = require('mongoose');

const otpRateLimitSchema = new mongoose.Schema({
    key: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    count: {
        type: Number,
        default: 0
    },
    lastSentAt: {
        type: Date,
        default: null
    },
    windowStart: {
        type: Date,
        required: true
    },
    expiresAt: {
        type: Date,
        required: true
    }
}, { timestamps: true });

// Automatically purge expired rate-limit buckets via MongoDB TTL index
otpRateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('OtpRateLimit', otpRateLimitSchema);
