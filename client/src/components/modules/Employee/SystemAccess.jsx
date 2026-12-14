import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { UserIcon, SearchIcon, ChevronDownIcon, EyeIcon, ShieldIcon, CheckIcon, RefreshIcon, XIcon } from '../../Icons';
import { API_BASE_URL } from '../../../utils/helpers';
import axios from '../../../utils/api';
import { MODULES_LIST, getDefaultPermissionsForRole } from '../../../utils/permissionHelper';
import { safeStorage, sanitizeUserForStorage } from '../../../utils/storageHelper';
import { checkPasswordPolicy } from '../../../utils/passwordPolicy';

const SystemAccess = ({ currentUser, setCurrentUser }) => {
    const [employees, setEmployees] = useState([]);
    const [filteredEmployees, setFilteredEmployees] = useState([]);
    const [selectedEmployee, setSelectedEmployee] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [showSuggestions, setShowSuggestions] = useState(false);

    // Config form state
    const [role, setRole] = useState('General Staff');
    const [status, setStatus] = useState('Active');
    const [permissions, setPermissions] = useState({});
    const [isSaving, setIsSaving] = useState(false);
    const [alertMsg, setAlertMsg] = useState(null); // { type: 'success' | 'error', text: '' }

    const [viewMode, setViewMode] = useState(() => (typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'table' : 'cards'));
    const [moduleSearch, setModuleSearch] = useState('');

    const previewPermissions = useMemo(() => {
        return getDefaultPermissionsForRole('General Staff');
    }, []);

    const sortedModulesList = useMemo(() => {
        return [...MODULES_LIST].sort((a, b) => (a.label || '').localeCompare(b.label || ''));
    }, []);

    const filteredModulesList = useMemo(() => {
        if (!moduleSearch.trim()) return sortedModulesList;
        const q = moduleSearch.toLowerCase();
        return sortedModulesList.filter(m => (m.label || '').toLowerCase().includes(q));
    }, [sortedModulesList, moduleSearch]);

    // Password fields state
    const [customPassword, setCustomPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [isChangingPassword, setIsChangingPassword] = useState(false);
    const [passwordAlert, setPasswordAlert] = useState(null); // { type: 'success' | 'error', text: '', newPass?: string }
    const [copiedPassword, setCopiedPassword] = useState(false);
    const [isResettingMfa, setIsResettingMfa] = useState(false);
    const [mfaResetAlert, setMfaResetAlert] = useState(null); // { type: 'success' | 'error', text: '' }

    // Custom confirm modal state
    const [confirmModal, setConfirmModal] = useState(null); // { title: '', message: '', onConfirm: () => {}, type: 'danger' | 'warning' | 'info' }

    // Dynamic Custom Roles State (needed for the role dropdown selection)
    const [customRoles, setCustomRoles] = useState([]);

    const suggestionsRef = useRef(null);
    const roleDropdownRef = useRef(null);
    const [roleDropdownOpen, setRoleDropdownOpen] = useState(false);

    useEffect(() => {
        fetchEmployees();
        fetchCustomRoles();
    }, []);

    // Close suggestions and dropdowns on click outside
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (suggestionsRef.current && !suggestionsRef.current.contains(e.target)) {
                setShowSuggestions(false);
            }
            if (roleDropdownRef.current && !roleDropdownRef.current.contains(e.target)) {
                setRoleDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const fetchEmployees = async () => {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/employees`);
            if (response.data) {
                setEmployees(response.data);
            }
        } catch (error) {
            console.error('Error fetching employees:', error);
        }
    };

    const fetchCustomRoles = async () => {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/metadata?category=roles`);
            if (response.data) {
                setCustomRoles(response.data);
            }
        } catch (error) {
            console.error('Error fetching custom roles:', error);
        }
    };

    const handleSearchChange = (e) => {
        const query = e.target.value;
        setSearchQuery(query);
        if (query.trim() === '') {
            setFilteredEmployees([]);
            setShowSuggestions(false);
        } else {
            const lower = query.toLowerCase();
            const filtered = employees.filter(emp =>
                (emp.name && emp.name.toLowerCase().includes(lower)) ||
                (emp.employeeId && emp.employeeId.toLowerCase().includes(lower)) ||
                (emp.designation && emp.designation.toLowerCase().includes(lower))
            );
            setFilteredEmployees(filtered);
            setShowSuggestions(true);
        }
    };

    const selectEmployee = (emp) => {
        setSelectedEmployee(emp);
        setRole(emp.role || 'General Staff');
        setStatus(emp.status || 'Active');

        // Merge role defaults -> role-level overrides (from Role Creation) -> stored custom permissions.
        // This ensures newly-added modules and Role Creation templates are preserved accurately.
        const empRoleName = emp.role || 'General Staff';
        const roleDefaults = getDefaultPermissionsForRole(empRoleName);
        const roleOverride = customRoles.find(
            cr => (cr.name || '').toLowerCase().trim() === empRoleName.toLowerCase().trim()
        );
        let merged = { ...roleDefaults };
        if (roleOverride?.permissions && Object.keys(roleOverride.permissions).length > 0) {
            Object.keys(roleOverride.permissions).forEach(modKey => {
                merged[modKey] = {
                    ...(merged[modKey] || {}),
                    ...roleOverride.permissions[modKey]
                };
            });
        }
        if (emp.permissions && Object.keys(emp.permissions).length > 0) {
            Object.keys(emp.permissions).forEach(modKey => {
                merged[modKey] = {
                    ...(merged[modKey] || {}),
                    ...emp.permissions[modKey]
                };
            });
        }
        setPermissions(merged);

        setSearchQuery(`${emp.name} (${emp.employeeId})`);
        setShowSuggestions(false);
        setAlertMsg(null);
        setPasswordAlert(null);
        setMfaResetAlert(null);
        setCustomPassword('');
    };

    const clearSelection = () => {
        setSelectedEmployee(null);
        setSearchQuery('');
        setAlertMsg(null);
        setPasswordAlert(null);
        setMfaResetAlert(null);
        setCustomPassword('');
        setPermissions({});
    };

    const handleRoleSelect = (selectedRole) => {
        setRole(selectedRole);
        setRoleDropdownOpen(false);

        // Custom confirmation modal instead of window.confirm
        setConfirmModal({
            title: 'Reset Permissions?',
            message: `Would you like to reset this employee's permissions to the default settings for the "${selectedRole}" role?`,
            type: 'warning',
            onConfirm: () => {
                // Check if it's a custom role OR overridden system role
                const customRoleObj = customRoles.find(cr => cr.name === selectedRole);
                if (customRoleObj) {
                    setPermissions(customRoleObj.permissions);
                } else {
                    setPermissions(getDefaultPermissionsForRole(selectedRole));
                }
            }
        });
    };

    const handlePermissionChange = (moduleKey, action) => {
        if (!selectedEmployee) return;
        setPermissions(prev => {
            const modulePerms = prev[moduleKey] || { view: false, add: false, edit: false, delete: false, special: false };
            return {
                ...prev,
                [moduleKey]: {
                    ...modulePerms,
                    [action]: !modulePerms[action]
                }
            };
        });
    };

    const handleToggleAllModulePermissions = (moduleKey) => {
        if (!selectedEmployee) return;
        const mod = MODULES_LIST.find(m => m.key === moduleKey);
        setPermissions(prev => {
            const modulePerms = prev[moduleKey] || { view: false, add: false, edit: false, delete: false, special: false };
            const anyChecked = Object.values(modulePerms).some(v => v);
            const newValue = !anyChecked;

            const updatedPerms = {
                view: newValue,
                add: newValue,
                edit: newValue,
                delete: newValue,
                special: newValue
            };

            if (mod && mod.specialLabels) {
                mod.specialLabels.forEach(sItem => {
                    updatedPerms[sItem.key] = newValue;
                });
            }

            return {
                ...prev,
                [moduleKey]: updatedPerms
            };
        });
    };

    const handleSaveAccess = async () => {
        if (!selectedEmployee) return;
        setIsSaving(true);
        setAlertMsg(null);

        try {
            // Save updated employee access configurations and permissions
            const updatedData = {
                ...selectedEmployee,
                role,
                status,
                permissions
            };

            const response = await axios.put(`${API_BASE_URL}/api/employees/${selectedEmployee._id}`, updatedData);
            if (response.data) {
                // Update local lists
                const updatedList = employees.map(emp => emp._id === selectedEmployee._id ? { ...emp, role, status, permissions } : emp);
                setEmployees(updatedList);
                setSelectedEmployee({ ...selectedEmployee, role, status, permissions });
                setAlertMsg({ type: 'success', text: 'System access configuration saved successfully!' });

                // Refresh the current logged-in user's permissions in React state
                // so sidebar/access gates update immediately without needing re-login
                try {
                    const sessionResp = await axios.get(`${API_BASE_URL}/api/auth/check`);
                    if (sessionResp.data?.authenticated && sessionResp.data?.user) {
                        const freshUser = sessionResp.data.user;
                        const safe = sanitizeUserForStorage(freshUser);
                        safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safe));
                        if (setCurrentUser) setCurrentUser(freshUser);
                    }
                } catch (e) {
                    // Non-critical: session refresh failed, sidebar may need manual refresh
                    console.warn('Session refresh after save failed:', e);
                }
            }
        } catch (error) {
            console.error('Error saving access configuration:', error);
            setAlertMsg({
                type: 'error',
                text: error.response?.data?.message || 'Failed to save configuration. Please try again.'
            });
        } finally {
            setIsSaving(false);
        }
    };

    const handleAutoResetPassword = () => {
        if (!selectedEmployee) return;
        setPasswordAlert(null);

        // Custom confirmation modal instead of window.confirm
        setConfirmModal({
            title: 'Reset Password?',
            message: `Are you sure you want to reset the login password for ${selectedEmployee.name}? This will generate a new random credential.`,
            type: 'danger',
            onConfirm: async () => {
                setIsChangingPassword(true);
                try {
                    const response = await axios.post(`${API_BASE_URL}/api/employees/${selectedEmployee._id}/reset-password`);
                    if (response.data && response.data.newPassword) {
                        setPasswordAlert({
                            type: 'success',
                            text: 'Password reset successful! Copy the new generated password below:',
                            newPass: response.data.newPassword
                        });
                    }
                } catch (error) {
                    console.error('Error resetting password:', error);
                    setPasswordAlert({
                        type: 'error',
                        text: error.response?.data?.message || 'Failed to reset password.'
                    });
                } finally {
                    setIsChangingPassword(false);
                }
            }
        });
    };

    const handleResetEmployeeMfa = () => {
        if (!selectedEmployee) return;
        setMfaResetAlert(null);

        setConfirmModal({
            title: 'Reset User MFA?',
            message: `Reset Two-Factor Authentication for ${selectedEmployee.name} (${selectedEmployee.employeeId})? Their active sessions will be signed out and they will be required to set up Google Authenticator or Email OTP again on next login.`,
            type: 'danger',
            onConfirm: async () => {
                setIsResettingMfa(true);
                try {
                    const response = await axios.post(`${API_BASE_URL}/api/employees/${selectedEmployee._id}/reset-mfa`);
                    if (response.data?.success) {
                        setMfaResetAlert({
                            type: 'success',
                            text: response.data.message || 'MFA reset successfully.'
                        });
                        const clearedMfa = {
                            enabled: false,
                            methods: { totp: false, email: false },
                            preferredMethod: 'totp'
                        };
                        setSelectedEmployee(prev => prev ? { ...prev, mfaStatus: clearedMfa } : prev);
                        setEmployees(prev => prev.map(e => e._id === selectedEmployee._id ? { ...e, mfaStatus: clearedMfa } : e));
                    }
                } catch (error) {
                    console.error('Error resetting MFA:', error);
                    setMfaResetAlert({
                        type: 'error',
                        text: error.response?.data?.message || 'Failed to reset MFA.'
                    });
                } finally {
                    setIsResettingMfa(false);
                }
            }
        });
    };

    const handleChangePasswordCustom = async (e) => {
        e.preventDefault();
        if (!selectedEmployee) return;
        const policyCheck = checkPasswordPolicy(customPassword);
        if (!policyCheck.valid) {
            setPasswordAlert({ type: 'error', text: policyCheck.message });
            return;
        }

        setPasswordAlert(null);
        setIsChangingPassword(true);

        try {
            const response = await axios.post(`${API_BASE_URL}/api/employees/${selectedEmployee._id}/change-password`, {
                newPassword: customPassword
            });
            if (response.data && response.data.success) {
                setPasswordAlert({ type: 'success', text: 'Password updated successfully!' });
                setCustomPassword('');
            }
        } catch (error) {
            console.error('Error changing custom password:', error);
            setPasswordAlert({
                type: 'error',
                text: error.response?.data?.message || 'Failed to update password.'
            });
        } finally {
            setIsChangingPassword(false);
        }
    };

    const handleCopyPassword = (pass) => {
        navigator.clipboard.writeText(pass);
        setCopiedPassword(true);
        setTimeout(() => setCopiedPassword(false), 2000);
    };

    const staticRolesList = ['Admin', 'Incharge', 'LC Manager', 'Sales Manager', 'Accounts Manager', 'Border Manager', 'Data Entry', 'General Staff'];
    // Merge static roles with dynamic custom roles
    const rolesList = [...staticRolesList, ...customRoles.map(cr => cr.name)];

    return (
        <div className="flex-1 space-y-6">
            {/* Header */}
            <div className="flex flex-col items-center text-center pb-4 border-b border-gray-100">
                <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mb-2.5 shadow-2xs">
                    <ShieldIcon className="w-6 h-6" />
                </div>
                <h1 className="text-xl sm:text-2xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent font-sans">
                    System Access Control
                </h1>
                <p className="text-xs sm:text-sm text-gray-500 mt-1 font-sans max-w-lg leading-relaxed">
                    Configure roles, login permissions, granular module-based rights, and manage credentials for employees.
                </p>
            </div>

            {/* Global Success / Error Message banner */}
            {alertMsg && (
                <div className={`p-4 rounded-xl flex items-start space-x-3 text-sm font-sans animate-in fade-in slide-in-from-top-2 duration-200 ${alertMsg.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-rose-50 text-rose-700 border border-rose-100'}`}>
                    {alertMsg.type === 'success' ? <CheckIcon className="w-5 h-5 flex-shrink-0" /> : <XIcon className="w-5 h-5 flex-shrink-0" />}
                    <span>{alertMsg.text}</span>
                </div>
            )}

            {/* Main Layout Flow */}
            <div className="space-y-6">

                {/* Row 1: Select Employee & Employee Name Card (Same line) */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
                    {/* Select Employee Card */}
                    <div className="bg-white rounded-2xl border border-gray-200/80 p-4 sm:p-5 shadow-sm space-y-4 flex flex-col justify-between">
                        <div>
                            <h2 className="text-base font-semibold text-gray-800 font-sans flex items-center mb-3">
                                <span className="w-1.5 h-4 bg-blue-500 rounded-full mr-2"></span>
                                Select Employee
                            </h2>

                            <div className="relative" ref={suggestionsRef}>
                                <div className="relative">
                                    <SearchIcon className="absolute left-3.5 top-3 w-4 h-4 text-gray-400" />
                                    <input
                                        type="text"
                                        placeholder="Search by name, ID..."
                                        value={searchQuery}
                                        onChange={handleSearchChange}
                                        onFocus={() => setShowSuggestions(true)}
                                        className="w-full pl-10 pr-10 py-2.5 bg-gray-55 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all text-sm font-sans"
                                    />
                                    {searchQuery && (
                                        <button
                                            onClick={clearSelection}
                                            className="absolute right-3.5 top-3 text-gray-400 hover:text-gray-600 cursor-pointer"
                                        >
                                            <XIcon className="w-4 h-4" />
                                        </button>
                                    )}
                                </div>

                                {/* Suggestions List */}
                                {showSuggestions && filteredEmployees.length > 0 && (
                                    <div className="absolute z-50 w-full mt-1.5 bg-white border border-gray-100 rounded-xl shadow-xl max-h-60 overflow-y-auto py-1 divide-y divide-gray-100">
                                        {filteredEmployees.map(emp => (
                                            <button
                                                key={emp._id}
                                                onClick={() => selectEmployee(emp)}
                                                className="w-full px-4 py-3 text-left hover:bg-blue-50/50 transition-colors flex items-center justify-between"
                                            >
                                                <div>
                                                    <p className="text-sm font-semibold text-gray-800 font-sans">{emp.name}</p>
                                                    <p className="text-xs text-gray-500 mt-0.5 font-sans">{emp.designation} • {emp.department}</p>
                                                </div>
                                                <span className="text-xs bg-gray-100 text-gray-600 font-mono px-2 py-1 rounded">
                                                    {emp.employeeId}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                )}

                                {showSuggestions && searchQuery && filteredEmployees.length === 0 && (
                                    <div className="absolute z-50 w-full mt-1.5 bg-white border border-gray-100 rounded-xl shadow-xl p-4 text-center text-sm text-gray-500 font-sans">
                                        No employees found
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Recent / Helper Info */}
                        <div className="pt-3 border-t border-gray-50 mt-2">
                            <p className="text-xs text-gray-400 leading-relaxed font-sans">
                                {selectedEmployee ? `Selected: ${selectedEmployee.name} (${selectedEmployee.employeeId})` : "Start typing an employee's name or ID above to view and modify their portal permissions."}
                            </p>
                        </div>
                    </div>

                    {/* Employee Profile Summary Card */}
                    {selectedEmployee ? (
                        <div className="bg-gradient-to-r from-slate-900 to-slate-800 rounded-2xl p-5 sm:p-6 text-white shadow-lg relative overflow-hidden flex flex-col justify-center animate-in fade-in duration-300 min-h-[140px]">
                            <div className="absolute -right-10 -bottom-10 opacity-10 pointer-events-none">
                                <ShieldIcon className="w-40 h-40" />
                            </div>
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
                                <div className="flex items-center space-x-3 sm:space-x-4">
                                    <div className="w-12 h-12 bg-white/10 rounded-xl flex items-center justify-center backdrop-blur-md flex-shrink-0">
                                        <UserIcon className="w-6 h-6 text-blue-400" />
                                    </div>
                                    <div className="min-w-0">
                                        <h3 className="text-base sm:text-lg font-bold font-sans truncate">{selectedEmployee.name}</h3>
                                        <p className="text-xs text-slate-300 mt-0.5 font-sans truncate">{selectedEmployee.designation} • {selectedEmployee.department}</p>
                                    </div>
                                </div>
                                <div className="flex flex-row items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t border-white/10 sm:border-0">
                                    <div className="text-left sm:text-right">
                                        <p className="text-[10px] text-slate-400 uppercase tracking-widest font-sans">Username / ID</p>
                                        <p className="text-sm font-mono font-bold text-blue-400">{selectedEmployee.employeeId}</p>
                                    </div>
                                    <div className={`px-2.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wider font-sans ${status === 'Active' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
                                        {status}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="bg-white rounded-2xl border border-dashed border-gray-200 p-5 sm:p-6 flex flex-col items-center justify-center text-center shadow-sm min-h-[140px]">
                            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-500 flex items-center justify-center mb-2">
                                <UserIcon className="w-5 h-5" />
                            </div>
                            <p className="text-sm font-semibold text-gray-700 font-sans">No Employee Selected</p>
                            <p className="text-xs text-gray-400 mt-0.5 font-sans max-w-xs">
                                Select an employee from the search box to load their profile, credentials, and access rights.
                            </p>
                        </div>
                    )}
                </div>

                {/* Row 2: Access Configuration and Credentials & Security (Same line) */}
                {selectedEmployee && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch animate-in fade-in duration-300">
                        {/* Access Configuration Panel */}
                        <div className="bg-white rounded-2xl border border-gray-200/80 p-4 sm:p-6 shadow-sm space-y-6 flex flex-col justify-between">
                            <div>
                                <h3 className="text-base font-semibold text-gray-800 font-sans flex items-center pb-3 border-b border-gray-100">
                                    <span className="w-1.5 h-4 bg-indigo-500 rounded-full mr-2"></span>
                                    Access Configuration
                                </h3>

                                <div className="space-y-4 mt-4">
                                    {/* Role Configuration */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-semibold text-gray-700 font-sans">System Access Role</label>
                                        <div className="relative" ref={roleDropdownRef}>
                                            <button
                                                type="button"
                                                onClick={() => setRoleDropdownOpen(!roleDropdownOpen)}
                                                className="w-full px-4 py-2.5 bg-gray-55 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all text-sm text-gray-800 text-left flex items-center justify-between font-sans"
                                            >
                                                <span>{role}</span>
                                                <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${roleDropdownOpen ? 'rotate-180' : ''}`} />
                                            </button>
                                            {roleDropdownOpen && (
                                                <div className="absolute z-50 w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto py-1">
                                                    {rolesList.map(opt => (
                                                        <button
                                                            key={opt}
                                                            type="button"
                                                            onClick={() => handleRoleSelect(opt)}
                                                            className={`w-full px-4 py-2 text-left text-sm transition-colors font-sans ${role === opt ? 'bg-blue-55 text-blue-700 font-medium' : 'text-gray-700 hover:bg-gray-55'}`}
                                                        >
                                                            {opt}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Login Enabled/Disabled Status */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-semibold text-gray-700 font-sans">Login Permission</label>
                                        <div className="flex items-center space-x-3 mt-1.5">
                                            <button
                                                type="button"
                                                onClick={() => setStatus(status === 'Active' ? 'Inactive' : 'Active')}
                                                className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out outline-none ${status === 'Active' ? 'bg-emerald-500' : 'bg-gray-200'}`}
                                            >
                                                <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${status === 'Active' ? 'translate-x-5' : 'translate-x-0'}`} />
                                            </button>
                                            <span className={`text-sm font-medium font-sans ${status === 'Active' ? 'text-emerald-600 font-bold' : 'text-gray-500'}`}>
                                                {status === 'Active' ? 'Enabled (Active)' : 'Disabled (Deactivated)'}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="pt-4 border-t border-gray-50 flex justify-end mt-4">
                                <button
                                    type="button"
                                    onClick={handleSaveAccess}
                                    disabled={isSaving}
                                    className="w-full sm:w-auto justify-center px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium text-sm transition-all hover:shadow-lg disabled:opacity-60 disabled:cursor-not-allowed flex items-center space-x-2 font-sans cursor-pointer"
                                >
                                    {isSaving ? (
                                        <>
                                            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                            <span>Saving...</span>
                                        </>
                                    ) : (
                                        <>
                                            <CheckIcon className="w-4 h-4" />
                                            <span>Save Access Details</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>

                        {/* Credentials & Security Panel */}
                        <div className="bg-white rounded-2xl border border-gray-200/80 p-4 sm:p-6 shadow-sm space-y-6 flex flex-col justify-between">
                            <div>
                                <h3 className="text-base font-semibold text-gray-800 font-sans flex items-center pb-3 border-b border-gray-100">
                                    <span className="w-1.5 h-4 bg-emerald-500 rounded-full mr-2"></span>
                                    Credentials & Security
                                </h3>

                                {passwordAlert && (
                                    <div className={`p-4 rounded-xl flex flex-col space-y-2 text-sm font-sans mt-4 ${passwordAlert.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-100' : 'bg-rose-50 text-rose-800 border border-rose-100'}`}>
                                        <div className="flex items-start space-x-3">
                                            {passwordAlert.type === 'success' ? <CheckIcon className="w-5 h-5 flex-shrink-0" /> : <XIcon className="w-5 h-5 flex-shrink-0" />}
                                            <span>{passwordAlert.text}</span>
                                        </div>
                                        {passwordAlert.newPass && (
                                            <div className="flex items-center justify-between bg-white border border-emerald-200 rounded-lg p-2.5 mt-2 font-mono text-base font-bold text-gray-900 shadow-sm animate-pulse">
                                                <span>{passwordAlert.newPass}</span>
                                                <button
                                                    onClick={() => handleCopyPassword(passwordAlert.newPass)}
                                                    className={`px-2.5 py-1 text-xs rounded font-sans cursor-pointer transition-colors ${copiedPassword ? 'bg-emerald-100 text-emerald-800' : 'bg-emerald-600 text-white hover:bg-emerald-75'}`}
                                                >
                                                    {copiedPassword ? 'Copied!' : 'Copy'}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div className="space-y-6 mt-4">
                                    {/* Auto Reset Password */}
                                    <div className="space-y-3">
                                        <h4 className="text-sm font-semibold text-gray-700 font-sans">Option 1: Auto-generate Password</h4>
                                        <p className="text-xs text-gray-400 leading-relaxed font-sans">
                                            Click below to automatically generate a secure, random password. Copy it as it is shown only once.
                                        </p>
                                        <button
                                            type="button"
                                            onClick={handleAutoResetPassword}
                                            disabled={isChangingPassword}
                                            className="w-full justify-center px-5 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl font-semibold text-xs tracking-wide uppercase transition-all flex items-center space-x-2 disabled:opacity-60 disabled:cursor-not-allowed font-sans cursor-pointer"
                                        >
                                            <RefreshIcon className="w-4 h-4" />
                                            <span>Auto-Generate Password</span>
                                        </button>
                                    </div>

                                    <div className="border-t border-gray-100 pt-3"></div>

                                    {/* Manual Set Password */}
                                    <form onSubmit={handleChangePasswordCustom} className="space-y-3">
                                        <h4 className="text-sm font-semibold text-gray-700 font-sans">Option 2: Set Custom Password</h4>
                                        <p className="text-xs text-gray-400 leading-relaxed font-sans">
                                            Minimum 8 characters, at least 1 uppercase letter, and 1 special character.
                                        </p>
                                        <div className="space-y-3">
                                            <div className="relative">
                                                <input
                                                    type={showPassword ? "text" : "password"}
                                                    placeholder="Min 8 chars, 1 uppercase, 1 special"
                                                    value={customPassword}
                                                    onChange={(e) => setCustomPassword(e.target.value)}
                                                    disabled={isChangingPassword}
                                                    className="w-full pl-4 pr-10 py-2.5 bg-gray-55 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all text-sm font-sans"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowPassword(!showPassword)}
                                                    className="absolute right-3.5 top-3 text-gray-400 hover:text-gray-600 cursor-pointer"
                                                >
                                                    <EyeIcon className="w-4 h-4" />
                                                </button>
                                            </div>
                                            {customPassword && (() => {
                                                const check = checkPasswordPolicy(customPassword);
                                                return (
                                                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-sans">
                                                        <span className={check.checks.minLength ? 'text-emerald-600 font-semibold' : 'text-gray-400'}>
                                                            {check.checks.minLength ? '✓' : '○'} 8+ chars
                                                        </span>
                                                        <span className={check.checks.uppercase ? 'text-emerald-600 font-semibold' : 'text-gray-400'}>
                                                            {check.checks.uppercase ? '✓' : '○'} 1 uppercase
                                                        </span>
                                                        <span className={check.checks.specialChar ? 'text-emerald-600 font-semibold' : 'text-gray-400'}>
                                                            {check.checks.specialChar ? '✓' : '○'} 1 special char
                                                        </span>
                                                    </div>
                                                );
                                            })()}
                                            <button
                                                type="submit"
                                                disabled={isChangingPassword || !customPassword}
                                                className="w-full px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-medium text-xs transition-all disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap font-sans cursor-pointer"
                                            >
                                                Set Custom Password
                                            </button>
                                        </div>
                                    </form>

                                    <div className="border-t border-gray-100 pt-3"></div>

                                    {/* Two-Factor Authentication (MFA) Admin Controls */}
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <h4 className="text-sm font-semibold text-gray-700 font-sans">Two-Factor Authentication (MFA)</h4>
                                            {(() => {
                                                const mfa = selectedEmployee?.mfaStatus;
                                                const hasTotp = Boolean(mfa?.methods?.totp);
                                                const hasEmail = Boolean(mfa?.methods?.email);
                                                if (mfa?.enabled && (hasTotp || hasEmail)) {
                                                    const label = hasTotp && hasEmail
                                                        ? 'Authenticator + Email'
                                                        : hasTotp
                                                            ? 'Google Authenticator'
                                                            : 'Email OTP';
                                                    return (
                                                        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            {label}
                                                        </span>
                                                    );
                                                }
                                                return (
                                                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                                        Pending First Login Setup
                                                    </span>
                                                );
                                            })()}
                                        </div>
                                        <p className="text-xs text-gray-400 leading-relaxed font-sans">
                                            MFA is mandatory for all users. If this employee lost their phone or email access, reset their MFA so they can re-enroll on next login.
                                        </p>
                                        {mfaResetAlert && (
                                            <div className={`p-3 rounded-xl text-xs font-sans ${mfaResetAlert.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                                                {mfaResetAlert.text}
                                            </div>
                                        )}
                                        <button
                                            type="button"
                                            onClick={handleResetEmployeeMfa}
                                            disabled={isResettingMfa || !selectedEmployee?.mfaStatus?.enabled}
                                            className="w-full justify-center px-5 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-semibold text-xs tracking-wide uppercase transition-all flex items-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed font-sans cursor-pointer"
                                        >
                                            <ShieldIcon className="w-4 h-4" />
                                            <span>{isResettingMfa ? 'Resetting MFA...' : 'Reset User MFA'}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* Row 3: Module-based Permissions Matrix (Responsive Cards + Table View) */}
                <div className="w-full">
                    <div className="bg-white rounded-2xl border border-gray-200/80 p-4 sm:p-6 shadow-sm space-y-4 animate-in fade-in duration-300">
                        {/* Card Header & Controls */}
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-gray-100">
                            <div>
                                <h3 className="text-base font-semibold text-gray-800 font-sans flex items-center">
                                    <span className="w-1.5 h-4 bg-blue-500 rounded-full mr-2 flex-shrink-0"></span>
                                    <span>Module-based Permissions</span>
                                </h3>
                                <p className="text-xs text-gray-400 font-sans mt-0.5 ml-3.5">
                                    {!selectedEmployee ? (
                                        <span className="text-amber-600 font-medium flex items-center gap-1">
                                            <span>Preview Mode</span>
                                            <span>•</span>
                                            <span>Select an employee above to edit</span>
                                        </span>
                                    ) : (
                                        <span>Configuring for <strong className="text-gray-700">{selectedEmployee.name}</strong> ({role})</span>
                                    )}
                                </p>
                            </div>

                            <div className="flex items-center gap-2 self-start sm:self-auto">
                                {/* View Toggle */}
                                <div className="inline-flex bg-gray-100 p-1 rounded-xl border border-gray-200/60">
                                    <button
                                        type="button"
                                        onClick={() => setViewMode('cards')}
                                        className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${viewMode === 'cards'
                                                ? 'bg-white text-blue-700 shadow-sm border border-gray-200/50'
                                                : 'text-gray-500 hover:text-gray-800'
                                            }`}
                                        title="Card view (optimized for mobile)"
                                    >
                                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>
                                        <span>Cards</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setViewMode('table')}
                                        className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${viewMode === 'table'
                                                ? 'bg-white text-blue-700 shadow-sm border border-gray-200/50'
                                                : 'text-gray-500 hover:text-gray-800'
                                            }`}
                                        title="Table view (full matrix)"
                                    >
                                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18" /></svg>
                                        <span>Table</span>
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Search Filter Bar */}
                        <div className="relative">
                            <SearchIcon className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                placeholder="Search modules..."
                                value={moduleSearch}
                                onChange={(e) => setModuleSearch(e.target.value)}
                                className="w-full pl-9 pr-8 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-sans focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                            />
                            {moduleSearch && (
                                <button
                                    type="button"
                                    onClick={() => setModuleSearch('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 cursor-pointer"
                                >
                                    <XIcon className="w-3.5 h-3.5" />
                                </button>
                            )}
                        </div>

                        {/* Cards View (default on mobile / selectable on desktop) */}
                        {viewMode === 'cards' && (
                            <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                                {filteredModulesList.length === 0 ? (
                                    <div className="text-center py-8 text-gray-400 text-xs font-sans">
                                        No modules found matching "{moduleSearch}"
                                    </div>
                                ) : (
                                    filteredModulesList.map(mod => {
                                        const activePerms = selectedEmployee ? permissions : previewPermissions;
                                        const mPerms = activePerms[mod.key] || { view: false, add: false, edit: false, delete: false, special: false };
                                        const anyActive = Object.values(mPerms).some(Boolean);
                                        return (
                                            <div
                                                key={mod.key}
                                                className="bg-white rounded-xl border border-gray-200/90 p-3.5 shadow-xs space-y-3 hover:border-blue-200 transition-all"
                                            >
                                                {/* Card Header: Module Name & Toggle All */}
                                                <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${anyActive ? 'bg-blue-600' : 'bg-gray-300'}`}></span>
                                                        <span className="font-semibold text-gray-800 text-sm font-sans truncate">{mod.label}</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        disabled={!selectedEmployee}
                                                        onClick={() => handleToggleAllModulePermissions(mod.key)}
                                                        className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors flex-shrink-0 font-sans ${!selectedEmployee
                                                                ? 'text-gray-400 bg-gray-50 border-gray-200 cursor-not-allowed'
                                                                : 'text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 border-blue-200 cursor-pointer'
                                                            }`}
                                                    >
                                                        Toggle All
                                                    </button>
                                                </div>

                                                {/* Standard 4 CRUD Permissions */}
                                                <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                                                    {[
                                                        { key: 'view', label: 'View' },
                                                        { key: 'add', label: 'Add' },
                                                        { key: 'edit', label: 'Edit' },
                                                        { key: 'delete', label: 'Delete' }
                                                    ].map(act => {
                                                        const isChecked = !!mPerms[act.key];
                                                        return (
                                                            <label
                                                                key={act.key}
                                                                className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl border transition-all select-none ${!selectedEmployee
                                                                        ? 'cursor-not-allowed opacity-60 bg-gray-50 border-gray-200 text-gray-400'
                                                                        : isChecked
                                                                            ? 'cursor-pointer bg-blue-50 border-blue-300 text-blue-700 shadow-xs'
                                                                            : 'cursor-pointer bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
                                                                    }`}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isChecked}
                                                                    disabled={!selectedEmployee}
                                                                    onChange={() => handlePermissionChange(mod.key, act.key)}
                                                                    className={`w-4.5 h-4.5 rounded text-blue-600 focus:ring-blue-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                                                                />
                                                                <span className="text-[11px] font-semibold mt-1 font-sans">
                                                                    {act.label}
                                                                </span>
                                                            </label>
                                                        );
                                                    })}
                                                </div>

                                                {/* Special Permissions (if any) */}
                                                {((mod.specialLabels && mod.specialLabels.length > 0) || mod.specialLabel) && (
                                                    <div className="pt-2 border-t border-gray-100 space-y-2">
                                                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-gray-400 uppercase tracking-wider font-sans">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0"></span>
                                                            <span>Special Permissions</span>
                                                        </div>
                                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                                            {mod.specialLabels ? (
                                                                mod.specialLabels.map(sItem => {
                                                                    const isChecked = !!mPerms[sItem.key];
                                                                    return (
                                                                        <label
                                                                            key={sItem.key}
                                                                            className={`flex items-center gap-2 p-2 rounded-lg border text-xs transition-all select-none ${!selectedEmployee
                                                                                    ? 'cursor-not-allowed opacity-60 bg-gray-50 border-gray-200 text-gray-400'
                                                                                    : isChecked
                                                                                        ? 'cursor-pointer bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold shadow-xs'
                                                                                        : 'cursor-pointer bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                                                                                }`}
                                                                        >
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={isChecked}
                                                                                disabled={!selectedEmployee}
                                                                                onChange={() => handlePermissionChange(mod.key, sItem.key)}
                                                                                className={`w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300 flex-shrink-0 ${!selectedEmployee ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                                                                            />
                                                                            <span className="text-[11px] leading-tight font-sans">
                                                                                {sItem.label}
                                                                            </span>
                                                                        </label>
                                                                    );
                                                                })
                                                            ) : mod.specialLabel ? (
                                                                <label
                                                                    className={`flex items-center gap-2 p-2 rounded-lg border text-xs transition-all select-none ${!selectedEmployee
                                                                            ? 'cursor-not-allowed opacity-60 bg-gray-50 border-gray-200 text-gray-400'
                                                                            : !!mPerms.special
                                                                                ? 'cursor-pointer bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold shadow-xs'
                                                                                : 'cursor-pointer bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                                                                        }`}
                                                                >
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={!!mPerms.special}
                                                                        disabled={!selectedEmployee}
                                                                        onChange={() => handlePermissionChange(mod.key, 'special')}
                                                                        className={`w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300 flex-shrink-0 ${!selectedEmployee ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                                                                    />
                                                                    <span className="text-[11px] leading-tight font-sans">
                                                                        {mod.specialLabel}
                                                                    </span>
                                                                </label>
                                                            ) : null}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        )}

                        {/* Table View (Responsive Table with Sticky Module Column & align-top) */}
                        {viewMode === 'table' && (
                            <div className="overflow-x-auto rounded-xl border border-gray-200 shadow-xs max-h-[600px] overflow-y-auto">
                                <table className="min-w-[800px] w-full text-left text-sm border-collapse">
                                    <thead className="sticky top-0 z-20">
                                        <tr className="bg-gray-50 border-b border-gray-200 text-gray-600 text-xs font-semibold uppercase tracking-wider">
                                            <th className="px-4 py-3 font-sans sticky left-0 bg-gray-50 z-30 shadow-[2px_0_4px_rgba(0,0,0,0.05)] w-44">Module Name</th>
                                            <th className="px-3 py-3 text-center font-sans w-16">View</th>
                                            <th className="px-3 py-3 text-center font-sans w-16">Add</th>
                                            <th className="px-3 py-3 text-center font-sans w-16">Edit</th>
                                            <th className="px-3 py-3 text-center font-sans w-16">Delete</th>
                                            <th className="px-4 py-3 text-center font-sans min-w-[280px]">Special</th>
                                            <th className="px-3 py-3 text-center font-sans w-24">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100 bg-white">
                                        {filteredModulesList.length === 0 ? (
                                            <tr>
                                                <td colSpan="7" className="text-center py-8 text-gray-400 text-xs font-sans">
                                                    No modules found matching "{moduleSearch}"
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredModulesList.map(mod => {
                                                const activePerms = selectedEmployee ? permissions : previewPermissions;
                                                const mPerms = activePerms[mod.key] || { view: false, add: false, edit: false, delete: false, special: false };
                                                return (
                                                    <tr key={mod.key} className="hover:bg-slate-50/60 transition-colors align-top">
                                                        {/* Module Name (Sticky) */}
                                                        <td className="px-4 py-3.5 font-medium text-gray-800 font-sans align-top whitespace-nowrap sticky left-0 bg-white z-10 shadow-[2px_0_4px_rgba(0,0,0,0.03)]">
                                                            {mod.label}
                                                        </td>

                                                        {/* View checkbox */}
                                                        <td className="px-3 py-3.5 text-center align-top">
                                                            <input
                                                                type="checkbox"
                                                                checked={!!mPerms.view}
                                                                disabled={!selectedEmployee}
                                                                onChange={() => handlePermissionChange(mod.key, 'view')}
                                                                className={`w-4.5 h-4.5 rounded text-blue-600 focus:ring-blue-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                                                            />
                                                        </td>

                                                        {/* Add checkbox */}
                                                        <td className="px-3 py-3.5 text-center align-top">
                                                            <input
                                                                type="checkbox"
                                                                checked={!!mPerms.add}
                                                                disabled={!selectedEmployee}
                                                                onChange={() => handlePermissionChange(mod.key, 'add')}
                                                                className={`w-4.5 h-4.5 rounded text-blue-600 focus:ring-blue-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                                                            />
                                                        </td>

                                                        {/* Edit checkbox */}
                                                        <td className="px-3 py-3.5 text-center align-top">
                                                            <input
                                                                type="checkbox"
                                                                checked={!!mPerms.edit}
                                                                disabled={!selectedEmployee}
                                                                onChange={() => handlePermissionChange(mod.key, 'edit')}
                                                                className={`w-4.5 h-4.5 rounded text-blue-600 focus:ring-blue-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                                                            />
                                                        </td>

                                                        {/* Delete checkbox */}
                                                        <td className="px-3 py-3.5 text-center align-top">
                                                            <input
                                                                type="checkbox"
                                                                checked={!!mPerms.delete}
                                                                disabled={!selectedEmployee}
                                                                onChange={() => handlePermissionChange(mod.key, 'delete')}
                                                                className={`w-4.5 h-4.5 rounded text-blue-600 focus:ring-blue-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                                                            />
                                                        </td>

                                                        {/* Special checkbox */}
                                                        <td className="px-3 py-3.5 text-center align-top">
                                                            {mod.specialLabels && Array.isArray(mod.specialLabels) ? (
                                                                <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-lg mx-auto">
                                                                    {mod.specialLabels.map(sItem => (
                                                                        <label
                                                                            key={sItem.key}
                                                                            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors select-none ${!selectedEmployee
                                                                                    ? 'cursor-not-allowed opacity-50 bg-gray-50 border-gray-200 text-gray-400'
                                                                                    : mPerms[sItem.key]
                                                                                        ? 'cursor-pointer bg-emerald-50 border-emerald-200 text-emerald-800'
                                                                                        : 'cursor-pointer bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                                                                                }`}
                                                                        >
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={!!mPerms[sItem.key]}
                                                                                disabled={!selectedEmployee}
                                                                                onChange={() => handlePermissionChange(mod.key, sItem.key)}
                                                                                className={`w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                                                                            />
                                                                            <span className="whitespace-nowrap font-sans">{sItem.label}</span>
                                                                        </label>
                                                                    ))}
                                                                </div>
                                                            ) : mod.specialLabel ? (
                                                                <label
                                                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors select-none ${!selectedEmployee
                                                                            ? 'cursor-not-allowed opacity-50 bg-gray-50 border-gray-200 text-gray-400'
                                                                            : mPerms.special
                                                                                ? 'cursor-pointer bg-emerald-50 border-emerald-200 text-emerald-800'
                                                                                : 'cursor-pointer bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                                                                        }`}
                                                                >
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={!!mPerms.special}
                                                                        disabled={!selectedEmployee}
                                                                        onChange={() => handlePermissionChange(mod.key, 'special')}
                                                                        className={`w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300 ${!selectedEmployee ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                                                                    />
                                                                    <span className="whitespace-nowrap font-sans">{mod.specialLabel}</span>
                                                                </label>
                                                            ) : (
                                                                <span className="text-gray-300 font-sans font-medium select-none">-</span>
                                                            )}
                                                        </td>

                                                        {/* Actions: Toggle All */}
                                                        <td className="px-3 py-3.5 text-center align-top">
                                                            <button
                                                                type="button"
                                                                disabled={!selectedEmployee}
                                                                onClick={() => handleToggleAllModulePermissions(mod.key)}
                                                                className={`text-xs font-sans whitespace-nowrap ${!selectedEmployee
                                                                        ? 'text-gray-400 cursor-not-allowed'
                                                                        : 'text-blue-600 hover:text-blue-800 hover:underline cursor-pointer'
                                                                    }`}
                                                            >
                                                                Toggle All
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {/* Bottom Save Bar */}
                        <div className="pt-4 border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                            {!selectedEmployee ? (
                                <>
                                    <p className="text-xs text-gray-500 font-sans flex items-center gap-1.5 text-center sm:text-left">
                                        <span className="w-2 h-2 rounded-full bg-amber-400 inline-block flex-shrink-0"></span>
                                        Select an employee from the panel above to modify and save their permissions.
                                    </p>
                                    <button
                                        type="button"
                                        disabled
                                        className="w-full sm:w-auto px-6 py-2.5 bg-gray-100 text-gray-400 border border-gray-200 rounded-xl font-medium text-sm cursor-not-allowed flex items-center justify-center space-x-2 font-sans"
                                    >
                                        <CheckIcon className="w-4 h-4" />
                                        <span>Save Access & Permissions</span>
                                    </button>
                                </>
                            ) : (
                                <>
                                    <p className="text-xs text-gray-400 font-sans text-center sm:text-left">
                                        Click save to apply changes for <strong className="text-gray-700">{selectedEmployee.name}</strong>.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={handleSaveAccess}
                                        disabled={isSaving}
                                        className="w-full sm:w-auto px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium text-sm transition-all hover:shadow-lg disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center space-x-2 font-sans cursor-pointer"
                                    >
                                        {isSaving ? (
                                            <>
                                                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                                <span>Saving...</span>
                                            </>
                                        ) : (
                                            <>
                                                <CheckIcon className="w-4 h-4" />
                                                <span>Save Access & Permissions</span>
                                            </>
                                        )}
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </div>

            </div>

            {/* Custom Premium Confirm Modal */}
            {confirmModal && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] overflow-y-auto flex items-center justify-center p-4">
                    {/* Backdrop */}
                    <div
                        className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity"
                        onClick={() => setConfirmModal(null)}
                    ></div>

                    {/* Modal Content */}
                    <div className="relative bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 transform transition-all animate-in zoom-in-95 duration-200">
                        <div className="flex items-start space-x-4">
                            <div className={`p-3 rounded-xl flex-shrink-0 ${confirmModal.type === 'danger' ? 'bg-rose-50 text-rose-600' :
                                    confirmModal.type === 'warning' ? 'bg-amber-50 text-amber-600' :
                                        'bg-blue-50 text-blue-600'
                                }`}>
                                <ShieldIcon className="w-6 h-6" />
                            </div>
                            <div className="flex-1">
                                <h3 className="text-base font-bold text-gray-900 font-sans">{confirmModal.title}</h3>
                                <p className="text-sm text-gray-500 mt-2 font-sans leading-relaxed">{confirmModal.message}</p>
                            </div>
                        </div>

                        <div className="mt-6 flex items-center justify-end space-x-3">
                            <button
                                type="button"
                                onClick={() => setConfirmModal(null)}
                                className="px-4 py-2 bg-gray-55 hover:bg-gray-100 text-gray-700 rounded-xl text-sm font-medium transition-colors font-sans"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    confirmModal.onConfirm();
                                    setConfirmModal(null);
                                }}
                                className={`px-4 py-2 rounded-xl text-sm font-medium text-white transition-colors font-sans ${confirmModal.type === 'danger' ? 'bg-rose-600 hover:bg-rose-700' :
                                        confirmModal.type === 'warning' ? 'bg-amber-600 hover:bg-amber-700' :
                                            'bg-blue-600 hover:bg-blue-700'
                                    }`}
                            >
                                Confirm
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default SystemAccess;
