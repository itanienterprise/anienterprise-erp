export const PASSWORD_POLICY = {
    minLength: 8,
    requireUppercase: true,
    requireSpecialChar: true
};

export const PASSWORD_POLICY_MESSAGE =
    'Password must be at least 8 characters long and include at least 1 uppercase letter and 1 special character.';

export function checkPasswordPolicy(password = '') {
    const val = String(password || '');
    const checks = {
        minLength: val.length >= PASSWORD_POLICY.minLength,
        uppercase: /[A-Z]/.test(val),
        specialChar: /[^A-Za-z0-9\s]/.test(val)
    };
    const valid = checks.minLength && checks.uppercase && checks.specialChar;
    return {
        valid,
        message: valid ? '' : PASSWORD_POLICY_MESSAGE,
        checks
    };
}
