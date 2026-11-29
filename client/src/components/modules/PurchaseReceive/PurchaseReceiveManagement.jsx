import React, { useRef, useState, useEffect, useMemo } from 'react';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';
import {
    SearchIcon, PlusIcon, EditIcon, TrashIcon, CheckIcon, XIcon,
    FileTextIcon, DollarSignIcon, ChevronDownIcon, BarChartIcon, FunnelIcon
} from '../../Icons';
import { API_BASE_URL, formatDate, SortIcon } from '../../../utils/helpers';
import { hasPermission } from '../../../utils/permissionHelper';
import { decryptData } from '../../../utils/encryption';
import { formatFirstName } from '../IPManagement/IPManagement';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar from '../../shared/PaginationBar';
import PurchaseReceiveReport from './PurchaseReceiveReport';
import '../Sale/SaleManagement.css';

const PurchaseReceiveManagement = ({ currentUser, addNotification, fetchStockRecords, refreshPendingIndicators, highlightId, isRequestedNotif }) => {

    const recentStatusUpdatesRef = useRef(new Map());
    const [purchaseReceives, setPurchaseReceives] = useState(() => {
        const cached = queryClient.getQueryData(['purchase-receives']);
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
        const targetItem = purchaseReceives.find(p =>
            (p.purchaseReceiveNo && String(p.purchaseReceiveNo).toLowerCase().trim() === cleanH) ||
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
    }, [highlightId, purchaseReceives, isRequestedNotif]);

    const [activeProductDropdown, setActiveProductDropdown] = useState(null);
    const [productSearch, setProductSearch] = useState('');
    const [activeBrandDropdown, setActiveBrandDropdown] = useState(null);
    const [brandSearch, setBrandSearch] = useState('');
    const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
    const [customerSearch, setCustomerSearch] = useState('');
    const [purchasesList, setPurchasesList] = useState([]);
    const [isPurchaseDropdownOpen, setIsPurchaseDropdownOpen] = useState(false);
    const [purchaseSearch, setPurchaseSearch] = useState('');
    const [isWarehouseDropdownOpen, setIsWarehouseDropdownOpen] = useState(false);
    const [highlightedCustomerIdx, setHighlightedCustomerIdx] = useState(0);
    const [highlightedProductIdx, setHighlightedProductIdx] = useState(0);
    const [highlightedBrandIdx, setHighlightedBrandIdx] = useState(0);
    const [highlightedWhIdx, setHighlightedWhIdx] = useState(0);
    const [isLoading, setIsLoading] = useState(() => {
        const cached = queryClient.getQueryData(['purchase-receives']);
        return !(Array.isArray(cached) && cached.length > 0);
    });
    const [searchQuery, setSearchQuery] = useState('');
    const [isRequestedOnly, setIsRequestedOnly] = useState(() => !!isRequestedNotif);
    useEffect(() => { if (isRequestedNotif) { setIsRequestedOnly(true); } }, [isRequestedNotif]);

    // Mobile Card Expansion (one at a time)
    const [expandedMobileCardId, setExpandedMobileCardId] = useState(null);

    const toggleCardExpansion = (id) => {
        setExpandedMobileCardId(prev => (prev === id ? null : id));
    };

    // Filter & Report States
    const [showFilterPanel, setShowFilterPanel] = useState(false);
    const [showReportModal, setShowReportModal] = useState(false);
    const [filterDropdownOpen, setFilterDropdownOpen] = useState(null);
    const [filters, setFilters] = useState({
        startDate: '',
        endDate: '',
        quickRange: 'all',
        companyName: '',
        warehouse: '',
        productName: '',
        brand: ''
    });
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
        } else if (range === 'yesterday') {
            const yest = new Date(today);
            yest.setDate(yest.getDate() - 1);
            const str = formatDateIso(yest);
            setFilters(prev => ({ ...prev, quickRange: 'yesterday', startDate: str, endDate: str }));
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

    const handleFilterChange = (key, value) => {
        setFilters(prev => ({
            ...prev,
            [key]: value,
            ...(key === 'startDate' || key === 'endDate' ? { quickRange: 'custom' } : {})
        }));
        setFilterDropdownOpen(null);
    };

    const resetFilters = () => {
        setFilters({
            startDate: '',
            endDate: '',
            quickRange: 'all',
            companyName: '',
            warehouse: '',
            productName: '',
            brand: ''
        });
        setFilterSearchInputs({
            companyName: '',
            warehouse: '',
            productName: '',
            brand: ''
        });
        setFilterDropdownOpen(null);
    };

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
        if (filters.warehouse && filters.warehouse !== 'All' && filters.warehouse !== 'All Warehouses') count++;
        if (filters.productName) count++;
        if (filters.brand) count++;
        return count;
    }, [filters]);

    // Form Modal States
    const [showModal, setShowModal] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [statusUpdatingId, setStatusUpdatingId] = useState(null);

    // Form Fields
    const [formData, setFormData] = useState({
        purchaseReceiveNo: '',
        purchaseNo: '',
        date: new Date().toISOString().split('T')[0],
        supplierName: '',
        companyName: '',
        lcNo: '',
        challanNo: '',
        truckNo: '',
        warehouse: 'HILI',
        items: [
            { productName: '', brandEntries: [{ brand: '', bag: '', qty: '', rate: '', total: 0 }], total: 0 }
        ],
        discount: 0,
        totalAmount: 0,
        paidAmount: 0,
        dueAmount: 0,
        remarks: ''
    });

    const isAdmin = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin' || (currentUser?.role || '').toLowerCase() === 'superadmin';
    const isIncharge = (currentUser?.role || '').toLowerCase() === 'incharge';
    const canAdd = hasPermission(currentUser, 'purchaseReceive', 'add') || hasPermission(currentUser, 'purchase', 'add') || isAdmin;
    const canEdit = hasPermission(currentUser, 'purchaseReceive', 'edit') || hasPermission(currentUser, 'purchase', 'edit') || isAdmin;
    const canDelete = hasPermission(currentUser, 'purchaseReceive', 'delete') || hasPermission(currentUser, 'purchase', 'delete') || isAdmin;
    const canApprove = hasPermission(currentUser, 'purchaseReceive', 'special') || hasPermission(currentUser, 'purchase', 'special') || isAdmin;
    const canShowEntryBy = isAdmin || isIncharge || hasPermission(currentUser, 'purchaseReceive', 'showEntryBy');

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
            console.error('Error fetching employees in PurchaseReceiveManagement:', error);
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

    const syncPurchaseReceiveStock = async (purchasesList) => {
        await syncAllPurchaseReceiveStock(purchasesList);
    };

    const fetchPurchaseReceives = async (silent = false) => {
        const cached = queryClient.getQueryData(['purchase-receives']);
        if ((!cached || cached.length === 0) && (!purchaseReceives || purchaseReceives.length === 0) && !silent) {
            setIsLoading(true);
        }
        try {
            const cacheBuster = `_t=${Date.now()}`;
            const res = await axios.get(`${API_BASE_URL}/api/purchase-receives?${cacheBuster}`);
            const rawData = Array.isArray(res.data) ? res.data : [];
            const now = Date.now();
            const data = rawData.map(p => {
                const prId = String(p._id || p.id || '');
                const prNo = String(p.purchaseReceiveNo || p.purchaseNo || '').trim().toUpperCase();
                const recent = (prId && recentStatusUpdatesRef.current.get(prId)) || (prNo && recentStatusUpdatesRef.current.get(prNo));
                if (recent && (now - recent.time < 30000)) {
                    return {
                        ...p,
                        status: recent.status !== undefined ? recent.status : p.status,
                        isEdited: recent.isEdited !== undefined ? recent.isEdited : p.isEdited
                    };
                }
                return p;
            });
            setPurchaseReceives(data);
            queryClient.setQueryData(['purchase-receives'], data);
            if (data.length > 0) {
                syncPurchaseReceiveStock(data);
            }
        } catch (error) {
            console.error('Error fetching purchase receives:', error);
        } finally {
            if (!silent) setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchPurchaseReceives();
        const fetchWH = async () => {
            try {
                const data = await queryClient.fetchQuery({
                    queryKey: ['warehouses'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/warehouses?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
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
                    queryFn: () => axios.get(`${API_BASE_URL}/api/customers?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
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
                    queryFn: () => axios.get(`${API_BASE_URL}/api/products?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
                });
                if (Array.isArray(data)) {
                    setProductsList(data);
                }
            } catch (e) { }
        };
        const fetchPurchases = async () => {
            try {
                const data = await queryClient.fetchQuery({
                    queryKey: ['purchases'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/purchases?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
                });
                if (Array.isArray(data)) {
                    setPurchasesList(data);
                }
            } catch (e) { }
        };
        fetchWH();
        fetchCustomers();
        fetchProducts();
        fetchPurchases();
        fetchEmployees();

        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || ['purchase-receives', 'purchase-receive', 'purchasereceive', 'purchasereceives', 'purchases', 'stock', 'warehouses', 'warehouse', 'all'].includes(mod)) {
                fetchPurchaseReceives(true);
            }
            if (['warehouses', 'warehouse', 'all'].includes(mod)) {
                fetchWH();
            }
            if (['customers', 'customer', 'all'].includes(mod)) {
                fetchCustomers();
            }
            if (['products', 'product', 'all'].includes(mod)) {
                fetchProducts();
            }
            if (['purchases', 'purchase', 'all'].includes(mod)) {
                fetchPurchases();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            fetchPurchaseReceives(true);
        }, 30000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, []);

    const requestedCount = useMemo(() => {
        return purchaseReceives.filter(p => (p.status || '').toLowerCase() === 'requested').length;
    }, [purchaseReceives]);

    const uniqueSuppliers = useMemo(() => {
        return [...new Set(purchaseReceives.map(p => (p.companyName || p.supplierName || '').trim()).filter(Boolean))].sort();
    }, [purchaseReceives]);

    const uniqueWarehouses = useMemo(() => {
        const fromData = purchaseReceives.map(p => (p.warehouse || '').trim()).filter(Boolean);
        return [...new Set([...warehousesList, ...fromData])].sort();
    }, [purchaseReceives, warehousesList]);

    const uniqueProducts = useMemo(() => {
        const list = new Set();
        purchaseReceives.forEach(p => {
            (p.items || []).forEach(it => {
                const name = (it.productName || it.product || '').trim();
                if (name) list.add(name);
            });
        });
        (productsList || []).forEach(p => {
            const name = typeof p === 'string' ? p : (p.productName || p.name || '').trim();
            if (name) list.add(name);
        });
        return [...list].sort();
    }, [purchaseReceives, productsList]);

    const uniqueBrands = useMemo(() => {
        const list = new Set();
        purchaseReceives.forEach(p => {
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
    }, [purchaseReceives, filters.productName]);

    const filteredPurchaseReceives = useMemo(() => {
        return purchaseReceives.filter(p => {
            const statusLower = (p.status || 'Accepted').toLowerCase();
            if (isRequestedOnly && statusLower !== 'requested') return false;
            if (!isRequestedOnly && statusLower === 'requested') return false;

            // Date filtering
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

            // Search query
            if (searchQuery) {
                const q = searchQuery.toLowerCase();
                const pNo = (p.purchaseReceiveNo || p.purchaseNo || '').toLowerCase();
                const comp = (p.companyName || p.supplierName || '').toLowerCase();
                const lc = (p.lcNo || '').toLowerCase();
                const ch = (p.challanNo || '').toLowerCase();
                const entry = (getEntryByFirstName(p) || '').toLowerCase();
                const wh = (p.warehouse || '').toLowerCase();
                const itemsStr = (p.items || []).map(i => `${i.productName || ''} ${(i.brandEntries || []).map(b => b.brand).join(' ')}`).join(' ').toLowerCase();
                return pNo.includes(q) || comp.includes(q) || lc.includes(q) || ch.includes(q) || entry.includes(q) || wh.includes(q) || itemsStr.includes(q);
            }
            return true;
        });
    }, [purchaseReceives, isRequestedOnly, filters, searchQuery, employeesMap]);

    const getPurchaseBrandEntries = (purchase) => {
        const results = [];
        (purchase.items || []).forEach(item => {
            const pName = item.productName || item.product || '';
            const bEntries = item.brandEntries && item.brandEntries.length > 0
                ? item.brandEntries
                : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || item.purchasedPrice || 0 }];

            bEntries.forEach(be => {
                const arrQty = parseFloat(be.qty) || 0;
                const swpQty = parseFloat(be.sweepedQuantity || be.swpQty) || 0;
                const ihQty = be.inHouseQuantity !== undefined && be.inHouseQuantity !== '' ? parseFloat(be.inHouseQuantity) : Math.max(0, arrQty - swpQty);

                results.push({
                    productName: pName,
                    brand: be.brand || '—',
                    qty: arrQty,
                    swpQty: swpQty,
                    inHouseQty: ihQty,
                    rate: parseFloat(be.rate) || 0,
                    total: be.total !== undefined ? parseFloat(be.total) : (ihQty * (parseFloat(be.rate) || 0))
                });
            });
        });
        return results.length > 0 ? results : [{ productName: '—', brand: '—', qty: 0, swpQty: 0, inHouseQty: 0, rate: 0, total: 0 }];
    };

    const getPRTotals = (p) => {
        const entries = getPurchaseBrandEntries(p);
        let calculatedTotal = 0;
        entries.forEach(e => {
            calculatedTotal += (e.total ? parseFloat(e.total) : (parseFloat(e.inHouseQty || 0) * parseFloat(e.rate || 0)));
        });

        const totalAmount = (p.totalAmount !== undefined && p.totalAmount !== null && parseFloat(p.totalAmount) > 0)
            ? parseFloat(p.totalAmount)
            : calculatedTotal;

        const paidAmount = parseFloat(p.paidAmount ?? p.paid ?? 0);
        const discount = parseFloat(p.discount || 0);

        const dueAmount = (p.dueAmount !== undefined && p.dueAmount !== null && parseFloat(p.dueAmount) > 0)
            ? parseFloat(p.dueAmount)
            : Math.max(0, totalAmount - paidAmount - discount);

        return { totalAmount, paidAmount, dueAmount };
    };

    const stats = useMemo(() => {
        const targetList = isRequestedOnly
            ? filteredPurchaseReceives
            : filteredPurchaseReceives.filter(p => (p.status || '').toLowerCase() !== 'requested');
        let totalPurchases = 0;
        let totalDiscount = 0;
        let totalPaid = 0;
        let totalDue = 0;
        targetList.forEach(p => {
            const { totalAmount, paidAmount, dueAmount } = getPRTotals(p);
            totalPurchases += totalAmount;
            totalDiscount += parseFloat(p.discount || 0);
            totalPaid += paidAmount;
            totalDue += dueAmount;
        });
        return { totalPurchases, totalDiscount, totalPaid, totalDue };
    }, [filteredPurchaseReceives, isRequestedOnly]);

    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('purchase_receive_page_size');
        return saved ? Number(saved) : 15;
    });
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        localStorage.setItem('purchase_receive_page_size', pageSize);
    }, [pageSize]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, filters, isRequestedOnly]);

    const paginatedPurchaseReceives = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return filteredPurchaseReceives.slice(start, start + pageSize);
    }, [filteredPurchaseReceives, currentPage, pageSize]);

    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const matcher = (p) =>
            String(p._id) === cleanH ||
            (p.purchaseReceiveNo && String(p.purchaseReceiveNo).toLowerCase().trim() === cleanH) ||
            (p.purchaseNo && String(p.purchaseNo).toLowerCase().trim() === cleanH);

        const targetPage = computePageForMatch(filteredPurchaseReceives, matcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) {
                setCurrentPage(targetPage);
            }
        } else if (purchaseReceives.some(matcher)) {
            if (searchQuery) setSearchQuery('');
            setFilters(prev => ({
                ...prev,
                quickRange: 'all',
                startDate: '',
                endDate: '',
                customer: '',
                product: '',
                warehouse: ''
            }));
        }

        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, filteredPurchaseReceives, pageSize]);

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

    const filteredPurchasesDropdown = useMemo(() => {
        if (!purchaseSearch) return purchasesList;
        const q = purchaseSearch.toLowerCase().trim();
        return purchasesList.filter(p => {
            const pNo = (p.purchaseNo || '').toLowerCase();
            const comp = (p.companyName || p.supplierName || '').toLowerCase();
            const lc = (p.lcNo || '').toLowerCase();
            return pNo.includes(q) || comp.includes(q) || lc.includes(q);
        });
    }, [purchasesList, purchaseSearch]);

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
            purchaseReceiveNo: '',
            purchaseNo: '',
            date: new Date().toISOString().split('T')[0],
            supplierName: '',
            companyName: '',
            lcNo: '',
            challanNo: '',
            truckNo: '',
            warehouse: warehousesList[0] || 'HILI',
            items: [
                { productName: '', brandEntries: [{ brand: '', bag: '', qty: '', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '', rate: '', total: 0 }], total: 0 }
            ],
            discount: 0,
            totalAmount: 0,
            paidAmount: 0,
            dueAmount: 0,
            remarks: ''
        });
        setEditingId(null);
    };

    const handleSelectPurchase = (p) => {
        const pNo = p.purchaseNo || '';
        const normalizedItems = (p.items || []).map(item => {
            if (item.brandEntries && item.brandEntries.length > 0) {
                const bEntries = item.brandEntries.map(be => {
                    const pktSize = getProductPacketSize(item.productName || item.product || '', be.brand || '');
                    const qVal = parseFloat(be.qty) || 0;
                    const bVal = be.bag !== undefined && be.bag !== '' ? be.bag : (be.packet !== undefined && be.packet !== '' ? be.packet : (qVal > 0 && pktSize > 0 ? (qVal / pktSize) : ''));
                    const swpPkt = be.sweepedPacket || be.swpBag || '';
                    const swpQty = be.sweepedQuantity || be.swpQty || '';
                    const inHousePkt = be.inHousePacket !== undefined && be.inHousePacket !== '' ? be.inHousePacket : (bVal !== '' ? (Math.max(0, parseFloat(bVal) - (parseFloat(swpPkt) || 0))).toString() : '');
                    const inHouseQty = be.inHouseQuantity !== undefined && be.inHouseQuantity !== '' ? be.inHouseQuantity : (qVal !== 0 ? (Math.max(0, qVal - (parseFloat(swpQty) || 0))).toString() : '');

                    return {
                        ...be,
                        brand: be.brand || '',
                        bag: bVal,
                        qty: be.qty !== undefined ? be.qty : '',
                        sweepedPacket: swpPkt,
                        sweepedQuantity: swpQty,
                        inHousePacket: inHousePkt,
                        inHouseQuantity: inHouseQty,
                        rate: be.rate !== undefined ? be.rate : '',
                        total: be.total || 0
                    };
                });
                return { ...item, brandEntries: bEntries };
            }
            const pktSize = getProductPacketSize(item.productName || item.product || '', item.brand || '');
            const qVal = parseFloat(item.qty) || 0;
            const bVal = item.bag !== undefined && item.bag !== '' ? item.bag : (item.packet !== undefined && item.packet !== '' ? item.packet : (qVal > 0 && pktSize > 0 ? (qVal / pktSize) : ''));
            const swpPkt = item.sweepedPacket || '';
            const swpQty = item.sweepedQuantity || '';
            const inHousePkt = item.inHousePacket !== undefined && item.inHousePacket !== '' ? item.inHousePacket : (bVal !== '' ? (Math.max(0, parseFloat(bVal) - (parseFloat(swpPkt) || 0))).toString() : '');
            const inHouseQty = item.inHouseQuantity !== undefined && item.inHouseQuantity !== '' ? item.inHouseQuantity : (qVal !== 0 ? (Math.max(0, qVal - (parseFloat(swpQty) || 0))).toString() : '');

            return {
                productName: item.productName || item.product || '',
                brandEntries: [
                    {
                        brand: item.brand || '',
                        bag: bVal,
                        qty: item.qty || '',
                        sweepedPacket: swpPkt,
                        sweepedQuantity: swpQty,
                        inHousePacket: inHousePkt,
                        inHouseQuantity: inHouseQty,
                        rate: item.rate || item.purchasedPrice || '',
                        total: item.total || 0
                    }
                ],
                total: item.total || 0
            };
        });

        setFormData(prev => ({
            ...prev,
            purchaseReceiveNo: pNo || prev.purchaseReceiveNo,
            purchaseNo: pNo,
            supplierName: p.supplierName || p.companyName || prev.supplierName,
            companyName: p.companyName || p.supplierName || prev.companyName,
            lcNo: p.lcNo || prev.lcNo,
            challanNo: p.challanNo || prev.challanNo,
            truckNo: p.truckNo || prev.truckNo,
            warehouse: p.warehouse || prev.warehouse,
            items: normalizedItems.length > 0 ? normalizedItems : prev.items,
            discount: p.discount !== undefined ? p.discount : prev.discount,
            totalAmount: p.totalAmount !== undefined ? p.totalAmount : prev.totalAmount,
            paidAmount: p.paidAmount !== undefined ? p.paidAmount : prev.paidAmount,
            dueAmount: p.dueAmount !== undefined ? p.dueAmount : prev.dueAmount,
            remarks: p.remarks || prev.remarks
        }));
        setIsPurchaseDropdownOpen(false);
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
            setFormData({
                ...purchaseToEdit,
                purchaseReceiveNo: purchaseToEdit.purchaseReceiveNo || purchaseToEdit.purchaseNo || '',
                items: normalizedItems
            });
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
                    const effQty = parseFloat(b.inHouseQuantity) || parseFloat(b.qty) || 0;
                    const r = parseFloat(b.rate) || 0;
                    b.total = effQty * r;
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
            updatedItems[pIdx].brandEntries = [{ brand: '', bag: '', qty: '', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '', rate: '', total: 0 }];
        }
        const bRow = updatedItems[pIdx].brandEntries[bIdx];
        bRow[field] = value;

        const currentBrand = bRow.brand || '';
        let pktSize = getProductPacketSize(updatedItems[pIdx].productName, currentBrand);

        if (pktSize <= 0) {
            const arrQty = parseFloat(bRow.qty) || 0;
            const arrBag = parseFloat(bRow.bag) || 0;
            if (arrQty > 0 && arrBag > 0) {
                pktSize = arrQty / arrBag;
            }
        }

        if (field === 'brand') {
            const currentBag = parseFloat(bRow.bag) || 0;
            const currentQty = parseFloat(bRow.qty) || 0;
            if (pktSize > 0) {
                if (currentBag > 0 && !bRow.qty) {
                    const calculatedQty = currentBag * pktSize;
                    bRow.qty = calculatedQty.toString();
                } else if (currentQty > 0 && !bRow.bag) {
                    const calculatedBag = currentQty / pktSize;
                    bRow.bag = calculatedBag % 1 === 0 ? calculatedBag.toString() : calculatedBag.toFixed(2);
                }
            }
        } else if (field === 'bag') {
            const bagVal = parseFloat(value);
            if (!isNaN(bagVal) && bagVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedQty = bagVal * pktSize;
                    bRow.qty = calculatedQty === 0 ? '' : calculatedQty.toString();
                }
            } else if (value === '') {
                bRow.qty = '';
            }
        } else if (field === 'qty') {
            const qtyVal = parseFloat(value);
            if (!isNaN(qtyVal) && qtyVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedBag = qtyVal / pktSize;
                    const formattedBag = calculatedBag % 1 === 0 ? calculatedBag.toString() : calculatedBag.toFixed(2);
                    bRow.bag = calculatedBag === 0 ? '' : formattedBag;
                }
            } else if (value === '') {
                bRow.bag = '';
            }
        } else if (field === 'sweepedPacket') {
            const swpBagVal = parseFloat(value);
            if (!isNaN(swpBagVal) && swpBagVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedSwpQty = swpBagVal * pktSize;
                    bRow.sweepedQuantity = calculatedSwpQty === 0 ? '' : calculatedSwpQty.toString();
                }
            } else if (value === '') {
                bRow.sweepedQuantity = '';
            }
        } else if (field === 'sweepedQuantity') {
            const swpQtyVal = parseFloat(value);
            if (!isNaN(swpQtyVal) && swpQtyVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedSwpBag = swpQtyVal / pktSize;
                    const formattedSwpBag = calculatedSwpBag % 1 === 0 ? calculatedSwpBag.toString() : calculatedSwpBag.toFixed(2);
                    bRow.sweepedPacket = calculatedSwpBag === 0 ? '' : formattedSwpBag;
                }
            } else if (value === '') {
                bRow.sweepedPacket = '';
            }
        } else if (field === 'inHousePacket') {
            const ihBagVal = parseFloat(value);
            if (!isNaN(ihBagVal) && ihBagVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedIhQty = ihBagVal * pktSize;
                    bRow.inHouseQuantity = calculatedIhQty === 0 ? '' : calculatedIhQty.toString();
                }
            } else if (value === '') {
                bRow.inHouseQuantity = '';
            }
        } else if (field === 'inHouseQuantity') {
            const ihQtyVal = parseFloat(value);
            if (!isNaN(ihQtyVal) && ihQtyVal >= 0 && value !== '') {
                if (pktSize > 0) {
                    const calculatedIhBag = ihQtyVal / pktSize;
                    const formattedIhBag = calculatedIhBag % 1 === 0 ? calculatedIhBag.toString() : calculatedIhBag.toFixed(2);
                    bRow.inHousePacket = calculatedIhBag === 0 ? '' : formattedIhBag;
                }
            } else if (value === '') {
                bRow.inHousePacket = '';
            }
        }

        // Auto-recalculate InHouse from (Arrival - SWP) when editing Arrival or SWP fields
        if (['brand', 'bag', 'qty', 'sweepedPacket', 'sweepedQuantity'].includes(field)) {
            const arrBag = parseFloat(bRow.bag) || 0;
            const arrQty = parseFloat(bRow.qty) || 0;
            const swpBag = parseFloat(bRow.sweepedPacket) || 0;
            const swpQty = parseFloat(bRow.sweepedQuantity) || 0;

            const ihBag = Math.max(0, arrBag - swpBag);
            const ihQty = Math.max(0, arrQty - swpQty);

            bRow.inHousePacket = (bRow.bag !== '' || bRow.sweepedPacket !== '') ? (ihBag % 1 === 0 ? ihBag.toString() : ihBag.toFixed(2)) : '';
            bRow.inHouseQuantity = (bRow.qty !== '' || bRow.sweepedQuantity !== '') ? (ihQty % 1 === 0 ? ihQty.toString() : ihQty.toFixed(2)) : '';
        }

        const effQty = parseFloat(bRow.inHouseQuantity) || parseFloat(bRow.qty) || 0;

        if (field === 'total') {
            const totVal = parseFloat(value) || 0;
            if (effQty > 0) {
                const calcRate = totVal / effQty;
                bRow.rate = calcRate % 1 === 0 ? calcRate.toString() : calcRate.toFixed(2);
            }
            bRow.total = totVal;
        }

        if (field !== 'total') {
            const r = parseFloat(bRow.rate) || 0;
            bRow.total = effQty * r;
        }

        recalculateTotals(updatedItems);
    };

    const addBrandRow = (pIdx) => {
        const updatedItems = [...formData.items];
        if (!updatedItems[pIdx].brandEntries) {
            updatedItems[pIdx].brandEntries = [];
        }
        updatedItems[pIdx].brandEntries.push({ brand: '', bag: '', qty: '', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '', rate: '', total: 0 });
        setFormData(prev => ({ ...prev, items: updatedItems }));
    };

    const removeBrandRow = (pIdx, bIdx) => {
        const updatedItems = [...formData.items];
        updatedItems[pIdx].brandEntries.splice(bIdx, 1);
        if (updatedItems[pIdx].brandEntries.length === 0) {
            updatedItems[pIdx].brandEntries.push({ brand: '', bag: '', qty: '', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '', rate: '', total: 0 });
        }
        recalculateTotals(updatedItems);
    };

    const addProductItem = () => {
        setFormData(prev => ({
            ...prev,
            items: [
                ...prev.items,
                { productName: '', brandEntries: [{ brand: '', bag: '', qty: '', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '', rate: '', total: 0 }], total: 0 }
            ]
        }));
    };

    const removeProductItem = (pIdx) => {
        if (formData.items.length <= 1) return;
        const updatedItems = formData.items.filter((_, idx) => idx !== pIdx);
        recalculateTotals(updatedItems);
    };

    const updateWarehouseStockForPurchaseReceive = async (purchaseData) => {
        if (!purchaseData) return;
        try {
            const prId = (purchaseData._id || '').toString();
            const pNo = (purchaseData.purchaseNo || purchaseData.purchaseReceiveNo || '').trim();
            const prDate = purchaseData.date || new Date().toISOString().split('T')[0];
            const prWarehouse = (purchaseData.warehouse || 'HILI').trim();
            const prCompany = (purchaseData.companyName || purchaseData.supplierName || '').trim();
            const prCreatedAt = purchaseData.createdAt || new Date().toISOString();

            const stockRes = await axios.get(`${API_BASE_URL}/api/stock?_t=${Date.now()}`);
            const existingStock = Array.isArray(stockRes.data) ? stockRes.data : [];

            const myStockRecords = existingStock.filter(s =>
                (prId && String(s.purchaseReceiveId) === String(prId)) ||
                (!s.purchaseReceiveId && (s.lcNo || '').trim().toUpperCase() === pNo.toUpperCase() && s.date === prDate && (s.warehouse || s.whName || '').trim().toUpperCase() === prWarehouse.toUpperCase())
            );

            const claimedStockIds = new Set();

            for (const item of (purchaseData.items || [])) {
                const pName = (item.productName || item.product || '').trim();
                if (!pName) continue;
                const unit = item.unit || 'kg';

                const entries = (item.brandEntries && item.brandEntries.length > 0)
                    ? item.brandEntries
                    : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || 0, bag: item.bag || 0 }];

                for (const be of entries) {
                    const bName = (be.brand || '').trim();
                    if (!bName) continue;

                    const inHouseQ = parseFloat(be.inHouseQuantity);
                    const normalQ = parseFloat(be.qty);
                    const swpQ = parseFloat(be.sweepedQuantity || be.swpQty || 0);
                    const effQty = (!isNaN(inHouseQ) && inHouseQ > 0) ? inHouseQ : Math.max(0, (isNaN(normalQ) ? 0 : normalQ) - swpQ);

                    const inHouseB = parseFloat(be.inHousePacket);
                    const normalB = parseFloat(be.bag || be.packet);
                    const swpB = parseFloat(be.sweepedPacket || be.swpBag || 0);
                    const effBag = (!isNaN(inHouseB) && inHouseB > 0) ? inHouseB : Math.max(0, (isNaN(normalB) ? 0 : normalB) - swpB);

                    if (effQty <= 0) continue;

                    const pktSize = getProductPacketSize(pName, bName) || (effBag > 0 ? effQty / effBag : 25);
                    const rate = parseFloat(be.rate) || 0;

                    let matchedStock = myStockRecords.find(s =>
                        !claimedStockIds.has(s._id) &&
                        (s.productName || s.product || '').trim().toLowerCase() === pName.toLowerCase() &&
                        (s.brand || '').trim().toLowerCase() === bName.toLowerCase()
                    );

                    if (!matchedStock) {
                        matchedStock = existingStock.find(s =>
                            !claimedStockIds.has(s._id) &&
                            String(s.purchaseReceiveId) === String(prId) &&
                            (s.productName || s.product || '').trim().toLowerCase() === pName.toLowerCase() &&
                            (s.brand || '').trim().toLowerCase() === bName.toLowerCase()
                        );
                    }

                    const recordPayload = {
                        purchaseReceiveId: prId,
                        date: prDate,
                        createdAt: prCreatedAt,
                        lcNo: pNo,
                        warehouse: prWarehouse,
                        whName: prWarehouse,
                        port: prWarehouse,
                        productName: pName,
                        brand: bName,
                        quantity: effQty,
                        inHouseQuantity: effQty,
                        totalInHouseQuantity: effQty,
                        packet: effBag,
                        inHousePacket: effBag,
                        totalInHousePacket: effBag,
                        packetSize: pktSize,
                        exporter: prCompany,
                        purchasedPrice: rate,
                        status: 'Accepted',
                        requestedBy: 'PurchaseReceive',
                        requestedByUsername: 'PurchaseReceive',
                        unit: unit
                    };

                    if (matchedStock) {
                        claimedStockIds.add(matchedStock._id);
                        const { _id, ...rest } = matchedStock;
                        await axios.put(`${API_BASE_URL}/api/stock/${_id}`, {
                            ...rest,
                            ...recordPayload
                        });
                    } else {
                        const postRes = await axios.post(`${API_BASE_URL}/api/stock`, recordPayload);
                        if (postRes?.data?._id) {
                            claimedStockIds.add(postRes.data._id);
                            myStockRecords.push({ ...recordPayload, _id: postRes.data._id });
                        }
                    }
                }
            }

            for (const s of myStockRecords) {
                if (!claimedStockIds.has(s._id) && String(s.purchaseReceiveId) === String(prId)) {
                    await axios.delete(`${API_BASE_URL}/api/stock/${s._id}`);
                }
            }

            if (typeof fetchStockRecords === 'function') {
                fetchStockRecords();
            }
        } catch (err) {
            console.error('Error updating warehouse stock for purchase receive:', err);
        }
    };

    const reverseWarehouseStockForPurchaseReceive = async (purchaseData) => {
        if (!purchaseData) return;
        try {
            const prId = (purchaseData._id || '').toString();
            const pNo = (purchaseData.purchaseNo || purchaseData.purchaseReceiveNo || '').trim();
            const prDate = purchaseData.date;

            const stockRes = await axios.get(`${API_BASE_URL}/api/stock`);
            const existingStock = Array.isArray(stockRes.data) ? stockRes.data : [];

            const stockToDelete = existingStock.filter(s =>
                (prId && s.purchaseReceiveId === prId) ||
                (!s.purchaseReceiveId && (s.lcNo || '').trim().toUpperCase() === pNo.toUpperCase() && s.date === prDate)
            );

            for (const s of stockToDelete) {
                await axios.delete(`${API_BASE_URL}/api/stock/${s._id}`);
            }

            if (typeof fetchStockRecords === 'function') {
                fetchStockRecords();
            }
        } catch (err) {
            console.error('Error reversing warehouse stock for purchase receive:', err);
        }
    };

    const syncAllPurchaseReceiveStock = async (purchasesList) => {
        try {
            const stockRes = await axios.get(`${API_BASE_URL}/api/stock`);
            const existingStock = Array.isArray(stockRes.data) ? stockRes.data : [];

            const acceptedPRs = (purchasesList || []).filter(p => {
                const s = (p.status || 'Accepted').toLowerCase();
                return s === 'accepted' || s === 'approved';
            });

            const claimedStockIds = new Set();
            let hasChanges = false;

            for (const pr of acceptedPRs) {
                const prId = (pr._id || '').toString();
                const pNo = (pr.purchaseNo || pr.purchaseReceiveNo || '').trim();
                const prDate = pr.date || new Date().toISOString().split('T')[0];
                const prWarehouse = (pr.warehouse || 'HILI').trim();
                const prCompany = (pr.companyName || pr.supplierName || '').trim();
                const prCreatedAt = pr.createdAt || new Date().toISOString();

                for (const item of (pr.items || [])) {
                    const pName = (item.productName || item.product || '').trim();
                    if (!pName) continue;
                    const unit = item.unit || 'kg';

                    const entries = (item.brandEntries && item.brandEntries.length > 0)
                        ? item.brandEntries
                        : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || 0, bag: item.bag || 0 }];

                    for (const be of entries) {
                        const bName = (be.brand || '').trim();
                        if (!bName) continue;

                        const inHouseQ = parseFloat(be.inHouseQuantity);
                        const normalQ = parseFloat(be.qty);
                        const swpQ = parseFloat(be.sweepedQuantity || be.swpQty || 0);
                        const effQty = (!isNaN(inHouseQ) && inHouseQ > 0) ? inHouseQ : Math.max(0, (isNaN(normalQ) ? 0 : normalQ) - swpQ);

                        const inHouseB = parseFloat(be.inHousePacket);
                        const normalB = parseFloat(be.bag || be.packet);
                        const swpB = parseFloat(be.sweepedPacket || be.swpBag || 0);
                        const effBag = (!isNaN(inHouseB) && inHouseB > 0) ? inHouseB : Math.max(0, (isNaN(normalB) ? 0 : normalB) - swpB);

                        if (effQty <= 0) continue;

                        const pktSize = getProductPacketSize(pName, bName) || (effBag > 0 ? effQty / effBag : 25);
                        const rate = parseFloat(be.rate) || 0;

                        let match = existingStock.find(s =>
                            !claimedStockIds.has(s._id) &&
                            s.purchaseReceiveId === prId &&
                            (s.productName || s.product || '').trim().toLowerCase() === pName.toLowerCase() &&
                            (s.brand || '').trim().toLowerCase() === bName.toLowerCase()
                        );

                        if (!match) {
                            match = existingStock.find(s =>
                                !claimedStockIds.has(s._id) &&
                                !s.purchaseReceiveId &&
                                (s.lcNo || '').trim().toUpperCase() === pNo.toUpperCase() &&
                                (s.productName || s.product || '').trim().toLowerCase() === pName.toLowerCase() &&
                                (s.brand || '').trim().toLowerCase() === bName.toLowerCase() &&
                                s.date === prDate
                            );
                        }

                        if (!match) {
                            match = existingStock.find(s =>
                                !claimedStockIds.has(s._id) &&
                                !s.purchaseReceiveId &&
                                (s.lcNo || '').trim().toUpperCase() === pNo.toUpperCase() &&
                                (s.productName || s.product || '').trim().toLowerCase() === pName.toLowerCase() &&
                                (s.brand || '').trim().toLowerCase() === bName.toLowerCase()
                            );
                        }

                        const recordPayload = {
                            purchaseReceiveId: prId,
                            date: prDate,
                            createdAt: prCreatedAt,
                            lcNo: pNo,
                            warehouse: prWarehouse,
                            whName: prWarehouse,
                            port: prWarehouse,
                            productName: pName,
                            brand: bName,
                            quantity: effQty,
                            inHouseQuantity: effQty,
                            totalInHouseQuantity: effQty,
                            packet: effBag,
                            inHousePacket: effBag,
                            totalInHousePacket: effBag,
                            packetSize: pktSize,
                            exporter: prCompany,
                            purchasedPrice: rate,
                            status: 'Accepted',
                            requestedBy: 'PurchaseReceive',
                            requestedByUsername: 'PurchaseReceive',
                            unit: unit
                        };

                        if (match) {
                            claimedStockIds.add(match._id);
                            if (match.purchaseReceiveId !== prId || match.date !== prDate || parseFloat(match.quantity) !== effQty || (match.warehouse || match.whName) !== prWarehouse) {
                                const { _id, ...rest } = match;
                                await axios.put(`${API_BASE_URL}/api/stock/${_id}`, { ...rest, ...recordPayload });
                                hasChanges = true;
                            }
                        } else {
                            const postRes = await axios.post(`${API_BASE_URL}/api/stock`, recordPayload);
                            if (postRes?.data?._id) claimedStockIds.add(postRes.data._id);
                            hasChanges = true;
                        }
                    }
                }
            }

            if (hasChanges && typeof fetchStockRecords === 'function') {
                fetchStockRecords();
            }
        } catch (e) {
            console.error('Error syncing all purchase receive stock:', e);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            const isAdminUser = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin';
            const initialStatus = (canApprove || isAdminUser) ? 'Accepted' : 'Requested';
            const generatedNo = formData.purchaseReceiveNo || formData.purchaseNo || `PR-REC-${String(purchaseReceives.length + 1).padStart(4, '0')}`;
            const employeeId = currentUser?.employeeId || currentUser?.username || 'admin';
            const employeeDisplayName = currentUser?.name || currentUser?.nameEn || currentUser?.username || 'Admin';
            const employeeRole = currentUser?.role || 'admin';
            const payload = {
                ...formData,
                purchaseReceiveNo: generatedNo,
                purchaseNo: generatedNo,
                status: editingId ? (formData.status || 'Requested') : initialStatus,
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

            let savedPR = null;
            if (editingId) {
                const res = await axios.put(`${API_BASE_URL}/api/purchase-receives/${editingId}`, payload);
                savedPR = res.data || { ...payload, _id: editingId };
            } else {
                const res = await axios.post(`${API_BASE_URL}/api/purchase-receives`, payload);
                savedPR = res.data || payload;
            }

            setShowModal(false);
            if (!editingId && payload.status === 'Requested') setIsRequestedOnly(true);
            queryClient.invalidateQueries({ queryKey: ['purchase-receives'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            queryClient.invalidateQueries({ queryKey: ['purchases'] });
            fetchPurchaseReceives(true);
            if (typeof fetchStockRecords === 'function') fetchStockRecords();
            if (typeof refreshPendingIndicators === 'function') refreshPendingIndicators();
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'purchase-receives', action: editingId ? 'update' : 'create' } }));

            (async () => {
                try {
                    if (editingId) {
                        if (savedPR.status === 'Accepted' || savedPR.status === 'Approved') {
                            await updateWarehouseStockForPurchaseReceive(savedPR);
                        } else {
                            await reverseWarehouseStockForPurchaseReceive(savedPR);
                        }
                        if (addNotification) {
                            await addNotification(
                                'Purchase Receive Updated',
                                `${dateStr} | ${timeStr} | ${employeeName} has updated purchase receive entry (${generatedNo})`,
                                targetRoles,
                                targetUsers
                            );
                        }
                    } else {
                        if (savedPR.status === 'Accepted' || savedPR.status === 'Approved') {
                            await updateWarehouseStockForPurchaseReceive(savedPR);
                        }
                        if (addNotification) {
                            await addNotification(
                                payload.status === 'Accepted'
                                    ? 'New Purchase Receive Entry Saved'
                                    : 'New Purchase Receive Requested',
                                `${dateStr} | ${timeStr} | ${employeeName} has ${payload.status === 'Accepted' ? 'added' : 'requested'} purchase receive entry (${generatedNo})`,
                                targetRoles,
                                targetUsers
                            );
                        }
                    }
                } catch (bgErr) {
                    console.error('Error running background effects for purchase receive:', bgErr);
                }
            })();
        } catch (error) {
            console.error('Error saving purchase receive:', error);
            if (addNotification) addNotification('Error', 'Failed to save purchase receive entry.', ['admin'], [currentUser?.username]);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleStatusUpdate = async (purchase, newStatus) => {
        if (!purchase?._id || statusUpdatingId === purchase._id) return;
        const prId = String(purchase._id || purchase.id || '');
        const prNo = String(purchase.purchaseReceiveNo || purchase.purchaseNo || '').trim().toUpperCase();
        const isMatch = (p) => (prId && String(p._id || p.id || '') === prId) || (prNo && String(p.purchaseReceiveNo || p.purchaseNo || '').trim().toUpperCase() === prNo);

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
            recentStatusUpdatesRef.current.set(prId, {
                status: newStatus,
                isEdited: false,
                time: Date.now()
            });
            if (prNo) {
                recentStatusUpdatesRef.current.set(prNo, {
                    status: newStatus,
                    isEdited: false,
                    time: Date.now()
                });
            }

            // Instant optimistic update (0ms disappearance from requested view)
            setPurchaseReceives(prev => {
                if (isRequestedOnly) {
                    return (prev || []).filter(p => !isMatch(p));
                }
                return (prev || []).map(p => isMatch(p) ? updated : p);
            });
            queryClient.setQueryData(['purchase-receives'], (old = []) =>
                Array.isArray(old) ? old.map(p => isMatch(p) ? updated : p) : []
            );
            if (typeof refreshPendingIndicators === 'function') refreshPendingIndicators();

            const res = await axios.put(`${API_BASE_URL}/api/purchase-receives/${purchase._id}`, updated);
            const savedPR = res.data || updated;
            setStatusUpdatingId(null);
            fetchPurchaseReceives(true);
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'purchase-receives', action: 'status_update' } }));

            // Background stock and notification sync
            const statusLower = (newStatus || '').toLowerCase();
            (async () => {
                try {
                    if (statusLower === 'approved' || statusLower === 'accepted') {
                        await updateWarehouseStockForPurchaseReceive(savedPR);
                    } else if (statusLower === 'rejected' || statusLower === 'deleted' || statusLower === 'requested') {
                        await reverseWarehouseStockForPurchaseReceive(savedPR);
                    }
                    if (addNotification) {
                        const now = new Date();
                        const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
                        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const employeeName = currentUser?.name || currentUser?.username || 'An employee';
                        await addNotification(
                            `Purchase Receive Request ${newStatus}`,
                            `${dateStr} | ${timeStr} | Purchase receive entry (${purchase.purchaseReceiveNo || purchase.purchaseNo}) was ${newStatus.toLowerCase()} by ${employeeName}`,
                            ['admin', 'incharge', 'purchase manager'],
                            [purchase.createdBy, 'admin'].filter(Boolean)
                        );
                    }
                    queryClient.invalidateQueries({ queryKey: ['purchase-receives'] });
                    queryClient.invalidateQueries({ queryKey: ['stock'] });
                    queryClient.invalidateQueries({ queryKey: ['warehouses'] });
                    queryClient.invalidateQueries({ queryKey: ['purchases'] });
                    if (typeof refreshPendingIndicators === 'function') refreshPendingIndicators();
                } catch (bgErr) {
                    console.error('Error in background PR post-accept sync:', bgErr);
                }
            })();
        } catch (error) {
            console.error('Error updating purchase receive status:', error);
            setStatusUpdatingId(null);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('Are you sure you want to delete this purchase receive entry?')) return;
        try {
            queryClient.setQueryData(['purchase-receives'], (old = []) => old.filter(p => p._id !== id));
            const purchaseToDelete = purchaseReceives.find(p => p._id === id);
            await axios.delete(`${API_BASE_URL}/api/purchase-receives/${id}`);
            if (purchaseToDelete) {
                await reverseWarehouseStockForPurchaseReceive(purchaseToDelete);
            }
            if (addNotification) addNotification('Purchase receive deleted and stock reversed successfully!', 'success');
            queryClient.invalidateQueries({ queryKey: ['purchase-receives'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            queryClient.invalidateQueries({ queryKey: ['purchases'] });
            fetchPurchaseReceives(true);
            if (typeof fetchStockRecords === 'function') fetchStockRecords();
        } catch (error) {
            console.error('Error deleting purchase receive:', error);
        }
    };

    return (
        <div className="space-y-6">
            {/* Header & Controls */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="w-full md:w-auto">
                    <h2 className="text-2xl font-black text-gray-900 tracking-tight text-center md:text-left">Purchase Receive Management</h2>
                </div>

                {/* Center Search & Requested Toggle */}
                <div className="flex-1 w-full max-w-none md:max-w-xl mx-auto flex flex-col items-center gap-2">
                    <div className="w-full relative group">
                        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                            <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                        </div>
                        <input
                            type="text"
                            placeholder="Search by receipt no, company, LC no, challan..."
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
                                        <h3 className="font-bold text-gray-800 text-[15px]">Filter Purchase Receives</h3>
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
                                                        <span>All Suppliers / Companies</span>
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

                                    {/* Warehouse */}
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
                                                <div className="p-2 border-b border-gray-100 bg-white sticky top-0">
                                                    <div className="relative">
                                                        <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                        <input
                                                            type="text"
                                                            placeholder="Search warehouse..."
                                                            value={filterSearchInputs.warehouse}
                                                            onChange={(e) => setFilterSearchInputs(p => ({ ...p, warehouse: e.target.value }))}
                                                            className="w-full pl-8 pr-2 py-1 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-500"
                                                            onClick={(e) => e.stopPropagation()}
                                                        />
                                                    </div>
                                                </div>
                                                <div className="overflow-y-auto max-h-44">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleFilterChange('warehouse', '')}
                                                        className={`w-full px-3 py-2 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${!filters.warehouse ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                    >
                                                        <span>All Warehouses</span>
                                                        {!filters.warehouse && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                    </button>
                                                    {uniqueWarehouses.filter(w => w.toLowerCase().includes((filterSearchInputs.warehouse || '').toLowerCase())).map(w => (
                                                        <button
                                                            key={w}
                                                            type="button"
                                                            onClick={() => handleFilterChange('warehouse', w)}
                                                            className={`w-full px-3 py-2 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${filters.warehouse === w ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                        >
                                                            <span className="truncate">{w}</span>
                                                            {filters.warehouse === w && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* Product & Brand */}
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1 relative">
                                            <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">Product</label>
                                            <button
                                                type="button"
                                                onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'product' ? null : 'product')}
                                                className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all hover:bg-gray-50"
                                            >
                                                <span className={`truncate ${filters.productName ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>
                                                    {filters.productName || 'All Products'}
                                                </span>
                                                <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform ${filterDropdownOpen === 'product' ? 'rotate-180' : ''}`} />
                                            </button>
                                            {filterDropdownOpen === 'product' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 flex flex-col w-full overflow-hidden">
                                                    <div className="p-2 border-b border-gray-100 bg-white sticky top-0">
                                                        <div className="relative">
                                                            <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                            <input
                                                                type="text"
                                                                placeholder="Search product..."
                                                                value={filterSearchInputs.productName}
                                                                onChange={(e) => setFilterSearchInputs(p => ({ ...p, productName: e.target.value }))}
                                                                className="w-full pl-8 pr-2 py-1 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-500"
                                                                onClick={(e) => e.stopPropagation()}
                                                            />
                                                        </div>
                                                    </div>
                                                    <div className="overflow-y-auto max-h-40">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                handleFilterChange('productName', '');
                                                                handleFilterChange('brand', '');
                                                            }}
                                                            className={`w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50 flex items-center justify-between ${!filters.productName ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700'}`}
                                                        >
                                                            <span>All Products</span>
                                                            {!filters.productName && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                                        </button>
                                                        {uniqueProducts.filter(p => p.toLowerCase().includes((filterSearchInputs.productName || '').toLowerCase())).map(p => (
                                                            <button
                                                                key={p}
                                                                type="button"
                                                                onClick={() => {
                                                                    handleFilterChange('productName', p);
                                                                    handleFilterChange('brand', '');
                                                                }}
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
                                                <span className={`truncate ${filters.brand ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>
                                                    {filters.brand || 'All Brands'}
                                                </span>
                                                <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform ${filterDropdownOpen === 'brand' ? 'rotate-180' : ''}`} />
                                            </button>
                                            {filterDropdownOpen === 'brand' && (
                                                <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 flex flex-col w-full overflow-hidden">
                                                    <div className="p-2 border-b border-gray-100 bg-white sticky top-0">
                                                        <div className="relative">
                                                            <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                            <input
                                                                type="text"
                                                                placeholder="Search brand..."
                                                                value={filterSearchInputs.brand}
                                                                onChange={(e) => setFilterSearchInputs(p => ({ ...p, brand: e.target.value }))}
                                                                className="w-full pl-8 pr-2 py-1 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-500"
                                                                onClick={(e) => e.stopPropagation()}
                                                            />
                                                        </div>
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

                    {/* Add Purchase Receive Button */}
                    {canAdd && (
                        <button
                            onClick={() => handleOpenModal()}
                            className="flex-1 md:flex-none w-full md:w-auto justify-center px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/20 transition-all transform active:scale-95 flex items-center gap-2 text-sm h-[42px]"
                        >
                            <PlusIcon className="w-4 h-4 shrink-0" /> <span className="whitespace-nowrap">Add <span className="hidden sm:inline">Purchase </span>Receive</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Summary Cards matching Stock Management card style */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
                <div className="bg-white border bg-blue-50/50 border-blue-100 p-3 md:p-4 rounded-2xl shadow-sm transition-all hover:shadow-md hover:scale-[1.02] flex flex-col justify-between h-full">
                    <div className="text-[10px] md:text-[11px] font-bold text-blue-600 uppercase tracking-wider mb-1 whitespace-nowrap">Total Purchase Receives</div>
                    <div className="text-sm md:text-lg font-black text-blue-700 truncate leading-tight">৳ {stats.totalPurchases.toLocaleString('en-IN')}</div>
                </div>
                <div className="bg-white border bg-rose-50/50 border-rose-100 p-3 md:p-4 rounded-2xl shadow-sm transition-all hover:shadow-md hover:scale-[1.02] flex flex-col justify-between h-full">
                    <div className="text-[10px] md:text-[11px] font-bold text-rose-600 uppercase tracking-wider mb-1 whitespace-nowrap">Total Disc.</div>
                    <div className="text-sm md:text-lg font-black text-rose-700 truncate leading-tight">৳ {stats.totalDiscount.toLocaleString('en-IN')}</div>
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
                                <th className="sale-mgmt-th">Receipt No</th>
                                <th className="sale-mgmt-th">Supplier / Company</th>
                                <th className="sale-mgmt-th">Warehouse</th>
                                <th className="sale-mgmt-th">Product</th>
                                <th className="sale-mgmt-th">Brand</th>
                                <th className="sale-mgmt-th text-center">Arrival Qty</th>
                                <th className="sale-mgmt-th text-center">SWP Qty</th>
                                <th className="sale-mgmt-th text-center">InHouse Qty</th>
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
                                        Loading purchase receive records...
                                    </td>
                                </tr>
                            ) : paginatedPurchaseReceives.length > 0 ? (
                                paginatedPurchaseReceives.map(p => (
                                    <tr key={p._id} className={`hover:bg-blue-50/50 transition-all border-b border-gray-50 last:border-0 align-middle ${highlightId && (String(p._id) === String(highlightId) || ((p.purchaseReceiveNo || p.purchaseNo) && String(p.purchaseReceiveNo || p.purchaseNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`} ref={el => { if (p.purchaseReceiveNo || p.purchaseNo) rowRefs.current[p.purchaseReceiveNo || p.purchaseNo] = el; }}
                                        style={highlightId && (String(p._id) === String(highlightId) || ((p.purchaseReceiveNo || p.purchaseNo) && String(p.purchaseReceiveNo || p.purchaseNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm font-medium text-gray-600 align-top">{formatDate(p.date)}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm font-semibold text-blue-600 align-top">{p.purchaseReceiveNo || p.purchaseNo || '—'}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm font-semibold text-gray-800 align-top">{p.companyName || p.supplierName || '—'}</td>
                                        <td className="px-3 py-4 whitespace-nowrap text-sm text-gray-600 font-bold align-top">{p.warehouse || 'HILI'}</td>
                                        <td className="px-3 py-4 text-sm font-semibold text-gray-800 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.productName}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-sm text-gray-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.brand}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm font-bold text-blue-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.qty ? e.qty.toLocaleString('en-US') : '0'}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm font-bold text-rose-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.swpQty ? e.swpQty.toLocaleString('en-US') : '0'}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm font-bold text-emerald-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>{e.inHouseQty ? e.inHouseQty.toLocaleString('en-US') : '0'}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm text-gray-600 align-top">
                                            <div className="space-y-1">
                                                {getPurchaseBrandEntries(p).map((e, idx) => (
                                                    <div key={idx}>৳ {e.rate ? e.rate.toLocaleString('en-IN') : '0'}</div>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm font-bold text-gray-900 align-top">
                                            ৳ {getPRTotals(p).totalAmount.toLocaleString('en-IN')}
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm font-semibold text-emerald-600 align-top">
                                            ৳ {getPRTotals(p).paidAmount.toLocaleString('en-IN')}
                                        </td>
                                        <td className="px-3 py-4 text-center text-sm font-semibold text-orange-600 align-top">
                                            ৳ {getPRTotals(p).dueAmount.toLocaleString('en-IN')}
                                        </td>
                                        <td className="px-3 py-4 text-center whitespace-nowrap align-top">
                                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                                (p.status || 'Accepted').toLowerCase() === 'accepted' || (p.status || '').toLowerCase() === 'approved'
                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                    : (p.status || '').toLowerCase() === 'requested'
                                                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                                    : 'bg-red-50 text-red-700 border border-red-200'
                                            }`}>
                                                {p.status || 'Accepted'}
                                            </span>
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
                                        <td className="px-3 py-4 text-center whitespace-nowrap text-sm align-top">
                                            <div className="flex items-center justify-center gap-1.5">
                                                {canApprove && ((p.status || '').toLowerCase() === 'requested') && (
                                                    <>
                                                        <button
                                                            onClick={() => handleStatusUpdate(p, 'Accepted')}
                                                            disabled={statusUpdatingId === p._id}
                                                            className={`p-1 hover:bg-emerald-50 text-gray-400 hover:text-emerald-600 rounded transition-colors ${statusUpdatingId === p._id ? 'opacity-40 cursor-not-allowed' : ''}`}
                                                            title="Accept"
                                                        >
                                                            <CheckIcon className="w-5 h-5" />
                                                        </button>
                                                        <button
                                                            onClick={() => handleStatusUpdate(p, 'Rejected')}
                                                            disabled={statusUpdatingId === p._id}
                                                            className={`p-1 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded transition-colors ${statusUpdatingId === p._id ? 'opacity-40 cursor-not-allowed' : ''}`}
                                                            title="Reject"
                                                        >
                                                            <XIcon className="w-5 h-5" />
                                                        </button>
                                                    </>
                                                )}
                                                {canEdit && (
                                                    <button
                                                        onClick={() => handleOpenModal(p)}
                                                        className="p-1 hover:bg-blue-50 text-gray-400 hover:text-blue-600 rounded transition-colors"
                                                        title="Edit"
                                                    >
                                                        <EditIcon className="w-5 h-5" />
                                                    </button>
                                                )}
                                                {canDelete && (
                                                    <button
                                                        onClick={() => handleDelete(p._id)}
                                                        className="p-1 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded transition-colors"
                                                        title="Delete"
                                                    >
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
                                        No purchase receive records found.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Mobile View Cards */}
                <div className="block md:hidden px-3 py-3 space-y-3">
                    {isLoading ? (
                        Array(3).fill(0).map((_, i) => (
                            <div key={i} className="animate-pulse bg-white border border-gray-100 rounded-2xl p-4 space-y-3">
                                <div className="h-4 bg-gray-200 rounded w-1/3"></div>
                                <div className="h-6 bg-gray-200 rounded w-full"></div>
                                <div className="h-4 bg-gray-200 rounded w-1/2"></div>
                            </div>
                        ))
                    ) : paginatedPurchaseReceives.length > 0 ? (
                        paginatedPurchaseReceives.map((p, idx) => {
                            const sl = (currentPage - 1) * pageSize + idx + 1;
                            const statusLower = (p.status || 'Accepted').toLowerCase();
                            const badgeClass = statusLower === 'accepted' || statusLower === 'approved'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : statusLower === 'requested'
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200';
                            const statusText = p.status || 'Accepted';
                            const brandEntries = getPurchaseBrandEntries(p);
                            const { totalAmount, paidAmount, dueAmount } = getPRTotals(p);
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
                                        {/* Line 1: Purchase Receive No & Status Badge */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                                                    #{sl}
                                                </span>
                                                <span className="text-xs font-black text-blue-600 truncate">
                                                    {p.purchaseReceiveNo || p.purchaseNo || '—'}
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
                                                    ৳{Number(totalAmount || 0).toLocaleString('en-IN')}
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
                                                        {p.challanNo && (
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Challan No:</span>
                                                                <span className="font-bold text-gray-900 text-right">{p.challanNo}</span>
                                                            </div>
                                                        )}
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Arrival Qty:</span>
                                                            <span className="font-bold text-blue-600 text-right">{e.qty > 0 ? `${Number(e.qty).toLocaleString('en-US')} kg` : '—'}</span>
                                                        </div>
                                                        {e.swpQty > 0 && (
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Sweeped Qty:</span>
                                                                <span className="font-bold text-rose-600 text-right">{`${Number(e.swpQty).toLocaleString('en-US')} kg`}</span>
                                                            </div>
                                                        )}
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">InHouse:</span>
                                                            <span className="font-bold text-emerald-600 text-right">{`${Number(e.inHouseQty || 0).toLocaleString('en-US')} kg`}</span>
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
                                                                    <span className="font-bold text-emerald-600 text-right">৳{Number(paidAmount || 0).toLocaleString('en-IN')}</span>
                                                                </div>
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Due:</span>
                                                                    <span className={`font-bold text-right ${(dueAmount || 0) > 0 ? 'text-rose-600' : 'text-gray-700'}`}>৳{Number(dueAmount || 0).toLocaleString('en-IN')}</span>
                                                                </div>
                                                            </>
                                                        )}
                                                    </div>
                                                ))}

                                                {brandEntries.length > 1 && (
                                                    <div className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Paid:</span>
                                                            <span className="font-bold text-emerald-600 text-right">৳{Number(paidAmount || 0).toLocaleString('en-IN')}</span>
                                                        </div>
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-gray-500 font-medium">Due:</span>
                                                            <span className={`font-bold text-right ${(dueAmount || 0) > 0 ? 'text-rose-600' : 'text-gray-700'}`}>৳{Number(dueAmount || 0).toLocaleString('en-IN')}</span>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Footer: Entry By & Action Buttons */}
                                            <div className="flex items-center justify-between pt-2 border-t border-gray-100 gap-2">
                                                <div className="text-[10px] text-gray-500 truncate">
                                                    {canShowEntryBy && (
                                                        <span>
                                                            By: <strong className="text-gray-700">{getEntryByFirstName(p)}</strong>
                                                            {(p.editedBy || p.editedByName) &&
                                                             (p.editedBy || '').toLowerCase() !== 'admin' &&
                                                             (p.editedByName || '').toLowerCase() !== 'admin' && (
                                                                <span className="text-[10px] text-amber-600 font-medium ml-1">
                                                                    ✎ {getEditedByFirstName(p)}
                                                                </span>
                                                            )}
                                                            {p.smApprovedByName && (
                                                                <span className="text-[10px] text-blue-600 font-medium ml-1" title="1st Approval">
                                                                    ✓ {getFirstNameFromIdentifier(p.smApprovedByName || p.smApprovedBy)}
                                                                </span>
                                                            )}
                                                            {p.approvedByName && (
                                                                <span className="text-[10px] text-emerald-600 font-semibold ml-1" title="Approval">
                                                                    ✓✓ {getFirstNameFromIdentifier(p.approvedByName || p.approvedBy)}
                                                                </span>
                                                            )}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                    {canApprove && ((p.status || '').toLowerCase() === 'requested') && (
                                                        <>
                                                            <button
                                                                onClick={() => handleStatusUpdate(p, 'Accepted')}
                                                                disabled={statusUpdatingId === p._id}
                                                                className={`px-2.5 py-1 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 ${statusUpdatingId === p._id ? 'opacity-40 cursor-not-allowed' : ''}`}
                                                                title="Accept"
                                                            >
                                                                <CheckIcon className="w-3.5 h-3.5" /> Accept
                                                            </button>
                                                            <button
                                                                onClick={() => handleStatusUpdate(p, 'Rejected')}
                                                                disabled={statusUpdatingId === p._id}
                                                                className={`px-2.5 py-1 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 ${statusUpdatingId === p._id ? 'opacity-40 cursor-not-allowed' : ''}`}
                                                                title="Reject"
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
                            No purchase receive records found.
                        </div>
                    )}
                </div>

                {/* Pagination Controls */}
                {filteredPurchaseReceives.length > 0 && (
                    <div className="border-t border-gray-100 bg-white/50 px-4 py-3">
                        <PaginationBar
                            currentPage={currentPage}
                            pageSize={pageSize}
                            totalItems={filteredPurchaseReceives.length}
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

            {/* Modal for Create/Edit */}
            {showModal && (
                <div className="fixed inset-0 z-[5000] overflow-y-auto bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 app-modal-overlay">
                    <div className="relative bg-white rounded-2xl shadow-2xl max-w-4xl w-full overflow-hidden border border-gray-100">
                        {/* Header */}
                        <div className="px-6 py-4 bg-gradient-to-r from-blue-600 to-indigo-600 text-white flex items-center justify-between">
                            <h3 className="text-lg font-bold">
                                {editingId ? 'Edit Purchase Receive' : 'New Purchase Receive Entry'}
                            </h3>
                            <button
                                onClick={() => setShowModal(false)}
                                className="p-1 hover:bg-white/20 rounded-lg transition-colors text-white"
                            >
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Form Body */}
                        <form onSubmit={handleSubmit} className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
                            {/* Form Header Info Grid */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <CustomDatePicker
                                    label="Date"
                                    name="date"
                                    value={formData.date}
                                    onChange={(e) => setFormData(prev => ({ ...prev, date: e.target.value }))}
                                    compact={true}
                                    required
                                />
                                <div className="relative">
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Receipt / Purchase No</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            placeholder="Select or enter Purchase No"
                                            value={formData.purchaseReceiveNo || formData.purchaseNo || ''}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setFormData(prev => ({ ...prev, purchaseReceiveNo: val, purchaseNo: val }));
                                                setPurchaseSearch(val);
                                                setIsPurchaseDropdownOpen(true);
                                            }}
                                            onFocus={() => setIsPurchaseDropdownOpen(true)}
                                            className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none pr-8 font-semibold text-blue-600"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setIsPurchaseDropdownOpen(!isPurchaseDropdownOpen)}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-1"
                                        >
                                            <ChevronDownIcon className="w-4 h-4" />
                                        </button>
                                    </div>
                                    {isPurchaseDropdownOpen && filteredPurchasesDropdown.length > 0 && (
                                        <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto">
                                            {filteredPurchasesDropdown.map((p, idx) => (
                                                <div
                                                    key={p._id || idx}
                                                    onClick={() => handleSelectPurchase(p)}
                                                    className="px-4 py-2.5 hover:bg-blue-50 cursor-pointer text-sm border-b border-gray-50 last:border-0 flex items-center justify-between"
                                                >
                                                    <div>
                                                        <span className="font-bold text-blue-600 mr-2">{p.purchaseNo}</span>
                                                        <span className="text-gray-700 font-medium">{p.companyName || p.supplierName || 'No Company'}</span>
                                                    </div>
                                                    <span className="text-xs text-gray-400">{formatDate(p.date)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div className="relative">
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Supplier / Company Name</label>
                                    <input
                                        type="text"
                                        placeholder="Type or select supplier/company"
                                        value={formData.companyName || formData.supplierName || ''}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setFormData(prev => ({ ...prev, companyName: val, supplierName: val }));
                                            setCustomerSearch(val);
                                            setIsCustomerDropdownOpen(true);
                                        }}
                                        onFocus={() => setIsCustomerDropdownOpen(true)}
                                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                                    />
                                    {isCustomerDropdownOpen && filteredCustomers.length > 0 && (
                                        <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto">
                                            {filteredCustomers.map((c, idx) => (
                                                <div
                                                    key={c._id || idx}
                                                    onClick={() => {
                                                        const name = c.companyName || c.customerName || c.name;
                                                        setFormData(prev => ({ ...prev, companyName: name, supplierName: name }));
                                                        setIsCustomerDropdownOpen(false);
                                                    }}
                                                    className="px-4 py-2 hover:bg-blue-50 cursor-pointer text-sm font-medium border-b border-gray-50 last:border-0"
                                                >
                                                    {c.companyName ? `${c.companyName} (${c.customerName || c.name})` : c.customerName || c.name}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Warehouse</label>
                                    <select
                                        value={formData.warehouse}
                                        onChange={(e) => setFormData(prev => ({ ...prev, warehouse: e.target.value }))}
                                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                                    >
                                        {warehousesList.map((wh, idx) => (
                                            <option key={idx} value={wh}>{wh}</option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Challan No</label>
                                    <input
                                        type="text"
                                        placeholder="Enter Challan No"
                                        value={formData.challanNo || ''}
                                        onChange={(e) => setFormData(prev => ({ ...prev, challanNo: e.target.value }))}
                                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Truck No</label>
                                    <input
                                        type="text"
                                        placeholder="Enter Truck No"
                                        value={formData.truckNo || ''}
                                        onChange={(e) => setFormData(prev => ({ ...prev, truckNo: e.target.value }))}
                                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                                    />
                                </div>
                            </div>

                            {/* Product Items Breakdown */}
                            <div className="space-y-4 pt-4 border-t border-gray-100">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-sm font-black text-gray-900 uppercase tracking-wider">Product Items</h4>
                                    <button
                                        type="button"
                                        onClick={addProductItem}
                                        className="px-3 py-1.5 bg-blue-50 text-blue-600 font-bold rounded-lg text-xs hover:bg-blue-100 transition-colors flex items-center gap-1"
                                    >
                                        <PlusIcon className="w-3.5 h-3.5" /> Add Product
                                    </button>
                                </div>

                                {formData.items.map((item, pIdx) => (
                                    <div key={pIdx} className="bg-gray-50/80 p-4 rounded-xl border border-gray-200/80 space-y-3">
                                        <div className="flex items-center justify-between gap-3">
                                            <div className="flex-1 relative">
                                                <label className="block text-[11px] font-bold text-gray-600 mb-1">Product Name</label>
                                                <input
                                                    type="text"
                                                    placeholder="Select or enter product"
                                                    value={item.productName || ''}
                                                    onChange={(e) => handleProductChange(pIdx, e.target.value)}
                                                    className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-sm font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                                                />
                                            </div>
                                            {formData.items.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeProductItem(pIdx)}
                                                    className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition-colors mt-5"
                                                    title="Remove Product"
                                                >
                                                    <TrashIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                        </div>

                                        {/* Brand Entries for Product */}
                                        <div className="space-y-3">
                                            {(item.brandEntries || []).map((bRow, bIdx) => (
                                                <div key={bIdx} className="bg-white p-3 rounded-xl border border-gray-200 shadow-sm space-y-3">
                                                    {/* Top Row: Brand, Rate, Total, Action */}
                                                    <div className="grid grid-cols-12 gap-2.5 items-center">
                                                        <div className="col-span-5">
                                                            <label className="block text-[10px] font-bold text-gray-600 mb-1">Brand Name</label>
                                                            <input
                                                                type="text"
                                                                placeholder="Brand Name"
                                                                value={bRow.brand || ''}
                                                                onChange={(e) => handleBrandChange(pIdx, bIdx, 'brand', e.target.value)}
                                                                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                            />
                                                        </div>
                                                        <div className="col-span-3">
                                                            <label className="block text-[10px] font-bold text-gray-600 mb-1">Rate / Price</label>
                                                            <input
                                                                type="number"
                                                                placeholder="Unit Rate"
                                                                value={bRow.rate || ''}
                                                                onChange={(e) => handleBrandChange(pIdx, bIdx, 'rate', e.target.value)}
                                                                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold text-center focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                            />
                                                        </div>
                                                        <div className="col-span-3">
                                                            <label className="block text-[10px] font-bold text-gray-600 mb-1">Total Price</label>
                                                            <input
                                                                type="number"
                                                                placeholder="Total"
                                                                value={bRow.total !== undefined && bRow.total !== '' ? bRow.total : ''}
                                                                onChange={(e) => handleBrandChange(pIdx, bIdx, 'total', e.target.value)}
                                                                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-bold text-center text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                            />
                                                        </div>
                                                        <div className="col-span-1 flex items-center justify-center pt-3.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => removeBrandRow(pIdx, bIdx)}
                                                                className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                                                                title="Remove Brand Row"
                                                            >
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Quantities Grid: Arrival, SWP, InHouse */}
                                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-gray-50/80 p-2.5 rounded-lg border border-gray-200/80">
                                                        {/* Arrival Section */}
                                                        <div className="space-y-1">
                                                            <span className="block text-[10px] font-black text-blue-700 uppercase tracking-wider">Arrival</span>
                                                            <div className="grid grid-cols-2 gap-1.5">
                                                                <div>
                                                                    <label className="block text-[9px] font-bold text-gray-500 mb-0.5">Bag</label>
                                                                    <input
                                                                        type="number"
                                                                        placeholder="Bag"
                                                                        value={bRow.bag || ''}
                                                                        onChange={(e) => handleBrandChange(pIdx, bIdx, 'bag', e.target.value)}
                                                                        className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-xs font-semibold text-center focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                                    />
                                                                </div>
                                                                <div>
                                                                    <label className="block text-[9px] font-bold text-gray-500 mb-0.5">Qty (KG)</label>
                                                                    <input
                                                                        type="number"
                                                                        placeholder="KG"
                                                                        value={bRow.qty || ''}
                                                                        onChange={(e) => handleBrandChange(pIdx, bIdx, 'qty', e.target.value)}
                                                                        className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-xs font-bold text-center text-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                                    />
                                                                </div>
                                                            </div>
                                                        </div>

                                                        {/* SWP Section */}
                                                        <div className="space-y-1">
                                                            <span className="block text-[10px] font-black text-rose-700 uppercase tracking-wider">SWP (Sweeped)</span>
                                                            <div className="grid grid-cols-2 gap-1.5">
                                                                <div>
                                                                    <label className="block text-[9px] font-bold text-gray-500 mb-0.5">SWP Bag</label>
                                                                    <input
                                                                        type="number"
                                                                        placeholder="SWP Bag"
                                                                        value={bRow.sweepedPacket || ''}
                                                                        onChange={(e) => handleBrandChange(pIdx, bIdx, 'sweepedPacket', e.target.value)}
                                                                        className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-xs font-semibold text-center focus:outline-none focus:ring-1 focus:ring-rose-500"
                                                                    />
                                                                </div>
                                                                <div>
                                                                    <label className="block text-[9px] font-bold text-gray-500 mb-0.5">SWP Qty (KG)</label>
                                                                    <input
                                                                        type="number"
                                                                        placeholder="SWP KG"
                                                                        value={bRow.sweepedQuantity || ''}
                                                                        onChange={(e) => handleBrandChange(pIdx, bIdx, 'sweepedQuantity', e.target.value)}
                                                                        className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-xs font-bold text-center text-rose-600 focus:outline-none focus:ring-1 focus:ring-rose-500"
                                                                    />
                                                                </div>
                                                            </div>
                                                        </div>

                                                        {/* InHouse Section */}
                                                        <div className="space-y-1">
                                                            <span className="block text-[10px] font-black text-emerald-700 uppercase tracking-wider">InHouse</span>
                                                            <div className="grid grid-cols-2 gap-1.5">
                                                                <div>
                                                                    <label className="block text-[9px] font-bold text-gray-500 mb-0.5">InHouse Bag</label>
                                                                    <input
                                                                        type="number"
                                                                        placeholder="IH Bag"
                                                                        value={bRow.inHousePacket || ''}
                                                                        onChange={(e) => handleBrandChange(pIdx, bIdx, 'inHousePacket', e.target.value)}
                                                                        className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-xs font-semibold text-center focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                                                    />
                                                                </div>
                                                                <div>
                                                                    <label className="block text-[9px] font-bold text-gray-500 mb-0.5">InHouse Qty (KG)</label>
                                                                    <input
                                                                        type="number"
                                                                        placeholder="IH KG"
                                                                        value={bRow.inHouseQuantity || ''}
                                                                        onChange={(e) => handleBrandChange(pIdx, bIdx, 'inHouseQuantity', e.target.value)}
                                                                        className="w-full px-2 py-1 bg-white border border-gray-200 rounded text-xs font-bold text-center text-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                                                    />
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                            <button
                                                type="button"
                                                onClick={() => addBrandRow(pIdx)}
                                                className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 pt-1"
                                            >
                                                <PlusIcon className="w-3 h-3" /> Add Brand Row
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {/* Financial Calculations */}
                            <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Total Amount</label>
                                    <div className="text-xl font-black text-gray-900 py-1">
                                        ৳ {(formData.totalAmount || 0).toLocaleString('en-IN')}
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Paid Amount</label>
                                    <input
                                        type="number"
                                        placeholder="0"
                                        value={formData.paidAmount || ''}
                                        onChange={(e) => {
                                            const paid = parseFloat(e.target.value) || 0;
                                            const tot = parseFloat(formData.totalAmount) || 0;
                                            setFormData(prev => ({
                                                ...prev,
                                                paidAmount: e.target.value,
                                                dueAmount: Math.max(0, tot - paid)
                                            }));
                                        }}
                                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold text-emerald-600 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 mb-1">Due / Balance</label>
                                    <div className="text-xl font-black text-orange-600 py-1">
                                        ৳ {(formData.dueAmount || 0).toLocaleString('en-IN')}
                                    </div>
                                </div>
                            </div>

                            {/* Remarks */}
                            <div>
                                <label className="block text-xs font-bold text-gray-700 mb-1">Remarks / Notes</label>
                                <textarea
                                    rows="2"
                                    placeholder="Optional notes or references"
                                    value={formData.remarks || ''}
                                    onChange={(e) => setFormData(prev => ({ ...prev, remarks: e.target.value }))}
                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none resize-none"
                                />
                            </div>

                            {/* Submit Buttons */}
                            <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                                <button
                                    type="button"
                                    onClick={() => setShowModal(false)}
                                    className="px-5 py-2.5 border border-gray-200 text-gray-600 font-bold rounded-xl text-sm hover:bg-gray-50 transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold rounded-xl text-sm shadow-lg shadow-blue-500/20 hover:from-blue-700 hover:to-indigo-700 transition-all disabled:opacity-50"
                                >
                                    {isSubmitting ? 'Saving...' : editingId ? 'Update Purchase Receive' : 'Save Purchase Receive'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
            {/* Purchase Receive Report Modal */}
            {showReportModal && (
                <PurchaseReceiveReport
                    isOpen={showReportModal}
                    onClose={() => setShowReportModal(false)}
                    purchaseReceives={purchaseReceives}
                    productsList={productsList}
                    warehousesList={warehousesList}
                    initialFilters={filters}
                    purchasesList={purchasesList}
                />
            )}
        </div>
    );
};

export default PurchaseReceiveManagement;
