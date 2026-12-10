const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    password: {
        type: String,
        required: true
    },
    role: {
        type: String,
        default: 'admin'
    },
    profilePhoto: {
        type: String, // Base64 encoded image (original portrait)
        default: null
    },
    avatarPhoto: {
        type: String, // Base64 encoded cropped avatar for navbar
        default: null
    },
    phone: {
        type: String,
        default: ''
    },
    email: {
        type: String,
        default: ''
    },
    name: {
        type: String,
        default: null
    },
    designation: {
        type: String,
        default: null
    },
    department: {
        type: String,
        default: null
    },
    mfa: {
        enabled: {
            type: Boolean,
            default: false
        },
        methods: {
            email: {
                type: Boolean,
                default: false
            },
            totp: {
                type: Boolean,
                default: false
            }
        },
        preferredMethod: {
            type: String,
            enum: ['totp', 'email'],
            default: 'totp'
        },
        totpSecretEncrypted: {
            type: String,
            default: null
        },
        totpTempSecretEncrypted: {
            type: String,
            default: null
        },
        totpVerifiedAt: {
            type: Date,
            default: null
        },
        lastTotpStep: {
            type: Number,
            default: null
        },
        emailSetupTarget: {
            type: String,
            default: null
        },
        emailSetupOtpHash: {
            type: String,
            default: null
        },
        emailSetupOtpExpiresAt: {
            type: Date,
            default: null
        },
        emailSetupLastSentAt: {
            type: Date,
            default: null
        },
        recoveryCodes: [{
            codeHash: {
                type: String,
                required: true
            },
            usedAt: {
                type: Date,
                default: null
            }
        }]
    }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
