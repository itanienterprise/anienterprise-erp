/* eslint-disable react-hooks/set-state-in-effect */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import axios from '../../../utils/api';
import { API_BASE_URL, formatDate } from '../../../utils/helpers';
import { decryptData } from '../../../utils/encryption';
import { queryClient } from '../../../utils/queryClient';
import { getSocket } from '../../../utils/socket';
import { hasPermission } from '../../../utils/permissionHelper';
import {
    SearchIcon, PlusIcon, EditIcon, TrashIcon, XIcon,
    ChevronDownIcon, DollarSignIcon, BuildingIcon,
    ArrowDownLeftIcon, ArrowUpRightIcon, FileTextIcon,
    CheckCircle2Icon, FunnelIcon, CheckIcon, WalletIcon, PrinterIcon,
    ClockIcon, BarChartIcon
} from '../../Icons';
import ReportFormatModal from '../../shared/ReportFormatModal';
import { generatePattyCashReportPDF } from '../../../utils/pdfGenerator';
import { generatePattyCashReportExcel } from '../../../utils/excelGenerator';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar, { ALL_PAGE_SIZE } from '../../shared/PaginationBar';
import { formatFirstName } from '../IPManagement/IPManagement';
import '../PaymentCollection/PaymentCollection.css';
import './PattyCash.css';

const getLocalDateStr = (offsetDays = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

const toDateStr = (dateVal) => {
    if (!dateVal) return '';
    if (dateVal instanceof Date) {
        try {
            return dateVal.toISOString().split('T')[0];
        } catch {
            return '';
        }
    }
    if (typeof dateVal === 'number') {
        try {
            return new Date(dateVal).toISOString().split('T')[0];
        } catch {
            return '';
        }
    }
    return String(dateVal).split('T')[0];
};

const SOURCE_MODULE_OPTIONS = [
    { value: '', label: 'All Sources' },
    { value: 'pattyCash', label: 'Patty Cash', sublabel: 'Direct petty cash entries' },
    { value: 'deposit', label: 'Bank — Deposit', sublabel: 'Bank cash / cheque deposits' },
    { value: 'withdrawal', label: 'Bank — Withdrawal', sublabel: 'Bank cash withdrawals' },
    { value: 'fundTransfer', label: 'Bank — Fund Transfer', sublabel: 'Bank-to-bank transfers' },
    { value: 'cnfPayment', label: 'C&F — C&F Payment', sublabel: 'C&F agent payments' },
    { value: 'insurancePayment', label: 'Insurance — Insurance Payment', sublabel: 'Insurance company payments' },
    { value: 'lcExpense', label: 'LC — LC Expense', sublabel: 'LC expenses & charges' },
    { value: 'marginReturn', label: 'LC — Margin Return', sublabel: 'LC margin refunds' },
    { value: 'paymentCollection', label: 'Collection — Payment Collection', sublabel: 'Customer payment collections' },
    { value: 'payToCustomer', label: 'Collection — Pay to Customer', sublabel: 'Customer payouts / refunds' }
];

const SOURCE_BADGE_STYLES = {
    'Patty Cash': 'bg-orange-50 text-orange-700 border-orange-200',
    'Bank Deposit': 'bg-emerald-50 text-emerald-700 border-emerald-200',
    'Bank Withdrawal': 'bg-rose-50 text-rose-700 border-rose-200',
    'Fund Transfer': 'bg-indigo-50 text-indigo-700 border-indigo-200',
    'C&F Payment': 'bg-amber-50 text-amber-700 border-amber-200',
    'Insurance Payment': 'bg-cyan-50 text-cyan-700 border-cyan-200',
    'LC Expense': 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
    'Margin Return': 'bg-teal-50 text-teal-700 border-teal-200',
    'Payment Collection': 'bg-blue-50 text-blue-700 border-blue-200',
    'Pay to Customer': 'bg-purple-50 text-purple-700 border-purple-200'
};

// Helper: Convert number to English words for voucher slip
const numberToWords = (num) => {
    const a = ['', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ', 'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen '];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    const n = Math.floor(Math.abs(Number(num) || 0));
    if (n === 0) return 'Zero Taka Only';

    const inWords = (n) => {
        let str = '';
        if (n >= 10000000) {
            str += inWords(Math.floor(n / 10000000)) + 'Crore ';
            n %= 10000000;
        }
        if (n >= 100000) {
            str += inWords(Math.floor(n / 100000)) + 'Lakh ';
            n %= 100000;
        }
        if (n >= 1000) {
            str += inWords(Math.floor(n / 1000)) + 'Thousand ';
            n %= 1000;
        }
        if (n >= 100) {
            str += inWords(Math.floor(n / 100)) + 'Hundred ';
            n %= 100;
        }
        if (n > 0) {
            if (n < 20) {
                str += a[n];
            } else {
                str += b[Math.floor(n / 10)] + ' ' + a[n % 10];
            }
        }
        return str;
    };

    return inWords(n).trim() + ' Taka Only';
};

const EXPENSE_CATEGORIES = [
    'Food & Refreshment / Tea',
    'Conveyance & Travel',
    'Office Stationery & Supplies',
    'Electricity & Utility Bills',
    'Maintenance & Repairs',
    'Courier & Postal Service',
    'Cleaning & Sanitation',
    'Daily Wages / Labor',
    'Mobile / Internet Recharge',
    'Fuel & Vehicle Expense',
    'Printing & Xerox',
    'Miscellaneous Expense'
];

const INFLOW_CATEGORIES = [
    'Bank Withdrawal (Replenishment)',
    'Owner / Capital Addition',
    'Petty Cash Refund',
    'Customer Advance / Cash Collection',
    'Other Inflow'
];

const PAYMENT_MODES = [
    'Cash',
    'Bank',
    'Cheque',
    'bKash / Nagad / Mobile Banking'
];

/**
 * SearchableFilterSelect Component - Direct implementation matching Bank Deposit
 */
const SearchableFilterSelect = ({
    label,
    value,
    displayValue,
    onChange,
    options = [],
    placeholder = 'Select...',
    required = false,
    inputClassName = '',
    labelClassName = '',
    allowCustomValue = false,
    showAllOption = true,
    multiple = false
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState('');
    const dropdownRef = useRef(null);
    const inputRef = useRef(null);

    const selectedValues = useMemo(() => {
        if (!multiple) return [];
        if (Array.isArray(value)) return value.filter(Boolean);
        return value ? [value] : [];
    }, [multiple, value]);

    const normalizedOptions = useMemo(() => {
        return (options || [])
            .map(opt => {
                if (typeof opt === 'string') {
                    return { value: opt, label: opt, sublabel: '' };
                }
                return {
                    value: opt.value || '',
                    label: opt.label || opt.value || '',
                    sublabel: opt.sublabel || ''
                };
            })
            .filter(opt => !(multiple && opt.value === ''));
    }, [options, multiple]);

    const filteredOptions = useMemo(() => {
        if (!search.trim()) return normalizedOptions;
        const q = search.toLowerCase().trim();
        return normalizedOptions.filter(opt =>
            opt.label.toLowerCase().includes(q) ||
            opt.sublabel.toLowerCase().includes(q) ||
            opt.value.toLowerCase().includes(q)
        );
    }, [normalizedOptions, search]);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
                if (!multiple && allowCustomValue && search.trim()) {
                    onChange(search.trim());
                }
                setIsOpen(false);
                setSearch('');
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [allowCustomValue, search, onChange, multiple]);

    const hasSelection = multiple ? selectedValues.length > 0 : Boolean(value);

    const currentText = useMemo(() => {
        if (displayValue) return displayValue;
        if (multiple) {
            if (selectedValues.length === 0) return '';
            if (selectedValues.length === 1) {
                const found = normalizedOptions.find(o => o.value === selectedValues[0]);
                return found?.label || selectedValues[0];
            }
            const firstLabel = normalizedOptions.find(o => o.value === selectedValues[0])?.label || selectedValues[0];
            return `${selectedValues.length} selected (${firstLabel}...)`;
        }
        const selectedOption = normalizedOptions.find(opt => opt.value === value);
        return selectedOption?.label || value || '';
    }, [displayValue, multiple, selectedValues, normalizedOptions, value]);

    const defaultInputClass = `w-full h-10 px-3 bg-gray-50/80 border border-gray-200 rounded-xl text-sm outline-none transition-all pr-8 ${
        hasSelection && !isOpen
            ? 'font-semibold text-gray-900 bg-blue-50/40 border-blue-200'
            : 'text-gray-700 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
    }`;

    const defaultLabelClass = "text-[10px] font-bold text-gray-400 uppercase tracking-wider block ml-0.5";

    const handleToggleMulti = (optVal) => {
        if (selectedValues.includes(optVal)) {
            onChange(selectedValues.filter(v => v !== optVal));
        } else {
            onChange([...selectedValues, optVal]);
        }
    };

    return (
        <div className={`space-y-1 relative ${isOpen ? 'z-30' : 'z-10'}`} ref={dropdownRef}>
            {label && (
                <label className={labelClassName || defaultLabelClass}>
                    {label} {required && <span className="text-red-500">*</span>}
                </label>
            )}
            <div className="relative">
                <input
                    ref={inputRef}
                    type="text"
                    required={required && !hasSelection}
                    value={isOpen ? search : currentText}
                    onChange={(e) => {
                        setSearch(e.target.value);
                        if (!multiple && allowCustomValue) onChange(e.target.value);
                        if (!isOpen) setIsOpen(true);
                    }}
                    onFocus={() => {
                        setIsOpen(true);
                        setSearch('');
                    }}
                    onClick={() => {
                        if (!isOpen) setIsOpen(true);
                    }}
                    placeholder={currentText || placeholder}
                    className={inputClassName || defaultInputClass}
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    {hasSelection ? (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onChange(multiple ? [] : '');
                                setSearch('');
                                setIsOpen(false);
                            }}
                            title="Clear selection"
                            className="p-0.5 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-200/50 transition cursor-pointer"
                        >
                            <XIcon className="w-3.5 h-3.5" />
                        </button>
                    ) : (
                        <div
                            onClick={() => {
                                setIsOpen(prev => !prev);
                                if (!isOpen) inputRef.current?.focus();
                            }}
                            className="cursor-pointer p-0.5 text-gray-400"
                        >
                            <ChevronDownIcon
                                className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? 'rotate-180 text-blue-500' : ''}`}
                            />
                        </div>
                    )}
                </div>
            </div>

            {isOpen && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-2xl z-[5300] max-h-52 overflow-y-auto py-1 animate-in fade-in zoom-in-95 duration-100 divide-y divide-gray-50">
                    {showAllOption && (
                        <button
                            type="button"
                            onClick={() => {
                                onChange(multiple ? [] : '');
                                if (!multiple) setIsOpen(false);
                                setSearch('');
                            }}
                            className={`w-full px-3 py-2 text-left text-xs transition-colors flex items-center justify-between cursor-pointer ${
                                !hasSelection ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-600 hover:bg-gray-50'
                            }`}
                        >
                            <span>{placeholder}</span>
                            {!hasSelection && <CheckIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                        </button>
                    )}

                    {filteredOptions.length > 0 ? (
                        filteredOptions.map((opt, idx) => {
                            const isSelected = multiple ? selectedValues.includes(opt.value) : value === opt.value;
                            return (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={() => {
                                        if (multiple) {
                                            handleToggleMulti(opt.value);
                                        } else {
                                            onChange(opt.value, opt);
                                            setIsOpen(false);
                                            setSearch('');
                                        }
                                    }}
                                    className={`w-full px-3 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                                        isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-gray-50'
                                    }`}
                                >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                        {multiple && (
                                            <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                                isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300 bg-white'
                                            }`}>
                                                {isSelected && <CheckIcon className="w-3 h-3" />}
                                            </span>
                                        )}
                                        <div className="flex flex-col min-w-0">
                                            <span className="truncate">{opt.label}</span>
                                            {opt.sublabel && (
                                                <span className="text-[10px] text-gray-400 truncate font-normal">{opt.sublabel}</span>
                                            )}
                                        </div>
                                    </div>
                                    {!multiple && isSelected && <CheckIcon className="w-3.5 h-3.5 text-blue-600 shrink-0 ml-1" />}
                                </button>
                            );
                        })
                    ) : (
                        <div className="px-3 py-2 text-xs text-gray-400 text-center">
                            No matching options
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

const PattyCash = ({ currentUser = {}, onDeleteConfirm }) => {
    const user = currentUser?.username ? currentUser : JSON.parse(localStorage.getItem('currentUser') || '{}');
    const isAdmin = user?.username === 'admin' || (user?.role || '').toLowerCase().trim() === 'admin';
    const canAdd = isAdmin || hasPermission(user, 'pattyCash', 'add');
    const canEdit = isAdmin || hasPermission(user, 'pattyCash', 'edit');
    const canDelete = isAdmin || hasPermission(user, 'pattyCash', 'delete');
    const canSetOpeningBalance = isAdmin || hasPermission(user, 'pattyCash', 'openingBalance');

    // Data States
    const [records, setRecords] = useState(() => {
        try {
            const cached = queryClient.getQueryData(['pattyCash']);
            return Array.isArray(cached) ? cached : [];
        } catch {
            return [];
        }
    });
    const [banks, setBanks] = useState(() => {
        try {
            const cached = queryClient.getQueryData(['banks']);
            return Array.isArray(cached) ? cached : [];
        } catch {
            return [];
        }
    });
    const [deposits, setDeposits] = useState([]);
    const [withdrawals, setWithdrawals] = useState([]);
    const [fundTransfers, setFundTransfers] = useState([]);
    const [cnfPayments, setCnfPayments] = useState([]);
    const [insurancePayments, setInsurancePayments] = useState([]);
    const [lcExpenses, setLcExpenses] = useState([]);
    const [marginReturns, setMarginReturns] = useState([]);
    const [customers, setCustomers] = useState([]);
    const [employeesMap, setEmployeesMap] = useState({});

    const [isLoading, setIsLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('all'); // 'all', 'expense', 'inflow', 'summary'

    // Pagination State
    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('patty_cash_page_size');
        return saved ? Number(saved) : 30;
    });
    const [currentPage, setCurrentPage] = useState(1);
    const tableContainerRef = useRef(null);

    useEffect(() => {
        localStorage.setItem('patty_cash_page_size', pageSize);
    }, [pageSize]);

    // Search & Filter Panel State (matching Deposit.jsx)
    const [searchQuery, setSearchQuery] = useState('');
    const [showFilterPanel, setShowFilterPanel] = useState(false);
    const filterButtonRef = useRef(null);
    const filterPanelRef = useRef(null);
    const [filters, setFilters] = useState(() => ({
        startDate: getLocalDateStr(-1),
        endDate: getLocalDateStr(0),
        sourceModule: [],
        type: [],
        category: []
    }));

    // Form Modal State
    const [showModal, setShowModal] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [editingRecord, setEditingRecord] = useState(null);
    const [selectedVoucher, setSelectedVoucher] = useState(null); // Printable Voucher Slip
    const [showReportMenu, setShowReportMenu] = useState(false);
    const [reportMode, setReportMode] = useState('details'); // 'short' | 'details'
    const reportButtonRef = useRef(null);
    const reportMenuRef = useRef(null);
    const [showReportFormatModal, setShowReportFormatModal] = useState(false);
    const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' ? window.innerWidth < 768 : false);
    const [expandedRecordId, setExpandedRecordId] = useState(null);

    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Form State
    const [formData, setFormData] = useState({
        type: 'expense',
        date: new Date().toISOString().split('T')[0],
        category: EXPENSE_CATEGORIES[0],
        customCategory: '',
        amount: '',
        partyName: '',
        paymentMode: '',
        bankAccountId: '',
        bankName: '',
        branch: '',
        accountNo: '',
        accountName: '',
        refNo: '',
        particulars: '',
        remarks: ''
    });

    // Close filter panel & report menu on click outside (matching Deposit.jsx)
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (
                filterPanelRef.current &&
                !filterPanelRef.current.contains(e.target) &&
                filterButtonRef.current &&
                !filterButtonRef.current.contains(e.target)
            ) {
                setShowFilterPanel(false);
            }
            if (
                reportMenuRef.current &&
                !reportMenuRef.current.contains(e.target) &&
                reportButtonRef.current &&
                !reportButtonRef.current.contains(e.target)
            ) {
                setShowReportMenu(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const isFilterActive = Boolean(
        filters.startDate ||
        filters.endDate ||
        (Array.isArray(filters.sourceModule) && filters.sourceModule.length > 0) ||
        (Array.isArray(filters.type) && filters.type.length > 0) ||
        (Array.isArray(filters.category) && filters.category.length > 0)
    );

    const resetFilters = () => {
        setFilters({
            startDate: '',
            endDate: '',
            sourceModule: [],
            type: [],
            category: []
        });
        setShowFilterPanel(false);
    };

    // Reset to page 1 when filters/search/tab change
    useEffect(() => {
        setCurrentPage(1);
    }, [activeTab, searchQuery, filters.startDate, filters.endDate, filters.sourceModule, filters.type, filters.category, pageSize]);

    // Auto-generate voucher number: PC0001 for expense, PCI0001 for cash in, OB0001 for opening balance
    const generateVoucherNumber = (type, existingList) => {
        const isPrefixOpening = type === 'opening';
        const isPrefixInflow = type === 'inflow';
        const prefix = isPrefixOpening ? 'OB' : (isPrefixInflow ? 'PCI' : 'PC');

        let maxSeq = 0;
        (existingList || []).forEach(r => {
            const v = String(r.voucherNo || '').trim().toUpperCase();
            if (isPrefixOpening) {
                if (v.startsWith('OB')) {
                    const match = v.match(/(\d+)$/);
                    if (match) {
                        const parsed = parseInt(match[1], 10);
                        if (!isNaN(parsed) && parsed > maxSeq) maxSeq = parsed;
                    }
                }
            } else if (isPrefixInflow) {
                if (v.startsWith('PCI')) {
                    const match = v.match(/(\d+)$/);
                    if (match) {
                        const parsed = parseInt(match[1], 10);
                        if (!isNaN(parsed) && parsed > maxSeq) {
                            maxSeq = parsed;
                        }
                    }
                }
            } else {
                if (v.startsWith('PC') && !v.startsWith('PCI')) {
                    const match = v.match(/(\d+)$/);
                    if (match) {
                        const parsed = parseInt(match[1], 10);
                        if (!isNaN(parsed) && parsed > maxSeq) {
                            maxSeq = parsed;
                        }
                    }
                }
            }
        });
        const nextSeq = maxSeq + 1;
        return `${prefix}${String(nextSeq).padStart(4, '0')}`;
    };

    // Fetch all transaction modules in parallel
    const fetchAllTransactionsData = async (silent = false) => {
        if (!silent) setIsLoading(true);
        try {
            const ts = Date.now();
            const [
                pattyRes,
                banksRes,
                depositsRes,
                withdrawalsRes,
                fundTransfersRes,
                cnfRes,
                insuranceRes,
                lcExpRes,
                marginRes,
                customersRes
            ] = await Promise.all([
                axios.get(`${API_BASE_URL}/api/patty-cash?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/banks?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/deposits?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/withdrawals?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/fund-transfers?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/cnf-payments?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/insurance-payments?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/lc-expenses?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/margin-returns?_t=${ts}`).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/customers?_t=${ts}`).catch(() => ({ data: [] }))
            ]);

            const pattyData = Array.isArray(pattyRes.data) ? pattyRes.data : [];
            setRecords(pattyData);
            queryClient.setQueryData(['pattyCash'], pattyData);

            if (Array.isArray(banksRes.data)) setBanks(banksRes.data);
            setDeposits(Array.isArray(depositsRes.data) ? depositsRes.data : []);
            setWithdrawals(Array.isArray(withdrawalsRes.data) ? withdrawalsRes.data : []);
            setFundTransfers(Array.isArray(fundTransfersRes.data) ? fundTransfersRes.data : []);
            setCnfPayments(Array.isArray(cnfRes.data) ? cnfRes.data : []);
            setInsurancePayments(Array.isArray(insuranceRes.data) ? insuranceRes.data : []);
            setLcExpenses(Array.isArray(lcExpRes.data) ? lcExpRes.data : []);
            setMarginReturns(Array.isArray(marginRes.data) ? marginRes.data : []);
            setCustomers(Array.isArray(customersRes.data) ? customersRes.data : []);
        } catch (error) {
            console.error('Error fetching all transactions:', error);
        } finally {
            if (!silent) setIsLoading(false);
        }
    };

    // Fetch Employees for resolving Entry By names
    const fetchEmployees = async () => {
        try {
            const rawData = await queryClient.fetchQuery({
                queryKey: ['employees'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/employees`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            const map = {};
            rawData.forEach(emp => {
                let d = emp;
                if (emp && emp.data) {
                    if (typeof emp.data === 'string') {
                        try { d = { ...decryptData(emp.data), _id: emp._id }; } catch { /* ignore */ }
                    } else if (typeof emp.data === 'object') {
                        d = { ...emp.data, _id: emp._id };
                    }
                }
                const rawFullName = (d.name || d.nameEn || d.fullName || '').trim();
                let rawFName = (d.firstName || '').trim();
                if (!rawFName && d.name) {
                    const parts = d.name.trim().split(/\s+/);
                    if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(parts[0].toLowerCase()) && parts.length > 1) {
                        rawFName = `${parts[0]} ${parts[1]}`;
                    } else {
                        rawFName = parts[0];
                    }
                }
                if (!rawFName && d.username) rawFName = d.username.trim();
                const fName = formatFirstName(rawFName || rawFullName);
                if (!fName) return;

                if (d.employeeId) map[d.employeeId.toLowerCase().trim()] = fName;
                if (d.username) map[d.username.toLowerCase().trim()] = fName;
                if (d._id) map[String(d._id)] = fName;
            });
            setEmployeesMap(map);
        } catch (err) {
            console.warn('Could not fetch employees for patty cash:', err);
        }
    };

    useEffect(() => {
        fetchAllTransactionsData();
        fetchEmployees();

        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || [
                'patty-cash', 'pattycash', 'banks', 'bank',
                'deposits', 'deposit', 'withdrawals', 'withdrawal',
                'fund-transfers', 'fund-transfer', 'fundtransfer',
                'cnf-payments', 'cnf', 'insurance-payments', 'insurance',
                'lc-expenses', 'lc-expense', 'margin-returns', 'margin-return',
                'customers', 'customer', 'payment-collection', 'paymentcollection',
                'pay-to-customer', 'paytocustomer', 'all'
            ].includes(mod)) {
                fetchAllTransactionsData(true);
            }
            if (mod === 'employees' || mod === 'employee' || mod === 'all') {
                fetchEmployees();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            fetchAllTransactionsData(true);
        }, 30000);

        return () => {
            if (socket) socket.off('data_updated', handleRealtimeUpdate);
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, []);

    // Helper to resolve entryBy display name
    const resolveEntryBy = (val, fallbackName) => {
        const key = String(val || '').trim().toLowerCase();
        if (key && employeesMap[key]) return employeesMap[key];
        if (fallbackName && String(fallbackName).trim()) return String(fallbackName).trim();
        if (val && String(val).trim()) return String(val).trim();
        return 'Admin';
    };

    // Latest active Opening Balance record (if set by Admin / authorized user)
    const activeOpeningRecord = useMemo(() => {
        const openings = records.filter(r => r.type === 'opening' || r.isOpeningBalance);
        if (openings.length === 0) return null;
        return [...openings].sort((a, b) => {
            const dA = toDateStr(a.date || a.createdAt);
            const dB = toDateStr(b.date || b.createdAt);
            if (dA !== dB) return dB.localeCompare(dA);
            return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        })[0];
    }, [records]);

    // UNIFIED TRANSACTIONS ACROSS ALL MODULES
    const allTransactions = useMemo(() => {
        const list = [];

        // 1. Direct Patty Cash Entries
        records.forEach((r, idx) => {
            const amt = Number(r.amount) || 0;
            const isOpening = r.type === 'opening' || r.isOpeningBalance;
            list.push({
                ...r,
                _id: r._id || `pc-${idx}`,
                isPattyCash: true,
                isOpeningBalance: isOpening,
                sourceModule: isOpening ? 'Opening Balance' : 'Patty Cash',
                moduleKey: 'pattyCash',
                type: isOpening ? 'opening' : (r.type === 'inflow' ? 'inflow' : 'expense'),
                date: toDateStr(r.date || r.createdAt),
                voucherNo: (r.voucherNo || '').trim(),
                category: (isOpening ? 'Opening Balance' : (r.category || 'General')).trim(),
                partyName: (isOpening ? 'Opening Balance' : (r.partyName || '')).trim(),
                particulars: (r.particulars || (isOpening ? 'Opening Balance Set' : '')).trim(),
                paymentMode: (r.paymentMode || 'Cash').trim(),
                bankName: (r.bankName || '').trim(),
                branch: (r.branch || '').trim(),
                accountNo: (r.accountNo || '').trim(),
                accountName: (r.accountName || '').trim(),
                refNo: (r.refNo || '').trim(),
                remarks: (r.remarks || '').trim(),
                amount: amt,
                entryBy: resolveEntryBy(r.entryBy, r.entryByName),
                createdAt: r.createdAt || r.date || ''
            });
        });

        // 2. Bank — Deposit (Inflow)
        deposits.forEach((d, idx) => {
            const status = (d.status || '').toLowerCase();
            if (status === 'requested' || status === 'rejected') return;
            const amt = Number(d.amount) || 0;
            if (amt <= 0) return;

            const bankInfo = d.bankName
                ? `${d.bankName}${d.branch ? ` (${d.branch})` : ''}${d.accountNo ? ` • ${d.accountNo}` : ''}`
                : '';
            const remarks = (d.remarks || d.note || '').trim();

            list.push({
                _id: `dep-${d._id || d.id || idx}`,
                isPattyCash: false,
                sourceModule: 'Bank Deposit',
                moduleKey: 'deposit',
                type: 'inflow',
                date: toDateStr(d.date || d.createdAt),
                voucherNo: (d.referenceNo || d.voucherNo || 'DEP').trim(),
                category: (d.depositType || 'Bank Deposit').trim(),
                partyName: (d.depositedBy || d.bankName || 'Bank Deposit').trim(),
                particulars: [remarks, bankInfo].filter(Boolean).join(' • ') || 'Bank Deposit',
                paymentMode: (d.depositType || 'Bank').trim(),
                bankName: (d.bankName || '').trim(),
                branch: (d.branch || '').trim(),
                accountNo: (d.accountNo || '').trim(),
                accountName: (d.accountName || '').trim(),
                refNo: (d.referenceNo || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(d.entryBy || d.createdBy, d.entryByName),
                createdAt: d.createdAt || d.date || ''
            });
        });

        // 3. Bank — Withdrawal (Expense / Cash Out)
        withdrawals.forEach((w, idx) => {
            const status = (w.status || '').toLowerCase();
            if (status === 'requested' || status === 'rejected') return;
            const amt = Number(w.amount) || 0;
            if (amt <= 0) return;

            const bankInfo = w.bankName
                ? `${w.bankName}${w.branch ? ` (${w.branch})` : ''}${w.accountNo ? ` • ${w.accountNo}` : ''}`
                : '';
            const remarks = (w.remarks || w.note || '').trim();

            list.push({
                _id: `wdr-${w._id || w.id || idx}`,
                isPattyCash: false,
                sourceModule: 'Bank Withdrawal',
                moduleKey: 'withdrawal',
                type: 'expense',
                date: toDateStr(w.date || w.createdAt),
                voucherNo: (w.referenceNo || w.voucherNo || 'WDR').trim(),
                category: (w.withdrawalType || 'Bank Withdrawal').trim(),
                partyName: (w.withdrawnBy || w.bankName || 'Bank Withdrawal').trim(),
                particulars: [remarks, bankInfo].filter(Boolean).join(' • ') || 'Bank Withdrawal',
                paymentMode: (w.withdrawalType || 'Bank').trim(),
                bankName: (w.bankName || '').trim(),
                branch: (w.branch || '').trim(),
                accountNo: (w.accountNo || '').trim(),
                accountName: (w.accountName || '').trim(),
                refNo: (w.referenceNo || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(w.entryBy || w.createdBy, w.entryByName),
                createdAt: w.createdAt || w.date || ''
            });
        });

        // 4. Bank — Fund Transfer (Internal Bank-to-Bank Transfer)
        fundTransfers.forEach((ft, idx) => {
            const status = (ft.status || '').toLowerCase();
            if (status === 'requested' || status === 'rejected') return;
            const amt = Number(ft.amount) || 0;
            if (amt <= 0) return;

            const fromLabel = `${(ft.fromBankName || 'Bank').trim()}${ft.fromAccountNo ? ` (${ft.fromAccountNo})` : ''}`;
            const toLabel = `${(ft.toBankName || 'Bank').trim()}${ft.toAccountNo ? ` (${ft.toAccountNo})` : ''}`;
            const remarks = (ft.remarks || ft.note || '').trim();

            list.push({
                _id: `ftr-${ft._id || ft.id || idx}`,
                isPattyCash: false,
                sourceModule: 'Fund Transfer',
                moduleKey: 'fundTransfer',
                type: 'transfer',
                date: toDateStr(ft.date || ft.transferDate || ft.createdAt),
                voucherNo: (ft.referenceNo || ft.voucherNo || 'FTR').trim(),
                category: (ft.transferType || 'Fund Transfer').trim(),
                partyName: `${(ft.fromBankName || 'Bank').trim()} → ${(ft.toBankName || 'Bank').trim()}`,
                particulars: [remarks, `${fromLabel} → ${toLabel}`].filter(Boolean).join(' • '),
                paymentMode: (ft.transferType || 'Fund Transfer').trim(),
                bankName: (ft.fromBankName || '').trim(),
                branch: (ft.fromBranch || '').trim(),
                accountNo: (ft.fromAccountNo || '').trim(),
                accountName: (ft.fromAccountName || '').trim(),
                toBankName: (ft.toBankName || '').trim(),
                toBranch: (ft.toBranch || '').trim(),
                toAccountNo: (ft.toAccountNo || '').trim(),
                refNo: (ft.referenceNo || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(ft.entryBy || ft.createdBy, ft.entryByName),
                createdAt: ft.createdAt || ft.date || ''
            });
        });

        // 5. C&F — C&F Payment (Expense / Outflow)
        cnfPayments.forEach((p, idx) => {
            const status = (p.status || '').toLowerCase();
            if (status === 'requested' || status === 'rejected') return;
            const amt = Number(p.amount) || 0;
            if (amt <= 0) return;

            const remarks = (p.remarks || p.note || '').trim();
            list.push({
                _id: `cnf-${p._id || p.id || idx}`,
                isPattyCash: false,
                sourceModule: 'C&F Payment',
                moduleKey: 'cnfPayment',
                type: 'expense',
                date: toDateStr(p.date || p.createdAt),
                voucherNo: (p.receiptNo || p.reference || p.voucherNo || 'CNF').trim(),
                category: 'C&F Payment',
                partyName: (p.cnfName || p.agentName || 'C&F Agent').trim(),
                particulars: remarks || (p.lcNo ? `C&F Payment • LC: ${p.lcNo}` : 'C&F Payment'),
                paymentMode: (p.method || 'Cash').trim(),
                bankName: (p.bankName || '').trim(),
                branch: (p.branch || '').trim(),
                accountNo: (p.accountNo || '').trim(),
                accountName: '',
                refNo: (p.reference || p.receiptNo || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                createdAt: p.createdAt || p.date || ''
            });
        });

        // 6. Insurance — Insurance Payment (Expense / Outflow)
        insurancePayments.forEach((p, idx) => {
            const status = (p.status || '').toLowerCase();
            if (status === 'requested' || status === 'rejected') return;
            const amt = Number(p.amount) || 0;
            if (amt <= 0) return;

            const remarks = (p.remarks || p.note || '').trim();
            list.push({
                _id: `ins-${p._id || p.id || idx}`,
                isPattyCash: false,
                sourceModule: 'Insurance Payment',
                moduleKey: 'insurancePayment',
                type: 'expense',
                date: toDateStr(p.date || p.createdAt),
                voucherNo: (p.receiptNo || p.reference || p.voucherNo || 'INS').trim(),
                category: 'Insurance Payment',
                partyName: (p.companyName || 'Insurance Company').trim(),
                particulars: remarks || (p.lcNo ? `Insurance Payment • LC: ${p.lcNo}` : 'Insurance Payment'),
                paymentMode: (p.method || 'Cash').trim(),
                bankName: (p.bankName || '').trim(),
                branch: (p.branch || '').trim(),
                accountNo: (p.accountNo || '').trim(),
                accountName: '',
                refNo: (p.reference || p.receiptNo || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                createdAt: p.createdAt || p.date || ''
            });
        });

        // 7. LC — LC Expense (Expense / Outflow, excluding unpaid bills)
        lcExpenses.forEach((p, idx) => {
            if (p.type === 'bill') return;
            const amt = Number(p.amount) || 0;
            if (amt <= 0) return;

            const remarks = (p.remarks || p.note || '').trim();
            list.push({
                _id: `lce-${p._id || p.id || idx}`,
                isPattyCash: false,
                sourceModule: 'LC Expense',
                moduleKey: 'lcExpense',
                type: 'expense',
                date: toDateStr(p.date || p.createdAt),
                voucherNo: (p.lcNo ? `LC: ${p.lcNo}` : (p.voucherNo || 'LCE')).trim(),
                category: (p.expenseHead || 'LC Expense').trim(),
                partyName: (p.cnfAgent || p.importerName || p.bankName || p.expenseHead || 'LC Expense').trim(),
                particulars: remarks || (p.lcNo ? `LC Expense for LC: ${p.lcNo}` : 'LC Expense'),
                paymentMode: (p.paymentMode || p.method || (p.bankName ? 'Bank' : 'Cash')).trim(),
                bankName: (p.bankName || '').trim(),
                branch: (p.branch || '').trim(),
                accountNo: (p.accountNo || '').trim(),
                accountName: '',
                refNo: (p.lcNo || p.reference || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                createdAt: p.createdAt || p.date || ''
            });
        });

        // 8. LC — Margin Return (Inflow / Refund)
        marginReturns.forEach((p, idx) => {
            const amt = Number(p.returnAmount || p.amount) || 0;
            if (amt <= 0) return;

            const remarks = (p.remarks || '').trim();
            list.push({
                _id: `mr-${p._id || p.id || idx}`,
                isPattyCash: false,
                sourceModule: 'Margin Return',
                moduleKey: 'marginReturn',
                type: 'inflow',
                date: toDateStr(p.returnDate || p.date || p.createdAt),
                voucherNo: (p.lcNo ? `LC: ${p.lcNo}` : 'MR').trim(),
                category: 'Margin Return',
                partyName: (p.importerName || p.bankName || 'Bank Margin Return').trim(),
                particulars: remarks || (p.lcNo ? `LC Margin Return for LC: ${p.lcNo}` : 'LC Margin Return'),
                paymentMode: 'Bank',
                bankName: (p.bankName || '').trim(),
                branch: (p.branch || '').trim(),
                accountNo: (p.accountNo || '').trim(),
                accountName: '',
                refNo: (p.lcNo || '').trim(),
                remarks,
                amount: amt,
                entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                createdAt: p.createdAt || p.returnDate || p.date || ''
            });
        });

        // 9. Collection — Payment Collection (Inflow, all payment methods)
        customers.forEach(customer => {
            const history = customer.paymentHistory || [];
            const customerLabel = (customer.companyName || customer.customerName || 'Customer').trim();

            history.forEach((p, pIdx) => {
                const status = (p.status || '').toLowerCase();
                if (status === 'requested' || status === 'rejected') return;

                if (Array.isArray(p.items) && p.items.length > 0) {
                    p.items.forEach((item, itemIdx) => {
                        const amt = Number(item.amount) || 0;
                        if (amt <= 0) return;

                        const remarks = (item.remarks || p.remarks || p.note || '').trim();
                        list.push({
                            _id: `col-${customer._id}-${p.id || p._id || p.receiptNo || pIdx}-${itemIdx}`,
                            isPattyCash: false,
                            sourceModule: 'Payment Collection',
                            moduleKey: 'paymentCollection',
                            type: 'inflow',
                            date: toDateStr(p.date || p.createdAt),
                            voucherNo: (p.receiptNo || p.reference || item.reference || 'COL').trim(),
                            category: 'Payment Collection',
                            partyName: customerLabel,
                            particulars: remarks || `Payment collected from ${customerLabel}`,
                            paymentMode: (item.method || p.method || 'Cash').trim(),
                            bankName: (item.bankName || p.bankName || '').trim(),
                            branch: (item.branch || p.branch || '').trim(),
                            accountNo: (item.accountNo || p.accountNo || '').trim(),
                            accountName: '',
                            refNo: (p.receiptNo || p.reference || item.reference || '').trim(),
                            remarks,
                            amount: amt,
                            entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                            createdAt: p.createdAt || p.date || ''
                        });
                    });
                } else {
                    const amt = Number(p.amount) || 0;
                    if (amt <= 0) return;

                    const remarks = (p.remarks || p.note || '').trim();
                    list.push({
                        _id: `col-${customer._id}-${p.id || p._id || p.receiptNo || pIdx}`,
                        isPattyCash: false,
                        sourceModule: 'Payment Collection',
                        moduleKey: 'paymentCollection',
                        type: 'inflow',
                        date: toDateStr(p.date || p.createdAt),
                        voucherNo: (p.receiptNo || p.reference || 'COL').trim(),
                        category: 'Payment Collection',
                        partyName: customerLabel,
                        particulars: remarks || `Payment collected from ${customerLabel}`,
                        paymentMode: (p.method || 'Cash').trim(),
                        bankName: (p.bankName || '').trim(),
                        branch: (p.branch || '').trim(),
                        accountNo: (p.accountNo || '').trim(),
                        accountName: '',
                        refNo: (p.receiptNo || p.reference || '').trim(),
                        remarks,
                        amount: amt,
                        entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                        createdAt: p.createdAt || p.date || ''
                    });
                }
            });
        });

        // 10. Collection — Pay to Customer (Expense / Outflow, all payment methods)
        customers.forEach(customer => {
            const history = customer.payToCustomerHistory || [];
            const customerLabel = (customer.companyName || customer.customerName || 'Customer').trim();

            history.forEach((p, pIdx) => {
                const status = (p.status || '').toLowerCase();
                if (status === 'requested' || status === 'rejected') return;

                if (Array.isArray(p.items) && p.items.length > 0) {
                    p.items.forEach((item, itemIdx) => {
                        const amt = Number(item.amount || item.paid || item.paidAmount) || 0;
                        if (amt <= 0) return;

                        const remarks = (item.remarks || p.remarks || p.note || '').trim();
                        list.push({
                            _id: `ptc-${customer._id}-${p.id || p._id || p.receiptNo || pIdx}-${itemIdx}`,
                            isPattyCash: false,
                            sourceModule: 'Pay to Customer',
                            moduleKey: 'payToCustomer',
                            type: 'expense',
                            date: toDateStr(p.date || p.createdAt),
                            voucherNo: (p.receiptNo || p.reference || item.reference || 'PTC').trim(),
                            category: 'Pay to Customer',
                            partyName: customerLabel,
                            particulars: remarks || `Paid to ${customerLabel}`,
                            paymentMode: (item.method || p.method || 'Cash').trim(),
                            bankName: (item.bankName || p.bankName || '').trim(),
                            branch: (item.branch || p.branch || '').trim(),
                            accountNo: (item.accountNo || p.accountNo || '').trim(),
                            accountName: '',
                            refNo: (p.receiptNo || p.reference || item.reference || '').trim(),
                            remarks,
                            amount: amt,
                            entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                            createdAt: p.createdAt || p.date || ''
                        });
                    });
                } else {
                    const amt = Number(p.amount || p.paid || p.paidAmount) || 0;
                    if (amt <= 0) return;

                    const remarks = (p.remarks || p.note || '').trim();
                    list.push({
                        _id: `ptc-${customer._id}-${p.id || p._id || p.receiptNo || pIdx}`,
                        isPattyCash: false,
                        sourceModule: 'Pay to Customer',
                        moduleKey: 'payToCustomer',
                        type: 'expense',
                        date: toDateStr(p.date || p.createdAt),
                        voucherNo: (p.receiptNo || p.reference || 'PTC').trim(),
                        category: 'Pay to Customer',
                        partyName: customerLabel,
                        particulars: remarks || `Paid to ${customerLabel}`,
                        paymentMode: (p.method || 'Cash').trim(),
                        bankName: (p.bankName || '').trim(),
                        branch: (p.branch || '').trim(),
                        accountNo: (p.accountNo || '').trim(),
                        accountName: '',
                        refNo: (p.receiptNo || p.reference || '').trim(),
                        remarks,
                        amount: amt,
                        entryBy: resolveEntryBy(p.entryBy || p.createdBy, p.entryByName),
                        createdAt: p.createdAt || p.date || ''
                    });
                }
            });
        });

        // Sort descending by date, then createdAt, then _id
        list.sort((a, b) => {
            const dateA = (a.date || '').split('T')[0];
            const dateB = (b.date || '').split('T')[0];
            if (dateA !== dateB) return dateB.localeCompare(dateA);
            const timeA = new Date(a.createdAt || 0).getTime();
            const timeB = new Date(b.createdAt || 0).getTime();
            if (timeA !== timeB && timeA && timeB) return timeB - timeA;
            return String(b._id || '').localeCompare(String(a._id || ''));
        });

        return list;
    }, [records, deposits, withdrawals, fundTransfers, cnfPayments, insurancePayments, lcExpenses, marginReturns, customers, employeesMap]);

    // Dynamic Category Filter Options combining presets + live categories
    const categoryFilterOptions = useMemo(() => {
        const opts = [
            { value: '', label: 'All Categories' },
            ...EXPENSE_CATEGORIES.map(c => ({ value: c, label: c, sublabel: 'Expense Head' })),
            ...INFLOW_CATEGORIES.map(c => ({ value: c, label: c, sublabel: 'Inflow Head' }))
        ];
        const seen = new Set(opts.map(o => o.value.toLowerCase()));
        allTransactions.forEach(t => {
            const cat = (t.category || '').trim();
            if (cat && !seen.has(cat.toLowerCase())) {
                seen.add(cat.toLowerCase());
                opts.push({ value: cat, label: cat, sublabel: t.sourceModule || 'Transaction' });
            }
        });
        return opts;
    }, [allTransactions]);

    // Summary calculations (matching Deposit.jsx stats format)
    const summary = useMemo(() => {
        let totalIn = 0;
        let totalOut = 0;
        let todayExpense = 0;
        const todayStr = new Date().toISOString().split('T')[0];

        allTransactions.forEach(r => {
            const amt = Number(r.amount) || 0;
            if (r.type === 'inflow') {
                totalIn += amt;
            } else if (r.type === 'expense') {
                totalOut += amt;
                if ((r.date || '').split('T')[0] === todayStr) {
                    todayExpense += amt;
                }
            }
        });

        const currentBalance = totalIn - totalOut;

        return {
            totalIn,
            totalOut,
            currentBalance,
            todayExpense,
            totalCount: allTransactions.length
        };
    }, [allTransactions]);

    // Filtered records
    const filteredRecords = useMemo(() => {
        return allTransactions.filter(item => {
            // Tab filter
            if (activeTab === 'expense' && item.type !== 'expense') return false;
            if (activeTab === 'inflow' && item.type !== 'inflow') return false;

            // Panel filters (multi-select arrays)
            if (Array.isArray(filters.sourceModule) && filters.sourceModule.length > 0 && !filters.sourceModule.includes(item.moduleKey)) return false;
            if (Array.isArray(filters.type) && filters.type.length > 0 && !filters.type.includes(item.type)) return false;
            if (Array.isArray(filters.category) && filters.category.length > 0 && !filters.category.includes(item.category)) return false;

            const itemDate = (item.date || '').split('T')[0];
            if (filters.startDate && itemDate < filters.startDate) return false;
            if (filters.endDate && itemDate > filters.endDate) return false;

            // Search query filter
            if (searchQuery.trim()) {
                const q = searchQuery.toLowerCase().trim();
                const vNo = (item.voucherNo || '').toLowerCase();
                const cat = (item.category || '').toLowerCase();
                const src = (item.sourceModule || '').toLowerCase();
                const party = (item.partyName || '').toLowerCase();
                const desc = (item.particulars || '').toLowerCase();
                const ref = (item.refNo || '').toLowerCase();
                const mode = (item.paymentMode || '').toLowerCase();
                const bank = (item.bankName || '').toLowerCase();
                const amt = String(item.amount || '');
                const entry = (item.entryBy || '').toLowerCase();

                if (
                    !vNo.includes(q) &&
                    !cat.includes(q) &&
                    !src.includes(q) &&
                    !party.includes(q) &&
                    !desc.includes(q) &&
                    !ref.includes(q) &&
                    !mode.includes(q) &&
                    !bank.includes(q) &&
                    !amt.includes(q) &&
                    !entry.includes(q)
                ) {
                    return false;
                }
            }

            return true;
        });
    }, [allTransactions, activeTab, filters, searchQuery]);

    // Running balance calculation across all chronological transactions
    const recordsWithBalance = useMemo(() => {
        const asc = [...allTransactions].sort((a, b) => {
            const dateA = (a.date || '').split('T')[0];
            const dateB = (b.date || '').split('T')[0];
            if (dateA !== dateB) {
                return dateA.localeCompare(dateB);
            }
            // Opening balance always comes first on its effective date
            if (a.type === 'opening' && b.type !== 'opening') return -1;
            if (b.type === 'opening' && a.type !== 'opening') return 1;
            const timeA = new Date(a.createdAt || 0).getTime();
            const timeB = new Date(b.createdAt || 0).getTime();
            if (timeA !== timeB && timeA && timeB) {
                return timeA - timeB;
            }
            return String(a._id || '').localeCompare(String(b._id || ''));
        });
        let runningBal = 0;
        const balanceMap = new Map();

        asc.forEach(r => {
            const amt = Number(r.amount) || 0;
            if (r.type === 'opening') {
                runningBal = amt;
            } else if (r.type === 'inflow') {
                runningBal += amt;
            } else if (r.type === 'expense') {
                runningBal -= amt;
            }
            balanceMap.set(r._id, runningBal);
        });

        return filteredRecords.map(r => ({
            ...r,
            runningBalance: balanceMap.get(r._id) ?? 0
        }));
    }, [allTransactions, filteredRecords]);

    // Paginated records for table and mobile cards
    const paginatedRecords = useMemo(() => {
        if (pageSize === 'all' || Number(pageSize) >= ALL_PAGE_SIZE) {
            return recordsWithBalance;
        }
        const size = Number(pageSize) || 30;
        const start = (currentPage - 1) * size;
        return recordsWithBalance.slice(start, start + size);
    }, [recordsWithBalance, currentPage, pageSize]);

    // Report summary (scoped to filtered date range with Opening & Closing Balance)
    const reportSummary = useMemo(() => {
        const obDate = activeOpeningRecord ? toDateStr(activeOpeningRecord.date || activeOpeningRecord.createdAt) : '';
        const obAmt = activeOpeningRecord ? (Number(activeOpeningRecord.amount) || 0) : 0;

        let openingBalance = 0;
        if (filters.startDate) {
            if (activeOpeningRecord && filters.startDate >= obDate) {
                openingBalance = obAmt;
                allTransactions.forEach(item => {
                    if (item.type === 'opening') return;
                    if (activeTab === 'expense' && item.type !== 'expense') return;
                    if (activeTab === 'inflow' && item.type !== 'inflow') return;
                    if (Array.isArray(filters.sourceModule) && filters.sourceModule.length > 0 && !filters.sourceModule.includes(item.moduleKey)) return;
                    if (Array.isArray(filters.type) && filters.type.length > 0 && !filters.type.includes(item.type)) return;
                    if (Array.isArray(filters.category) && filters.category.length > 0 && !filters.category.includes(item.category)) return;

                    const itemDate = (item.date || '').split('T')[0];
                    if (itemDate && itemDate >= obDate && itemDate < filters.startDate) {
                        const amt = Number(item.amount) || 0;
                        if (item.type === 'inflow') openingBalance += amt;
                        else if (item.type === 'expense') openingBalance -= amt;
                    }
                });
            } else {
                allTransactions.forEach(item => {
                    if (item.type === 'opening') return;
                    if (activeTab === 'expense' && item.type !== 'expense') return;
                    if (activeTab === 'inflow' && item.type !== 'inflow') return;
                    if (Array.isArray(filters.sourceModule) && filters.sourceModule.length > 0 && !filters.sourceModule.includes(item.moduleKey)) return;
                    if (Array.isArray(filters.type) && filters.type.length > 0 && !filters.type.includes(item.type)) return;
                    if (Array.isArray(filters.category) && filters.category.length > 0 && !filters.category.includes(item.category)) return;

                    const itemDate = (item.date || '').split('T')[0];
                    if (itemDate && itemDate < filters.startDate) {
                        const amt = Number(item.amount) || 0;
                        if (item.type === 'inflow') openingBalance += amt;
                        else if (item.type === 'expense') openingBalance -= amt;
                    }
                });
            }
        } else if (activeOpeningRecord) {
            openingBalance = obAmt;
        }

        let totalIn = 0;
        let totalOut = 0;
        filteredRecords.forEach(r => {
            if (r.type === 'opening') return;
            if (!filters.startDate && activeOpeningRecord) {
                const itemDate = (r.date || '').split('T')[0];
                if (itemDate && itemDate < obDate) return;
            }
            const amt = Number(r.amount) || 0;
            if (r.type === 'inflow') totalIn += amt;
            else if (r.type === 'expense') totalOut += amt;
        });

        return {
            openingBalance,
            totalIn,
            totalOut,
            closingBalance: openingBalance + totalIn - totalOut
        };
    }, [allTransactions, filteredRecords, activeOpeningRecord, activeTab, filters.startDate, filters.sourceModule, filters.type, filters.category]);

    // Export handlers for PDF & Excel report
    const handleExportPdf = async () => {
        await generatePattyCashReportPDF(filteredRecords, filters, reportSummary, reportMode);
    };

    const handleExportExcel = () => {
        generatePattyCashReportExcel(filteredRecords, filters, reportSummary, reportMode);
    };

    // Category breakdown for summary tab
    const categoryStats = useMemo(() => {
        const stats = {};
        let totalExpenses = 0;

        allTransactions.forEach(r => {
            if (r.type === 'expense') {
                const amt = Number(r.amount) || 0;
                const cat = r.category || 'Miscellaneous';
                stats[cat] = (stats[cat] || 0) + amt;
                totalExpenses += amt;
            }
        });

        const sorted = Object.entries(stats).map(([category, amount]) => ({
            category,
            amount,
            percentage: totalExpenses > 0 ? ((amount / totalExpenses) * 100).toFixed(1) : 0
        })).sort((a, b) => b.amount - a.amount);

        return { list: sorted, totalExpenses };
    }, [allTransactions]);

    // Check if Payment Method is Bank or Cheque
    const isBankOrCheque = useMemo(() => {
        const mode = (formData.paymentMode || '').trim().toLowerCase();
        return mode.includes('bank') || mode.includes('cheque') || mode.includes('check');
    }, [formData.paymentMode]);

    // Unique bank names across bank records & existing transactions
    const uniqueBankNames = useMemo(() => {
        const seen = new Map();
        [...banks.map(b => b.bankName), ...records.map(r => r.bankName)].forEach(name => {
            if (!name) return;
            const clean = name.trim();
            const lower = clean.toLowerCase();
            if (clean && !seen.has(lower)) {
                seen.set(lower, clean);
            }
        });
        return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
    }, [banks, records]);

    // Available branches for selected bank
    const availableBranches = useMemo(() => {
        if (!formData.bankName) return [];
        const targetName = formData.bankName.trim().toLowerCase();
        const matchingDocs = banks.filter(b => (b.bankName || '').trim().toLowerCase() === targetName);
        const list = [];
        matchingDocs.forEach(b => {
            if (Array.isArray(b.branches) && b.branches.length > 0) {
                b.branches.forEach(br => {
                    if (br && br.branch) {
                        list.push({
                            branch: br.branch.trim(),
                            accountName: (br.accountName || b.accountName || '').trim(),
                            accountNo: (br.accountNo || b.accountNo || '').trim(),
                            bankAccountId: b._id || ''
                        });
                    }
                });
            } else if (b.branch) {
                list.push({
                    branch: b.branch.trim(),
                    accountName: (b.accountName || '').trim(),
                    accountNo: (b.accountNo || '').trim(),
                    bankAccountId: b._id || ''
                });
            }
        });

        records
            .filter(r => (r.bankName || '').trim().toLowerCase() === targetName && r.branch)
            .forEach(r => {
                list.push({
                    branch: r.branch.trim(),
                    accountName: (r.accountName || '').trim(),
                    accountNo: (r.accountNo || '').trim(),
                    bankAccountId: r.bankAccountId || ''
                });
            });

        const seen = new Set();
        return list.filter(item => {
            const key = `${(item.branch || '').toLowerCase()}|${(item.accountNo || '').toLowerCase()}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }, [banks, records, formData.bankName]);

    // Available account options for selected bank & branch
    const availableAccountOptions = useMemo(() => {
        if (!formData.bankName) return [];
        const list = availableBranches.filter(b => !formData.branch || (b.branch || '').toLowerCase() === (formData.branch || '').toLowerCase());
        const candidateList = list.length > 0 ? list : availableBranches;
        const seen = new Set();
        const opts = [];
        candidateList.forEach(item => {
            const acc = (item.accountNo || '').trim();
            if (acc && !seen.has(acc.toLowerCase())) {
                seen.add(acc.toLowerCase());
                opts.push({
                    value: acc,
                    label: acc,
                    sublabel: [item.branch, item.accountName].filter(Boolean).join(' • '),
                    accountName: item.accountName,
                    branch: item.branch,
                    bankAccountId: item.bankAccountId
                });
            }
        });
        return opts;
    }, [availableBranches, formData.bankName, formData.branch]);

    const handleBankChange = (valOrEvent) => {
        const bName = typeof valOrEvent === 'string' ? valOrEvent : (valOrEvent?.target?.value || '');
        if (!bName) {
            setFormData(prev => ({
                ...prev,
                bankName: '',
                branch: '',
                accountName: '',
                accountNo: '',
                bankAccountId: ''
            }));
            return;
        }
        const targetName = bName.trim().toLowerCase();
        const matchingDocs = banks.filter(b => (b.bankName || '').trim().toLowerCase() === targetName);
        const branches = [];
        matchingDocs.forEach(b => {
            if (Array.isArray(b.branches) && b.branches.length > 0) {
                b.branches.forEach(br => {
                    if (br && br.branch) {
                        branches.push({
                            branch: br.branch.trim(),
                            accountName: (br.accountName || b.accountName || '').trim(),
                            accountNo: (br.accountNo || b.accountNo || '').trim(),
                            bankAccountId: b._id || ''
                        });
                    }
                });
            } else if (b.branch) {
                branches.push({
                    branch: b.branch.trim(),
                    accountName: (b.accountName || '').trim(),
                    accountNo: (b.accountNo || '').trim(),
                    bankAccountId: b._id || ''
                });
            }
        });
        const firstBranch = branches[0];

        setFormData(prev => ({
            ...prev,
            bankName: bName,
            branch: firstBranch?.branch || '',
            accountName: firstBranch?.accountName || '',
            accountNo: firstBranch?.accountNo || '',
            bankAccountId: firstBranch?.bankAccountId || ''
        }));
    };

    const handleBranchChange = (valOrEvent, extraOpt) => {
        const branchName = typeof valOrEvent === 'string' ? valOrEvent : (valOrEvent?.target?.value || '');
        let branchObj;
        if (extraOpt?.accountNo) {
            branchObj = availableBranches.find(b =>
                (b.branch || '').trim().toLowerCase() === branchName.trim().toLowerCase() &&
                (b.accountNo || '').trim() === (extraOpt.accountNo || '').trim()
            );
        }
        if (!branchObj) {
            branchObj = availableBranches.find(b => (b.branch || '').trim().toLowerCase() === branchName.trim().toLowerCase());
        }
        setFormData(prev => ({
            ...prev,
            branch: branchName,
            accountName: branchObj ? branchObj.accountName : (branchName ? prev.accountName : ''),
            accountNo: branchObj ? branchObj.accountNo : (branchName ? prev.accountNo : ''),
            bankAccountId: branchObj?.bankAccountId || prev.bankAccountId || ''
        }));
    };

    const handleAccountChange = (valOrEvent, extraOpt) => {
        const accNo = typeof valOrEvent === 'string' ? valOrEvent : (valOrEvent?.target?.value || '');
        let accObj;
        if (extraOpt?.branch) {
            accObj = availableBranches.find(b =>
                (b.accountNo || '').trim() === accNo.trim() &&
                (b.branch || '').trim().toLowerCase() === (extraOpt.branch || '').trim().toLowerCase()
            );
        }
        if (!accObj) {
            accObj = availableBranches.find(b => (b.accountNo || '').trim() === accNo.trim());
        }
        setFormData(prev => ({
            ...prev,
            accountNo: accNo,
            accountName: accObj?.accountName || prev.accountName,
            branch: accObj?.branch || prev.branch,
            bankAccountId: accObj?.bankAccountId || prev.bankAccountId || ''
        }));
    };

    // Open Add (Voucher No is generated after save)
    const handleOpenCreateModal = (type = 'expense') => {
        setEditingRecord(null);
        setFormData({
            type,
            date: new Date().toISOString().split('T')[0],
            category: type === 'expense' ? EXPENSE_CATEGORIES[0] : INFLOW_CATEGORIES[0],
            customCategory: '',
            amount: '',
            partyName: '',
            paymentMode: '',
            bankAccountId: '',
            bankName: '',
            branch: '',
            accountNo: '',
            accountName: '',
            refNo: '',
            particulars: '',
            remarks: ''
        });
        setShowModal(true);
    };

    // Open Edit
    const handleOpenEditModal = (record) => {
        const isOpening = record.type === 'opening' || record.isOpeningBalance;
        if (isOpening && !canSetOpeningBalance) {
            alert('Only Admin or authorized users can edit Opening Balance.');
            return;
        }
        setEditingRecord(record);
        const isPreset = isOpening ? true : (record.type === 'expense' ? EXPENSE_CATEGORIES : INFLOW_CATEGORIES).includes(record.category);
        setFormData({
            type: isOpening ? 'opening' : (record.type || 'expense'),
            date: (record.date || '').split('T')[0] || getLocalDateStr(0),
            category: isOpening ? 'Opening Balance' : (isPreset ? record.category : 'Other'),
            customCategory: isPreset ? '' : record.category,
            amount: record.amount ?? '',
            partyName: record.partyName || '',
            paymentMode: record.paymentMode || (isOpening ? 'Cash' : ''),
            bankAccountId: record.bankAccountId || '',
            bankName: record.bankName || '',
            branch: record.branch || '',
            accountNo: record.accountNo || '',
            accountName: record.accountName || '',
            refNo: record.refNo || '',
            particulars: record.particulars || '',
            remarks: record.remarks || ''
        });
        setShowModal(true);
    };

    // Form Submit
    const handleSubmit = async (e) => {
        e.preventDefault();
        const isOpening = formData.type === 'opening';
        const amt = parseFloat(formData.amount);

        if (isOpening) {
            if (!canSetOpeningBalance) {
                alert('Forbidden: Only Admin or authorized users can set Opening Balance.');
                return;
            }
            if (formData.amount === '' || isNaN(amt)) {
                alert('Please enter a valid Opening Balance amount.');
                return;
            }
            if (!formData.date) {
                alert('Please select an effective date for Opening Balance.');
                return;
            }
        } else {
            if (!amt || amt <= 0) {
                alert('Please enter a valid amount.');
                return;
            }

            if (!formData.paymentMode || !formData.paymentMode.trim()) {
                alert('Payment Method is required. Please choose a method.');
                return;
            }

            if (isBankOrCheque) {
                if (!formData.bankName || !formData.bankName.trim()) {
                    alert(`Bank selection is required when payment method is ${formData.paymentMode}.`);
                    return;
                }
                if (!formData.branch || !formData.branch.trim()) {
                    alert(`Branch selection is required when payment method is ${formData.paymentMode}.`);
                    return;
                }
                if (!formData.accountNo || !formData.accountNo.trim()) {
                    alert(`Account selection is required when payment method is ${formData.paymentMode}.`);
                    return;
                }
            }
        }

        const finalCategory = isOpening
            ? 'Opening Balance'
            : (formData.category === 'Other' && formData.customCategory.trim()
                ? formData.customCategory.trim()
                : formData.category);

        // Auto-generate voucher number after save (or retain existing if editing)
        const finalVoucherNo = editingRecord?.voucherNo || generateVoucherNumber(formData.type, records);

        const payload = {
            ...formData,
            type: isOpening ? 'opening' : formData.type,
            isOpeningBalance: isOpening,
            voucherNo: finalVoucherNo,
            category: finalCategory,
            partyName: isOpening ? 'Opening Balance' : formData.partyName,
            particulars: isOpening ? (formData.particulars || 'Opening Balance Set') : formData.particulars,
            amount: amt,
            paymentMode: isOpening ? 'Cash' : formData.paymentMode.trim(),
            bankName: !isOpening && isBankOrCheque ? (formData.bankName || '').trim() : '',
            branch: !isOpening && isBankOrCheque ? (formData.branch || '').trim() : '',
            accountNo: !isOpening && isBankOrCheque ? (formData.accountNo || '').trim() : '',
            accountName: !isOpening && isBankOrCheque ? (formData.accountName || '').trim() : '',
            bankAccountId: !isOpening && isBankOrCheque ? (formData.bankAccountId || '') : '',
            entryBy: editingRecord?.entryBy || user?.name || user?.username || 'Admin',
            entryDate: editingRecord?.entryDate || new Date().toISOString()
        };

        setIsSubmitting(true);
        try {
            if (editingRecord) {
                const res = await axios.put(`${API_BASE_URL}/api/patty-cash/${editingRecord._id}`, payload);
                const updated = res.data;
                setRecords(prev => prev.map(item => item._id === editingRecord._id ? updated : item));
                queryClient.invalidateQueries({ queryKey: ['pattyCash'] });
            } else {
                const res = await axios.post(`${API_BASE_URL}/api/patty-cash`, payload);
                const created = res.data;
                setRecords(prev => [created, ...prev]);
                queryClient.invalidateQueries({ queryKey: ['pattyCash'] });
            }
            setShowModal(false);
            setEditingRecord(null);
        } catch (err) {
            console.error('Error saving patty cash record:', err);
            alert(err?.response?.data?.message || 'Failed to save transaction.');
        } finally {
            setIsSubmitting(false);
        }
    };

    // Delete
    const handleDeleteClick = (record) => {
        if (!canDelete) {
            alert('You do not have permission to delete this record.');
            return;
        }

        if (typeof onDeleteConfirm === 'function') {
            onDeleteConfirm({
                type: 'patty-cash',
                id: record._id,
                isBulk: false
            });
        } else {
            if (window.confirm(`Are you sure you want to delete voucher "${record.voucherNo || 'this record'}"?`)) {
                axios.delete(`${API_BASE_URL}/api/patty-cash/${record._id}`)
                    .then(() => {
                        setRecords(prev => prev.filter(r => r._id !== record._id));
                        queryClient.invalidateQueries({ queryKey: ['pattyCash'] });
                    })
                    .catch(err => alert('Failed to delete: ' + err.message));
            }
        }
    };

    return (
        <div className="space-y-4 md:space-y-6">
            {/* Header and Action Controls - EXACTLY MATCHING BANK DEPOSIT */}
            {!showModal && (
                <div className="space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="w-full md:w-1/4 text-center md:text-left">
                            <h2 className="text-2xl font-bold text-gray-800">Patty Cash Management</h2>
                            <p className="text-xs text-gray-500 mt-0.5">Track, record, and reconcile petty cash transactions</p>
                        </div>

                        {/* Search Input - CENTERED (Same as Deposit.jsx) */}
                        <div className="w-full md:flex-1 md:max-w-md md:mx-auto relative group px-2 md:px-0">
                            <div className="absolute inset-y-0 left-0 pl-5.5 md:pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search by voucher, category, payee, particulars..."
                                autoComplete="off"
                                className="h-10 block w-full pl-10 pr-4 bg-white/70 border border-gray-200 rounded-xl text-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition-all outline-none shadow-sm"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                            />
                        </div>

                        {/* Action Controls: Filter Button + Add Buttons */}
                        <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2 w-full md:w-auto shrink-0">
                            {/* Filter Dropdown */}
                            <div className="relative w-full sm:w-auto">
                                <button
                                    ref={filterButtonRef}
                                    onClick={() => setShowFilterPanel(!showFilterPanel)}
                                    className={`h-10 w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 sm:px-4 rounded-xl border transition-all active:scale-95 text-xs sm:text-sm font-semibold shadow-sm cursor-pointer ${
                                        showFilterPanel || isFilterActive
                                            ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30'
                                            : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                                    }`}
                                >
                                    <FunnelIcon className={`w-4 h-4 ${showFilterPanel || isFilterActive ? 'text-white' : 'text-gray-400'}`} />
                                    <span>Filter</span>
                                    {isFilterActive && (
                                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse ml-0.5" />
                                    )}
                                </button>

                                {/* Mobile Filter Modal Portaled to Body */}
                                {showFilterPanel && isMobile && typeof document !== 'undefined' && document.body && createPortal(
                                    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                                        <div
                                            className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity animate-in fade-in duration-200"
                                            onClick={() => setShowFilterPanel(false)}
                                        />
                                        <div
                                            ref={filterPanelRef}
                                            onClick={(e) => e.stopPropagation()}
                                            className="relative w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-gray-100 z-10 p-5 flex flex-col max-h-[85vh] overflow-y-auto text-left animate-in fade-in zoom-in-95 duration-150"
                                        >
                                            <div className="flex items-center justify-between mb-4 pb-2.5 border-b border-gray-100 shrink-0">
                                                <div className="flex items-center gap-2">
                                                    <div className="p-1.5 rounded-lg bg-blue-50 text-blue-600">
                                                        <FunnelIcon className="w-4 h-4" />
                                                    </div>
                                                    <h4 className="font-bold text-gray-900 text-sm">Filter Transactions</h4>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={resetFilters}
                                                        className="text-[11px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-wider px-2 py-1 bg-blue-50 rounded-lg hover:bg-blue-100 transition cursor-pointer"
                                                    >
                                                        Reset
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowFilterPanel(false)}
                                                        className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition cursor-pointer"
                                                    >
                                                        <XIcon className="w-5 h-5" />
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="space-y-3">
                                                <CustomDatePicker
                                                    label="Start Date"
                                                    value={filters.startDate}
                                                    onChange={(e) => setFilters(prev => ({ ...prev, startDate: e?.target !== undefined ? e.target.value : (e || '') }))}
                                                    compact={true}
                                                />
                                                <CustomDatePicker
                                                    label="End Date"
                                                    value={filters.endDate}
                                                    onChange={(e) => setFilters(prev => ({ ...prev, endDate: e?.target !== undefined ? e.target.value : (e || '') }))}
                                                    compact={true}
                                                />

                                                {/* Source Module Filter */}
                                                <SearchableFilterSelect
                                                    label="Source Module"
                                                    multiple={true}
                                                    value={filters.sourceModule}
                                                    onChange={(val) => setFilters(prev => ({ ...prev, sourceModule: val }))}
                                                    options={SOURCE_MODULE_OPTIONS}
                                                    placeholder="All Sources"
                                                />

                                                {/* Transaction Type Filter */}
                                                <SearchableFilterSelect
                                                    label="Transaction Type"
                                                    multiple={true}
                                                    value={filters.type}
                                                    onChange={(val) => setFilters(prev => ({ ...prev, type: val }))}
                                                    options={[
                                                        { value: 'inflow', label: 'Cash In (Inflow)' },
                                                        { value: 'expense', label: 'Expense (Cash Out)' },
                                                        { value: 'transfer', label: 'Fund Transfer' }
                                                    ]}
                                                    placeholder="All Types"
                                                />

                                                {/* Category Head Filter */}
                                                <SearchableFilterSelect
                                                    label="Category Head"
                                                    multiple={true}
                                                    value={filters.category}
                                                    onChange={(val) => setFilters(prev => ({ ...prev, category: val }))}
                                                    options={categoryFilterOptions}
                                                    placeholder="All Categories"
                                                />

                                                <button
                                                    type="button"
                                                    onClick={() => setShowFilterPanel(false)}
                                                    className="w-full py-2.5 bg-blue-600 text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition-all mt-2 active:scale-[0.98] cursor-pointer shadow-md shadow-blue-500/20"
                                                >
                                                    APPLY FILTERS
                                                </button>
                                            </div>
                                        </div>
                                    </div>,
                                    document.body
                                )}

                                {/* Desktop Filter Dropdown Panel */}
                                {showFilterPanel && !isMobile && (
                                    <div
                                        ref={filterPanelRef}
                                        className="absolute top-full right-0 mt-2 w-88 bg-white border border-gray-100 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.15)] z-[2010] p-4 flex flex-col animate-in fade-in zoom-in-95 duration-200 overflow-visible text-left"
                                    >
                                        <div className="flex items-center justify-between mb-3 pb-2 border-b border-gray-100">
                                            <h4 className="font-bold text-gray-900 text-sm">Filter Transactions</h4>
                                            <button
                                                type="button"
                                                onClick={resetFilters}
                                                className="text-[10px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-wider cursor-pointer"
                                            >
                                                Reset
                                            </button>
                                        </div>

                                        <div className="space-y-3">
                                            <CustomDatePicker
                                                label="Start Date"
                                                value={filters.startDate}
                                                onChange={(e) => setFilters(prev => ({ ...prev, startDate: e?.target !== undefined ? e.target.value : (e || '') }))}
                                                compact={true}
                                            />
                                            <CustomDatePicker
                                                label="End Date"
                                                value={filters.endDate}
                                                onChange={(e) => setFilters(prev => ({ ...prev, endDate: e?.target !== undefined ? e.target.value : (e || '') }))}
                                                compact={true}
                                            />

                                            {/* Source Module Filter */}
                                            <SearchableFilterSelect
                                                label="Source Module"
                                                multiple={true}
                                                value={filters.sourceModule}
                                                onChange={(val) => setFilters(prev => ({ ...prev, sourceModule: val }))}
                                                options={SOURCE_MODULE_OPTIONS}
                                                placeholder="All Sources"
                                            />

                                            {/* Transaction Type Filter */}
                                            <SearchableFilterSelect
                                                label="Transaction Type"
                                                multiple={true}
                                                value={filters.type}
                                                onChange={(val) => setFilters(prev => ({ ...prev, type: val }))}
                                                options={[
                                                    { value: 'inflow', label: 'Cash In (Inflow)' },
                                                    { value: 'expense', label: 'Expense (Cash Out)' },
                                                    { value: 'transfer', label: 'Fund Transfer' }
                                                ]}
                                                placeholder="All Types"
                                            />

                                            {/* Category Head Filter */}
                                            <SearchableFilterSelect
                                                label="Category Head"
                                                multiple={true}
                                                value={filters.category}
                                                onChange={(val) => setFilters(prev => ({ ...prev, category: val }))}
                                                options={categoryFilterOptions}
                                                placeholder="All Categories"
                                            />

                                            <button
                                                type="button"
                                                onClick={() => setShowFilterPanel(false)}
                                                className="w-full py-2.5 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-gray-800 transition-all mt-2 active:scale-[0.98] cursor-pointer"
                                            >
                                                APPLY FILTERS
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Report Button with Short / Details Dropdown */}
                            <div className="relative w-full sm:w-auto">
                                <button
                                    ref={reportButtonRef}
                                    type="button"
                                    onClick={() => setShowReportMenu(prev => !prev)}
                                    className={`h-10 w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 sm:px-4 rounded-xl border transition-all active:scale-95 text-xs sm:text-sm font-semibold shadow-sm cursor-pointer ${
                                        showReportMenu
                                            ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30'
                                            : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                                    }`}
                                    title="Export Report (Short / Details)"
                                >
                                    <BarChartIcon className={`w-4 h-4 ${showReportMenu ? 'text-white' : 'text-gray-500'}`} />
                                    <span>Report</span>
                                    <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${showReportMenu ? 'rotate-180 text-white' : 'text-gray-400'}`} />
                                </button>

                                {showReportMenu && (
                                    <div
                                        ref={reportMenuRef}
                                        className="absolute top-full right-0 mt-2 w-60 bg-white border border-gray-100 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.15)] z-[2010] p-1.5 animate-in fade-in zoom-in-95 duration-150 text-left"
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setReportMode('short');
                                                setShowReportMenu(false);
                                                setShowReportFormatModal(true);
                                            }}
                                            className="w-full flex items-start gap-2.5 px-3 py-2.5 rounded-xl hover:bg-blue-50/70 transition-colors text-left cursor-pointer group"
                                        >
                                            <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 group-hover:bg-emerald-600 group-hover:text-white transition-colors shrink-0 mt-0.5">
                                                <BarChartIcon className="w-4 h-4" />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-xs font-bold text-gray-900 group-hover:text-blue-700">Short Report</div>
                                                <div className="text-[10px] text-gray-500 leading-snug">Deposits first, then expenses summary</div>
                                            </div>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setReportMode('details');
                                                setShowReportMenu(false);
                                                setShowReportFormatModal(true);
                                            }}
                                            className="w-full flex items-start gap-2.5 px-3 py-2.5 rounded-xl hover:bg-blue-50/70 transition-colors text-left cursor-pointer group"
                                        >
                                            <div className="p-1.5 rounded-lg bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors shrink-0 mt-0.5">
                                                <FileTextIcon className="w-4 h-4" />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-xs font-bold text-gray-900 group-hover:text-blue-700">Details Report</div>
                                                <div className="text-[10px] text-gray-500 leading-snug">Full transaction-by-transaction ledger</div>
                                            </div>
                                        </button>
                                    </div>
                                )}
                            </div>

                            {/* Add Deposit / Record Expense Buttons */}
                            {canAdd && (
                                <>
                                    <button
                                        onClick={() => handleOpenCreateModal('inflow')}
                                        data-action="Create New Cash In"
                                        className="h-10 w-full sm:w-auto border border-transparent px-3 sm:px-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold rounded-xl shadow-md shadow-emerald-500/20 transition-all transform active:scale-95 md:hover:scale-105 flex items-center justify-center text-xs sm:text-sm gap-1.5 whitespace-nowrap cursor-pointer"
                                    >
                                        <ArrowDownLeftIcon className="w-4 h-4" />
                                        <span>Cash In</span>
                                    </button>

                                    <button
                                        onClick={() => handleOpenCreateModal('expense')}
                                        data-action="Create New Expense"
                                        className="h-10 w-full sm:w-auto border border-transparent px-3 sm:px-4.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold rounded-xl shadow-md shadow-blue-500/30 transition-all transform active:scale-95 md:hover:scale-105 flex items-center justify-center text-xs sm:text-sm gap-1.5 whitespace-nowrap cursor-pointer"
                                    >
                                        <PlusIcon className="w-4 h-4" />
                                        <span>Record Expense</span>
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Desktop View Tabs: Pill Bar (hidden on mobile) */}
                    <div className="hidden md:flex justify-center items-center w-full pt-1">
                        <div className="inline-flex p-1 bg-gray-100/90 rounded-xl max-w-full overflow-x-auto shadow-xs">
                            <button
                                className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                                    activeTab === 'all' ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                                }`}
                                onClick={() => setActiveTab('all')}
                            >
                                All Transactions ({allTransactions.length})
                            </button>
                            <button
                                className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                                    activeTab === 'expense' ? 'bg-white text-rose-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                                }`}
                                onClick={() => setActiveTab('expense')}
                            >
                                Expenses ({allTransactions.filter(r => r.type === 'expense').length})
                            </button>
                            <button
                                className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                                    activeTab === 'inflow' ? 'bg-white text-emerald-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                                }`}
                                onClick={() => setActiveTab('inflow')}
                            >
                                Cash In ({allTransactions.filter(r => r.type === 'inflow').length})
                            </button>
                            <button
                                className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                                    activeTab === 'summary' ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                                }`}
                                onClick={() => setActiveTab('summary')}
                            >
                                Category Breakdown
                            </button>
                        </div>
                    </div>

                    {/* Mobile View Tabs: Circular Icons with Labels Below (matching Attendance style) */}
                    <div className="md:hidden w-full pt-1">
                        <div className="bg-white/95 backdrop-blur-md rounded-2xl p-2.5 sm:p-3 border border-gray-100 shadow-sm grid grid-cols-4 gap-1.5">
                            <button
                                type="button"
                                onClick={() => setActiveTab('all')}
                                className="flex flex-col items-center justify-center gap-1.5 py-1 px-1 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                            >
                                <div
                                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-all ${
                                        activeTab === 'all'
                                            ? 'bg-blue-600 text-white shadow-md shadow-blue-500/35 ring-4 ring-blue-50'
                                            : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                    }`}
                                >
                                    <FileTextIcon className="w-5 h-5" />
                                </div>
                                <span
                                    className={`text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                        activeTab === 'all' ? 'text-blue-600 font-extrabold' : 'text-slate-600'
                                    }`}
                                >
                                    All ({allTransactions.length})
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setActiveTab('expense')}
                                className="flex flex-col items-center justify-center gap-1.5 py-1 px-1 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                            >
                                <div
                                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-all ${
                                        activeTab === 'expense'
                                            ? 'bg-rose-600 text-white shadow-md shadow-rose-500/35 ring-4 ring-rose-50'
                                            : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                    }`}
                                >
                                    <ArrowUpRightIcon className="w-5 h-5" />
                                </div>
                                <span
                                    className={`text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                        activeTab === 'expense' ? 'text-rose-600 font-extrabold' : 'text-slate-600'
                                    }`}
                                >
                                    Expenses ({allTransactions.filter(r => r.type === 'expense').length})
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setActiveTab('inflow')}
                                className="flex flex-col items-center justify-center gap-1.5 py-1 px-1 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                            >
                                <div
                                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-all ${
                                        activeTab === 'inflow'
                                            ? 'bg-emerald-600 text-white shadow-md shadow-emerald-500/35 ring-4 ring-emerald-50'
                                            : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                    }`}
                                >
                                    <ArrowDownLeftIcon className="w-5 h-5" />
                                </div>
                                <span
                                    className={`text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                        activeTab === 'inflow' ? 'text-emerald-600 font-extrabold' : 'text-slate-600'
                                    }`}
                                >
                                    Cash In ({allTransactions.filter(r => r.type === 'inflow').length})
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setActiveTab('summary')}
                                className="flex flex-col items-center justify-center gap-1.5 py-1 px-1 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                            >
                                <div
                                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-all ${
                                        activeTab === 'summary'
                                            ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/35 ring-4 ring-indigo-50'
                                            : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                    }`}
                                >
                                    <BarChartIcon className="w-5 h-5" />
                                </div>
                                <span
                                    className={`text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                        activeTab === 'summary' ? 'text-indigo-600 font-extrabold' : 'text-slate-600'
                                    }`}
                                >
                                    Breakdown
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Inline Add / Edit Form Card (Matches Deposit.jsx payment-form-container) */}
            {showModal && (
                <div className="payment-form-container">
                    <div className="payment-form-header">
                        <div>
                            <h3 className="payment-form-title">
                                {formData.type === 'opening'
                                    ? (editingRecord ? 'Update Opening Balance' : 'Set Opening Balance')
                                    : editingRecord
                                        ? `Edit Transaction${editingRecord.voucherNo ? ` (${editingRecord.voucherNo})` : ''}`
                                        : formData.type === 'inflow'
                                            ? 'New Cash In / Float Replenishment'
                                            : 'New Petty Cash Expense'}
                            </h3>
                            <p className="text-xs text-gray-500 font-medium italic">
                                {formData.type === 'opening'
                                    ? 'Establish the starting cash balance from an effective date (Admin / Authorized only)'
                                    : (editingRecord ? 'Update transaction details' : 'Record a petty cash float transaction')}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => { setShowModal(false); setEditingRecord(null); }}
                            className="payment-form-close cursor-pointer"
                            title="Close form"
                        >
                            <XIcon className="w-6 h-6" />
                        </button>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-5">
                        {/* Type Toggle when creating (or switching to Opening Balance) */}
                        {(!editingRecord || formData.type === 'opening') && (
                            <div className="inline-flex flex-wrap p-1 bg-gray-100 rounded-xl gap-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditingRecord(null);
                                        setFormData(prev => ({
                                            ...prev,
                                            type: 'expense',
                                            category: EXPENSE_CATEGORIES[0],
                                            amount: prev.type === 'opening' ? '' : prev.amount,
                                            particulars: prev.type === 'opening' ? '' : prev.particulars
                                        }));
                                    }}
                                    className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                        formData.type === 'expense'
                                            ? 'bg-white text-rose-700 shadow-sm'
                                            : 'text-gray-600 hover:text-gray-900'
                                    }`}
                                >
                                    <ArrowUpRightIcon className="w-3.5 h-3.5" />
                                    <span>Expense (Cash Out)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditingRecord(null);
                                        setFormData(prev => ({
                                            ...prev,
                                            type: 'inflow',
                                            category: INFLOW_CATEGORIES[0],
                                            amount: prev.type === 'opening' ? '' : prev.amount,
                                            particulars: prev.type === 'opening' ? '' : prev.particulars
                                        }));
                                    }}
                                    className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                        formData.type === 'inflow'
                                            ? 'bg-white text-emerald-700 shadow-sm'
                                            : 'text-gray-600 hover:text-gray-900'
                                    }`}
                                >
                                    <ArrowDownLeftIcon className="w-3.5 h-3.5" />
                                    <span>Cash In (Replenish)</span>
                                </button>
                                {canSetOpeningBalance && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (activeOpeningRecord) {
                                                setEditingRecord(activeOpeningRecord);
                                                setFormData(prev => ({
                                                    ...prev,
                                                    type: 'opening',
                                                    date: toDateStr(activeOpeningRecord.date) || getLocalDateStr(0),
                                                    category: 'Opening Balance',
                                                    amount: activeOpeningRecord.amount ?? '',
                                                    partyName: 'Opening Balance',
                                                    paymentMode: 'Cash',
                                                    particulars: activeOpeningRecord.particulars || 'Opening Balance Set',
                                                    remarks: activeOpeningRecord.remarks || ''
                                                }));
                                            } else {
                                                setEditingRecord(null);
                                                setFormData(prev => ({
                                                    ...prev,
                                                    type: 'opening',
                                                    date: getLocalDateStr(0),
                                                    category: 'Opening Balance',
                                                    amount: '',
                                                    partyName: 'Opening Balance',
                                                    paymentMode: 'Cash',
                                                    particulars: 'Opening Balance Set',
                                                    remarks: ''
                                                }));
                                            }
                                        }}
                                        className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                            formData.type === 'opening'
                                                ? 'bg-white text-amber-700 shadow-sm'
                                                : 'text-gray-600 hover:text-gray-900'
                                        }`}
                                    >
                                        <ClockIcon className="w-3.5 h-3.5" />
                                        <span>Set Opening Balance</span>
                                    </button>
                                )}
                            </div>
                        )}

                        {formData.type === 'opening' ? (
                            <div className="space-y-4">
                                {activeOpeningRecord && (
                                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex flex-wrap items-center justify-between gap-2">
                                        <span>
                                            <strong>Active Opening Balance:</strong> ৳{Number(activeOpeningRecord.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} effective from <strong>{formatDate(activeOpeningRecord.date)}</strong>. Saving will update this opening balance.
                                        </span>
                                    </div>
                                )}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-1">
                                        <label className="text-xs font-semibold text-gray-700 block">
                                            Effective Date <span className="text-red-500">*</span>
                                        </label>
                                        <CustomDatePicker
                                            value={formData.date}
                                            onChange={(e) => setFormData(prev => ({ ...prev, date: e?.target !== undefined ? e.target.value : (e || '') }))}
                                            placeholder="Select Effective Date"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-semibold text-gray-700 block">
                                            Opening Balance Amount (BDT) <span className="text-red-500">*</span>
                                        </label>
                                        <div className="relative">
                                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-base">৳</span>
                                            <input
                                                type="number"
                                                step="any"
                                                required
                                                placeholder="0.00"
                                                value={formData.amount}
                                                onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                                                className="h-10 payment-form-input pl-8 font-bold text-gray-900"
                                            />
                                        </div>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-1">
                                        <label className="text-xs font-semibold text-gray-700 block">
                                            Particulars / Description
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="e.g. Opening cash balance carried forward"
                                            value={formData.particulars}
                                            onChange={(e) => setFormData(prev => ({ ...prev, particulars: e.target.value }))}
                                            className="h-10 payment-form-input"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-semibold text-gray-700 block">
                                            Internal Remarks
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="Optional notes"
                                            value={formData.remarks}
                                            onChange={(e) => setFormData(prev => ({ ...prev, remarks: e.target.value }))}
                                            className="h-10 payment-form-input"
                                        />
                                    </div>
                                </div>
                            </div>
                        ) : (
                        <>
                        {/* Fields Grid Row 1: Date, Category Head, Amount, Payment Method (No Voucher No shown) */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                            {/* Date */}
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    Date <span className="text-red-500">*</span>
                                </label>
                                <CustomDatePicker
                                    value={formData.date}
                                    onChange={(e) => setFormData(prev => ({ ...prev, date: e?.target !== undefined ? e.target.value : (e || '') }))}
                                    placeholder="Select Date"
                                />
                            </div>

                            {/* Category Head */}
                            <div className="space-y-1">
                                <SearchableFilterSelect
                                    label="Category Head *"
                                    labelClassName="text-xs font-semibold text-gray-700 block"
                                    required
                                    value={formData.category}
                                    onChange={(cat) => setFormData(prev => ({ ...prev, category: cat || 'Miscellaneous Expense' }))}
                                    options={[
                                        ...(formData.type === 'expense' ? EXPENSE_CATEGORIES : INFLOW_CATEGORIES),
                                        'Other'
                                    ]}
                                    placeholder="-- Choose Category --"
                                    showAllOption={false}
                                    inputClassName="h-10 payment-form-input pr-8"
                                />
                            </div>

                            {/* Amount */}
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    Amount (BDT) <span className="text-red-500">*</span>
                                </label>
                                <div className="relative">
                                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-base">৳</span>
                                    <input
                                        type="number"
                                        step="any"
                                        required
                                        placeholder="0.00"
                                        value={formData.amount}
                                        onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                                        className="h-10 payment-form-input pl-8 font-bold text-gray-900"
                                    />
                                </div>
                            </div>

                            {/* Payment Method * (REQUIRED) */}
                            <div className="space-y-1">
                                <SearchableFilterSelect
                                    label="Payment Method *"
                                    labelClassName="text-xs font-semibold text-gray-700 block"
                                    required
                                    value={formData.paymentMode}
                                    onChange={(val) => setFormData(prev => ({ ...prev, paymentMode: val || '' }))}
                                    options={PAYMENT_MODES}
                                    placeholder="-- Select Method --"
                                    showAllOption={false}
                                    inputClassName="h-10 payment-form-input pr-8"
                                />
                            </div>
                        </div>

                        {/* Custom Category input if 'Other' selected */}
                        {formData.category === 'Other' && (
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    Custom Category Name <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="text"
                                    required
                                    placeholder="Type custom category name..."
                                    value={formData.customCategory}
                                    onChange={(e) => setFormData(prev => ({ ...prev, customCategory: e.target.value }))}
                                    className="h-10 payment-form-input"
                                />
                            </div>
                        )}

                        {/* Bank & Cheque Details: Required when Bank or Cheque is selected */}
                        {isBankOrCheque && (
                            <div className="p-4 bg-blue-50/50 rounded-2xl border border-blue-100 space-y-3 animate-in fade-in duration-200">
                                <div className="flex items-center gap-2 text-xs font-bold text-blue-900 uppercase tracking-wider">
                                    <BuildingIcon className="w-4 h-4 text-blue-600" />
                                    <span>Bank & Account Details ({formData.paymentMode || 'Bank / Cheque'})</span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                    {/* Select Bank * */}
                                    <div className="space-y-1">
                                        <SearchableFilterSelect
                                            label="Select Bank *"
                                            labelClassName="text-xs font-semibold text-gray-700 block"
                                            required={true}
                                            value={formData.bankName}
                                            onChange={handleBankChange}
                                            options={uniqueBankNames}
                                            placeholder="-- Select Bank --"
                                            allowCustomValue={true}
                                            showAllOption={false}
                                            inputClassName="h-10 payment-form-input pr-8"
                                        />
                                    </div>

                                    {/* Branch * */}
                                    <div className="space-y-1">
                                        <SearchableFilterSelect
                                            label="Branch *"
                                            labelClassName="text-xs font-semibold text-gray-700 block"
                                            required={true}
                                            value={formData.branch}
                                            onChange={handleBranchChange}
                                            options={availableBranches.map(br => ({
                                                value: br.branch,
                                                label: br.branch,
                                                sublabel: br.accountNo ? `A/C: ${br.accountNo}${br.accountName ? ` (${br.accountName})` : ''}` : '',
                                                accountNo: br.accountNo,
                                                accountName: br.accountName,
                                                bankAccountId: br.bankAccountId
                                            }))}
                                            placeholder={availableBranches.length > 0 ? '-- Select Branch --' : 'Type branch name'}
                                            allowCustomValue={true}
                                            showAllOption={false}
                                            inputClassName="h-10 payment-form-input pr-8"
                                        />
                                    </div>

                                    {/* Account Selection * */}
                                    <div className="space-y-1">
                                        <SearchableFilterSelect
                                            label="Account Selection *"
                                            labelClassName="text-xs font-semibold text-gray-700 block"
                                            required={true}
                                            value={formData.accountNo}
                                            onChange={handleAccountChange}
                                            options={availableAccountOptions}
                                            placeholder={availableAccountOptions.length > 0 ? '-- Select Account --' : 'Type account number'}
                                            allowCustomValue={true}
                                            showAllOption={false}
                                            inputClassName="h-10 payment-form-input pr-8"
                                        />
                                    </div>

                                    {/* Account Name */}
                                    <div className="space-y-1">
                                        <label className="text-xs font-semibold text-gray-700 block">
                                            Account Name / Title
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="e.g. Ani Enterprise"
                                            value={formData.accountName}
                                            onChange={(e) => setFormData(prev => ({ ...prev, accountName: e.target.value }))}
                                            className="h-10 payment-form-input"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Row 2: Paid To / Received From & Ref / Cheque # */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    {formData.type === 'inflow' ? 'Received From / Source' : 'Paid To (Recipient / Vendor)'}
                                </label>
                                <input
                                    type="text"
                                    placeholder={formData.type === 'inflow' ? 'e.g. Bank Withdrawal / Director' : 'e.g. Stationery Shop / Peon'}
                                    value={formData.partyName}
                                    onChange={(e) => setFormData(prev => ({ ...prev, partyName: e.target.value }))}
                                    className="h-10 payment-form-input"
                                />
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    {formData.paymentMode?.toLowerCase().includes('cheque') || formData.paymentMode?.toLowerCase().includes('check')
                                        ? 'Cheque / Slip Ref #'
                                        : 'Bill / Memo / Ref #'}
                                </label>
                                <input
                                    type="text"
                                    placeholder={
                                        formData.paymentMode?.toLowerCase().includes('cheque') || formData.paymentMode?.toLowerCase().includes('check')
                                            ? 'e.g. Cheque #492015'
                                            : 'e.g. Memo #1024'
                                    }
                                    value={formData.refNo}
                                    onChange={(e) => setFormData(prev => ({ ...prev, refNo: e.target.value }))}
                                    className="h-10 payment-form-input"
                                />
                            </div>
                        </div>

                        {/* Particulars & Remarks */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    Particulars / Purpose / Description
                                </label>
                                <input
                                    type="text"
                                    placeholder="e.g. Office tea & snacks for meeting, paper reams..."
                                    value={formData.particulars}
                                    onChange={(e) => setFormData(prev => ({ ...prev, particulars: e.target.value }))}
                                    className="h-10 payment-form-input"
                                />
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 block">
                                    Internal Remarks
                                </label>
                                <input
                                    type="text"
                                    placeholder="Optional notes or references"
                                    value={formData.remarks}
                                    onChange={(e) => setFormData(prev => ({ ...prev, remarks: e.target.value }))}
                                    className="h-10 payment-form-input"
                                />
                            </div>
                        </div>

                        {/* Form Footer Action Buttons (Same as Deposit.jsx) */}
                        </>
                        )}
                        <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                            <button
                                type="button"
                                onClick={() => { setShowModal(false); setEditingRecord(null); }}
                                className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-sm font-semibold transition cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className={`px-6 py-2.5 rounded-xl text-sm font-bold text-white shadow-lg transition flex items-center gap-2 cursor-pointer ${
                                    formData.type === 'opening'
                                        ? 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 shadow-amber-500/20'
                                        : formData.type === 'inflow'
                                            ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-500/20'
                                            : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-blue-500/30'
                                } ${isSubmitting ? 'opacity-70 cursor-not-allowed' : ''}`}
                            >
                                {isSubmitting && <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />}
                                <span>{formData.type === 'opening' ? (editingRecord ? 'Update Opening Balance' : 'Save Opening Balance') : (editingRecord ? 'Update Record' : 'Save Transaction')}</span>
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* KPI OVERVIEW CARDS (Opening Balance, Total Cash In, Total Cash Out, Closing Balance) */}
            {!showModal && (
                <div className="space-y-4 md:space-y-6">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                        {/* Opening Balance Card */}
                        <div className="bg-white/70 backdrop-blur-md rounded-2xl p-2.5 sm:p-4.5 border border-white/60 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                            <div>
                                <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                    <p className="text-[10px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wider leading-tight">Opening Balance</p>
                                    <div className="p-1.5 sm:p-2 bg-amber-50 text-amber-600 rounded-lg sm:rounded-xl border border-amber-100 shadow-sm shrink-0">
                                        <ClockIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                    </div>
                                </div>
                                <h3
                                    className={`text-[13px] sm:text-base lg:text-xl font-black tracking-tight leading-snug break-words ${reportSummary.openingBalance < 0 ? 'text-rose-600' : 'text-amber-600'}`}
                                    title={`${reportSummary.openingBalance < 0 ? '-' : ''}৳${Math.abs(reportSummary.openingBalance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                >
                                    {reportSummary.openingBalance < 0
                                        ? `-৳${Math.abs(reportSummary.openingBalance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                        : `৳${reportSummary.openingBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                </h3>
                            </div>
                            <p className="text-[9px] sm:text-[11px] text-gray-400 mt-1 sm:mt-2 font-medium truncate">
                                {filters.startDate ? `Balance before ${formatDate(filters.startDate)}` : 'Starting balance'}
                            </p>
                        </div>

                        {/* Total Cash In Card */}
                        <div className="bg-white/70 backdrop-blur-md rounded-2xl p-2.5 sm:p-4.5 border border-white/60 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                            <div>
                                <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                    <p className="text-[10px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wider leading-tight">Total Cash In</p>
                                    <div className="p-1.5 sm:p-2 bg-emerald-50 text-emerald-600 rounded-lg sm:rounded-xl border border-emerald-100 shadow-sm shrink-0">
                                        <ArrowDownLeftIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                    </div>
                                </div>
                                <h3
                                    className="text-[13px] sm:text-base lg:text-xl font-black text-emerald-600 tracking-tight leading-snug break-words"
                                    title={`৳${reportSummary.totalIn.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                >
                                    ৳{reportSummary.totalIn.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </h3>
                            </div>
                            <p className="text-[9px] sm:text-[11px] text-gray-400 mt-1 sm:mt-2 font-medium truncate">
                                {isFilterActive ? 'Filtered period inflows' : 'Total deposits & cash in'}
                            </p>
                        </div>

                        {/* Total Cash Out Card */}
                        <div className="bg-white/70 backdrop-blur-md rounded-2xl p-2.5 sm:p-4.5 border border-white/60 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                            <div>
                                <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                    <p className="text-[10px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wider leading-tight">Total Cash Out</p>
                                    <div className="p-1.5 sm:p-2 bg-rose-50 text-rose-600 rounded-lg sm:rounded-xl border border-rose-100 shadow-sm shrink-0">
                                        <ArrowUpRightIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                    </div>
                                </div>
                                <h3
                                    className="text-[13px] sm:text-base lg:text-xl font-black text-rose-600 tracking-tight leading-snug break-words"
                                    title={`৳${reportSummary.totalOut.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                >
                                    ৳{reportSummary.totalOut.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </h3>
                            </div>
                            <p className="text-[9px] sm:text-[11px] text-gray-400 mt-1 sm:mt-2 font-medium truncate">
                                {isFilterActive ? 'Filtered period expenses' : 'Total expenses & payouts'}
                            </p>
                        </div>

                        {/* Closing Balance Card */}
                        <div className="bg-white/70 backdrop-blur-md rounded-2xl p-2.5 sm:p-4.5 border border-white/60 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                            <div>
                                <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                    <p className="text-[10px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wider leading-tight">Closing Balance</p>
                                    <div className="p-1.5 sm:p-2 bg-blue-50 text-blue-600 rounded-lg sm:rounded-xl border border-blue-100 shadow-sm shrink-0">
                                        <WalletIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                    </div>
                                </div>
                                <h3
                                    className={`text-[13px] sm:text-base lg:text-xl font-black tracking-tight leading-snug break-words ${reportSummary.closingBalance < 0 ? 'text-rose-600' : 'text-blue-600'}`}
                                    title={`${reportSummary.closingBalance < 0 ? '-' : ''}৳${Math.abs(reportSummary.closingBalance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                >
                                    {reportSummary.closingBalance < 0
                                        ? `-৳${Math.abs(reportSummary.closingBalance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                        : `৳${reportSummary.closingBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                </h3>
                            </div>
                            <p className="text-[9px] sm:text-[11px] text-gray-400 mt-1 sm:mt-2 font-medium truncate">Opening + Cash In - Cash Out</p>
                        </div>
                    </div>



                    {/* TAB CONTENT: Category Breakdown */}
                    {activeTab === 'summary' ? (
                        <div className="bg-white rounded-2xl border border-gray-100 p-6 space-y-6 shadow-sm">
                            <div className="flex items-center justify-between border-b pb-4">
                                <div>
                                    <h2 className="text-lg font-bold text-gray-900">Expense Category Breakdown</h2>
                                    <p className="text-xs text-gray-500">Distribution of petty cash expenses across various heads</p>
                                </div>
                                <div className="text-right">
                                    <span className="text-xs uppercase tracking-wider text-gray-400 font-bold block">Total Outflow</span>
                                    <span className="text-xl font-bold text-rose-600">
                                        ৳ {categoryStats.totalExpenses.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>

                            {categoryStats.list.length === 0 ? (
                                <div className="py-12 text-center text-gray-400">
                                    No expense records available to analyze.
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    {categoryStats.list.map((item, idx) => (
                                        <div key={idx} className="space-y-1.5">
                                            <div className="flex items-center justify-between text-sm">
                                                <div className="flex items-center gap-2">
                                                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                                                    <span className="font-semibold text-gray-800">{item.category}</span>
                                                </div>
                                                <div className="flex items-center gap-3">
                                                    <span className="text-gray-500 text-xs">{item.percentage}%</span>
                                                    <span className="font-bold text-gray-900">
                                                        ৳ {item.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
                                                <div
                                                    className="bg-gradient-to-r from-blue-500 to-indigo-600 h-2.5 rounded-full transition-all duration-500"
                                                    style={{ width: `${Math.max(item.percentage, 2)}%` }}
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table View */}
                            <div className="hidden md:block patty-cash-table-card">
                                <div className="patty-cash-table-wrapper" ref={tableContainerRef}>
                                    <table className="patty-cash-table">
                                        <thead>
                                            <tr>
                                                <th>Date</th>
                                                <th>Voucher No</th>
                                                <th>Type</th>
                                                <th>Category / Source</th>
                                                <th>Paid To / Source</th>
                                                <th>Particulars</th>
                                                <th className="text-right">Cash In (Tk)</th>
                                                <th className="text-right">Cash Out (Tk)</th>
                                                <th className="text-right">Balance (Tk)</th>
                                                <th>Entry By</th>
                                                <th className="text-center w-28">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {isLoading ? (
                                                <tr>
                                                    <td colSpan="11" className="py-12 text-center text-gray-500">
                                                        <div className="flex items-center justify-center gap-2">
                                                            <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                                                            <span>Loading transactions...</span>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ) : paginatedRecords.length === 0 ? (
                                                <tr>
                                                    <td colSpan="11" className="py-12 text-center text-gray-400">
                                                        No transactions found matching your criteria.
                                                    </td>
                                                </tr>
                                            ) : (
                                                paginatedRecords.map((item) => {
                                                    const sourceBadgeClass = SOURCE_BADGE_STYLES[item.sourceModule] || 'bg-gray-50 text-gray-700 border-gray-200';
                                                    return (
                                                    <tr key={item._id}>
                                                        <td className="whitespace-nowrap font-medium text-gray-900">
                                                            {formatDate(item.date) || item.date}
                                                        </td>
                                                        <td className="whitespace-nowrap">
                                                            <button
                                                                onClick={() => setSelectedVoucher(item)}
                                                                className="font-mono text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded transition cursor-pointer"
                                                                title="Click to view printable voucher slip"
                                                            >
                                                                {item.voucherNo || 'N/A'}
                                                            </button>
                                                        </td>
                                                        <td className="whitespace-nowrap">
                                                            {item.type === 'opening' ? (
                                                                <span className="badge-opening">
                                                                    <ClockIcon className="w-3 h-3" />
                                                                    <span>Opening</span>
                                                                </span>
                                                            ) : item.type === 'inflow' ? (
                                                                <span className="badge-inflow">
                                                                    <ArrowDownLeftIcon className="w-3 h-3" />
                                                                    <span>Cash In</span>
                                                                </span>
                                                            ) : item.type === 'transfer' ? (
                                                                <span className="badge-transfer">
                                                                    <span>⇄ Transfer</span>
                                                                </span>
                                                            ) : (
                                                                <span className="badge-expense">
                                                                    <ArrowUpRightIcon className="w-3 h-3" />
                                                                    <span>Expense</span>
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="whitespace-nowrap">
                                                            <div className="text-[13px] font-medium text-gray-800">
                                                                {item.category || 'General'}
                                                            </div>
                                                            {item.sourceModule && (
                                                                <span className={`inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${sourceBadgeClass}`}>
                                                                    {item.sourceModule}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="max-w-[170px] truncate" title={item.partyName}>
                                                            <span className="font-medium text-gray-800">{item.partyName || '—'}</span>
                                                            {item.paymentMode && (
                                                                <span className="text-[10px] text-gray-400 block font-normal truncate">
                                                                    {item.paymentMode}{item.bankName ? ` • ${item.bankName}` : ''}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="max-w-[200px] truncate" title={item.particulars}>
                                                            <span className="text-gray-600 text-xs">{item.particulars || '—'}</span>
                                                        </td>
                                                        {item.type === 'opening' ? (
                                                            <td colSpan="2" className="text-center whitespace-nowrap font-semibold text-amber-600" title="Opening Balance Baseline">
                                                                Opening: ৳ {Number(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                            </td>
                                                        ) : item.type === 'transfer' ? (
                                                            <td colSpan="2" className="text-center whitespace-nowrap font-semibold text-indigo-600" title="Internal Bank-to-Bank Transfer">
                                                                ⇄ ৳ {Number(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                            </td>
                                                        ) : (
                                                            <>
                                                                <td className="text-right whitespace-nowrap font-semibold text-emerald-600">
                                                                    {item.type === 'inflow'
                                                                        ? `৳ ${Number(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                                                                        : '—'}
                                                                </td>
                                                                <td className="text-right whitespace-nowrap font-semibold text-rose-600">
                                                                    {item.type === 'expense'
                                                                        ? `৳ ${Number(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                                                                        : '—'}
                                                                </td>
                                                            </>
                                                        )}
                                                        <td className={`text-right whitespace-nowrap font-bold ${item.runningBalance < 0 ? 'text-red-600' : 'text-gray-900'}`}>
                                                            ৳ {item.runningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        <td className="whitespace-nowrap text-[13px] font-medium text-gray-600">
                                                            {item.entryBy || 'Admin'}
                                                        </td>
                                                        <td className="text-center whitespace-nowrap">
                                                            <div className="inline-flex items-center gap-1">
                                                                <button
                                                                    onClick={() => setSelectedVoucher(item)}
                                                                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-md transition cursor-pointer"
                                                                    title="Print / View Voucher"
                                                                >
                                                                    <PrinterIcon className="w-4 h-4" />
                                                                </button>
                                                                {item.isPattyCash && (item.type === 'opening' ? canSetOpeningBalance : canEdit) && (
                                                                    <button
                                                                        onClick={() => handleOpenEditModal(item)}
                                                                        className="p-1.5 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition cursor-pointer"
                                                                        title="Edit Transaction"
                                                                    >
                                                                        <EditIcon className="w-4 h-4" />
                                                                    </button>
                                                                )}
                                                                {item.isPattyCash && (item.type === 'opening' ? canSetOpeningBalance : canDelete) && (
                                                                    <button
                                                                        onClick={() => handleDeleteClick(item)}
                                                                        className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-md transition cursor-pointer"
                                                                        title="Delete Transaction"
                                                                    >
                                                                        <TrashIcon className="w-4 h-4" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                    );
                                                })
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                                <PaginationBar
                                    currentPage={currentPage}
                                    pageSize={pageSize}
                                    totalItems={recordsWithBalance.length}
                                    onPageChange={setCurrentPage}
                                    onPageSizeChange={(newSize) => {
                                        setPageSize(newSize);
                                        setCurrentPage(1);
                                    }}
                                    pageSizeOptions={['all', 15, 30, 50, 100]}
                                    itemName="transactions"
                                    tableContainerRef={tableContainerRef}
                                />
                            </div>

                            {/* Mobile Transaction Cards View */}
                            <div className="md:hidden space-y-3 pb-36">
                                {isLoading ? (
                                    <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                                        <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mb-2"></div>
                                        <p className="text-xs text-gray-400 font-medium">Loading transactions...</p>
                                    </div>
                                ) : paginatedRecords.length === 0 ? (
                                    <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                                        <div className="w-12 h-12 bg-gray-100 text-gray-400 rounded-2xl mx-auto flex items-center justify-center mb-3">
                                            <WalletIcon className="w-6 h-6" />
                                        </div>
                                        <p className="text-sm font-bold text-gray-700">No transactions found</p>
                                        <p className="text-xs text-gray-400 mt-1">
                                            {searchQuery || isFilterActive
                                                ? "Try adjusting your search or filter criteria."
                                                : "No transactions recorded yet."}
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                    {paginatedRecords.map((item, idx) => {
                                        const isExpanded = expandedRecordId === (item._id || idx);
                                        const isCashIn = item.type === 'inflow';
                                        const isTransfer = item.type === 'transfer';
                                        const sourceBadgeClass = SOURCE_BADGE_STYLES[item.sourceModule] || 'bg-gray-50 text-gray-700 border-gray-200';
                                        return (
                                            <div
                                                key={item._id || idx}
                                                className={`patty-cash-mobile-card bg-white rounded-2xl border transition-all duration-300 overflow-hidden ${
                                                    isExpanded ? 'border-blue-200 ring-2 ring-blue-500/10 shadow-md' : 'border-gray-100 shadow-sm hover:border-gray-200'
                                                }`}
                                            >
                                                {/* Mobile Card Header - Clickable for Collapse / Expand */}
                                                <div
                                                    onClick={(e) => {
                                                        const willExpand = !isExpanded;
                                                        setExpandedRecordId(willExpand ? (item._id || idx) : null);
                                                        if (willExpand) {
                                                            const cardEl = e.currentTarget.closest('.patty-cash-mobile-card') || e.currentTarget;
                                                            setTimeout(() => {
                                                                cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                                            }, 120);
                                                        }
                                                    }}
                                                    className="p-3.5 sm:p-4 cursor-pointer select-none active:bg-gray-50/50 transition-colors flex items-center justify-between gap-3"
                                                >
                                                    {/* Left Side: Date, Voucher No Tag, Source, Category & Party */}
                                                    <div className="space-y-1 text-left min-w-0 flex-1">
                                                        <div className="text-[11px] sm:text-xs font-semibold text-gray-400">
                                                            {formatDate(item.date) || item.date}
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className="inline-block font-mono font-bold text-blue-600 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded text-[11px]">
                                                                {item.voucherNo || 'N/A'}
                                                            </span>
                                                            {item.sourceModule && (
                                                                <span className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded border ${sourceBadgeClass}`}>
                                                                    {item.sourceModule}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="font-bold text-gray-900 text-sm leading-tight truncate">
                                                            {item.category || 'General'}
                                                        </div>
                                                        {item.partyName && (
                                                            <div className="text-xs text-gray-500 font-medium truncate">
                                                                {item.partyName}
                                                            </div>
                                                        )}
                                                    </div>

                                                    {/* Right Side: Type Badge, Amount & Running Balance */}
                                                    <div className="text-right shrink-0 flex flex-col items-end">
                                                        <span
                                                            className={`inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                                                isCashIn
                                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                                    : isTransfer
                                                                        ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                                                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                                                            }`}
                                                        >
                                                            {isCashIn ? <ArrowDownLeftIcon className="w-3 h-3" /> : !isTransfer ? <ArrowUpRightIcon className="w-3 h-3" /> : null}
                                                            {isCashIn ? 'Cash In' : isTransfer ? '⇄ Transfer' : 'Expense'}
                                                        </span>
                                                        <div className={`font-black text-base sm:text-lg mt-1 ${isCashIn ? 'text-emerald-600' : isTransfer ? 'text-indigo-600' : 'text-rose-600'}`}>
                                                            {isCashIn ? '+' : isTransfer ? '⇄ ' : '-'}৳{(Number(item.amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </div>
                                                        <div className="text-[11px] text-gray-400 font-medium mt-0.5">
                                                            Bal: <span className={`font-bold ${item.runningBalance < 0 ? 'text-rose-600' : 'text-gray-700'}`}>
                                                                {Number(item.runningBalance || 0) < 0
                                                                    ? `-৳${Math.abs(Number(item.runningBalance || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                                                                    : `৳${Number(item.runningBalance || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Expandable Details Body */}
                                                {isExpanded && (
                                                    <div className="px-4 pb-4 animate-in slide-in-from-top-2 duration-200">
                                                        <div className="space-y-2 pt-3 border-t border-gray-100 text-xs sm:text-sm">
                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Voucher No -</span>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setSelectedVoucher(item);
                                                                    }}
                                                                    className="font-mono font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded transition cursor-pointer text-xs"
                                                                >
                                                                    {item.voucherNo || 'N/A'} (View Slip)
                                                                </button>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Source -</span>
                                                                <span className="font-semibold text-gray-800 flex-1">{item.sourceModule || 'Patty Cash'}</span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Date -</span>
                                                                <span className="font-semibold text-gray-800 flex-1">{formatDate(item.date) || item.date}</span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Type -</span>
                                                                <span className={`font-bold ${isCashIn ? 'text-emerald-600' : isTransfer ? 'text-indigo-600' : 'text-rose-600'}`}>
                                                                    {isCashIn ? 'Cash In (Inflow)' : isTransfer ? 'Fund Transfer (Bank to Bank)' : 'Expense (Cash Out)'}
                                                                </span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Category -</span>
                                                                <span className="font-semibold text-gray-800 flex-1">{item.category || 'General'}</span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">
                                                                    {isCashIn ? 'Received From -' : isTransfer ? 'Transfer Route -' : 'Paid To -'}
                                                                </span>
                                                                <span className="font-semibold text-gray-800 flex-1">{item.partyName || '—'}</span>
                                                            </div>

                                                            {item.particulars && (
                                                                <div className="flex items-start">
                                                                    <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Particulars -</span>
                                                                    <span className="text-gray-700 flex-1">{item.particulars}</span>
                                                                </div>
                                                            )}

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Payment Mode -</span>
                                                                <span className="font-semibold text-gray-800 flex-1">
                                                                    {item.paymentMode || 'Cash'}
                                                                    {item.bankName ? ` • ${item.bankName}` : ''}
                                                                </span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Amount -</span>
                                                                <span className={`font-black text-sm ${isCashIn ? 'text-emerald-600' : isTransfer ? 'text-indigo-600' : 'text-rose-600'}`}>
                                                                    ৳{Number(item.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Running Bal -</span>
                                                                <span className={`font-bold ${item.runningBalance < 0 ? 'text-rose-600' : 'text-gray-900'}`}>
                                                                    ৳{Number(item.runningBalance || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </span>
                                                            </div>

                                                            <div className="flex items-start">
                                                                <span className="w-28 text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Entry By -</span>
                                                                <span className="text-gray-600 flex-1">{item.entryBy || 'Admin'}</span>
                                                            </div>
                                                        </div>

                                                        {/* Action Buttons Row */}
                                                        <div className="flex items-center gap-2 pt-3 mt-3 border-t border-gray-100">
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setSelectedVoucher(item);
                                                                }}
                                                                className="flex-1 py-2 px-3 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                                                            >
                                                                <PrinterIcon className="w-3.5 h-3.5" />
                                                                <span>Voucher Slip</span>
                                                            </button>

                                                            {item.isPattyCash && (item.type === 'opening' ? canSetOpeningBalance : canEdit) && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleOpenEditModal(item);
                                                                    }}
                                                                    className="flex-1 py-2 px-3 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                                                                >
                                                                    <EditIcon className="w-3.5 h-3.5" />
                                                                    <span>Edit</span>
                                                                </button>
                                                            )}

                                                            {item.isPattyCash && (item.type === 'opening' ? canSetOpeningBalance : canDelete) && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleDeleteClick(item);
                                                                    }}
                                                                    className="flex-1 py-2 px-3 bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                                                                >
                                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                                    <span>Delete</span>
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    <div className="rounded-2xl overflow-hidden border border-gray-100 shadow-sm">
                                        <PaginationBar
                                            currentPage={currentPage}
                                            pageSize={pageSize}
                                            totalItems={recordsWithBalance.length}
                                            onPageChange={setCurrentPage}
                                            onPageSizeChange={(newSize) => {
                                                setPageSize(newSize);
                                                setCurrentPage(1);
                                            }}
                                            pageSizeOptions={['all', 15, 30, 50, 100]}
                                            itemName="transactions"
                                            showScrollNav={false}
                                        />
                                    </div>
                                    </>
                                )}
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* PRINTABLE VOUCHER MODAL */}
            {selectedVoucher && (
                <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-gray-200 overflow-hidden">
                        <div className="no-print px-6 py-3.5 bg-gray-50 border-b flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <FileTextIcon className="w-5 h-5 text-blue-600" />
                                <span className="font-bold text-gray-800 text-sm">Petty Cash Voucher Slip</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => window.print()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow-sm transition cursor-pointer"
                                >
                                    <PrinterIcon className="w-4 h-4" />
                                    <span>Print Voucher</span>
                                </button>
                                <button
                                    onClick={() => setSelectedVoucher(null)}
                                    className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-200 transition cursor-pointer"
                                >
                                    <XIcon className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        <div className="printable-voucher-content p-8 bg-white text-gray-900 space-y-6">
                            <div className="text-center border-b-2 border-gray-800 pb-4">
                                <h1 className="text-2xl font-black tracking-wide text-gray-900 uppercase">ANI ENTERPRISE</h1>
                                <p className="text-xs text-gray-600 font-medium">Head Office: Dhaka, Bangladesh</p>
                                <div className="inline-block mt-2 px-3 py-1 bg-gray-900 text-white font-bold text-xs uppercase tracking-widest rounded">
                                    {selectedVoucher.type === 'inflow'
                                        ? `${(selectedVoucher.sourceModule || 'PETTY CASH').toUpperCase()} — RECEIPT / INFLOW VOUCHER`
                                        : selectedVoucher.type === 'transfer'
                                            ? 'BANK FUND TRANSFER VOUCHER'
                                            : `${(selectedVoucher.sourceModule || 'PETTY CASH').toUpperCase()} — PAYMENT VOUCHER`}
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4 text-xs">
                                <div>
                                    <span className="text-gray-500 font-medium block">Voucher / Ref No:</span>
                                    <span className="font-mono font-bold text-sm text-gray-900">{selectedVoucher.voucherNo || '—'}</span>
                                </div>
                                <div className="text-right">
                                    <span className="text-gray-500 font-medium block">Date:</span>
                                    <span className="font-bold text-sm text-gray-900">{formatDate(selectedVoucher.date) || selectedVoucher.date}</span>
                                </div>
                                <div>
                                    <span className="text-gray-500 font-medium block">
                                        {selectedVoucher.type === 'inflow'
                                            ? 'Received From:'
                                            : selectedVoucher.type === 'transfer'
                                                ? 'Transfer Route:'
                                                : 'Paid To:'}
                                    </span>
                                    <span className="font-bold text-sm text-gray-900">{selectedVoucher.partyName || '—'}</span>
                                </div>
                                <div className="text-right">
                                    <span className="text-gray-500 font-medium block">Category / Source:</span>
                                    <span className="font-semibold text-gray-800">
                                        {selectedVoucher.category || '—'}
                                        {selectedVoucher.sourceModule && selectedVoucher.sourceModule !== selectedVoucher.category ? ` (${selectedVoucher.sourceModule})` : ''}
                                    </span>
                                </div>
                            </div>

                            <div className="border border-gray-300 rounded overflow-hidden">
                                <table className="w-full text-xs">
                                    <thead className="bg-gray-100 border-b border-gray-300">
                                        <tr>
                                            <th className="py-2 px-3 text-left font-bold text-gray-700">Particulars / Description</th>
                                            <th className="py-2 px-3 text-right font-bold text-gray-700 w-32">Amount (BDT)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <td className="py-4 px-3 align-top">
                                                <p className="font-medium text-gray-900">{selectedVoucher.particulars || 'Petty cash disbursement'}</p>
                                                {selectedVoucher.refNo && (
                                                    <p className="text-gray-500 mt-1">Ref / Bill No: {selectedVoucher.refNo}</p>
                                                )}
                                                {selectedVoucher.paymentMode && (
                                                    <p className="text-gray-500">Payment Mode: {selectedVoucher.paymentMode}</p>
                                                )}
                                                {selectedVoucher.bankName && (
                                                    <p className="text-gray-500">
                                                        Bank: {selectedVoucher.bankName}
                                                        {selectedVoucher.branch ? ` • Branch: ${selectedVoucher.branch}` : ''}
                                                        {selectedVoucher.accountNo ? ` • A/C: ${selectedVoucher.accountNo}` : ''}
                                                        {selectedVoucher.accountName ? ` (${selectedVoucher.accountName})` : ''}
                                                    </p>
                                                )}
                                            </td>
                                            <td className="py-4 px-3 text-right font-mono font-bold text-base align-top">
                                                ৳ {Number(selectedVoucher.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </td>
                                        </tr>
                                        <tr className="bg-gray-50 border-t border-gray-300 font-bold">
                                            <td className="py-2.5 px-3 text-right">TOTAL AMOUNT:</td>
                                            <td className="py-2.5 px-3 text-right font-mono text-base text-gray-900">
                                                ৳ {Number(selectedVoucher.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>

                            <div className="bg-gray-50 p-3 rounded border border-gray-200 text-xs">
                                <span className="font-bold text-gray-700">In Words: </span>
                                <span className="font-semibold text-gray-900 italic">
                                    {numberToWords(selectedVoucher.amount)}
                                </span>
                            </div>

                            <div className="pt-12 grid grid-cols-4 gap-4 text-center text-[10px] text-gray-600">
                                <div>
                                    <div className="border-t border-gray-400 pt-1 font-bold text-gray-800">
                                        {selectedVoucher.entryBy || 'Prepared By'}
                                    </div>
                                    <span>Prepared By</span>
                                </div>
                                <div>
                                    <div className="border-t border-gray-400 pt-1 font-bold text-gray-800">
                                        Accounts Officer
                                    </div>
                                    <span>Checked By</span>
                                </div>
                                <div>
                                    <div className="border-t border-gray-400 pt-1 font-bold text-gray-800">
                                        Managing Director
                                    </div>
                                    <span>Approved By</span>
                                </div>
                                <div>
                                    <div className="border-t border-gray-400 pt-1 font-bold text-gray-800">
                                        {selectedVoucher.partyName || "Receiver's Sign"}
                                    </div>
                                    <span>Received By</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Report Format Modal (PDF / Excel) */}
            <ReportFormatModal
                isOpen={showReportFormatModal}
                onClose={() => setShowReportFormatModal(false)}
                title={reportMode === 'short' ? 'Patty Cash Short Report' : 'Patty Cash Details Report'}
                subtitle={reportMode === 'short' ? 'Deposits first, then expenses summary (PDF / Excel)' : 'Choose format to download the detailed transactions report'}
                onExportPdf={handleExportPdf}
                onExportExcel={handleExportExcel}
            />
        </div>
    );
};

export default PattyCash;
