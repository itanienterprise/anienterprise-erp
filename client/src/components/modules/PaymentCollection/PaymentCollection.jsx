import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { SearchIcon, FunnelIcon, DollarSignIcon, EyeIcon, PlusIcon, XIcon, ChevronDownIcon, ChevronUpIcon, TrashIcon, EditIcon, UserIcon, BarChartIcon, CalendarIcon, CheckIcon, FileTextIcon } from '../../Icons';
import { API_BASE_URL, formatDate, SortIcon, compareTransactions, computeCustomerBalance, computeAllCustomerBalances, buildCustomerBalanceIndex } from '../../../utils/helpers';
import { generateMoneyReceiptPDF } from '../../../utils/pdfGenerator';
import { decryptData, encryptData } from '../../../utils/encryption';
import { hasPermission } from '../../../utils/permissionHelper';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar from '../../shared/PaginationBar';
import axios, { api } from '../../../utils/api';
import PaymentCollectionReport from './PaymentCollectionReport';
import './PaymentCollection.css';
import { formatFirstName } from '../IPManagement/IPManagement';
import { trackUserAction } from '../../../utils/activityTracker';
import { queryClient } from '../../../utils/queryClient';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';

const PaymentCollection = ({
    addNotification,
    currentUser: propCurrentUser,
    refreshPendingIndicators,
    highlightId,
    isRequestedNotif,
    salesRecords: propSalesRecords = [],
    returnsList: propReturnsList = [],
    fetchSalesGlobal
}) => {
    const [payments, setPayments] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('payment_collection_page_size');
        return saved ? Number(saved) : 15;
    });
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        localStorage.setItem('payment_collection_page_size', pageSize);
    }, [pageSize]);
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });
    const recentStatusUpdatesRef = useRef(new Map());
    const customerUpdateQueueRef = useRef(new Map());
    const [currentUser] = useState(() => {
        if (propCurrentUser) return propCurrentUser;
        try {
            const saved = localStorage.getItem('currentUser');
            return saved ? JSON.parse(saved) : null;
        } catch {
            return null;
        }
    });

    const canAdd = hasPermission(currentUser, 'paymentCollection', 'add');
    const canEdit = hasPermission(currentUser, 'paymentCollection', 'edit');
    const canDelete = hasPermission(currentUser, 'paymentCollection', 'delete');
    const canManage = canEdit || canDelete;
    const isAdmin = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin';
    const isDataEntry = (currentUser?.role || '').toLowerCase() === 'data entry';
    const canApprove = hasPermission(currentUser, 'paymentCollection', 'special') || hasPermission(currentUser, 'paymentCollection', 'approve') || isAdmin;
    const canApproveEditRequest = hasPermission(currentUser, 'paymentCollection', 'approveEditRequest') || isAdmin;
    const canViewEditRequest = hasPermission(currentUser, 'paymentCollection', 'editRequest') || hasPermission(currentUser, 'paymentCollection', 'approveEditRequest') || canApprove;
    const canApproveFirst = hasPermission(currentUser, 'paymentCollection', 'firstApprove');
    const canApproveSecond = hasPermission(currentUser, 'paymentCollection', 'secondApprove');
    const canViewPaymentRequest = hasPermission(currentUser, 'paymentCollection', 'paymentRequest') || hasPermission(currentUser, 'paymentCollection', 'paymentApprovalRequest') || canApprove || canApproveFirst || canApproveSecond;
    const canShowEntryBy = isAdmin || (currentUser?.role || '').toLowerCase() === 'incharge' || hasPermission(currentUser, 'paymentCollection', 'showEntryBy');
    const isIncharge = (currentUser?.role || '').toLowerCase() === 'incharge';
    const isHeadOfSales = (currentUser?.role || '').toLowerCase() === 'head of sales';
    const isSalesManager = (currentUser?.role || '').toLowerCase() === 'sales manager';
    const userModulePerms = currentUser?.permissions?.paymentCollection;
    const hasSecondApprovePerm = (userModulePerms && userModulePerms.secondApprove === true) || canApproveSecond;
    const hasFirstApprovePerm = (userModulePerms && userModulePerms.firstApprove === true) || canApproveFirst || isSalesManager;
    const hasFullApprovePerm = isAdmin || isIncharge || isHeadOfSales || canApprove || hasSecondApprovePerm;

    const showRequestedApprovalButtons = (group) => {
        if (!group) return false;
        if (isAdmin) return true;

        // Only Admin can approve self entry; non-admin users cannot approve their own entry
        const item = group.items?.[0] || group;
        const entryBy = String(item.entryBy || group.entryBy || '').toLowerCase().trim();
        const entryByName = String(item.entryByName || group.entryByName || '').toLowerCase().trim();
        const myIdentifiers = [
            currentUser?.username,
            currentUser?.employeeId,
            currentUser?.id,
            currentUser?.name,
            currentUser?.nameEn
        ].filter(Boolean).map(s => String(s).toLowerCase().trim());

        const isSelfEntry = myIdentifiers.includes(entryBy) || myIdentifiers.includes(entryByName);
        if (isSelfEntry) return false;

        const entryRole = (group.items?.[0]?.entryByRole || item.entryByRole || group.entryByRole || '').toLowerCase();
        const smApproved = group.items?.[0]?.smApproved === true || item.smApproved === true || group.smApproved === true;
        const currentUserRole = (currentUser?.role || '').toLowerCase();

        const isCreatorAccountsOrDataEntry = entryRole === 'accounts manager' || entryRole === 'account manager' || entryRole === 'data entry';
        const isCreatorSalesManager = entryRole === 'sales manager';

        if (smApproved) {
            // Check if current user is the one who did 1st approval
            const smApprovedBy = String(item.smApprovedBy || group.items?.[0]?.smApprovedBy || group.smApprovedBy || '').toLowerCase().trim();
            const smApprovedByName = String(item.smApprovedByName || group.items?.[0]?.smApprovedByName || group.smApprovedByName || '').toLowerCase().trim();
            const isFirstApprover = (smApprovedBy || smApprovedByName) &&
                (myIdentifiers.includes(smApprovedBy) || myIdentifiers.includes(smApprovedByName));

            if (isFirstApprover) return false;

            // Stage 2: 2nd / Final Approval
            if (userModulePerms && typeof userModulePerms.secondApprove === 'boolean') {
                return userModulePerms.secondApprove === true;
            }
            if (currentUserRole === 'sales manager') return false;
            return currentUserRole === 'incharge' || currentUserRole === 'head of sales' || currentUserRole === 'accounts manager' || currentUserRole === 'account manager' || hasSecondApprovePerm || canApprove;
        }

        // Stage 1: 1st Approval Step (smApproved is false)
        // If current user is pure 2nd approver without 1st approve permission, they cannot approve stage 1
        if (userModulePerms && typeof userModulePerms.firstApprove === 'boolean') {
            return userModulePerms.firstApprove === true;
        }
        if (currentUserRole === 'sales manager') return true;
        if (canApproveFirst) return true;
        if (currentUserRole === 'incharge' || currentUserRole === 'head of sales') return true;
        if (hasSecondApprovePerm && !hasFirstApprovePerm) return false;
        return canApprove;
    };

    const canUserActOnGroup = (group) => {
        if (!group) return false;
        const status = (group.status || '').toLowerCase();
        const isReq = status === 'requested';
        const isEditReq = (group.isEdited === true || group.isEdited === 'true') && !isReq;

        if (isReq) {
            return !!showRequestedApprovalButtons(group);
        }
        if (isEditReq) {
            return !!(canApproveEditRequest || canApprove);
        }
        return false;
    };

    // Creator can edit their own entry while it's still pending approval (before 1st SM approval)
    const canEditBeforeApproval = (group) => {
        const item = group.items?.[0] || group;
        const status = (item.status || group.status || '').toLowerCase();
        const smApproved = item.smApproved === true;
        if (status !== 'requested' || smApproved) return false;

        const entryBy = String(item.entryBy || '').toLowerCase().trim();
        const entryByName = String(item.entryByName || '').toLowerCase().trim();

        const myIdentifiers = [
            currentUser?.username,
            currentUser?.employeeId,
            currentUser?.id,
            currentUser?.name,
            currentUser?.nameEn
        ].filter(Boolean).map(s => String(s).toLowerCase().trim());

        return (myIdentifiers.includes(entryBy) || myIdentifiers.includes(entryByName));
    };
    const getStatusBadgeText = (group) => {
        if (!group) return '';
        if (group.isEdited === true) return 'Edit Requested';
        if (group.status === 'Requested') {
            const smApproved = group.items?.[0]?.smApproved === true || group.smApproved === true;
            return smApproved ? 'Pending 2nd Approval' : 'Pending 1st Approval';
        }
        return group.status || 'Accepted';
    };

    // Requested & Edit Request Toggle Filters
    const [isRequestedOnly, setIsRequestedOnly] = useState(() => !!isRequestedNotif);
    const isRequestedOnlyRef = useRef(!!isRequestedNotif);
    useEffect(() => { isRequestedOnlyRef.current = isRequestedOnly; }, [isRequestedOnly]);
    const [isEditRequestedOnly, setIsEditRequestedOnly] = useState(false);
    const isEditRequestedOnlyRef = useRef(false);
    useEffect(() => { isEditRequestedOnlyRef.current = isEditRequestedOnly; }, [isEditRequestedOnly]);

    // Selection & Bulk Actions
    const [selectedItems, setSelectedItems] = useState(new Set());
    const [confirmModalConfig, setConfirmModalConfig] = useState(null);

    const longPressTimerRef = useRef(null);
    const isLongPressRef = useRef(false);
    const rowRefs = useRef({});

    // Switch Requested / Edit Requested tab when highlightId arrives
    useEffect(() => {
        if (!highlightId) return;

        setShowAddModal(false);

        const cleanH = String(highlightId).toLowerCase().trim();
        const targetItem = payments.find(p =>
            (p.receiptNo && String(p.receiptNo).toLowerCase().trim() === cleanH) ||
            String(p._id) === cleanH ||
            String(p.id) === cleanH
        );
        if (targetItem) {
            const isReq = (targetItem.status || '').toLowerCase() === 'requested';
            const isEditReq = (targetItem.isEdited === true || targetItem.isEdited === 'true') && !isReq;
            if (isReq) {
                setIsRequestedOnly(true);
                setIsEditRequestedOnly(false);
            } else if (isEditReq) {
                setIsEditRequestedOnly(true);
                setIsRequestedOnly(false);
            } else {
                setIsRequestedOnly(false);
                setIsEditRequestedOnly(false);
            }
        } else if (isRequestedNotif) {
            setIsRequestedOnly(true);
            setIsEditRequestedOnly(false);
        }
    }, [highlightId, payments, isRequestedNotif]);

    const handleLongPressStart = (groupOrKey) => {
        const targetGroup = typeof groupOrKey === 'object' && groupOrKey !== null
            ? groupOrKey
            : displayedGroups.find(g => g.key === groupOrKey);
        if (!targetGroup || !canUserActOnGroup(targetGroup)) return;
        const groupKey = targetGroup.key;

        isLongPressRef.current = false;
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            isLongPressRef.current = true;
            setSelectedItems(prev => {
                const next = new Set(prev);
                if (next.has(groupKey)) {
                    next.delete(groupKey);
                } else {
                    next.add(groupKey);
                }
                return next;
            });
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
                try { navigator.vibrate(50); } catch (e) { }
            }
        }, 500);
    };

    const handleLongPressEnd = () => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    const requestedCount = useMemo(() => {
        const unique = new Set(payments.filter(p => (p.status || '').toLowerCase() === 'requested').map(p => p.id || p.receiptNo));
        return unique.size;
    }, [payments]);

    const editRequestedCount = useMemo(() => {
        const unique = new Set(payments.filter(p => (p.isEdited === true || p.isEdited === 'true') && (p.status || '').toLowerCase() !== 'requested').map(p => p.id || p.receiptNo));
        return unique.size;
    }, [payments]);

    useEffect(() => {
        if (isRequestedNotif) {
            setSearchQuery('');
            if (requestedCount === 0 && editRequestedCount > 0) {
                setIsEditRequestedOnly(true);
                isEditRequestedOnlyRef.current = true;
                setIsRequestedOnly(false);
                isRequestedOnlyRef.current = false;
            } else {
                setIsRequestedOnly(true);
                isRequestedOnlyRef.current = true;
                setIsEditRequestedOnly(false);
                isEditRequestedOnlyRef.current = false;
            }
        }
    }, [isRequestedNotif, requestedCount, editRequestedCount]);

    // Edit States
    const [isEditMode, setIsEditMode] = useState(false);
    const [editingPayment, setEditingPayment] = useState(null);

    // Filter and Report States
    const [showFilterPanel, setShowFilterPanel] = useState(false);
    const [showReport, setShowReport] = useState(false);

    const initialFilterState = {
        startDate: '',
        endDate: '',
        method: '',
        bankName: '',
        branch: '',
        customer: '',
        quickRange: 'monthly',
        selectedMonth: new Date().getMonth() + 1,
        selectedYear: new Date().getFullYear()
    };
    const [filters, setFilters] = useState(initialFilterState);
    const [filterDropdownOpen, setFilterDropdownOpen] = useState(null);
    const [filterSearchInputs, setFilterSearchInputs] = useState({ bankName: '', branch: '', method: '', customer: '' });

    useEffect(() => {
        setSelectedItems(new Set());
        setCurrentPage(1);
    }, [isRequestedOnly, isEditRequestedOnly, searchQuery, filters]);

    const filterPanelRef = useRef(null);
    const filterButtonRef = useRef(null);

    // New States
    const [showAddModal, setShowAddModal] = useState(false);
    const [expandedMobileCards, setExpandedMobileCards] = useState(null);
    const [rawCustomers, setRawCustomers] = useState([]);
    const [purchasesList, setPurchasesList] = useState([]);
    const [stockList, setStockList] = useState([]);
    const [purchaseReceivesList, setPurchaseReceivesList] = useState([]);
    const [salesRecords, setSalesRecords] = useState([]);
    const [returnsList, setReturnsList] = useState(propReturnsList);

    const effectiveSalesRecords = useMemo(() => {
        if (propSalesRecords && propSalesRecords.length > 0) return propSalesRecords;
        if (salesRecords && salesRecords.length > 0) return salesRecords;
        const cached = queryClient.getQueryData(['sales']);
        return Array.isArray(cached) ? cached : [];
    }, [propSalesRecords, salesRecords]);

    const effectiveReturnsList = useMemo(() => {
        if (propReturnsList && propReturnsList.length > 0) return propReturnsList;
        if (returnsList && returnsList.length > 0) return returnsList;
        const cached = queryClient.getQueryData(['returns']);
        return Array.isArray(cached) ? cached : [];
    }, [propReturnsList, returnsList]);

    useEffect(() => {
        if (propReturnsList && propReturnsList.length > 0) {
            setReturnsList(propReturnsList);
        }
    }, [propReturnsList]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [collapsedRows, setCollapsedRows] = useState(new Set());

    const toggleRowExpansion = (groupKey) => {
        const newCollapsed = new Set(collapsedRows);
        if (newCollapsed.has(groupKey)) {
            newCollapsed.delete(groupKey);
        } else {
            newCollapsed.add(groupKey);
        }
        setCollapsedRows(newCollapsed);
    };
    const [submitStatus, setSubmitStatus] = useState(null);
    const [activeDropdown, setActiveDropdown] = useState(null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [paymentToDelete, setPaymentToDelete] = useState(null);
    const [customerSearchQuery, setCustomerSearchQuery] = useState('');
    const [banks, setBanks] = useState([]);
    const [bankSearchQuery, setBankSearchQuery] = useState('');
    const customerDropdownRef = useRef(null);
    const methodDropdownRef = useRef(null);
    const statusDropdownRef = useRef(null);
    const bankDropdownRef = useRef(null);
    const branchDropdownRef = useRef(null);

    const [newPayment, setNewPayment] = useState({
        customerId: '',
        date: new Date().toISOString().split('T')[0],
        items: [{
            id: Date.now().toString(),
            method: 'Cash',
            bankName: '',
            accountNo: '',
            branch: '',
            receiveBy: '',
            place: '',
            amount: ''
        }],
        status: 'Completed',
        reference: '',
        discount: ''
    });

    const [employeesMap, setEmployeesMap] = useState({});

    useEffect(() => {
        fetchPayments();
        fetchBanks();
        fetchEmployees();

        const socket = getSocket();
        let debounceTimer = null;
        const debouncedFetch = () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                fetchPayments(true);
            }, 80);
        };

        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || ['customers', 'customer', 'payment-collection', 'paymentcollection', 'payments', 'pay-to-customer', 'paytocustomer', 'sales', 'banks', 'all'].includes(mod)) {
                if (data?.action === 'update' && data?.payload?.customer) {
                    const updatedCust = data.payload.customer;
                    setRawCustomers(prev => (prev || []).map(c => c._id === updatedCust._id ? updatedCust : c));
                    queryClient.setQueryData(['customers'], (old = []) =>
                        Array.isArray(old) ? old.map(c => c._id === updatedCust._id ? updatedCust : c) : [updatedCust]
                    );
                }
                debouncedFetch();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            fetchPayments(true);
        }, 30000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            if (debounceTimer) clearTimeout(debounceTimer);
            clearInterval(pollTimer);
        };
    }, []);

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
                        try { d = { ...decryptData(emp.data), _id: emp._id }; } catch (e) { }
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
                if (!rawFName && d.nameEn) {
                    const parts = d.nameEn.trim().split(/\s+/);
                    if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(parts[0].toLowerCase()) && parts.length > 1) {
                        rawFName = `${parts[0]} ${parts[1]}`;
                    } else {
                        rawFName = parts[0];
                    }
                }
                if (!rawFName && d.fullName) {
                    const parts = d.fullName.trim().split(/\s+/);
                    if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(parts[0].toLowerCase()) && parts.length > 1) {
                        rawFName = `${parts[0]} ${parts[1]}`;
                    } else {
                        rawFName = parts[0];
                    }
                }
                if (!rawFName && d.username) {
                    rawFName = d.username.trim();
                }

                const fName = formatFirstName(rawFName || rawFullName);
                if (!fName) return;

                if (d.employeeId) {
                    map[d.employeeId.toLowerCase().trim()] = fName;
                    map[d.employeeId] = fName;
                }
                if (d.username) {
                    map[d.username.toLowerCase().trim()] = fName;
                    map[d.username] = fName;
                }
                if (d._id) {
                    map[String(d._id).toLowerCase()] = fName;
                    map[String(d._id)] = fName;
                }
                if (d.id) {
                    map[String(d.id).toLowerCase()] = fName;
                    map[String(d.id)] = fName;
                }
                if (d.name) {
                    const fullNameLower = d.name.toLowerCase().trim();
                    map[fullNameLower] = fName;
                    map[d.name.trim()] = fName;
                    const firstPart = fullNameLower.split(/\s+/)[0];
                    if (firstPart) map[firstPart] = fName;
                }
                if (d.nameEn) {
                    const fullNameEnLower = d.nameEn.toLowerCase().trim();
                    map[fullNameEnLower] = fName;
                    map[d.nameEn.trim()] = fName;
                    const firstPartEn = fullNameEnLower.split(/\s+/)[0];
                    if (firstPartEn) map[firstPartEn] = fName;
                }
            });

            // Map 'admin' and 'administrator' to admin employee's first name / Administrator
            const adminEmp = rawData.find(e => {
                let d = e;
                if (e && e.data) {
                    if (typeof e.data === 'string') {
                        try { d = { ...decryptData(e.data), _id: e._id }; } catch { /* ignore */ }
                    } else if (typeof e.data === 'object') {
                        d = { ...e.data, _id: e._id };
                    }
                }
                const r = (d.role || '').toLowerCase();
                const eid = (d.employeeId || '').toLowerCase();
                return r === 'admin' || eid === 'a-1001';
            });
            let adminFirstName = 'Anil';
            if (adminEmp) {
                let d = adminEmp;
                if (adminEmp && adminEmp.data) {
                    if (typeof adminEmp.data === 'string') {
                        try { d = { ...decryptData(adminEmp.data), _id: adminEmp._id }; } catch { /* ignore */ }
                    } else if (typeof adminEmp.data === 'object') {
                        d = { ...adminEmp.data, _id: adminEmp._id };
                    }
                }
                const resolvedAdmin = formatFirstName((d.firstName || '').trim() || (d.name || '').trim().split(/\s+/)[0]);
                if (resolvedAdmin) adminFirstName = resolvedAdmin;
            }
            map['admin'] = 'Administrator';
            map['administrator'] = 'Administrator';
            map['a-1001'] = adminFirstName;

            setEmployeesMap(map);
        } catch (error) {
            console.error('Error fetching employees map in PaymentCollection:', error);
        }
    };

    const getFirstNameFromIdentifier = (identifier) => {
        if (!identifier || identifier === '-' || identifier === '—') return '';
        const rawStr = String(identifier).trim();
        const key = rawStr.toLowerCase();
        if (key === 'admin' || key === 'administrator') {
            return 'Administrator';
        }
        if (employeesMap[key]) {
            return employeesMap[key];
        }
        if (employeesMap[rawStr]) {
            return employeesMap[rawStr];
        }
        const parts = rawStr.split(/\s+/);
        if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(parts[0].toLowerCase()) && parts.length > 1) {
            const prefixKey = `${parts[0]} ${parts[1]}`.toLowerCase();
            if (employeesMap[prefixKey]) return employeesMap[prefixKey];
        }
        const firstWord = parts[0];
        if (employeesMap[firstWord.toLowerCase()]) {
            return employeesMap[firstWord.toLowerCase()];
        }
        if (key === 'a-1001') {
            return 'Anil';
        }
        if (/^[EA]-\d+$/i.test(rawStr)) {
            return rawStr;
        }
        let candidate = firstWord;
        if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(firstWord.toLowerCase()) && parts.length > 1) {
            candidate = `${parts[0]} ${parts[1]}`;
        }
        return formatFirstName(candidate || rawStr);
    };

    const getEntryByName = (entryByCode, entryByName) => {
        const candidate = entryByName || entryByCode;
        if (!candidate || candidate === '-' || candidate === '—') return '—';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const getEditedByName = (editedByCode, editedByName) => {
        const candidate = editedByName || editedByCode;
        if (!candidate || candidate === '-' || candidate === '—') return '';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const fetchBanks = async () => {
        try {
            const rawData = await queryClient.fetchQuery({
                queryKey: ['banks'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/banks`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            // Handle backwards compatibility for single-branch records
            const decryptedBanks = rawData.map(bank => {
                const rawBranches = Array.isArray(bank.branches) && bank.branches.length > 0
                    ? bank.branches
                    : [{
                        branch: bank.branch,
                        accountName: bank.accountName,
                        accountNo: bank.accountNo
                    }];
                const normalizedBranches = rawBranches
                    .filter(br => br && ((br.branch || '').trim() || (br.accountNo || bank.accountNo || '').trim()))
                    .map(br => ({
                        branch: (br.branch || '').trim(),
                        accountName: (br.accountName || bank.accountName || '').trim(),
                        accountNo: (br.accountNo || bank.accountNo || '').trim()
                    }));
                return { ...bank, branches: normalizedBranches };
            });
            const filteredBanks = decryptedBanks.filter(bank => !bank.isIndian);

            const bankMap = new Map();
            filteredBanks.forEach(b => {
                const name = (b.bankName || '').trim();
                if (!name) return;
                const key = name.toLowerCase();
                if (!bankMap.has(key)) {
                    bankMap.set(key, {
                        ...b,
                        bankName: name,
                        branches: []
                    });
                }
                const existing = bankMap.get(key);
                (b.branches || []).forEach(br => {
                    const brKey = `${(br.branch || '').toLowerCase()}|${(br.accountNo || '').toLowerCase()}|${(br.accountName || '').toLowerCase()}`;
                    const alreadyExists = existing.branches.some(e =>
                        `${(e.branch || '').toLowerCase()}|${(e.accountNo || '').toLowerCase()}|${(e.accountName || '').toLowerCase()}` === brKey
                    );
                    if (!alreadyExists) {
                        existing.branches.push(br);
                    }
                });
            });

            setBanks(Array.from(bankMap.values()));
        } catch (error) {
            console.error('Error fetching banks:', error);
        }
    };

    // Click outside listener for dropdowns
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (event.target && !document.body.contains(event.target)) {
                return;
            }
            if (!activeDropdown) return;

            // Handle static dropdowns (customer)
            if (activeDropdown === 'customer' && customerDropdownRef.current && !customerDropdownRef.current.contains(event.target)) {
                setActiveDropdown(null);
                return;
            }

            // Handle dynamic item dropdowns (method, bank, branch, status)
            const dropdownElement = document.querySelector(`[data-dropdown-id="${activeDropdown}"]`);
            if (dropdownElement && !dropdownElement.contains(event.target)) {
                setActiveDropdown(null);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown]);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (event.target && !document.body.contains(event.target)) {
                return;
            }
            if (showFilterPanel && filterPanelRef.current && filterButtonRef.current) {
                if (!filterPanelRef.current.contains(event.target) && !filterButtonRef.current.contains(event.target)) {
                    // Check if click was inside a dropdown
                    const isDropdownClick = event.target.closest('[data-filter-dropdown]');
                    if (!isDropdownClick) {
                        setShowFilterPanel(false);
                        setFilterDropdownOpen(null);
                    }
                }
            }
        };

        const handleEscape = (event) => {
            if (event.key === 'Escape') {
                setShowFilterPanel(false);
                setFilterDropdownOpen(null);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [showFilterPanel]);

    const handleFilterChange = (key, value) => {
        setFilters(prev => {
            const next = { ...prev, [key]: value };
            if (key === 'startDate' || key === 'endDate') {
                next.quickRange = 'custom';
            }
            return next;
        });
        setFilterDropdownOpen(null);
    };

    const resetFilters = () => {
        setFilters(initialFilterState);
        setFilterSearchInputs({ bankName: '', branch: '', method: '', customer: '' });
        setSearchQuery('');
    };

    useEffect(() => {
        setFilterSearchInputs({
            bankName: filters.bankName || '',
            branch: filters.branch || '',
            method: filters.method || '',
            customer: filters.customer || ''
        });
    }, [filters, showFilterPanel]);

    // Derived unique options for filters
    const uniqueMethods = ["Cash", "Bank Deposit", "Online Banking", "Mobile Banking", "Cheque"];
    const uniqueBanks = [...new Set(payments.map(p => p.bankName).filter(Boolean))].sort();
    const uniqueBranches = [...new Set(payments.map(p => p.branch).filter(Boolean))].sort();
    const uniqueCustomers = [...new Set(payments.map(p => p.companyName || p.customerName).filter(Boolean))].sort();

    const fetchPayments = async (silent = false) => {
        const cachedCust = queryClient.getQueryData(['customers']);
        if (!cachedCust && !silent) {
            setIsLoading(true);
        }
        try {
            const cacheBuster = `_t=${Date.now()}`;
            const fetchSalesPromise = typeof fetchSalesGlobal === 'function'
                ? fetchSalesGlobal()
                : (queryClient.getQueryData(['sales'])
                    ? Promise.resolve(queryClient.getQueryData(['sales']))
                    : queryClient.fetchQuery({
                        queryKey: ['sales'],
                        queryFn: () => api.get(`/api/sales?${cacheBuster}`).then(r => Array.isArray(r.data) ? r.data : (Array.isArray(r) ? r : [])).catch(() => [])
                    }));

            const [customersRes, purchasesData, stockData, purchaseReceivesData, salesData, returnsData] = await Promise.all([
                axios.get(`${API_BASE_URL}/api/customers?${cacheBuster}`).catch(err => {
                    console.error('Error fetching customers directly in PaymentCollection:', err);
                    return { data: queryClient.getQueryData(['customers']) || [] };
                }),
                queryClient.getQueryData(['purchases']) ? Promise.resolve(queryClient.getQueryData(['purchases'])) :
                    queryClient.fetchQuery({
                        queryKey: ['purchases'],
                        queryFn: () => api.get(`/api/purchases?${cacheBuster}`).catch(() => [])
                    }),
                queryClient.getQueryData(['stock']) ? Promise.resolve(queryClient.getQueryData(['stock'])) :
                    queryClient.fetchQuery({
                        queryKey: ['stock'],
                        queryFn: () => api.get(`/api/stock?${cacheBuster}`).catch(() => [])
                    }),
                queryClient.getQueryData(['purchase-receives']) ? Promise.resolve(queryClient.getQueryData(['purchase-receives'])) :
                    queryClient.fetchQuery({
                        queryKey: ['purchase-receives'],
                        queryFn: () => api.get(`/api/purchase-receives?${cacheBuster}`).catch(() => [])
                    }),
                fetchSalesPromise,
                queryClient.getQueryData(['returns']) ? Promise.resolve(queryClient.getQueryData(['returns'])) :
                    queryClient.fetchQuery({
                        queryKey: ['returns'],
                        queryFn: () => api.get(`/api/returns?${cacheBuster}`).catch(() => [])
                    })
            ]);

            const rawData = Array.isArray(customersRes?.data) ? customersRes.data : [];
            queryClient.setQueryData(['customers'], rawData);
            const purData = Array.isArray(purchasesData) ? purchasesData : [];
            const stkData = Array.isArray(stockData) ? stockData : [];
            const prData = Array.isArray(purchaseReceivesData) ? purchaseReceivesData : [];
            const slsData = Array.isArray(salesData) ? salesData : [];
            const retData = Array.isArray(returnsData) ? returnsData : [];
            const allPayments = [];
            const customersList = [];
            const now = Date.now();

            rawData.forEach(customer => {
                customersList.push(customer);

                const customerHistory = customer.paymentHistory || [];
                customerHistory.forEach(payment => {
                    const pId = String(payment.id || '').trim();
                    const pReceipt = String(payment.receiptNo || '').trim().toUpperCase();
                    const recent = (pId && recentStatusUpdatesRef.current.get(pId)) || (pReceipt && recentStatusUpdatesRef.current.get(pReceipt));

                    let pStatus = payment.status;
                    let pIsEdited = payment.isEdited;
                    let pSmApproved = payment.smApproved;
                    let pSmApprovedBy = payment.smApprovedBy;
                    let pSmApprovedByName = payment.smApprovedByName;
                    let pApprovedBy = payment.approvedBy;
                    let pApprovedByName = payment.approvedByName;
                    if (recent && (now - recent.time < 30000)) {
                        pStatus = recent.status;
                        pIsEdited = recent.isEdited;
                        if (recent.smApproved !== undefined) pSmApproved = recent.smApproved;
                        if (recent.smApprovedBy !== undefined) pSmApprovedBy = recent.smApprovedBy;
                        if (recent.smApprovedByName !== undefined) pSmApprovedByName = recent.smApprovedByName;
                        if (recent.approvedBy !== undefined) pApprovedBy = recent.approvedBy;
                        if (recent.approvedByName !== undefined) pApprovedByName = recent.approvedByName;
                    }

                    allPayments.push({
                        ...payment,
                        status: pStatus,
                        isEdited: pIsEdited,
                        smApproved: pSmApproved,
                        smApprovedBy: pSmApprovedBy,
                        smApprovedByName: pSmApprovedByName,
                        approvedBy: pApprovedBy,
                        approvedByName: pApprovedByName,
                        customerId: customer._id,
                        customerName: customer.customerName,
                        companyName: customer.companyName,
                        customerType: customer.customerType || 'General Customer',
                        partyType: customer.customerType || 'General Customer',
                        customerAddress: customer.location || '',
                        readableCustomerId: customer.customerId
                    });
                });
            });

            setPayments(allPayments);
            setRawCustomers(customersList);
            setPurchasesList(purData);
            setStockList(stkData);
            setPurchaseReceivesList(prData);
            setSalesRecords(slsData);
            setReturnsList(retData);
            refreshPendingIndicators?.();
        } catch (error) {
            console.error('Error fetching payments:', error);
        } finally {
            setIsLoading(false);
        }
    };

    const customerBalanceIndex = useMemo(() => {
        return buildCustomerBalanceIndex(effectiveSalesRecords, purchasesList, purchaseReceivesList);
    }, [effectiveSalesRecords, purchasesList, purchaseReceivesList]);

    const customerBalanceMap = useMemo(() => {
        return computeAllCustomerBalances(rawCustomers, {
            salesRecords: effectiveSalesRecords,
            purchasesList,
            purchaseReceivesList,
            stockList,
            returnsList: effectiveReturnsList,
            index: customerBalanceIndex
        });
    }, [rawCustomers, effectiveSalesRecords, purchasesList, purchaseReceivesList, stockList, effectiveReturnsList, customerBalanceIndex]);

    const getCustomerFinalBalance = useCallback((c, upToDate = null) => {
        if (!c) return 0;
        if (!upToDate) {
            const id = (c._id || c.customerId || '').toString();
            if (id && customerBalanceMap.has(id)) {
                return customerBalanceMap.get(id);
            }
        }
        return computeCustomerBalance(c, {
            salesRecords: effectiveSalesRecords,
            purchasesList,
            purchaseReceivesList,
            stockList,
            asOfDate: upToDate,
            returnsList: effectiveReturnsList,
            index: customerBalanceIndex
        });
    }, [customerBalanceMap, effectiveSalesRecords, purchasesList, purchaseReceivesList, stockList, effectiveReturnsList, customerBalanceIndex]);

    const handleGenerateReceipt = (payment, customAmount = null, items = null) => {
        const customer = rawCustomers.find(c => String(c._id) === String(payment.customerId) || (c.customerId && c.customerId === payment.customerId));

        // Calculate historic balance
        const paidAmount = customAmount !== null ? customAmount : (parseFloat(payment.amount) || 0);

        // Build items array for the table
        const tableItems = items || [payment];
        const totalDiscount = tableItems.reduce((sum, item) => sum + (parseFloat(item.discount) || 0), 0) || (parseFloat(payment.discount) || 0);

        const balanceDue = customer ? Math.max(0, getCustomerFinalBalance(customer)) : 0;
        const previousBalance = balanceDue + paidAmount + totalDiscount;

        const receiptData = {
            ...payment,
            companyName: customer?.companyName || payment.companyName || '',
            customerName: customer?.customerName || payment.customerName || '',
            customerId: customer?.customerId || payment.customerId || '',
            amount: paidAmount,
            discount: totalDiscount,
            address: customer?.address || customer?.location || payment.address || '',
            phone: customer?.phone || payment.phone || '',
            previousBalance: payment.previousBalance !== undefined ? payment.previousBalance : previousBalance,
            balanceDue: payment.balanceDue !== undefined ? payment.balanceDue : balanceDue,
            items: tableItems
        };
        generateMoneyReceiptPDF(receiptData);
    };

    const addPaymentItem = () => {
        setNewPayment(prev => ({
            ...prev,
            items: [
                ...prev.items,
                {
                    id: Date.now().toString(),
                    method: 'Cash',
                    bankName: '',
                    accountNo: '',
                    branch: '',
                    receiveBy: '',
                    place: '',
                    amount: ''
                }
            ]
        }));
    };

    const removePaymentItem = (id) => {
        if (newPayment.items.length <= 1) return;
        setNewPayment(prev => ({
            ...prev,
            items: prev.items.filter(item => item.id !== id)
        }));
    };

    const updatePaymentItem = (id, updates) => {
        setNewPayment(prev => ({
            ...prev,
            items: prev.items.map(item => item.id === id ? { ...item, ...updates } : item)
        }));
    };

    const handleDeletePayment = (payment) => {
        if (!canDelete) {
            alert('Forbidden: You do not have permission to delete payment collections');
            return;
        }
        setPaymentToDelete(payment);
        setShowDeleteConfirm(true);
    };

    const confirmDelete = async () => {
        if (!paymentToDelete) return;

        setIsSubmitting(true);
        try {
            const custRes = await axios.get(`${API_BASE_URL}/api/customers/${paymentToDelete.customerId}`);
            const customer = custRes.data;
            const updatedHistory = (customer.paymentHistory || []).filter(p => p.id !== paymentToDelete.id && p.receiptNo !== paymentToDelete.receiptNo);
            const updatedCustomer = { ...customer, paymentHistory: updatedHistory };

            setPayments(prev => (prev || []).filter(p => p.id !== paymentToDelete.id && p.receiptNo !== paymentToDelete.receiptNo));
            setRawCustomers(prev => (prev || []).map(c => c._id === paymentToDelete.customerId ? updatedCustomer : c));
            queryClient.setQueryData(['customers'], (old = []) =>
                Array.isArray(old) ? old.map(c => c._id === paymentToDelete.customerId ? updatedCustomer : c) : [updatedCustomer]
            );

            setShowDeleteConfirm(false);
            setPaymentToDelete(null);
            setSubmitStatus(null);
            refreshPendingIndicators?.();

            await axios.put(`${API_BASE_URL}/api/customers/${paymentToDelete.customerId}`, updatedCustomer);

            queryClient.invalidateQueries({ queryKey: ['customers'] });
            queryClient.invalidateQueries({ queryKey: ['sales'] });
            queryClient.invalidateQueries({ queryKey: ['banks'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'customers', action: 'update', payload: { id: paymentToDelete.customerId, customer: updatedCustomer } }
            }));
            fetchPayments(true);
            refreshPendingIndicators?.();

            // Notification
            try {
                const now = new Date();
                const dateStr = now.toLocaleDateString('en-GB');
                const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const deleterName = currentUser?.name || currentUser?.username || 'An employee';
                const partyName = paymentToDelete?.companyName || paymentToDelete?.customerName || 'Customer';
                if (addNotification) await addNotification(
                    'Payment Collection Deleted',
                    `${dateStr} | ${timeStr} | ${deleterName} deleted payment (${paymentToDelete?.receiptNo}) from ${partyName}`,
                    ['admin', 'incharge', 'sales manager', 'head of sales', 'accounts manager', 'account manager', 'data entry', 'sales executive'],
                    [],
                    true,
                    'payment-collection-section'
                );
            } catch (notifErr) { console.error('Notification error:', notifErr); }
        } catch (error) {
            console.error('Error deleting payment:', error);
            setSubmitStatus('error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleStatusUpdate = async (paymentGroup, newStatus) => {
        const item = paymentGroup.items?.[0] || paymentGroup;
        const entryBy = String(item.entryBy || '').toLowerCase().trim();
        const entryByName = String(item.entryByName || '').toLowerCase().trim();
        const myIdentifiers = [
            currentUser?.username,
            currentUser?.employeeId,
            currentUser?.id,
            currentUser?.name,
            currentUser?.nameEn
        ].filter(Boolean).map(s => String(s).toLowerCase().trim());
        const isSelfEntry = myIdentifiers.includes(entryBy) || myIdentifiers.includes(entryByName);

        if (isSelfEntry && !isAdmin) {
            alert('Forbidden: Only Admin can approve or reject self-created entries.');
            return;
        }

        const smApproved = item.smApproved === true;
        const smApprovedBy = String(item.smApprovedBy || '').toLowerCase().trim();
        const smApprovedByName = String(item.smApprovedByName || '').toLowerCase().trim();
        const isFirstApprover = smApproved && (smApprovedBy || smApprovedByName) &&
            (myIdentifiers.includes(smApprovedBy) || myIdentifiers.includes(smApprovedByName));

        if (isFirstApprover && !isAdmin) {
            alert('Forbidden: You cannot perform 2nd approval on an entry you already approved for 1st approval.');
            return;
        }

        const groupItemIds = new Set((paymentGroup.items || []).map(i => String(i.id || '').trim()).filter(Boolean));
        if (item.id) groupItemIds.add(String(item.id).trim());
        const groupReceiptNo = (paymentGroup.receiptNo || item.receiptNo || '').toString().trim().toUpperCase();

        const isItemMatch = (p) => {
            if (!p) return false;
            const pId = String(p.id || '').trim();
            if (pId && groupItemIds.has(pId)) return true;
            const pReceipt = (p.receiptNo || '').toString().trim().toUpperCase();
            if (groupReceiptNo && pReceipt && pReceipt === groupReceiptNo) return true;
            return false;
        };

        const isSMApprovalStep = !smApproved && newStatus === 'Accepted';
        const statusToSet = newStatus === 'Rejected' ? 'Rejected' : (isSMApprovalStep ? item.status : 'Accepted');
        const nowMs = Date.now();
        const currentUsername = currentUser?.username || currentUser?.employeeId || currentUser?.id || 'admin';
        const currentName = currentUser?.name || currentUser?.username || 'Admin';

        groupItemIds.forEach(id => {
            recentStatusUpdatesRef.current.set(String(id), {
                status: statusToSet,
                smApproved: isSMApprovalStep ? true : smApproved,
                smApprovedBy: isSMApprovalStep ? currentUsername : (item.smApprovedBy || paymentGroup.smApprovedBy),
                smApprovedByName: isSMApprovalStep ? currentName : (item.smApprovedByName || paymentGroup.smApprovedByName),
                approvedBy: !isSMApprovalStep && newStatus === 'Accepted' ? currentUsername : item.approvedBy,
                approvedByName: !isSMApprovalStep && newStatus === 'Accepted' ? currentName : item.approvedByName,
                isEdited: false,
                time: nowMs
            });
        });
        if (groupReceiptNo) {
            recentStatusUpdatesRef.current.set(groupReceiptNo, {
                status: statusToSet,
                smApproved: isSMApprovalStep ? true : smApproved,
                smApprovedBy: isSMApprovalStep ? currentUsername : (item.smApprovedBy || paymentGroup.smApprovedBy),
                smApprovedByName: isSMApprovalStep ? currentName : (item.smApprovedByName || paymentGroup.smApprovedByName),
                approvedBy: !isSMApprovalStep && newStatus === 'Accepted' ? currentUsername : item.approvedBy,
                approvedByName: !isSMApprovalStep && newStatus === 'Accepted' ? currentName : item.approvedByName,
                isEdited: false,
                time: nowMs
            });
        }

        // Instant optimistic update (0ms UI response)
        setPayments(prev => {
            if (newStatus === 'Rejected') {
                if (paymentGroup.isEdited === true && (paymentGroup.status || '').toLowerCase() !== 'requested') {
                    return (prev || []).map(p => isItemMatch(p) ? (p.originalData || { ...p, isEdited: false }) : p);
                }
                return (prev || []).filter(p => !isItemMatch(p));
            } else {
                return (prev || []).map(p => {
                    if (isItemMatch(p)) {
                        if (isSMApprovalStep) {
                            return {
                                ...p,
                                status: p.status,
                                smApproved: true,
                                smApprovedBy: currentUsername,
                                smApprovedByName: currentName,
                                isEdited: false
                            };
                        } else {
                            return {
                                ...p,
                                status: 'Accepted',
                                smApproved: true,
                                isEdited: false,
                                approvedBy: currentUsername,
                                approvedByName: currentName
                            };
                        }
                    }
                    return p;
                });
            }
        });

        // Instant optimistic update of rawCustomers and queryClient
        const targetCustomerId = paymentGroup.customerId || item.customerId;
        const cachedCustomers = queryClient.getQueryData(['customers']) || rawCustomers || [];
        const existingCustomer = cachedCustomers.find(c => c._id === targetCustomerId);
        if (existingCustomer) {
            let optimisticHistory;
            if (newStatus === 'Rejected') {
                if (paymentGroup.isEdited === true && (paymentGroup.status || '').toLowerCase() !== 'requested') {
                    optimisticHistory = (existingCustomer.paymentHistory || []).map(p => {
                        if (isItemMatch(p)) {
                            const { originalData, editedBy, editedByName, editedByRole, ...rest } = p;
                            if (originalData) {
                                const { editedBy: origEditedBy, editedByName: origEditedByName, editedByRole: origEditedByRole, ...origRest } = originalData;
                                return {
                                    ...rest,
                                    ...origRest,
                                    isEdited: false,
                                    editedBy: origEditedBy || '',
                                    editedByName: origEditedByName || '',
                                    editedByRole: origEditedByRole || ''
                                };
                            }
                            return { ...rest, isEdited: false, editedBy: '', editedByName: '', editedByRole: '' };
                        }
                        return p;
                    });
                } else {
                    optimisticHistory = (existingCustomer.paymentHistory || []).filter(p => !isItemMatch(p));
                }
            } else {
                optimisticHistory = (existingCustomer.paymentHistory || []).map(p => {
                    if (isItemMatch(p)) {
                        const { originalData, ...rest } = p;
                        if (isSMApprovalStep) {
                            return {
                                ...rest,
                                smApproved: true,
                                smApprovedBy: currentUsername,
                                smApprovedByName: currentName
                            };
                        } else {
                            return {
                                ...rest,
                                status: 'Accepted',
                                smApproved: true,
                                isEdited: false,
                                approvedBy: currentUsername,
                                approvedByName: currentName
                            };
                        }
                    }
                    return p;
                });
            }

            const optimisticCustObj = { ...existingCustomer, paymentHistory: optimisticHistory };
            setRawCustomers(prev => (prev || []).map(c => c._id === targetCustomerId ? optimisticCustObj : c));
            queryClient.setQueryData(['customers'], (old = []) =>
                Array.isArray(old) ? old.map(c => c._id === targetCustomerId ? optimisticCustObj : c) : [optimisticCustObj]
            );
        }
        refreshPendingIndicators?.();

        // Queue server persistence per customer to prevent concurrent read-modify-write race conditions
        const queue = customerUpdateQueueRef.current.get(targetCustomerId) || Promise.resolve();
        const nextPromise = queue.catch(() => {}).then(async () => {
            const cachedCustomers = queryClient.getQueryData(['customers']) || rawCustomers || [];
            let customer = cachedCustomers.find(c => c._id === targetCustomerId);
            if (!customer || !Array.isArray(customer.paymentHistory)) {
                const custRes = await axios.get(`${API_BASE_URL}/api/customers/${targetCustomerId}`);
                customer = custRes.data;
            }

            let updatedHistory;
            if (newStatus === 'Rejected') {
                if (paymentGroup.isEdited === true && (paymentGroup.status || '').toLowerCase() !== 'requested') {
                    // Revert edit request back to original data before edit
                    updatedHistory = (customer.paymentHistory || []).map(p => {
                        if (isItemMatch(p)) {
                            const { originalData, editedBy, editedByName, editedByRole, ...rest } = p;
                            if (originalData) {
                                const { editedBy: origEditedBy, editedByName: origEditedByName, editedByRole: origEditedByRole, ...origRest } = originalData;
                                return {
                                    ...rest,
                                    ...origRest,
                                    isEdited: false,
                                    editedBy: origEditedBy || '',
                                    editedByName: origEditedByName || '',
                                    editedByRole: origEditedByRole || ''
                                };
                            }
                            return {
                                ...rest,
                                isEdited: false,
                                editedBy: '',
                                editedByName: '',
                                editedByRole: ''
                            };
                        }
                        return p;
                    });
                    await axios.put(`${API_BASE_URL}/api/customers/${targetCustomerId}`, { ...customer, paymentHistory: updatedHistory });
                } else {
                    // Remove requested payment
                    updatedHistory = (customer.paymentHistory || []).filter(p => !isItemMatch(p));
                    await axios.put(`${API_BASE_URL}/api/customers/${targetCustomerId}`, { ...customer, paymentHistory: updatedHistory });
                }
            } else {
                // Accept
                updatedHistory = (customer.paymentHistory || []).map(p => {
                    if (isItemMatch(p)) {
                        const { originalData, ...rest } = p;
                        if (isSMApprovalStep) {
                            return {
                                ...rest,
                                smApproved: true,
                                smApprovedBy: currentUsername,
                                smApprovedByName: currentName
                            };
                        } else {
                            return {
                                ...rest,
                                status: 'Accepted',
                                smApproved: true,
                                isEdited: false,
                                approvedBy: currentUsername,
                                approvedByName: currentName
                            };
                        }
                    }
                    return p;
                });
                await axios.put(`${API_BASE_URL}/api/customers/${targetCustomerId}`, { ...customer, paymentHistory: updatedHistory });
            }

            const updatedCustomerObj = { ...customer, paymentHistory: updatedHistory };
            setRawCustomers(prev => (prev || []).map(c => c._id === targetCustomerId ? updatedCustomerObj : c));
            queryClient.setQueryData(['customers'], (old = []) =>
                Array.isArray(old) ? old.map(c => c._id === targetCustomerId ? updatedCustomerObj : c) : [updatedCustomerObj]
            );

            // Re-sync payments state for this customer
            setPayments(prev => {
                const otherPayments = (prev || []).filter(p => p.customerId !== targetCustomerId);
                const updatedPayments = (updatedCustomerObj.paymentHistory || []).map(payment => ({
                    ...payment,
                    customerId: updatedCustomerObj._id,
                    customerName: updatedCustomerObj.customerName,
                    companyName: updatedCustomerObj.companyName,
                    customerType: updatedCustomerObj.customerType || 'General Customer',
                    partyType: updatedCustomerObj.customerType || 'General Customer',
                    customerAddress: updatedCustomerObj.location || '',
                    readableCustomerId: updatedCustomerObj.customerId
                }));
                return [...updatedPayments, ...otherPayments];
            });

            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'customers', action: 'update', payload: { id: targetCustomerId, customer: updatedCustomerObj } }
            }));
            refreshPendingIndicators?.();

            // Background notification
            try {
                const now = new Date();
                const dateStr = now.toLocaleDateString('en-GB');
                const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const actorName = currentUser?.name || currentUser?.username || 'Admin';
                const partyName = paymentGroup.companyName || paymentGroup.customerName || 'Customer';
                const receiptNo = paymentGroup.receiptNo || '';
                const isEditRequest = paymentGroup.isEdited === true && (paymentGroup.status || '').toLowerCase() !== 'requested';

                let title, msg;
                if (isEditRequest) {
                    title = newStatus === 'Accepted' ? 'Edit Request Accepted - Payment Collection' : 'Edit Request Rejected - Payment Collection';
                    msg = newStatus === 'Accepted'
                        ? `${dateStr} | ${timeStr} | ${actorName} accepted the edit request for payment (${receiptNo}) from ${partyName}`
                        : `${dateStr} | ${timeStr} | ${actorName} rejected the edit request for payment (${receiptNo}) from ${partyName} — reverted to original`;
                } else {
                    title = newStatus === 'Accepted' 
                        ? (isSMApprovalStep ? '1st Approve Done - Payment Collection' : 'Payment Collection Accepted')
                        : 'Payment Collection Rejected';
                    msg = newStatus === 'Accepted'
                        ? `${dateStr} | ${timeStr} | ${actorName} ${isSMApprovalStep ? 'approved (1st Approval)' : 'accepted'} the payment request (${receiptNo}) of ৳${paymentGroup.items?.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0).toLocaleString('en-IN')} from ${partyName}`
                        : `${dateStr} | ${timeStr} | ${actorName} rejected the payment request (${receiptNo}) from ${partyName}`;
                }
                const creatorUser = paymentGroup.items?.[0]?.entryBy || '';
                const targetUsers = creatorUser ? [creatorUser] : [];
                if (addNotification) addNotification(
                    title, 
                    msg, 
                    ['admin', 'incharge', 'sales manager', 'head of sales', 'accounts manager', 'account manager', 'data entry', 'sales executive'], 
                    targetUsers, 
                    true, 
                    'payment-collection-section'
                ).catch(err => console.error('Notification error:', err));
            } catch (notifErr) { console.error('Notification error:', notifErr); }
        });

        customerUpdateQueueRef.current.set(targetCustomerId, nextPromise);
        try {
            await nextPromise;
        } catch (error) {
            console.error('Error updating payment status:', error);
            alert('Failed to update payment status');
        }
    };

    const handleBulkAccept = () => {
        if (!selectedItems || selectedItems.size === 0) return;

        const pendingSelectedGroups = displayedGroups.filter(group => {
            const isSelected = selectedItems.has(group.key);
            const isPending = (group.status || '').toLowerCase() === 'requested' || group.isEdited === true;
            return isSelected && isPending && canUserActOnGroup(group);
        });

        if (pendingSelectedGroups.length === 0) {
            setConfirmModalConfig({
                title: 'No Actionable Requests Selected',
                message: (requestedCount > 0 || editRequestedCount > 0)
                    ? 'The selected items are already approved or cannot be approved by you at this stage.'
                    : 'The selected items are already accepted and there are no pending requests.',
                type: 'info',
                confirmText: 'OK',
                onConfirm: () => setConfirmModalConfig(null),
                onClose: () => setConfirmModalConfig(null)
            });
            return;
        }

        setConfirmModalConfig({
            title: 'Confirm Bulk Accept',
            message: `Are you sure you want to accept ${pendingSelectedGroups.length} selected Payment Collection request(s)?`,
            type: 'success',
            confirmText: 'Accept Selected',
            cancelText: 'Cancel',
            onConfirm: () => executeBulkAccept(pendingSelectedGroups),
            onClose: () => setConfirmModalConfig(null)
        });
    };

    const executeBulkAccept = async (groupsToAccept) => {
        try {
            setIsSubmitting(true);
            setConfirmModalConfig(null);

            const validGroups = (groupsToAccept || []).filter(canUserActOnGroup);
            if (validGroups.length === 0) {
                alert('None of the selected items can be approved by you.');
                return;
            }

            const actorName = currentUser?.name || currentUser?.username || 'Admin';
            const now = new Date();
            const dateStr = now.toLocaleDateString('en-GB');
            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            const myIdentifiers = [
                currentUser?.username,
                currentUser?.employeeId,
                currentUser?.id,
                currentUser?.name,
                currentUser?.nameEn
            ].filter(Boolean).map(s => String(s).toLowerCase().trim());

            // Instant optimistic update
            const acceptGroupReceipts = new Set(validGroups.map(g => String(g.receiptNo || '').trim().toUpperCase()).filter(Boolean));
            const acceptItemIds = new Set();
            validGroups.forEach(g => (g.items || []).forEach(i => { if (i.id) acceptItemIds.add(String(i.id).trim()); }));

            // Mark recent status updates for deduplication/protection against racing GET requests
            const nowBulkMs = Date.now();
            const currentUsername = currentUser?.username || currentUser?.employeeId || currentUser?.id || 'admin';
            const currentName = currentUser?.name || currentUser?.username || 'Admin';

            validGroups.forEach(g => {
                const groupSmApproved = g.smApproved === true || g.items?.[0]?.smApproved === true;
                const statusForThisGroup = groupSmApproved ? 'Accepted' : 'Requested';
                const rcpt = String(g.receiptNo || '').trim().toUpperCase();
                if (rcpt) {
                    recentStatusUpdatesRef.current.set(rcpt, {
                        status: statusForThisGroup,
                        smApproved: true,
                        smApprovedBy: !groupSmApproved ? currentUsername : g.items?.[0]?.smApprovedBy,
                        smApprovedByName: !groupSmApproved ? currentName : g.items?.[0]?.smApprovedByName,
                        approvedBy: groupSmApproved ? currentUsername : undefined,
                        approvedByName: groupSmApproved ? currentName : undefined,
                        isEdited: false,
                        time: nowBulkMs
                    });
                }
                (g.items || []).forEach(item => {
                    const id = String(item.id || '').trim();
                    if (id) {
                        recentStatusUpdatesRef.current.set(id, {
                            status: statusForThisGroup,
                            smApproved: true,
                            smApprovedBy: !groupSmApproved ? currentUsername : item.smApprovedBy,
                            smApprovedByName: !groupSmApproved ? currentName : item.smApprovedByName,
                            approvedBy: groupSmApproved ? currentUsername : undefined,
                            approvedByName: groupSmApproved ? currentName : undefined,
                            isEdited: false,
                            time: nowBulkMs
                        });
                    }
                });
            });

            // Instant optimistic update
            setPayments(prev => (prev || []).map(p => {
                const pId = String(p.id || '').trim();
                const pReceipt = String(p.receiptNo || '').trim().toUpperCase();
                const matches = (pId && acceptItemIds.has(pId)) || (pReceipt && acceptGroupReceipts.has(pReceipt));
                if (matches) {
                    const smApproved = p.smApproved === true;
                    const isSMApprovalStep = !smApproved;

                    if (isSMApprovalStep) {
                        return {
                            ...p,
                            smApproved: true,
                            smApprovedBy: currentUsername,
                            smApprovedByName: currentName,
                            isEdited: false
                        };
                    } else {
                        const smApprovedBy = String(p.smApprovedBy || '').toLowerCase().trim();
                        const smApprovedByName = String(p.smApprovedByName || '').toLowerCase().trim();
                        const isFirstApprover = smApproved && (smApprovedBy || smApprovedByName) &&
                            (myIdentifiers.includes(smApprovedBy) || myIdentifiers.includes(smApprovedByName));
                        if (isFirstApprover && !isAdmin) {
                            return p;
                        }
                        return {
                            ...p,
                            status: 'Accepted',
                            smApproved: true,
                            isEdited: false,
                            approvedBy: currentUsername,
                            approvedByName: currentName
                        };
                    }
                }
                return p;
            }));
            refreshPendingIndicators?.();

            const customerMap = {};
            validGroups.forEach(group => {
                if (!customerMap[group.customerId]) {
                    customerMap[group.customerId] = [];
                }
                customerMap[group.customerId].push(group);
            });

            const updatedCustomersList = await Promise.all(
                Object.entries(customerMap).map(async ([customerId, customerGroups]) => {
                    const existingCust = (queryClient.getQueryData(['customers']) || rawCustomers || []).find(c => c._id === customerId);
                    let customer = existingCust;
                    if (!customer || !Array.isArray(customer.paymentHistory)) {
                        const custRes = await axios.get(`${API_BASE_URL}/api/customers/${customerId}`);
                        customer = custRes.data;
                    }

                    const targetItemIds = new Set();
                    const targetReceiptNos = new Set();
                    customerGroups.forEach(g => {
                        if (g.receiptNo) targetReceiptNos.add(String(g.receiptNo).trim().toUpperCase());
                        (g.items || []).forEach(item => {
                            if (item.id) targetItemIds.add(String(item.id).trim());
                            if (item.receiptNo) targetReceiptNos.add(String(item.receiptNo).trim().toUpperCase());
                        });
                    });

                    const updatedHistory = (customer.paymentHistory || []).map(p => {
                        const pId = String(p.id || '').trim();
                        const pReceipt = String(p.receiptNo || '').trim().toUpperCase();
                        const matchesId = pId && targetItemIds.has(pId);
                        const matchesReceipt = pReceipt && targetReceiptNos.has(pReceipt);
                        if (matchesId || matchesReceipt) {
                            const { originalData, ...rest } = p;
                            const smApproved = p.smApproved === true;
                            const isSMApprovalStep = !smApproved;

                            if (isSMApprovalStep) {
                                return {
                                    ...rest,
                                    smApproved: true,
                                    smApprovedBy: currentUsername,
                                    smApprovedByName: currentName,
                                    isEdited: false
                                };
                            } else {
                                const smApprovedBy = String(p.smApprovedBy || '').toLowerCase().trim();
                                const smApprovedByName = String(p.smApprovedByName || '').toLowerCase().trim();
                                const isFirstApprover = smApproved && (smApprovedBy || smApprovedByName) &&
                                    (myIdentifiers.includes(smApprovedBy) || myIdentifiers.includes(smApprovedByName));
                                if (isFirstApprover && !isAdmin) {
                                    return p;
                                }
                                return {
                                    ...rest,
                                    status: 'Accepted',
                                    smApproved: true,
                                    isEdited: false,
                                    approvedBy: currentUsername,
                                    approvedByName: currentName
                                };
                            }
                        }
                        return p;
                    });

                    const putRes = await axios.put(`${API_BASE_URL}/api/customers/${customerId}`, { ...customer, paymentHistory: updatedHistory });
                    return putRes.data || { ...customer, paymentHistory: updatedHistory };
                })
            );

            // Update local customer caches with the saved data
            const updatedMap = new Map(updatedCustomersList.map(c => [c._id, c]));
            setRawCustomers(prev => (prev || []).map(c => updatedMap.get(c._id) || c));
            queryClient.setQueryData(['customers'], (old = []) =>
                Array.isArray(old) ? old.map(c => updatedMap.get(c._id) || c) : updatedCustomersList
            );

            if (addNotification) {
                addNotification(
                    'Bulk Payment Collection Accepted',
                    `${dateStr} | ${timeStr} | ${actorName} bulk accepted ${validGroups.length} payment collection request(s)`,
                    ['admin', 'incharge', 'sales manager', 'head of sales', 'accounts manager', 'account manager', 'data entry', 'sales executive'],
                    [],
                    true,
                    'payment-collection-section'
                ).catch(err => console.error('Notification error:', err));
            }

            setSelectedItems(new Set());
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'customers', action: 'update' }
            }));
            refreshPendingIndicators?.();
        } catch (error) {
            console.error('Error performing bulk accept:', error);
            setConfirmModalConfig({
                title: 'Operation Failed',
                message: 'Failed to accept selected payment requests.',
                type: 'danger',
                confirmText: 'OK',
                onConfirm: () => setConfirmModalConfig(null)
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleBulkReject = () => {
        if (!selectedItems || selectedItems.size === 0) return;

        const pendingSelectedGroups = displayedGroups.filter(group => {
            const isSelected = selectedItems.has(group.key);
            const isPending = (group.status || '').toLowerCase() === 'requested' || group.isEdited === true;
            return isSelected && isPending && canUserActOnGroup(group);
        });

        if (pendingSelectedGroups.length === 0) {
            setConfirmModalConfig({
                title: 'No Pending Requests Selected',
                message: 'None of the selected items can be rejected by you at this time.',
                type: 'info',
                confirmText: 'OK',
                onConfirm: () => setConfirmModalConfig(null),
                onClose: () => setConfirmModalConfig(null)
            });
            return;
        }

        setConfirmModalConfig({
            title: 'Confirm Bulk Reject',
            message: `Are you sure you want to reject ${pendingSelectedGroups.length} selected Payment Collection request(s)?`,
            type: 'danger',
            confirmText: 'Reject Selected',
            cancelText: 'Cancel',
            onConfirm: () => executeBulkReject(pendingSelectedGroups),
            onClose: () => setConfirmModalConfig(null)
        });
    };

    const executeBulkReject = async (groupsToReject) => {
        try {
            setIsSubmitting(true);
            setConfirmModalConfig(null);

            const validGroups = (groupsToReject || []).filter(canUserActOnGroup);
            if (validGroups.length === 0) return;

            const actorName = currentUser?.name || currentUser?.username || 'Admin';
            const now = new Date();
            const dateStr = now.toLocaleDateString('en-GB');
            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            // Instant optimistic update
            const rejectGroupReceipts = new Set(validGroups.map(g => g.receiptNo).filter(Boolean));
            const rejectItemIds = new Set();
            validGroups.forEach(g => (g.items || []).forEach(i => { if (i.id) rejectItemIds.add(i.id); }));
            setPayments(prev => (prev || []).filter(p => !((p.id && rejectItemIds.has(p.id)) || (p.receiptNo && rejectGroupReceipts.has(p.receiptNo)))));
            refreshPendingIndicators?.();

            const customerMap = {};
            validGroups.forEach(group => {
                if (!customerMap[group.customerId]) {
                    customerMap[group.customerId] = [];
                }
                customerMap[group.customerId].push(group);
            });

            await Promise.all(
                Object.entries(customerMap).map(async ([customerId, customerGroups]) => {
                    const custRes = await axios.get(`${API_BASE_URL}/api/customers/${customerId}`);
                    const customer = custRes.data;

                    const editRequestIds = new Set();
                    const editRequestReceipts = new Set();
                    const newRequestIds = new Set();
                    const newRequestReceipts = new Set();

                    customerGroups.forEach(g => {
                        const isEditReq = g.isEdited === true && (g.status || '').toLowerCase() !== 'requested';
                        (g.items || []).forEach(item => {
                            if (isEditReq) {
                                if (item.id) editRequestIds.add(item.id);
                                if (item.receiptNo) editRequestReceipts.add(item.receiptNo);
                            } else {
                                if (item.id) newRequestIds.add(item.id);
                                if (item.receiptNo) newRequestReceipts.add(item.receiptNo);
                            }
                        });
                        if (g.receiptNo) {
                            if (isEditReq) editRequestReceipts.add(g.receiptNo);
                            else newRequestReceipts.add(g.receiptNo);
                        }
                    });

                    const updatedHistory = (customer.paymentHistory || [])
                        .filter(p => !((p.id && newRequestIds.has(p.id)) || (p.receiptNo && newRequestReceipts.has(p.receiptNo))))
                        .map(p => {
                            if ((p.id && editRequestIds.has(p.id)) || (p.receiptNo && editRequestReceipts.has(p.receiptNo))) {
                                const { originalData, editedBy, editedByName, editedByRole, ...rest } = p;
                                if (originalData) {
                                    const { editedBy: origEditedBy, editedByName: origEditedByName, editedByRole: origEditedByRole, ...origRest } = originalData;
                                    return {
                                        ...rest,
                                        ...origRest,
                                        isEdited: false,
                                        editedBy: origEditedBy || '',
                                        editedByName: origEditedByName || '',
                                        editedByRole: origEditedByRole || ''
                                    };
                                }
                                return {
                                    ...rest,
                                    isEdited: false,
                                    editedBy: '',
                                    editedByName: '',
                                    editedByRole: ''
                                };
                            }
                            return p;
                        });

                    return axios.put(`${API_BASE_URL}/api/customers/${customerId}`, { ...customer, paymentHistory: updatedHistory });
                })
            );

            if (addNotification) {
                await addNotification(
                    'Bulk Payment Collection Rejected',
                    `${dateStr} | ${timeStr} | ${actorName} bulk rejected ${validGroups.length} payment collection request(s)`,
                    ['admin', 'incharge', 'sales manager', 'head of sales', 'accounts manager', 'account manager', 'data entry', 'sales executive'],
                    [],
                    true,
                    'payment-collection-section'
                );
            }

            setSelectedItems(new Set());
            queryClient.invalidateQueries({ queryKey: ['customers'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'customers', action: 'update' }
            }));
            fetchPayments(true);
            refreshPendingIndicators?.();
        } catch (error) {
            console.error('Error performing bulk reject:', error);
            setConfirmModalConfig({
                title: 'Operation Failed',
                message: 'Failed to reject selected payment requests.',
                type: 'danger',
                confirmText: 'OK',
                onConfirm: () => setConfirmModalConfig(null)
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleEditInitiation = (payment) => {
        setIsEditMode(true);
        setEditingPayment(payment);

        // Find all payment items under the same receipt number
        const relatedPayments = payments.filter(p => p.receiptNo === payment.receiptNo && p.customerId === payment.customerId);

        // Sum the discount value across related payments
        const discountVal = relatedPayments.reduce((sum, p) => sum + (parseFloat(p.discount) || 0), 0);

        setNewPayment({
            customerId: payment.customerId,
            date: payment.date,
            items: relatedPayments.map(p => ({
                id: p.id,
                method: p.method,
                bankName: p.bankName || '',
                accountNo: p.accountNo || '',
                branch: p.branch || '',
                receiveBy: p.receiveBy || '',
                place: p.place || '',
                amount: p.amount.toString()
            })),
            status: payment.status || 'Completed',
            reference: payment.reference || '',
            discount: discountVal > 0 ? discountVal.toString() : ''
        });
        setCustomerSearchQuery('');
        setShowAddModal(true);
    };

    const handleAddCollection = async (e) => {
        e.preventDefault();
        if (!canAdd) {
            alert('Forbidden: You do not have permission to add payment collections');
            return;
        }
        if (!newPayment.customerId) {
            alert('Please select a Customer / Party first');
            return;
        }

        setIsSubmitting(true);
        setSubmitStatus(null);
        try {
            const custRes = await axios.get(`${API_BASE_URL}/api/customers/${newPayment.customerId}`);
            const customer = custRes.data;

            const lastReceiptNo = payments.reduce((max, p) => {
                const no = parseInt(p.receiptNo?.split('-')[1]);
                return !isNaN(no) && no > max ? no : max;
            }, 0);

            const nextReceiptNo = `RC-${String(lastReceiptNo + 1).padStart(4, '0')}`;
            const initialStatus = 'Requested';
            const paymentEntries = newPayment.items
                .filter(item => item.amount !== '' && item.amount !== null && !isNaN(parseFloat(item.amount)))
                .map((item, idx) => ({
                    receiptNo: nextReceiptNo,
                    date: newPayment.date,
                    method: item.method,
                    bankName: item.bankName,
                    accountNo: item.accountNo,
                    branch: item.branch,
                    amount: parseFloat(item.amount) || 0,
                    receiveBy: item.receiveBy,
                    place: item.place,
                    reference: newPayment.reference,
                    status: initialStatus,
                    isEdited: false,
                    discount: idx === 0 ? (parseFloat(newPayment.discount) || 0) : 0,
                    id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                    entryBy: currentUser?.username || currentUser?.employeeId || currentUser?.id || 'admin',
                    entryByName: currentUser?.name || currentUser?.username || 'Admin',
                    entryByRole: currentUser?.role || 'admin',
                    smApproved: false
                }));

            const updatedCustomer = {
                ...customer,
                paymentHistory: [...paymentEntries, ...(customer.paymentHistory || [])]
            };

            const targetCustomer = rawCustomers.find(c => c._id === newPayment.customerId) || customer;
            const newPaymentObjects = paymentEntries.map(p => ({
                ...p,
                customerId: targetCustomer._id || newPayment.customerId,
                customerName: targetCustomer.customerName,
                companyName: targetCustomer.companyName,
                customerType: targetCustomer.customerType || 'General Customer',
                partyType: targetCustomer.customerType || 'General Customer',
                customerAddress: targetCustomer.location || targetCustomer.address || '',
                readableCustomerId: targetCustomer.customerId
            }));

            // Optimistically update payments & rawCustomers & React Query cache
            setPayments(prev => [...newPaymentObjects, ...(prev || [])]);
            setRawCustomers(prev => (prev || []).map(c => c._id === newPayment.customerId ? updatedCustomer : c));
            queryClient.setQueryData(['customers'], (old = []) =>
                Array.isArray(old) ? old.map(c => c._id === newPayment.customerId ? updatedCustomer : c) : [updatedCustomer]
            );

            // Auto-switch to Requested view so user sees newly added entry immediately
            setIsRequestedOnly(true);
            setIsEditRequestedOnly(false);
            setSearchQuery('');
            refreshPendingIndicators?.();

            setSubmitStatus('success');
            setShowAddModal(false);
            setSubmitStatus(null);
            resetNewPayment();

            await axios.put(`${API_BASE_URL}/api/customers/${newPayment.customerId}`, updatedCustomer);

            queryClient.invalidateQueries({ queryKey: ['customers'] });
            queryClient.invalidateQueries({ queryKey: ['sales'] });
            queryClient.invalidateQueries({ queryKey: ['banks'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'customers', action: 'update', payload: { id: newPayment.customerId, customer: updatedCustomer } }
            }));
            fetchPayments(true);
            refreshPendingIndicators?.();

            (async () => {
                try {
                    const now = new Date();
                    const dateStr = now.toLocaleDateString('en-GB');
                    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    const employeeName = currentUser?.name || currentUser?.username || 'An employee';
                    const partyName = rawCustomers.find(c => c._id === newPayment.customerId)?.companyName ||
                        rawCustomers.find(c => c._id === newPayment.customerId)?.customerName || 'Customer';
                    const totalAmt = newPayment.items.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0);

                    // Log user activity for collection creation
                    try {
                        trackUserAction(
                            `Created new Payment Collection: ${nextReceiptNo} ("${partyName}") • Total: ৳${totalAmt.toLocaleString('en-IN')}`,
                            'Payment Collection',
                            {
                                action: 'CREATE',
                                actionCategory: 'MUTATION',
                                customerName: partyName,
                                receiptNo: nextReceiptNo,
                                totalAmount: String(totalAmt),
                                amount: String(totalAmt),
                                date: newPayment.date,
                                view: 'payment-collection-section'
                            }
                        );
                    } catch (actErr) { }

                    if (addNotification) await addNotification(
                        'New Payment Collection Requested',
                        `${dateStr} | ${timeStr} | ${employeeName} requested a new payment of ৳${totalAmt.toLocaleString('en-IN')} from ${partyName} (${nextReceiptNo})`,
                        ['admin', 'incharge', 'sales manager', 'head of sales', 'accounts manager', 'account manager', 'data entry', 'sales executive'],
                        [],
                        true,
                        'payment-collection-section'
                    );
                } catch (notifErr) { console.error('Notification error:', notifErr); }
            })();
        } catch (error) {
            console.error('Error saving collection:', error);
            setSubmitStatus('error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleUpdateCollection = async (e) => {
        e.preventDefault();
        // Allow creator to edit their own entry before the 1st SM approval directly
        const editingSmApproved = editingPayment?.smApproved === true;
        const editingStatus = (editingPayment?.status || '').toLowerCase();
        const editingEntryBy = String(editingPayment?.entryBy || '').toLowerCase().trim();
        const editingEntryByName = String(editingPayment?.entryByName || '').toLowerCase().trim();
        const myIdentifiers = [
            currentUser?.username,
            currentUser?.employeeId,
            currentUser?.id,
            currentUser?.name,
            currentUser?.nameEn
        ].filter(Boolean).map(s => String(s).toLowerCase().trim());

        const isCreatorEditingBeforeApproval = !editingSmApproved &&
            editingStatus === 'requested' &&
            (myIdentifiers.includes(editingEntryBy) || myIdentifiers.includes(editingEntryByName));

        if (!canEdit && !isCreatorEditingBeforeApproval) {
            alert('Forbidden: You do not have permission to edit payment collections');
            return;
        }
        if (!newPayment.customerId) {
            alert('Please select a Customer / Party first');
            return;
        }
        const activeItems = newPayment.items.filter(item => item.amount !== '' && item.amount !== null && !isNaN(parseFloat(item.amount)));

        setIsSubmitting(true);
        setSubmitStatus(null);
        try {
            const isCustomerChanged = Boolean(editingPayment?.customerId && editingPayment.customerId !== newPayment.customerId);

            // If customer was changed, remove payment history entries from the old customer
            if (isCustomerChanged) {
                const oldCustRes = await axios.get(`${API_BASE_URL}/api/customers/${editingPayment.customerId}`);
                const oldCustomer = oldCustRes.data;
                const oldRemainingHistory = (oldCustomer.paymentHistory || []).filter(p => p.receiptNo !== editingPayment.receiptNo);
                await axios.put(`${API_BASE_URL}/api/customers/${editingPayment.customerId}`, {
                    ...oldCustomer,
                    paymentHistory: oldRemainingHistory
                });
            }

            const custRes = await axios.get(`${API_BASE_URL}/api/customers/${newPayment.customerId}`);
            const customer = custRes.data;

            // Find existing payment history items for this receipt
            const existingEntries = !isCustomerChanged
                ? (customer.paymentHistory || []).filter(p => p.receiptNo === editingPayment.receiptNo)
                : (payments.filter(p => p.receiptNo === editingPayment.receiptNo && p.customerId === editingPayment.customerId));
            const remainingHistory = (customer.paymentHistory || []).filter(p => p.receiptNo !== editingPayment.receiptNo);

            const isEditReq = !isCreatorEditingBeforeApproval && ((!isAdmin && !canApproveEditRequest) || editingPayment?.isEdited === true);
            // Map all items currently in the form to reconstructed payment history entries
            const updatedPaymentEntries = activeItems.map((item, idx) => {
                const existingItem = existingEntries.find(p => p.id === item.id) || existingEntries[0];

                let originalData = null;
                if (isEditReq) {
                    if (existingItem && existingItem.originalData) {
                        originalData = existingItem.originalData;
                    } else if (existingItem) {
                        originalData = {
                            date: existingItem.date,
                            method: existingItem.method,
                            bankName: existingItem.bankName || '',
                            accountNo: existingItem.accountNo || '',
                            branch: existingItem.branch || '',
                            amount: parseFloat(existingItem.amount) || 0,
                            receiveBy: existingItem.receiveBy || '',
                            place: existingItem.place || '',
                            reference: existingItem.reference || '',
                            discount: parseFloat(existingItem.discount) || 0
                        };
                    }
                }

                return {
                    receiptNo: editingPayment.receiptNo,
                    date: newPayment.date,
                    method: item.method,
                    bankName: item.bankName,
                    accountNo: item.accountNo,
                    branch: item.branch,
                    amount: parseFloat(item.amount),
                    receiveBy: item.receiveBy,
                    place: item.place,
                    reference: newPayment.reference,
                    status: editingPayment.status || 'Accepted',
                    isEdited: isEditReq ? true : false,
                    ...(originalData ? { originalData } : {}),
                    // The discount is stored only on the first item to prevent duplicate totals
                    discount: idx === 0 ? (parseFloat(newPayment.discount) || 0) : 0,
                    id: item.id || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                    entryBy: existingItem?.entryBy || existingItem?.entryByName || currentUser?.username || currentUser?.employeeId || currentUser?.id || 'admin',
                    entryByName: existingItem?.entryByName || existingItem?.entryBy || currentUser?.name || currentUser?.username || 'Admin',
                    entryByRole: existingItem?.entryByRole || (existingItem?.entryBy === currentUser?.username ? currentUser?.role : '') || 'admin',
                    smApproved: existingItem?.smApproved !== undefined ? existingItem?.smApproved : false,
                    editedBy: isAdmin ? '' : (currentUser?.username || currentUser?.employeeId || currentUser?.id || 'admin'),
                    editedByName: isAdmin ? '' : (currentUser?.name || currentUser?.username || 'Admin'),
                    editedByRole: isAdmin ? '' : (currentUser?.role || 'admin')
                };
            });

            // Prepend new payment entries to the remaining history list
            const updatedCustomer = {
                ...customer,
                paymentHistory: [...updatedPaymentEntries, ...remainingHistory]
            };

            const targetCustomer = rawCustomers.find(c => c._id === newPayment.customerId) || customer;
            const updatedPaymentObjects = updatedPaymentEntries.map(p => ({
                ...p,
                customerId: targetCustomer._id || newPayment.customerId,
                customerName: targetCustomer.customerName,
                companyName: targetCustomer.companyName,
                customerType: targetCustomer.customerType || 'General Customer',
                partyType: targetCustomer.customerType || 'General Customer',
                customerAddress: targetCustomer.location || targetCustomer.address || '',
                readableCustomerId: targetCustomer.customerId
            }));

            // Optimistic update
            setPayments(prev => {
                const remaining = (prev || []).filter(p => p.receiptNo !== editingPayment.receiptNo);
                return [...updatedPaymentObjects, ...remaining];
            });
            setRawCustomers(prev => (prev || []).map(c => c._id === newPayment.customerId ? updatedCustomer : c));
            queryClient.setQueryData(['customers'], (old = []) =>
                Array.isArray(old) ? old.map(c => c._id === newPayment.customerId ? updatedCustomer : c) : [updatedCustomer]
            );

            if (isEditReq) {
                setIsEditRequestedOnly(true);
                setIsRequestedOnly(false);
            }
            refreshPendingIndicators?.();

            setSubmitStatus('success');
            setShowAddModal(false);
            setSubmitStatus(null);
            resetNewPayment();

            await axios.put(`${API_BASE_URL}/api/customers/${newPayment.customerId}`, updatedCustomer);

            queryClient.invalidateQueries({ queryKey: ['customers'] });
            queryClient.invalidateQueries({ queryKey: ['sales'] });
            queryClient.invalidateQueries({ queryKey: ['banks'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'customers', action: 'update', payload: { id: newPayment.customerId, customer: updatedCustomer } }
            }));
            fetchPayments(true);
            refreshPendingIndicators?.();

            (async () => {
                try {
                    const now = new Date();
                    const dateStr = now.toLocaleDateString('en-GB');
                    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    const editorName = currentUser?.name || currentUser?.username || 'An employee';
                    const partyName = rawCustomers.find(c => c._id === newPayment.customerId)?.companyName ||
                        rawCustomers.find(c => c._id === newPayment.customerId)?.customerName || 'Customer';
                    const totalAmt = activeItems.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0);
                    const isEditReq = (!isAdmin && !canApproveEditRequest);
                    const title = isEditReq ? 'Payment Collection Edit Requested' : 'Payment Collection Updated';

                    // Log user activity for collection update
                    try {
                        trackUserAction(
                            `Updated Payment Collection: ${editingPayment?.receiptNo} ("${partyName}") • Total: ৳${totalAmt.toLocaleString('en-IN')}`,
                            'Payment Collection',
                            {
                                action: 'UPDATE',
                                actionCategory: 'MUTATION',
                                customerName: partyName,
                                receiptNo: editingPayment?.receiptNo,
                                totalAmount: String(totalAmt),
                                amount: String(totalAmt),
                                date: newPayment.date,
                                view: 'payment-collection-section'
                            }
                        );
                    } catch (actErr) { }

                    const msg = isEditReq
                        ? `${dateStr} | ${timeStr} | ${editorName} requested an edit on payment (${editingPayment?.receiptNo}) of ৳${totalAmt.toLocaleString('en-IN')} from ${partyName}`
                        : `${dateStr} | ${timeStr} | ${editorName} updated payment (${editingPayment?.receiptNo}) of ৳${totalAmt.toLocaleString('en-IN')} from ${partyName}`;
                    if (addNotification) await addNotification(
                        title,
                        msg,
                        ['admin', 'incharge', 'sales manager', 'head of sales', 'accounts manager', 'account manager', 'data entry', 'sales executive'],
                        [],
                        true,
                        'payment-collection-section'
                    );
                } catch (notifErr) { console.error('Notification error:', notifErr); }
            })();
        } catch (error) {
            console.error('Error updating collection:', error);
            setSubmitStatus('error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const resetNewPayment = () => {
        setNewPayment({
            customerId: '',
            date: new Date().toISOString().split('T')[0],
            items: [{
                id: Date.now().toString(),
                method: 'Cash',
                bankName: '',
                accountNo: '',
                branch: '',
                receiveBy: '',
                place: '',
                amount: ''
            }],
            status: 'Completed',
            reference: '',
            discount: ''
        });
        setCustomerSearchQuery('');
        setIsEditMode(false);
        setEditingPayment(null);
    };

    const renderSortIcon = (key) => {
        if (sortConfig.key !== key) {
            return <ChevronDownIcon className="w-3 h-3 ml-1 text-gray-300 opacity-0 group-hover:opacity-100 transition-opacity" />;
        }
        return sortConfig.direction === 'desc' ?
            <ChevronDownIcon className="w-3 h-3 ml-1 text-blue-600" /> :
            <ChevronUpIcon className="w-3 h-3 ml-1 text-blue-600" />;
    };

    const handleSort = (key) => {
        let direction = 'desc';
        if (sortConfig.key === key && sortConfig.direction === 'desc') {
            direction = 'asc';
        }
        setSortConfig({ key, direction });
    };

    const sortedPayments = [...payments].sort((a, b) => {
        if (sortConfig.key === 'date') {
            return sortConfig.direction === 'desc'
                ? new Date(b.date) - new Date(a.date)
                : new Date(a.date) - new Date(b.date);
        }

        let valA, valB;
        if (sortConfig.key === 'customerName') {
            valA = (a.companyName || a.customerName || '').toLowerCase();
            valB = (b.companyName || b.customerName || '').toLowerCase();
        } else {
            valA = (a[sortConfig.key] || '');
            valB = (b[sortConfig.key] || '');
            if (typeof valA === 'string') valA = valA.toLowerCase();
            if (typeof valB === 'string') valB = valB.toLowerCase();
        }

        if (sortConfig.direction === 'desc') {
            return valB < valA ? -1 : (valB > valA ? 1 : 0);
        }
        return valA < valB ? -1 : (valA > valB ? 1 : 0);
    });

    const filteredPayments = sortedPayments.filter(p => {
        let matchSearch = true;
        if (searchQuery && searchQuery.trim()) {
            const tokens = searchQuery.toLowerCase().trim().split(/\s+/).filter(Boolean);
            const combined = [
                p.customerName,
                p.companyName,
                p.readableCustomerId,
                p.receiptNo,
                p.method,
                p.bankName,
                p.branch,
                p.chequeNo,
                p.transactionId,
                p.accountNo,
                p.entryBy,
                p.entryByName,
                p.remarks,
                p.amount
            ].filter(Boolean).join(' ').toLowerCase();

            matchSearch = tokens.every(tok => combined.includes(tok));
        }

        let isDateMatch = true;
        if (filters.startDate && (!p.date || p.date < filters.startDate)) {
            isDateMatch = false;
        }
        if (filters.endDate && (!p.date || p.date > filters.endDate)) {
            isDateMatch = false;
        }

        // Quick range filtering
        if (filters.quickRange && filters.quickRange !== 'all' && filters.quickRange !== 'custom') {
            try {
                const rowDate = new Date(p.date);
                const now = new Date();
                if (filters.quickRange === 'weekly') {
                    const dayOfWeek = now.getDay();
                    const diffToMonday = (dayOfWeek === 0 ? -6 : 1 - dayOfWeek);
                    const weekStart = new Date(now);
                    weekStart.setDate(now.getDate() + diffToMonday);
                    weekStart.setHours(0, 0, 0, 0);
                    const weekEnd = new Date(weekStart);
                    weekEnd.setDate(weekStart.getDate() + 6);
                    weekEnd.setHours(23, 59, 59, 999);
                    if (rowDate < weekStart || rowDate > weekEnd) {
                        isDateMatch = false;
                    }
                } else if (filters.quickRange === 'monthly') {
                    const month = filters.selectedMonth || (now.getMonth() + 1);
                    const year = filters.selectedYear || now.getFullYear();
                    if (rowDate.getMonth() + 1 !== month || rowDate.getFullYear() !== year) {
                        isDateMatch = false;
                    }
                } else if (filters.quickRange === 'yearly') {
                    const year = filters.selectedYear || now.getFullYear();
                    if (rowDate.getFullYear() !== year) {
                        isDateMatch = false;
                    }
                }
            } catch (e) {
                console.error("Error parsing date:", e);
            }
        }

        const matchMethod = !filters.method || ((p.method || '').toLowerCase() === filters.method.toLowerCase());
        const matchBankName = !filters.bankName || ((p.bankName || '').toLowerCase() === filters.bankName.toLowerCase());
        const matchBranch = !filters.branch || ((p.branch || '').toLowerCase() === filters.branch.toLowerCase());
        const matchCustomer = !filters.customer ||
            ((p.customerName || '').toLowerCase().includes(filters.customer.toLowerCase()) ||
                (p.companyName || '').toLowerCase().includes(filters.customer.toLowerCase()));

        const isReq = (p.status || '').toLowerCase() === 'requested';
        const isEditReq = (p.isEdited === true || p.isEdited === 'true') && !isReq;

        if (isRequestedOnly) {
            if (!isReq) return false;
        } else if (isEditRequestedOnly) {
            if (!isEditReq) return false;
        } else {
            if (isReq || isEditReq) return false;
        }

        return matchSearch && isDateMatch && matchMethod && matchBankName && matchBranch && matchCustomer;
    });

    const displayedGroups = useMemo(() => {
        const groups = [];
        filteredPayments.forEach(payment => {
            const groupKey = `${payment.date}-${payment.receiptNo || payment.id}-${payment.customerId}`;
            let group = groups.find(g => g.key === groupKey);
            if (!group) {
                const custObj = rawCustomers.find(c => c._id === payment.customerId || c.customerId === payment.readableCustomerId || (c.companyName && payment.companyName && c.companyName.trim().toLowerCase() === payment.companyName.trim().toLowerCase()));
                const pType = payment.partyType || payment.customerType || custObj?.customerType || 'General Customer';
                group = {
                    key: groupKey,
                    date: payment.date,
                    receiptNo: payment.receiptNo,
                    companyName: payment.companyName,
                    customerName: payment.customerName,
                    customerId: payment.customerId,
                    readableCustomerId: payment.readableCustomerId || custObj?.customerId || '',
                    customerType: pType,
                    partyType: pType,
                    customerAddress: payment.customerAddress || '',
                    status: payment.status,
                    isEdited: payment.isEdited,
                    entryBy: payment.entryBy || payment.entryByName || '',
                    entryByName: payment.entryByName || payment.entryBy || '',
                    entryByRole: payment.entryByRole || '',
                    smApproved: payment.smApproved === true,
                    smApprovedBy: payment.smApprovedBy || '',
                    smApprovedByName: payment.smApprovedByName || '',
                    approvedBy: payment.approvedBy || '',
                    approvedByName: payment.approvedByName || '',
                    editedBy: payment.editedBy || payment.editedByName || '',
                    editedByName: payment.editedByName || payment.editedBy || '',
                    items: []
                };
                groups.push(group);
            }
            group.items.push(payment);
            if ((payment.status || '').toLowerCase() === 'requested') {
                group.status = 'Requested';
            }
            group.isEdited = group.isEdited || payment.isEdited === true || payment.isEdited === 'true';
            if (payment.smApproved) {
                group.smApproved = true;
            }
            if (payment.entryByRole && !group.entryByRole) {
                group.entryByRole = payment.entryByRole;
            }
            if (payment.smApprovedBy && !group.smApprovedBy) {
                group.smApprovedBy = payment.smApprovedBy;
                group.smApprovedByName = payment.smApprovedByName;
            }
            if (payment.approvedBy && !group.approvedBy) {
                group.approvedBy = payment.approvedBy;
                group.approvedByName = payment.approvedByName;
            }
            // Keep the most-recent editedBy
            if (payment.editedBy || payment.editedByName) {
                group.editedBy = payment.editedBy || payment.editedByName || group.editedBy;
                group.editedByName = payment.editedByName || payment.editedBy || group.editedByName;
            }
        });
        return groups;
    }, [filteredPayments]);

    const paginatedGroups = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return displayedGroups.slice(start, start + pageSize);
    }, [displayedGroups, currentPage, pageSize]);

    // Jump to exact page & scroll visible highlighted entry into view
    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const groupMatcher = (g) =>
            (g.receiptNo && String(g.receiptNo).toLowerCase().trim() === cleanH) ||
            (g.ids && g.ids.some(id => String(id) === cleanH));

        const targetPage = computePageForMatch(displayedGroups, groupMatcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) {
                setCurrentPage(targetPage);
            }
        } else if (payments.some(p =>
            (p.receiptNo && String(p.receiptNo).toLowerCase().trim() === cleanH) ||
            String(p._id) === cleanH ||
            String(p.id) === cleanH
        )) {
            if (searchQuery) setSearchQuery('');
            setFilters(prev => {
                const isDefault = JSON.stringify(prev) === JSON.stringify(initialFilterState);
                return isDefault ? prev : { ...initialFilterState, quickRange: 'all' };
            });
        }

        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, displayedGroups, pageSize]);

    const selectableGroups = useMemo(() => {
        return displayedGroups.filter(canUserActOnGroup);
    }, [displayedGroups, currentUser, canApproveFirst, canApproveSecond, canApprove, canApproveEditRequest, isAdmin]);


    const calculateCustomerBalance = (customer) => {
        if (!customer) return 0;
        return getCustomerFinalBalance(customer);
    };

    const selectedCustomerForBalance = rawCustomers.find(c => String(c._id) === String(newPayment.customerId) || (c.customerId && c.customerId === newPayment.customerId));
    const currentBalance = calculateCustomerBalance(selectedCustomerForBalance);
    const totalCollection = newPayment.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) + (Number(newPayment.discount) || 0);
    const totalAmountCollected = payments
        .filter(p => p.customerId === newPayment.customerId && (p.status || '').toLowerCase() !== 'requested')
        .reduce((sum, p) => sum + (parseFloat(p.amount) || 0) + (parseFloat(p.discount) || 0), 0);

    return (
        <div className="space-y-6">
            {!showAddModal && (
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="w-full md:w-auto">
                        <h2 className="text-2xl font-black text-gray-900 tracking-tight text-center md:text-left">Payment Collection</h2>
                    </div>

                    {/* Center Aligned Search Bar & Requested / Edit Request Toggles */}
                    <div className="flex-1 w-full max-w-none md:max-w-xl mx-auto flex flex-col items-center gap-2">
                        <div className="w-full relative group">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search by customer, company, ID or method..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="block w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-[13px] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                            />
                        </div>

                        <div className="flex items-center gap-2">
                            {canViewPaymentRequest && (
                                <button
                                    onClick={() => {
                                        setIsRequestedOnly(!isRequestedOnly);
                                        setIsEditRequestedOnly(false);
                                    }}
                                    className={`relative px-4 py-1.5 rounded-full text-xs font-bold transition-all border ${isRequestedOnly ? 'bg-blue-600 border-blue-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300 hover:text-blue-600'}`}
                                >
                                    Requested
                                    {requestedCount > 0 && (
                                        <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center px-1 rounded-full bg-red-500 text-[10px] font-bold text-white shadow-sm animate-pulse border-2 border-white">
                                            {requestedCount}
                                        </span>
                                    )}
                                </button>
                            )}

                            {canViewEditRequest && (
                                <button
                                    onClick={() => {
                                        setIsEditRequestedOnly(!isEditRequestedOnly);
                                        setIsRequestedOnly(false);
                                    }}
                                    className={`relative px-4 py-1.5 rounded-full text-xs font-bold transition-all border ${isEditRequestedOnly ? 'bg-amber-600 border-amber-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300 hover:text-amber-600'}`}
                                >
                                    Edit Request
                                    {editRequestedCount > 0 && (
                                        <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center px-1 rounded-full bg-amber-500 text-[10px] font-bold text-white shadow-sm animate-pulse border-2 border-white">
                                            {editRequestedCount}
                                        </span>
                                    )}
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="w-full md:w-auto flex flex-row items-center justify-between md:justify-end gap-2">
                        {/* Advanced Filter Button & Panel Container */}
                        <div className="relative flex-1 md:flex-none">
                            <button
                                ref={filterButtonRef}
                                onClick={() => setShowFilterPanel(!showFilterPanel)}
                                className={`w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-xl transition-all border ${showFilterPanel || Object.values(filters).some(v => v !== '') ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'} h-[42px]`}
                            >
                                <FunnelIcon className={`w-4 h-4 ${(showFilterPanel || Object.values(filters).some(v => v !== '')) ? 'text-white' : 'text-gray-400'}`} />
                                <span className={`text-sm font-medium ${(showFilterPanel || Object.values(filters).some(v => v !== '')) ? 'text-white' : 'text-gray-600'}`}>Filter</span>
                            </button>

                            {/* Advanced Filter Panel */}
                            {showFilterPanel && (
                                <div ref={filterPanelRef} className="fixed inset-x-4 top-[140px] md:absolute md:inset-auto md:right-0 md:mt-3 md:top-auto w-auto md:w-[400px] bg-white border border-gray-200 rounded-2xl shadow-xl z-[60] p-5 opacity-100 scale-100 transform transform-gpu transition-all duration-200 ease-out origin-top-right text-left">
                                    <div className="flex items-center justify-between mb-5 border-b border-gray-100 pb-3">
                                        <div className="flex items-center gap-2">
                                            <div className="p-1.5 bg-blue-50 text-blue-600 rounded-lg">
                                                <FunnelIcon className="w-4 h-4" />
                                            </div>
                                            <h3 className="font-bold text-gray-800 text-[15px]">Advanced Filter</h3>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <button
                                                onClick={resetFilters}
                                                className="text-[12px] font-bold text-gray-500 hover:text-blue-600 transition-colors px-2 py-1 bg-gray-50 hover:bg-blue-50 rounded-md"
                                            >
                                                Reset All
                                            </button>
                                            <button onClick={() => setShowFilterPanel(false)} className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
                                                <XIcon className="w-5 h-5" />
                                            </button>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                        {/* Quick Range */}
                                        <div className="md:col-span-2 space-y-2 text-center">
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Quick Range</label>
                                            <div className="flex flex-wrap justify-center gap-2">
                                                {['all', 'weekly', 'monthly', 'yearly'].map(range => (
                                                    <button
                                                        key={range}
                                                        type="button"
                                                        onClick={() => setFilters(prev => ({ ...prev, quickRange: range, startDate: '', endDate: '' }))}
                                                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${filters.quickRange === range ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                                                    >
                                                        {range.charAt(0).toUpperCase() + range.slice(1)}
                                                    </button>
                                                ))}
                                            </div>
                                            {/* Month dropdown for monthly */}
                                            {filters.quickRange === 'monthly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={filters.selectedMonth || new Date().getMonth() + 1}
                                                        onChange={(e) => setFilters(prev => ({ ...prev, selectedMonth: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                                            <option key={m} value={m}>
                                                                {new Date(2000, m - 1).toLocaleString('default', { month: 'long' })}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <select
                                                        value={filters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i).map(y => (
                                                            <option key={y} value={y}>{y}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                            {/* Year selector for yearly */}
                                            {filters.quickRange === 'yearly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={filters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i).map(y => (
                                                            <option key={y} value={y}>{y}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                        </div>

                                        {/* Date Range */}
                                        <div className="md:col-span-2 grid grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider ml-0.5">Start Date</label>
                                                <div className="relative">
                                                    <CustomDatePicker value={filters.startDate} onChange={(e) => handleFilterChange('startDate', e.target.value)} compact />
                                                </div>
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider ml-0.5">End Date</label>
                                                <div className="relative">
                                                    <CustomDatePicker value={filters.endDate} onChange={(e) => handleFilterChange('endDate', e.target.value)} compact rightAlign={true} />
                                                </div>
                                            </div>
                                        </div>

                                        {/* Method Filter */}
                                        <div className="space-y-1.5 relative" data-filter-dropdown>
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider ml-0.5">Method</label>
                                            <button
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'method' ? null : 'method')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate ${filters.method ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                                                    {filters.method || 'All Methods'}
                                                </span>
                                                <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${filterDropdownOpen === 'method' ? 'rotate-180' : ''}`} />
                                            </button>

                                            {filterDropdownOpen === 'method' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg max-h-60 overflow-y-auto w-full">
                                                    <button
                                                        onClick={() => handleFilterChange('method', '')}
                                                        className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${!filters.method ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                    >
                                                        All Methods
                                                        {!filters.method && <CheckIcon className="w-4 h-4" />}
                                                    </button>
                                                    {uniqueMethods.map(method => (
                                                        <button
                                                            key={method}
                                                            onClick={() => handleFilterChange('method', method)}
                                                            className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${filters.method === method ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                        >
                                                            {method}
                                                            {filters.method === method && <CheckIcon className="w-4 h-4" />}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>

                                        {/* Customer Filter */}
                                        <div className="space-y-1.5 relative" data-filter-dropdown>
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider ml-0.5">Customer / Party</label>
                                            <button
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'customer' ? null : 'customer')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate ${filters.customer ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                                                    {filters.customer || 'All Customers'}
                                                </span>
                                                <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${filterDropdownOpen === 'customer' ? 'rotate-180' : ''}`} />
                                            </button>

                                            {filterDropdownOpen === 'customer' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg max-h-60 flex flex-col w-full">
                                                    <div className="p-2 border-b border-gray-100 sticky top-0 bg-white z-10">
                                                        <div className="relative">
                                                            <SearchIcon className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                            <input
                                                                type="text"
                                                                placeholder="Search customers..."
                                                                value={filterSearchInputs.customer}
                                                                onChange={(e) => setFilterSearchInputs(p => ({ ...p, customer: e.target.value }))}
                                                                className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-blue-500"
                                                                onClick={(e) => e.stopPropagation()}
                                                            />
                                                        </div>
                                                    </div>
                                                    <div className="overflow-y-auto flex-1">
                                                        <button
                                                            onClick={() => handleFilterChange('customer', '')}
                                                            className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${!filters.customer ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                        >
                                                            All Customers
                                                            {!filters.customer && <CheckIcon className="w-4 h-4" />}
                                                        </button>
                                                        {uniqueCustomers.filter(customer => customer.toLowerCase().includes(filterSearchInputs.customer.toLowerCase())).map(customer => (
                                                            <button
                                                                key={customer}
                                                                onClick={() => handleFilterChange('customer', customer)}
                                                                className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${filters.customer === customer ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                            >
                                                                <span className="truncate">{customer}</span>
                                                                {filters.customer === customer && <CheckIcon className="w-4 h-4 flex-shrink-0" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Bank Name Filter */}
                                        <div className="space-y-1.5 relative" data-filter-dropdown>
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider ml-0.5">Bank / Provider</label>
                                            <button
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'bankName' ? null : 'bankName')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate ${filters.bankName ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                                                    {filters.bankName || 'All Banks'}
                                                </span>
                                                <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${filterDropdownOpen === 'bankName' ? 'rotate-180' : ''}`} />
                                            </button>

                                            {filterDropdownOpen === 'bankName' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg max-h-60 flex flex-col w-full">
                                                    <div className="p-2 border-b border-gray-100 sticky top-0 bg-white z-10">
                                                        <div className="relative">
                                                            <SearchIcon className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                            <input
                                                                type="text"
                                                                placeholder="Search banks..."
                                                                value={filterSearchInputs.bankName}
                                                                onChange={(e) => setFilterSearchInputs(p => ({ ...p, bankName: e.target.value }))}
                                                                className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-blue-500"
                                                                onClick={(e) => e.stopPropagation()}
                                                            />
                                                        </div>
                                                    </div>
                                                    <div className="overflow-y-auto flex-1">
                                                        <button
                                                            onClick={() => handleFilterChange('bankName', '')}
                                                            className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${!filters.bankName ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                        >
                                                            All Banks
                                                            {!filters.bankName && <CheckIcon className="w-4 h-4" />}
                                                        </button>
                                                        {uniqueBanks.filter(bank => bank.toLowerCase().includes(filterSearchInputs.bankName.toLowerCase())).map(bank => (
                                                            <button
                                                                key={bank}
                                                                onClick={() => handleFilterChange('bankName', bank)}
                                                                className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${filters.bankName === bank ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                            >
                                                                <span className="truncate">{bank}</span>
                                                                {filters.bankName === bank && <CheckIcon className="w-4 h-4 flex-shrink-0" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Branch Filter */}
                                        <div className="space-y-1.5 relative" data-filter-dropdown>
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider ml-0.5">Branch</label>
                                            <button
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'branch' ? null : 'branch')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate ${filters.branch ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                                                    {filters.branch || 'All Branches'}
                                                </span>
                                                <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${filterDropdownOpen === 'branch' ? 'rotate-180' : ''}`} />
                                            </button>

                                            {filterDropdownOpen === 'branch' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg max-h-60 flex flex-col w-full">
                                                    <div className="p-2 border-b border-gray-100 sticky top-0 bg-white z-10">
                                                        <div className="relative">
                                                            <SearchIcon className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                            <input
                                                                type="text"
                                                                placeholder="Search branches..."
                                                                value={filterSearchInputs.branch}
                                                                onChange={(e) => setFilterSearchInputs(p => ({ ...p, branch: e.target.value }))}
                                                                className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-blue-500"
                                                                onClick={(e) => e.stopPropagation()}
                                                            />
                                                        </div>
                                                    </div>
                                                    <div className="overflow-y-auto flex-1">
                                                        <button
                                                            onClick={() => handleFilterChange('branch', '')}
                                                            className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${!filters.branch ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                        >
                                                            All Branches
                                                            {!filters.branch && <CheckIcon className="w-4 h-4" />}
                                                        </button>
                                                        {uniqueBranches.filter(branch => branch.toLowerCase().includes(filterSearchInputs.branch.toLowerCase())).map(branch => (
                                                            <button
                                                                key={branch}
                                                                onClick={() => handleFilterChange('branch', branch)}
                                                                className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center justify-between ${filters.branch === branch ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                                                            >
                                                                <span className="truncate">{branch}</span>
                                                                {filters.branch === branch && <CheckIcon className="w-4 h-4 flex-shrink-0" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                    </div>

                                    <div className="mt-6 pt-4 border-t border-gray-50 flex justify-end">
                                        <button
                                            onClick={() => setShowFilterPanel(false)}
                                            className="px-6 py-2 bg-gray-900 hover:bg-gray-800 text-white text-sm font-bold rounded-xl transition-colors shadow-sm"
                                        >
                                            Apply Filters
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Report Button */}
                        <button
                            onClick={() => setShowReport(true)}
                            className="flex-1 md:flex-none w-full md:w-auto flex justify-center items-center gap-2 px-4 py-2 bg-white border border-gray-200 text-gray-600 rounded-xl hover:bg-gray-50 hover:border-gray-300 transition-all shadow-sm active:scale-95 h-[42px]"
                        >
                            <BarChartIcon className="w-4 h-4 text-gray-400 hidden sm:block" />
                            <span className="text-sm font-medium">Report</span>
                        </button>

                        <button
                            onClick={() => setShowAddModal(true)}
                            className="flex-1 md:flex-none w-full md:w-auto justify-center px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/20 transition-all transform active:scale-95 flex items-center gap-2 text-sm h-[42px]"
                        >
                            <PlusIcon className="w-4 h-4" /> <span>Add Collection</span>
                        </button>
                    </div>
                </div>
            )}

            {!showAddModal && (
                <div className="space-y-4">
                    {/* Bulk Action Bar */}
                    {selectedItems.size > 0 && (
                        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200/80 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-4 animate-in fade-in duration-200">
                            <div className="flex items-center gap-3">
                                <span className="inline-flex items-center justify-center bg-blue-600 text-white font-extrabold text-xs px-3 py-1 rounded-full shadow-sm">
                                    {selectedItems.size} Selected
                                </span>
                                <span className="text-xs font-semibold text-gray-700">
                                    Payment Collection entries selected
                                </span>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                                <button
                                    onClick={handleBulkAccept}
                                    disabled={isSubmitting}
                                    className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md shadow-emerald-600/20 transition-all disabled:opacity-50 cursor-pointer"
                                    title="Accept all selected payment requests"
                                >
                                    <CheckIcon className="w-4 h-4" />
                                    <span>Bulk Accept ({selectedItems.size})</span>
                                </button>
                                <button
                                    onClick={handleBulkReject}
                                    disabled={isSubmitting}
                                    className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md shadow-red-600/20 transition-all disabled:opacity-50 cursor-pointer"
                                    title="Reject all selected payment requests"
                                >
                                    <XIcon className="w-4 h-4" />
                                    <span>Bulk Reject ({selectedItems.size})</span>
                                </button>
                                <button
                                    onClick={() => setSelectedItems(new Set())}
                                    className="px-3.5 py-2 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 font-semibold text-xs rounded-xl transition-all shadow-sm cursor-pointer"
                                >
                                    Deselect All
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="bg-white/60 backdrop-blur-xl border border-white/50 rounded-2xl shadow-sm overflow-hidden">
                        {/* Table Header Row */}
                        <div className="overflow-x-auto">
                            <table className="sale-mgmt-table hidden md:table">
                                <thead>
                                    <tr>
                                        {selectedItems.size > 0 && (
                                            <th className="sale-mgmt-th w-10 text-center">
                                                <input
                                                    type="checkbox"
                                                    checked={selectableGroups.length > 0 && selectableGroups.every(g => selectedItems.has(g.key))}
                                                    disabled={selectableGroups.length === 0}
                                                    onChange={(e) => {
                                                        if (e.target.checked) {
                                                            setSelectedItems(new Set(selectableGroups.map(g => g.key)));
                                                        } else {
                                                            setSelectedItems(new Set());
                                                        }
                                                    }}
                                                    className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer disabled:opacity-40"
                                                />
                                            </th>
                                        )}
                                        <th className="sale-mgmt-th w-12 text-center">SL</th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('date')}>
                                            <div className="flex items-center">Date {renderSortIcon('date')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('receiptNo')}>
                                            <div className="flex items-center">Receipt No {renderSortIcon('receiptNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('customerName')}>
                                            <div className="flex items-center">Party {renderSortIcon('customerName')}</div>
                                        </th>
                                        <th className="sale-mgmt-th">Location</th>
                                        <th className="sale-mgmt-th">Payment Method</th>
                                        <th className="sale-mgmt-th">Bank Name</th>
                                        <th className="sale-mgmt-th">Branch</th>
                                        <th className="sale-mgmt-th">Account Number</th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('amount')}>
                                            <div className="flex items-center justify-center">Amount {renderSortIcon('amount')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('status')}>
                                            <div className="flex items-center justify-center">Status {renderSortIcon('status')}</div>
                                        </th>
                                        {canShowEntryBy && (
                                            <th className="sale-mgmt-th text-center">Entry By</th>
                                        )}
                                        <th className="sale-mgmt-th text-center">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {isLoading ? (
                                        Array(5).fill(0).map((_, i) => (
                                            <tr key={i} className="animate-pulse">
                                                <td colSpan={(selectedItems.size > 0 ? 1 : 0) + 12 + (canShowEntryBy ? 1 : 0)} className="px-6 py-12 text-center">
                                                    <div className="flex flex-col items-center gap-2">
                                                        <div className="w-12 h-12 bg-blue-50 rounded-full flex items-center justify-center">
                                                            <DollarSignIcon className="w-6 h-6 text-blue-500" />
                                                        </div>
                                                        <p className="text-gray-500 font-medium">Loading transaction history...</p>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    ) : displayedGroups.length > 0 ? (
                                        paginatedGroups.map((group, index) => {
                                            const sl = (currentPage - 1) * pageSize + index + 1;
                                            const isMultiple = group.items.length > 1;
                                            const isExpanded = !collapsedRows.has(group.key);
                                            const paidAmount = group.items.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
                                            const groupDiscount = group.items.reduce((sum, item) => sum + (parseFloat(item.discount) || 0), 0);
                                            const totalAmount = paidAmount;

                                            return (
                                                <tr
                                                    key={group.key}
                                                    onMouseDown={() => handleLongPressStart(group)}
                                                    onMouseUp={handleLongPressEnd}
                                                    onMouseLeave={handleLongPressEnd}
                                                    onTouchStart={() => handleLongPressStart(group)}
                                                    onTouchEnd={handleLongPressEnd}
                                                    onTouchMove={handleLongPressEnd}
                                                    onClick={(e) => {
                                                        if (isLongPressRef.current) {
                                                            e.stopPropagation();
                                                            return;
                                                        }
                                                        if (selectedItems.size > 0) {
                                                            e.stopPropagation();
                                                            if (!canUserActOnGroup(group)) return;
                                                            const newSelected = new Set(selectedItems);
                                                            if (newSelected.has(group.key)) {
                                                                newSelected.delete(group.key);
                                                            } else {
                                                                newSelected.add(group.key);
                                                            }
                                                            setSelectedItems(newSelected);
                                                            return;
                                                        }
                                                        if (isMultiple) toggleRowExpansion(group.key);
                                                    }}
                                                    className={`hover:bg-blue-50/50 transition-all group border-b border-gray-50 last:border-0 align-middle select-none ${isMultiple ? 'cursor-pointer' : ''} ${isExpanded ? 'bg-blue-50/30' : ''} ${selectedItems.has(group.key) ? 'bg-blue-50/70 font-medium' : ''} ${highlightId && ((group.receiptNo && String(group.receiptNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim()) || (group.ids && group.ids.some(id => String(id) === String(highlightId)))) ? "notif-row-highlight" : ""}`}
                                                    ref={el => { if (group.receiptNo) rowRefs.current[group.receiptNo] = el; }}
                                                    style={highlightId && ((group.receiptNo && String(group.receiptNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim()) || (group.ids && group.ids.some(id => String(id) === String(highlightId)))) ? { borderLeft: '5px solid #f59e0b' } : undefined}
                                                >
                                                    {selectedItems.size > 0 && (
                                                        <td className="px-3 py-4 w-10 text-center" onClick={(e) => e.stopPropagation()}>
                                                            {canUserActOnGroup(group) ? (
                                                                <input
                                                                    type="checkbox"
                                                                    checked={selectedItems.has(group.key)}
                                                                    onChange={(e) => {
                                                                        const newSelected = new Set(selectedItems);
                                                                        if (e.target.checked) {
                                                                            newSelected.add(group.key);
                                                                        } else {
                                                                            newSelected.delete(group.key);
                                                                        }
                                                                        setSelectedItems(newSelected);
                                                                    }}
                                                                    className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                                />
                                                            ) : (
                                                                <span className="text-gray-300 text-xs select-none" title="Not available for approval by you">—</span>
                                                            )}
                                                        </td>
                                                    )}
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} text-center whitespace-nowrap`}>
                                                        <div className="text-xs font-bold text-gray-500">{sl}</div>
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        <div className="text-sm font-medium text-gray-600 leading-tight">{formatDate(group.date)}</div>
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        <div className="text-sm font-semibold text-blue-600 leading-tight">{group.receiptNo || '—'}</div>
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        <div className="flex flex-col gap-1 items-start">
                                                            <div className="text-sm font-semibold text-gray-800 leading-tight truncate max-w-[200px]">{group.companyName || group.customerName}</div>
                                                            {group.partyType && (
                                                                <span className={`inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded tracking-wide ${group.partyType === 'Party Customer'
                                                                    ? 'bg-amber-50 text-amber-700 border border-amber-200/60'
                                                                    : 'bg-blue-50 text-blue-700 border border-blue-200/60'
                                                                    }`}>
                                                                    {group.partyType}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        <div className="text-sm text-gray-500 leading-tight truncate max-w-[150px]">{group.customerAddress || '—'}</div>
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        {isMultiple && !isExpanded ? (
                                                            <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 border border-blue-100/50 rounded text-[9px] font-bold uppercase tracking-wider">Multiple</span>
                                                        ) : (
                                                            <div className="flex flex-col gap-1">
                                                                {group.items.map((item, idx) => (
                                                                    <div key={idx} className={`text-sm text-gray-800 font-bold leading-tight ${idx < group.items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                        {item.method || '—'}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        {isMultiple && !isExpanded ? (
                                                            <span className="px-1.5 py-0.5 bg-gray-50 text-gray-500 border border-gray-100 rounded text-[9px] font-bold uppercase tracking-wider">Multiple</span>
                                                        ) : (
                                                            <div className="flex flex-col gap-1">
                                                                {group.items.map((item, idx) => (
                                                                    <div key={idx} className={`text-sm font-semibold text-gray-700 leading-tight ${idx < group.items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                        {item.method === 'Cash' ? (item.receiveBy || '—') : (item.bankName || '—')}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        {isMultiple && !isExpanded ? (
                                                            <span className="text-[13px] font-semibold text-gray-400">—</span>
                                                        ) : (
                                                            <div className="flex flex-col gap-1">
                                                                {group.items.map((item, idx) => (
                                                                    <div key={idx} className={`text-sm font-semibold text-gray-800 leading-tight ${idx < group.items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                        {item.method === 'Cash' ? (item.place || '—') : (item.branch || '—')}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap`}>
                                                        {isMultiple && !isExpanded ? (
                                                            <span className="text-[13px] font-semibold text-gray-400">—</span>
                                                        ) : (
                                                            <div className="flex flex-col gap-1">
                                                                {group.items.map((item, idx) => (
                                                                    <div key={idx} className={`text-sm font-semibold text-gray-800 font-mono leading-tight ${idx < group.items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                        {item.accountNo || '—'}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} whitespace-nowrap text-center`}>
                                                        {isMultiple && !isExpanded ? (
                                                            <div className="flex flex-col items-center gap-1">
                                                                <div className="inline-block px-3 py-0.5 bg-blue-50 text-blue-700 rounded-lg border border-blue-100/50 text-sm font-black">
                                                                    ৳{Number(totalAmount).toLocaleString('en-IN')}
                                                                </div>
                                                                {groupDiscount > 0 && (
                                                                    <span className="inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded tracking-wide bg-rose-50 text-rose-700 border border-rose-200/60">
                                                                        Discount ({Number(groupDiscount).toLocaleString('en-IN')})
                                                                    </span>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <div className="flex flex-col gap-1 items-center">
                                                                {group.items.map((item, idx) => {
                                                                    const itemTotal = parseFloat(item.amount) || 0;
                                                                    const itemDisc = parseFloat(item.discount) || 0;
                                                                    return (
                                                                        <div key={idx} className={`flex flex-col items-center ${idx < group.items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                            <div className="text-sm font-black text-gray-900 leading-tight">
                                                                                ৳{Number(itemTotal).toLocaleString('en-IN')}
                                                                            </div>
                                                                            {itemDisc > 0 && (
                                                                                <span className="inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded tracking-wide bg-rose-50 text-rose-700 border border-rose-200/60 mt-0.5">
                                                                                    Discount ({Number(itemDisc).toLocaleString('en-IN')})
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} text-center whitespace-nowrap`}>
                                                        {group.isEdited === true ? (
                                                            <span className="px-2.5 py-1 bg-amber-50 text-amber-700 rounded-full text-xs font-bold border border-amber-200/60 inline-flex items-center gap-1 shadow-sm">
                                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                                                Edit Requested
                                                            </span>
                                                        ) : (
                                                            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${
                                                                group.status === 'Requested' 
                                                                    ? (getStatusBadgeText(group) === 'Pending 2nd Approval'
                                                                        ? 'bg-blue-50 text-blue-700 border border-blue-200/60'
                                                                        : 'bg-amber-50 text-amber-700 border border-amber-200/60')
                                                                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                                                            }`}>
                                                                {getStatusBadgeText(group)}
                                                            </span>
                                                        )}
                                                    </td>
                                                    {canShowEntryBy && (
                                                        <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} text-center whitespace-nowrap`}>
                                                            <div className="flex flex-col items-center gap-0.5">
                                                                <span className="text-xs font-semibold text-gray-700">
                                                                    {getEntryByName(group.entryBy, group.entryByName)}
                                                                </span>
                                                                {(group.editedBy || group.editedByName) &&
                                                                    (group.editedBy || '').toLowerCase() !== 'admin' &&
                                                                    (group.editedByName || '').toLowerCase() !== 'admin' &&
                                                                    (group.items?.[0]?.editedByRole || '').toLowerCase() !== 'admin' &&
                                                                    (group.isEdited || !group.items?.[0]?.originalData) && (
                                                                        <span className="text-[10px] text-amber-600 font-medium">
                                                                            ✎ {getEditedByName(group.editedBy, group.editedByName)}
                                                                        </span>
                                                                    )}
                                                                {(group.items?.[0]?.smApprovedByName || group.items?.[0]?.smApprovedBy || group.smApprovedByName || group.smApprovedBy) && (
                                                                    <span className="text-[10px] text-blue-600 font-medium" title="1st Approval">
                                                                        ✓ {getFirstNameFromIdentifier(group.items?.[0]?.smApprovedByName || group.items?.[0]?.smApprovedBy || group.smApprovedByName || group.smApprovedBy)}
                                                                    </span>
                                                                )}
                                                                {(group.items?.[0]?.approvedByName || group.items?.[0]?.approvedBy || group.approvedByName || group.approvedBy) && (
                                                                    <span className="text-[10px] text-emerald-600 font-semibold" title="Final Approval">
                                                                        ✓✓ {getFirstNameFromIdentifier(group.items?.[0]?.approvedByName || group.items?.[0]?.approvedBy || group.approvedByName || group.approvedBy)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                    )}
                                                    <td className={`px-3 ${!isExpanded ? 'py-4' : 'py-3'} text-center`} onClick={(e) => e.stopPropagation()}>
                                                        <div className="flex items-center justify-center gap-1.5">
                                                            <button
                                                                onClick={() => handleGenerateReceipt(group.items[0], totalAmount, group.items)}
                                                                className="p-1 hover:bg-emerald-50 text-gray-400 hover:text-emerald-600 rounded transition-colors"
                                                                title="Money Receipt"
                                                            >
                                                                <FileTextIcon className="w-5 h-5" />
                                                            </button>
                                                            {(canEdit || (group.status === 'Requested' && canEditBeforeApproval(group))) && (
                                                                <button
                                                                    onClick={() => handleEditInitiation(group.items[0])}
                                                                    className="p-1 hover:bg-blue-50 text-gray-400 hover:text-blue-600 rounded transition-colors"
                                                                    title="Edit Receipt"
                                                                >
                                                                    <EditIcon className="w-5 h-5" />
                                                                </button>
                                                            )}
                                                            {((group.status === 'Requested' ? showRequestedApprovalButtons(group) : (group.isEdited === true && (canApproveEditRequest || canApprove)))) && (
                                                                <>
                                                                    <button
                                                                        onClick={() => handleStatusUpdate(group, 'Accepted')}
                                                                        className="p-1 hover:bg-emerald-50 text-gray-400 hover:text-emerald-600 rounded transition-colors"
                                                                        title={group.items?.[0]?.smApproved === true || group.smApproved === true ? "Accept (Final Approval)" : "Accept (1st Approval)"}
                                                                    >
                                                                        <CheckIcon className="w-5 h-5" />
                                                                    </button>
                                                                    <button
                                                                        onClick={() => handleStatusUpdate(group, 'Rejected')}
                                                                        className="p-1 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded transition-colors"
                                                                        title="Reject Collection"
                                                                    >
                                                                        <XIcon className="w-5 h-5" />
                                                                    </button>
                                                                </>
                                                            )}
                                                            {group.status !== 'Requested' && !group.isEdited && canDelete && (
                                                                <button
                                                                    onClick={() => handleDeletePayment(group.items[0])}
                                                                    className="p-1 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded transition-colors"
                                                                    title="Delete Receipt"
                                                                >
                                                                    <TrashIcon className="w-5 h-5" />
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    ) : (
                                        <tr>
                                            <td colSpan={(selectedItems.size > 0 ? 1 : 0) + 12 + (canShowEntryBy ? 1 : 0)} className="px-6 py-12 text-center">
                                                <div className="flex flex-col items-center gap-2">
                                                    <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center">
                                                        <SearchIcon className="w-6 h-6 text-gray-400" />
                                                    </div>
                                                    {isRequestedOnly ? (
                                                        <>
                                                            <p className="text-gray-800 font-semibold text-sm">No pending payment requests</p>
                                                            <p className="text-xs text-gray-400 max-w-sm">All requested payment collections have been accepted or processed.</p>
                                                            <button
                                                                onClick={() => { setIsRequestedOnly(false); setIsEditRequestedOnly(false); }}
                                                                className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors border border-blue-200 shadow-sm"
                                                            >
                                                                View All Collections →
                                                            </button>
                                                        </>
                                                    ) : isEditRequestedOnly ? (
                                                        <>
                                                            <p className="text-gray-800 font-semibold text-sm">No pending edit requests</p>
                                                            <button
                                                                onClick={() => { setIsRequestedOnly(false); setIsEditRequestedOnly(false); }}
                                                                className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors border border-blue-200 shadow-sm"
                                                            >
                                                                View All Collections →
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <p className="text-gray-500 font-medium">No payments found</p>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Card View */}
                        <div className="block md:hidden px-1 py-4 space-y-3">
                            {isLoading ? (
                                Array(3).fill(0).map((_, i) => (
                                    <div key={i} className="animate-pulse bg-white border border-gray-100 rounded-xl p-4 space-y-3">
                                        <div className="h-4 bg-gray-200 rounded w-1/3"></div>
                                        <div className="h-6 bg-gray-200 rounded w-full"></div>
                                        <div className="h-4 bg-gray-200 rounded w-1/2"></div>
                                    </div>
                                ))
                            ) : displayedGroups.length > 0 ? (
                                paginatedGroups.map((group) => {
                                    const isExpanded = expandedMobileCards === group.key;
                                    const paidAmount = group.items.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
                                    const groupDiscount = group.items.reduce((sum, item) => sum + (parseFloat(item.discount) || 0), 0);
                                    const totalAmount = paidAmount;
                                    const displayCustomerId = group.readableCustomerId || rawCustomers.find(c => String(c._id) === String(group.customerId) || (c.companyName && group.companyName && c.companyName.trim().toLowerCase() === group.companyName.trim().toLowerCase()))?.customerId;

                                    return (
                                        <div
                                            key={group.key}
                                            className={`mobile-card transition-all duration-300 select-none ${isExpanded ? 'expanded' : 'collapsed'} ${selectedItems.has(group.key) ? 'ring-2 ring-blue-500 bg-blue-50/30' : ''}`}
                                            onMouseDown={() => handleLongPressStart(group)}
                                            onMouseUp={handleLongPressEnd}
                                            onMouseLeave={handleLongPressEnd}
                                            onTouchStart={() => handleLongPressStart(group)}
                                            onTouchEnd={handleLongPressEnd}
                                            onTouchMove={handleLongPressEnd}
                                            onClick={(e) => {
                                                if (isLongPressRef.current) {
                                                    e.stopPropagation();
                                                    return;
                                                }
                                                if (selectedItems.size > 0) {
                                                    e.stopPropagation();
                                                    if (!canUserActOnGroup(group)) return;
                                                    const newSelected = new Set(selectedItems);
                                                    if (newSelected.has(group.key)) {
                                                        newSelected.delete(group.key);
                                                    } else {
                                                        newSelected.add(group.key);
                                                    }
                                                    setSelectedItems(newSelected);
                                                    return;
                                                }
                                                setExpandedMobileCards(isExpanded ? null : group.key);
                                            }}
                                        >
                                            <div className={`mobile-card-header !flex-col !items-stretch gap-1.5 ${isExpanded ? '!mb-3' : '!mb-0'}`}>
                                                {/* Line 1: ID at top & Customer Type Tag on top of amount */}
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-2">
                                                        {selectedItems.size > 0 && (
                                                            <div onClick={(e) => e.stopPropagation()} className="flex items-center">
                                                                {canUserActOnGroup(group) ? (
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={selectedItems.has(group.key)}
                                                                        onChange={(e) => {
                                                                            const newSelected = new Set(selectedItems);
                                                                            if (e.target.checked) {
                                                                                newSelected.add(group.key);
                                                                            } else {
                                                                                newSelected.delete(group.key);
                                                                            }
                                                                            setSelectedItems(newSelected);
                                                                        }}
                                                                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                                    />
                                                                ) : (
                                                                    <span className="text-gray-300 text-xs select-none">—</span>
                                                                )}
                                                            </div>
                                                        )}
                                                        <span className="text-xs font-semibold text-gray-400">
                                                            ID: {displayCustomerId || '—'}
                                                        </span>
                                                    </div>
                                                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                                                        (group.partyType || group.customerType) === 'Party Customer'
                                                            ? 'bg-purple-50 text-purple-700 border border-purple-100'
                                                            : 'bg-blue-50 text-blue-700 border border-blue-100'
                                                    }`}>
                                                        {group.partyType || group.customerType || 'General Customer'}
                                                    </span>
                                                </div>

                                                {/* Line 2: Company / Customer Name on left & Amount on right */}
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex-1 min-w-0 pr-2">
                                                        <div className="font-black text-gray-900 text-sm tracking-tight truncate">
                                                            {group.companyName || group.customerName}
                                                        </div>
                                                        {group.customerName && group.companyName && group.customerName !== group.companyName && (
                                                            <div className="text-[11px] text-gray-500 font-medium truncate mt-0.5">
                                                                {group.customerName}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="shrink-0 text-right">
                                                        <span className="font-black text-blue-600 text-sm">
                                                            ৳{Number(totalAmount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Line 3: Date & Receipt No on left & Status Badge on right */}
                                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                                    <div className="text-[10px] text-gray-500 truncate">
                                                        {formatDate(group.date)} | {group.receiptNo || '—'}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                        {groupDiscount > 0 && (
                                                            <span className="text-[9px] px-1.5 py-0.5 bg-rose-50 text-rose-700 border border-rose-200/60 rounded font-bold">
                                                                Discount ({Number(groupDiscount).toLocaleString('en-IN')})
                                                            </span>
                                                        )}
                                                        {group.items.length > 1 && (
                                                            <span className="text-[9px] px-1.5 py-0.5 bg-blue-50 text-blue-600 rounded-full font-bold">
                                                                {group.items.length} Items
                                                            </span>
                                                        )}
                                                        {group.isEdited === true ? (
                                                            <span className="text-[9px] px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200/60 rounded-full font-bold">
                                                                Edit Requested
                                                            </span>
                                                        ) : (
                                                            <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${
                                                                group.status === 'Requested'
                                                                    ? (group.items?.[0]?.smApproved === true || group.smApproved === true
                                                                        ? 'bg-blue-50 text-blue-700 border border-blue-200/60'
                                                                        : 'bg-amber-50 text-amber-700 border border-amber-200/60')
                                                                    : (group.status === 'Rejected'
                                                                        ? 'bg-red-50 text-red-700 border border-red-200/60'
                                                                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200/60')
                                                            }`}>
                                                                {getStatusBadgeText(group)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {isExpanded && (
                                                <div className="animate-in slide-in-from-top-2 duration-300">
                                                    <div className="space-y-4 mt-4">
                                                        {group.items.map((item, idx) => (
                                                            <div key={idx} className={`space-y-2 ${idx < group.items.length - 1 ? 'border-b border-gray-100 pb-4' : ''}`}>
                                                                <div className="mobile-card-row">
                                                                    <span className="mobile-card-label">Location:</span>
                                                                    <span className="mobile-card-value line-clamp-1">{group.customerAddress || '—'}</span>
                                                                </div>
                                                                <div className="mobile-card-row">
                                                                    <span className="mobile-card-label">Method:</span>
                                                                    <span className="mobile-card-value font-bold text-gray-900">{item.method || '—'}</span>
                                                                </div>
                                                                <div className="mobile-card-row">
                                                                    <span className="mobile-card-label">{item.method === 'Cash' ? 'Receive By' : 'Bank Name'}:</span>
                                                                    <span className="mobile-card-value line-clamp-1">{item.method === 'Cash' ? (item.receiveBy || '—') : (item.bankName || '—')}</span>
                                                                </div>
                                                                <div className="mobile-card-row">
                                                                    <span className="mobile-card-label">{item.method === 'Cash' ? 'Place' : 'Branch'}:</span>
                                                                    <span className="mobile-card-value line-clamp-1">{item.method === 'Cash' ? (item.place || '—') : (item.branch || '—')}</span>
                                                                </div>
                                                                <div className="mobile-card-row">
                                                                    <span className="mobile-card-label">Account No:</span>
                                                                    <span className="mobile-card-value font-mono">{item.accountNo || '—'}</span>
                                                                </div>
                                                                <div className="mobile-card-row">
                                                                    <span className="mobile-card-label text-blue-600">Amount:</span>
                                                                    <div className="flex flex-col items-end">
                                                                        <span className="mobile-card-value font-black text-blue-600">
                                                                            ৳{Number(parseFloat(item.amount) || 0).toLocaleString('en-IN')}
                                                                        </span>
                                                                        {parseFloat(item.discount) > 0 && (
                                                                            <span className="text-[9px] text-rose-700 bg-rose-50 border border-rose-200/60 px-1 rounded font-bold mt-0.5">
                                                                                Discount ({Number(item.discount).toLocaleString('en-IN')})
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>

                                                                {canShowEntryBy && idx === group.items.length - 1 && (
                                                                    <div className="mobile-card-row">
                                                                        <span className="mobile-card-label">Entry By:</span>
                                                                        <div className="flex flex-col items-end">
                                                                            <span className="mobile-card-value font-semibold text-gray-700">
                                                                                {getEntryByName(group.entryBy, group.entryByName)}
                                                                            </span>
                                                                            {(group.editedBy || group.editedByName) &&
                                                                                (group.editedBy || '').toLowerCase() !== 'admin' &&
                                                                                (group.editedByName || '').toLowerCase() !== 'admin' &&
                                                                                (group.items?.[0]?.editedByRole || '').toLowerCase() !== 'admin' &&
                                                                                (group.isEdited || !group.items?.[0]?.originalData) && (
                                                                                    <span className="text-[10px] text-amber-600 font-medium">
                                                                                        ✎ {getEditedByName(group.editedBy, group.editedByName)}
                                                                                    </span>
                                                                                )}
                                                                            {(group.items?.[0]?.smApprovedByName || group.items?.[0]?.smApprovedBy || group.smApprovedByName || group.smApprovedBy) && (
                                                                                <span className="text-[10px] text-blue-600 font-medium" title="1st Approval">
                                                                                    ✓ {getFirstNameFromIdentifier(group.items?.[0]?.smApprovedByName || group.items?.[0]?.smApprovedBy || group.smApprovedByName || group.smApprovedBy)}
                                                                                </span>
                                                                            )}
                                                                            {(group.items?.[0]?.approvedByName || group.items?.[0]?.approvedBy || group.approvedByName || group.approvedBy) && (
                                                                                <span className="text-[10px] text-emerald-600 font-semibold" title="Final Approval">
                                                                                    ✓✓ {getFirstNameFromIdentifier(group.items?.[0]?.approvedByName || group.items?.[0]?.approvedBy || group.approvedByName || group.approvedBy)}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                )}

                                                                {canManage && (
                                                                    <div className="mobile-card-actions pt-2">
                                                                        {(canEdit || (group.status === 'Requested' && canEditBeforeApproval(group))) && (
                                                                            <button
                                                                                onClick={(e) => { e.stopPropagation(); handleEditInitiation(item); }}
                                                                                className="flex items-center justify-center gap-1.5 py-2 bg-blue-50 text-blue-600 rounded-lg text-xs font-bold flex-1 hover:bg-blue-100 transition-colors"
                                                                            >
                                                                                <EditIcon className="w-4 h-4" /> Edit
                                                                            </button>
                                                                        )}
                                                                        {group.status !== 'Requested' && !group.isEdited && canDelete && (
                                                                            <button
                                                                                onClick={(e) => { e.stopPropagation(); handleDeletePayment(item); }}
                                                                                className="flex items-center justify-center gap-1.5 py-2 bg-red-50 text-red-600 rounded-lg text-xs font-bold px-4 hover:bg-red-100 transition-colors"
                                                                            >
                                                                                <TrashIcon className="w-4 h-4" />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ))}

                                                        {/* Card-level actions */}
                                                        <div className="mobile-card-actions pt-3 border-t border-gray-100 flex flex-wrap gap-2">
                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    handleGenerateReceipt(group.items[0], totalAmount, group.items);
                                                                }}
                                                                className="flex items-center justify-center gap-1.5 py-2.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-xl text-xs font-bold flex-1 transition-colors"
                                                            >
                                                                <FileTextIcon className="w-4 h-4" /> Money Receipt
                                                            </button>
                                                            {((group.status === 'Requested' ? showRequestedApprovalButtons(group) : (group.isEdited === true && (canApproveEditRequest || canApprove)))) && (
                                                                <>
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleStatusUpdate(group, 'Accepted');
                                                                        }}
                                                                        className="flex items-center justify-center gap-1.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold px-3 transition-colors shadow-sm"
                                                                        title={group.items?.[0]?.smApproved === true || group.smApproved === true ? "Accept (Final Approval)" : "Accept (1st Approval)"}
                                                                    >
                                                                        <CheckIcon className="w-4 h-4" />
                                                                        <span>{group.items?.[0]?.smApproved === true || group.smApproved === true ? "Accept (2nd)" : "Accept (1st)"}</span>
                                                                    </button>
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleStatusUpdate(group, 'Rejected');
                                                                        }}
                                                                        className="flex items-center justify-center gap-1.5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold px-3 transition-colors shadow-sm"
                                                                        title="Reject Collection"
                                                                    >
                                                                        <XIcon className="w-4 h-4" />
                                                                        <span>Reject</span>
                                                                    </button>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })) : (
                                <div className="text-center py-8">
                                    <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-gray-50 mb-3">
                                        <SearchIcon className="w-6 h-6 text-gray-400" />
                                    </div>
                                    {isRequestedOnly ? (
                                        <div className="flex flex-col items-center gap-1">
                                            <p className="text-gray-800 font-semibold text-sm">No pending payment requests</p>
                                            <p className="text-xs text-gray-400 max-w-xs">All requested payment collections have been accepted.</p>
                                            <button
                                                onClick={() => { setIsRequestedOnly(false); setIsEditRequestedOnly(false); }}
                                                className="mt-2 px-3 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200"
                                            >
                                                View All Collections →
                                            </button>
                                        </div>
                                    ) : (
                                        <p className="text-gray-500 font-medium">No payments found</p>
                                    )}
                                </div>
                            )}
                        </div>

                        <PaginationBar
                            currentPage={currentPage}
                            pageSize={pageSize}
                            totalItems={displayedGroups.length}
                            totalUnfiltered={payments.length}
                            onPageChange={setCurrentPage}
                            onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
                            pageSizeOptions={['all', 15, 30, 50, 100]}
                            itemName="Collections"
                        />
                    </div>
                </div>
            )}

            {/* Add Collection Card (Style Match with Add Customer) */}
            {showAddModal && (
                <div className="payment-form-container">

                    <div className="payment-form-header">
                        <div>
                            <h3 className="payment-form-title">{isEditMode ? 'Update Collection Entry' : 'New Collection Entry'}</h3>
                            <p className="text-xs text-gray-500 font-medium italic">Record a payment from a customer or party</p>
                        </div>
                        <button
                            onClick={() => {
                                setShowAddModal(false);
                                resetNewPayment();
                            }}
                            className="payment-form-close"
                        >
                            <XIcon className="w-6 h-6" />
                        </button>
                    </div>

                    <form
                        onSubmit={isEditMode ? handleUpdateCollection : handleAddCollection}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                e.preventDefault();
                            }
                        }}
                        className="grid grid-cols-1 md:grid-cols-2 gap-6 relative z-10"
                    >
                        <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
                            {/* Row 1: Date, Customer, Total Balance, Total Collection */}
                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 ml-1">Collection Date</label>
                                <CustomDatePicker
                                    value={newPayment.date}
                                    onChange={(e) => setNewPayment(prev => ({ ...prev, date: e.target.value }))}
                                    compact={false}
                                />
                            </div>

                            <div ref={customerDropdownRef} className="space-y-2 relative">
                                <label className="text-sm font-medium text-gray-700 ml-1">Select Customer / Party</label>
                                <div className="relative group">
                                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                        <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                                    </div>
                                    <input
                                        type="text"
                                        placeholder={newPayment.customerId ? (rawCustomers.find(c => c._id === newPayment.customerId)?.companyName || rawCustomers.find(c => c._id === newPayment.customerId)?.customerName || 'Search customer...') : "Search by Company, Name or ID..."}
                                        value={customerSearchQuery}
                                        onChange={(e) => {
                                            setCustomerSearchQuery(e.target.value);
                                            setActiveDropdown('customer');
                                        }}
                                        onFocus={() => setActiveDropdown('customer')}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                const filtered = rawCustomers.filter(c =>
                                                    (c.companyName || '').toLowerCase().includes(customerSearchQuery.toLowerCase()) ||
                                                    (c.customerId || '').toLowerCase().includes(customerSearchQuery.toLowerCase()) ||
                                                    (c.customerName || '').toLowerCase().includes(customerSearchQuery.toLowerCase())
                                                );
                                                if (filtered.length > 0) {
                                                    setNewPayment(prev => ({ ...prev, customerId: filtered[0]._id }));
                                                    setCustomerSearchQuery('');
                                                    setActiveDropdown(null);
                                                }
                                            }
                                        }}
                                        className="payment-form-input pl-10"
                                        autoComplete="off"
                                    />
                                    <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center">
                                        {newPayment.customerId ? (
                                            <span
                                                role="button"
                                                onClick={(e) => { e.stopPropagation(); setNewPayment(prev => ({ ...prev, customerId: '' })); setCustomerSearchQuery(''); setActiveDropdown(null); }}
                                                className="text-gray-400 hover:text-red-500 transition-colors cursor-pointer text-lg leading-none"
                                            >×</span>
                                        ) : (
                                            <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${activeDropdown === 'customer' ? 'rotate-180' : ''}`} />
                                        )}
                                    </div>
                                </div>

                                {activeDropdown === 'customer' && (
                                    <div className="absolute z-[130] left-0 right-0 mt-2 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-60 overflow-y-auto py-2 animate-in slide-in-from-top-2 duration-200">
                                        {rawCustomers
                                            .filter(c =>
                                                (c.companyName || '').toLowerCase().includes(customerSearchQuery.toLowerCase()) ||
                                                (c.customerId || '').toLowerCase().includes(customerSearchQuery.toLowerCase()) ||
                                                (c.customerName || '').toLowerCase().includes(customerSearchQuery.toLowerCase())
                                            )
                                            .length > 0 ? (
                                            rawCustomers
                                                .filter(c =>
                                                    (c.companyName || '').toLowerCase().includes(customerSearchQuery.toLowerCase()) ||
                                                    (c.customerId || '').toLowerCase().includes(customerSearchQuery.toLowerCase()) ||
                                                    (c.customerName || '').toLowerCase().includes(customerSearchQuery.toLowerCase())
                                                )
                                                .map(customer => (
                                                    <button
                                                        key={customer._id}
                                                        type="button"
                                                        data-ignore-action="true"
                                                        onClick={() => {
                                                            setNewPayment(prev => ({ ...prev, customerId: customer._id }));
                                                            setCustomerSearchQuery('');
                                                            setActiveDropdown(null);
                                                        }}
                                                        className="w-full px-5 py-3 text-left hover:bg-blue-50 transition-colors flex items-center justify-between group"
                                                    >
                                                        <div className="flex flex-col">
                                                            <span className="text-sm font-bold text-gray-900 group-hover:text-blue-700">{customer.companyName || customer.customerName}</span>
                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{customer.customerId}</span>
                                                        </div>
                                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${customer.customerType === 'Party Customer' ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'}`}>
                                                            {customer.customerType}
                                                        </span>
                                                    </button>
                                                ))
                                        ) : (
                                            <div className="px-5 py-8 text-center">
                                                <SearchIcon className="w-8 h-8 text-gray-100 mx-auto mb-2" />
                                                <p className="text-sm text-gray-400 font-medium">No customers found</p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 ml-1">Total Balance</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                                        <span className={`font-bold ${currentBalance < 0 ? 'text-emerald-600' : 'text-orange-600'}`}>৳</span>
                                    </div>
                                    <input
                                        type="text"
                                        readOnly
                                        value={(Math.round(currentBalance) || 0).toLocaleString('en-IN')}
                                        title={currentBalance !== Math.round(currentBalance) ? `Exact: ৳${Number(currentBalance.toFixed(2)).toLocaleString('en-IN')}` : undefined}
                                        className={`payment-form-input pl-9 font-bold cursor-default ${currentBalance < 0 ? 'bg-emerald-50/30 text-emerald-700 border-emerald-100' : 'bg-orange-50/30 text-orange-700 border-orange-100'}`}
                                    />
                                    <div className="absolute inset-y-0 right-0 pr-4 flex items-center">
                                        <span className={`text-[10px] font-bold uppercase tracking-widest ${currentBalance < 0 ? 'text-emerald-500' : 'text-orange-400'}`}>
                                            {currentBalance < 0 ? 'Advance' : 'Outstanding'}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 ml-1">Total Collection</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                                        <span className="text-blue-600 font-bold">৳</span>
                                    </div>
                                    <input
                                        type="text"
                                        readOnly
                                        value={totalCollection.toLocaleString('en-IN')}
                                        className="payment-form-input pl-9 font-bold bg-blue-50/30 text-blue-700 border-blue-100 cursor-default"
                                    />
                                    <div className="absolute inset-y-0 right-0 pr-4 flex items-center">
                                        <span className="text-[10px] font-bold text-blue-400 uppercase tracking-widest">Collected</span>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 ml-1 font-bold">Discount (TK)</label>
                                <div className="relative group">
                                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                                        <span className="text-emerald-600 font-bold group-focus-within:scale-110 transition-transform">৳</span>
                                    </div>
                                    <input
                                        type="number"
                                        placeholder="0.00"
                                        value={newPayment.discount}
                                        onChange={(e) => setNewPayment(prev => ({ ...prev, discount: e.target.value }))}
                                        className="payment-form-input pl-9 font-bold text-emerald-700 border-emerald-100 focus:border-emerald-500 focus:ring-emerald-500/20 placeholder:text-emerald-200"
                                    />
                                    <div className="absolute inset-y-0 right-0 pr-4 flex items-center">
                                        <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-widest group-focus-within:text-emerald-500 transition-colors">Special</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Dynamic Payment Items List */}
                        <div className="md:col-span-2 space-y-4 mt-6">
                            <div className="flex justify-end">
                                <button
                                    type="button"
                                    onClick={addPaymentItem}
                                    className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-600 rounded-xl font-bold text-[10px] hover:bg-blue-100 transition-all group border border-blue-100/50 uppercase tracking-widest"
                                >
                                    <PlusIcon className="w-4 h-4 group-hover:rotate-90 transition-transform duration-300" />
                                    <span>Add More Method</span>
                                </button>
                            </div>
                            {newPayment.items.map((item, index) => (
                                <div key={item.id} className="relative p-7 bg-blue-50/10 rounded-3xl border border-blue-100/20 space-y-6 animate-in slide-in-from-top-4 duration-300 group/item">
                                    {newPayment.items.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => removePaymentItem(item.id)}
                                            className="absolute top-5 right-5 p-1.5 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all z-10 opacity-0 group-hover/item:opacity-100"
                                            title="Remove this method"
                                        >
                                            <XIcon className="w-4 h-4" />
                                        </button>
                                    )}
                                    <div className={`grid grid-cols-1 gap-6 ${['Bank Deposit', 'Online Banking', 'Cheque'].includes(item.method)
                                        ? 'md:grid-cols-5'
                                        : (['Cash', 'Mobile Banking'].includes(item.method) ? 'md:grid-cols-4' : 'md:grid-cols-2')
                                        }`}>
                                        <div className="space-y-2 relative" data-dropdown-id={`method-${item.id}`}>
                                            <label className="text-sm font-medium text-gray-700 ml-1">Method</label>
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === `method-${item.id}` ? null : `method-${item.id}`)}
                                                className="payment-form-input w-full flex items-center justify-between group bg-white border-blue-100/50"
                                            >
                                                <span className="font-medium text-gray-700">{item.method}</span>
                                                {item.method && item.method !== 'Cash' ? (
                                                    <span
                                                        role="button"
                                                        onClick={(e) => { e.stopPropagation(); updatePaymentItem(item.id, { method: 'Cash', bankName: '', branch: '', accountNo: '' }); setActiveDropdown(null); }}
                                                        className="ml-1 text-gray-400 hover:text-red-500 transition-colors cursor-pointer text-lg leading-none"
                                                    >×</span>
                                                ) : (
                                                    <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${activeDropdown === `method-${item.id}` ? 'rotate-180' : ''}`} />
                                                )}
                                            </button>
                                            {activeDropdown === `method-${item.id}` && (
                                                <div className="absolute z-[120] left-0 right-0 mt-2 bg-white border border-gray-100 rounded-xl shadow-2xl py-2 animate-in slide-in-from-top-2 duration-200">
                                                    {["Cash", "Bank Deposit", "Online Banking", "Mobile Banking", "Cheque"].map(option => (
                                                        <button
                                                            key={option}
                                                            type="button"
                                                            onClick={() => {
                                                                updatePaymentItem(item.id, { method: option });
                                                                setActiveDropdown(null);
                                                            }}
                                                            className={`w-full px-5 py-3 text-left hover:bg-blue-50 transition-colors text-sm font-medium ${item.method === option ? 'text-blue-600 bg-blue-50/50' : 'text-gray-700'}`}
                                                        >
                                                            {option}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>

                                        {item.method === 'Cash' && (
                                            <>
                                                <div className="space-y-2">
                                                    <label className="text-sm font-medium text-gray-500 ml-1 italic">Receive By</label>
                                                    <input
                                                        type="text"
                                                        placeholder="Receiver name..."
                                                        value={item.receiveBy}
                                                        onChange={(e) => updatePaymentItem(item.id, { receiveBy: e.target.value })}
                                                        className="payment-form-input border-gray-200/50 bg-white/50"
                                                    />
                                                </div>
                                                <div className="space-y-2">
                                                    <label className="text-sm font-medium text-gray-500 ml-1 italic">Place</label>
                                                    <input
                                                        type="text"
                                                        placeholder="Location..."
                                                        value={item.place}
                                                        onChange={(e) => updatePaymentItem(item.id, { place: e.target.value })}
                                                        className="payment-form-input border-gray-200/50 bg-white/50"
                                                    />
                                                </div>
                                            </>
                                        )}

                                        {(['Bank Deposit', 'Online Banking', 'Cheque', 'Mobile Banking'].includes(item.method)) && (
                                            <>
                                                <div className="space-y-2 relative" data-dropdown-id={`bank-${item.id}`}>
                                                    <label className="text-sm font-medium text-blue-700/70 ml-1 text-[11px] uppercase tracking-tighter">
                                                        {item.method === 'Mobile Banking' ? 'Provider' : 'Bank'}
                                                    </label>
                                                    {item.method === 'Mobile Banking' ? (
                                                        <input
                                                            type="text"
                                                            placeholder="bKash, Nagad, etc."
                                                            value={item.bankName || ''}
                                                            onChange={(e) => updatePaymentItem(item.id, { bankName: e.target.value })}
                                                            className="payment-form-input border-blue-200/50 bg-white/50 text-sm py-2"
                                                        />
                                                    ) : (
                                                        <div className="relative group/bank">
                                                            <div className="relative">
                                                                <input
                                                                    type="text"
                                                                    placeholder="Type or Select Bank..."
                                                                    value={item.bankName || ''}
                                                                    onChange={(e) => {
                                                                        updatePaymentItem(item.id, { bankName: e.target.value });
                                                                        setActiveDropdown(`bank-${item.id}`);
                                                                    }}
                                                                    onFocus={() => setActiveDropdown(`bank-${item.id}`)}
                                                                    className="payment-form-input pr-8 text-sm py-2 bg-white/50 border-blue-200/50"
                                                                    autoComplete="off"
                                                                />
                                                                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                                                                    <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${activeDropdown === `bank-${item.id}` ? 'rotate-180' : ''}`} />
                                                                </div>
                                                            </div>
                                                            {activeDropdown === `bank-${item.id}` && (
                                                                <div className="absolute z-[140] left-0 right-0 mt-2 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-52 overflow-y-auto py-1 animate-in slide-in-from-top-2 duration-200">
                                                                    {banks.filter(b => (b.bankName || '').toLowerCase().includes((item.bankName || '').toLowerCase())).length > 0 ? (
                                                                        banks.filter(b => (b.bankName || '').toLowerCase().includes((item.bankName || '').toLowerCase())).map(bank => (
                                                                            <button
                                                                                key={bank._id || bank.bankName}
                                                                                type="button"
                                                                                onMouseDown={(e) => {
                                                                                    e.preventDefault();
                                                                                    const bankAccounts = (bank.branches || []).filter(br => (br.accountNo || '').trim());
                                                                                    const uniqueAccounts = [];
                                                                                    const seenAcc = new Set();
                                                                                    bankAccounts.forEach(br => {
                                                                                        const accKey = br.accountNo.trim().toLowerCase();
                                                                                        if (!seenAcc.has(accKey)) {
                                                                                            seenAcc.add(accKey);
                                                                                            uniqueAccounts.push(br);
                                                                                        }
                                                                                    });
                                                                                    if (uniqueAccounts.length === 1) {
                                                                                        updatePaymentItem(item.id, {
                                                                                            bankName: bank.bankName,
                                                                                            accountNo: uniqueAccounts[0].accountNo || '',
                                                                                            branch: uniqueAccounts[0].branch || ''
                                                                                        });
                                                                                    } else {
                                                                                        updatePaymentItem(item.id, {
                                                                                            bankName: bank.bankName,
                                                                                            accountNo: '',
                                                                                            branch: ''
                                                                                        });
                                                                                    }
                                                                                    setActiveDropdown(null);
                                                                                }}
                                                                                className={`w-full px-4 py-2 text-left text-xs font-semibold hover:bg-blue-50 transition-colors flex items-center justify-between cursor-pointer ${item.bankName === bank.bankName ? 'bg-blue-50/70 text-blue-700' : 'text-gray-700'}`}
                                                                            >
                                                                                <span>{bank.bankName}</span>
                                                                                {item.bankName === bank.bankName && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                                            </button>
                                                                        ))
                                                                    ) : (
                                                                        <div className="px-4 py-2.5 text-left text-xs text-gray-400 font-medium">Type custom bank name</div>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="space-y-2 relative" data-dropdown-id={`account-${item.id}`}>
                                                    <label className="text-sm font-medium text-blue-700/70 ml-1 text-[11px] uppercase tracking-tighter">
                                                        {item.method === 'Mobile Banking' ? 'Ref/Phone' : (item.method === 'Cheque' ? 'Account/Cheque' : 'Account No')}
                                                    </label>
                                                    {item.method === 'Mobile Banking' ? (
                                                        <input
                                                            type="text"
                                                            placeholder="Number..."
                                                            value={item.accountNo || ''}
                                                            onChange={(e) => updatePaymentItem(item.id, { accountNo: e.target.value })}
                                                            className="payment-form-input border-blue-200/50 bg-white/50 text-sm py-2"
                                                        />
                                                    ) : (
                                                        <div className="relative">
                                                            <input
                                                                type="text"
                                                                placeholder="Select or Type Account No..."
                                                                value={item.accountNo || ''}
                                                                onChange={(e) => {
                                                                    updatePaymentItem(item.id, { accountNo: e.target.value });
                                                                    setActiveDropdown(`account-${item.id}`);
                                                                }}
                                                                onFocus={() => setActiveDropdown(`account-${item.id}`)}
                                                                className="payment-form-input pr-8 border-blue-200/50 bg-white/50 text-sm py-2"
                                                                autoComplete="off"
                                                            />
                                                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                                                                <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${activeDropdown === `account-${item.id}` ? 'rotate-180' : ''}`} />
                                                            </div>
                                                            {activeDropdown === `account-${item.id}` && (
                                                                <div className="absolute z-[140] left-0 right-0 mt-2 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-52 overflow-y-auto py-1 animate-in slide-in-from-top-2 duration-200">
                                                                    {(() => {
                                                                        const foundBank = banks.find(b => (b.bankName || '').trim().toLowerCase() === (item.bankName || '').trim().toLowerCase());
                                                                        if (!item.bankName || !foundBank) {
                                                                            return <div className="px-4 py-2.5 text-left text-xs text-gray-400 font-medium">{item.bankName ? 'Type custom account number' : 'Select a bank first'}</div>;
                                                                        }
                                                                        const seenAcc = new Set();
                                                                        const allAccounts = [];
                                                                        (foundBank.branches || []).forEach(br => {
                                                                            const accNo = (br.accountNo || '').trim();
                                                                            if (!accNo) return;
                                                                            const key = accNo.toLowerCase();
                                                                            if (seenAcc.has(key)) return;
                                                                            seenAcc.add(key);
                                                                            allAccounts.push({
                                                                                accountNo: accNo,
                                                                                branch: (br.branch || '').trim(),
                                                                                accountName: (br.accountName || '').trim()
                                                                            });
                                                                        });
                                                                        const query = (item.accountNo || '').trim().toLowerCase();
                                                                        const isExactMatch = query && allAccounts.some(a => a.accountNo.toLowerCase() === query);
                                                                        const filteredAccounts = (!query || isExactMatch)
                                                                            ? allAccounts
                                                                            : allAccounts.filter(a =>
                                                                                a.accountNo.toLowerCase().includes(query) ||
                                                                                a.branch.toLowerCase().includes(query) ||
                                                                                a.accountName.toLowerCase().includes(query)
                                                                            );
                                                                        if (filteredAccounts.length === 0) {
                                                                            return <div className="px-4 py-2.5 text-left text-xs text-gray-400 font-medium">Type custom account number</div>;
                                                                        }
                                                                        return filteredAccounts.map((acc, ai) => (
                                                                            <button
                                                                                key={`${acc.accountNo}-${ai}`}
                                                                                type="button"
                                                                                onMouseDown={(e) => {
                                                                                    e.preventDefault();
                                                                                    updatePaymentItem(item.id, {
                                                                                        accountNo: acc.accountNo,
                                                                                        branch: acc.branch || item.branch
                                                                                    });
                                                                                    setActiveDropdown(null);
                                                                                }}
                                                                                className={`w-full px-4 py-2 text-left text-xs font-semibold hover:bg-blue-50 transition-colors flex items-center justify-between gap-2 cursor-pointer ${item.accountNo === acc.accountNo ? 'bg-blue-50/70 text-blue-700' : 'text-gray-700'}`}
                                                                            >
                                                                                <div className="flex flex-col min-w-0">
                                                                                    <span className="truncate">{acc.accountNo}</span>
                                                                                    {(acc.branch || acc.accountName) && (
                                                                                        <span className="text-[10px] font-medium text-gray-400 truncate">
                                                                                            {[acc.branch, acc.accountName].filter(Boolean).join(' • ')}
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                                {item.accountNo === acc.accountNo && <CheckIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                                                                            </button>
                                                                        ));
                                                                    })()}
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                {item.method !== 'Mobile Banking' && (
                                                    <div className="space-y-2 relative" data-dropdown-id={`branch-${item.id}`}>
                                                        <label className="text-sm font-medium text-blue-700/70 ml-1 text-[11px] uppercase tracking-tighter">Branch</label>
                                                        <div className="relative">
                                                            <input
                                                                type="text"
                                                                placeholder="Type or Select Branch..."
                                                                value={item.branch || ''}
                                                                onChange={(e) => {
                                                                    updatePaymentItem(item.id, { branch: e.target.value });
                                                                    setActiveDropdown(`branch-${item.id}`);
                                                                }}
                                                                onFocus={() => setActiveDropdown(`branch-${item.id}`)}
                                                                className="payment-form-input pr-8 text-sm py-2 bg-white/50 border-blue-200/50"
                                                                autoComplete="off"
                                                            />
                                                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                                                                <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${activeDropdown === `branch-${item.id}` ? 'rotate-180' : ''}`} />
                                                            </div>
                                                        </div>
                                                        {activeDropdown === `branch-${item.id}` && (
                                                            <div className="absolute z-[140] left-0 right-0 mt-2 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-52 overflow-y-auto py-1 animate-in slide-in-from-top-2 duration-200">
                                                                {(() => {
                                                                    const foundBank = banks.find(b => (b.bankName || '').trim().toLowerCase() === (item.bankName || '').trim().toLowerCase());
                                                                    const seenBranches = new Set();
                                                                    const uniqueBranches = [];
                                                                    (foundBank?.branches || []).forEach(br => {
                                                                        const brName = (br.branch || '').trim();
                                                                        if (!brName) return;
                                                                        const key = brName.toLowerCase();
                                                                        if (seenBranches.has(key)) return;
                                                                        seenBranches.add(key);
                                                                        uniqueBranches.push(br);
                                                                    });
                                                                    const brQuery = (item.branch || '').trim().toLowerCase();
                                                                    const isExactBr = brQuery && uniqueBranches.some(br => (br.branch || '').trim().toLowerCase() === brQuery);
                                                                    const availableBranches = (!brQuery || isExactBr)
                                                                        ? uniqueBranches
                                                                        : uniqueBranches.filter(br => (br.branch || '').toLowerCase().includes(brQuery));
                                                                    if (availableBranches.length === 0) {
                                                                        return <div className="px-4 py-2.5 text-left text-xs text-gray-400 font-medium">Type custom branch name</div>;
                                                                    }
                                                                    return availableBranches.map((br, bi) => (
                                                                        <button
                                                                            key={bi}
                                                                            type="button"
                                                                            onMouseDown={(e) => {
                                                                                e.preventDefault();
                                                                                const matchingAccs = (foundBank?.branches || []).filter(b =>
                                                                                    (b.branch || '').trim().toLowerCase() === (br.branch || '').trim().toLowerCase() && (b.accountNo || '').trim()
                                                                                );
                                                                                const currentAccMatchesBranch = item.accountNo && matchingAccs.some(b =>
                                                                                    (b.accountNo || '').trim().toLowerCase() === (item.accountNo || '').trim().toLowerCase()
                                                                                );
                                                                                updatePaymentItem(item.id, {
                                                                                    branch: br.branch,
                                                                                    accountNo: currentAccMatchesBranch
                                                                                        ? item.accountNo
                                                                                        : (matchingAccs.length === 1 ? matchingAccs[0].accountNo : (item.accountNo || ''))
                                                                                });
                                                                                setActiveDropdown(null);
                                                                            }}
                                                                            className={`w-full px-4 py-2 text-left text-xs font-semibold hover:bg-blue-50 transition-colors cursor-pointer ${item.branch === br.branch ? 'bg-blue-50/70 text-blue-700' : 'text-gray-700'}`}
                                                                        >
                                                                            {br.branch}
                                                                        </button>
                                                                    ));
                                                                })()}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </>
                                        )}

                                        <div className="space-y-2">
                                            <label className="text-sm font-medium text-blue-700/70 ml-1">Amount (TK)</label>
                                            <div className="relative">
                                                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                                                    <span className="text-blue-600 font-bold">৳</span>
                                                </div>
                                                <input
                                                    type="number"
                                                    placeholder="0.00"
                                                    value={item.amount}
                                                    onChange={(e) => updatePaymentItem(item.id, { amount: e.target.value })}
                                                    className="payment-form-input pl-9 font-bold text-blue-600 border-blue-200/50 bg-white"
                                                    required
                                                />
                                            </div>
                                        </div>
                                    </div>

                                    {/* Conditional Fields per Item (Handled in single row above) */}
                                </div>
                            ))}
                        </div>

                        {/* Global Reference Row */}
                        <div className="md:col-span-2 pt-6 border-t border-gray-100 animate-in fade-in duration-500">

                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-700 ml-1">Reference / Remarks</label>
                                <textarea
                                    placeholder="Add any internal notes or references here..."
                                    rows="1"
                                    value={newPayment.reference}
                                    onChange={(e) => setNewPayment(prev => ({ ...prev, reference: e.target.value }))}
                                    className="payment-form-input resize-none h-[64px] py-3.5"
                                />
                            </div>
                            <div className="relative w-full md:w-64" data-dropdown-id="status">
                                <button
                                    type="button"
                                    onClick={() => setActiveDropdown(activeDropdown === 'status' ? null : 'status')}
                                    className="payment-form-input w-full flex items-center justify-between group bg-white border-blue-100/50 py-3 px-6 rounded-xl"
                                >
                                    <div className="flex flex-col items-start">
                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest leading-none mb-1">Collection Status</span>
                                        <span className={`font-bold ${newPayment.status === 'Completed' ? 'text-emerald-600' : 'text-amber-600'}`}>
                                            {newPayment.status}
                                        </span>
                                    </div>
                                    <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${activeDropdown === 'status' ? 'rotate-180' : ''}`} />
                                </button>

                                {activeDropdown === 'status' && (
                                    <div className="absolute top-full mt-2 left-0 right-0 bg-white border border-gray-100 rounded-xl shadow-2xl py-2 animate-in slide-in-from-top-2 duration-200 z-[150]">
                                        {["Completed", "Pending"].map(option => (
                                            <button
                                                key={option}
                                                type="button"
                                                onClick={() => {
                                                    setNewPayment(prev => ({ ...prev, status: option }));
                                                    setActiveDropdown(null);
                                                }}
                                                className={`w-full px-5 py-3 text-left hover:bg-blue-50 transition-colors text-sm font-bold ${newPayment.status === option ? 'text-blue-600 bg-blue-50/50' : 'text-gray-700'}`}
                                            >
                                                <span className={option === 'Completed' ? 'text-emerald-600' : 'text-amber-600'}>{option}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Status Message */}
                        {submitStatus && (
                            <div className={`md:col-span-2 p-4 rounded-xl flex items-center gap-3 animate-in fade-in slide-in-from-top-2 ${submitStatus === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-red-50 text-red-700 border border-red-100'
                                }`}>
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white ${submitStatus === 'success' ? 'bg-emerald-500' : 'bg-red-500'
                                    }`}>
                                    {submitStatus === 'success' ? <DollarSignIcon className="w-5 h-5" /> : <XIcon className="w-5 h-5" />}
                                </div>
                                <p className="text-sm font-bold">
                                    {submitStatus === 'success' ? 'Collection record saved successfully!' : 'Failed to save record. Please try again.'}
                                </p>
                            </div>
                        )}

                        {/* Footer Buttons */}
                        {(() => {
                            const partyName = rawCustomers.find(c => c._id === newPayment.customerId)?.companyName ||
                                rawCustomers.find(c => c._id === newPayment.customerId)?.customerName || '';
                            const totalAmt = (newPayment.items || []).reduce((s, i) => s + (parseFloat(i.amount) || 0), 0);
                            return (
                                <div className="md:col-span-2 flex items-center justify-end gap-3 pt-4 border-t border-gray-50 mt-6 relative z-10">
                                    <button
                                        type="submit"
                                        disabled={isSubmitting}
                                        data-action={
                                            partyName && totalAmt > 0
                                                ? `Save Payment Collection ("${partyName}") • ৳${totalAmt.toLocaleString('en-IN')}`
                                                : partyName
                                                    ? `Save Payment Collection ("${partyName}")`
                                                    : totalAmt > 0
                                                        ? `Save Payment Collection • ৳${totalAmt.toLocaleString('en-IN')}`
                                                        : 'Save Payment Collection'
                                        }
                                        data-customer-name={partyName}
                                        data-total-amount={totalAmt > 0 ? String(totalAmt) : ''}
                                        data-amount={totalAmt > 0 ? String(totalAmt) : ''}
                                        data-date={newPayment.date || ''}
                                        className={`px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all text-sm flex items-center justify-center gap-2 ${isSubmitting ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        {isSubmitting ? (
                                            <>
                                                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                                <span>Saving...</span>
                                            </>
                                        ) : (
                                            <>
                                                <DollarSignIcon className="w-4 h-4" />
                                                <span>Save Collection</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            );
                        })()}
                    </form>
                </div>
            )}

            <PaymentCollectionReport
                isOpen={showReport}
                onClose={() => setShowReport(false)}
                payments={filteredPayments}
                customers={rawCustomers}
            />

            {/* Premium Delete Confirmation Modal */}
            {showDeleteConfirm && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                    {/* Backdrop */}
                    <div
                        className="fixed inset-0 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-300"
                        onClick={() => !isSubmitting && setShowDeleteConfirm(false)}
                    ></div>

                    {/* Modal Card */}
                    <div className="relative bg-white/90 backdrop-blur-2xl border border-white/50 rounded-3xl shadow-2xl p-8 max-w-md w-full animate-in zoom-in slide-in-from-bottom-8 duration-500">
                        {/* Status Icon */}
                        <div className={`flex items-center justify-center w-20 h-20 rounded-full mx-auto mb-6 transition-all duration-500 ${submitStatus === 'success' ? 'bg-emerald-100 text-emerald-600' :
                            submitStatus === 'error' ? 'bg-red-100 text-red-600' : 'bg-red-50 text-red-500'
                            }`}>
                            {submitStatus === 'success' ? (
                                <CheckIcon className="w-10 h-10 animate-in zoom-in duration-300" />
                            ) : (
                                <TrashIcon className={`w-10 h-10 ${!isSubmitting && !submitStatus ? 'animate-bounce' : ''}`} />
                            )}
                        </div>

                        <h3 className="text-2xl font-black text-gray-900 text-center mb-3 tracking-tight">
                            {submitStatus === 'success' ? 'Deleted Successfully' : 'Delete Record?'}
                        </h3>

                        <p className="text-gray-500 text-center mb-8 leading-relaxed font-medium">
                            {submitStatus === 'success'
                                ? 'The payment record has been removed from the system.'
                                : `Are you sure you want to delete the payment of ৳${paymentToDelete?.amount?.toLocaleString('en-IN')} from ${paymentToDelete?.companyName || paymentToDelete?.customerName}? This action cannot be undone.`
                            }
                        </p>

                        {!submitStatus && (
                            <div className="flex gap-4">
                                <button
                                    onClick={() => setShowDeleteConfirm(false)}
                                    disabled={isSubmitting}
                                    className="flex-1 px-6 py-3.5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold rounded-2xl transition-all active:scale-95 disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={confirmDelete}
                                    disabled={isSubmitting}
                                    className="flex-1 px-6 py-3.5 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-600 hover:to-rose-700 text-white font-bold rounded-2xl shadow-lg shadow-red-500/25 transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
                                >
                                    {isSubmitting ? (
                                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                    ) : (
                                        'Confirm'
                                    )}
                                </button>
                            </div>
                        )}

                        {submitStatus === 'error' && (
                            <button
                                onClick={() => setSubmitStatus(null)}
                                className="w-full px-6 py-3.5 bg-red-600 text-white font-bold rounded-2xl transition-all"
                            >
                                Try Again
                            </button>
                        )}
                    </div>
                </div>,
                document.body
            )}

            {/* Bulk Action Confirmation Modal */}
            {confirmModalConfig && (
                <ConfirmModal
                    isOpen={!!confirmModalConfig}
                    title={confirmModalConfig.title}
                    message={confirmModalConfig.message}
                    type={confirmModalConfig.type}
                    confirmText={confirmModalConfig.confirmText}
                    cancelText={confirmModalConfig.cancelText}
                    onConfirm={confirmModalConfig.onConfirm}
                    onClose={confirmModalConfig.onClose || (() => setConfirmModalConfig(null))}
                    isSubmitting={isSubmitting}
                />
            )}
        </div>
    );
};

const ConfirmModal = ({ isOpen, onClose, onConfirm, title, message, type = 'danger', confirmText = 'Confirm', cancelText = 'Cancel', isSubmitting = false }) => {
    if (!isOpen || typeof document === 'undefined' || !document.body) return null;

    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-gray-900/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div className="bg-white border border-gray-100 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center transform transition-all animate-in zoom-in-95 duration-200 z-10">
                <div className={`mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full ${type === 'danger' ? 'bg-red-100 text-red-600' :
                    type === 'success' ? 'bg-emerald-100 text-emerald-600' : 'bg-blue-100 text-blue-600'
                    }`}>
                    {type === 'danger' ? (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                    ) : type === 'success' ? (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                        </svg>
                    ) : (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    )}
                </div>

                <h3 className="text-base font-extrabold text-gray-900 mb-1.5">{title}</h3>
                <p className="text-xs text-gray-500 mb-6 leading-relaxed">{message}</p>

                <div className="flex items-center justify-center gap-3">
                    {onClose && cancelText && (
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={isSubmitting}
                            className="w-full px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-xl transition-all disabled:opacity-50 cursor-pointer"
                        >
                            {cancelText}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onConfirm || onClose}
                        disabled={isSubmitting}
                        className={`w-full px-4 py-2.5 text-white text-xs font-bold rounded-xl shadow-lg transition-all transform active:scale-95 disabled:opacity-50 cursor-pointer ${type === 'danger'
                            ? 'bg-red-600 hover:bg-red-700 shadow-red-600/20'
                            : type === 'success'
                                ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                                : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                            }`}
                    >
                        {isSubmitting ? 'Processing...' : confirmText}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default PaymentCollection;
