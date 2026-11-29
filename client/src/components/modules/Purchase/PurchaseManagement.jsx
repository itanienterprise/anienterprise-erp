import React, { useRef,  useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import {
    SearchIcon, PlusIcon, EditIcon, TrashIcon, CheckIcon, XIcon,
    FileTextIcon, DollarSignIcon, ChevronDownIcon, FunnelIcon, BarChartIcon
} from '../../Icons';
import { API_BASE_URL, formatDate, SortIcon } from '../../../utils/helpers';
import { hasPermission } from '../../../utils/permissionHelper';
import { decryptData } from '../../../utils/encryption';
import { formatFirstName } from '../IPManagement/IPManagement';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar from '../../shared/PaginationBar';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';
import PurchaseReport from './PurchaseReport';
import '../Sale/SaleManagement.css';

const getSavedPurchaseStatusFilter = () => {
    try {
        const saved = localStorage.getItem('purchase_status_filter_default');
        if (!saved) return ['all'];
        try {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            if (typeof parsed === 'string' && parsed) return [parsed];
        } catch (_) {
            if (typeof saved === 'string' && saved.trim()) return [saved.trim()];
        }
        return ['all'];
    } catch (e) {
        return ['all'];
    }
};

const PurchaseManagement = ({ currentUser, addNotification, fetchStockRecords, refreshPendingIndicators, highlightId, isRequestedNotif }) => {
    
    const recentStatusUpdatesRef = useRef(new Map());
    const [purchases, setPurchases] = useState(() => {
        const cached = queryClient.getQueryData(['purchases']);
        return Array.isArray(cached) && cached.length > 0 ? cached : [];
    });
    const [warehousesList, setWarehousesList] = useState(['HILI', 'DINAJPUR', 'CHATTOGRAM', 'DHAKA']);
    const [customersList, setCustomersList] = useState([]);
    const [productsList, setProductsList] = useState([]);
    const [employeesMap, setEmployeesMap] = useState({});
    const [employeesFullNameMap, setEmployeesFullNameMap] = useState({});

    const rowRefs = useRef({});
    useEffect(() => {
        if (!highlightId) return;

        const cleanH = String(highlightId).toLowerCase().trim();
        const targetItem = purchases.find(p =>
            (p.purchaseNo && String(p.purchaseNo).toLowerCase().trim() === cleanH) ||
            String(p._id) === cleanH
        );
        if (targetItem) {
            const isReq = (targetItem.status || '').toLowerCase() === 'requested';
            setIsRequestedOnly(isReq);
        } else if (isRequestedNotif) {
            setIsRequestedOnly(true);
        } else {
            setIsRequestedOnly(false);
        }
    }, [highlightId, purchases, isRequestedNotif]);

    const [activeProductDropdown, setActiveProductDropdown] = useState(null);
    const [productSearch, setProductSearch] = useState('');
    const [activeBrandDropdown, setActiveBrandDropdown] = useState(null);
    const [brandSearch, setBrandSearch] = useState('');
    const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
    const [customerSearch, setCustomerSearch] = useState('');
    const [isWarehouseDropdownOpen, setIsWarehouseDropdownOpen] = useState(false);
    const [highlightedCustomerIdx, setHighlightedCustomerIdx] = useState(0);
    const [highlightedProductIdx, setHighlightedProductIdx] = useState(0);
    const [highlightedBrandIdx, setHighlightedBrandIdx] = useState(0);
    const [highlightedWhIdx, setHighlightedWhIdx] = useState(0);
    const [isLoading, setIsLoading] = useState(() => {
        const cached = queryClient.getQueryData(['purchases']);
        return !(Array.isArray(cached) && cached.length > 0);
    });
    const [searchQuery, setSearchQuery] = useState('');
    const [isRequestedOnly, setIsRequestedOnly] = useState(() => !!isRequestedNotif);
    const [purchaseReceivesList, setPurchaseReceivesList] = useState([]);
    useEffect(() => { if (isRequestedNotif) { setIsRequestedOnly(true); } }, [isRequestedNotif]);

    // Mobile Cards Expand / Collapse state (one at a time)
    const [expandedMobileCardId, setExpandedMobileCardId] = useState(null);

    const toggleCardExpansion = (id) => {
        setExpandedMobileCardId(prev => (prev === id ? null : id));
    };

    // Filter & Report States
    const [showFilterPanel, setShowFilterPanel] = useState(false);
    const [showReportModal, setShowReportModal] = useState(false);
    const [filterDropdownOpen, setFilterDropdownOpen] = useState(null);
    const [filters, setFilters] = useState(() => ({
        startDate: '',
        endDate: '',
        quickRange: 'all',
        companyName: '',
        warehouse: '',
        productName: '',
        brand: '',
        status: getSavedPurchaseStatusFilter()
    }));
    const [filterSearchInputs, setFilterSearchInputs] = useState({
        companyName: '',
        warehouse: '',
        productName: '',
        brand: ''
    });

    const filterPanelRef = useRef(null);
    const filterButtonRef = useRef(null);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (
                filterPanelRef.current && !filterPanelRef.current.contains(e.target) &&
                filterButtonRef.current && !filterButtonRef.current.contains(e.target)
            ) {
                setShowFilterPanel(false);
                setFilterDropdownOpen(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleQuickRange = (range) => {
        const today = new Date();
        const formatDateIso = (d) => {
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
        };

        if (range === 'all') {
            setFilters(prev => ({ ...prev, quickRange: 'all', startDate: '', endDate: '' }));
        } else if (range === 'today') {
            const str = formatDateIso(today);
            setFilters(prev => ({ ...prev, quickRange: 'today', startDate: str, endDate: str }));
        } else if (range === 'weekly') {
            const dayOfWeek = today.getDay();
            const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
            const mon = new Date(today);
            mon.setDate(today.getDate() + diffToMon);
            const sun = new Date(mon);
            sun.setDate(mon.getDate() + 6);
            setFilters(prev => ({ ...prev, quickRange: 'weekly', startDate: formatDateIso(mon), endDate: formatDateIso(sun) }));
        } else if (range === 'monthly') {
            const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
            const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
            setFilters(prev => ({ ...prev, quickRange: 'monthly', startDate: formatDateIso(firstDay), endDate: formatDateIso(lastDay) }));
        } else if (range === 'yearly') {
            const firstDayYear = new Date(today.getFullYear(), 0, 1);
            const lastDayYear = new Date(today.getFullYear(), 11, 31);
            setFilters(prev => ({ ...prev, quickRange: 'yearly', startDate: formatDateIso(firstDayYear), endDate: formatDateIso(lastDayYear) }));
        }
    };

    const handleStatusToggle = (val) => {
        let nextStatuses;
        const current = Array.isArray(filters.status)
            ? filters.status
            : (filters.status ? [filters.status] : ['all']);

        if (val === 'all') {
            nextStatuses = ['all'];
        } else {
            if (current.includes('all')) {
                nextStatuses = [val];
            } else {
                if (current.includes(val)) {
                    const filtered = current.filter(s => s !== val);
                    nextStatuses = filtered.length > 0 ? filtered : ['all'];
                } else {
                    nextStatuses = [...current, val];
                }
            }
        }

        try {
            localStorage.setItem('purchase_status_filter_default', JSON.stringify(nextStatuses));
        } catch (e) {
            console.error(e);
        }
        setFilters(prev => ({ ...prev, status: nextStatuses }));
    };

    const handleFilterChange = (key, value) => {
        setFilters(prev => ({
            ...prev,
            [key]: value,
            ...(key === 'startDate' || key === 'endDate' ? { quickRange: 'custom' } : {})
        }));
        setFilterDropdownOpen(null);
    };

    const resetFilters = () => {
        try {
            localStorage.setItem('purchase_status_filter_default', JSON.stringify(['all']));
        } catch (e) {}
        setFilters({
            startDate: '',
            endDate: '',
            quickRange: 'all',
            companyName: '',
            warehouse: '',
            productName: '',
            brand: '',
            status: ['all']
        });
        setFilterSearchInputs({
            companyName: '',
            warehouse: '',
            productName: '',
            brand: ''
        });
        setFilterDropdownOpen(null);
    };

    const currentStatusList = Array.isArray(filters.status) ? filters.status : (filters.status ? [filters.status] : ['all']);

    const hasActiveFilters = Boolean(
        filters.startDate ||
        filters.endDate ||
        (filters.quickRange && filters.quickRange !== 'all') ||
        filters.companyName ||
        filters.warehouse ||
        filters.productName ||
        filters.brand
    );

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (filters.startDate || filters.endDate || (filters.quickRange && filters.quickRange !== 'all')) count++;
        if (filters.companyName) count++;
        if (filters.warehouse) count++;
        if (filters.productName) count++;
        if (filters.brand) count++;
        return count;
    }, [filters]);

    // Form Modal States
    const [showModal, setShowModal] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Form Fields
    const [formData, setFormData] = useState({
        purchaseNo: '',
        date: new Date().toISOString().split('T')[0],
        supplierName: '',
        companyName: '',
        lcNo: '',
        challanNo: '',
        truckNo: '',
        warehouse: 'HILI',
        items: [
            { productName: '', brandEntries: [{ brand: '', qty: '', rate: '', total: 0 }], total: 0 }
        ],
        discount: 0,
        totalAmount: 0,
        paidAmount: 0,
        dueAmount: 0,
        remarks: ''
    });

    const isAdmin = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin' || (currentUser?.role || '').toLowerCase() === 'superadmin';
    const isIncharge = (currentUser?.role || '').toLowerCase() === 'incharge';
    const canAdd = hasPermission(currentUser, 'purchase', 'add') || hasPermission(currentUser, 'sales', 'add') || isAdmin;
    const canEdit = hasPermission(currentUser, 'purchase', 'edit') || isAdmin;
    const canDelete = hasPermission(currentUser, 'purchase', 'delete') || isAdmin;
    const canApprove = hasPermission(currentUser, 'purchase', 'special') || isAdmin;
    const canViewPurchaseRequest = hasPermission(currentUser, 'purchase', 'purchaseRequest') || canApprove || isAdmin;
    const canViewEditRequest = hasPermission(currentUser, 'purchase', 'editRequest') || canApprove || isAdmin;
    const canApproveEditRequest = hasPermission(currentUser, 'purchase', 'approveEditRequest') || canApprove || isAdmin;
    const canShowEntryBy = isAdmin || isIncharge || hasPermission(currentUser, 'purchase', 'showEntryBy');

    const fetchEmployees = async () => {
        try {
            const rawData = await queryClient.fetchQuery({
                queryKey: ['employees'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/employees`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            const map = {};
            const fullMap = {};

            rawData.forEach(emp => {
                let d = emp;
                if (emp && emp.data) {
                    if (typeof emp.data === 'string') {
                        try { d = { ...decryptData(emp.data), _id: emp._id }; } catch(e){}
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
                    fullMap[d.employeeId.toLowerCase().trim()] = rawFullName || fName;
                    fullMap[d.employeeId] = rawFullName || fName;
                }
                if (d.username) {
                    map[d.username.toLowerCase().trim()] = fName;
                    map[d.username] = fName;
                    fullMap[d.username.toLowerCase().trim()] = rawFullName || fName;
                    fullMap[d.username] = rawFullName || fName;
                }
                if (d._id) {
                    map[String(d._id).toLowerCase()] = fName;
                    map[String(d._id)] = fName;
                    fullMap[String(d._id).toLowerCase()] = rawFullName || fName;
                    fullMap[String(d._id)] = rawFullName || fName;
                }
                if (d.id) {
                    map[String(d.id).toLowerCase()] = fName;
                    map[String(d.id)] = fName;
                    fullMap[String(d.id).toLowerCase()] = rawFullName || fName;
                    fullMap[String(d.id)] = rawFullName || fName;
                }
                if (d.name) {
                    const fullNameLower = d.name.toLowerCase().trim();
                    map[fullNameLower] = fName;
                    map[d.name.trim()] = fName;
                    fullMap[fullNameLower] = rawFullName || fName;
                    fullMap[d.name.trim()] = rawFullName || fName;
                    const firstPart = fullNameLower.split(/\s+/)[0];
                    if (firstPart) map[firstPart] = fName;
                }
                if (d.nameEn) {
                    const fullNameEnLower = d.nameEn.toLowerCase().trim();
                    map[fullNameEnLower] = fName;
                    map[d.nameEn.trim()] = fName;
                    fullMap[fullNameEnLower] = rawFullName || fName;
                    fullMap[d.nameEn.trim()] = rawFullName || fName;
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
            let adminFullName = 'Administrator';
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
                if (d.name) adminFullName = d.name;
            }
            map['admin'] = 'Administrator';
            map['administrator'] = 'Administrator';
            map['a-1001'] = adminFirstName;

            fullMap['admin'] = 'Administrator';
            fullMap['administrator'] = 'Administrator';
            fullMap['a-1001'] = adminFullName;

            setEmployeesMap(map);
            setEmployeesFullNameMap(fullMap);
        } catch (error) {
            console.error('Error fetching employees in PurchaseManagement:', error);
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

    const getEntryByFirstName = (item) => {
        if (!item) return '—';
        const candidate = item.entryByName || item.entryBy || item.requestedBy || item.createdBy || item.createdByName || item.userName || item.user;
        if (!candidate || candidate === '-' || candidate === '—') return 'Administrator';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const getEditedByFirstName = (item) => {
        if (!item) return '';
        const candidate = item.editedByName || item.editedBy;
        if (!candidate || candidate === '-' || candidate === '—') return '';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const syncPurchaseStock = async (purchasesList) => {
        // Stock is managed solely by Purchase Receive module when received
    };

    const fetchPR = async () => {
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['purchase-receives'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/purchase-receives`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            if (Array.isArray(data)) {
                setPurchaseReceivesList(data);
            }
        } catch (e) { }
    };

    const fetchPurchases = async (silent = false) => {
        const cached = queryClient.getQueryData(['purchases']);
        if ((!cached || cached.length === 0) && (!purchases || purchases.length === 0) && !silent) {
            setIsLoading(true);
        }
        try {
            const cacheBuster = `_t=${Date.now()}`;
            const res = await axios.get(`${API_BASE_URL}/api/purchases?${cacheBuster}`);
            const rawData = Array.isArray(res.data) ? res.data : [];
            const now = Date.now();
            const data = rawData.map(p => {
                const purId = String(p._id || p.id || '');
                const purNo = String(p.purchaseNo || '').trim().toUpperCase();
                const recent = (purId && recentStatusUpdatesRef.current.get(purId)) || (purNo && recentStatusUpdatesRef.current.get(purNo));
                if (recent && (now - recent.time < 30000)) {
                    return {
                        ...p,
                        status: recent.status !== undefined ? recent.status : p.status,
                        isEdited: recent.isEdited !== undefined ? recent.isEdited : p.isEdited
                    };
                }
                return p;
            });
            setPurchases(data);
            queryClient.setQueryData(['purchases'], data);
            fetchPR();
            if (data.length > 0) {
                syncPurchaseStock(data);
            }
        } catch (error) {
            console.error('Error fetching purchases:', error);
        } finally {
            if (!silent) setIsLoading(false);
        }
    };

    // Real-time synchronization
    useEffect(() => {
        const socket = getSocket();
        let debounceTimer = null;
        const debouncedFetch = () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                fetchPurchases(true);
                if (refreshPendingIndicators) refreshPendingIndicators();
            }, 80);
        };

        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || ['purchases', 'purchase', 'purchase-receives', 'purchasereceive', 'all'].includes(mod)) {
                debouncedFetch();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            fetchPurchases(true);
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

    useEffect(() => {
        fetchPurchases();
        const fetchWH = async () => {
            try {
                const data = await queryClient.fetchQuery({
                    queryKey: ['warehouses'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/warehouses`).then(r => Array.isArray(r.data) ? r.data : [])
                });
                if (Array.isArray(data) && data.length > 0) {
                    const list = Array.from(new Set(data.map(w => (w.whName || w.warehouse || w.name || '').trim()).filter(Boolean)));
                    if (list.length > 0) setWarehousesList(list);
                }
            } catch (e) { }
        };
        const fetchCustomers = async () => {
            try {
                const data = await queryClient.fetchQuery({
                    queryKey: ['customers'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/customers`).then(r => Array.isArray(r.data) ? r.data : [])
                });
                if (Array.isArray(data)) {
                    setCustomersList(data);
                }
            } catch (e) { }
        };
        const fetchProducts = async () => {
            try {
                const data = await queryClient.fetchQuery({
                    queryKey: ['products'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/products`).then(r => Array.isArray(r.data) ? r.data : [])
                });
                if (Array.isArray(data)) {
                    setProductsList(data);
                }
            } catch (e) { }
        };
        fetchWH();
        fetchCustomers();
        fetchProducts();
        fetchPR();
        fetchEmployees();
    }, []);

    const requestedCount = useMemo(() => {
        return purchases.filter(p => (p.status || '').toLowerCase() === 'requested').length;
    }, [purchases]);

    const uniqueSuppliers = useMemo(() => {
        return [...new Set(purchases.map(p => (p.companyName || p.supplierName || '').trim()).filter(Boolean))].sort();
    }, [purchases]);

    const uniqueWarehouses = useMemo(() => {
        const fromData = purchases.map(p => (p.warehouse || '').trim()).filter(Boolean);
        return [...new Set([...warehousesList, ...fromData])].sort();
    }, [purchases, warehousesList]);

    const uniqueProducts = useMemo(() => {
        const list = new Set();
        purchases.forEach(p => {
            (p.items || []).forEach(it => {
                const name = (it.productName || it.product || '').trim();
                if (name) list.add(name);
            });
        });
        (productsList || []).forEach(p => {
            const name = (p.productName || p.name || '').trim();
            if (name) list.add(name);
        });
        return [...list].sort();
    }, [purchases, productsList]);

    const uniqueBrands = useMemo(() => {
        const list = new Set();
        purchases.forEach(p => {
            (p.items || []).forEach(it => {
                if (filters.productName) {
                    const itName = (it.productName || it.product || '').trim();
                    if (itName.toLowerCase() !== filters.productName.toLowerCase()) return;
                }
                const bEntries = it.brandEntries || [{ brand: it.brand || '' }];
                bEntries.forEach(be => {
                    const b = (be.brand || '').trim();
                    if (b) list.add(b);
                });
            });
        });
        return [...list].sort();
    }, [purchases, filters.productName]);

    const getPurchaseBrandEntries = (purchase) => {
        const results = [];
        const pNo = (purchase.purchaseNo || purchase.purchaseReceiveNo || '').trim().toLowerCase();

        (purchase.items || []).forEach(item => {
            const pName = item.productName || item.product || '';
            const normPName = pName.trim().toLowerCase();
            const bEntries = item.brandEntries && item.brandEntries.length > 0
                ? item.brandEntries
                : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || item.purchasedPrice || 0 }];

            bEntries.forEach(be => {
                const bName = be.brand || '—';
                const normBName = (be.brand || '').trim().toLowerCase();
                const purchasedQty = parseFloat(be.qty) || 0;

                let inHouseQty = 0;
                if (pNo) {
                    (purchaseReceivesList || []).forEach(pr => {
                        const prNo = (pr.purchaseNo || pr.purchaseReceiveNo || '').trim().toLowerCase();
                        const prStatus = (pr.status || 'accepted').toLowerCase();
                        if (prNo === pNo && (prStatus === 'accepted' || prStatus === 'approved')) {
                            (pr.items || []).forEach(prItem => {
                                const prPName = (prItem.productName || prItem.product || '').trim().toLowerCase();
                                if (prPName === normPName) {
                                    (prItem.brandEntries || []).forEach(prBe => {
                                        const prBName = (prBe.brand || '').trim().toLowerCase();
                                        if (!normBName || !prBName || prBName === normBName) {
                                            const ih = prBe.inHouseQuantity !== undefined && prBe.inHouseQuantity !== '' 
                                                ? parseFloat(prBe.inHouseQuantity) 
                                                : (parseFloat(prBe.qty) || 0);
                                            inHouseQty += (parseFloat(ih) || 0);
                                        }
                                    });
                                }
                            });
                        }
                    });
                }

                const remainingQty = Math.max(0, purchasedQty - inHouseQty);

                results.push({
                    productName: pName,
                    brand: bName,
                    qty: purchasedQty,
                    inHouseQty: inHouseQty,
                    remainingQty: remainingQty,
                    rate: parseFloat(be.rate) || 0
                });
            });
        });
        return results.length > 0 ? results : [{ productName: '—', brand: '—', qty: 0, inHouseQty: 0, remainingQty: 0, rate: 0 }];
    };

    const computePurchaseStatus = (purchase) => {
        const rawStatus = (purchase?.status || '').toLowerCase();
        if (rawStatus === 'requested') {
            return {
                statusText: 'Requested',
                badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200/60'
            };
        }
        if (rawStatus === 'rejected') {
            return {
                statusText: 'Rejected',
                badgeClass: 'bg-red-50 text-red-700 border border-red-200/60'
            };
        }

        const entries = getPurchaseBrandEntries(purchase);
        const totalQty = entries.reduce((sum, e) => sum + (parseFloat(e.qty) || 0), 0);
        const totalRemaining = entries.reduce((sum, e) => sum + (parseFloat(e.remainingQty) || 0), 0);

        if (totalQty > 0 && totalRemaining <= 0.001) {
            return {
                statusText: 'Completed',
                badgeClass: 'bg-blue-50 text-blue-700 border border-blue-200/60'
            };
        } else if (totalQty > 0 && Math.abs(totalQty - totalRemaining) <= 0.001) {
            return {
                statusText: 'Accepted',
                badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
            };
        } else {
            return {
                statusText: 'Not Completed',
                badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200/60'
            };
        }
    };

    const filteredPurchases = useMemo(() => {
        const isSearching = Boolean(searchQuery && searchQuery.trim());
        const q = isSearching ? searchQuery.toLowerCase().trim() : '';

        return purchases.filter(p => {
            const statusLower = (p.status || 'Accepted').toLowerCase();
            if (statusLower === 'rejected') return false;

            // Search query filter (when searching, date range and status filters are bypassed)
            if (isSearching) {
                const pNo = (p.purchaseNo || '').toLowerCase();
                const comp = (p.companyName || p.supplierName || '').toLowerCase();
                const lc = (p.lcNo || '').toLowerCase();
                const entry = (getEntryByFirstName(p) || '').toLowerCase();
                const wh = (p.warehouse || '').toLowerCase();
                const itemsStr = (p.items || []).map(i => `${i.productName || ''} ${(i.brandEntries || []).map(b => b.brand).join(' ')}`).join(' ').toLowerCase();
                const computed = computePurchaseStatus(p);
                const computedStatusLower = computed.statusText.toLowerCase();

                const matchesSearch = pNo.includes(q) || comp.includes(q) || lc.includes(q) || entry.includes(q) || wh.includes(q) || itemsStr.includes(q) || computedStatusLower.includes(q);
                if (!matchesSearch) return false;

                // When searching, bypass date and status filters
                return true;
            }

            // Status Filter (when NOT searching)
            const currentStatusList = Array.isArray(filters.status)
                ? filters.status
                : (filters.status ? [filters.status] : ['all']);

            if (currentStatusList.includes('all')) {
                if (isRequestedOnly && statusLower !== 'requested') return false;
                if (!isRequestedOnly && statusLower === 'requested') return false;
            } else {
                const computed = computePurchaseStatus(p);
                const actualStatus = computed.statusText.toLowerCase();
                const lowerSelected = currentStatusList.map(s => String(s).trim().toLowerCase());
                if (!lowerSelected.includes(actualStatus)) return false;
            }

            // Date filtering (when NOT searching)
            const pDate = p.date ? p.date.split('T')[0] : '';
            if (filters.startDate && pDate && pDate < filters.startDate) return false;
            if (filters.endDate && pDate && pDate > filters.endDate) return false;

            // Warehouse filter
            if (filters.warehouse && filters.warehouse !== 'All' && filters.warehouse !== 'All Warehouses') {
                const wh = (p.warehouse || 'HILI').toLowerCase();
                if (wh !== filters.warehouse.toLowerCase()) return false;
            }

            // Supplier / Company filter
            if (filters.companyName) {
                const comp = (p.companyName || p.supplierName || '').toLowerCase();
                if (!comp.includes(filters.companyName.toLowerCase())) return false;
            }

            // Product & Brand filter
            if (filters.productName || filters.brand) {
                const items = p.items || [];
                const matchesItem = items.some(item => {
                    const itemProd = (item.productName || item.product || '').toLowerCase();
                    const prodMatch = !filters.productName || itemProd.includes(filters.productName.toLowerCase());
                    if (!prodMatch) return false;

                    if (filters.brand) {
                        const brandEntries = item.brandEntries || [{ brand: item.brand || '' }];
                        return brandEntries.some(be => (be.brand || '').toLowerCase().includes(filters.brand.toLowerCase()));
                    }
                    return true;
                });
                if (!matchesItem) return false;
            }

            return true;
        });
    }, [purchases, isRequestedOnly, filters, searchQuery, employeesMap, purchaseReceivesList]);

    const stats = useMemo(() => {
        const targetList = isRequestedOnly
            ? filteredPurchases
            : filteredPurchases.filter(p => (p.status || '').toLowerCase() !== 'requested');
        const totalPurchases = targetList.reduce((sum, p) => sum + (parseFloat(p.totalAmount) || 0), 0);
        const totalDiscount = targetList.reduce((sum, p) => sum + (parseFloat(p.discount) || 0), 0);
        const totalPaid = targetList.reduce((sum, p) => sum + (parseFloat(p.paidAmount) || 0), 0);
        const totalDue = targetList.reduce((sum, p) => sum + (parseFloat(p.dueAmount) || 0), 0);
        let totalQty = 0;
        targetList.forEach(p => {
            (p.items || []).forEach(it => {
                const bEntries = it.brandEntries || [{ qty: it.qty || 0 }];
                bEntries.forEach(be => {
                    totalQty += parseFloat(be.qty) || 0;
                });
            });
        });
        return { totalPurchases, totalDiscount, totalPaid, totalDue, totalQty };
    }, [filteredPurchases, isRequestedOnly]);

    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('purchase_page_size');
        return saved ? Number(saved) : 15;
    });
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        localStorage.setItem('purchase_page_size', pageSize);
    }, [pageSize]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, filters, isRequestedOnly]);

    const paginatedPurchases = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return filteredPurchases.slice(start, start + pageSize);
    }, [filteredPurchases, currentPage, pageSize]);

    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const matcher = (p) =>
            String(p._id) === cleanH ||
            (p.purchaseNo && String(p.purchaseNo).toLowerCase().trim() === cleanH);

        const targetPage = computePageForMatch(filteredPurchases, matcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) {
                setCurrentPage(targetPage);
            }
        } else if (purchases.some(matcher)) {
            if (searchQuery) setSearchQuery('');
            setFilters(prev => ({
                ...prev,
                status: ['all'],
                quickRange: 'all',
                startDate: '',
                endDate: '',
                customer: '',
                product: '',
                warehouse: ''
            }));
        }

        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, filteredPurchases, pageSize]);

    const filteredCustomers = useMemo(() => {
        if (!customerSearch) return customersList;
        const q = customerSearch.toLowerCase();
        return customersList.filter(c => {
            const comp = (c.companyName || '').toLowerCase();
            const cust = (c.customerName || c.name || '').toLowerCase();
            const ph = (c.phone || c.proprietorPhone || c.mobile || '').toLowerCase();
            return comp.includes(q) || cust.includes(q) || ph.includes(q);
        });
    }, [customersList, customerSearch]);

    const availableProducts = useMemo(() => {
        const defaultProds = ['MUNG DAL', 'LENTIL', 'SUGAR', 'CHANA DAL', 'SOYABEAN OIL', 'WHEAT', 'RICE', 'YELLOW PEAS', 'MUSTARD SEED'];
        if (!productsList || productsList.length === 0) return defaultProds;
        const fetchedNames = productsList.map(p => typeof p === 'string' ? p : (p.name || p.productName || p.title || '')).filter(Boolean);
        return Array.from(new Set([...fetchedNames, ...defaultProds]));
    }, [productsList]);

    const getProductPacketSize = (productName, brandName = '') => {
        if (!productName || !productsList) return 0;

        const normProd = productName.trim().toLowerCase();
        const normBrand = (brandName || '').trim().toLowerCase();

        const matchedProd = productsList.find(p => {
            const name = typeof p === 'string' ? p : (p.name || p.productName || p.title || '');
            return name.trim().toLowerCase() === normProd;
        });

        if (matchedProd && typeof matchedProd === 'object') {
            if (normBrand && Array.isArray(matchedProd.brands)) {
                const bObj = matchedProd.brands.find(b => {
                    const bName = typeof b === 'string' ? b : (b.brand || b.name || '');
                    return bName.trim().toLowerCase() === normBrand;
                });
                if (bObj && typeof bObj === 'object') {
                    const size = parseFloat(bObj.packetSize || bObj.bagSize || bObj.size || 0);
                    if (size > 0) return size;
                }
            }

            if (normBrand && Array.isArray(matchedProd.brandEntries)) {
                const bObj = matchedProd.brandEntries.find(b => {
                    const bName = typeof b === 'string' ? b : (b.brand || b.name || '');
                    return bName.trim().toLowerCase() === normBrand;
                });
                if (bObj && typeof bObj === 'object') {
                    const size = parseFloat(bObj.packetSize || bObj.bagSize || bObj.size || 0);
                    if (size > 0) return size;
                }
            }

            if (Array.isArray(matchedProd.brands) && matchedProd.brands.length > 0) {
                const firstB = matchedProd.brands[0];
                const size = parseFloat(typeof firstB === 'object' ? (firstB.packetSize || firstB.bagSize || firstB.size || 0) : 0);
                if (size > 0) return size;
            }

            const topSize = parseFloat(matchedProd.packetSize || matchedProd.bagSize || matchedProd.size || 0);
            if (topSize > 0) return topSize;
        }

        return 0;
    };

    const getBrandsForProduct = (productName) => {
        if (!productName || !productName.trim()) return [];

        const matchedProd = productsList.find(p => {
            const name = typeof p === 'string' ? p : (p.name || p.productName || p.title || '');
            return name.trim().toLowerCase() === productName.trim().toLowerCase();
        });

        let prodBrands = [];
        if (matchedProd && typeof matchedProd === 'object') {
            if (Array.isArray(matchedProd.brands)) {
                prodBrands = matchedProd.brands.map(b => typeof b === 'string' ? b : (b.name || b.brand || '')).filter(Boolean);
            } else if (Array.isArray(matchedProd.brandEntries)) {
                prodBrands = matchedProd.brandEntries.map(b => typeof b === 'string' ? b : (b.brand || b.name || '')).filter(Boolean);
            }
        }

        return Array.from(new Set(prodBrands));
    };

    const resetForm = () => {
        setFormData({
            purchaseNo: '',
            date: new Date().toISOString().split('T')[0],
            supplierName: '',
            companyName: '',
            lcNo: '',
            challanNo: '',
            truckNo: '',
            warehouse: warehousesList[0] || 'HILI',
            items: [
                { productName: '', brandEntries: [{ brand: '', bag: '', qty: '', rate: '', total: 0 }], total: 0 }
            ],
            discount: 0,
            totalAmount: 0,
            paidAmount: 0,
            dueAmount: 0,
            remarks: ''
        });
        setEditingId(null);
    };

    const handleOpenModal = (purchaseToEdit = null) => {
        if (purchaseToEdit) {
            setEditingId(purchaseToEdit._id);
            const normalizedItems = (purchaseToEdit.items || []).map(item => {
                if (item.brandEntries && item.brandEntries.length > 0) {
                    const bEntries = item.brandEntries.map(be => {
                        const pktSize = getProductPacketSize(item.productName || item.product || '', be.brand || '');
                        const qVal = parseFloat(be.qty) || 0;
                        const bVal = be.bag !== undefined && be.bag !== '' ? be.bag : (be.packet !== undefined && be.packet !== '' ? be.packet : (qVal > 0 && pktSize > 0 ? (qVal / pktSize) : ''));
                        return {
                            ...be,
                            bag: bVal,
                            qty: be.qty !== undefined ? be.qty : '',
                            rate: be.rate !== undefined ? be.rate : '',
                            total: be.total || 0
                        };
                    });
                    return { ...item, brandEntries: bEntries };
                }
                const pktSize = getProductPacketSize(item.productName || item.product || '', item.brand || '');
                const qVal = parseFloat(item.qty) || 0;
                const bVal = item.bag !== undefined && item.bag !== '' ? item.bag : (item.packet !== undefined && item.packet !== '' ? item.packet : (qVal > 0 && pktSize > 0 ? (qVal / pktSize) : ''));
                return {
                    productName: item.productName || item.product || '',
                    brandEntries: [
                        { brand: item.brand || '', bag: bVal, qty: item.qty || '', rate: item.rate || item.purchasedPrice || '', total: item.total || 0 }
                    ],
                    total: item.total || 0
                };
            });
            setFormData({ ...purchaseToEdit, items: normalizedItems });
        } else {
            resetForm();
        }
        setShowModal(true);
    };

    const recalculateTotals = (updatedItems) => {
        let grandTotal = 0;
        updatedItems.forEach(item => {
            let itemTotal = 0;
            if (item.brandEntries && item.brandEntries.length > 0) {
                item.brandEntries.forEach(b => {
                    const q = parseFloat(b.qty) || 0;
                    const r = parseFloat(b.rate) || 0;
                    b.total = q * r;
                    itemTotal += b.total;
                });
            }
            item.total = itemTotal;
            grandTotal += itemTotal;
        });

        const paid = parseFloat(formData.paidAmount) || 0;
        const due = Math.max(0, grandTotal - paid);

        setFormData(prev => ({
            ...prev,
            items: updatedItems,
            totalAmount: grandTotal,
            dueAmount: due
        }));
    };

    const handleProductChange = (pIdx, name) => {
        const updatedItems = [...formData.items];
        updatedItems[pIdx].productName = name;
        if (updatedItems[pIdx].brandEntries) {
            updatedItems[pIdx].brandEntries.forEach(be => {
                const pktSize = getProductPacketSize(name, be.brand);
                if (pktSize > 0) {
                    if (be.bag && !be.qty) {
                        const bagVal = parseFloat(be.bag) || 0;
                        be.qty = (bagVal * pktSize).toString();
                    } else if (be.qty && !be.bag) {
                        const qtyVal = parseFloat(be.qty) || 0;
                        const calcBag = qtyVal / pktSize;
                        be.bag = calcBag % 1 === 0 ? calcBag.toString() : calcBag.toFixed(2);
                    }
                }
            });
        }
        setFormData(prev => ({ ...prev, items: updatedItems }));
    };

    const handleBrandChange = (pIdx, bIdx, field, value) => {
        const updatedItems = [...formData.items];
        if (!updatedItems[pIdx].brandEntries) {
            updatedItems[pIdx].brandEntries = [{ brand: '', bag: '', qty: '', rate: '', total: 0 }];
        }
        updatedItems[pIdx].brandEntries[bIdx][field] = value;

        const currentBrand = updatedItems[pIdx].brandEntries[bIdx].brand || '';
        const pktSize = getProductPacketSize(updatedItems[pIdx].productName, currentBrand);

        if (field === 'brand') {
            const currentBag = parseFloat(updatedItems[pIdx].brandEntries[bIdx].bag) || 0;
            const currentQty = parseFloat(updatedItems[pIdx].brandEntries[bIdx].qty) || 0;
            if (pktSize > 0) {
                if (currentBag > 0) {
                    const calculatedQty = currentBag * pktSize;
                    updatedItems[pIdx].brandEntries[bIdx].qty = calculatedQty.toString();
                } else if (currentQty > 0) {
                    const calculatedBag = currentQty / pktSize;
                    const formattedBag = calculatedBag % 1 === 0 ? calculatedBag.toString() : calculatedBag.toFixed(2);
                    updatedItems[pIdx].brandEntries[bIdx].bag = formattedBag;
                }
            }
        } else if (field === 'bag') {
            const bagVal = parseFloat(value);
            if (!isNaN(bagVal) && bagVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedQty = bagVal * pktSize;
                    updatedItems[pIdx].brandEntries[bIdx].qty = calculatedQty === 0 ? '' : calculatedQty.toString();
                }
            } else if (value === '') {
                updatedItems[pIdx].brandEntries[bIdx].qty = '';
            }
        } else if (field === 'qty') {
            const qtyVal = parseFloat(value);
            if (!isNaN(qtyVal) && qtyVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedBag = qtyVal / pktSize;
                    const formattedBag = calculatedBag % 1 === 0 ? calculatedBag.toString() : calculatedBag.toFixed(2);
                    updatedItems[pIdx].brandEntries[bIdx].bag = calculatedBag === 0 ? '' : formattedBag;
                }
            } else if (value === '') {
                updatedItems[pIdx].brandEntries[bIdx].bag = '';
            }
        }

        const q = parseFloat(updatedItems[pIdx].brandEntries[bIdx].qty) || 0;
        const r = parseFloat(updatedItems[pIdx].brandEntries[bIdx].rate) || 0;
        updatedItems[pIdx].brandEntries[bIdx].total = q * r;

        recalculateTotals(updatedItems);
    };

    const addBrandEntry = (pIdx) => {
        const updatedItems = [...formData.items];
        if (!updatedItems[pIdx].brandEntries) {
            updatedItems[pIdx].brandEntries = [];
        }
        updatedItems[pIdx].brandEntries.push({ brand: '', bag: '', qty: '', rate: '', total: 0 });
        recalculateTotals(updatedItems);
    };

    const removeBrandEntry = (pIdx, bIdx) => {
        const updatedItems = [...formData.items];
        if (!updatedItems[pIdx].brandEntries || updatedItems[pIdx].brandEntries.length <= 1) return;
        updatedItems[pIdx].brandEntries = updatedItems[pIdx].brandEntries.filter((_, idx) => idx !== bIdx);
        recalculateTotals(updatedItems);
    };

    const handleAddItem = () => {
        const newItem = { productName: '', brandEntries: [{ brand: '', bag: '', qty: '', rate: '', total: 0 }], total: 0 };
        const updatedItems = [...formData.items, newItem];
        recalculateTotals(updatedItems);
    };

    const handleRemoveItem = (index) => {
        if (formData.items.length === 1) return;
        const updatedItems = formData.items.filter((_, idx) => idx !== index);
        recalculateTotals(updatedItems);
    };

    const updateWarehouseStockForPurchase = async (purchaseData) => {
        try {
            const stockRes = await axios.get(`${API_BASE_URL}/api/stock`);
            const existingStock = Array.isArray(stockRes.data) ? stockRes.data : [];
            const purchaseNo = (purchaseData.purchaseNo || '').trim();
            const targetWarehouse = (purchaseData.warehouse || 'HILI').trim();

            for (const item of (purchaseData.items || [])) {
                const pName = (item.productName || '').trim();
                if (!pName) continue;
                const pktSize = getProductPacketSize(pName);

                const entries = item.brandEntries && item.brandEntries.length > 0
                    ? item.brandEntries
                    : [{ brand: item.brand || '', bag: item.bag || item.packet || 0, qty: item.qty || 0, rate: item.rate || 0 }];

                for (const be of entries) {
                    const bName = (be.brand || '').trim();
                    const qty = parseFloat(be.qty) || 0;
                    const pkt = parseFloat(be.bag || be.packet || 0);
                    if (!bName || qty <= 0) continue;

                    // Find a dedicated stock record for this purchase + product + brand
                    const existing = existingStock.find(s =>
                        (s.lcNo || '').trim() === purchaseNo &&
                        (s.productName || s.product || '').trim().toLowerCase() === pName.toLowerCase() &&
                        (s.brand || '').trim().toLowerCase() === bName.toLowerCase()
                    );

                    if (existing) {
                        // Update the dedicated record in place
                        const { _id, createdAt, updatedAt, ...rest } = existing;
                        await axios.put(`${API_BASE_URL}/api/stock/${_id}`, {
                            ...rest,
                            quantity: qty,
                            inHouseQuantity: qty,
                            totalInHouseQuantity: qty,
                            packet: pkt,
                            inHousePacket: pkt,
                            totalInHousePacket: pkt,
                            packetSize: pktSize,
                            port: targetWarehouse,
                            exporter: purchaseData.companyName || purchaseData.supplierName || rest.exporter || '',
                            purchasedPrice: parseFloat(be.rate) || rest.purchasedPrice || 0,
                        });
                    } else {
                        // Create a new dedicated stock record for this purchase
                        await axios.post(`${API_BASE_URL}/api/stock`, {
                            date: purchaseData.date || new Date().toISOString().split('T')[0],
                            lcNo: purchaseNo,
                            warehouse: targetWarehouse,
                            whName: targetWarehouse,
                            productName: pName,
                            brand: bName,
                            quantity: qty,
                            inHouseQuantity: qty,
                            totalInHouseQuantity: qty,
                            inHousePacket: pkt,
                            totalInHousePacket: pkt,
                            packet: pkt,
                            packetSize: pktSize,
                            port: targetWarehouse,
                            exporter: purchaseData.companyName || purchaseData.supplierName || '',
                            purchasedPrice: parseFloat(be.rate) || 0,
                            status: 'Accepted',
                            requestedBy: purchaseData.createdBy || 'Purchase',
                            requestedByUsername: purchaseData.createdBy || 'Purchase',
                            unit: item.unit || 'kg',
                        });
                    }
                }
            }
        } catch (err) {
            console.error('Error updating warehouse stock for purchase:', err);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            const isAdminUser = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin';
            const initialStatus = (canApprove || isAdminUser) ? 'Accepted' : 'Requested';
            const generatedNo = formData.purchaseNo || `PUR-${String(purchases.length + 1).padStart(4, '0')}`;
            const employeeId = currentUser?.employeeId || currentUser?.username || 'admin';
            const employeeDisplayName = currentUser?.name || currentUser?.nameEn || currentUser?.username || 'Admin';
            const employeeRole = currentUser?.role || 'admin';
            const payload = {
                ...formData,
                purchaseNo: generatedNo,
                status: editingId ? formData.status : initialStatus,
                createdBy: editingId ? (formData.createdBy || employeeId) : employeeId,
                createdByName: editingId ? (formData.createdByName || employeeDisplayName) : employeeDisplayName,
                entryBy: editingId ? (formData.entryBy || employeeId) : employeeId,
                entryByName: editingId ? (formData.entryByName || employeeDisplayName) : employeeDisplayName,
                entryByRole: editingId ? (formData.entryByRole || employeeRole) : employeeRole,
                ...(editingId ? {
                    editedBy: employeeId,
                    editedByName: employeeDisplayName,
                    editedByRole: employeeRole
                } : {})
            };

            const now = new Date();
            const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const employeeName = currentUser?.name || currentUser?.username || 'An employee';
            const targetRoles = ['admin', 'incharge', 'purchase manager'];
            const targetUsers = [payload.createdBy].filter(Boolean);
            if (!targetUsers.includes('admin')) targetUsers.push('admin');

            if (editingId) {
                await axios.put(`${API_BASE_URL}/api/purchases/${editingId}`, payload);
            } else {
                await axios.post(`${API_BASE_URL}/api/purchases`, payload);
            }

            setShowModal(false);
            queryClient.invalidateQueries({ queryKey: ['purchases'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['purchase-receives'] });
            fetchPurchases(true);
            if (typeof fetchStockRecords === 'function') fetchStockRecords();
            if (typeof refreshPendingIndicators === 'function') refreshPendingIndicators();
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'purchases', action: editingId ? 'update' : 'create' } }));

            (async () => {
                try {
                    if (addNotification) {
                        if (editingId) {
                            await addNotification(
                                'Purchase Request Updated',
                                `${dateStr} | ${timeStr} | ${employeeName} has updated purchase entry (${generatedNo})`,
                                targetRoles,
                                targetUsers
                            );
                        } else {
                            await addNotification(
                                payload.status === 'Accepted'
                                    ? 'New Purchase Entry Saved'
                                    : 'New Purchase Requested',
                                `${dateStr} | ${timeStr} | ${employeeName} has ${payload.status === 'Accepted' ? 'added' : 'requested'} purchase entry (${generatedNo})`,
                                targetRoles,
                                targetUsers
                            );
                        }
                    }
                } catch (notifErr) {
                    console.error('Error sending purchase notification:', notifErr);
                }
            })();
        } catch (error) {
            console.error('Error saving purchase:', error);
            if (addNotification) addNotification('Error', 'Failed to save purchase entry.', ['admin'], [currentUser?.username]);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleStatusUpdate = async (purchase, newStatus) => {
        const purId = String(purchase._id || purchase.id || '');
        const purNo = String(purchase.purchaseNo || '').trim().toUpperCase();
        const isMatch = (p) => (purId && String(p._id || p.id || '') === purId) || (purNo && String(p.purchaseNo || '').trim().toUpperCase() === purNo);

        try {
            const employeeId = currentUser?.employeeId || currentUser?.username || 'admin';
            const employeeDisplayName = currentUser?.name || currentUser?.nameEn || currentUser?.username || 'Admin';
            const updated = {
                ...purchase,
                status: newStatus,
                isEdited: false,
                approvedBy: employeeId,
                approvedByName: employeeDisplayName
            };

            // Record status update in anti-rollback ref
            recentStatusUpdatesRef.current.set(purId, {
                status: newStatus,
                isEdited: false,
                time: Date.now()
            });
            if (purNo) {
                recentStatusUpdatesRef.current.set(purNo, {
                    status: newStatus,
                    isEdited: false,
                    time: Date.now()
                });
            }

            // Instant optimistic update (0ms disappearance from requested view)
            setPurchases(prev => {
                if (isRequestedOnly) {
                    return (prev || []).filter(p => !isMatch(p));
                }
                return (prev || []).map(p => isMatch(p) ? updated : p);
            });
            queryClient.setQueryData(['purchases'], (old = []) =>
                Array.isArray(old) ? old.map(p => isMatch(p) ? updated : p) : []
            );
            if (typeof refreshPendingIndicators === 'function') refreshPendingIndicators();

            await axios.put(`${API_BASE_URL}/api/purchases/${purchase._id}`, updated);
            fetchPurchases(true);
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'purchases', action: 'status_update' } }));

            (async () => {
                try {
                    if (addNotification) {
                        const now = new Date();
                        const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
                        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const employeeName = currentUser?.name || currentUser?.username || 'An employee';
                        await addNotification(
                            `Purchase Request ${newStatus}`,
                            `${dateStr} | ${timeStr} | Purchase entry (${purchase.purchaseNo}) was ${newStatus.toLowerCase()} by ${employeeName}`,
                            ['admin', 'incharge', 'purchase manager'],
                            [purchase.createdBy, 'admin'].filter(Boolean)
                        );
                    }
                    queryClient.invalidateQueries({ queryKey: ['purchases'] });
                    queryClient.invalidateQueries({ queryKey: ['stock'] });
                    queryClient.invalidateQueries({ queryKey: ['purchase-receives'] });
                    if (typeof refreshPendingIndicators === 'function') refreshPendingIndicators();
                } catch (bgErr) {
                    console.error('Error in background purchase post-accept sync:', bgErr);
                }
            })();
        } catch (error) {
            console.error('Error updating purchase status:', error);
        }
    };

    const reverseWarehouseStockForPurchase = async (purchaseData) => {
        try {
            const stockRes = await axios.get(`${API_BASE_URL}/api/stock`);
            const existingStock = Array.isArray(stockRes.data) ? stockRes.data : [];
            const purchaseNo = (purchaseData.purchaseNo || '').trim();

            const purchaseStockRecords = existingStock.filter(s =>
                (s.lcNo || '').trim() === purchaseNo
            );

            for (const record of purchaseStockRecords) {
                try {
                    await axios.delete(`${API_BASE_URL}/api/stock/${record._id}`);
                } catch (delErr) {
                    console.error(`Failed to delete stock record ${record._id}:`, delErr);
                }
            }
        } catch (err) {
            console.error('Error reversing warehouse stock for purchase:', err);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('Are you sure you want to delete this purchase entry?')) return;
        try {
            queryClient.setQueryData(['purchases'], (old = []) => old.filter(p => p._id !== id));
            const purchaseToDelete = purchases.find(p => p._id === id);
            if (purchaseToDelete) {
                await reverseWarehouseStockForPurchase(purchaseToDelete);
            }
            await axios.delete(`${API_BASE_URL}/api/purchases/${id}`);
            if (addNotification) addNotification('Purchase deleted and stock reversed successfully!', 'success');
            queryClient.invalidateQueries({ queryKey: ['purchases'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['purchase-receives'] });
            fetchPurchases();
            if (typeof fetchStockRecords === 'function') fetchStockRecords();
        } catch (error) {
            console.error('Error deleting purchase:', error);
        }
    };

    return (
        <div className="space-y-6">
            {/* Header & Controls */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="w-full md:w-auto">
                    <h2 className="text-2xl font-black text-gray-900 tracking-tight text-center md:text-left">Purchase Management</h2>
                </div>

                {/* Center Search & Requested Toggle */}
                <div className="flex-1 w-full max-w-none md:max-w-xl mx-auto flex flex-col items-center gap-2">
                    <div className="w-full relative group">
                        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                            <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                        </div>
                        <input
                            type="text"
                            placeholder="Search by purchase no, company, LC no..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="block w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-[13px] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setIsRequestedOnly(!isRequestedOnly)}
                            className={`relative px-4 py-1.5 rounded-full text-xs font-bold transition-all border ${isRequestedOnly ? 'bg-blue-600 border-blue-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300 hover:text-blue-600'}`}
                        >
                            Requested
                            {requestedCount > 0 && (
                                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center px-1 rounded-full bg-red-500 text-[10px] font-bold text-white shadow-sm animate-pulse border-2 border-white">
                                    {requestedCount}
                                </span>
                            )}
                        </button>
                    </div>
                </div>

                {/* Action Buttons */}
                <div className="w-full md:w-auto flex flex-row items-center justify-between md:justify-end gap-2">
                    {/* Advanced Filter Button & Dropdown Panel Container */}
                    <div className="relative flex-1 md:flex-none">
                        <button
                            ref={filterButtonRef}
                            onClick={() => setShowFilterPanel(!showFilterPanel)}
                            className={`w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-xl transition-all border ${showFilterPanel || hasActiveFilters ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300'} h-[42px] font-semibold text-sm`}
                        >
                            <FunnelIcon className={`w-4 h-4 ${showFilterPanel || hasActiveFilters ? 'text-white' : 'text-gray-400'}`} />
                            <span>Filter</span>
                            {hasActiveFilters && (
                                <span className="flex items-center justify-center w-5 h-5 text-[11px] font-bold rounded-full bg-white text-blue-600 ml-0.5 shadow-sm">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {/* Filter Dropdown Panel */}
                        {showFilterPanel && (
                            <div
                                ref={filterPanelRef}
                                className="fixed inset-x-4 top-[140px] md:absolute md:inset-auto md:right-0 md:mt-3 md:top-auto w-auto md:w-[420px] bg-white border border-gray-200 rounded-2xl shadow-2xl z-[60] p-5 opacity-100 scale-100 transform transform-gpu transition-all duration-200 ease-out origin-top-right text-left"
                            >
                                <div className="flex items-center justify-between mb-4 border-b border-gray-100 pb-3">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 bg-blue-50 text-blue-600 rounded-lg">
                                            <FunnelIcon className="w-4 h-4" />
                                        </div>
                                        <h3 className="font-bold text-gray-800 text-[15px]">Filter Purchases</h3>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {hasActiveFilters && (
                                            <button
                                                type="button"
                                                onClick={resetFilters}
                                                className="text-[12px] font-bold text-gray-500 hover:text-blue-600 transition-colors px-2 py-1 bg-gray-50 hover:bg-blue-50 rounded-md"
                                            >
                                                Reset All
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setShowFilterPanel(false)}
                                            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                                        >
                                            <XIcon className="w-5 h-5" />
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-4">
                                    {/* Status Filter */}
                                    <div>
                                        <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block mb-1.5">Status</label>
                                        <div className="flex flex-wrap gap-1.5">
                                            {[
                                                {
                                                    label: 'All',
                                                    value: 'all',
                                                    activeCls: 'bg-gray-800 text-white shadow-md shadow-gray-700/30 font-bold',
                                                    inactiveCls: 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                                },
                                                {
                                                    label: 'Accepted',
                                                    value: 'Accepted',
                                                    dot: 'bg-green-500',
                                                    activeCls: 'bg-green-600 text-white shadow-md shadow-green-500/30 font-bold',
                                                    inactiveCls: 'bg-green-50 text-green-700 border border-green-200/60 hover:bg-green-100'
                                                },
                                                {
                                                    label: 'Not Completed',
                                                    value: 'Not Completed',
                                                    dot: 'bg-amber-500',
                                                    activeCls: 'bg-amber-500 text-white shadow-md shadow-amber-500/30 font-bold',
                                                    inactiveCls: 'bg-amber-50 text-amber-700 border border-amber-200/60 hover:bg-amber-100'
                                                },
                                                {
                                                    label: 'Completed',
                                                    value: 'Completed',
                                                    dot: 'bg-blue-500',
                                                    activeCls: 'bg-blue-600 text-white shadow-md shadow-blue-500/30 font-bold',
                                                    inactiveCls: 'bg-blue-50 text-blue-700 border border-blue-200/60 hover:bg-blue-100'
                                                },
                                                {
                                                    label: 'Requested',
                                                    value: 'Requested',
                                                    dot: 'bg-purple-500',
                                                    activeCls: 'bg-purple-600 text-white shadow-md shadow-purple-500/30 font-bold',
                                                    inactiveCls: 'bg-purple-50 text-purple-700 border border-purple-200/60 hover:bg-purple-100'
                                                }
                                            ].map((opt) => {
                                                const currentStatusList = Array.isArray(filters.status)
                                                    ? filters.status
                                                    : (filters.status ? [filters.status] : ['all']);
                                                const isSelected = currentStatusList.includes(opt.value);
                                                return (
                                                    <button
                                                        key={opt.value}
                                                        type="button"
                                                        onClick={() => handleStatusToggle(opt.value)}
                                                        className={`px-3 py-1 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5 ${
                                                            isSelected ? opt.activeCls : opt.inactiveCls
                                                        }`}
                                                    >
                                                        {opt.dot && (
                                                            <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : opt.dot}`} />
                                                        )}
                                                        {opt.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {/* Quick Range */}
                                    <div>
                                        <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block mb-1.5">Quick Range</label>
                                        <div className="flex flex-wrap gap-1.5">
                                            {['all', 'today', 'weekly', 'monthly', 'yearly'].map(range => (
                                                <button
                                                    key={range}
                                                    type="button"
                                                    onClick={() => handleQuickRange(range)}
                                                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-all capitalize ${filters.quickRange === range ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                                                >
                                                    {range}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Date Range with CustomDatePicker */}
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Start Date</label>
                                            <CustomDatePicker
                                                value={filters.startDate}
                                                onChange={(e) => handleFilterChange('startDate', e.target.value)}
                                                compact
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">End Date</label>
                                            <CustomDatePicker
                                                value={filters.endDate}
                                                onChange={(e) => handleFilterChange('endDate', e.target.value)}
                                                compact
                                                rightAlign={true}
                                            />
                                        </div>
                                    </div>

                                    {/* Supplier / Company */}
                                    <div className="space-y-1 relative">
                                        <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Supplier / Company</label>
                                        <button
                                            type="button"
                                            onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'company' ? null : 'company')}
                                            className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                        >
                                            <span className={`truncate ${filters.companyName ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>
                                                {filters.companyName || 'All Suppliers / Companies'}
                                            </span>
                                            <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${filterDropdownOpen === 'company' ? 'rotate-180' : ''}`} />
                                        </button>
                                        {filterDropdownOpen === 'company' && (
                                            <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 flex flex-col w-full overflow-hidden">
                                                <div className="p-2 border-b border-gray-100 bg-white sticky top-0">
                                                    <div className="relative">
                                                        <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                        <input
                                                            type="text"
                                                            placeholder="Search supplier..."
                                                            value={filterSearchInputs.companyName}
                                                            onChange={(e) => setFilterSearchInputs(p => ({ ...p, companyName: e.target.value }))}
                                                            className="w-full pl-8 pr-2 py-1 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-500"
                                                            onClick={(e) => e.stopPropagation()}
                                                        />
                                                    </div>
                                                </div>
                                                <div className="overflow-y-auto max-h-44">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleFilterChange('companyName', '')}
                                                        className={`w-full px-3 py-2 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${!filters.companyName ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                    >
                                                        <span>All Suppliers</span>
                                                        {!filters.companyName && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                    </button>
                                                    {uniqueSuppliers.filter(s => s.toLowerCase().includes((filterSearchInputs.companyName || '').toLowerCase())).map(s => (
                                                        <button
                                                            key={s}
                                                            type="button"
                                                            onClick={() => handleFilterChange('companyName', s)}
                                                            className={`w-full px-3 py-2 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${filters.companyName === s ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                        >
                                                            <span className="truncate">{s}</span>
                                                            {filters.companyName === s && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* Warehouse Filter */}
                                    <div className="space-y-1 relative">
                                        <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Warehouse</label>
                                        <button
                                            type="button"
                                            onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'warehouse' ? null : 'warehouse')}
                                            className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                        >
                                            <span className={`truncate ${filters.warehouse ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>
                                                {filters.warehouse || 'All Warehouses'}
                                            </span>
                                            <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform ${filterDropdownOpen === 'warehouse' ? 'rotate-180' : ''}`} />
                                        </button>
                                        {filterDropdownOpen === 'warehouse' && (
                                            <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 flex flex-col w-full overflow-hidden">
                                                <div className="overflow-y-auto max-h-44">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleFilterChange('warehouse', '')}
                                                        className={`w-full px-3 py-2 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${!filters.warehouse ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                    >
                                                        <span>All Warehouses</span>
                                                        {!filters.warehouse && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                    </button>
                                                    {uniqueWarehouses.map(wh => (
                                                        <button
                                                            key={wh}
                                                            type="button"
                                                            onClick={() => handleFilterChange('warehouse', wh)}
                                                            className={`w-full px-3 py-2 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${filters.warehouse === wh ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                        >
                                                            <span className="truncate">{wh}</span>
                                                            {filters.warehouse === wh && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* Product & Brand Filters Grid */}
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1 relative">
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Product</label>
                                            <button
                                                type="button"
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'product' ? null : 'product')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate text-xs ${filters.productName ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>
                                                    {filters.productName || 'All Products'}
                                                </span>
                                                <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform ${filterDropdownOpen === 'product' ? 'rotate-180' : ''}`} />
                                            </button>
                                            {filterDropdownOpen === 'product' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 flex flex-col w-full overflow-hidden">
                                                    <div className="p-2 border-b border-gray-100 bg-white sticky top-0">
                                                        <input
                                                            type="text"
                                                            placeholder="Search product..."
                                                            value={filterSearchInputs.productName}
                                                            onChange={(e) => setFilterSearchInputs(p => ({ ...p, productName: e.target.value }))}
                                                            className="w-full px-2 py-1 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-500"
                                                            onClick={(e) => e.stopPropagation()}
                                                        />
                                                    </div>
                                                    <div className="overflow-y-auto max-h-40">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleFilterChange('productName', '')}
                                                            className={`w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${!filters.productName ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                        >
                                                            <span>All Products</span>
                                                            {!filters.productName && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                        </button>
                                                        {uniqueProducts.filter(p => p.toLowerCase().includes((filterSearchInputs.productName || '').toLowerCase())).map(p => (
                                                            <button
                                                                key={p}
                                                                type="button"
                                                                onClick={() => handleFilterChange('productName', p)}
                                                                className={`w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${filters.productName === p ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                            >
                                                                <span className="truncate">{p}</span>
                                                                {filters.productName === p && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <div className="space-y-1 relative">
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Brand</label>
                                            <button
                                                type="button"
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'brand' ? null : 'brand')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate text-xs ${filters.brand ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>
                                                    {filters.brand || 'All Brands'}
                                                </span>
                                                <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform ${filterDropdownOpen === 'brand' ? 'rotate-180' : ''}`} />
                                            </button>
                                            {filterDropdownOpen === 'brand' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 flex flex-col w-full overflow-hidden">
                                                    <div className="p-2 border-b border-gray-100 bg-white sticky top-0">
                                                        <input
                                                            type="text"
                                                            placeholder="Search brand..."
                                                            value={filterSearchInputs.brand}
                                                            onChange={(e) => setFilterSearchInputs(p => ({ ...p, brand: e.target.value }))}
                                                            className="w-full px-2 py-1 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-500"
                                                            onClick={(e) => e.stopPropagation()}
                                                        />
                                                    </div>
                                                    <div className="overflow-y-auto max-h-40">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleFilterChange('brand', '')}
                                                            className={`w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${!filters.brand ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                        >
                                                            <span>All Brands</span>
                                                            {!filters.brand && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                        </button>
                                                        {uniqueBrands.filter(b => b.toLowerCase().includes((filterSearchInputs.brand || '').toLowerCase())).map(b => (
                                                            <button
                                                                key={b}
                                                                type="button"
                                                                onClick={() => handleFilterChange('brand', b)}
                                                                className={`w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${filters.brand === b ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                            >
                                                                <span className="truncate">{b}</span>
                                                                {filters.brand === b && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-5 pt-3 border-t border-gray-100 flex justify-end">
                                    <button
                                        type="button"
                                        onClick={() => setShowFilterPanel(false)}
                                        className="px-5 py-2 bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
                                    >
                                        Apply Filters
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Report Button */}
                    <button
                        type="button"
                        onClick={() => setShowReportModal(true)}
                        className="flex-1 md:flex-none w-full md:w-auto flex justify-center items-center gap-2 px-4 py-2 bg-white border border-gray-200 text-gray-700 rounded-xl hover:bg-gray-50 hover:border-gray-300 transition-all shadow-sm active:scale-95 h-[42px] font-semibold text-sm"
                    >
                        <BarChartIcon className="w-4 h-4 text-blue-600" />
                        <span>Report</span>
                    </button>

                    {/* Add Purchase Button */}
                    {canAdd && (
                        <button
                            onClick={() => handleOpenModal()}
                            className="flex-1 md:flex-none w-full md:w-auto justify-center px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/20 transition-all transform active:scale-95 flex items-center gap-2 text-sm h-[42px]"
                        >
                            <PlusIcon className="w-4 h-4" /> <span>Add Purchase</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Active Filter Badges */}
            {hasActiveFilters && (
                <div className="flex flex-wrap items-center gap-2 bg-blue-50/60 border border-blue-100 rounded-xl px-3 py-2 text-xs">
                    <span className="text-gray-500 font-bold text-[11px] uppercase tracking-wider">Active Filters:</span>
                    {filters.quickRange && filters.quickRange !== 'all' && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-blue-700 border border-blue-200 font-medium shadow-xs">
                            Range: {filters.quickRange.charAt(0).toUpperCase() + filters.quickRange.slice(1)}
                            <button type="button" onClick={() => handleQuickRange('all')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    {filters.startDate && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-blue-700 border border-blue-200 font-medium shadow-xs">
                            From: {formatDate(filters.startDate)}
                            <button type="button" onClick={() => handleFilterChange('startDate', '')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    {filters.endDate && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-blue-700 border border-blue-200 font-medium shadow-xs">
                            To: {formatDate(filters.endDate)}
                            <button type="button" onClick={() => handleFilterChange('endDate', '')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    {filters.companyName && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-indigo-700 border border-indigo-200 font-medium shadow-xs">
                            Supplier: {filters.companyName}
                            <button type="button" onClick={() => handleFilterChange('companyName', '')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    {filters.warehouse && filters.warehouse !== 'All' && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-emerald-700 border border-emerald-200 font-medium shadow-xs">
                            WH: {filters.warehouse}
                            <button type="button" onClick={() => handleFilterChange('warehouse', '')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    {filters.productName && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-purple-700 border border-purple-200 font-medium shadow-xs">
                            Product: {filters.productName}
                            <button type="button" onClick={() => handleFilterChange('productName', '')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    {filters.brand && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-amber-700 border border-amber-200 font-medium shadow-xs">
                            Brand: {filters.brand}
                            <button type="button" onClick={() => handleFilterChange('brand', '')} className="hover:text-red-600"><XIcon className="w-3 h-3" /></button>
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={resetFilters}
                        className="ml-auto text-[11px] font-bold text-red-600 hover:text-red-800 hover:underline px-1 py-0.5"
                    >
                        Reset All
                    </button>
                </div>
            )}

            {/* Summary Cards matching Stock Management card style */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
                <div className="bg-white border bg-blue-50/50 border-blue-100 p-3 md:p-4 rounded-2xl shadow-sm transition-all hover:shadow-md hover:scale-[1.02] flex flex-col justify-between h-full">
                    <div className="text-[10px] md:text-[11px] font-bold text-blue-600 uppercase tracking-wider mb-1 whitespace-nowrap">Total Purchases</div>
                    <div className="text-sm md:text-lg font-black text-blue-700 truncate leading-tight">৳ {stats.totalPurchases.toLocaleString('en-IN')}</div>
                </div>
                <div className="bg-white border bg-indigo-50/50 border-indigo-100 p-3 md:p-4 rounded-2xl shadow-sm transition-all hover:shadow-md hover:scale-[1.02] flex flex-col justify-between h-full">
                    <div className="text-[10px] md:text-[11px] font-bold text-indigo-600 uppercase tracking-wider mb-1 whitespace-nowrap">Total Quantity</div>
                    <div className="text-sm md:text-lg font-black text-indigo-700 truncate leading-tight">{Math.round(stats.totalQty).toLocaleString('en-US')} kg</div>
                </div>
                <div className="bg-white border bg-emerald-50/50 border-emerald-100 p-3 md:p-4 rounded-2xl shadow-sm transition-all hover:shadow-md hover:scale-[1.02] flex flex-col justify-between h-full">
                    <div className="text-[10px] md:text-[11px] font-bold text-emerald-600 uppercase tracking-wider mb-1 whitespace-nowrap">Total Paid</div>
                    <div className="text-sm md:text-lg font-black text-emerald-700 truncate leading-tight">৳ {stats.totalPaid.toLocaleString('en-IN')}</div>
                </div>
                <div className="bg-white border bg-orange-50/50 border-orange-100 p-3 md:p-4 rounded-2xl shadow-sm transition-all hover:shadow-md hover:scale-[1.02] flex flex-col justify-between h-full">
                    <div className="text-[10px] md:text-[11px] font-bold text-orange-600 uppercase tracking-wider mb-1 whitespace-nowrap">Total Balance</div>
                    <div className="text-sm md:text-lg font-black text-orange-700 truncate leading-tight">৳ {stats.totalDue.toLocaleString('en-IN')}</div>
                </div>
            </div>

            {/* Table Section */}
            <div className="bg-white/60 backdrop-blur-xl border border-white/50 rounded-2xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="sale-mgmt-table hidden md:table w-full">
                        <thead>
                            <tr>
                                <th className="sale-mgmt-th">Date</th>
                                <th className="sale-mgmt-th">Purchase No</th>
                                <th className="sale-mgmt-th">Supplier / Company</th>
                                <th className="sale-mgmt-th">Warehouse</th>
                                <th className="sale-mgmt-th">Product</th>
                                <th className="sale-mgmt-th">Brand</th>
                                <th className="sale-mgmt-th text-center">Qty (KG)</th>
                                <th className="sale-mgmt-th text-center">InHouse Qty</th>
                                <th className="sale-mgmt-th text-center">Remaining Qty</th>
                                <th className="sale-mgmt-th text-center">Price</th>
                                <th className="sale-mgmt-th text-center">Total Amount</th>
                                <th className="sale-mgmt-th text-center">Paid</th>
                                <th className="sale-mgmt-th text-center">Balance</th>
                                <th className="sale-mgmt-th text-center">Status</th>
                                {canShowEntryBy && <th className="sale-mgmt-th text-center">Entry By</th>}
                                <th className="sale-mgmt-th text-center">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {isLoading ? (
                                <tr>
                                    <td colSpan={15 + (canShowEntryBy ? 1 : 0)} className="px-6 py-12 text-center text-gray-500 font-medium">
                                        Loading purchase records...
                                    </td>
                                </tr>
                            ) : paginatedPurchases.length > 0 ? (
                                paginatedPurchases.map(p => (
                                    <tr key={p._id} className={`hover:bg-blue-50/50 transition-all border-b border-gray-50 last:border-0 align-middle ${highlightId && (String(p._id) === String(highlightId) || (p.purchaseNo && String(p.purchaseNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`} ref={el => { if (p.purchaseNo) rowRefs.current[p.purchaseNo] = el; }}
                                                    style={highlightId && (String(p._id) === String(highlightId) || (p.purchaseNo && String(p.purchaseNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm font-medium text-gray-600 align-top">{formatDate(p.date)}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm font-semibold text-blue-600 align-top">{p.purchaseNo || '—'}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm font-semibold text-gray-800 align-top">{p.companyName || p.supplierName || '—'}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm text-gray-600 font-bold align-top">{p.warehouse || 'HILI'}</td>
                                        <td className="px-3 py-4 text-sm font-semibold text-gray-800 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.productName}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-sm font-medium text-gray-700 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.brand}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-sm text-center font-bold text-gray-900 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.qty > 0 ? `${Number(e.qty).toLocaleString('en-US')} kg` : '—'}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-sm text-center font-bold text-emerald-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{`${Number(e.inHouseQty || 0).toLocaleString('en-US')} kg`}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-sm text-center font-bold text-orange-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{`${Number(e.remainingQty || 0).toLocaleString('en-US')} kg`}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-sm text-center font-bold text-gray-700 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.rate > 0 ? `৳${Number(e.rate).toLocaleString('en-IN')}` : '—'}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 whitespace-nowrap text-center text-sm font-black text-gray-900 align-top">৳{Number(p.totalAmount || 0).toLocaleString('en-IN')}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-center text-sm font-bold text-emerald-600 align-top">৳{Number(p.paidAmount || 0).toLocaleString('en-IN')}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-center text-sm font-bold text-orange-600 align-top">৳{Number(p.dueAmount || 0).toLocaleString('en-IN')}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-center align-top">
                                            {(() => {
                                                const { statusText, badgeClass } = computePurchaseStatus(p);
                                                return (
                                                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${badgeClass}`}>
                                                        {statusText}
                                                    </span>
                                                );
                                            })()}
                                        </td>
                                        {canShowEntryBy && (
                                            <td className="px-3 py-4 whitespace-nowrap text-center align-top">
                                                <div className="flex flex-col items-center gap-0.5">
                                                    <span className="text-xs font-semibold text-gray-700">
                                                        {getEntryByFirstName(p)}
                                                    </span>
                                                    {(p.editedBy || p.editedByName) &&
                                                     (p.editedBy || '').toLowerCase() !== 'admin' &&
                                                     (p.editedByName || '').toLowerCase() !== 'admin' && (
                                                        <span className="text-[10px] text-amber-600 font-medium">
                                                            ✎ {getEditedByFirstName(p)}
                                                        </span>
                                                    )}
                                                    {p.smApprovedByName && (
                                                        <span className="text-[10px] text-blue-600 font-medium" title="1st Approval">
                                                            ✓ {getFirstNameFromIdentifier(p.smApprovedByName || p.smApprovedBy)}
                                                        </span>
                                                    )}
                                                    {p.approvedByName && (
                                                        <span className="text-[10px] text-emerald-600 font-semibold" title="Approval">
                                                            ✓✓ {getFirstNameFromIdentifier(p.approvedByName || p.approvedBy)}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                        )}
                                        <td className="px-3 py-4 whitespace-nowrap text-center align-top">
                                            <div className="flex items-center justify-center gap-1.5">
                                                {canApprove && (p.status === 'Requested') && (
                                                    <>
                                                        <button onClick={() => handleStatusUpdate(p, 'Accepted')} className="p-1 hover:bg-emerald-50 text-gray-400 hover:text-emerald-600 rounded transition-colors" title="Accept">
                                                            <CheckIcon className="w-5 h-5" />
                                                        </button>
                                                        <button onClick={() => handleStatusUpdate(p, 'Rejected')} className="p-1 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded transition-colors" title="Reject">
                                                            <XIcon className="w-5 h-5" />
                                                        </button>
                                                    </>
                                                )}
                                                {canEdit && (
                                                    <button onClick={() => handleOpenModal(p)} className="p-1 hover:bg-blue-50 text-gray-400 hover:text-blue-600 rounded transition-colors" title="Edit">
                                                        <EditIcon className="w-5 h-5" />
                                                    </button>
                                                )}
                                                {canDelete && (
                                                    <button onClick={() => handleDelete(p._id)} className="p-1 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded transition-colors" title="Delete">
                                                        <TrashIcon className="w-5 h-5" />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            ) : (
                                <tr>
                                    <td colSpan={15 + (canShowEntryBy ? 1 : 0)} className="px-6 py-12 text-center text-gray-400">
                                        No purchase records found.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Mobile Card View */}
                <div className="block md:hidden px-3 py-3 space-y-3">
                    {isLoading ? (
                        Array(3).fill(0).map((_, i) => (
                            <div key={i} className="animate-pulse bg-white border border-gray-100 rounded-2xl p-4 space-y-3">
                                <div className="h-4 bg-gray-200 rounded w-1/3"></div>
                                <div className="h-6 bg-gray-200 rounded w-full"></div>
                                <div className="h-4 bg-gray-200 rounded w-1/2"></div>
                            </div>
                        ))
                    ) : paginatedPurchases.length > 0 ? (
                        paginatedPurchases.map((p, idx) => {
                            const sl = (currentPage - 1) * pageSize + idx + 1;
                            const { statusText, badgeClass } = computePurchaseStatus(p);
                            const brandEntries = getPurchaseBrandEntries(p);
                            const cardKey = p._id || idx;
                            const isExpanded = expandedMobileCardId === cardKey;

                            return (
                                <div
                                    key={cardKey}
                                    onClick={() => toggleCardExpansion(cardKey)}
                                    className={`bg-white border rounded-2xl overflow-hidden shadow-sm select-none transition-all duration-200 cursor-pointer ${
                                        isExpanded ? 'border-blue-200 ring-2 ring-blue-500/10 shadow-md' : 'border-gray-200 hover:border-gray-300'
                                    }`}
                                >
                                    {/* Card Header (Always Visible) */}
                                    <div className={`bg-gray-50/70 px-3.5 py-2.5 flex flex-col gap-1.5 transition-colors ${isExpanded ? 'border-b border-gray-100 bg-blue-50/20' : ''}`}>
                                        {/* Line 1: Purchase No & Status Badge */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                                                    #{sl}
                                                </span>
                                                <span className="text-xs font-black text-blue-600 truncate">
                                                    {p.purchaseNo || '—'}
                                                </span>
                                            </div>
                                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badgeClass}`}>
                                                {statusText}
                                            </span>
                                        </div>

                                        {/* Line 2: Date on top of Supplier / Company on left & Total Amount on right */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex-1 min-w-0 pr-2">
                                                <div className="text-[10px] font-bold text-gray-400 tracking-wider">
                                                    {formatDate(p.date)}
                                                </div>
                                                <div className="font-black text-gray-900 text-sm tracking-tight truncate">
                                                    {p.companyName || p.supplierName || '—'}
                                                </div>
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <span className="font-black text-blue-600 text-sm">
                                                    ৳{Number(p.totalAmount || 0).toLocaleString('en-IN')}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Card Body: Products Breakdown & Details (Expanded View) */}
                                    {isExpanded && (
                                        <div className="p-3.5 space-y-2.5 animate-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
                                            {/* Product Items Breakdown */}
                                            <div className="space-y-2">
                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                                                    Products ({brandEntries.length})
                                                </div>
                                                {brandEntries.map((e, eIdx) => (
                                                    <div key={eIdx} className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Product:</span>
                                                            <span className="font-bold text-gray-900 text-right">{e.productName}</span>
                                                        </div>
                                                        {e.brand && e.brand !== '—' && (
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Brand:</span>
                                                                <span className="font-bold text-gray-800 text-right">{e.brand}</span>
                                                            </div>
                                                        )}
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Warehouse:</span>
                                                            <span className="font-bold text-gray-800 text-right">{p.warehouse || 'HILI'}</span>
                                                        </div>
                                                        {p.lcNo && (
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">LC No:</span>
                                                                <span className="font-bold text-gray-900 text-right">{p.lcNo}</span>
                                                            </div>
                                                        )}
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Qty:</span>
                                                            <span className="font-bold text-gray-900 text-right">{e.qty > 0 ? `${Number(e.qty).toLocaleString('en-US')} kg` : '—'}</span>
                                                        </div>
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">InHouse:</span>
                                                            <span className="font-bold text-emerald-600 text-right">{`${Number(e.inHouseQty || 0).toLocaleString('en-US')} kg`}</span>
                                                        </div>
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Remaining:</span>
                                                            <span className="font-bold text-orange-600 text-right">{`${Number(e.remainingQty || 0).toLocaleString('en-US')} kg`}</span>
                                                        </div>
                                                        {e.rate > 0 && (
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Rate:</span>
                                                                <span className="font-bold text-gray-900 text-right">৳{Number(e.rate).toLocaleString('en-IN')}/kg</span>
                                                            </div>
                                                        )}
                                                        {brandEntries.length === 1 && (
                                                            <>
                                                                <div className="flex justify-between items-center pt-1.5 border-t border-gray-200/60">
                                                                    <span className="text-gray-500 font-medium">Paid:</span>
                                                                    <span className="font-bold text-emerald-600 text-right">৳{Number(p.paidAmount || 0).toLocaleString('en-IN')}</span>
                                                                </div>
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Due:</span>
                                                                    <span className={`font-bold text-right ${(p.dueAmount || 0) > 0 ? 'text-rose-600' : 'text-gray-700'}`}>৳{Number(p.dueAmount || 0).toLocaleString('en-IN')}</span>
                                                                </div>
                                                            </>
                                                        )}
                                                    </div>
                                                ))}

                                                {brandEntries.length > 1 && (
                                                    <div className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Paid:</span>
                                                            <span className="font-bold text-emerald-600 text-right">৳{Number(p.paidAmount || 0).toLocaleString('en-IN')}</span>
                                                        </div>
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Due:</span>
                                                            <span className={`font-bold text-right ${(p.dueAmount || 0) > 0 ? 'text-rose-600' : 'text-gray-700'}`}>৳{Number(p.dueAmount || 0).toLocaleString('en-IN')}</span>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Footer: Entry By & Action Buttons */}
                                            <div className="flex items-center justify-between pt-2 border-t border-gray-100 gap-2">
                                                <div className="text-[10px] text-gray-500 truncate">
                                                    {canShowEntryBy && (
                                                        <span>By: <strong className="text-gray-700">{getEntryByFirstName(p)}</strong></span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                    {canApprove && (p.status === 'Requested') && (
                                                        <>
                                                            <button
                                                                onClick={() => handleStatusUpdate(p, 'Accepted')}
                                                                className="px-2.5 py-1 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                                                            >
                                                                <CheckIcon className="w-3.5 h-3.5" /> Accept
                                                            </button>
                                                            <button
                                                                onClick={() => handleStatusUpdate(p, 'Rejected')}
                                                                className="px-2.5 py-1 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                                                            >
                                                                <XIcon className="w-3.5 h-3.5" /> Reject
                                                            </button>
                                                        </>
                                                    )}
                                                    {canEdit && (
                                                        <button
                                                            onClick={() => handleOpenModal(p)}
                                                            className="p-1.5 text-blue-600 bg-blue-50/80 hover:bg-blue-100 rounded-lg transition-colors"
                                                            title="Edit"
                                                        >
                                                            <EditIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    {canDelete && (
                                                        <button
                                                            onClick={() => handleDelete(p._id)}
                                                            className="p-1.5 text-rose-600 bg-rose-50/80 hover:bg-rose-100 rounded-lg transition-colors"
                                                            title="Delete"
                                                        >
                                                            <TrashIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    ) : (
                        <div className="py-12 px-4 text-center text-gray-400 bg-white rounded-2xl border border-gray-100">
                            No purchase records found.
                        </div>
                    )}
                </div>

                {/* Pagination Controls */}
                {filteredPurchases.length > 0 && (
                    <div className="border-t border-gray-100 bg-white/50 px-4 py-3">
                        <PaginationBar
                            currentPage={currentPage}
                            pageSize={pageSize}
                            totalItems={filteredPurchases.length}
                            onPageChange={setCurrentPage}
                            onPageSizeChange={(newSize) => {
                                setPageSize(newSize);
                                setCurrentPage(1);
                            }}
                            pageSizeOptions={['all', 15, 30, 50, 100]}
                        />
                    </div>
                )}
            </div>

            {/* Modal for Add / Edit Purchase */}
            {showModal && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 app-modal-overlay">
                    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setShowModal(false)} />
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 border border-gray-100 relative z-10 animate-in zoom-in duration-200">
                        <div className="flex items-center justify-between pb-4 border-b border-gray-100 mb-6">
                            <h3 className="text-xl font-black text-gray-900">{editingId ? 'Edit Purchase Entry' : 'New Purchase Entry'}</h3>
                            <button onClick={() => setShowModal(false)} className="p-2 hover:bg-gray-100 rounded-xl transition-colors">
                                <XIcon className="w-5 h-5 text-gray-500" />
                            </button>
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-6">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <CustomDatePicker
                                    label="Date"
                                    name="date"
                                    value={formData.date}
                                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                                    compact={true}
                                    required
                                />
                                <div className="relative font-sans">
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Supplier / Company</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            value={formData.companyName}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setFormData({ ...formData, companyName: val, supplierName: val });
                                                setCustomerSearch(val);
                                                setIsCustomerDropdownOpen(true);
                                                setHighlightedCustomerIdx(0);
                                            }}
                                            onFocus={() => {
                                                setCustomerSearch(formData.companyName || '');
                                                setIsCustomerDropdownOpen(true);
                                                setHighlightedCustomerIdx(0);
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'ArrowDown') {
                                                    e.preventDefault();
                                                    setHighlightedCustomerIdx(prev => (prev < filteredCustomers.length - 1 ? prev + 1 : 0));
                                                } else if (e.key === 'ArrowUp') {
                                                    e.preventDefault();
                                                    setHighlightedCustomerIdx(prev => (prev > 0 ? prev - 1 : filteredCustomers.length - 1));
                                                } else if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    if (filteredCustomers.length > 0) {
                                                        const hIdx = highlightedCustomerIdx >= 0 && highlightedCustomerIdx < filteredCustomers.length ? highlightedCustomerIdx : 0;
                                                        const selected = filteredCustomers[hIdx];
                                                        const comp = selected.companyName || '';
                                                        const cust = selected.customerName || selected.name || '';
                                                        const selectedName = comp || cust;
                                                        setFormData(prev => ({ ...prev, companyName: selectedName, supplierName: cust || selectedName, customerId: selected._id }));
                                                        setIsCustomerDropdownOpen(false);
                                                        setHighlightedCustomerIdx(0);
                                                    }
                                                } else if (e.key === 'Escape') {
                                                    setIsCustomerDropdownOpen(false);
                                                }
                                            }}
                                            placeholder="Select or search Supplier / Company"
                                            required
                                            className="w-full px-3 py-2 pr-10 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 outline-none focus:ring-2 focus:ring-blue-500/20 bg-white"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setIsCustomerDropdownOpen(!isCustomerDropdownOpen)}
                                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-blue-600 transition-colors"
                                        >
                                            <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${isCustomerDropdownOpen ? 'rotate-180' : ''}`} />
                                        </button>
                                    </div>

                                    {isCustomerDropdownOpen && (
                                        <>
                                            <div className="fixed inset-0 z-10" onClick={() => setIsCustomerDropdownOpen(false)} />
                                            <div className="absolute z-20 w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto py-1 animate-in fade-in duration-150">
                                                {filteredCustomers.length > 0 ? (
                                                    filteredCustomers.map((c, cIdx) => {
                                                        const comp = c.companyName || '';
                                                        const cust = c.customerName || c.name || '';
                                                        const displayName = comp && cust ? `${comp} (${cust})` : (comp || cust || 'Unnamed Customer');
                                                        const phone = c.phone || c.proprietorPhone || c.mobile || '';
                                                        const isHighlighted = highlightedCustomerIdx === cIdx;
                                                        return (
                                                            <button
                                                                key={c._id || cIdx}
                                                                type="button"
                                                                onClick={() => {
                                                                    const selectedName = comp || cust;
                                                                    setFormData({ ...formData, companyName: selectedName, supplierName: cust || selectedName, customerId: c._id });
                                                                    setIsCustomerDropdownOpen(false);
                                                                }}
                                                                className={`w-full px-4 py-2.5 text-left text-sm transition-colors flex items-center justify-between border-b border-gray-50 last:border-0 ${isHighlighted ? 'bg-blue-50 text-blue-600 font-bold' : 'hover:bg-blue-50/80 text-gray-800'}`}
                                                            >
                                                                <span className="font-semibold">{displayName}</span>
                                                                {phone && <span className="text-xs opacity-75">{phone}</span>}
                                                            </button>
                                                        );
                                                    })
                                                ) : (
                                                    <div className="px-4 py-3 text-xs text-gray-400 text-center font-medium">No matching customers found</div>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Challan No</label>
                                    <input type="text" value={formData.challanNo} onChange={(e) => setFormData({ ...formData, challanNo: e.target.value })} placeholder="Challan No" className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500/20" />
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Truck No</label>
                                    <input type="text" value={formData.truckNo} onChange={(e) => setFormData({ ...formData, truckNo: e.target.value })} placeholder="Truck No" className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500/20" />
                                </div>
                                <div className="relative font-sans">
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Warehouse</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            value={formData.warehouse || 'HILI'}
                                            onClick={() => setIsWarehouseDropdownOpen(!isWarehouseDropdownOpen)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'ArrowDown') {
                                                    e.preventDefault();
                                                    setHighlightedWhIdx(prev => (prev < warehousesList.length - 1 ? prev + 1 : 0));
                                                } else if (e.key === 'ArrowUp') {
                                                    e.preventDefault();
                                                    setHighlightedWhIdx(prev => (prev > 0 ? prev - 1 : warehousesList.length - 1));
                                                } else if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    if (warehousesList.length > 0) {
                                                        const hIdx = highlightedWhIdx >= 0 && highlightedWhIdx < warehousesList.length ? highlightedWhIdx : 0;
                                                        setFormData(prev => ({ ...prev, warehouse: warehousesList[hIdx] }));
                                                        setIsWarehouseDropdownOpen(false);
                                                        setHighlightedWhIdx(0);
                                                    }
                                                } else if (e.key === 'Escape') {
                                                    setIsWarehouseDropdownOpen(false);
                                                }
                                            }}
                                            readOnly
                                            className="w-full px-3 py-2 pr-10 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 outline-none focus:ring-2 focus:ring-blue-500/20 bg-white cursor-pointer"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setIsWarehouseDropdownOpen(!isWarehouseDropdownOpen)}
                                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-blue-600 transition-colors"
                                        >
                                            <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${isWarehouseDropdownOpen ? 'rotate-180' : ''}`} />
                                        </button>
                                    </div>

                                    {isWarehouseDropdownOpen && (
                                        <>
                                            <div className="fixed inset-0 z-10" onClick={() => setIsWarehouseDropdownOpen(false)} />
                                            <div className="absolute z-20 w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in fade-in duration-150">
                                                {warehousesList.map((wh, wIdx) => {
                                                    const isHighlighted = highlightedWhIdx === wIdx;
                                                    return (
                                                        <button
                                                            key={wIdx}
                                                            type="button"
                                                            onClick={() => {
                                                                setFormData({ ...formData, warehouse: wh });
                                                                setIsWarehouseDropdownOpen(false);
                                                            }}
                                                            className={`w-full px-4 py-2.5 text-left text-sm transition-colors font-semibold border-b border-gray-50 last:border-0 ${isHighlighted || formData.warehouse === wh ? 'bg-blue-50 text-blue-600 font-bold' : 'hover:bg-blue-50/80 text-gray-800'}`}
                                                        >
                                                            {wh}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Product Details Section - Styled exact same as Sale with Add Brand */}
                            <div className="space-y-4">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-base font-bold text-gray-800 flex items-center gap-3">
                                        <div className="w-1.5 h-6 bg-blue-600 rounded-full"></div>
                                        Product Details
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={handleAddItem}
                                        className="px-4 py-2 bg-blue-50 text-blue-600 rounded-xl text-xs font-bold hover:bg-blue-100 transition-all flex items-center gap-2"
                                    >
                                        <span className="text-lg">+</span> Add Product
                                    </button>
                                </div>

                                <div className="space-y-6">
                                    {formData.items.map((item, idx) => {
                                        const entries = item.brandEntries && item.brandEntries.length > 0
                                            ? item.brandEntries
                                            : [{ brand: item.brand || '', qty: item.qty || '', rate: item.rate || '', total: item.total || 0 }];

                                        return (
                                            <div key={idx} className="relative bg-white border border-gray-200/80 p-5 rounded-2xl shadow-sm space-y-4 group/item hover:border-blue-200 transition-all">
                                                {formData.items.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRemoveItem(idx)}
                                                        className="absolute -top-3 -right-3 p-2 bg-white text-gray-400 hover:text-red-500 rounded-xl shadow-md border border-gray-100 opacity-0 group-hover/item:opacity-100 transition-all z-20"
                                                        title="Remove Product"
                                                    >
                                                        <TrashIcon className="w-4 h-4" />
                                                    </button>
                                                )}

                                                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                                                    <div className="md:col-span-12 relative font-sans">
                                                        <label className="text-xs font-bold text-gray-600 uppercase tracking-wider block mb-1">Product Name</label>
                                                        <div className="relative">
                                                            <input
                                                                type="text"
                                                                value={activeProductDropdown === idx ? productSearch : (item.productName || '')}
                                                                onChange={(e) => {
                                                                    const val = e.target.value;
                                                                    setProductSearch(val);
                                                                    setActiveProductDropdown(idx);
                                                                    handleProductChange(idx, val);
                                                                    setHighlightedProductIdx(0);
                                                                }}
                                                                onFocus={() => {
                                                                    setProductSearch(item.productName || '');
                                                                    setActiveProductDropdown(idx);
                                                                    setHighlightedProductIdx(0);
                                                                }}
                                                                onKeyDown={(e) => {
                                                                    const matchingProds = availableProducts.filter(p => p.toLowerCase().includes((productSearch || '').toLowerCase()));
                                                                    if (e.key === 'ArrowDown') {
                                                                        e.preventDefault();
                                                                        setHighlightedProductIdx(prev => (prev < matchingProds.length - 1 ? prev + 1 : 0));
                                                                    } else if (e.key === 'ArrowUp') {
                                                                        e.preventDefault();
                                                                        setHighlightedProductIdx(prev => (prev > 0 ? prev - 1 : matchingProds.length - 1));
                                                                    } else if (e.key === 'Enter') {
                                                                        e.preventDefault();
                                                                        if (matchingProds.length > 0) {
                                                                            const hIdx = highlightedProductIdx >= 0 && highlightedProductIdx < matchingProds.length ? highlightedProductIdx : 0;
                                                                            handleProductChange(idx, matchingProds[hIdx]);
                                                                            setActiveProductDropdown(null);
                                                                            setHighlightedProductIdx(0);
                                                                        }
                                                                    } else if (e.key === 'Escape') {
                                                                        setActiveProductDropdown(null);
                                                                    }
                                                                }}
                                                                placeholder="Select or search Product Name"
                                                                required
                                                                className="w-full px-3.5 py-2 pr-10 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 outline-none focus:ring-2 focus:ring-blue-500/20 bg-white"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => setActiveProductDropdown(activeProductDropdown === idx ? null : idx)}
                                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-blue-600 transition-colors"
                                                            >
                                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeProductDropdown === idx ? 'rotate-180' : ''}`} />
                                                            </button>
                                                        </div>

                                                        {activeProductDropdown === idx && (
                                                            <>
                                                                <div className="fixed inset-0 z-10" onClick={() => setActiveProductDropdown(null)} />
                                                                <div className="absolute z-20 w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in fade-in duration-150">
                                                                    {availableProducts.filter(p => p.toLowerCase().includes((productSearch || '').toLowerCase())).length > 0 ? (
                                                                        availableProducts.filter(p => p.toLowerCase().includes((productSearch || '').toLowerCase())).map((pName, pIdx) => {
                                                                            const isHighlighted = highlightedProductIdx === pIdx;
                                                                            return (
                                                                                <button
                                                                                    key={pIdx}
                                                                                    type="button"
                                                                                    onClick={() => {
                                                                                        handleProductChange(idx, pName);
                                                                                        setActiveProductDropdown(null);
                                                                                    }}
                                                                                    className={`w-full px-4 py-2.5 text-left text-sm font-semibold transition-colors border-b border-gray-50 last:border-0 ${isHighlighted ? 'bg-blue-50 text-blue-600 font-bold' : 'hover:bg-blue-50/80 text-gray-800'}`}
                                                                                >
                                                                                    {pName}
                                                                                </button>
                                                                            );
                                                                        })
                                                                    ) : (
                                                                        <div className="px-4 py-3 text-xs text-gray-400 text-center font-medium">No matching products found</div>
                                                                    )}
                                                                </div>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="space-y-3 pt-2">
                                                    <div className="hidden md:grid grid-cols-12 gap-3 px-2 text-xs font-bold text-gray-500 uppercase tracking-wider">
                                                        <div className="col-span-3">Brand</div>
                                                        <div className="col-span-2 text-center">Bag</div>
                                                        <div className="col-span-2 text-center">Qty (KG)</div>
                                                        <div className="col-span-2 text-center">Price (৳)</div>
                                                        <div className="col-span-2 text-center">Total (৳)</div>
                                                        <div className="col-span-1 text-center">Action</div>
                                                    </div>

                                                    {entries.map((entry, bIdx) => (
                                                        <div key={bIdx} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center bg-gray-50/50 p-3 rounded-xl border border-gray-100">
                                                            <div className="col-span-3 relative font-sans">
                                                                <label className="md:hidden text-[10px] font-bold text-gray-500 uppercase block mb-1">Brand</label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="text"
                                                                        value={activeBrandDropdown === `${idx}-${bIdx}` ? brandSearch : (entry.brand || '')}
                                                                        disabled={!item.productName}
                                                                        onChange={(e) => {
                                                                            const val = e.target.value;
                                                                            setBrandSearch(val);
                                                                            setActiveBrandDropdown(`${idx}-${bIdx}`);
                                                                            handleBrandChange(idx, bIdx, 'brand', val);
                                                                            setHighlightedBrandIdx(0);
                                                                        }}
                                                                        onFocus={() => {
                                                                            setBrandSearch(entry.brand || '');
                                                                            setActiveBrandDropdown(`${idx}-${bIdx}`);
                                                                            setHighlightedBrandIdx(0);
                                                                        }}
                                                                        onKeyDown={(e) => {
                                                                            const matchingBrands = getBrandsForProduct(item.productName).filter(b => b.toLowerCase().includes((brandSearch || '').toLowerCase()));
                                                                            if (e.key === 'ArrowDown') {
                                                                                e.preventDefault();
                                                                                setHighlightedBrandIdx(prev => (prev < matchingBrands.length - 1 ? prev + 1 : 0));
                                                                            } else if (e.key === 'ArrowUp') {
                                                                                e.preventDefault();
                                                                                setHighlightedBrandIdx(prev => (prev > 0 ? prev - 1 : matchingBrands.length - 1));
                                                                            } else if (e.key === 'Enter') {
                                                                                e.preventDefault();
                                                                                if (matchingBrands.length > 0) {
                                                                                    const hIdx = highlightedBrandIdx >= 0 && highlightedBrandIdx < matchingBrands.length ? highlightedBrandIdx : 0;
                                                                                    handleBrandChange(idx, bIdx, 'brand', matchingBrands[hIdx]);
                                                                                    setActiveBrandDropdown(null);
                                                                                    setHighlightedBrandIdx(0);
                                                                                }
                                                                            } else if (e.key === 'Escape') {
                                                                                setActiveBrandDropdown(null);
                                                                            }
                                                                        }}
                                                                        placeholder={item.productName ? "Select or enter Brand" : "Select Product first"}
                                                                        className={`w-full px-3 py-2 pr-8 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500/20 ${!item.productName ? 'bg-gray-50 text-gray-400 cursor-not-allowed' : 'bg-white text-gray-800'}`}
                                                                    />
                                                                    <button
                                                                        type="button"
                                                                        disabled={!item.productName}
                                                                        onClick={() => setActiveBrandDropdown(activeBrandDropdown === `${idx}-${bIdx}` ? null : `${idx}-${bIdx}`)}
                                                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-blue-600 transition-colors disabled:opacity-40"
                                                                    >
                                                                        <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeBrandDropdown === `${idx}-${bIdx}` ? 'rotate-180' : ''}`} />
                                                                    </button>
                                                                </div>

                                                                {activeBrandDropdown === `${idx}-${bIdx}` && (
                                                                    <>
                                                                        <div className="fixed inset-0 z-10" onClick={() => setActiveBrandDropdown(null)} />
                                                                        <div className="absolute z-20 w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in fade-in duration-150">
                                                                            {!item.productName ? (
                                                                                <div className="px-3 py-2.5 text-xs text-amber-600 text-center font-bold">Please select a Product first</div>
                                                                            ) : getBrandsForProduct(item.productName).filter(b => b.toLowerCase().includes((brandSearch || '').toLowerCase())).length > 0 ? (
                                                                                getBrandsForProduct(item.productName).filter(b => b.toLowerCase().includes((brandSearch || '').toLowerCase())).map((bName, bKey) => {
                                                                                    const isHighlighted = highlightedBrandIdx === bKey;
                                                                                    return (
                                                                                        <button
                                                                                            key={bKey}
                                                                                            type="button"
                                                                                            onClick={() => {
                                                                                                handleBrandChange(idx, bIdx, 'brand', bName);
                                                                                                setActiveBrandDropdown(null);
                                                                                            }}
                                                                                            className={`w-full px-3.5 py-2 text-left text-xs font-semibold transition-colors border-b border-gray-50 last:border-0 ${isHighlighted ? 'bg-blue-50 text-blue-600 font-bold' : 'hover:bg-blue-50/80 text-gray-800'}`}
                                                                                        >
                                                                                            {bName}
                                                                                        </button>
                                                                                    );
                                                                                })
                                                                            ) : (
                                                                                <div className="px-3 py-2 text-xs text-gray-400 text-center font-medium">No matching brands found</div>
                                                                            )}
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>

                                                            <div className="col-span-2">
                                                                <label className="md:hidden text-[10px] font-bold text-gray-500 uppercase block mb-1">Bag</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.bag || ''}
                                                                    onChange={(e) => handleBrandChange(idx, bIdx, 'bag', e.target.value)}
                                                                    placeholder="0"
                                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold text-gray-800 text-center outline-none focus:ring-2 focus:ring-blue-500/20 bg-white"
                                                                />
                                                            </div>

                                                            <div className="col-span-2">
                                                                <label className="md:hidden text-[10px] font-bold text-gray-500 uppercase block mb-1">Qty (KG)</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.qty || ''}
                                                                    onChange={(e) => handleBrandChange(idx, bIdx, 'qty', e.target.value)}
                                                                    placeholder="0"
                                                                    required
                                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-black text-gray-900 text-center outline-none focus:ring-2 focus:ring-blue-500/20 bg-white"
                                                                />
                                                            </div>

                                                            <div className="col-span-2">
                                                                <label className="md:hidden text-[10px] font-bold text-gray-500 uppercase block mb-1">Price (৳)</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.rate || ''}
                                                                    onChange={(e) => handleBrandChange(idx, bIdx, 'rate', e.target.value)}
                                                                    placeholder="0"
                                                                    required
                                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold text-gray-800 text-center outline-none focus:ring-2 focus:ring-blue-500/20 bg-white"
                                                                />
                                                            </div>

                                                            <div className="col-span-2">
                                                                <label className="md:hidden text-[10px] font-bold text-gray-500 uppercase block mb-1">Total (৳)</label>
                                                                <div className="h-10 flex items-center justify-center bg-white border border-gray-200 rounded-xl text-sm font-black text-blue-600 shadow-sm">
                                                                    ৳{Number(entry.total || 0).toLocaleString('en-IN')}
                                                                </div>
                                                            </div>

                                                            <div className="col-span-1 flex items-center justify-center gap-1">
                                                                {bIdx === entries.length - 1 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => addBrandEntry(idx)}
                                                                        className="p-2 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-xl font-bold transition-all active:scale-95 flex items-center justify-center"
                                                                        title="Add Brand"
                                                                    >
                                                                        <span className="text-lg leading-none">+</span>
                                                                    </button>
                                                                )}
                                                                {entries.length > 1 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => removeBrandEntry(idx, bIdx)}
                                                                        className="p-2 bg-red-50 hover:bg-red-100 text-red-500 rounded-xl font-bold transition-all active:scale-95 flex items-center justify-center"
                                                                        title="Remove Brand"
                                                                    >
                                                                        <TrashIcon className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Financial Summary */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-gray-100">
                                <div>
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Grand Total (৳)</label>
                                    <div className="text-xl font-black text-gray-900 py-1.5">৳{Number(formData.totalAmount || 0).toLocaleString('en-IN')}</div>
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Paid (৳)</label>
                                    <input type="number" value={formData.paidAmount} onChange={(e) => {
                                        const paid = parseFloat(e.target.value) || 0;
                                        const due = Math.max(0, (formData.totalAmount || 0) - paid);
                                        setFormData(prev => ({ ...prev, paidAmount: e.target.value, dueAmount: due }));
                                    }} className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold text-emerald-600 outline-none focus:ring-2 focus:ring-emerald-500/20" />
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-gray-600 uppercase mb-1 block">Balance (৳)</label>
                                    <div className="text-xl font-black text-orange-600 py-1.5">৳{Number(formData.dueAmount || 0).toLocaleString('en-IN')}</div>
                                </div>
                            </div>

                            <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
                                <button type="button" onClick={() => setShowModal(false)} className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-sm transition-colors">
                                    Cancel
                                </button>
                                <button type="submit" disabled={isSubmitting} className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm transition-colors shadow-lg shadow-blue-500/20">
                                    {isSubmitting ? 'Saving...' : (editingId ? 'Update Purchase' : 'Save Purchase')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>,
                document.body
            )}

            {/* Purchase Report Modal */}
            {showReportModal && (
                <PurchaseReport
                    isOpen={showReportModal}
                    onClose={() => setShowReportModal(false)}
                    purchases={purchases}
                    productsList={productsList}
                    warehousesList={warehousesList}
                    initialFilters={filters}
                    purchaseReceivesList={purchaseReceivesList}
                />
            )}
        </div>
    );
};

export default PurchaseManagement;
