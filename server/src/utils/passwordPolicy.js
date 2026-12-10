const crypto = require('crypto');

const PASSWORD_POLICY = {
    minLength: 8,
    requireUppercase: true,
    requireSpecialChar: true
};

const PASSWORD_POLICY_MESSAGE =
    'Password must be at least 8 characters long and include at least 1 uppercase letter and 1 special character.';

/**
 * Validate a password against ANI Enterprise ERP password policy:
 * - At least 8 characters
 * - At least 1 uppercase letter (A-Z)
 * - At least 1 special character (non-alphanumeric, non-whitespace)
 */
function validatePasswordPolicy(password) {
    if (typeof password !== 'string') {
        return {
            valid: false,
            message: PASSWORD_POLICY_MESSAGE,
            checks: { minLength: false, uppercase: false, specialChar: false }
        };
    }

    const checks = {
        minLength: password.length >= PASSWORD_POLICY.minLength,
        uppercase: /[A-Z]/.test(password),
        specialChar: /[^A-Za-z0-9\s]/.test(password)
    };

    const valid = checks.minLength && checks.uppercase && checks.specialChar;
    return {
        valid,
        message: valid ? '' : PASSWORD_POLICY_MESSAGE,
        checks
    };
}

/**
 * Cryptographically secure strong password generator guaranteed to satisfy password policy.
 * Generates 10 characters by default with uppercase, lowercase, digits, and special characters.
 */
function generateStrongPassword(length = 10) {
    const targetLen = Math.max(length, PASSWORD_POLICY.minLength);
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const special = '!@#$%&*?';
    const all = upper + lower + digits + special;

    const pick = (chars) => chars[crypto.randomInt(0, chars.length)];

    const chars = [
        pick(upper),
        pick(upper),
        pick(lower),
        pick(lower),
        pick(digits),
        pick(digits),
        pick(special),
        pick(special)
    ];

    while (chars.length < targetLen) {
        chars.push(pick(all));
    }

    // Fisher-Yates shuffle using crypto.randomInt
    for (let i = chars.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    return chars.join('');
}

module.exports = {
    PASSWORD_POLICY,
    PASSWORD_POLICY_MESSAGE,
    validatePasswordPolicy,
    generateStrongPassword
};
