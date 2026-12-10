const mongoose = require('mongoose');

const mfaChallengeSchema = new mongoose.Schema({
    tokenHash: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    mode: {
        type: String,
        enum: ['verify', 'enroll'],
        required: true
    },
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    username: {
        type: String,
        required: true
    },
    rememberMe: {
        type: Boolean,
        default: false
    },
    clientIp: {
        type: String,
        default: ''
    },
    userAgent: {
        type: String,
        default: ''
    },
    emailTarget: {
        type: String,
        default: ''
    },
    emailOtpHash: {
        type: String,
        default: null
    },
    emailOtpExpiresAt: {
        type: Date,
        default: null
    },
    lastEmailSentAt: {
        type: Date,
        default: null
    },
    resendCount: {
        type: Number,
        default: 0
    },
    totpTempSecretEncrypted: {
        type: String,
        default: null
    },
    attempts: {
        type: Number,
        default: 0
    },
    expiresAt: {
        type: Date,
        required: true
    }
}, { timestamps: true });

// Automatically remove expired MFA challenges via MongoDB TTL index
mfaChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('MfaChallenge', mfaChallengeSchema);
