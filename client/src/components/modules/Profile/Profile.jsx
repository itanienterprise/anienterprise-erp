import React, { useState, useEffect, useRef, useCallback } from 'react';
import { UserIcon, MailIcon, PhoneIcon, BriefcaseIcon, CalendarIcon, ShieldIcon, XIcon, EditIcon } from '../../Icons';
import { API_BASE_URL, formatDate } from '../../../utils/helpers';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import { QUERY_KEYS } from '../../../hooks/useQueries';
import { compressImage } from '../../../utils/imageCompressor';
import { safeStorage, sanitizeUserForStorage } from '../../../utils/storageHelper';
import { checkPasswordPolicy } from '../../../utils/passwordPolicy';
import './Profile.css';

const Profile = ({ currentUser, onClose, onPhotoUpdate, onProfileUpdate }) => {
    const [employeeData, setEmployeeData] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [showDrawer, setShowDrawer] = useState(false);
    const [drawerTab, setDrawerTab] = useState('info'); // 'info' | 'security'
    const [formData, setFormData] = useState({
        name: '',
        phone: '',
        email: ''
    });
    const [isChangingPassword, setIsChangingPassword] = useState(false);
    const [passwordData, setPasswordData] = useState({
        currentPassword: '',
        newPassword: '',
        confirmPassword: ''
    });
    const [passwordStatus, setPasswordStatus] = useState({ type: '', message: '' });
    const [isSaving, setIsSaving] = useState(false);
    const [saveStatus, setSaveStatus] = useState({ type: '', message: '' });

    // MFA management state
    const [mfaStatus, setMfaStatus] = useState(null);
    const [smtpConfigured, setSmtpConfigured] = useState(true);
    const [mfaLoading, setMfaLoading] = useState(false);
    const [mfaAlert, setMfaAlert] = useState({ type: '', message: '' });
    const [totpSetupData, setTotpSetupData] = useState(null);
    const [totpVerifyCode, setTotpVerifyCode] = useState('');
    const [copiedSecretKey, setCopiedSecretKey] = useState(false);
    const [emailSetupSent, setEmailSetupSent] = useState(false);
    const [emailSetupCode, setEmailSetupCode] = useState('');
    const [emailResendCooldown, setEmailResendCooldown] = useState(0);
    const [mfaActionPrompt, setMfaActionPrompt] = useState(null); // { action: 'disable-totp' | 'disable-email' | 'regen-codes', label: '' }
    const [mfaConfirmPassword, setMfaConfirmPassword] = useState('');
    const [newRecoveryCodes, setNewRecoveryCodes] = useState(null);
    const [copiedRecovery, setCopiedRecovery] = useState(false);

    // Photo upload state
    const [photoPreview, setPhotoPreview] = useState(null);
    const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
    const [photoStatus, setPhotoStatus] = useState({ type: '', message: '' });
    const photoInputRef = useRef(null);
    const rawUploadedPhotoRef = useRef(null);

    // Crop / reposition modal state (Circle/Portrait viewport diameter = 280px)
    const PREVIEW_PX = 280;
    const [cropSrc, setCropSrc] = useState(null);
    const [isCropping, setIsCropping] = useState(false);
    const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
    const [cropScale, setCropScale] = useState(1);
    const previewCanvasRef = useRef(null);
    const loadedImgRef = useRef(null);
    const dragStartRef = useRef(null);
    const pinchStartRef = useRef(null);

    const currentUsername = currentUser?.username;
    useEffect(() => {
        let isMounted = true;
        if (currentUsername) {
            fetchEmployeeDetails(isMounted);
        } else {
            setIsLoading(false);
        }
        return () => { isMounted = false; };
    }, [currentUsername]);

    useEffect(() => {
        if (emailResendCooldown <= 0) return;
        const timer = setInterval(() => {
            setEmailResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
        }, 1000);
        return () => clearInterval(timer);
    }, [emailResendCooldown]);

    const fetchMfaStatus = async () => {
        try {
            const res = await axios.get(`${API_BASE_URL}/api/auth/mfa/status`);
            if (res.data) {
                setMfaStatus(res.data);
                if (typeof res.data.smtpConfigured === 'boolean') {
                    setSmtpConfigured(res.data.smtpConfigured);
                }
            }
        } catch (err) {
            console.error('Error fetching MFA status:', err);
        }
    };

    const fetchEmployeeDetails = async (isMounted) => {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/profile`);
            if (response.data && isMounted) {
                setEmployeeData(response.data);
                if (response.data.mfa) {
                    setMfaStatus(response.data.mfa);
                }
                if (typeof response.data.smtpConfigured === 'boolean') {
                    setSmtpConfigured(response.data.smtpConfigured);
                }
                if (response.data.profilePhoto) {
                    setPhotoPreview(response.data.profilePhoto);
                    onPhotoUpdate?.(response.data.profilePhoto, response.data.avatarPhoto);
                }
                let phone = response.data.phone || '';
                if (phone.includes('X')) {
                    phone = '';
                }
                setFormData({
                    name: response.data.name || '',
                    phone: phone,
                    email: response.data.email || ''
                });
            }
        } catch (error) {
            console.error('Error fetching employee details:', error);
        } finally {
            if (isMounted) setIsLoading(false);
        }
    };

    const handleSave = async () => {
        setSaveStatus({ type: '', message: '' });
        setIsSaving(true);
        try {
            let phoneToSave = (formData.phone || '').trim();
            // If phone starts with 01 and has 11 digits, auto format to +880
            if (/^01[3-9]\d{8}$/.test(phoneToSave)) {
                phoneToSave = '+880' + phoneToSave.substring(1);
            }

            const payload = {
                name: (formData.name || '').trim(),
                phone: phoneToSave,
                email: (formData.email || '').trim()
            };

            const response = await axios.put(`${API_BASE_URL}/api/profile`, payload);

            if (response.data?.success || (response.status >= 200 && response.status < 300)) {
                const updatedName = payload.name || employeeData?.name || 'Administrator';
                const updatedPhone = payload.phone;
                const updatedEmail = payload.email;

                setEmployeeData(prev => ({
                    ...(prev || {}),
                    name: updatedName,
                    phone: updatedPhone,
                    email: updatedEmail
                }));
                setFormData(prev => ({
                    ...prev,
                    name: updatedName,
                    phone: updatedPhone,
                    email: updatedEmail
                }));
                setMfaStatus(prev => prev ? { ...prev, email: updatedEmail } : prev);

                try {
                    const storedUser = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
                    const updatedStoredUser = {
                        ...storedUser,
                        name: updatedName,
                        phone: updatedPhone,
                        email: updatedEmail
                    };
                    const safeUser = sanitizeUserForStorage(updatedStoredUser);
                    safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeUser));
                    safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeUser));
                    onProfileUpdate?.(safeUser);
                } catch (e) { }

                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.employees });
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile });

                setSaveStatus({ type: 'success', message: 'Profile updated successfully!' });
                fetchMfaStatus();
                setTimeout(() => setSaveStatus({ type: '', message: '' }), 2500);
            } else {
                setSaveStatus({ type: 'error', message: response.data?.message || 'Failed to update profile. Please try again.' });
            }
        } catch (error) {
            console.error('Error updating profile:', error);
            setSaveStatus({ type: 'error', message: error.response?.data?.message || 'An error occurred while updating the profile.' });
        } finally {
            setIsSaving(false);
        }
    };

    const handlePasswordChange = async (e) => {
        e.preventDefault();
        setPasswordStatus({ type: '', message: '' });

        if (passwordData.newPassword !== passwordData.confirmPassword) {
            setPasswordStatus({ type: 'error', message: 'Passwords do not match' });
            return;
        }

        const policyResult = checkPasswordPolicy(passwordData.newPassword);
        if (!policyResult.valid) {
            setPasswordStatus({ type: 'error', message: policyResult.message });
            return;
        }

        setIsSaving(true);
        try {
            const response = await axios.post(`${API_BASE_URL}/api/auth/change-password`, {
                username: currentUser.username,
                currentPassword: passwordData.currentPassword,
                newPassword: passwordData.newPassword
            });

            if (response.status >= 200 && response.status < 300) {
                setPasswordStatus({ type: 'success', message: 'Password changed successfully!' });
                setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
                setTimeout(() => {
                    setPasswordStatus({ type: '', message: '' });
                    setDrawerTab('info');
                }, 2000);
            } else {
                setPasswordStatus({ type: 'error', message: response.data.message || 'Failed to change password' });
            }
        } catch (error) {
            console.error('Error changing password:', error);
            const errorMessage = error.response?.data?.message || 'Server error';
            setPasswordStatus({ type: 'error', message: errorMessage });
        } finally {
            setIsSaving(false);
        }
    };

    // ─── MFA Management Handlers ───────────────────────────────────────────────

    const handleStartTotpSetup = async () => {
        setMfaLoading(true);
        setMfaAlert({ type: '', message: '' });
        try {
            const res = await axios.post(`${API_BASE_URL}/api/auth/mfa/totp/setup`);
            if (res.data?.success) {
                setTotpSetupData(res.data);
                setTotpVerifyCode('');
            }
        } catch (err) {
            setMfaAlert({ type: 'error', message: err.response?.data?.message || 'Failed to start Google Authenticator setup.' });
        } finally {
            setMfaLoading(false);
        }
    };

    const handleConfirmTotpSetup = async (e) => {
        e.preventDefault();
        if (totpVerifyCode.length < 6) return;
        setMfaLoading(true);
        setMfaAlert({ type: '', message: '' });
        try {
            const res = await axios.post(`${API_BASE_URL}/api/auth/mfa/totp/verify-setup`, { code: totpVerifyCode });
            if (res.data?.success) {
                setTotpSetupData(null);
                setTotpVerifyCode('');
                if (res.data.mfa) setMfaStatus(res.data.mfa);
                if (Array.isArray(res.data.recoveryCodes) && res.data.recoveryCodes.length > 0) {
                    setNewRecoveryCodes(res.data.recoveryCodes);
                }
                setMfaAlert({ type: 'success', message: res.data.message || 'Google Authenticator enabled!' });
            }
        } catch (err) {
            setMfaAlert({ type: 'error', message: err.response?.data?.message || 'Invalid 6-digit code.' });
        } finally {
            setMfaLoading(false);
        }
    };

    const handleSendEmailSetupCode = async () => {
        if (emailResendCooldown > 0) return;
        setMfaLoading(true);
        setMfaAlert({ type: '', message: '' });
        try {
            const res = await axios.post(`${API_BASE_URL}/api/auth/mfa/email/send-setup-code`, {
                email: formData.email || employeeData?.email || ''
            });
            if (res.data?.success) {
                setEmailSetupSent(true);
                setEmailSetupCode('');
                setEmailResendCooldown(res.data.resendCooldownSeconds || 60);
                setMfaAlert({ type: 'success', message: res.data.message || 'Verification code sent to your email.' });
            }
        } catch (err) {
            if (err.response?.data?.resendCooldownSeconds) {
                setEmailResendCooldown(err.response.data.resendCooldownSeconds);
            }
            setMfaAlert({ type: 'error', message: err.response?.data?.message || 'Failed to send verification email.' });
        } finally {
            setMfaLoading(false);
        }
    };

    const handleConfirmEmailSetup = async (e) => {
        e.preventDefault();
        if (emailSetupCode.length < 6) return;
        setMfaLoading(true);
        setMfaAlert({ type: '', message: '' });
        try {
            const res = await axios.post(`${API_BASE_URL}/api/auth/mfa/email/verify-setup`, { code: emailSetupCode });
            if (res.data?.success) {
                setEmailSetupSent(false);
                setEmailSetupCode('');
                if (res.data.mfa) setMfaStatus(res.data.mfa);
                if (Array.isArray(res.data.recoveryCodes) && res.data.recoveryCodes.length > 0) {
                    setNewRecoveryCodes(res.data.recoveryCodes);
                }
                setMfaAlert({ type: 'success', message: res.data.message || 'Email OTP enabled!' });
            }
        } catch (err) {
            setMfaAlert({ type: 'error', message: err.response?.data?.message || 'Invalid email verification code.' });
        } finally {
            setMfaLoading(false);
        }
    };

    const handleSetPreferredMethod = async (method) => {
        setMfaLoading(true);
        setMfaAlert({ type: '', message: '' });
        try {
            const res = await axios.put(`${API_BASE_URL}/api/auth/mfa/preferred`, { method });
            if (res.data?.success) {
                if (res.data.mfa) setMfaStatus(res.data.mfa);
                setMfaAlert({ type: 'success', message: res.data.message });
            }
        } catch (err) {
            setMfaAlert({ type: 'error', message: err.response?.data?.message || 'Could not update default method.' });
        } finally {
            setMfaLoading(false);
        }
    };

    const handleConfirmSensitiveMfaAction = async (e) => {
        e.preventDefault();
        if (!mfaActionPrompt || !mfaConfirmPassword) return;
        setMfaLoading(true);
        setMfaAlert({ type: '', message: '' });
        try {
            if (mfaActionPrompt.action === 'regen-codes') {
                const res = await axios.post(`${API_BASE_URL}/api/auth/mfa/recovery-codes/regenerate`, {
                    currentPassword: mfaConfirmPassword
                });
                if (res.data?.success) {
                    setNewRecoveryCodes(res.data.recoveryCodes || []);
                    if (res.data.mfa) setMfaStatus(res.data.mfa);
                    setMfaActionPrompt(null);
                    setMfaConfirmPassword('');
                    setMfaAlert({ type: 'success', message: res.data.message });
                }
            } else {
                const methodToDisable = mfaActionPrompt.action === 'disable-totp' ? 'totp' : 'email';
                const res = await axios.post(`${API_BASE_URL}/api/auth/mfa/disable`, {
                    currentPassword: mfaConfirmPassword,
                    method: methodToDisable
                });
                if (res.data?.success) {
                    if (res.data.mfa) setMfaStatus(res.data.mfa);
                    setMfaActionPrompt(null);
                    setMfaConfirmPassword('');
                    setMfaAlert({ type: 'success', message: res.data.message });
                }
            }
        } catch (err) {
            setMfaAlert({ type: 'error', message: err.response?.data?.message || 'Action failed. Please check your password.' });
        } finally {
            setMfaLoading(false);
        }
    };

    const copyToClipboard = async (text, setter) => {
        try {
            await navigator.clipboard.writeText(text);
        } catch (_) {
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
        }
        setter(true);
        setTimeout(() => setter(false), 2000);
    };

    const downloadRecoveryCodesFile = (codes) => {
        const content = [
            'ANI Enterprise ERP — MFA Recovery Codes',
            `Account: ${currentUser?.username || 'user'}`,
            `Generated: ${new Date().toLocaleString()}`,
            '',
            'Each code can be used ONCE if you lose access to Google Authenticator or Email.',
            '',
            ...(codes || []).map((c, i) => `${i + 1}. ${c}`)
        ].join('\n');
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ANI-ERP-Recovery-Codes-${currentUser?.username || 'account'}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    // ─── Photo Upload Helpers & Live Canvas Cropper ────────────────────────────

    const readFile = (file) => new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = e => res(e.target.result);
        r.onerror = rej;
        r.readAsDataURL(file);
    });

    const drawCropPreview = useCallback(() => {
        const canvas = previewCanvasRef.current;
        const img = loadedImgRef.current;
        if (!canvas || !img) return;

        const ctx = canvas.getContext('2d');
        const C = PREVIEW_PX;

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        ctx.clearRect(0, 0, C, C);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, C, C);

        const baseScale = Math.max(C / img.naturalWidth, C / img.naturalHeight);
        const s = baseScale * cropScale;

        ctx.save();
        ctx.translate(C / 2 + cropOffset.x, C / 2 + cropOffset.y);
        ctx.scale(s, s);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        ctx.restore();
    }, [cropOffset, cropScale, PREVIEW_PX]);

    useEffect(() => {
        if (isCropping) {
            drawCropPreview();
            const raf = requestAnimationFrame(drawCropPreview);
            return () => cancelAnimationFrame(raf);
        }
    }, [isCropping, drawCropPreview]);

    const buildCroppedBase64 = (offset, scale, outputPx = 200, quality = 0.82) => {
        const img = loadedImgRef.current;
        if (!img) throw new Error('Image not loaded');

        const C = PREVIEW_PX;
        const ratio = outputPx / C;
        const canvas = document.createElement('canvas');
        canvas.width = outputPx;
        canvas.height = outputPx;
        const ctx = canvas.getContext('2d');

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outputPx, outputPx);

        const baseScale = Math.max(C / img.naturalWidth, C / img.naturalHeight);
        const s = baseScale * scale;

        ctx.save();
        ctx.translate((C / 2 + offset.x) * ratio, (C / 2 + offset.y) * ratio);
        ctx.scale(s * ratio, s * ratio);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        ctx.restore();

        return canvas.toDataURL('image/jpeg', quality);
    };

    const handlePhotoSelect = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (photoInputRef.current) photoInputRef.current.value = '';

        if (!file.type.startsWith('image/')) {
            setPhotoStatus({ type: 'error', message: 'Please select a valid image file.' });
            return;
        }
        if (file.size > 15 * 1024 * 1024) {
            setPhotoStatus({ type: 'error', message: 'Image must be under 15 MB.' });
            return;
        }

        setPhotoStatus({ type: '', message: '' });
        try {
            const dataUrl = await compressImage(file, 1600, 0.90) || await readFile(file);

            // 1. Immediately set full compressed photo on card & server
            rawUploadedPhotoRef.current = dataUrl;
            setPhotoPreview(dataUrl);
            setEmployeeData(prev => ({ ...(prev || {}), profilePhoto: dataUrl }));
            onPhotoUpdate?.(dataUrl, undefined);

            try {
                await axios.post(`${API_BASE_URL}/api/profile/photo`, { photo: dataUrl });
            } catch (err) {
                console.error('Failed to pre-save photo:', err);
            }

            // 2. Open avatar positioning modal so user can zoom their face for the navbar circle
            const img = new Image();
            img.onload = () => {
                loadedImgRef.current = img;
                setCropSrc(dataUrl);
                setCropOffset({ x: 0, y: 0 });
                setCropScale(1);
                setIsCropping(true);
            };
            img.onerror = () => {
                setPhotoStatus({ type: 'error', message: 'Could not load image.' });
            };
            img.src = dataUrl;
        } catch {
            setPhotoStatus({ type: 'error', message: 'Could not read file.' });
        }
    };

    const handleCropSave = async () => {
        setIsCropping(false);
        setIsUploadingPhoto(true);
        setPhotoStatus({ type: '', message: '' });
        try {
            const croppedBase64 = buildCroppedBase64(cropOffset, cropScale);

            // The card retains the full original photo
            const fullPhoto = rawUploadedPhotoRef.current || photoPreview;
            if (fullPhoto) {
                setPhotoPreview(fullPhoto);
            }
            setEmployeeData(prev => ({ ...(prev || {}), avatarPhoto: croppedBase64 }));

            // Only update navbar avatar with the crop; leave card with full photo
            onPhotoUpdate?.(fullPhoto || undefined, croppedBase64);

            const payload = rawUploadedPhotoRef.current
                ? { photo: rawUploadedPhotoRef.current, avatarPhoto: croppedBase64 }
                : { avatarPhoto: croppedBase64 };

            const response = await axios.post(`${API_BASE_URL}/api/profile/photo`, payload);
            if (response.data?.success) {
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.employees });
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile });
                setPhotoStatus({ type: 'success', message: 'Navbar avatar updated!' });
                setTimeout(() => setPhotoStatus({ type: '', message: '' }), 2500);
            } else {
                setPhotoStatus({ type: 'error', message: 'Failed to update photo.' });
            }
        } catch (error) {
            const msg = error.response?.data?.message || 'Upload failed. Try again.';
            setPhotoStatus({ type: 'error', message: msg });
        } finally {
            setIsUploadingPhoto(false);
            setCropSrc(null);
            rawUploadedPhotoRef.current = null;
        }
    };

    const handleRemovePhoto = async () => {
        if (isUploadingPhoto) return;
        setIsUploadingPhoto(true);
        setPhotoStatus({ type: '', message: '' });
        try {
            const response = await axios.post(`${API_BASE_URL}/api/profile/photo`, { photo: null });
            if (response.data?.success !== false) {
                setPhotoPreview(null);
                setEmployeeData(prev => ({ ...(prev || {}), profilePhoto: null, avatarPhoto: null }));
                onPhotoUpdate?.(null, null);
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.employees });
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile });
                setPhotoStatus({ type: 'success', message: 'Photo removed.' });
                setTimeout(() => setPhotoStatus({ type: '', message: '' }), 2000);
            }
        } catch (error) {
            setPhotoStatus({ type: 'error', message: 'Failed to remove photo.' });
        } finally {
            setIsUploadingPhoto(false);
        }
    };

    const onCropMouseDown = (e) => {
        e.preventDefault();
        dragStartRef.current = { mx: e.clientX, my: e.clientY, ox: cropOffset.x, oy: cropOffset.y };
        const onMove = (ev) => {
            const { mx, my, ox, oy } = dragStartRef.current;
            setCropOffset({ x: ox + (ev.clientX - mx), y: oy + (ev.clientY - my) });
        };
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const onCropTouchStart = (e) => {
        if (e.touches.length === 1) {
            const t = e.touches[0];
            dragStartRef.current = { mx: t.clientX, my: t.clientY, ox: cropOffset.x, oy: cropOffset.y };
            const onMove = (ev) => {
                if (ev.touches.length !== 1) return;
                const t2 = ev.touches[0];
                const { mx, my, ox, oy } = dragStartRef.current;
                setCropOffset({ x: ox + (t2.clientX - mx), y: oy + (t2.clientY - my) });
            };
            const onEnd = () => {
                window.removeEventListener('touchmove', onMove);
                window.removeEventListener('touchend', onEnd);
            };
            window.addEventListener('touchmove', onMove, { passive: false });
            window.addEventListener('touchend', onEnd);
        } else if (e.touches.length === 2) {
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            pinchStartRef.current = { dist, scale: cropScale };
            const onTouchMove = (ev) => {
                if (ev.touches.length === 2 && pinchStartRef.current) {
                    const currentDist = Math.hypot(
                        ev.touches[0].clientX - ev.touches[1].clientX,
                        ev.touches[0].clientY - ev.touches[1].clientY
                    );
                    const factor = currentDist / pinchStartRef.current.dist;
                    setCropScale(Math.min(3, Math.max(0.2, +(pinchStartRef.current.scale * factor).toFixed(3))));
                }
            };
            const onTouchEnd = () => {
                window.removeEventListener('touchmove', onTouchMove);
                window.removeEventListener('touchend', onTouchEnd);
            };
            window.addEventListener('touchmove', onTouchMove, { passive: false });
            window.addEventListener('touchend', onTouchEnd);
        }
    };

    const onCropWheel = (e) => {
        e.preventDefault();
        setCropScale(s => Math.min(3, Math.max(0.2, +(s - e.deltaY * 0.0015).toFixed(3))));
    };

    const onCropDoubleClick = () => {
        setCropOffset({ x: 0, y: 0 });
        setCropScale(1);
    };

    if (isLoading || !currentUser) {
        return (
            <div className="profile-overlay">
                <div className="profile-backdrop" onClick={onClose}></div>
                <div className="profile-card profile-loading-card">
                    {!currentUser ? (
                        <div className="text-center p-8 text-white">
                            <p className="font-medium text-white/80">Session expired. Please login again.</p>
                            <button onClick={onClose} className="mt-4 px-5 py-2 bg-white text-gray-900 rounded-full text-sm font-bold shadow-md">Close</button>
                        </div>
                    ) : (
                        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-white"></div>
                    )}
                </div>
            </div>
        );
    }

    const userData = employeeData || {
        name: currentUser?.name || (currentUser?.username === 'admin' ? 'Administrator' : (currentUser?.username || 'User')),
        role: currentUser?.role || 'Admin',
        department: currentUser?.department || 'Management',
        email: currentUser?.email || '',
        phone: (currentUser?.phone && !currentUser.phone.includes('X')) ? currentUser.phone : '',
        designation: currentUser?.designation || 'System Administrator',
        employeeId: currentUser?.employeeId || 'ADMIN-001',
        joiningDate: currentUser?.joiningDate || '2024-01-01'
    };

    const initials = (userData.name || 'U')
        .split(' ')
        .filter(Boolean)
        .map(n => n[0])
        .join('')
        .toUpperCase()
        .substring(0, 2);

    return (
        <div className="profile-overlay">
            {/* Backdrop */}
            <div className="profile-backdrop" onClick={onClose}></div>

            {/* Hidden file input for photo upload */}
            <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handlePhotoSelect}
            />

            {/* Main Portrait Profile Card */}
            <div className="profile-card-portrait">
                {/* Background Image / Studio Gradient */}
                {photoPreview ? (
                    <img
                        src={photoPreview}
                        alt={userData.name}
                        className="profile-portrait-bg"
                    />
                ) : (
                    <div className="profile-portrait-fallback">
                        <div className="profile-fallback-avatar">
                            <span>{initials}</span>
                        </div>
                    </div>
                )}

                {/* Bottom dark vignette & frosted glass overlay */}
                <div className="profile-portrait-vignette"></div>

                {/* Top Bar: Left = Employee ID, Right = Role Tag */}
                <div className="profile-top-bar">
                    {/* Employee ID Pill on Left */}
                    <div className="profile-role-pill" title="Employee ID">
                        <UserIcon className="w-3.5 h-3.5 mr-1.5 text-white/90" />
                        <span>{userData.employeeId || 'ID-01'}</span>
                    </div>

                    {/* Role Tag on Right */}
                    <div className="profile-role-pill" title="Role">
                        <ShieldIcon className="w-3.5 h-3.5 mr-1.5 text-white/90" />
                        <span>{userData.role || 'Member'}</span>
                    </div>
                </div>

                {/* Photo status toast notification */}
                {photoStatus.message && (
                    <div className={`profile-toast-floating ${photoStatus.type === 'success' ? 'profile-toast--success' : 'profile-toast--error'}`}>
                        {photoStatus.message}
                    </div>
                )}

                {/* Bottom Info Content (Always visible on card) */}
                <div className="profile-bottom-info">
                    {/* Name */}
                    <div className="profile-name-row">
                        <h2
                            className="profile-name-text"
                            style={{
                                fontSize: !userData.name ? '1.75rem' : userData.name.length > 25 ? '1.32rem' : userData.name.length > 18 ? '1.52rem' : '1.75rem'
                            }}
                            title={userData.name}
                        >
                            {userData.name}
                        </h2>
                    </div>

                    {/* Designation */}
                    <p className="profile-card-designation">{userData.designation || 'Specialist'}</p>

                    {/* Department */}
                    {userData.department && (
                        <p className="profile-card-dept">{userData.department}</p>
                    )}

                    {/* Bottom Row: Contact Info on Left, Details Button on Right */}
                    <div className="profile-bottom-row">
                        <div className="profile-contact-list">
                            <div className="profile-contact-row" title="Phone">
                                <span className="profile-contact-icon">
                                    <PhoneIcon className="w-3.5 h-3.5 text-white/75" />
                                </span>
                                <span>{userData.phone || 'N/A'}</span>
                            </div>
                            <div className="profile-contact-row" title="Email">
                                <span className="profile-contact-icon">
                                    <MailIcon className="w-3.5 h-3.5 text-white/75" />
                                </span>
                                <span className="profile-contact-email">{userData.email || 'N/A'}</span>
                            </div>
                        </div>

                        <button
                            type="button"
                            className="profile-pill-btn"
                            onClick={() => setShowDrawer(true)}
                        >
                            <span>Details</span>
                            <span className="profile-pill-plus">+</span>
                        </button>
                    </div>
                </div>

                {/* ─── Slide-Up Details & Edit Drawer ─────────────────────────── */}
                <div className={`profile-drawer ${showDrawer ? 'profile-drawer--open' : ''}`}>
                    {/* Drawer drag handle */}
                    <div className="profile-drawer-handle-bar" onClick={() => setShowDrawer(false)}>
                        <div className="profile-drawer-handle"></div>
                    </div>

                    {/* Drawer Header */}
                    <div className="profile-drawer-header">
                        <div>
                            <h3 className="profile-drawer-title">Profile Settings</h3>
                            <p className="profile-drawer-subtitle">{userData.name} &middot; {userData.role}</p>
                        </div>
                        <button
                            type="button"
                            className="profile-drawer-close-btn"
                            onClick={() => setShowDrawer(false)}
                            title="Back to Card"
                        >
                            <XIcon className="w-4 h-4" />
                        </button>
                    </div>

                    {/* Drawer Tabs */}
                    <div className="profile-drawer-tabs">
                        <button
                            type="button"
                            className={`profile-drawer-tab ${drawerTab === 'info' ? 'profile-drawer-tab--active' : ''}`}
                            onClick={() => setDrawerTab('info')}
                        >
                            <UserIcon className="w-3.5 h-3.5 mr-1.5" />
                            Information
                        </button>
                        <button
                            type="button"
                            className={`profile-drawer-tab ${drawerTab === 'security' ? 'profile-drawer-tab--active' : ''}`}
                            onClick={() => setDrawerTab('security')}
                        >
                            <ShieldIcon className="w-3.5 h-3.5 mr-1.5" />
                            Security
                        </button>
                    </div>

                    {/* Drawer Content */}
                    <div className="profile-drawer-body">
                        {drawerTab === 'info' ? (
                            <div className="space-y-4">
                                {/* Readonly ERP Details Grid */}
                                <div className="profile-info-grid">
                                    <div className="profile-info-card">
                                        <span className="profile-info-label">Employee ID</span>
                                        <span className="profile-info-val">{userData.employeeId}</span>
                                    </div>
                                    <div className="profile-info-card">
                                        <span className="profile-info-label">Designation</span>
                                        <span className="profile-info-val">{userData.designation}</span>
                                    </div>
                                    <div className="profile-info-card">
                                        <span className="profile-info-label">Department</span>
                                        <span className="profile-info-val">{userData.department}</span>
                                    </div>
                                    <div className="profile-info-card">
                                        <span className="profile-info-label">Joined</span>
                                        <span className="profile-info-val">{formatDate(userData.joiningDate)}</span>
                                    </div>
                                </div>

                                {/* Editable Fields */}
                                <div className="profile-edit-group">
                                    <label className="profile-input-label">Full Name</label>
                                    <div className="profile-input-wrapper">
                                        <UserIcon className="profile-input-icon" />
                                        <input
                                            type="text"
                                            className="profile-drawer-input"
                                            value={formData.name}
                                            onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                                            placeholder="Administrator"
                                        />
                                    </div>
                                </div>

                                <div className="profile-edit-group">
                                    <label className="profile-input-label">Phone Number</label>
                                    <div className="profile-input-wrapper">
                                        <PhoneIcon className="profile-input-icon" />
                                        <input
                                            type="tel"
                                            className="profile-drawer-input"
                                            value={formData.phone}
                                            onChange={(e) => {
                                                const val = e.target.value.replace(/[^0-9+\s\-()]/g, '');
                                                if (val.length <= 20) {
                                                    setFormData(prev => ({ ...prev, phone: val }));
                                                }
                                            }}
                                            placeholder="+8801XXXXXXXXX or 01XXXXXXXXX"
                                        />
                                    </div>
                                </div>

                                <div className="profile-edit-group">
                                    <label className="profile-input-label">Email Address</label>
                                    <div className="profile-input-wrapper">
                                        <MailIcon className="profile-input-icon" />
                                        <input
                                            type="email"
                                            className="profile-drawer-input"
                                            value={formData.email}
                                            onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                                            placeholder="email@anienterprises.com.bd"
                                        />
                                    </div>
                                </div>

                                {saveStatus.message && (
                                    <p className={`profile-status-message ${saveStatus.type === 'error' ? 'profile-status--error' : 'profile-status--success'}`}>
                                        {saveStatus.message}
                                    </p>
                                )}

                                {/* Save Button */}
                                <button
                                    type="button"
                                    className="profile-submit-btn"
                                    onClick={handleSave}
                                    disabled={isSaving}
                                >
                                    {isSaving ? 'Saving...' : 'Save Details'}
                                </button>

                                {/* Photo Management in Drawer */}
                                <div className="profile-photo-options">
                                    <button
                                        type="button"
                                        className="profile-sub-btn"
                                        onClick={() => photoInputRef.current?.click()}
                                        disabled={isUploadingPhoto}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5 mr-1.5">
                                            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                                            <circle cx="12" cy="13" r="4"></circle>
                                        </svg>
                                        {photoPreview ? 'Change Photo' : 'Upload Photo'}
                                    </button>

                                    {photoPreview && (
                                        <button
                                            type="button"
                                            className="profile-sub-btn"
                                            onClick={() => {
                                                const img = new Image();
                                                img.onload = () => {
                                                    loadedImgRef.current = img;
                                                    setCropSrc(photoPreview);
                                                    setCropOffset({ x: 0, y: 0 });
                                                    setCropScale(1);
                                                    setIsCropping(true);
                                                };
                                                img.src = photoPreview;
                                            }}
                                            disabled={isUploadingPhoto}
                                        >
                                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5 mr-1.5">
                                                <circle cx="12" cy="12" r="10"></circle>
                                                <circle cx="12" cy="10" r="3"></circle>
                                                <path d="M7 20.662V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.662"></path>
                                            </svg>
                                            Adjust Navbar Avatar
                                        </button>
                                    )}

                                    {photoPreview && (
                                        <button
                                            type="button"
                                            className="profile-sub-btn profile-sub-btn--danger"
                                            onClick={handleRemovePhoto}
                                            disabled={isUploadingPhoto}
                                        >
                                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5 mr-1.5">
                                                <polyline points="3 6 5 6 21 6"></polyline>
                                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                            </svg>
                                            Remove Photo
                                        </button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            /* Security Tab */
                            <div className="space-y-5">
                                {/* ─── Two-Factor Authentication (MFA) Section ─── */}
                                <div className="profile-mfa-section">
                                    <div className="profile-mfa-header">
                                        <div>
                                            <div className="profile-mfa-title">Two-Factor Authentication</div>
                                            <div className="profile-mfa-subtitle">Mandatory for all accounts</div>
                                        </div>
                                        <span className={`profile-mfa-badge ${mfaStatus?.enabled ? 'profile-mfa-badge--on' : 'profile-mfa-badge--warn'}`}>
                                            {mfaStatus?.enabled ? 'Protected' : 'Setup Needed'}
                                        </span>
                                    </div>

                                    {mfaAlert.message && (
                                        <p className={`profile-status-message ${mfaAlert.type === 'error' ? 'profile-status--error' : 'profile-status--success'}`}>
                                            {mfaAlert.message}
                                        </p>
                                    )}

                                    {/* Google Authenticator Row */}
                                    <div className="profile-mfa-row">
                                        <div className="profile-mfa-row-info">
                                            <div className="profile-mfa-row-title">
                                                Google Authenticator
                                                {mfaStatus?.methods?.totp && <span className="profile-mfa-tag">Active</span>}
                                            </div>
                                            <div className="profile-mfa-row-desc">6-digit code from Google Authenticator app</div>
                                        </div>
                                        <div className="profile-mfa-row-actions">
                                            {mfaStatus?.methods?.totp ? (
                                                <>
                                                    <button
                                                        type="button"
                                                        className="profile-mfa-btn"
                                                        onClick={handleStartTotpSetup}
                                                        disabled={mfaLoading}
                                                    >
                                                        Reconfigure
                                                    </button>
                                                    {mfaStatus?.methods?.email && (
                                                        <button
                                                            type="button"
                                                            className="profile-mfa-btn profile-mfa-btn--danger"
                                                            onClick={() => {
                                                                setMfaActionPrompt({ action: 'disable-totp', label: 'Disable Google Authenticator' });
                                                                setMfaConfirmPassword('');
                                                            }}
                                                            disabled={mfaLoading}
                                                        >
                                                            Disable
                                                        </button>
                                                    )}
                                                </>
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="profile-mfa-btn profile-mfa-btn--primary"
                                                    onClick={handleStartTotpSetup}
                                                    disabled={mfaLoading}
                                                >
                                                    Enable
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Inline Google Authenticator QR Setup */}
                                    {totpSetupData && (
                                        <form onSubmit={handleConfirmTotpSetup} className="profile-mfa-setup-box">
                                            <div className="profile-mfa-qr-wrap">
                                                <img src={totpSetupData.qrCodeDataUrl} alt="Google Authenticator QR" className="profile-mfa-qr-img" />
                                            </div>
                                            <div className="profile-mfa-help">
                                                Scan in <strong>Google Authenticator</strong> or copy key:
                                            </div>
                                            <div className="profile-mfa-secret-row">
                                                <code>{totpSetupData.manualSecret}</code>
                                                <button
                                                    type="button"
                                                    className="profile-mfa-btn"
                                                    onClick={() => copyToClipboard(totpSetupData.manualSecret, setCopiedSecretKey)}
                                                >
                                                    {copiedSecretKey ? 'Copied!' : 'Copy'}
                                                </button>
                                            </div>
                                            {totpSetupData.otpauthUrl && (
                                                <a href={totpSetupData.otpauthUrl} className="profile-mfa-deeplink">
                                                    Open directly in Authenticator App →
                                                </a>
                                            )}
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                maxLength={6}
                                                className="profile-drawer-input profile-mfa-otp-input"
                                                placeholder="Enter 6-digit code"
                                                value={totpVerifyCode}
                                                onChange={(e) => setTotpVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                                required
                                            />
                                            <div className="profile-mfa-inline-actions">
                                                <button type="button" className="profile-mfa-btn" onClick={() => setTotpSetupData(null)}>
                                                    Cancel
                                                </button>
                                                <button type="submit" className="profile-mfa-btn profile-mfa-btn--primary" disabled={mfaLoading || totpVerifyCode.length < 6}>
                                                    {mfaLoading ? 'Verifying...' : 'Confirm & Activate'}
                                                </button>
                                            </div>
                                        </form>
                                    )}

                                    {/* Email OTP Row */}
                                    <div className="profile-mfa-row">
                                        <div className="profile-mfa-row-info">
                                            <div className="profile-mfa-row-title">
                                                Email Verification (OTP)
                                                {mfaStatus?.methods?.email && <span className="profile-mfa-tag">Active</span>}
                                            </div>
                                            <div className="profile-mfa-row-desc">
                                                {formData.email || employeeData?.email || mfaStatus?.email || 'Add an email in Info tab first'}
                                            </div>
                                        </div>
                                        <div className="profile-mfa-row-actions">
                                            {mfaStatus?.methods?.email ? (
                                                mfaStatus?.methods?.totp ? (
                                                    <button
                                                        type="button"
                                                        className="profile-mfa-btn profile-mfa-btn--danger"
                                                        onClick={() => {
                                                            setMfaActionPrompt({ action: 'disable-email', label: 'Disable Email OTP' });
                                                            setMfaConfirmPassword('');
                                                        }}
                                                        disabled={mfaLoading}
                                                    >
                                                        Disable
                                                    </button>
                                                ) : (
                                                    <span className="profile-mfa-lock-hint" title="Enable Google Authenticator before disabling Email OTP">Required</span>
                                                )
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="profile-mfa-btn profile-mfa-btn--primary"
                                                    onClick={handleSendEmailSetupCode}
                                                    disabled={mfaLoading || emailResendCooldown > 0 || !(mfaStatus?.email || formData.email)}
                                                >
                                                    {emailResendCooldown > 0 ? `Wait ${emailResendCooldown}s` : 'Enable'}
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {!smtpConfigured && !mfaStatus?.methods?.email && (
                                        <div className="profile-mfa-help" style={{ color: '#fbbf24' }}>
                                            Note: SMTP email service must be configured on the server before Email OTP codes can be delivered.
                                        </div>
                                    )}

                                    {/* Inline Email OTP Verification Box */}
                                    {emailSetupSent && (
                                        <form onSubmit={handleConfirmEmailSetup} className="profile-mfa-setup-box">
                                            <div className="profile-mfa-help">
                                                Enter the 6-digit code emailed to <strong>{formData.email || employeeData?.email || mfaStatus?.email}</strong>:
                                            </div>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                maxLength={6}
                                                className="profile-drawer-input profile-mfa-otp-input"
                                                placeholder="000000"
                                                value={emailSetupCode}
                                                onChange={(e) => setEmailSetupCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                                required
                                            />
                                            <div className="profile-mfa-inline-actions">
                                                <button type="button" className="profile-mfa-btn" onClick={() => setEmailSetupSent(false)}>
                                                    Cancel
                                                </button>
                                                <button type="submit" className="profile-mfa-btn profile-mfa-btn--primary" disabled={mfaLoading || emailSetupCode.length < 6}>
                                                    {mfaLoading ? 'Verifying...' : 'Confirm Email OTP'}
                                                </button>
                                            </div>
                                        </form>
                                    )}

                                    {/* Default Method Selector (when both are enabled) */}
                                    {mfaStatus?.methods?.totp && mfaStatus?.methods?.email && (
                                        <div className="profile-mfa-pref-row">
                                            <span className="profile-mfa-help">Default on login:</span>
                                            <div className="profile-mfa-pref-pills">
                                                <button
                                                    type="button"
                                                    className={`profile-mfa-btn${mfaStatus.preferredMethod === 'totp' ? ' profile-mfa-btn--primary' : ''}`}
                                                    onClick={() => handleSetPreferredMethod('totp')}
                                                    disabled={mfaLoading}
                                                >
                                                    Authenticator
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`profile-mfa-btn${mfaStatus.preferredMethod === 'email' ? ' profile-mfa-btn--primary' : ''}`}
                                                    onClick={() => handleSetPreferredMethod('email')}
                                                    disabled={mfaLoading}
                                                >
                                                    Email OTP
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Recovery Codes Row */}
                                    {mfaStatus?.enabled && (
                                        <div className="profile-mfa-row">
                                            <div className="profile-mfa-row-info">
                                                <div className="profile-mfa-row-title">Backup Recovery Codes</div>
                                                <div className="profile-mfa-row-desc">
                                                    {mfaStatus.recoveryCodesRemaining} of {mfaStatus.recoveryCodesTotal || 8} unused
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                className="profile-mfa-btn"
                                                onClick={() => {
                                                    setMfaActionPrompt({ action: 'regen-codes', label: 'Regenerate Recovery Codes' });
                                                    setMfaConfirmPassword('');
                                                }}
                                                disabled={mfaLoading}
                                            >
                                                Regenerate
                                            </button>
                                        </div>
                                    )}

                                    {/* Password Confirmation Prompt for sensitive MFA actions */}
                                    {mfaActionPrompt && (
                                        <form onSubmit={handleConfirmSensitiveMfaAction} className="profile-mfa-setup-box">
                                            <div className="profile-mfa-help">
                                                Enter your current password to <strong>{mfaActionPrompt.label}</strong>:
                                            </div>
                                            <input
                                                type="password"
                                                className="profile-drawer-input"
                                                placeholder="Current password"
                                                value={mfaConfirmPassword}
                                                onChange={(e) => setMfaConfirmPassword(e.target.value)}
                                                required
                                            />
                                            <div className="profile-mfa-inline-actions">
                                                <button type="button" className="profile-mfa-btn" onClick={() => setMfaActionPrompt(null)}>
                                                    Cancel
                                                </button>
                                                <button type="submit" className="profile-mfa-btn profile-mfa-btn--primary" disabled={mfaLoading || !mfaConfirmPassword}>
                                                    {mfaLoading ? 'Processing...' : 'Confirm'}
                                                </button>
                                            </div>
                                        </form>
                                    )}

                                    {/* Newly Generated Recovery Codes Display */}
                                    {Array.isArray(newRecoveryCodes) && newRecoveryCodes.length > 0 && (
                                        <div className="profile-mfa-setup-box">
                                            <div className="profile-mfa-help" style={{ color: '#86efac' }}>
                                                <strong>Save these 8 recovery codes now</strong> — shown only once:
                                            </div>
                                            <div className="profile-mfa-codes-grid">
                                                {newRecoveryCodes.map((c, idx) => (
                                                    <code key={idx} className="profile-mfa-code-item">{c}</code>
                                                ))}
                                            </div>
                                            <div className="profile-mfa-inline-actions">
                                                <button type="button" className="profile-mfa-btn" onClick={() => copyToClipboard(newRecoveryCodes.join('\n'), setCopiedRecovery)}>
                                                    {copiedRecovery ? 'Copied!' : 'Copy All'}
                                                </button>
                                                <button type="button" className="profile-mfa-btn" onClick={() => downloadRecoveryCodesFile(newRecoveryCodes)}>
                                                    Download .txt
                                                </button>
                                                <button type="button" className="profile-mfa-btn profile-mfa-btn--primary" onClick={() => setNewRecoveryCodes(null)}>
                                                    Done
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="profile-security-divider" />

                                {/* ─── Change Password Section (Enforced Policy) ─── */}
                                <form onSubmit={handlePasswordChange} className="space-y-3">
                                    <div className="profile-mfa-title" style={{ marginBottom: '2px' }}>Change Password</div>
                                    <div className="profile-edit-group">
                                        <label className="profile-input-label">Current Password</label>
                                        <input
                                            type="password"
                                            className="profile-drawer-input"
                                            value={passwordData.currentPassword}
                                            onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                                            placeholder="••••••••"
                                            required
                                        />
                                    </div>

                                    <div className="profile-edit-group">
                                        <label className="profile-input-label">New Password</label>
                                        <input
                                            type="password"
                                            className="profile-drawer-input"
                                            value={passwordData.newPassword}
                                            onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                                            placeholder="Min 8 chars, 1 uppercase, 1 special"
                                            required
                                        />
                                        {(() => {
                                            const pCheck = checkPasswordPolicy(passwordData.newPassword);
                                            return (
                                                <div className="profile-pwd-rules">
                                                    <span className={pCheck.checks.minLength ? 'ok' : ''}>
                                                        {pCheck.checks.minLength ? '✓' : '○'} At least 8 characters
                                                    </span>
                                                    <span className={pCheck.checks.uppercase ? 'ok' : ''}>
                                                        {pCheck.checks.uppercase ? '✓' : '○'} 1 uppercase letter (A-Z)
                                                    </span>
                                                    <span className={pCheck.checks.specialChar ? 'ok' : ''}>
                                                        {pCheck.checks.specialChar ? '✓' : '○'} 1 special character (!@#$...)
                                                    </span>
                                                </div>
                                            );
                                        })()}
                                    </div>

                                    <div className="profile-edit-group">
                                        <label className="profile-input-label">Confirm New Password</label>
                                        <input
                                            type="password"
                                            className="profile-drawer-input"
                                            value={passwordData.confirmPassword}
                                            onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                                            placeholder="••••••••"
                                            required
                                        />
                                    </div>

                                    {passwordStatus.message && (
                                        <p className={`profile-status-message ${passwordStatus.type === 'error' ? 'profile-status--error' : 'profile-status--success'}`}>
                                            {passwordStatus.message}
                                        </p>
                                    )}

                                    <button
                                        type="submit"
                                        className="profile-submit-btn"
                                        disabled={isSaving}
                                    >
                                        {isSaving ? 'Updating...' : 'Update Password'}
                                    </button>
                                </form>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* ─── Crop / Reposition Modal ─────────────────────────────────── */}
            {isCropping && cropSrc && (
                <div className="crop-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) { setIsCropping(false); setCropSrc(null); } }}>
                    <div className="crop-modal">
                        <div className="crop-modal-header">
                            <h3 className="crop-modal-title">Position Navbar Avatar</h3>
                            <p className="crop-modal-hint">Drag & zoom to position your face for the circular navbar avatar</p>
                        </div>

                        {/* Live preview viewport */}
                        <div
                            className="crop-preview-circle"
                            onMouseDown={onCropMouseDown}
                            onTouchStart={onCropTouchStart}
                            onWheel={onCropWheel}
                            onDoubleClick={onCropDoubleClick}
                            title="Drag to reposition, double-click to reset"
                        >
                            <canvas
                                ref={previewCanvasRef}
                                width={PREVIEW_PX}
                                height={PREVIEW_PX}
                                className="crop-preview-canvas"
                            />
                            <div className="crop-circle-ring"></div>
                        </div>

                        {/* Zoom control row */}
                        <div className="crop-zoom-row">
                            <button
                                type="button"
                                className="crop-zoom-step-btn"
                                onClick={() => setCropScale(s => Math.max(0.2, +(s - 0.1).toFixed(2)))}
                                title="Zoom out"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 14, height: 14 }}>
                                    <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    <line x1="8" y1="11" x2="14" y2="11"></line>
                                </svg>
                            </button>
                            <input
                                type="range"
                                className="crop-zoom-slider"
                                min="0.2" max="3" step="0.01"
                                value={cropScale}
                                onChange={(e) => setCropScale(parseFloat(e.target.value))}
                            />
                            <button
                                type="button"
                                className="crop-zoom-step-btn"
                                onClick={() => setCropScale(s => Math.min(3, +(s + 0.1).toFixed(2)))}
                                title="Zoom in"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 16, height: 16 }}>
                                    <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    <line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line>
                                </svg>
                            </button>
                        </div>

                        <div className="crop-modal-actions">
                            <button className="crop-cancel-btn" onClick={() => { setIsCropping(false); setCropSrc(null); }}>
                                Cancel
                            </button>
                            <button className="crop-save-btn" onClick={handleCropSave}>
                                Save Avatar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Profile;
