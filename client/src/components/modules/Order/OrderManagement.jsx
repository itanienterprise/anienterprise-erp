import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import {
    PlusIcon, EditIcon, TrashIcon, SearchIcon, FunnelIcon, EyeIcon, XIcon,
    ShoppingCartIcon, ChevronDownIcon, ChevronUpIcon, RotateCcwIcon, DownloadIcon, CheckIcon, BarChartIcon, ReceiptIcon
} from '../../Icons';
import { API_BASE_URL, formatDate } from '../../../utils/helpers';
import { getSocket } from '../../../utils/socket';
import { encryptData, decryptData } from '../../../utils/encryption';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar from '../../shared/PaginationBar';
import { hasPermission } from '../../../utils/permissionHelper';
import { formatFirstName } from '../IPManagement/IPManagement';
import { calculateStockData, isLcMatch, isPlaceholderLc, calculatePktRemainder, safeParse } from '../../../utils/stockHelpers';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';
import '../Sale/SaleManagement.css';

const getSafeString = (val) => {
    if (!val) return '';
    if (typeof val === 'object') return val.customerName || val.companyName || val.name || '';
    return String(val);
};

const getDisplayName = (code, name) => {
    if (name && !name.startsWith('E-') && !name.startsWith('A-') && name !== code) {
        return name;
    }
    return name || code || '';
};

const getSavedOrderStatusFilter = () => {
    try {
        const saved = localStorage.getItem('order_status_filter_default');
        if (!saved) return ['all'];
        try {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed) && parsed.length > 0) {
                const cleaned = parsed.filter(s => s !== 'Requested' && s !== 'Edit Requested');
                return cleaned.length > 0 ? cleaned : ['all'];
            }
            if (typeof parsed === 'string' && parsed && parsed !== 'Requested' && parsed !== 'Edit Requested') return [parsed];
        } catch (_) {
            if (typeof saved === 'string' && saved.trim() && saved.trim() !== 'Requested' && saved.trim() !== 'Edit Requested') return [saved.trim()];
        }
        return ['all'];
    } catch (e) {
        return ['all'];
    }
};

/** Returns true when an order item LC value is blank or a placeholder (excluding valid stock LC '0000'). */
const isMissingLcValue = (val) => {
    const lc = (val || '').toString().trim();
    return !lc || lc === '-' || lc === '—' || lc === '--' || lc.toLowerCase() === 'n/a' || lc.toLowerCase() === 'none' || lc.toLowerCase() === 'null';
};

export const isOrderMissingLc = (order) => {
    if (!order) return true;
    const items = Array.isArray(order.items) ? order.items : [];
    if (items.length === 0) return true;
    for (const item of items) {
        const entries = (Array.isArray(item.brandEntries) && item.brandEntries.length > 0)
            ? item.brandEntries
            : [{ lcNo: item.lcNo || order.lcNo }];
        for (const be of entries) {
            if (isMissingLcValue(be.lcNo || item.lcNo || order.lcNo)) {
                return true;
            }
        }
    }
    return false;
};

const OrderManagement = ({
    currentUser,
    addNotification,
    products: initialProducts,
    fetchSalesGlobal,
    refreshPendingIndicators,
    onDeleteConfirm,
    setShowSalesReport,
    setSalesReportData,
    setSalesReportSearchQuery,
    isSelectionMode = false,
    setIsSelectionMode,
    selectedItems = new Set(),
    setSelectedItems,
    toggleSelection: propToggleSelection,
    startLongPress,
    endLongPress,
    isLongPressTriggered,
    highlightId,
    isRequestedNotif,
    activeBaseline: propActiveBaseline
}) => {
    
    const toggleSelection = propToggleSelection || ((id) => {
        if (!setSelectedItems) return;
        setSelectedItems(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    });
    
    // --- State Management ---
    const recentStatusUpdatesRef = useRef(new Map());
    const [allSalesRecords, setAllSalesRecords] = useState(() => {
        const cached = queryClient.getQueryData(['sales']);
        return Array.isArray(cached) && cached.length > 0 ? cached : [];
    });
    const [sales, setSales] = useState(() => {
        const cached = queryClient.getQueryData(['sales']);
        if (Array.isArray(cached) && cached.length > 0) {
            return cached.filter(item => {
                const sType = (item.saleType || '').toLowerCase();
                const inv = (item.invoiceNo || item.orderNo || '').toUpperCase();
                return sType === 'order' || inv.startsWith('ORD') || item.isOrderEntry === true;
            });
        }
        return [];
    });
    const [returnsList, setReturnsList] = useState(() => {
        const cached = queryClient.getQueryData(['returns']);
        return Array.isArray(cached) ? cached : [];
    });
    const [activeBaseline, setActiveBaseline] = useState(propActiveBaseline || null);
    const [isLoading, setIsLoading] = useState(() => {
        const cached = queryClient.getQueryData(['sales']);
        return !(Array.isArray(cached) && cached.length > 0);
    });
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [employeesMap, setEmployeesMap] = useState({});
    const [employeesFullNameMap, setEmployeesFullNameMap] = useState({});

    useEffect(() => {
        if (propActiveBaseline) {
            setActiveBaseline(propActiveBaseline);
        }
    }, [propActiveBaseline]);

    const fetchStockBaseline = async () => {
        try {
            const res = await axios.get(`${API_BASE_URL}/api/stock-baseline/active`);
            if (res.data) setActiveBaseline(res.data);
        } catch (err) {
            // ignore if baseline fetch fails
        }
    };

    const rowRefs = useRef({});
    useEffect(() => {
        if (!highlightId) return;

        setShowForm(false);

        const cleanH = String(highlightId).toLowerCase().trim();
        const targetItem = sales.find(s =>
            (s.invoiceNo && String(s.invoiceNo).toLowerCase().trim() === cleanH) ||
            (s.orderNo && String(s.orderNo).toLowerCase().trim() === cleanH) ||
            String(s._id) === cleanH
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
    }, [highlightId, sales, isRequestedNotif]);


    // --- Permission Checks ---
    const canAdd = useMemo(() => hasPermission(currentUser, 'order', 'add') || hasPermission(currentUser, 'sales', 'add'), [currentUser]);
    const canEdit = useMemo(() => hasPermission(currentUser, 'order', 'edit') || hasPermission(currentUser, 'sales', 'edit'), [currentUser]);
    const canDelete = useMemo(() => hasPermission(currentUser, 'order', 'delete') || hasPermission(currentUser, 'sales', 'delete'), [currentUser]);
    const canApprove = useMemo(() => hasPermission(currentUser, 'order', 'special') || hasPermission(currentUser, 'sales', 'special'), [currentUser]);
    const canViewOrderRequest = useMemo(() => hasPermission(currentUser, 'order', 'orderRequest') || hasPermission(currentUser, 'sales', 'saleRequest'), [currentUser]);
    const canViewEditRequest = useMemo(() => hasPermission(currentUser, 'order', 'editRequest') || hasPermission(currentUser, 'sales', 'editRequest'), [currentUser]);
    const canApproveEditRequest = useMemo(() => hasPermission(currentUser, 'order', 'approveEditRequest') || hasPermission(currentUser, 'sales', 'approveEditRequest') || canApprove, [currentUser]);
    const canShowEntryBy = useMemo(() => {
        const isAdmin = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin' || (currentUser?.role || '').toLowerCase() === 'superadmin';
        const isIncharge = (currentUser?.role || '').toLowerCase() === 'incharge';
        return isAdmin || isIncharge || hasPermission(currentUser, 'order', 'showEntryBy') || hasPermission(currentUser, 'sales', 'showEntryBy');
    }, [currentUser]);

    const canUserEditOrder = (order) => {
        if (!order) return false;
        if (!currentUser) return false;
        const isFullAdmin = currentUser.username === 'admin' || (currentUser.role || '').toLowerCase() === 'admin';
        if (isFullAdmin || canEdit) return true;

        const st = (order.status || '').toLowerCase();
        if (st === 'requested') {
            const owner = order.requestedByUsername || order.createdByName || order.createdByUsername || order.createdBy;
            const currentUsername = currentUser.username;
            if (!owner) return true;
            if (currentUsername && owner.toString().toLowerCase() === currentUsername.toString().toLowerCase()) {
                return true;
            }
        }
        return false;
    };

    // Requested & Edit Request Toggle Filters
    const [isRequestedOnly, setIsRequestedOnly] = useState(() => !!isRequestedNotif);
    const isRequestedOnlyRef = useRef(!!isRequestedNotif);
    useEffect(() => { isRequestedOnlyRef.current = isRequestedOnly; }, [isRequestedOnly]);
    const [isEditRequestedOnly, setIsEditRequestedOnly] = useState(false);
    const isEditRequestedOnlyRef = useRef(false);
    useEffect(() => { isEditRequestedOnlyRef.current = isEditRequestedOnly; }, [isEditRequestedOnly]);

    const deduplicateOrders = (list) => {
        const seen = new Set();
        return (list || []).filter(item => {
            const id = item._id ? String(item._id) : null;
            const inv = (item.invoiceNo || item.orderNo) ? String(item.invoiceNo || item.orderNo).trim().toUpperCase() : null;
            const key = id || inv;
            if (!key) return true;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    useEffect(() => {
        if (isRequestedNotif) {
            setIsRequestedOnly(true);
            isRequestedOnlyRef.current = true;
            setIsEditRequestedOnly(false);
            isEditRequestedOnlyRef.current = false;
        }
    }, [isRequestedNotif]);

    // Form & View States
    const [showForm, setShowForm] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [originalData, setOriginalData] = useState(null);
    const [viewRecord, setViewRecord] = useState(null);
    const [confirmModalConfig, setConfirmModalConfig] = useState(null);

    const showAlertModal = (title, message, type = 'danger') => {
        setConfirmModalConfig({
            title,
            message,
            type,
            confirmText: 'OK',
            cancelText: null,
            onConfirm: () => setConfirmModalConfig(null),
            onClose: () => setConfirmModalConfig(null)
        });
        if (addNotification) {
            addNotification(message, type === 'danger' ? 'error' : type);
        }
    };
    const [searchQuery, setSearchQuery] = useState('');
    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('order_page_size');
        return saved ? Number(saved) : 15;
    });
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        localStorage.setItem('order_page_size', pageSize);
    }, [pageSize]);

    const [collapsedRows, setCollapsedRows] = useState([]);
    const [expandedMobileCardId, setExpandedMobileCardId] = useState(null);

    const toggleCardExpansion = (id) => {
        setExpandedMobileCardId(prev => (prev === id ? null : id));
    };

    // Show Unit Preference (BAG | QTY | BOTH)
    const [displayUnit, setDisplayUnit] = useState(() => {
        const saved = localStorage.getItem('order_displayUnit_default');
        if (saved) return saved;
        const oldShowBag = localStorage.getItem('order_showBag_default');
        if (oldShowBag === 'true') return 'BOTH';
        if (oldShowBag === 'false') return 'QTY';
        return 'BOTH';
    });

    useEffect(() => {
        localStorage.setItem('order_displayUnit_default', displayUnit);
    }, [displayUnit]);

    const showBag = displayUnit === 'BOTH' || displayUnit === 'BAG';
    const showQty = displayUnit === 'BOTH' || displayUnit === 'QTY';

    // Sorting State
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });

    // Filter Panel State
    const [showSaleFilterPanel, setShowSaleFilterPanel] = useState(false);
    const saleFilterRef = useRef(null);
    const saleFilterButtonRef = useRef(null);
    const saleFromDateFilterRef = useRef(null);
    const saleToDateFilterRef = useRef(null);
    const saleCompanyFilterRef = useRef(null);
    const saleProductFilterRef = useRef(null);
    const saleBrandFilterRef = useRef(null);
    const [saleFilters, setSaleFilters] = useState(() => {
        const savedRange = localStorage.getItem('order_quick_range_default') || 'all';
        return {
            status: getSavedOrderStatusFilter(),
            quickRange: savedRange,
            selectedMonth: new Date().getMonth() + 1,
            selectedYear: new Date().getFullYear(),
            startDate: '',
            endDate: '',
            companyName: '',
            invoiceNo: '',
            port: '',
            productName: '',
            brand: '',
            indCnf: '',
            bdCnf: ''
        };
    });

    useEffect(() => {
        if (saleFilters.quickRange && saleFilters.quickRange !== 'custom') {
            localStorage.setItem('order_quick_range_default', saleFilters.quickRange);
        }
    }, [saleFilters.quickRange]);

    const handleStatusToggle = (val) => {
        let nextStatuses;
        const current = Array.isArray(saleFilters.status)
            ? saleFilters.status
            : (saleFilters.status ? [saleFilters.status] : ['all']);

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
            localStorage.setItem('order_status_filter_default', JSON.stringify(nextStatuses));
        } catch (e) {
            console.error(e);
        }
        setSaleFilters(prev => ({ ...prev, status: nextStatuses }));
    };

    const [saleFilterSearch, setSaleFilterSearch] = useState({
        companySearch: '',
        invoiceSearch: '',
        portSearch: '',
        productSearch: '',
        brandSearch: '',
        indCnfSearch: '',
        bdCnfSearch: ''
    });

    const [activeFilterDropdown, setActiveFilterDropdown] = useState(null);

    // Form Data State
    const initialFormState = {
        date: new Date().toISOString().split('T')[0],
        invoiceNo: '',
        customerId: '',
        companyName: '',
        customerName: '',
        phone: '',
        address: '',
        notes: '',
        status: 'Requested',
        saleType: 'Order',
        items: [{
            productName: '',
            uom: 'QTY',
            brandEntries: [{
                lcNo: '',
                brand: '',
                brandName: '',
                inhouseQty: '',
                warehouseName: '',
                warehouseQty: '',
                packetSize: '30',
                packet: '',
                quantity: '',
                rate: '',
                amount: ''
            }]
        }]
    };

    const [formData, setFormData] = useState(initialFormState);

    // Reference Data: Customers
    const [customers, setCustomers] = useState([]);
    const [companyNameSearch, setCompanyNameSearch] = useState('');
    const [activeDropdown, setActiveDropdown] = useState(null);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);

    // Reference Data: Products
    const [products, setProducts] = useState(() => {
        const cached = queryClient.getQueryData(['products']);
        return Array.isArray(cached) && cached.length > 0 ? cached : (Array.isArray(initialProducts) ? initialProducts : []);
    });
    const [productSearch, setProductSearch] = useState('');
    const [brandSearch, setBrandSearch] = useState('');

    useEffect(() => {
        if (Array.isArray(initialProducts) && initialProducts.length > 0) {
            setProducts(initialProducts);
        }
    }, [initialProducts]);

    // Reference Data: Warehouses & Stock & Damages & LC Management
    const [warehouses, setWarehouses] = useState([]);
    const [stockRecords, setStockRecords] = useState([]);
    const [damagesRecords, setDamagesRecords] = useState([]);
    const [lcRecords, setLcRecords] = useState([]);
    const [lcSearch, setLcSearch] = useState('');
    const [warehouseSearch, setWarehouseSearch] = useState('');
    const [activeItemIndex, setActiveItemIndex] = useState(null);
    const [activeEntryIndex, setActiveEntryIndex] = useState(null);

    // Close Filter & Dropdowns on Outside Click
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (e.target && !document.body.contains(e.target)) return;
            if (
                saleFilterRef.current &&
                !saleFilterRef.current.contains(e.target) &&
                saleFilterButtonRef.current &&
                !saleFilterButtonRef.current.contains(e.target)
            ) {
                setShowSaleFilterPanel(false);
            }
            if (activeFilterDropdown && saleFilterRef.current && saleFilterRef.current.contains(e.target)) {
                if (
                    (activeFilterDropdown === 'from' && saleFromDateFilterRef.current && !saleFromDateFilterRef.current.contains(e.target)) ||
                    (activeFilterDropdown === 'to' && saleToDateFilterRef.current && !saleToDateFilterRef.current.contains(e.target)) ||
                    (activeFilterDropdown === 'company' && saleCompanyFilterRef.current && !saleCompanyFilterRef.current.contains(e.target)) ||
                    (activeFilterDropdown === 'product' && saleProductFilterRef.current && !saleProductFilterRef.current.contains(e.target)) ||
                    (activeFilterDropdown === 'brand' && saleBrandFilterRef.current && !saleBrandFilterRef.current.contains(e.target))
                ) {
                    setActiveFilterDropdown(null);
                }
            }
            if (activeDropdown === 'companyName' && !e.target.closest('.company-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'product' && !e.target.closest('.product-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'lcNo' && !e.target.closest('.lc-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'brand' && !e.target.closest('.brand-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'warehouse' && !e.target.closest('.warehouse-dropdown-container')) {
                setActiveDropdown(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown, activeFilterDropdown]);

    // --- Data Fetching ---
    useEffect(() => {
        fetchOrders();
        fetchCustomers();
        fetchWarehouses();
        fetchProducts();
        fetchStockRecords();
        fetchDamagesRecords();
        fetchLCRecords();
        fetchEmployees();
        fetchStockBaseline();
    }, []);

    // Real-time synchronization: listen for database mutations via Socket.IO & erp_data_updated
    useEffect(() => {
        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || ['orders', 'sales', 'order', 'sale', 'all', 'notifications'].includes(mod)) {
                if (data?.action === 'update' && data?.payload?.sale) {
                    const updatedOrder = data.payload.sale;
                    const uId = String(updatedOrder._id || updatedOrder.id || '');
                    const uOrd = String(updatedOrder.invoiceNo || updatedOrder.orderNo || '').trim().toUpperCase();
                    const isMatch = (o) => (uId && String(o._id || o.id || '') === uId) || (uOrd && String(o.invoiceNo || o.orderNo || '').trim().toUpperCase() === uOrd);

                    setAllSalesRecords(prev => deduplicateOrders((prev || []).map(o => isMatch(o) ? { ...o, ...updatedOrder } : o)));
                    setSales(prev => {
                        const statusLow = (updatedOrder.status || '').toLowerCase();
                        const isReq = statusLow === 'requested';
                        const isEditReq = updatedOrder.isEdited === true && !isReq;
                        if (isRequestedOnlyRef.current && !isReq) return (prev || []).filter(o => !isMatch(o));
                        if (isEditRequestedOnlyRef.current && !isEditReq) return (prev || []).filter(o => !isMatch(o));
                        return deduplicateOrders((prev || []).map(o => isMatch(o) ? { ...o, ...updatedOrder } : o));
                    });
                    queryClient.setQueryData(['sales'], (old = []) =>
                        deduplicateOrders(Array.isArray(old) ? old.map(o => isMatch(o) ? { ...o, ...updatedOrder } : o) : [])
                    );
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } else if (data?.action === 'delete' && data?.payload?.id) {
                    const delId = String(data.payload.id);
                    setAllSalesRecords(prev => (prev || []).filter(o => String(o._id || o.id) !== delId));
                    setSales(prev => (prev || []).filter(o => String(o._id || o.id) !== delId));
                    queryClient.setQueryData(['sales'], (old = []) =>
                        Array.isArray(old) ? old.filter(o => String(o._id || o.id) !== delId) : []
                    );
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } else if (data?.action === 'create' && data?.payload?.sale) {
                    const nOrder = data.payload.sale;
                    const nId = String(nOrder._id || nOrder.id || '');
                    const nOrd = String(nOrder.invoiceNo || nOrder.orderNo || '').trim().toUpperCase();
                    const isMatch = (o) => (nId && String(o._id || o.id || '') === nId) || (nOrd && String(o.invoiceNo || o.orderNo || '').trim().toUpperCase() === nOrd);

                    setAllSalesRecords(prev => {
                        const exists = (prev || []).some(isMatch);
                        const list = exists ? prev.map(o => isMatch(o) ? { ...o, ...nOrder } : o) : [nOrder, ...(prev || [])];
                        return deduplicateOrders(list);
                    });
                    setSales(prev => {
                        const statusLow = (nOrder.status || '').toLowerCase();
                        const isReq = statusLow === 'requested';
                        const isEditReq = nOrder.isEdited === true && !isReq;
                        if (isRequestedOnlyRef.current && !isReq) return (prev || []).filter(o => !isMatch(o));
                        if (isEditRequestedOnlyRef.current && !isEditReq) return (prev || []).filter(o => !isMatch(o));
                        const exists = (prev || []).some(isMatch);
                        const list = exists ? prev.map(o => isMatch(o) ? { ...o, ...nOrder } : o) : [nOrder, ...(prev || [])];
                        return deduplicateOrders(list);
                    });
                    queryClient.setQueryData(['sales'], (old = []) => {
                        const arr = Array.isArray(old) ? old : [];
                        const exists = arr.some(isMatch);
                        const list = exists ? arr.map(o => isMatch(o) ? { ...o, ...nOrder } : o) : [nOrder, ...arr];
                        return deduplicateOrders(list);
                    });
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } else if (data?.action === 'reconnect' || data?.action === 'refresh') {
                    fetchOrders();
                    if (refreshPendingIndicators) refreshPendingIndicators();
                }
            }
            if (['customers', 'customer', 'all'].includes(mod)) {
                fetchCustomers();
            }
            if (['stock', 'warehouses', 'warehouse', 'stock-baseline', 'transfer', 'transfers', 'all'].includes(mod)) {
                fetchStockRecords();
                fetchWarehouses();
            }
            if (['products', 'product', 'all'].includes(mod)) {
                fetchProducts(true);
            }
            if (['damages', 'damage', 'all'].includes(mod)) {
                fetchDamagesRecords();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => {
            if (e?.detail?._fromApp && socket?.connected) return;
            handleRealtimeUpdate(e?.detail);
        };
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchOrders();
        }, 60000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, []);

    const fetchCustomers = async () => {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: ['customers-lightweight'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/customers?lightweight=true`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setCustomers(list);
        } catch (err) {
            console.error('Error fetching customers:', err);
        }
    };

    const ensureDecryptedList = (rawList) => {
        const list = Array.isArray(rawList) ? rawList : [];
        if (!list.some(item => item && typeof item.data === 'string')) {
            return list;
        }
        return list.map(item => {
            if (!item || typeof item.data !== 'string') return item;
            let d = decryptData(item.data);
            if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
            if (d && typeof d === 'object' && d.data && typeof d.data === 'string') {
                try { d = decryptData(d.data); } catch (e) { }
            }
            return d && typeof d === 'object' ? { ...d, _id: item._id } : item;
        });
    };

    const fetchWarehouses = async () => {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: ['warehouses'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/warehouses`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setWarehouses(ensureDecryptedList(list));
        } catch (err) {
            console.error('Error fetching warehouses:', err);
        }
    };

    const fetchStockRecords = async () => {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: ['stock'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/stock`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setStockRecords(ensureDecryptedList(list));
        } catch (err) {
            console.error('Error fetching stock records:', err);
        }
    };

    const fetchDamagesRecords = async () => {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: ['damages'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/damages`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setDamagesRecords(ensureDecryptedList(list));
        } catch (err) {
            console.error('Error fetching damages records:', err);
        }
    };

    const fetchLCRecords = async () => {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: ['lc-management'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/lc-management`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setLcRecords(ensureDecryptedList(list));
        } catch (err) {
            console.error('Error fetching LC records in OrderManagement:', err);
        }
    };

    const fetchProducts = async (forceBust = false) => {
        const cached = queryClient.getQueryData(['products']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setProducts(cached);
        }
        try {
            if (forceBust) {
                queryClient.invalidateQueries({ queryKey: ['products'] });
            }
            const data = await queryClient.fetchQuery({
                queryKey: ['products'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/products?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            const list = Array.isArray(data) ? data : [];
            setProducts(list);
            return list;
        } catch (err) {
            console.error('Error fetching products:', err);
        }
    };

    const fetchReturns = async () => {
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['returns'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/returns`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setReturnsList(data);
        } catch (err) {
            console.error('Error fetching returns:', err);
        }
    };

    const fetchEmployees = async () => {
        try {
            const rawData = await queryClient.fetchQuery({
                queryKey: ['employees'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/employees`).then(r => Array.isArray(r.data) ? r.data : []).catch(() => [])
            });
            const map = {};
            const fullMap = {};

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
                if (!rawFName && rawFullName) {
                    const parts = rawFullName.split(/\s+/);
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
            console.error('Error fetching employees in OrderManagement:', error);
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
        const candidate = item.entryByName || item.entryBy || item.requestedBy || item.createdBy || item.createdByName || item.requestedByUsername || item.createdByUsername || item.userName || item.user;
        if (!candidate || candidate === '-' || candidate === '—') return 'Administrator';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const getEditedByFirstName = (item) => {
        if (!item) return '';
        const candidate = item.editedByName || item.editedBy;
        if (!candidate || candidate === '-' || candidate === '—') return '';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const fetchOrders = async () => {
        const cachedSales = queryClient.getQueryData(['sales']);
        if (cachedSales && Array.isArray(cachedSales) && cachedSales.length > 0) {
            setAllSalesRecords(cachedSales);
            const filtered = cachedSales.filter(item => {
                const sType = (item.saleType || '').toLowerCase();
                const inv = (item.invoiceNo || item.orderNo || '').toUpperCase();
                return sType === 'order' || inv.startsWith('ORD') || item.isOrderEntry === true;
            });
            setSales(filtered);
        } else {
            setIsLoading(true);
        }
        try {
            const [salesData, returnsData] = await Promise.all([
                queryClient.fetchQuery({
                    queryKey: ['sales'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/sales?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.fetchQuery({
                    queryKey: ['returns'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/returns?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : []).catch(() => [])
                })
            ]);
            const rawData = Array.isArray(salesData) ? salesData : [];
            const now = Date.now();
            const data = rawData.map(o => {
                const oId = String(o._id || o.id || '');
                const oInv = String(o.invoiceNo || o.orderNo || '').trim().toUpperCase();
                const recent = (oId && recentStatusUpdatesRef.current.get(oId)) || (oInv && recentStatusUpdatesRef.current.get(oInv));
                if (recent && (now - recent.time < 30000)) {
                    return { ...o, status: recent.status, isEdited: recent.isEdited };
                }
                return o;
            });
            setAllSalesRecords(data);
            setReturnsList(Array.isArray(returnsData) ? returnsData : []);

            const filtered = data.filter(item => {
                const sType = (item.saleType || '').toLowerCase();
                const inv = (item.invoiceNo || item.orderNo || '').toUpperCase();
                return sType === 'order' || inv.startsWith('ORD') || item.isOrderEntry === true;
            });

            setSales(filtered);
        } catch (err) {
            console.error('Error fetching orders:', err);
        } finally {
            setIsLoading(false);
        }
    };

    const getFilteredCustomers = () => {
        // Only show General type customers (field is 'customerType', value is 'General Customer')
        const generalCustomers = customers.filter(c => {
            const cType = (c.customerType || 'General Customer').toLowerCase();
            return cType.includes('general');
        });
        if (!companyNameSearch) return generalCustomers;
        const q = companyNameSearch.toLowerCase();
        return generalCustomers.filter(c =>
            (c.companyName || '').toLowerCase().includes(q) ||
            (c.customerName || '').toLowerCase().includes(q) ||
            (c.contact || c.phone || '').toLowerCase().includes(q)
        );
    };

    const getFilteredWarehouses = () => {
        const uniqueWhs = [];
        const seen = new Set();
        warehouses.forEach(w => {
            const name = (w.name || w.whName || w.warehouse || '').trim();
            if (name && !seen.has(name.toLowerCase())) {
                seen.add(name.toLowerCase());
                uniqueWhs.push({ _id: w._id, whName: name });
            }
        });
        return uniqueWhs.filter(w =>
            w.whName.toLowerCase().includes((warehouseSearch || '').toLowerCase())
        );
    };

    const isGeneralProduct = (prod) => {
        if (!prod) return false;
        const name = (prod.name || prod.productName || '').trim().toLowerCase();
        const ipName = (prod.ipName || '').trim().toLowerCase();
        const category = (prod.category || '').toUpperCase().trim();

        if (category === 'GENERAL') return true;
        if (category === 'BORDER') return false;

        const knownBorderPatterns = [
            'tomato', 'orange', 'kinnow', 'malta', 'apple', 'anar', 'pomegranate', 'grape', 'dates', 'chili', 'chilli', 'drum stick', 'ginger'
        ];
        if (knownBorderPatterns.some(pat => name.includes(pat) || ipName.includes(pat))) {
            return false;
        }

        const knownGeneralPatterns = [
            'dal', 'lentil', 'bran', 'wheat', 'rice', 'garlic', 'chick pea', 'chickpea', 'chana', 'maize', 'matpe', 'ground nut', 'groundnut', 'pea'
        ];
        if (knownGeneralPatterns.some(pat => name.includes(pat) || ipName.includes(pat))) {
            return true;
        }

        return false;
    };

    const getFilteredProducts = () => {
        const generalProducts = (products || []).filter(isGeneralProduct);
        const search = (productSearch || '').trim().toLowerCase();
        const filtered = !search
            ? generalProducts
            : generalProducts.filter(p =>
                (p.name || '').toLowerCase().includes(search) ||
                (p.ipName || '').toLowerCase().includes(search)
            );
        return [...filtered].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    };

    const getFilteredBrands = (pIdx) => {
        const targetIdx = pIdx !== undefined ? pIdx : activeItemIndex;
        if (targetIdx === null) return [];
        const item = formData.items[targetIdx];
        if (!item) return [];

        const targetProdId = item.productId ? item.productId.toString() : '';
        const targetProdName = (item.productName || '').trim().toLowerCase();

        const selectedProduct = (products || []).find(p => 
            (targetProdId && p._id && p._id.toString() === targetProdId) ||
            (targetProdName && (p.name || '').trim().toLowerCase() === targetProdName)
        );

        const brandsSet = new Set();
        if (selectedProduct) {
            if (selectedProduct.brand) brandsSet.add(selectedProduct.brand.trim());
            if (selectedProduct.brands && Array.isArray(selectedProduct.brands)) {
                selectedProduct.brands.forEach(b => {
                    const bName = typeof b === 'string' ? b : (b?.brand || b?.brandName);
                    if (bName && typeof bName === 'string') brandsSet.add(bName.trim());
                });
            }
        }

        // Also gather brands from stockRecords, warehouses, and sales records for this product
        if (targetProdName) {
            (stockRecords || []).forEach(s => {
                const sProd = (s.productName || s.product || '').trim().toLowerCase();
                if (sProd === targetProdName) {
                    if (s.brand) brandsSet.add(s.brand.trim());
                    if (s.brandName) brandsSet.add(s.brandName.trim());
                    (s.brandEntries || []).forEach(be => {
                        const bName = be.brand || be.brandName;
                        if (bName) brandsSet.add(bName.trim());
                    });
                }
            });
            (warehouses || []).forEach(w => {
                const wProd = (w.productName || w.product || '').trim().toLowerCase();
                if (wProd === targetProdName) {
                    if (w.brand) brandsSet.add(w.brand.trim());
                    if (w.brandName) brandsSet.add(w.brandName.trim());
                }
            });
            (allSalesRecords || []).forEach(s => {
                (s.items || []).forEach(si => {
                    const siProd = (si.productName || si.product || '').trim().toLowerCase();
                    if (siProd === targetProdName) {
                        if (si.brand) brandsSet.add(si.brand.trim());
                        if (si.brandName) brandsSet.add(si.brandName.trim());
                        (si.brandEntries || []).forEach(be => {
                            const bName = be.brand || be.brandName;
                            if (bName) brandsSet.add(bName.trim());
                        });
                    }
                });
            });
        }

        const search = (brandSearch || '').trim().toLowerCase();
        return [...brandsSet]
            .filter(Boolean)
            .filter(b => !search || b.toLowerCase().includes(search))
            .sort((a, b) => a.localeCompare(b));
    };

    const handleProductSelect = (product, pIdx) => {
        const targetIdx = pIdx !== undefined ? pIdx : activeItemIndex;
        if (targetIdx === null) return;
        const updated = [...formData.items];
        updated[targetIdx] = {
            ...updated[targetIdx],
            productId: product._id,
            productName: product.name || '',
            brandEntries: [{ brand: '', brandName: '', warehouseId: '', warehouseName: '', packetSize: '', packet: '', quantity: '', rate: '', amount: '' }]
        };
        setFormData({ ...formData, items: updated });
        setProductSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const groupBrandEntries = (brandEntries) => {
        if (!Array.isArray(brandEntries) || brandEntries.length <= 1) return brandEntries;
        const groups = new Map();
        const order = [];
        brandEntries.forEach(entry => {
            const brandKey = (entry.brand || entry.brandName || '').trim().toLowerCase();
            if (!groups.has(brandKey)) {
                groups.set(brandKey, []);
                order.push(brandKey);
            }
            groups.get(brandKey).push(entry);
        });
        const nonBlankKeys = order.filter(k => k !== '');
        const blankKey = order.includes('') ? [''] : [];
        return [...nonBlankKeys, ...blankKey].flatMap(key => groups.get(key));
    };

    const isBrandEntriesGrouped = (brandEntries) => {
        if (!Array.isArray(brandEntries) || brandEntries.length <= 1) return true;
        const seen = new Set();
        let lastBrand = null;
        for (const entry of brandEntries) {
            const b = (entry.brand || entry.brandName || '').trim().toLowerCase();
            if (b !== lastBrand) {
                if (b !== '' && seen.has(b)) return false;
                if (b !== '') seen.add(b);
                lastBrand = b;
            }
        }
        return true;
    };

    const allAvailableLCs = useMemo(() => {
        const list = [...(lcRecords || [])];
        const seenLcNos = new Set(list.map(l => (l.lcNo || l.lcNumber || '').toString().trim().toLowerCase()).filter(Boolean));

        (stockRecords || []).forEach(st => {
            const stLc = (st.lcNo || '').toString().trim();
            if (stLc && !seenLcNos.has(stLc.toLowerCase())) {
                seenLcNos.add(stLc.toLowerCase());
                list.push({
                    _id: `stock-${st._id || stLc}`,
                    lcNo: stLc,
                    importerName: st.importer || 'Stock Entry',
                    productName: st.productName || st.product,
                    brand: st.brand,
                    isStockOnly: true
                });
            }
        });
        return list;
    }, [lcRecords, stockRecords]);

    const salesForCalc = useMemo(() => {
        if (!editingId) return allSalesRecords;
        const curOrdNo = (formData.orderNo || formData.invoiceNo || originalData?.orderNo || originalData?.invoiceNo || '').trim().toUpperCase();
        const curInvNo = (formData.invoiceNo || originalData?.invoiceNo || '').trim().toUpperCase();
        const curIdStr = String(editingId);

        return (allSalesRecords || []).filter(s => {
            if (String(s._id) === curIdStr) return false;
            const sOrd = (s.orderNo || s.orderRef || s.orderId || '').trim().toUpperCase();
            const sInv = (s.invoiceNo || '').trim().toUpperCase();
            if (curOrdNo && (sOrd === curOrdNo || sInv === curOrdNo)) return false;
            if (curInvNo && (sOrd === curInvNo || sInv === curInvNo)) return false;
            return true;
        });
    }, [allSalesRecords, editingId, formData.orderNo, formData.invoiceNo, originalData]);

    const productStockSummaries = useMemo(() => {
        if (!formData.items || formData.items.length === 0) return {};
        const map = {};

        const pairs = [];
        formData.items.forEach(item => {
            const cleanPName = (item.productName || '').trim();
            if (!cleanPName) return;

            pairs.push({ productName: cleanPName, warehouseName: '' });

            (item.brandEntries || []).forEach(e => {
                const wh = (e.warehouseName || '').trim();
                if (wh) pairs.push({ productName: cleanPName, warehouseName: wh });
            });
        });

        pairs.forEach(({ productName, warehouseName }) => {
            const cleanP = productName.toLowerCase();
            const cleanWh = (warehouseName || '').toLowerCase();
            const key = cleanWh ? `${cleanP}:::${cleanWh}` : cleanP;
            if (map[key]) return;

            try {
                const stockFilters = {
                    productName: productName,
                    ...(warehouseName ? { warehouse: warehouseName } : {}),
                    reportType: 'price',
                    includeUnacceptedOrders: true
                };
                const stockRes = calculateStockData(
                    stockRecords,
                    stockFilters,
                    '',
                    warehouses,
                    salesForCalc,
                    products,
                    damagesRecords,
                    activeBaseline
                );
                const calculatedStock = stockRes?.displayRecords || [];
                const matchedGroup = calculatedStock.find(g => (g.productName || '').trim().toLowerCase() === cleanP);

                if (matchedGroup) {
                    const inHouseQty = matchedGroup.inHouseQuantity || 0;
                    const inHousePkt = matchedGroup.inHousePacket || 0;
                    const saleableQty = matchedGroup.saleableQuantity !== undefined ? matchedGroup.saleableQuantity : inHouseQty;
                    const saleablePkt = matchedGroup.saleablePacket !== undefined ? matchedGroup.saleablePacket : inHousePkt;

                    map[key] = {
                        group: matchedGroup,
                        inHouseQty,
                        inHousePkt,
                        saleableQty,
                        saleablePkt,
                        brandList: matchedGroup.brandList || []
                    };
                } else {
                    map[key] = {
                        group: null,
                        inHouseQty: 0,
                        inHousePkt: 0,
                        saleableQty: 0,
                        saleablePkt: 0,
                        brandList: []
                    };
                }
            } catch (err) {
                console.error('Error calculating product stock summary in OrderManagement:', err);
                map[key] = {
                    group: null,
                    inHouseQty: 0,
                    inHousePkt: 0,
                    saleableQty: 0,
                    saleablePkt: 0,
                    brandList: []
                };
            }
        });

        return map;
    }, [stockRecords, warehouses, salesForCalc, products, damagesRecords, activeBaseline, formData.items]);

    const getProductStockSummary = (productName, warehouseName = '') => {
        if (!productName) return null;
        const cleanP = (productName || '').trim().toLowerCase();
        const cleanWh = (warehouseName || '').trim().toLowerCase();
        if (cleanWh) {
            return productStockSummaries[`${cleanP}:::${cleanWh}`] || null;
        }
        return productStockSummaries[cleanP] || null;
    };

    const getStockForEntry = (pName, bName, lcNo, whName, isBagUom) => {
        let inhouseVal = 0;
        let whSaleable = 0;
        const cleanPName = (pName || '').trim();
        if (!cleanPName) return { inhouseQty: '0', warehouseQty: '' };

        const cleanBrand = (bName || '').trim();
        const cleanLc = (lcNo || '').trim();
        const cleanWhName = (whName || '').trim();
        const isAdvanceLc = cleanLc.toLowerCase() === 'advance';

        const stockFilters = {
            productName: cleanPName,
            brand: cleanBrand || undefined,
            ...(cleanWhName ? { warehouse: cleanWhName } : {}),
            reportType: 'price',
            includeUnacceptedOrders: true
        };
        const stockRes = calculateStockData(
            stockRecords,
            stockFilters,
            '',
            warehouses,
            salesForCalc,
            products,
            damagesRecords,
            activeBaseline
        );
        const calculatedStock = stockRes?.displayRecords || [];
        const matchedGroup = calculatedStock.find(g => (g.productName || '').trim().toLowerCase() === cleanPName.toLowerCase());
        if (matchedGroup && matchedGroup.brandList) {
            const targetBrandLower = cleanBrand.toLowerCase();
            let targetBrands = matchedGroup.brandList;
            if (targetBrandLower) {
                targetBrands = targetBrands.filter(b => {
                    const bBrand = (b.brand || '').trim().toLowerCase();
                    return bBrand === targetBrandLower || bBrand.replace(/\s+/g, ' ') === targetBrandLower.replace(/\s+/g, ' ');
                });
            }
            if (cleanLc && !isAdvanceLc) {
                if (cleanLc === '0000') {
                    targetBrands = targetBrands.filter(b => isPlaceholderLc(b.lcNo));
                } else {
                    targetBrands = targetBrands.filter(b => isLcMatch(b.lcNo, cleanLc));
                }
            }
            inhouseVal = targetBrands.reduce((sum, b) => {
                const val = Math.max(0, isBagUom ? (b.inHousePacket ?? b.closingPacket ?? 0) : (b.inHouseQuantity ?? b.closingQuantity ?? 0));
                return sum + val;
            }, 0);
            whSaleable = targetBrands.reduce((sum, b) => {
                const val = Math.max(0, isBagUom ? (b.saleablePacket || 0) : (b.saleableQuantity || 0));
                return sum + val;
            }, 0);
        }

        return {
            inhouseQty: Number(Math.max(0, inhouseVal).toFixed(2)).toString(),
            warehouseQty: cleanWhName ? Number(Math.max(0, whSaleable).toFixed(2)).toString() : ''
        };
    };

    // Helper to calculate the quantity already allocated to this order when editing
    const getOriginalQtyForEntry = (prodName, brandName, lcNo, whName, isBagUom) => {
        if (!editingId || !originalData || !Array.isArray(originalData.items)) return 0;
        const targetProd = (prodName || '').trim().toLowerCase();
        const targetBrand = (brandName || '').trim().toLowerCase();
        const targetLc = (lcNo || '').trim().toLowerCase();
        const targetWh = (whName || '').trim().toLowerCase();

        let origTotal = 0;
        for (const it of originalData.items) {
            const itProd = (it.productName || it.product || '').trim().toLowerCase();
            if (targetProd && itProd && targetProd !== itProd) continue;

            const bEntries = Array.isArray(it.brandEntries) && it.brandEntries.length > 0
                ? it.brandEntries
                : [{
                    brand: it.brand || it.brandName,
                    warehouseName: it.warehouseName || it.warehouse,
                    lcNo: it.lcNo,
                    quantity: it.quantity,
                    packet: it.packet || it.bag
                }];

            for (const be of bEntries) {
                const b = (be.brand || be.brandName || '').trim().toLowerCase();
                const w = (be.warehouseName || be.warehouse || '').trim().toLowerCase();
                const l = (be.lcNo || '').trim().toLowerCase();

                const isBrandMatch = !targetBrand || !b || targetBrand === b || targetBrand.replace(/\s+/g, ' ') === b.replace(/\s+/g, ' ');
                const isWhMatch = !targetWh || !w || targetWh === w;
                const isLcMatchVal = !targetLc || !l || targetLc === l || (targetLc === '0000' && isPlaceholderLc(l)) || (l === '0000' && isPlaceholderLc(targetLc)) || isLcMatch(l, targetLc);

                if (isBrandMatch && isWhMatch && isLcMatchVal) {
                    const q = isBagUom ? (parseFloat(be.packet || be.bag) || 0) : (parseFloat(be.quantity) || 0);
                    origTotal += q;
                }
            }
        }
        return origTotal;
    };

    const findDeficitEntry = (items = formData.items) => {
        for (let pIdx = 0; pIdx < (items || []).length; pIdx++) {
            const item = items[pIdx];
            if (!item || !item.productName) continue;
            const currentProd = (item.productName || '').trim().toLowerCase();
            const isBagUom = item.uom === 'BAG';
            const unit = isBagUom ? 'BAG' : 'KG';
            const bEntries = item.brandEntries || [];

            for (let bIdx = 0; bIdx < bEntries.length; bIdx++) {
                const be = bEntries[bIdx];
                if (!be) continue;
                const currentBrand = (be.brand || be.brandName || '').trim().toLowerCase();
                const currentWh = (be.warehouseName || '').trim().toLowerCase();
                const currentLc = (be.lcNo || '').trim().toLowerCase();

                // If LC No is "Advance", allow Saleable Wh Stock < Qty
                if (currentLc === 'advance') {
                    continue;
                }

                const subVal = isBagUom ? (parseFloat(be.packet) || 0) : (parseFloat(be.quantity) || 0);
                if (subVal <= 0) continue;

                // When editing an order, check if this quantity was already allocated/fulfilled for this order
                const origOrderQty = getOriginalQtyForEntry(
                    item.productName,
                    be.brand || be.brandName,
                    be.lcNo,
                    be.warehouseName,
                    isBagUom
                );

                // If the user hasn't increased the quantity beyond what this order originally had,
                // zero new stock is required from the warehouse! It cannot be in deficit.
                if (editingId && origOrderQty > 0 && subVal <= origOrderQty) {
                    continue;
                }

                let baseWhStock = parseFloat(be.warehouseQty) || 0;
                if (baseWhStock === 0 && currentBrand) {
                    for (let pI = 0; pI < items.length; pI++) {
                        const it = items[pI];
                        if (!it) continue;
                        const itProd = (it.productName || '').trim().toLowerCase();
                        if (currentProd && itProd && currentProd !== itProd) continue;
                        for (const bEntry of (it.brandEntries || [])) {
                            const b = (bEntry.brand || bEntry.brandName || '').trim().toLowerCase();
                            const w = (bEntry.warehouseName || '').trim().toLowerCase();
                            const l = (bEntry.lcNo || '').trim().toLowerCase();
                            if (b === currentBrand && (!currentWh || !w || currentWh === w) && (currentLc ? l === currentLc : !l)) {
                                const whVal = parseFloat(bEntry.warehouseQty) || 0;
                                if (whVal > 0) {
                                    baseWhStock = whVal;
                                    break;
                                }
                            }
                        }
                        if (baseWhStock > 0) break;
                    }
                }

                if (baseWhStock === 0 && currentProd) {
                    const stockInfo = getStockForEntry(item.productName, be.brand || be.brandName, be.lcNo, be.warehouseName, isBagUom);
                    baseWhStock = parseFloat(stockInfo?.warehouseQty) || 0;
                }

                let priorQty = 0;
                for (let pI = 0; pI <= pIdx; pI++) {
                    const it = items[pI];
                    if (!it) continue;
                    const itProd = (it.productName || '').trim().toLowerCase();
                    if (currentProd && itProd && currentProd !== itProd) continue;

                    const prevBEntries = it.brandEntries || [];
                    const maxEIdx = (pI === pIdx) ? bIdx : prevBEntries.length;
                    for (let eI = 0; eI < maxEIdx; eI++) {
                        const prevEntry = prevBEntries[eI];
                        if (!prevEntry) continue;
                        const prevBrand = (prevEntry.brand || prevEntry.brandName || '').trim().toLowerCase();
                        const prevWh = (prevEntry.warehouseName || '').trim().toLowerCase();
                        const prevLc = (prevEntry.lcNo || '').trim().toLowerCase();

                        if (currentBrand && prevBrand === currentBrand && (!currentWh || !prevWh || currentWh === prevWh) && (currentLc ? prevLc === currentLc : !prevLc)) {
                            const prevVal = isBagUom
                                ? (parseFloat(prevEntry.packet) || 0)
                                : (parseFloat(prevEntry.quantity) || 0);
                            priorQty += prevVal;
                        }
                    }
                }

                // If editing and quantity increased beyond origOrderQty,
                // credit back origOrderQty to warehouse stock because this order already possessed that amount
                const effectiveWhStock = Math.max(0, baseWhStock) + (editingId ? origOrderQty : 0);
                const startingWhStock = effectiveWhStock - priorQty;
                const remainingWhStock = Number((startingWhStock - subVal).toFixed(2));

                if (startingWhStock < subVal || remainingWhStock < 0) {
                    return {
                        exceeded: true,
                        productName: item.productName || 'Product',
                        brandName: be.brandName || be.brand || 'Brand',
                        warehouseName: be.warehouseName || '',
                        lcNo: be.lcNo || '',
                        unit,
                        available: Math.max(0, startingWhStock),
                        requested: subVal,
                        remaining: remainingWhStock
                    };
                }
            }
        }
        return null;
    };

    const getFilteredLCs = (overridePIdx, overrideBIdx) => {
        const query = (lcSearch || '').toLowerCase().trim();
        let filtered = allAvailableLCs;

        const pIdx = overridePIdx !== undefined ? overridePIdx : activeItemIndex;
        const bIdx = overrideBIdx !== undefined ? overrideBIdx : activeEntryIndex;

        let targetProd = '';
        let targetBrand = '';
        let targetWh = '';
        let currentSelectedLc = '';

        if (pIdx !== null && pIdx !== undefined) {
            const item = formData.items?.[pIdx];
            if (item && item.productName) {
                targetProd = item.productName.toLowerCase().trim();
            }
            if (item && bIdx !== null && bIdx !== undefined && item.brandEntries?.[bIdx]) {
                const entry = item.brandEntries[bIdx];
                targetBrand = (entry.brandName || entry.brand || '').trim();
                targetWh = (entry.warehouseName || '').trim();
                currentSelectedLc = (entry.lcNo || '').trim();
            }
        }

        if (targetProd) {
            const cleanP = targetProd.toLowerCase();
            const cleanWh = targetWh.toLowerCase();
            const pSummary = cleanWh
                ? (productStockSummaries[`${cleanP}:::${cleanWh}`] || getProductStockSummary(targetProd, targetWh))
                : (productStockSummaries[cleanP] || getProductStockSummary(targetProd, ''));

            let brandList = pSummary?.group?.brandList || pSummary?.brandList;

            if (brandList && Array.isArray(brandList)) {
                const norm = str => (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
                const cleanTargetBrand = norm(targetBrand);

                const lcStockTotals = new Map();
                brandList.forEach(b => {
                    const bLc = (b.lcNo || '').trim();
                    const isBlankLc = isPlaceholderLc(bLc);
                    if (cleanTargetBrand) {
                        const bBrand = norm(b.brand);
                        if (bBrand !== cleanTargetBrand) return;
                    }
                    const saleable = b.saleableQuantity !== undefined
                        ? safeParse(b.saleableQuantity)
                        : (safeParse(b.inHouseQuantity) - safeParse(b.orderQuantity));

                    const key = isBlankLc ? '0000' : bLc.toLowerCase();
                    lcStockTotals.set(key, (lcStockTotals.get(key) || 0) + saleable);
                });

                const inStockLcs = new Set();
                lcStockTotals.forEach((totalQty, key) => {
                    if (Math.round(totalQty) > 0) inStockLcs.add(key);
                });

                filtered = filtered.filter(lc => {
                    const curLc = (lc.lcNo || lc.lcNumber || '').toString().trim().toLowerCase();
                    if (currentSelectedLc && isLcMatch(curLc, currentSelectedLc)) return true;
                    return Array.from(inStockLcs).some(stkLc => isLcMatch(curLc, stkLc));
                });

                inStockLcs.forEach(stkLc => {
                    const alreadyInFiltered = filtered.some(lc => isLcMatch(lc.lcNo || lc.lcNumber, stkLc));
                    if (!alreadyInFiltered) {
                        const fromAll = allAvailableLCs.find(lc => isLcMatch(lc.lcNo || lc.lcNumber, stkLc));
                        if (fromAll) {
                            filtered.push(fromAll);
                        } else {
                            filtered.push({
                                _id: `stock-lc-${stkLc}`,
                                lcNo: stkLc,
                                importerName: stkLc === '0000' ? 'No LC / Opening Stock' : 'Stock Entry',
                                productName: targetProd,
                                brand: targetBrand
                            });
                        }
                    }
                });
            }
        }

        const advanceOption = {
            _id: 'advance-option',
            lcNo: 'Advance',
            importerName: 'Advance Order',
            productName: targetProd || '',
            isAdvance: true
        };
        filtered = [advanceOption, ...filtered.filter(l => (l.lcNo || '').toLowerCase() !== 'advance')];

        const isCurrentSelectionQuery = currentSelectedLc && query === currentSelectedLc.toLowerCase();
        if (!query || isCurrentSelectionQuery) {
            return filtered.slice(0, 50);
        }

        return filtered.filter(lc => {
            return (lc.lcNo || '').toLowerCase().includes(query) ||
                (lc.importerName || '').toLowerCase().includes(query) ||
                (lc.productName || '').toLowerCase().includes(query);
        }).slice(0, 50);
    };

    const handleLcSelect = (lc, overridePIdx, overrideBIdx) => {
        const targetPIdx = overridePIdx !== undefined ? overridePIdx : activeItemIndex;
        const targetBIdx = overrideBIdx !== undefined ? overrideBIdx : activeEntryIndex;
        if (targetPIdx === null || targetBIdx === null) return;

        const selectedLcNo = typeof lc === 'string' ? lc : (lc?.lcNo || lc?.lcNumber || '');
        const updated = [...formData.items];
        const item = { ...updated[targetPIdx] };
        const newBrandEntries = [...item.brandEntries];
        const entry = { ...newBrandEntries[targetBIdx] };

        if (!lc) {
            entry.lcNo = '';
        } else {
            entry.lcNo = selectedLcNo;
            const lcBrand = typeof lc === 'object' ? lc.brand : '';
            if (lcBrand && !entry.brand && !entry.brandName) {
                entry.brand = lcBrand;
                entry.brandName = lcBrand;
                const selectedProduct = (products || []).find(p =>
                    (item.productId && p._id && p._id.toString() === item.productId.toString()) ||
                    ((p.name || '').trim().toLowerCase() === (item.productName || '').trim().toLowerCase())
                );
                const selectedBrandObj = selectedProduct?.brands?.find(b => (typeof b === 'string' ? b : b?.brand) === lcBrand);
                entry.packetSize = selectedBrandObj?.packetSize || selectedProduct?.packetSize || '30';
            }
        }

        const stockInfo = getStockForEntry(item.productName, entry.brand || entry.brandName, entry.lcNo, entry.warehouseName, item.uom === 'BAG');
        let effInhouse = stockInfo.inhouseQty;
        let effWarehouse = stockInfo.warehouseQty;
        if ((!effWarehouse || effWarehouse === '0') && entry.warehouseQty && parseFloat(entry.warehouseQty) > 0) {
            effWarehouse = entry.warehouseQty;
        }
        if ((!effInhouse || effInhouse === '0') && entry.inhouseQty && parseFloat(entry.inhouseQty) > 0) {
            effInhouse = entry.inhouseQty;
        } else if ((!effInhouse || effInhouse === '0') && effWarehouse && parseFloat(effWarehouse) > 0) {
            effInhouse = effWarehouse;
        }
        entry.inhouseQty = effInhouse;
        entry.warehouseQty = effWarehouse;

        newBrandEntries[targetBIdx] = entry;
        item.brandEntries = newBrandEntries;
        updated[targetPIdx] = item;
        setFormData({ ...formData, items: updated });
        setLcSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleBrandSelect = (brandName, pIdx, bIdx) => {
        const targetPIdx = pIdx !== undefined ? pIdx : activeItemIndex;
        const targetBIdx = bIdx !== undefined ? bIdx : activeEntryIndex;
        if (targetPIdx === null || targetBIdx === null) return;
        const brandNameStr = typeof brandName === 'string' ? brandName : (brandName?.brand || brandName?.brandName || '');
        const updated = [...formData.items];
        const targetProdId = updated[targetPIdx]?.productId ? updated[targetPIdx].productId.toString() : '';
        const targetProdName = (updated[targetPIdx]?.productName || '').trim().toLowerCase();
        const selectedProduct = (products || []).find(p =>
            (targetProdId && p._id && p._id.toString() === targetProdId) ||
            (targetProdName && (p.name || '').trim().toLowerCase() === targetProdName)
        );
        const selectedBrandObj = selectedProduct?.brands?.find(b => (typeof b === 'string' ? b : b?.brand) === brandNameStr);
        const packetSize = selectedBrandObj?.packetSize || selectedProduct?.packetSize || '30';
        const curEntry = updated[targetPIdx].brandEntries[targetBIdx] || {};

        const stockInfo = getStockForEntry(updated[targetPIdx].productName, brandNameStr, curEntry.lcNo, curEntry.warehouseName, updated[targetPIdx].uom === 'BAG');

        updated[targetPIdx].brandEntries[targetBIdx] = {
            ...curEntry,
            brand: brandNameStr,
            brandName: brandNameStr,
            packetSize: packetSize,
            inhouseQty: stockInfo.inhouseQty,
            warehouseQty: stockInfo.warehouseQty || curEntry.warehouseQty || '0'
        };
        updated[targetPIdx].brandEntries = groupBrandEntries(updated[targetPIdx].brandEntries);
        setFormData({ ...formData, items: updated });
        setBrandSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleWarehouseSelect = (warehouse, pIdx, bIdx) => {
        const targetPIdx = pIdx !== undefined ? pIdx : activeItemIndex;
        const targetBIdx = bIdx !== undefined ? bIdx : activeEntryIndex;
        if (targetPIdx === null || targetBIdx === null) return;
        const updated = [...formData.items];
        const curEntry = updated[targetPIdx].brandEntries[targetBIdx] || {};
        const whName = warehouse?.whName || '';

        const stockInfo = getStockForEntry(updated[targetPIdx].productName, curEntry.brandName || curEntry.brand, curEntry.lcNo, whName, updated[targetPIdx].uom === 'BAG');

        updated[targetPIdx].brandEntries[targetBIdx] = {
            ...curEntry,
            warehouseId: warehouse?._id || '',
            warehouseName: whName,
            inhouseQty: stockInfo.inhouseQty,
            warehouseQty: stockInfo.warehouseQty || '0'
        };
        setFormData({ ...formData, items: updated });
        setWarehouseSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    // Calculate Warehouse Stock & Inhouse automatically
    useEffect(() => {
        if (!formData.items || formData.items.length === 0) return;

        let hasChanges = false;
        const newItems = formData.items.map(item => {
            let itemChanged = false;
            const pName = (item.productName || '').trim();
            if (!pName) return item;

            const isBagUom = (item.uom || formData.uom || 'QTY') === 'BAG';

            const newBrandEntries = item.brandEntries.map(entry => {
                let updatedEntry = { ...entry };
                const whName = (entry.warehouseName || '').trim();
                const bName = (entry.brandName || entry.brand || '').trim();
                const lcNo = (entry.lcNo || '').trim();

                const stockInfo = getStockForEntry(pName, bName, lcNo, whName, isBagUom);
                if (updatedEntry.inhouseQty !== stockInfo.inhouseQty) {
                    updatedEntry.inhouseQty = stockInfo.inhouseQty;
                    itemChanged = true;
                }
                const formattedWh = stockInfo.warehouseQty || '0';
                if (updatedEntry.warehouseQty !== formattedWh) {
                    updatedEntry.warehouseQty = formattedWh;
                    itemChanged = true;
                }
                return updatedEntry;
            });
            let finalEntries = newBrandEntries;
            if (!isBrandEntriesGrouped(finalEntries)) {
                finalEntries = groupBrandEntries(finalEntries);
                itemChanged = true;
            }
            if (itemChanged) hasChanges = true;
            return { ...item, brandEntries: finalEntries };
        });

        if (hasChanges) {
            setFormData(prev => ({ ...prev, items: newItems }));
        }
    }, [
        formData.items.map(i => i.productName).join(','),
        formData.items.map(i => i.uom).join(','),
        formData.items.map(i => i.brandEntries.map(e => `${e.brandName}-${e.brand}-${e.warehouseName}-${e.lcNo}`).join(',')).join('|'),
        stockRecords,
        warehouses,
        salesForCalc,
        products,
        damagesRecords,
        activeBaseline
    ]);

    const handleCustomerSelect = (customer) => {
        if (!customer) {
            setFormData(prev => ({
                ...prev,
                customerId: '',
                companyName: '',
                customerName: '',
                address: '',
                phone: ''
            }));
            setCompanyNameSearch('');
            setActiveDropdown(null);
            setHighlightedIndex(-1);
            return;
        }

        const compName = customer.companyName || customer.customerName || '';
        const custName = customer.customerName || customer.companyName || '';
        const addr = customer.address || '';
        const ph = customer.contact || customer.phone || '';
        const custId = customer._id || customer.customerId || '';

        setFormData(prev => ({
            ...prev,
            customerId: custId,
            companyName: compName,
            customerName: custName,
            address: addr,
            phone: ph
        }));

        setCompanyNameSearch(compName);
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleDropdownKeyDown = (e, filteredOptions, onSelect) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedIndex(prev => Math.min(prev + 1, filteredOptions.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedIndex >= 0 && filteredOptions[highlightedIndex]) {
                onSelect(filteredOptions[highlightedIndex]);
            } else if (filteredOptions.length > 0) {
                onSelect(filteredOptions[0]);
            } else {
                setActiveDropdown(null);
            }
        } else if (e.key === 'Escape') {
            setActiveDropdown(null);
            setHighlightedIndex(-1);
        }
    };

    // Auto-generate Order Invoice Number (starts from ORD0001 for requested orders)
    const generateInvoiceNo = () => {
        const numbers = [];
        let maxDigits = 4;
        allSalesRecords.forEach(s => {
            const inv = s.orderNo || s.invoiceNo || '';
            if (typeof inv === 'string' && inv.toUpperCase().startsWith('ORD')) {
                const match = inv.match(/\d+/);
                if (match) {
                    numbers.push(parseInt(match[0], 10));
                    if (match[0].length > maxDigits) {
                        maxDigits = match[0].length;
                    }
                }
            }
        });

        const maxNum = numbers.length > 0 ? Math.max(...numbers) : 0;
        return `ORD${(maxNum + 1).toString().padStart(maxDigits, '0')}`;
    };

    // --- Handlers for Sorting ---
    const handleSort = (key) => {
        let direction = 'desc';
        if (sortConfig.key === key && sortConfig.direction === 'desc') {
            direction = 'asc';
        }
        setSortConfig({ key, direction });
    };

    const renderSortIcon = (key) => {
        if (sortConfig.key !== key) {
            return <ChevronDownIcon className="w-3 h-3 ml-1 text-gray-300 opacity-0 group-hover:opacity-100 transition-opacity" />;
        }
        return sortConfig.direction === 'desc' ?
            <ChevronDownIcon className="w-3 h-3 ml-1 text-blue-600" /> :
            <ChevronUpIcon className="w-3 h-3 ml-1 text-blue-600" />;
    };

    // --- Item Calculation Helpers ---
    const calculateItemTotals = (brandEntries) => {
        return (brandEntries || []).reduce((acc, be) => {
            const qty = parseFloat(be.quantity) || 0;
            const rate = parseFloat(be.rate) || 0;
            const amt = parseFloat(be.amount) || (qty * rate);
            const pkt = parseFloat(be.packet) || 0;
            return {
                totalQty: acc.totalQty + qty,
                totalAmt: acc.totalAmt + amt,
                totalPkt: acc.totalPkt + pkt
            };
        }, { totalQty: 0, totalAmt: 0, totalPkt: 0 });
    };

    const calculateOrderTotal = (items) => {
        return (items || []).reduce((sum, item) => {
            const { totalAmt } = calculateItemTotals(item.brandEntries);
            return sum + totalAmt;
        }, 0);
    };

    // Form Action Handlers
    const handleOpenCreateForm = () => {
        fetchProducts(true);
        fetchStockRecords();
        fetchWarehouses();
        fetchLCRecords();
        setEditingId(null);
        setOriginalData(null);
        setCompanyNameSearch('');
        setFormData({
            ...initialFormState,
            date: new Date().toISOString().split('T')[0],
            invoiceNo: ''
        });
        setShowForm(true);
    };

    const handleEdit = (sale) => {
        fetchProducts(true);
        fetchStockRecords();
        fetchWarehouses();
        fetchLCRecords();
        setEditingId(sale._id);
        setOriginalData(sale);
        const comp = sale.companyName || sale.customerName || '';
        setCompanyNameSearch(comp);
        const ordId = sale.orderNo || sale.invoiceNo || generateInvoiceNo();
        setFormData({
            date: sale.date || new Date().toISOString().split('T')[0],
            invoiceNo: ordId,
            orderNo: ordId,
            customerId: sale.customerId || sale.customer?._id || '',
            companyName: comp,
            customerName: sale.customerName || comp,
            phone: sale.phone || sale.contact || '',
            address: sale.address || '',
            notes: sale.notes || '',
            status: sale.status || 'Requested',
            saleType: 'Order',
            items: sale.items && sale.items.length > 0 ? sale.items : initialFormState.items
        });
        setShowForm(true);
    };

    const handleFormSubmit = async (e) => {
        e.preventDefault();
        if (!formData.companyName && !formData.customerName) {
            showAlertModal('Validation Error', 'Please enter Company or Customer Name', 'danger');
            return;
        }

        setIsSubmitting(true);
        try {
            const totalAmount = calculateOrderTotal(formData.items);
            const isAdminUser = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin';
            const origStatus = (originalData?.status || '').toLowerCase();
            const isAcceptedEdit = editingId && origStatus !== 'requested';

            let resolvedCustomerId = formData.customerId;
            const compTrim = (formData.companyName || '').trim().toLowerCase();
            if (compTrim) {
                const matchedCust = (customers || []).find(c => 
                    (c.companyName || '').trim().toLowerCase() === compTrim
                );
                if (matchedCust) {
                    resolvedCustomerId = matchedCust._id;
                } else if (originalData?.customerId) {
                    const origComp = (originalData.companyName || '').trim().toLowerCase();
                    if (compTrim !== origComp) {
                        resolvedCustomerId = '';
                    }
                }
            }

            const payload = {
                date: formData.date,
                companyName: formData.companyName || formData.customerName,
                customerName: formData.customerName || formData.companyName,
                customerId: resolvedCustomerId || '',
                phone: formData.phone,
                contact: formData.phone,
                address: formData.address,
                notes: formData.notes,
                status: formData.status || 'Requested',
                saleType: 'Order',
                uom: 'QTY',
                items: formData.items,
                totalAmount: totalAmount,
                isEdited: (editingId && !isAdminUser && isAcceptedEdit) ? true : false,
                isOrderEntry: true,
                requestedBy: editingId ? (originalData?.requestedBy || currentUser?.name || currentUser?.username || '') : (currentUser?.name || currentUser?.username || ''),
                requestedByUsername: editingId ? (originalData?.requestedByUsername || currentUser?.username || '') : (currentUser?.username || ''),
                createdByName: editingId ? (originalData?.createdByName || currentUser?.name || currentUser?.username || '') : (currentUser?.name || currentUser?.username || ''),
                createdByUsername: editingId ? (originalData?.createdByUsername || currentUser?.username || '') : (currentUser?.username || ''),
                createdBy: editingId ? (originalData?.createdBy || currentUser?.name || currentUser?.username || '') : (currentUser?.name || currentUser?.username || ''),
                entryBy: editingId ? (originalData?.entryBy || originalData?.createdBy || currentUser?.name || currentUser?.username || '') : (currentUser?.name || currentUser?.username || ''),
                entryByName: editingId ? (originalData?.entryByName || originalData?.createdByName || currentUser?.name || currentUser?.username || '') : (currentUser?.name || currentUser?.username || ''),
                ...(editingId ? {
                    editedBy: currentUser?.name || currentUser?.username || '',
                    editedByName: currentUser?.name || currentUser?.username || '',
                    editedByUsername: currentUser?.username || ''
                } : {})
            };

            if ((payload.status || '').toLowerCase() === 'accepted' && isOrderMissingLc(payload)) {
                showAlertModal('LC No Required', 'Cannot accept order: LC No is missing. Please select an LC No for all products before accepting.', 'danger');
                setIsSubmitting(false);
                return;
            }

            const deficit = findDeficitEntry(formData.items);
            if (deficit) {
                showAlertModal('Stock Deficit Error', `Cannot save order: Saleable Wh Stock (${deficit.available.toLocaleString('en-US')} ${deficit.unit}) is less than ordered quantity (${deficit.requested.toLocaleString('en-US')} ${deficit.unit}) for ${deficit.productName} (${deficit.brandName}). Only Advance LC allows exceeding stock.`, 'danger');
                setIsSubmitting(false);
                return;
            }

            if (editingId) {
                // For edits, preserve the existing invoice number
                payload.invoiceNo = formData.invoiceNo;
                payload.orderNo = formData.invoiceNo;
                await axios.put(`${API_BASE_URL}/api/sales/${editingId}`, payload);
                if (addNotification) addNotification(`Order ${formData.invoiceNo} updated successfully!`, 'success');
            } else {
                // For new orders, let the server generate the invoice number
                const res = await axios.post(`${API_BASE_URL}/api/sales`, payload);
                const savedInvoiceNo = res.data?.invoiceNo || res.data?.orderNo || 'New Order';
                if (addNotification) addNotification(`New Order ${savedInvoiceNo} created!`, 'success');
            }

            setShowForm(false);
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'sales', type: editingId ? 'edit' : 'create' }
            }));
            queryClient.invalidateQueries({ queryKey: ['sales'] });
            queryClient.invalidateQueries({ queryKey: ['customers'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            fetchOrders();
            if (typeof fetchCustomers === 'function') fetchCustomers();
            if (fetchSalesGlobal) fetchSalesGlobal();
            if (refreshPendingIndicators) refreshPendingIndicators();
        } catch (err) {
            console.error('Error saving order:', err);
            const msg = err.response?.data?.message || 'Failed to save order. Please try again.';
            showAlertModal('Error Saving Order', msg, 'danger');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleStatusUpdate = async (order, newStatus) => {
        try {
            if ((newStatus || '').toLowerCase() === 'accepted' && isOrderMissingLc(order)) {
                showAlertModal('Cannot Accept Order', `Cannot accept order ${order.orderNo || order.invoiceNo || ''}: LC No is missing. Please edit the order to select an LC No before accepting.`, 'danger');
                return;
            }

            const actionBy = currentUser ? (currentUser.name || currentUser.username || 'Administrator') : 'Administrator';
            const actionUsername = currentUser ? (currentUser.username || 'admin') : 'admin';
            const orderId = String(order._id || order.id || '');
            const targetOrderNo = String(order.invoiceNo || order.orderNo || '').trim().toUpperCase();
            const isMatch = (o) => (orderId && String(o._id || o.id || '') === orderId) || (targetOrderNo && String(o.invoiceNo || o.orderNo || '').trim().toUpperCase() === targetOrderNo);

            // Instant optimistic update
            if (newStatus === 'Rejected') {
                if (orderId) recentStatusUpdatesRef.current.set(orderId, { status: 'Rejected', isEdited: false, time: Date.now() });
                if (targetOrderNo) recentStatusUpdatesRef.current.set(targetOrderNo, { status: 'Rejected', isEdited: false, time: Date.now() });
                if (order.isEdited === true && (order.status || '').toLowerCase() !== 'requested') {
                    const nextOrder = { ...order, isEdited: false };
                    setAllSalesRecords(prev => (prev || []).map(o => isMatch(o) ? nextOrder : o));
                    setSales(prev => {
                        if (isEditRequestedOnly) return (prev || []).filter(o => !isMatch(o));
                        return (prev || []).map(o => isMatch(o) ? nextOrder : o);
                    });
                    queryClient.setQueryData(['sales'], (old = []) =>
                        Array.isArray(old) ? old.map(o => isMatch(o) ? nextOrder : o) : []
                    );
                } else {
                    setAllSalesRecords(prev => (prev || []).filter(o => !isMatch(o)));
                    setSales(prev => (prev || []).filter(o => !isMatch(o)));
                    queryClient.setQueryData(['sales'], (old = []) =>
                        Array.isArray(old) ? old.filter(o => !isMatch(o)) : []
                    );
                }
            } else {
                if (orderId) recentStatusUpdatesRef.current.set(orderId, { status: newStatus, isEdited: false, time: Date.now() });
                if (targetOrderNo) recentStatusUpdatesRef.current.set(targetOrderNo, { status: newStatus, isEdited: false, time: Date.now() });
                const payload = {
                    ...order,
                    status: newStatus,
                    isEdited: false,
                    acceptedBy: order.acceptedBy || actionBy,
                    acceptedByName: order.acceptedByName || actionBy,
                    acceptedByUsername: order.acceptedByUsername || actionUsername,
                    approvedBy: order.approvedBy || actionBy,
                    approvedByName: order.approvedByName || actionBy,
                    approvedByUsername: order.approvedByUsername || actionUsername,
                };
                setAllSalesRecords(prev => deduplicateOrders((prev || []).map(o => isMatch(o) ? payload : o)));
                setSales(prev => {
                    const list = (isRequestedOnly || isEditRequestedOnly)
                        ? (prev || []).filter(o => !isMatch(o))
                        : (prev || []).map(o => isMatch(o) ? payload : o);
                    return deduplicateOrders(list);
                });
                queryClient.setQueryData(['sales'], (old = []) =>
                    deduplicateOrders(Array.isArray(old) ? old.map(o => isMatch(o) ? payload : o) : [])
                );
            }
            if (refreshPendingIndicators) refreshPendingIndicators();

            if (newStatus === 'Rejected') {
                if (order.isEdited === true && (order.status || '').toLowerCase() !== 'requested') {
                    await axios.put(`${API_BASE_URL}/api/sales/${order._id}`, { ...order, isEdited: false });
                    if (addNotification) {
                        addNotification(`Edit request for ${order.invoiceNo || order.orderNo} rejected!`, 'info');
                    }
                } else {
                    await axios.delete(`${API_BASE_URL}/api/sales/${order._id}`);
                    if (addNotification) {
                        addNotification(`Order ${order.invoiceNo || order.orderNo} rejected and removed successfully!`, 'success');
                    }
                }
            } else {
                const payload = {
                    ...order,
                    status: newStatus,
                    isEdited: false,
                    ...((newStatus || '').toLowerCase() === 'accepted' ? {
                        acceptedBy: order.acceptedBy || actionBy,
                        acceptedByName: order.acceptedByName || actionBy,
                        acceptedByUsername: order.acceptedByUsername || actionUsername,
                        approvedBy: order.approvedBy || actionBy,
                        approvedByName: order.approvedByName || actionBy,
                        approvedByUsername: order.approvedByUsername || actionUsername,
                    } : {})
                };
                await axios.put(`${API_BASE_URL}/api/sales/${order._id}`, payload);
                if (addNotification) {
                    addNotification(`Order ${order.invoiceNo || order.orderNo} ${newStatus.toLowerCase()} successfully!`, 'success');
                }
            }
            window.dispatchEvent(new CustomEvent('erp_data_updated', {
                detail: { module: 'sales', type: newStatus.toLowerCase() }
            }));
            queryClient.invalidateQueries({ queryKey: ['customers'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
        } catch (err) {
            console.error(`Error updating order status to ${newStatus}:`, err);
            const msg = err.response?.data?.message || 'Failed to update order status';
            showAlertModal('Status Update Error', msg, 'danger');
        }
    };

    const handleBulkAccept = async () => {
        if (!selectedItems || selectedItems.size === 0) return;
        const targetOrders = (sales || []).filter(s => selectedItems.has(s._id));
        if (targetOrders.length === 0) return;

        const missingLcOrders = targetOrders.filter(o => isOrderMissingLc(o));
        if (missingLcOrders.length > 0) {
            const missingNos = missingLcOrders.map(o => o.orderNo || o.invoiceNo || 'Unknown').join(', ');
            showAlertModal('Cannot Bulk Accept', `Cannot accept order(s) [${missingNos}] because LC No is missing. Please edit and assign LC No first.`, 'danger');
            return;
        }

        const actionBy = currentUser ? (currentUser.name || currentUser.username || 'Administrator') : 'Administrator';
        const actionUsername = currentUser ? (currentUser.username || 'admin') : 'admin';
        const targetIds = new Set(targetOrders.map(o => String(o._id)));
        targetOrders.forEach(o => {
            const oId = String(o._id || o.id || '');
            const oInv = String(o.invoiceNo || o.orderNo || '').trim().toUpperCase();
            if (oId) recentStatusUpdatesRef.current.set(oId, { status: 'Accepted', isEdited: false, time: Date.now() });
            if (oInv) recentStatusUpdatesRef.current.set(oInv, { status: 'Accepted', isEdited: false, time: Date.now() });
        });

        // Optimistic update
        setAllSalesRecords(prev => (prev || []).map(o => targetIds.has(String(o._id)) ? { ...o, status: 'Accepted', isEdited: false, acceptedBy: actionBy, approvedBy: actionBy } : o));
        setSales(prev => {
            if (isRequestedOnly || isEditRequestedOnly) {
                return (prev || []).filter(o => !targetIds.has(String(o._id)));
            }
            return (prev || []).map(o => targetIds.has(String(o._id)) ? { ...o, status: 'Accepted', isEdited: false, acceptedBy: actionBy, approvedBy: actionBy } : o);
        });
        queryClient.setQueryData(['sales'], (old = []) =>
            Array.isArray(old) ? old.map(o => targetIds.has(String(o._id)) ? { ...o, status: 'Accepted', isEdited: false, acceptedBy: actionBy, approvedBy: actionBy } : o) : []
        );
        if (refreshPendingIndicators) refreshPendingIndicators();
        if (setSelectedItems) setSelectedItems(new Set());
        if (setIsSelectionMode) setIsSelectionMode(false);
        window.dispatchEvent(new CustomEvent('erp_data_updated', {
            detail: { module: 'sales', type: 'bulk_accept' }
        }));

        try {
            await Promise.all(
                targetOrders.map(async (order) => {
                    const payload = {
                        ...order,
                        status: 'Accepted',
                        isEdited: false,
                        acceptedBy: order.acceptedBy || actionBy,
                        acceptedByName: order.acceptedByName || actionBy,
                        acceptedByUsername: order.acceptedByUsername || actionUsername,
                        approvedBy: order.approvedBy || actionBy,
                        approvedByName: order.approvedByName || actionBy,
                        approvedByUsername: order.approvedByUsername || actionUsername,
                    };
                    return axios.put(`${API_BASE_URL}/api/sales/${order._id}`, payload);
                })
            );
            queryClient.invalidateQueries({ queryKey: ['customers'] });
            if (refreshPendingIndicators) refreshPendingIndicators();
        } catch (err) {
            console.error('Error bulk accepting orders:', err);
        }
    };

    const handleBulkReject = async () => {
        if (!selectedItems || selectedItems.size === 0) return;
        const targetOrders = (sales || []).filter(s => selectedItems.has(s._id));
        if (targetOrders.length === 0) return;
        const targetIds = new Set(targetOrders.map(o => o._id));
        targetOrders.forEach(o => {
            const oId = String(o._id || o.id || '');
            const oInv = String(o.invoiceNo || o.orderNo || '').trim().toUpperCase();
            if (oId) recentStatusUpdatesRef.current.set(oId, { status: 'Rejected', isEdited: false, time: Date.now() });
            if (oInv) recentStatusUpdatesRef.current.set(oInv, { status: 'Rejected', isEdited: false, time: Date.now() });
        });

        // Optimistic update
        setAllSalesRecords(prev => (prev || []).filter(o => !targetIds.has(o._id)));
        setSales(prev => (prev || []).filter(o => !targetIds.has(o._id)));
        queryClient.setQueryData(['sales'], (old = []) =>
            Array.isArray(old) ? old.filter(o => !targetIds.has(o._id)) : []
        );
        if (refreshPendingIndicators) refreshPendingIndicators();
        window.dispatchEvent(new CustomEvent('erp_data_updated', {
            detail: { module: 'sales', type: 'bulk_reject' }
        }));

        try {
            await Promise.all(
                targetOrders.map(async (order) => {
                    if (order.isEdited === true && (order.status || '').toLowerCase() !== 'requested') {
                        return axios.put(`${API_BASE_URL}/api/sales/${order._id}`, { ...order, isEdited: false });
                    } else {
                        return axios.delete(`${API_BASE_URL}/api/sales/${order._id}`);
                    }
                })
            );
            if (setSelectedItems) setSelectedItems(new Set());
            if (setIsSelectionMode) setIsSelectionMode(false);
            queryClient.invalidateQueries({ queryKey: ['sales'] });
            queryClient.invalidateQueries({ queryKey: ['customers'] });
            fetchOrders();
            if (refreshPendingIndicators) refreshPendingIndicators();
        } catch (err) {
            console.error('Error bulk rejecting orders:', err);
        }
    };

    const handleDeleteOrder = (sale) => {
        if (onDeleteConfirm) {
            onDeleteConfirm({
                type: 'sales',
                id: sale._id,
                isBulk: false,
                extraData: { invoiceNo: sale.invoiceNo || sale.orderNo }
            });
        }
    };

    // Nested Item Updates (2-way vice-versa calculation between Bag/Pkt & Qty kg)
    const updateBrandEntry = (pIdx, bIdx, field, value) => {
        const updatedItems = [...formData.items];
        const item = { ...updatedItems[pIdx] };
        const brand = { ...item.brandEntries[bIdx], [field]: value };

        const pktSize = parseFloat(field === 'packetSize' ? value : brand.packetSize) || 30;

        if (field === 'packet') {
            const pkt = parseFloat(value) || 0;
            if (pktSize > 0 && value !== '') {
                const calcQty = (pkt * pktSize);
                brand.quantity = Number.isInteger(calcQty) ? calcQty.toString() : calcQty.toFixed(2);
            } else if (value === '') {
                brand.quantity = '';
            }
        } else if (field === 'quantity') {
            const qty = parseFloat(value) || 0;
            if (pktSize > 0 && value !== '') {
                const calcPkt = (qty / pktSize);
                brand.packet = Number.isInteger(calcPkt) ? calcPkt.toString() : calcPkt.toFixed(2);
            } else if (value === '') {
                brand.packet = '';
            }
        } else if (field === 'packetSize') {
            if (pktSize > 0) {
                const qty = parseFloat(brand.quantity);
                const pkt = parseFloat(brand.packet);
                if (!isNaN(qty) && qty > 0) {
                    const calcPkt = (qty / pktSize);
                    brand.packet = Number.isInteger(calcPkt) ? calcPkt.toString() : calcPkt.toFixed(2);
                } else if (!isNaN(pkt) && pkt > 0) {
                    const calcQty = (pkt * pktSize);
                    brand.quantity = Number.isInteger(calcQty) ? calcQty.toString() : calcQty.toFixed(2);
                }
            }
        }

        const qty = parseFloat(brand.quantity) || 0;
        const bag = parseFloat(brand.packet) || 0;
        const rate = parseFloat(field === 'rate' ? value : brand.rate) || 0;
        const uom = item.uom || 'QTY';

        if (uom === 'BAG') {
            brand.amount = (bag * rate).toFixed(2);
        } else {
            brand.amount = (qty * rate).toFixed(2);
        }

        updatedItems[pIdx].brandEntries[bIdx] = brand;
        setFormData({ ...formData, items: updatedItems });
    };

    const addProductItem = () => {
        setFormData({
            ...formData,
            items: [
                ...formData.items,
                {
                    productName: '',
                    uom: 'QTY',
                    brandEntries: [{ brand: '', packetSize: '30', packet: '', quantity: '', rate: '', amount: '' }]
                }
            ]
        });
    };

    const removeProductItem = (pIdx) => {
        if (formData.items.length <= 1) return;
        setFormData({
            ...formData,
            items: formData.items.filter((_, idx) => idx !== pIdx)
        });
    };

    const addBrandEntry = (pIdx) => {
        const updated = [...formData.items];
        updated[pIdx].brandEntries.push({ brand: '', warehouseName: '', packetSize: '30', packet: '', quantity: '', rate: '', amount: '' });
        setFormData({ ...formData, items: updated });
    };

    const removeBrandEntry = (pIdx, bIdx) => {
        const updated = [...formData.items];
        if (updated[pIdx].brandEntries.length <= 1) return;
        updated[pIdx].brandEntries = updated[pIdx].brandEntries.filter((_, idx) => idx !== bIdx);
        setFormData({ ...formData, items: updated });
    };

    const toggleRowCollapse = (id) => {
        setCollapsedRows(prev =>
            prev.includes(id) ? prev.filter(rowId => rowId !== id) : [...prev, id]
        );
    };

    // High-performance pre-indexed maps for instantaneous order fulfillment calculations
    const salesByOrderRefMap = useMemo(() => {
        const map = new Map();
        (allSalesRecords || []).forEach(s => {
            const sType = (s.saleType || '').toLowerCase();
            const sStatus = (s.status || '').toLowerCase();
            const isOrder = sType === 'order' || (s.invoiceNo || '').toUpperCase().startsWith('ORD') || s.isOrderEntry === true;
            if (isOrder || sStatus === 'rejected' || sStatus === 'cancelled') return;

            const sRefs = [s.orderNo, s.orderId, s.orderRef].filter(Boolean);
            sRefs.forEach(r => {
                const key = r.toString().trim().toUpperCase();
                if (key) {
                    let list = map.get(key);
                    if (!list) {
                        list = [];
                        map.set(key, list);
                    }
                    list.push(s);
                }
            });
        });
        return map;
    }, [allSalesRecords]);

    const returnsByRefMap = useMemo(() => {
        const map = new Map();
        (returnsList || []).forEach(r => {
            const rStatus = (r.status || '').toLowerCase();
            if (rStatus === 'cancelled' || rStatus === 'rejected') return;
            const inv = (r.invoiceNo || '').trim().toUpperCase();
            if (inv) {
                let list = map.get(inv);
                if (!list) {
                    list = [];
                    map.set(inv, list);
                }
                list.push(r);
            }
            const rOrdNo = (r.orderNo || r.orderRef || '').trim().toUpperCase();
            if (rOrdNo && rOrdNo !== inv) {
                let list = map.get(rOrdNo);
                if (!list) {
                    list = [];
                    map.set(rOrdNo, list);
                }
                list.push(r);
            }
        });
        return map;
    }, [returnsList]);

    // Helper function to calculate exact fulfillment and remaining quantities for each line of an order
    const computeOrderFulfillment = (order, salesHistory = allSalesRecords, returns = returnsList) => {
        if (!order) {
            return {
                deliveryMap: {},
                totalOrderedQty: 0,
                totalDeliveredQty: 0,
                totalOrderedBag: 0,
                totalDeliveredBag: 0,
                totalReturnedQty: 0,
                statusText: 'Accepted',
                statusBadgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/60'
            };
        }

        const invRef = (order.invoiceNo || '').trim().toUpperCase();
        const ordNoRef = (order.orderNo || '').trim().toUpperCase();
        const ordIdRef = order._id ? order._id.toString().trim().toUpperCase() : '';
        const validRefs = [invRef, ordNoRef, ordIdRef].filter(Boolean);

        const ordCustId = (order.customerId || '').toString().trim();
        const ordCompName = (order.companyName || '').trim().toLowerCase();
        const ordCustName = (order.customerName || '').trim().toLowerCase();

        // Set of product names in this order
        const orderProductNames = new Set((order.items || []).map(i => (i.productName || i.product || '').trim().toLowerCase()).filter(Boolean));

        // Gather candidate sales using index map if salesHistory is allSalesRecords
        const candidateSales = (salesHistory === allSalesRecords)
            ? (() => {
                const candidates = [];
                const seenIds = new Set();
                validRefs.forEach(ref => {
                    const list = salesByOrderRefMap.get(ref);
                    if (list) {
                        list.forEach(s => {
                            const id = s._id || s.invoiceNo;
                            if (id && !seenIds.has(id)) {
                                seenIds.add(id);
                                candidates.push(s);
                            }
                        });
                    }
                });
                return candidates;
            })()
            : (salesHistory || []);

        // Find all fulfilling sales
        const fulfillingSales = candidateSales.filter(s => {
            const sType = (s.saleType || '').toLowerCase();
            const sStatus = (s.status || '').toLowerCase();
            const isOrder = sType === 'order' || (s.invoiceNo || '').toUpperCase().startsWith('ORD') || s.isOrderEntry === true;
            if (isOrder || sStatus === 'rejected' || sStatus === 'cancelled') return false;

            const sRefs = [s.orderNo, s.orderId, s.orderRef].filter(Boolean).map(r => r.toString().trim().toUpperCase());
            const matchesRef = sRefs.some(r => validRefs.includes(r));
            if (!matchesRef) return false;

            // Customer match check (if available)
            const sCustId = (s.customerId || '').toString().trim();
            const sCompName = (s.companyName || '').trim().toLowerCase();
            const sCustName = (s.customerName || '').trim().toLowerCase();

            const customerMatches = (!ordCustId && !ordCompName && !ordCustName) ||
                (ordCustId && sCustId && ordCustId === sCustId) ||
                (ordCompName && sCompName && (ordCompName === sCompName || ordCompName.includes(sCompName) || sCompName.includes(ordCompName))) ||
                (ordCustName && sCustName && (ordCustName === sCustName || ordCustName.includes(sCustName) || sCustName.includes(ordCustName))) ||
                (ordCompName && sCustName && (ordCompName === sCustName || ordCompName.includes(sCustName) || sCustName.includes(ordCompName))) ||
                (ordCustName && sCompName && (ordCustName === sCompName || ordCustName.includes(sCompName) || sCompName.includes(ordCustName)));

            // Sale must either match customer OR contain at least one ordered product
            const hasOrderedProduct = (s.items || []).some(si => {
                const pName = (si.productName || si.product || '').trim().toLowerCase();
                return orderProductNames.has(pName);
            });

            return customerMatches && hasOrderedProduct;
        });

        const fulfillingInvoices = fulfillingSales.map(s => (s.invoiceNo || '').trim().toUpperCase()).filter(Boolean);

        // Gather all delivered lines matching products in this order
        const deliveredLines = [];
        fulfillingSales.forEach(s => {
            (s.items || []).forEach(si => {
                const pName = (si.productName || si.product || '').trim().toLowerCase();
                if (!orderProductNames.has(pName)) return;

                const brandEntries = (si.brandEntries && si.brandEntries.length > 0)
                    ? si.brandEntries
                    : [{ brand: si.brand || si.brandName || '', quantity: si.quantity, bag: si.bag, packet: si.packet, packetSize: si.packetSize, warehouseName: si.warehouseName || si.warehouse }];

                brandEntries.forEach(be => {
                    const bName = (be.brand || be.brandName || '').trim().toLowerCase();
                    const wName = (be.warehouseName || be.warehouse || '').trim().toLowerCase();
                    const lcNo = ((be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : (si.lcNo || s.lcNo || '')).toString().trim();
                    const pktSize = parseFloat(be.packetSize) || parseFloat(si.packetSize) || 30;
                    const dQty = parseFloat(be.quantity || be.qty || 0);
                    const dBag = parseFloat(be.bag || be.packet || 0);
                    const qty = dQty > 0 ? dQty : (dBag * pktSize);
                    const bag = dBag > 0 ? dBag : (pktSize > 0 ? qty / pktSize : 0);

                    if (qty > 0 || bag > 0) {
                        deliveredLines.push({
                            pName,
                            bName,
                            wName,
                            lcNo,
                            qty,
                            bag,
                            pktSize,
                            consumedQty: 0,
                            consumedBag: 0
                        });
                    }
                });
            });
        });

        // Structure the result to match order items & brandEntries
        const deliveryMap = {};
        let totalOrderedQty = 0;
        let totalOrderedBag = 0;
        let totalDeliveredQty = 0;
        let totalDeliveredBag = 0;

        const orderEntries = [];
        (order.items || []).forEach((item, itemIdx) => {
            const pName = (item.productName || item.product || '').trim().toLowerCase();
            (item.brandEntries || []).forEach((b, entryIdx) => {
                const bName = (b.brandName || b.brand || '').trim().toLowerCase();
                const wName = (b.warehouseName || b.warehouse || '').trim().toLowerCase();
                const lcNo = ((b.lcNo !== undefined && b.lcNo !== null) ? b.lcNo : (item.lcNo || order.lcNo || '')).toString().trim();
                const pktSize = parseFloat(b.packetSize) || parseFloat(item.packetSize) || 30;
                const orderedQty = parseFloat(b.quantity || b.qty || 0) || (parseFloat(b.bag || b.packet || 0) * pktSize);
                const orderedBag = parseFloat(b.bag || b.packet || 0) || (pktSize > 0 ? orderedQty / pktSize : 0);

                totalOrderedQty += orderedQty;
                totalOrderedBag += orderedBag;

                orderEntries.push({
                    key: `${itemIdx}_${entryIdx}`,
                    itemIdx,
                    entryIdx,
                    pName,
                    bName,
                    wName,
                    lcNo,
                    pktSize,
                    orderedQty,
                    orderedBag,
                    allocatedQty: 0,
                    allocatedBag: 0
                });
            });
        });

        // Pass 0: Match by (product, brand, LC, warehouse) first so deliveries go to their exact LC
        orderEntries.forEach(entry => {
            if (isPlaceholderLc(entry.lcNo)) return;
            const neededQty = entry.orderedQty - entry.allocatedQty;
            if (neededQty <= 0) return;

            deliveredLines.forEach(d => {
                if (isPlaceholderLc(d.lcNo)) return;
                const lcMatched = isLcMatch(d.lcNo, entry.lcNo) || isLcMatch(entry.lcNo, d.lcNo);
                if (lcMatched && d.pName === entry.pName && d.bName === entry.bName && (d.wName === entry.wName || !d.wName || !entry.wName)) {
                    const availQty = d.qty - d.consumedQty;
                    if (availQty > 0) {
                        const takeQty = Math.min(availQty, entry.orderedQty - entry.allocatedQty);
                        entry.allocatedQty += takeQty;
                        d.consumedQty += takeQty;

                        const availBag = d.bag - d.consumedBag;
                        const takeBag = Math.min(availBag, entry.orderedBag - entry.allocatedBag);
                        entry.allocatedBag += takeBag;
                        d.consumedBag += takeBag;
                    }
                }
            });
        });

        // Pass 0b: Match by (product, brand, LC) regardless of warehouse
        orderEntries.forEach(entry => {
            if (isPlaceholderLc(entry.lcNo)) return;
            const neededQty = entry.orderedQty - entry.allocatedQty;
            if (neededQty <= 0) return;

            deliveredLines.forEach(d => {
                if (isPlaceholderLc(d.lcNo)) return;
                const lcMatched = isLcMatch(d.lcNo, entry.lcNo) || isLcMatch(entry.lcNo, d.lcNo);
                if (lcMatched && d.pName === entry.pName && d.bName === entry.bName) {
                    const availQty = d.qty - d.consumedQty;
                    if (availQty > 0) {
                        const takeQty = Math.min(availQty, entry.orderedQty - entry.allocatedQty);
                        entry.allocatedQty += takeQty;
                        d.consumedQty += takeQty;

                        const availBag = d.bag - d.consumedBag;
                        const takeBag = Math.min(availBag, entry.orderedBag - entry.allocatedBag);
                        entry.allocatedBag += takeBag;
                        d.consumedBag += takeBag;
                    }
                }
            });
        });

        // Pass 1: Match by (product, brand, warehouse)
        orderEntries.forEach(entry => {
            const neededQty = entry.orderedQty - entry.allocatedQty;
            if (neededQty <= 0) return;

            deliveredLines.forEach(d => {
                if (d.pName === entry.pName && d.bName === entry.bName && (d.wName === entry.wName || !d.wName || !entry.wName)) {
                    const availQty = d.qty - d.consumedQty;
                    if (availQty > 0) {
                        const takeQty = Math.min(availQty, entry.orderedQty - entry.allocatedQty);
                        entry.allocatedQty += takeQty;
                        d.consumedQty += takeQty;

                        const availBag = d.bag - d.consumedBag;
                        const takeBag = Math.min(availBag, entry.orderedBag - entry.allocatedBag);
                        entry.allocatedBag += takeBag;
                        d.consumedBag += takeBag;
                    }
                }
            });
        });

        // Pass 2: Match by (product, brand) if warehouse differed or was unassigned
        orderEntries.forEach(entry => {
            const neededQty = entry.orderedQty - entry.allocatedQty;
            if (neededQty <= 0) return;

            deliveredLines.forEach(d => {
                if (d.pName === entry.pName && d.bName === entry.bName) {
                    const availQty = d.qty - d.consumedQty;
                    if (availQty > 0) {
                        const takeQty = Math.min(availQty, entry.orderedQty - entry.allocatedQty);
                        entry.allocatedQty += takeQty;
                        d.consumedQty += takeQty;

                        const availBag = d.bag - d.consumedBag;
                        const takeBag = Math.min(availBag, entry.orderedBag - entry.allocatedBag);
                        entry.allocatedBag += takeBag;
                        d.consumedBag += takeBag;
                    }
                }
            });
        });

        // Pass 3: Leftover delivered qty for (product, brand) assigned to the last matching order entry
        deliveredLines.forEach(d => {
            const availQty = d.qty - d.consumedQty;
            if (availQty > 0) {
                const matchingEntries = orderEntries.filter(e => e.pName === d.pName && e.bName === d.bName);
                if (matchingEntries.length > 0) {
                    const lastEntry = matchingEntries[matchingEntries.length - 1];
                    lastEntry.allocatedQty += availQty;
                    d.consumedQty += availQty;

                    const availBag = d.bag - d.consumedBag;
                    lastEntry.allocatedBag += availBag;
                    d.consumedBag += availBag;
                }
            }
        });

        // Build the result map
        orderEntries.forEach(entry => {
            const remainQty = Math.max(0, entry.orderedQty - entry.allocatedQty);
            const remainBag = Math.max(0, entry.orderedBag - entry.allocatedBag);

            totalDeliveredQty += entry.allocatedQty;
            totalDeliveredBag += entry.allocatedBag;

            deliveryMap[entry.key] = {
                deliveredQty: entry.allocatedQty,
                deliveredBag: entry.allocatedBag,
                remainQty,
                remainBag,
                orderedQty: entry.orderedQty,
                orderedBag: entry.orderedBag
            };
        });

        // Calculate returns matching this order or any of its fulfilling deliveries using index map
        const matchingReturns = (returns === returnsList)
            ? (() => {
                const list = [];
                const seenReturnIds = new Set();
                const allQueryRefs = [...validRefs, ...fulfillingInvoices];
                allQueryRefs.forEach(qRef => {
                    const retList = returnsByRefMap.get(qRef);
                    if (retList) {
                        retList.forEach(r => {
                            const rId = r._id || `${r.invoiceNo}_${r.quantity}`;
                            if (!seenReturnIds.has(rId)) {
                                seenReturnIds.add(rId);
                                list.push(r);
                            }
                        });
                    }
                });
                return list;
            })()
            : (returns || []).filter(r => {
                const rStatus = (r.status || '').toLowerCase();
                if (rStatus === 'cancelled' || rStatus === 'rejected') return false;
                const rInv = (r.invoiceNo || '').trim().toUpperCase();
                if (rInv && (validRefs.includes(rInv) || fulfillingInvoices.includes(rInv))) return true;
                const rOrdNo = (r.orderNo || r.orderRef || '').trim().toUpperCase();
                if (rOrdNo && validRefs.includes(rOrdNo)) return true;
                return false;
            });

        let returnsTableQty = 0;
        matchingReturns.forEach(r => {
            returnsTableQty += parseFloat(r.quantity || 0);
        });

        let salesReturnedQty = 0;
        fulfillingSales.forEach(s => {
            (s.items || []).forEach(si => {
                if (si.brandEntries && si.brandEntries.length > 0) {
                    si.brandEntries.forEach(be => {
                        salesReturnedQty += parseFloat(be.returnQty || 0);
                    });
                } else {
                    salesReturnedQty += parseFloat(si.returnQty || 0);
                }
            });
        });

        let orderReturnedQty = 0;
        (order.items || []).forEach(si => {
            if (si.brandEntries && si.brandEntries.length > 0) {
                si.brandEntries.forEach(be => {
                    orderReturnedQty += parseFloat(be.returnQty || 0);
                });
            } else {
                orderReturnedQty += parseFloat(si.returnQty || 0);
            }
        });

        const totalReturnedQty = Math.max(returnsTableQty, salesReturnedQty, orderReturnedQty);

        let statusText = 'Accepted';
        let statusBadgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200/60';

        const st = (order.status || '').toLowerCase();
        const isRequested = st === 'requested';
        const isEditRequested = order.isEdited === true && !isRequested;
        const isExplicitReturn = st === 'return' || st === 'returned';

        if (isEditRequested) {
            statusText = 'Edit Requested';
            statusBadgeClass = 'bg-amber-50 text-amber-700 border-amber-200/60';
        } else if (isRequested) {
            statusText = 'Requested';
            statusBadgeClass = 'bg-amber-50 text-amber-700 border-amber-200/60';
        } else if (isExplicitReturn || (totalReturnedQty > 0 && (totalReturnedQty >= totalOrderedQty - 0.1 || (totalDeliveredQty > 0 && totalReturnedQty >= totalDeliveredQty - 0.1)))) {
            statusText = 'Return';
            statusBadgeClass = 'bg-rose-50 text-rose-700 border-rose-200/60';
        } else if (totalReturnedQty > 0) {
            statusText = 'Partial Return';
            statusBadgeClass = 'bg-rose-50 text-rose-700 border-rose-200/60';
        } else if (totalDeliveredQty > totalOrderedQty + 0.1) {
            statusText = 'Over Delivered';
            statusBadgeClass = 'bg-purple-50 text-purple-700 border-purple-200/60';
        } else if (totalDeliveredQty >= totalOrderedQty - 0.1 && totalOrderedQty > 0) {
            statusText = 'Completed';
            statusBadgeClass = 'bg-blue-50 text-blue-700 border-blue-200/60';
        } else if (totalDeliveredQty > 0) {
            statusText = 'Not Completed';
            statusBadgeClass = 'bg-amber-50 text-amber-700 border-amber-200/60';
        } else {
            statusText = 'Accepted';
            statusBadgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200/60';
        }

        return {
            deliveryMap,
            totalOrderedQty,
            totalOrderedBag,
            totalDeliveredQty,
            totalDeliveredBag,
            totalReturnedQty,
            statusText,
            statusBadgeClass
        };
    };

    // Filter Logic matching Order records only
    const getFilteredData = useMemo(() => {
        const isSearching = Boolean(searchQuery && searchQuery.trim());
        const q = isSearching ? searchQuery.toLowerCase().trim() : '';

        let result = sales.filter(sale => {
            const sType = (sale.saleType || '').toLowerCase();
            const inv = (sale.invoiceNo || '').toLowerCase();
            const ordNo = (sale.orderNo || '').toLowerCase();
            const isOrder = sType === 'order' || inv.startsWith('ord') || ordNo.startsWith('ord') || sale.isOrderEntry === true;
            if (!isOrder) return false;

            const statusLower = (sale.status || '').toLowerCase();
            if (statusLower === 'rejected') return false;

            // Search Query Filter (when searching, date range and status filters are bypassed)
            if (isSearching) {
                const searchTokens = q.split(/\s+/).filter(Boolean);
                if (searchTokens.length > 0) {
                    const cust = (sale.companyName || '').toLowerCase();
                    const custName = (sale.customerName || '').toLowerCase();
                    const remarks = (sale.remarks || '').toLowerCase();

                    const itemsText = (sale.items || []).map(item => {
                        const pName = item.productName || item.product || item.name || '';
                        const itemBrand = item.brand || item.brandName || '';
                        const itemWh = item.warehouseName || item.whName || item.warehouse || '';
                        const brandEntriesText = (item.brandEntries || []).map(e => `${e.brand || ''} ${e.brandName || ''} ${e.warehouseName || ''} ${e.whName || ''} ${e.lcNo || ''}`).join(' ');
                        return `${pName} ${itemBrand} ${itemWh} ${brandEntriesText}`;
                    }).join(' ').toLowerCase();

                    const entry = (sale.entryByName || sale.entryBy || sale.requestedBy || sale.createdBy || sale.createdByName || sale.userName || sale.user || '').toLowerCase();
                    const entryFirst = (getEntryByFirstName(sale) || '').toLowerCase();
                    const approved = (sale.approvedByName || sale.approvedBy || sale.acceptedByName || sale.acceptedBy || '').toLowerCase();
                    const smApproved = (sale.smApprovedByName || sale.smApprovedBy || '').toLowerCase();
                    const edited = (sale.editedByName || sale.editedBy || '').toLowerCase();
                    const editedFirst = (getEditedByFirstName(sale) || '').toLowerCase();
                    const fulfillment = computeOrderFulfillment(sale, allSalesRecords, returnsList);
                    const orderStatus = (fulfillment.statusText || '').toLowerCase();

                    const combinedText = `${inv} ${ordNo} ${cust} ${custName} ${remarks} ${itemsText} ${entry} ${entryFirst} ${approved} ${smApproved} ${edited} ${editedFirst} ${orderStatus}`;

                    const matchesAllTokens = searchTokens.every(t => combinedText.includes(t));
                    if (!matchesAllTokens) return false;

                    // When search matches, display it regardless of status or date range
                    return true;
                }
            }

            // Status Filter (applied when NOT searching)
            const isReq = statusLower === 'requested';
            const isEditReq = sale.isEdited === true && !isReq;

            // Requested & Edit Request queues ALWAYS take priority
            if (isRequestedOnly) {
                if (!isReq) return false;
            } else if (isEditRequestedOnly) {
                if (!isEditReq) return false;
            } else {
                if (isReq || isEditReq) return false;
            }

            // Normal order status filter (Accepted, Not Completed, Completed, Return) only applies in normal view
            if (!isRequestedOnly && !isEditRequestedOnly) {
                const currentStatusList = Array.isArray(saleFilters.status)
                    ? saleFilters.status
                    : (saleFilters.status ? [saleFilters.status] : ['all']);

                if (!currentStatusList.includes('all')) {
                    const fulfillment = computeOrderFulfillment(sale, allSalesRecords, returnsList);
                    const actualStatus = (fulfillment.statusText || '').toLowerCase();
                    const lowerSelected = currentStatusList.map(s => String(s).trim().toLowerCase());

                    const matchesStatus = lowerSelected.some(sel => {
                        if (sel === 'return') {
                            return actualStatus === 'return' || actualStatus === 'partial return';
                        }
                        return actualStatus === sel;
                    });

                    if (!matchesStatus) return false;
                }
            }

            // Quick Date Range Filter
            if (saleFilters.quickRange && saleFilters.quickRange !== 'all' && saleFilters.quickRange !== 'custom') {
                const parseLocalDate = (dVal) => {
                    if (!dVal) return null;
                    if (dVal instanceof Date) return isNaN(dVal.getTime()) ? null : dVal;
                    const str = String(dVal).trim();
                    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
                        const [y, m, d] = str.split('T')[0].split('-').map(Number);
                        return new Date(y, m - 1, d);
                    }
                    const d = new Date(str);
                    return isNaN(d.getTime()) ? null : d;
                };

                const targetDate = parseLocalDate(sale.date) || parseLocalDate(sale.createdAt);
                if (!targetDate) return false;

                const now = new Date();
                if (saleFilters.quickRange === 'weekly') {
                    const dayOfWeek = now.getDay();
                    const diffToMonday = (dayOfWeek === 0 ? -6 : 1 - dayOfWeek);
                    const weekStart = new Date(now);
                    weekStart.setDate(now.getDate() + diffToMonday);
                    weekStart.setHours(0, 0, 0, 0);
                    const weekEnd = new Date(weekStart);
                    weekEnd.setDate(weekStart.getDate() + 6);
                    weekEnd.setHours(23, 59, 59, 999);

                    const rollingWeekStart = new Date(now);
                    rollingWeekStart.setDate(now.getDate() - 7);
                    rollingWeekStart.setHours(0, 0, 0, 0);

                    const matchesWeekly = (targetDate >= weekStart && targetDate <= weekEnd) || (targetDate >= rollingWeekStart && targetDate <= now);
                    if (!matchesWeekly) return false;
                } else if (saleFilters.quickRange === 'monthly') {
                    const month = parseInt(saleFilters.selectedMonth || (now.getMonth() + 1));
                    const year = parseInt(saleFilters.selectedYear || now.getFullYear());
                    if (targetDate.getMonth() + 1 !== month || targetDate.getFullYear() !== year) {
                        return false;
                    }
                } else if (saleFilters.quickRange === 'yearly') {
                    const year = parseInt(saleFilters.selectedYear || now.getFullYear());
                    if (targetDate.getFullYear() !== year) {
                        return false;
                    }
                }
            } else if (saleFilters.quickRange === 'custom') {
                const saleDate = (sale.date || '').split('T')[0];
                if (saleFilters.startDate && saleDate < saleFilters.startDate) return false;
                if (saleFilters.endDate && saleDate > saleFilters.endDate) return false;
            }

            // Field Filters
            if (saleFilters.companyName && (sale.companyName || sale.customerName || '').toLowerCase() !== saleFilters.companyName.toLowerCase()) return false;
            if (saleFilters.invoiceNo && (sale.invoiceNo || sale.orderNo || '').toLowerCase() !== saleFilters.invoiceNo.toLowerCase()) return false;
            if (saleFilters.productName) {
                const targetProd = saleFilters.productName.toLowerCase().trim();
                const hasProd = (sale.items || []).some(item => {
                    const pName = (item.productName || item.product || item.name || '').toLowerCase().trim();
                    return pName === targetProd || pName.includes(targetProd);
                });
                if (!hasProd) return false;
            }
            if (saleFilters.brand) {
                const targetBrand = saleFilters.brand.toLowerCase().trim();
                const hasBrand = (sale.items || []).some(item => {
                    const itemBrand = (item.brand || item.brandName || '').toLowerCase().trim();
                    const entryBrand = (item.brandEntries || []).some(e => (e.brand || e.brandName || '').toLowerCase().trim() === targetBrand || (e.brand || e.brandName || '').toLowerCase().trim().includes(targetBrand));
                    return itemBrand === targetBrand || itemBrand.includes(targetBrand) || entryBrand;
                });
                if (!hasBrand) return false;
            }

            return true;
        });

        // Sorting
        return result.sort((a, b) => {
            let aVal = a[sortConfig.key];
            let bVal = b[sortConfig.key];

            if (sortConfig.key === 'totalAmount') {
                aVal = calculateOrderTotal(a.items);
                bVal = calculateOrderTotal(b.items);
            } else if (sortConfig.key === 'status') {
                aVal = computeOrderFulfillment(a, allSalesRecords, returnsList).statusText;
                bVal = computeOrderFulfillment(b, allSalesRecords, returnsList).statusText;
            } else if (sortConfig.key === 'companyName' || sortConfig.key === 'customerName') {
                aVal = (a.companyName || a.customerName || '').toLowerCase();
                bVal = (b.companyName || b.customerName || '').toLowerCase();
            } else if (sortConfig.key === 'invoiceNo') {
                aVal = (a.invoiceNo || a.orderNo || '').toLowerCase();
                bVal = (b.invoiceNo || b.orderNo || '').toLowerCase();
            } else if (sortConfig.key === 'lcNo') {
                const getOrderLc = (order) => {
                    for (const item of (order.items || [])) {
                        for (const be of (item.brandEntries || [])) {
                            if (be.lcNo) return be.lcNo.toLowerCase();
                        }
                        if (item.lcNo) return item.lcNo.toLowerCase();
                    }
                    return (order.lcNo || '').toLowerCase();
                };
                aVal = getOrderLc(a);
                bVal = getOrderLc(b);
            }

            if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
            if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });
    }, [sales, allSalesRecords, returnsList, isRequestedOnly, isEditRequestedOnly, saleFilters, searchQuery, sortConfig]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, saleFilters, isRequestedOnly, isEditRequestedOnly]);

    const paginatedOrders = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return getFilteredData.slice(start, start + pageSize);
    }, [getFilteredData, currentPage, pageSize]);

    // Jump to exact page & scroll visible highlighted entry into view
    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const matcher = (o) =>
            String(o._id) === cleanH ||
            (o.invoiceNo && String(o.invoiceNo).toLowerCase().trim() === cleanH) ||
            (o.orderNo && String(o.orderNo).toLowerCase().trim() === cleanH);

        const targetPage = computePageForMatch(getFilteredData, matcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) {
                setCurrentPage(targetPage);
            }
        } else if (sales.some(matcher)) {
            if (searchQuery) setSearchQuery('');
            setSaleFilters(prev => {
                const statusArr = Array.isArray(prev.status) ? prev.status : [prev.status];
                const hasActive =
                    !statusArr.includes('all') ||
                    (prev.quickRange && prev.quickRange !== 'all') ||
                    prev.startDate || prev.endDate ||
                    prev.companyName || prev.invoiceNo ||
                    prev.port || prev.productName ||
                    prev.brand || prev.indCnf || prev.bdCnf;
                if (!hasActive) return prev;
                return {
                    ...prev,
                    status: ['all'],
                    quickRange: 'all',
                    startDate: '',
                    endDate: '',
                    companyName: '',
                    invoiceNo: '',
                    port: '',
                    productName: '',
                    brand: '',
                    indCnf: '',
                    bdCnf: ''
                };
            });
        }

        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, getFilteredData, pageSize]);

    // Counters for Toggle Pills
    const requestedCount = useMemo(() => {
        return sales.filter(s => {
            const sType = (s.saleType || '').toLowerCase();
            const inv = (s.invoiceNo || s.orderNo || '').toUpperCase();
            const isOrder = sType === 'order' || inv.startsWith('ORD');
            return isOrder && (s.status || '').toLowerCase() === 'requested';
        }).length;
    }, [sales]);

    const editRequestedCount = useMemo(() => {
        return sales.filter(s => {
            const sType = (s.saleType || '').toLowerCase();
            const inv = (s.invoiceNo || s.orderNo || '').toUpperCase();
            const isOrder = sType === 'order' || inv.startsWith('ORD');
            return isOrder && s.isEdited === true && (s.status || '').toLowerCase() !== 'requested';
        }).length;
    }, [sales]);

    // Metric Summary Statistics matching General Sale
    const stats = useMemo(() => {
        const filtered = getFilteredData;
        let totalVal = 0;
        let totalDisc = 0;
        let totalPaid = 0;
        let totalDue = 0;
        let totalQty = 0;
        let totalPkt = 0;

        filtered.forEach(sale => {
            const saleAmt = parseFloat(sale.totalAmount) || calculateOrderTotal(sale.items);
            const disc = parseFloat(sale.discount) || 0;
            const paid = parseFloat(sale.paidAmount) || 0;
            const due = !isNaN(parseFloat(sale.dueAmount)) ? parseFloat(sale.dueAmount) : Math.max(0, saleAmt - paid);

            totalVal += saleAmt;
            totalDisc += disc;
            totalPaid += paid;
            totalDue += due;

            (sale.items || []).forEach(item => {
                const { totalQty: q, totalPkt: p } = calculateItemTotals(item.brandEntries);
                totalQty += q;
                totalPkt += p;
            });
        });

        return {
            totalOrders: filtered.length,
            totalSales: totalVal,
            totalDiscount: totalDisc,
            totalPaid: totalPaid,
            totalDue: totalDue,
            totalQty: totalQty,
            totalPkt: totalPkt
        };
    }, [getFilteredData]);

    const activeFilterCount = useMemo(() => {
        return Object.entries(saleFilters).filter(([key, val]) => {
            if (key === 'status') {
                const currentStatuses = Array.isArray(val) ? val : (val ? [val] : ['all']);
                return !(currentStatuses.length === 1 && currentStatuses[0] === 'all');
            }
            if (key === 'quickRange') return val !== 'all' && val !== '';
            if (key === 'selectedMonth' || key === 'selectedYear') return false;
            return val !== '';
        }).length;
    }, [saleFilters]);

    const hasActiveFilters = activeFilterCount > 0;

    return (
        <div className="sale-management-container">
            {/* Module Header */}
            <div className="sale-mgmt-header">
                <div className="w-full md:w-auto">
                    <h2 className="sale-mgmt-title">Order Management</h2>
                </div>

                {!showForm && (
                    <div className="flex-1 w-full max-w-none md:max-w-md mx-auto flex flex-col items-center gap-2">
                        <div className="sale-mgmt-search-container group w-full relative">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                autoComplete="off"
                                type="text"
                                placeholder="Search order no, customer, product, brand, warehouse..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="sale-mgmt-search-input"
                            />
                        </div>

                        {/* Order Request Toggle Pills */}
                        <div className="flex items-center gap-2">
                            {canViewOrderRequest && (
                                <button
                                    onClick={() => {
                                        setIsRequestedOnly(!isRequestedOnly);
                                        setIsEditRequestedOnly(false);
                                    }}
                                    className={`relative px-4 py-1.5 rounded-full text-xs font-bold transition-all border ${isRequestedOnly ? 'bg-red-600 border-red-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:border-red-300 hover:text-red-600'}`}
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
                )}

                {!showForm && (
                    <div className="w-full md:w-auto flex flex-row items-center justify-between md:justify-end gap-2 z-50">
                        {/* Filter Button */}
                        <div className="relative flex-1 md:flex-none">
                            <button
                                ref={saleFilterButtonRef}
                                onClick={() => setShowSaleFilterPanel(prev => !prev)}
                                className={`flex-1 md:flex-none w-full md:w-auto flex justify-center items-center gap-1.5 md:gap-2 px-3 md:px-4 py-2 rounded-xl transition-all border ${showSaleFilterPanel || hasActiveFilters ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300'} h-[42px] font-semibold text-xs md:text-sm whitespace-nowrap`}
                            >
                                <FunnelIcon className={`w-4 h-4 ${showSaleFilterPanel || hasActiveFilters ? 'text-white' : 'text-gray-400'}`} />
                                <span>Filter</span>
                                {hasActiveFilters && (
                                    <span className="flex items-center justify-center w-5 h-5 text-[11px] font-bold rounded-full bg-white text-blue-600 ml-0.5 shadow-sm">
                                        {activeFilterCount}
                                    </span>
                                )}
                            </button>

                            {/* Advance Filter Dropdown */}
                            {showSaleFilterPanel && (
                                <>
                                    <div
                                        className="md:hidden fixed inset-0 bg-black/20 backdrop-blur-2xl z-[55]"
                                        onClick={() => setShowSaleFilterPanel(false)}
                                    />
                                    <div ref={saleFilterRef} className={`fixed inset-x-4 top-20 md:absolute md:inset-auto md:right-0 md:mt-3 w-auto md:w-[450px] bg-white/95 backdrop-blur-2xl border border-gray-100 rounded-2xl shadow-2xl z-[60] p-4 md:p-6 animate-in fade-in zoom-in duration-200 ${activeFilterDropdown ? 'overflow-visible' : 'max-h-[85vh] overflow-y-auto custom-scrollbar'}`}>
                                        {/* Filter Header */}
                                        <div className="flex items-center justify-between mb-5 pb-2 border-b border-gray-100">
                                            <h4 className="font-extrabold text-gray-900 text-lg">Advance Filter</h4>
                                            <button
                                                onMouseDown={(e) => {
                                                    e.preventDefault();
                                                    localStorage.setItem('order_status_filter_default', JSON.stringify(['all']));
                                                    localStorage.setItem('order_quick_range_default', 'all');
                                                    setSaleFilters({ status: ['all'], quickRange: 'all', selectedMonth: new Date().getMonth() + 1, selectedYear: new Date().getFullYear(), startDate: '', endDate: '', companyName: '', invoiceNo: '', port: '', productName: '', brand: '', indCnf: '', bdCnf: '' });
                                                    setSaleFilterSearch({ companySearch: '', invoiceSearch: '', portSearch: '', productSearch: '', brandSearch: '', indCnfSearch: '', bdCnfSearch: '' });
                                                    setActiveFilterDropdown(null);
                                                }}
                                                className="text-[11px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-widest transition-colors"
                                            >
                                                RESET ALL
                                            </button>
                                        </div>

                                        <div className="space-y-5">
                                            {/* Show Unit Control (BAG | QTY | BOTH) */}
                                            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                                                <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wider">SHOW UNIT</span>
                                                <div className="flex items-center gap-1 bg-gray-100/80 p-1 rounded-xl border border-gray-200/60">
                                                    <button
                                                        type="button"
                                                        onClick={() => setDisplayUnit('BAG')}
                                                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${displayUnit === 'BAG' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                                                    >
                                                        BAG
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setDisplayUnit('QTY')}
                                                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${displayUnit === 'QTY' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                                                    >
                                                        QTY
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setDisplayUnit('BOTH')}
                                                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${displayUnit === 'BOTH' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                                                    >
                                                        BOTH
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Status Filter */}
                                            <div className="space-y-2 text-center pb-3 border-b border-gray-100">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">STATUS</label>
                                                <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2">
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
                                                            label: 'Return',
                                                            value: 'Return',
                                                            dot: 'bg-rose-500',
                                                            activeCls: 'bg-rose-600 text-white shadow-md shadow-rose-500/30 font-bold',
                                                            inactiveCls: 'bg-rose-50 text-rose-700 border border-rose-200/60 hover:bg-rose-100'
                                                        }
                                                    ].map((opt) => {
                                                        const currentStatusList = Array.isArray(saleFilters.status)
                                                            ? saleFilters.status
                                                            : (saleFilters.status ? [saleFilters.status] : ['all']);
                                                        const isSelected = currentStatusList.includes(opt.value);
                                                        return (
                                                            <button
                                                                key={opt.value}
                                                                type="button"
                                                                onClick={() => handleStatusToggle(opt.value)}
                                                                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5 ${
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
                                            <div className="space-y-2 text-center">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">FILTER BY RANGE</label>
                                                <div className="flex flex-wrap justify-center gap-2">
                                                    {['all', 'weekly', 'monthly', 'yearly'].map(range => (
                                                        <button
                                                            key={range}
                                                            type="button"
                                                            onClick={() => setSaleFilters(prev => ({ ...prev, quickRange: range, startDate: '', endDate: '' }))}
                                                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${saleFilters.quickRange === range ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                                                        >
                                                            {range.charAt(0).toUpperCase() + range.slice(1)}
                                                        </button>
                                                    ))}
                                                </div>
                                                {/* Month & Year dropdown for monthly */}
                                                {saleFilters.quickRange === 'monthly' && (
                                                    <div className="flex items-center justify-center gap-2 mt-2">
                                                        <select
                                                            value={saleFilters.selectedMonth || new Date().getMonth() + 1}
                                                            onChange={(e) => setSaleFilters(prev => ({ ...prev, selectedMonth: parseInt(e.target.value) }))}
                                                            className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                        >
                                                            {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => (
                                                                <option key={i+1} value={i+1}>{m}</option>
                                                            ))}
                                                        </select>
                                                        <select
                                                            value={saleFilters.selectedYear || new Date().getFullYear()}
                                                            onChange={(e) => setSaleFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                            className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                        >
                                                            {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                                <option key={y} value={y}>{y}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                )}
                                                {/* Year dropdown for yearly */}
                                                {saleFilters.quickRange === 'yearly' && (
                                                    <div className="flex items-center justify-center gap-2 mt-2">
                                                        <select
                                                            value={saleFilters.selectedYear || new Date().getFullYear()}
                                                            onChange={(e) => setSaleFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                            className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                        >
                                                            {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                                <option key={y} value={y}>{y}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Date Range Row */}
                                            <div className="grid grid-cols-2 gap-4">
                                                <div ref={saleFromDateFilterRef}>
                                                    <CustomDatePicker
                                                        label="From Date"
                                                        value={saleFilters.startDate}
                                                        onChange={(e) => setSaleFilters(prev => ({ ...prev, startDate: e.target.value, quickRange: 'custom' }))}
                                                        compact={true}
                                                        isOpen={activeFilterDropdown === 'from'}
                                                        onToggle={(val) => setActiveFilterDropdown(val ? 'from' : null)}
                                                    />
                                                </div>
                                                <div ref={saleToDateFilterRef}>
                                                    <CustomDatePicker
                                                        label="To Date"
                                                        value={saleFilters.endDate}
                                                        onChange={(e) => setSaleFilters(prev => ({ ...prev, endDate: e.target.value, quickRange: 'custom' }))}
                                                        compact={true}
                                                        rightAlign={true}
                                                        isOpen={activeFilterDropdown === 'to'}
                                                        onToggle={(val) => setActiveFilterDropdown(val ? 'to' : null)}
                                                    />
                                                </div>
                                            </div>

                                            {/* Customer / Party Name Filter */}
                                            <div className="space-y-1.5 relative" ref={saleCompanyFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">CUSTOMER / PARTY NAME</label>
                                                <div className="relative">
                                                    <input
                                                        autoComplete="off"
                                                        type="text"
                                                        value={saleFilterSearch.companySearch}
                                                        onChange={(e) => {
                                                            setSaleFilterSearch(prev => ({ ...prev, companySearch: e.target.value }));
                                                            setSaleFilters(prev => ({ ...prev, companyName: e.target.value }));
                                                            setActiveFilterDropdown('company');
                                                        }}
                                                        onFocus={() => setActiveFilterDropdown('company')}
                                                        placeholder={saleFilters.companyName || 'Search customer...'}
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.companyName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {saleFilters.companyName && (
                                                            <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, companyName: '' })); setSaleFilterSearch(prev => ({ ...prev, companySearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {activeFilterDropdown === 'company' && (() => {
                                                    const options = [...new Set(sales.map(s => s.companyName || s.customerName).filter(Boolean))].sort();
                                                    const filtered = options.filter(name => name.toLowerCase().includes((saleFilterSearch.companySearch || '').toLowerCase()));
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(name => (
                                                                <button key={name} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, companyName: name })); setSaleFilterSearch(prev => ({ ...prev, companySearch: name })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                    {name}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>

                                            {/* Product Name Filter */}
                                            <div className="space-y-1.5 relative" ref={saleProductFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">PRODUCT NAME</label>
                                                <div className="relative">
                                                    <input
                                                        autoComplete="off"
                                                        type="text"
                                                        value={saleFilterSearch.productSearch}
                                                        onChange={(e) => {
                                                            setSaleFilterSearch(prev => ({ ...prev, productSearch: e.target.value }));
                                                            setSaleFilters(prev => ({ ...prev, productName: e.target.value }));
                                                            setActiveFilterDropdown('product');
                                                        }}
                                                        onFocus={() => setActiveFilterDropdown('product')}
                                                        placeholder={saleFilters.productName || 'Search product...'}
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {saleFilters.productName && (
                                                            <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, productName: '' })); setSaleFilterSearch(prev => ({ ...prev, productSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {activeFilterDropdown === 'product' && (() => {
                                                    const options = [...new Set(products.map(p => p.name || p.productName).concat(sales.flatMap(s => (s.items || []).map(i => i.productName))).filter(Boolean))].sort();
                                                    const filtered = options.filter(name => name.toLowerCase().includes((saleFilterSearch.productSearch || '').toLowerCase()));
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(name => (
                                                                <button key={name} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, productName: name })); setSaleFilterSearch(prev => ({ ...prev, productSearch: name })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                    {name}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>

                                            {/* Brand Filter */}
                                            <div className="space-y-1.5 relative" ref={saleBrandFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">BRAND</label>
                                                <div className="relative">
                                                    <input
                                                        autoComplete="off"
                                                        type="text"
                                                        value={saleFilterSearch.brandSearch}
                                                        onChange={(e) => {
                                                            setSaleFilterSearch(prev => ({ ...prev, brandSearch: e.target.value }));
                                                            setSaleFilters(prev => ({ ...prev, brand: e.target.value }));
                                                            setActiveFilterDropdown('brand');
                                                        }}
                                                        onFocus={() => setActiveFilterDropdown('brand')}
                                                        placeholder={saleFilters.brand || 'Search brand...'}
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.brand ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {saleFilters.brand && (
                                                            <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, brand: '' })); setSaleFilterSearch(prev => ({ ...prev, brandSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {activeFilterDropdown === 'brand' && (() => {
                                                    const options = [...new Set([
                                                        ...sales.flatMap(s => (s.items || []).flatMap(i => (i.brandEntries || []).map(b => b.brandName || b.brand))),
                                                        ...products.flatMap(p => [p.brand, ...(Array.isArray(p.brands) ? p.brands.map(b => typeof b === 'string' ? b : b.brand) : [])]),
                                                        ...(stockRecords || []).map(s => s.brand),
                                                        ...(warehouses || []).map(w => w.brand)
                                                    ].filter(Boolean))].sort();
                                                    const filtered = options.filter(b => b.toLowerCase().includes((saleFilterSearch.brandSearch || '').toLowerCase()));
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(b => (
                                                                <button key={b} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, brand: b })); setSaleFilterSearch(prev => ({ ...prev, brandSearch: b })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                    {b}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* Report Button */}
                        <button
                            type="button"
                            onClick={() => {
                                const currentData = getFilteredData || [];
                                if (setSalesReportData) setSalesReportData(currentData);
                                if (setSalesReportSearchQuery) setSalesReportSearchQuery(searchQuery);
                                if (setShowSalesReport) setShowSalesReport(true);
                            }}
                            className="flex-1 md:flex-none w-full md:w-auto flex justify-center items-center gap-1.5 md:gap-2 px-3 md:px-4 py-2 bg-white border border-gray-200 text-gray-700 rounded-xl hover:bg-gray-50 hover:border-gray-300 transition-all shadow-sm active:scale-95 h-[42px] font-semibold text-xs md:text-sm whitespace-nowrap"
                        >
                            <BarChartIcon className="w-4 h-4 text-blue-600" />
                            <span>Report</span>
                        </button>

                        {/* Add Order Button */}
                        {canAdd && (
                            <button
                                type="button"
                                onClick={handleOpenCreateForm}
                                className="flex-1 md:flex-none w-full md:w-auto justify-center px-3 md:px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/20 transition-all transform active:scale-95 flex items-center gap-1.5 md:gap-2 text-xs md:text-sm h-[42px] whitespace-nowrap"
                            >
                                <PlusIcon className="w-4 h-4 shrink-0" />
                                <span>Add Order</span>
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Summary Cards matching General Sale */}
            {!showForm && (
                <div className="sale-mgmt-summary-grid">
                    <div className="sale-mgmt-card sale-mgmt-card-default">
                        <div className="sale-mgmt-card-label text-gray-400">Total Sales</div>
                        <div className="sale-mgmt-card-value text-gray-900">৳ {stats.totalSales.toLocaleString('en-IN')}</div>
                    </div>
                    <div className="sale-mgmt-card sale-mgmt-card-red">
                        <div className="sale-mgmt-card-label text-red-600">Total Disc.</div>
                        <div className="sale-mgmt-card-value text-red-700">৳ {stats.totalDiscount.toLocaleString('en-IN')}</div>
                    </div>
                    <div className="sale-mgmt-card sale-mgmt-card-emerald">
                        <div className="sale-mgmt-card-label text-emerald-600">Total Paid</div>
                        <div className="sale-mgmt-card-value text-emerald-700">৳ {stats.totalPaid.toLocaleString('en-IN')}</div>
                    </div>
                    <div className="sale-mgmt-card sale-mgmt-card-orange">
                        <div className="sale-mgmt-card-label text-orange-600">Total Balance</div>
                        <div className="sale-mgmt-card-value text-orange-700">৳ {stats.totalDue.toLocaleString('en-IN')}</div>
                    </div>
                </div>
            )}

            {/* Form Container matching General Sale */}
            {showForm && (
                <div className="sale-mgmt-form-container">
                    <div className="sale-mgmt-form-header">
                        <h3 className="sale-mgmt-form-title">{editingId ? 'Edit Order Entry' : 'New Order Entry'}</h3>
                        <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-red-500 transition-colors">
                            <XIcon className="w-6 h-6" />
                        </button>
                    </div>

                    <form
                        onSubmit={handleFormSubmit}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                e.preventDefault();
                            }
                        }}
                        autoComplete="off"
                        className="space-y-6 relative z-10"
                    >
                        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                            <CustomDatePicker
                                label="Date"
                                name="date"
                                value={formData.date}
                                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                                compact={true}
                            />

                            {/* Company Name Searchable Dropdown */}
                            <div className="sale-mgmt-input-group relative company-dropdown-container">
                                <label className="sale-mgmt-label">Company Name</label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        required
                                        name="order_search_company"
                                        placeholder={formData.companyName || "Search company..."}
                                        value={activeDropdown === 'companyName' ? companyNameSearch : formData.companyName}
                                        onChange={(e) => {
                                            setCompanyNameSearch(e.target.value);
                                            setActiveDropdown('companyName');
                                            setHighlightedIndex(-1);
                                            setFormData(prev => ({ ...prev, companyName: e.target.value }));
                                        }}
                                        onFocus={() => {
                                            setCompanyNameSearch(formData.companyName || '');
                                            setActiveDropdown('companyName');
                                            setHighlightedIndex(-1);
                                        }}
                                        onKeyDown={(e) => handleDropdownKeyDown(e, getFilteredCustomers(), handleCustomerSelect)}
                                        autoComplete="one-time-code"
                                        data-lpignore="true"
                                        data-form-type="other"
                                        spellCheck={false}
                                        autoCorrect="off"
                                        className="sale-mgmt-input pr-12"
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                        {formData.companyName && (
                                            <button
                                                type="button"
                                                onClick={() => handleCustomerSelect(null)}
                                                className="text-gray-400 hover:text-red-500"
                                            >
                                                <XIcon className="w-3.5 h-3.5" />
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setActiveDropdown(activeDropdown === 'companyName' ? null : 'companyName')}
                                            className="text-gray-400 hover:text-blue-500 transition-colors"
                                        >
                                            <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'companyName' ? 'rotate-180' : ''}`} />
                                        </button>
                                    </div>
                                </div>

                                {activeDropdown === 'companyName' && getFilteredCustomers().length > 0 && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                        {getFilteredCustomers().map((c, idx) => (
                                            <button
                                                key={c._id || `cust-${idx}`}
                                                type="button"
                                                onMouseDown={(e) => { e.preventDefault(); handleCustomerSelect(c); }}
                                                onClick={() => handleCustomerSelect(c)}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50 hover:text-blue-700'}`}
                                            >
                                                <div className="flex flex-col">
                                                    <span className="font-bold">{c.companyName || c.customerName}</span>
                                                    {(c.contact || c.phone || c.address) && (
                                                        <span className="text-[11px] text-gray-400 font-normal">
                                                             {[c.contact || c.phone, c.address].filter(Boolean).join(' • ')}
                                                        </span>
                                                    )}
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Customer Name Field */}
                            <div className="sale-mgmt-input-group">
                                <label className="sale-mgmt-label">Customer Name</label>
                                <input
                                    autoComplete="one-time-code"
                                    data-lpignore="true"
                                    data-form-type="other"
                                    spellCheck={false}
                                    name="order_customer_name"
                                    type="text"
                                    placeholder="Customer name..."
                                    value={formData.customerName}
                                    onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                                    className="sale-mgmt-input"
                                />
                            </div>

                            <div className="sale-mgmt-input-group">
                                <label className="sale-mgmt-label">Address</label>
                                <input
                                    autoComplete="one-time-code"
                                    data-lpignore="true"
                                    data-form-type="other"
                                    spellCheck={false}
                                    name="order_customer_address"
                                    type="text"
                                    placeholder="Address..."
                                    value={formData.address}
                                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                                    className="sale-mgmt-input"
                                />
                            </div>

                            <div className="sale-mgmt-input-group">
                                <label className="sale-mgmt-label">Phone</label>
                                <input
                                    autoComplete="one-time-code"
                                    data-lpignore="true"
                                    data-form-type="other"
                                    spellCheck={false}
                                    name="order_customer_phone"
                                    type="text"
                                    placeholder="Phone number..."
                                    value={formData.phone}
                                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                                    className="sale-mgmt-input"
                                />
                            </div>
                        </div>

                        {/* Items Section */}
                        <div className="space-y-4 pt-4 border-t border-gray-100">
                            <div className="flex items-center justify-between mb-4">
                                <label className="sale-mgmt-label text-sm font-bold text-gray-900 mb-0">Order Items</label>
                                <button
                                    type="button"
                                    onClick={addProductItem}
                                    className="px-4 py-2 bg-blue-50 text-blue-600 rounded-xl text-xs font-bold hover:bg-blue-100 transition-all flex items-center gap-2"
                                >
                                    <span className="text-lg">+</span> Add Product
                                </button>
                            </div>

                            <div className="space-y-8">
                            {formData.items.map((item, pIdx) => (
                                <div key={pIdx} className="sale-mgmt-product-card group/item relative">
                                    {/* Remove Product */}
                                    {formData.items.length > 1 && (
                                        <button type="button" onClick={() => removeProductItem(pIdx)} className="absolute -top-3 -right-3 p-2.5 bg-white text-gray-400 hover:text-red-500 rounded-xl shadow-lg border border-gray-100 opacity-0 group-hover/item:opacity-100 transition-all z-20">
                                            ×
                                        </button>
                                    )}

                                    {/* Product Name + UOM Row */}
                                    <div className="flex flex-col md:flex-row md:items-center gap-4 mb-6 px-4">
                                        <div className="space-y-1.5 relative flex-1 product-dropdown-container">
                                            <label className="sale-mgmt-item-label">Product</label>
                                            <div className="relative">
                                                <input
                                                    autoComplete="off"
                                                    type="text"
                                                    required
                                                    placeholder="Select Product"
                                                    value={activeDropdown === 'product' && activeItemIndex === pIdx ? productSearch : (item.productName || '')}
                                                    onChange={(e) => {
                                                        setProductSearch(e.target.value);
                                                        setActiveDropdown('product');
                                                        setActiveItemIndex(pIdx);
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    onFocus={() => {
                                                        if (!products || products.length === 0) fetchProducts(true);
                                                        setProductSearch('');
                                                        setActiveDropdown('product');
                                                        setActiveItemIndex(pIdx);
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    onKeyDown={(e) => handleDropdownKeyDown(e, getFilteredProducts(), (p) => handleProductSelect(p, pIdx))}
                                                    className={`sale-mgmt-input pr-14 ${item.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                />
                                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                    {item.productName && (
                                                        <button type="button" onClick={() => { const u = [...formData.items]; u[pIdx].productName = ''; u[pIdx].productId = ''; setFormData({ ...formData, items: u }); setProductSearch(''); }} className="text-gray-400 hover:text-red-500">
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <button type="button" onClick={() => {
                                                        if (activeDropdown !== 'product' || activeItemIndex !== pIdx) {
                                                            if (!products || products.length === 0) fetchProducts(true);
                                                            setProductSearch('');
                                                        }
                                                        setActiveDropdown(activeDropdown === 'product' && activeItemIndex === pIdx ? null : 'product');
                                                        setActiveItemIndex(pIdx);
                                                    }} className="text-gray-300 hover:text-blue-500 transition-colors">
                                                        <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'product' && activeItemIndex === pIdx ? 'rotate-180' : ''}`} />
                                                    </button>
                                                </div>
                                            </div>
                                            {activeDropdown === 'product' && activeItemIndex === pIdx && getFilteredProducts().length > 0 && (
                                                <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in fade-in slide-in-from-top-2 duration-200">
                                                    {getFilteredProducts().map((p, idx) => (
                                                        <button key={p._id || `prod-${idx}`} type="button" onMouseDown={(e) => { e.preventDefault(); handleProductSelect(p, pIdx); }} onClick={() => handleProductSelect(p, pIdx)} onMouseEnter={() => setHighlightedIndex(idx)}
                                                            className={`w-full px-4 py-2.5 text-left text-sm transition-colors font-medium ${item.productName === p.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}>
                                                            {p.name}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>

                                         {/* UOM Toggle */}
                                        <div className="space-y-1.5 flex-1 md:max-w-[200px]">
                                            <label className="sale-mgmt-item-label">UOM</label>
                                            <div className="flex items-center bg-gray-50/50 p-1 rounded-xl border border-gray-100/50 h-10 shadow-inner">
                                                <button type="button" onClick={() => {
                                                    const u = [...formData.items];
                                                    u[pIdx].uom = 'QTY';
                                                    u[pIdx].brandEntries = u[pIdx].brandEntries.map(be => {
                                                        const q = parseFloat(be.quantity) || 0;
                                                        const r = parseFloat(be.rate) || 0;
                                                        return { ...be, amount: (q * r).toFixed(2) };
                                                    });
                                                    setFormData({ ...formData, items: u });
                                                }}
                                                    className={`flex-1 h-full flex items-center justify-center rounded-lg text-xs font-black transition-all duration-200 ${item.uom === 'QTY' || !item.uom ? 'bg-white text-blue-600 shadow-md ring-1 ring-black/5' : 'text-gray-400 hover:text-gray-600'}`}>QTY</button>
                                                <button type="button" onClick={() => {
                                                    const u = [...formData.items];
                                                    u[pIdx].uom = 'BAG';
                                                    u[pIdx].brandEntries = u[pIdx].brandEntries.map(be => {
                                                        const b = parseFloat(be.packet) || 0;
                                                        const r = parseFloat(be.rate) || 0;
                                                        return { ...be, amount: (b * r).toFixed(2) };
                                                    });
                                                    setFormData({ ...formData, items: u });
                                                }}
                                                    className={`flex-1 h-full flex items-center justify-center rounded-lg text-xs font-black transition-all duration-200 ${item.uom === 'BAG' ? 'bg-white text-blue-600 shadow-md ring-1 ring-black/5' : 'text-gray-400 hover:text-gray-600'}`}>BAG</button>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Brand Entries Table */}
                                    <div className="space-y-1">
                                        {/* Column Headers */}
                                        <div className="hidden md:grid grid-cols-12 gap-3 px-6 py-1 border border-transparent">
                                            <div className="col-span-2 sale-mgmt-item-label text-center">Brand</div>
                                            <div className="sale-mgmt-item-label text-center">Warehouse</div>
                                            <div className="col-span-2 sale-mgmt-item-label text-center">LC No</div>
                                            <div className="sale-mgmt-item-label text-center">Inhouse</div>
                                            <div className="sale-mgmt-item-label text-center leading-tight">Saleable Wh Stock ({item.uom === 'BAG' ? 'BAG' : 'KG'})</div>
                                            <div className="sale-mgmt-item-label text-center">Bag / Pkt</div>
                                            <div className="sale-mgmt-item-label text-center">Qty (kg)</div>
                                            <div className="sale-mgmt-item-label text-center">Rate (৳)</div>
                                            <div className="col-span-2 sale-mgmt-item-label text-center">Total</div>
                                        </div>

                                        {item.brandEntries.map((be, bIdx) => {
                                            const cleanBrand = (be.brand || be.brandName || '').trim().toLowerCase();
                                            const nextEntry = item.brandEntries[bIdx + 1];
                                            const nextBrand = (nextEntry?.brand || nextEntry?.brandName || '').trim().toLowerCase();
                                            const isLastOfBrand = cleanBrand && cleanBrand !== nextBrand;
                                            const sameBrandEntries = cleanBrand ? item.brandEntries.filter(e => (e.brand || e.brandName || '').trim().toLowerCase() === cleanBrand) : [];
                                            const showSubtotal = isLastOfBrand && sameBrandEntries.length > 1;

                                            let totalQty = 0;
                                            let totalBag = 0;
                                            let totalAmount = 0;
                                            if (showSubtotal) {
                                                totalQty = sameBrandEntries.reduce((sum, e) => sum + (parseFloat(e.quantity) || 0), 0);
                                                totalBag = sameBrandEntries.reduce((sum, e) => sum + (parseFloat(e.packet) || 0), 0);
                                                totalAmount = sameBrandEntries.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
                                            }

                                            return (
                                                <React.Fragment key={bIdx}>
                                                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center px-3 md:px-6 group/entry hover:bg-gray-50/50 rounded-xl py-2 md:py-1.5 border border-transparent hover:border-gray-100/50 relative transition-all">

                                                {/* Brand Searchable Dropdown */}
                                                <div className="col-span-1 md:col-span-2 relative brand-dropdown-container">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block">Brand</label>
                                                    <div className="relative">
                                                        <input
                                                            type="text"
                                                            placeholder={be.brandName || "Brand"}
                                                            value={activeDropdown === 'brand' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? brandSearch : (be.brandName || '')}
                                                            onChange={(e) => { setBrandSearch(e.target.value); setActiveDropdown('brand'); setActiveItemIndex(pIdx); setActiveEntryIndex(bIdx); setHighlightedIndex(-1); updateBrandEntry(pIdx, bIdx, 'brandName', e.target.value); }}
                                                            onFocus={() => {
                                                                if (!products || products.length === 0) fetchProducts(true);
                                                                setActiveDropdown('brand');
                                                                setActiveItemIndex(pIdx);
                                                                setActiveEntryIndex(bIdx);
                                                                setBrandSearch('');
                                                                setHighlightedIndex(-1);
                                                            }}
                                                            onKeyDown={(e) => handleDropdownKeyDown(e, getFilteredBrands(pIdx), (b) => handleBrandSelect(b, pIdx, bIdx))}
                                                            autoComplete="off"
                                                            className={`sale-mgmt-input !text-xs pr-8 ${be.brandName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                        />
                                                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                                                            {be.brandName && (<button type="button" onClick={() => { updateBrandEntry(pIdx, bIdx, 'brand', ''); updateBrandEntry(pIdx, bIdx, 'brandName', ''); setBrandSearch(''); }} className="text-gray-400 hover:text-red-500"><XIcon className="w-3 h-3" /></button>)}
                                                            <button type="button" onClick={() => {
                                                                if (activeDropdown !== 'brand' || activeItemIndex !== pIdx || activeEntryIndex !== bIdx) {
                                                                    if (!products || products.length === 0) fetchProducts(true);
                                                                    setBrandSearch('');
                                                                }
                                                                setActiveDropdown(activeDropdown === 'brand' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? null : 'brand');
                                                                setActiveItemIndex(pIdx);
                                                                setActiveEntryIndex(bIdx);
                                                            }} className="text-gray-300 hover:text-blue-500 transition-colors">
                                                                <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeDropdown === 'brand' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? 'rotate-180' : ''}`} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                    {activeDropdown === 'brand' && activeItemIndex === pIdx && activeEntryIndex === bIdx && getFilteredBrands(pIdx).length > 0 && (
                                                        <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in fade-in slide-in-from-top-1 duration-200">
                                                            {getFilteredBrands(pIdx).map((b, idx) => (
                                                                <button key={idx} type="button" onMouseDown={(e) => { e.preventDefault(); handleBrandSelect(b, pIdx, bIdx); }} onClick={() => handleBrandSelect(b, pIdx, bIdx)} onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`w-full px-3 py-1.5 text-left text-xs font-medium transition-colors ${be.brandName === b ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}>
                                                                    {b}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Warehouse Searchable Dropdown */}
                                                <div className="col-span-1 md:col-span-1 relative warehouse-dropdown-container">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block">Warehouse</label>
                                                    <div className="relative">
                                                        <input
                                                            type="text"
                                                            placeholder={be.warehouseName || "Warehouse"}
                                                            value={activeDropdown === 'warehouse' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? warehouseSearch : (be.warehouseName || '')}
                                                            onChange={(e) => { setWarehouseSearch(e.target.value); setActiveDropdown('warehouse'); setActiveItemIndex(pIdx); setActiveEntryIndex(bIdx); setHighlightedIndex(-1); updateBrandEntry(pIdx, bIdx, 'warehouseName', e.target.value); }}
                                                            onFocus={() => { setActiveDropdown('warehouse'); setActiveItemIndex(pIdx); setActiveEntryIndex(bIdx); setWarehouseSearch(be.warehouseName || ''); setHighlightedIndex(-1); }}
                                                            onKeyDown={(e) => handleDropdownKeyDown(e, getFilteredWarehouses(), (w) => handleWarehouseSelect(w, pIdx, bIdx))}
                                                            autoComplete="off"
                                                            className={`sale-mgmt-input !text-xs pr-8 ${be.warehouseName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                        />
                                                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                                                            {be.warehouseName && (<button type="button" onClick={() => { updateBrandEntry(pIdx, bIdx, 'warehouseName', ''); updateBrandEntry(pIdx, bIdx, 'warehouseId', ''); setWarehouseSearch(''); }} className="text-gray-400 hover:text-red-500"><XIcon className="w-3 h-3" /></button>)}
                                                            <button type="button" onClick={() => { setActiveDropdown(activeDropdown === 'warehouse' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? null : 'warehouse'); setActiveItemIndex(pIdx); setActiveEntryIndex(bIdx); }} className="text-gray-300 hover:text-blue-500 transition-colors">
                                                                <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeDropdown === 'warehouse' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? 'rotate-180' : ''}`} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                    {activeDropdown === 'warehouse' && activeItemIndex === pIdx && activeEntryIndex === bIdx && getFilteredWarehouses().length > 0 && (
                                                        <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1">
                                                            {getFilteredWarehouses().map((w, idx) => (
                                                                <button key={w._id || `wh-${idx}`} type="button" onMouseDown={(e) => { e.preventDefault(); handleWarehouseSelect(w, pIdx, bIdx); }} onClick={() => handleWarehouseSelect(w, pIdx, bIdx)} onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`w-full px-3 py-1.5 text-left text-xs font-medium transition-colors ${be.warehouseName === w.whName ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}>
                                                                    {w.whName}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* LC No Selection */}
                                                <div className="col-span-1 md:col-span-2 space-y-1 relative lc-dropdown-container">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block">LC No</label>
                                                    <div className="relative">
                                                        <input
                                                            type="text"
                                                            placeholder={be.lcNo || "LC No"}
                                                            value={activeDropdown === 'lcNo' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? lcSearch : (be.lcNo || '')}
                                                            onChange={(e) => {
                                                                setLcSearch(e.target.value);
                                                                setActiveDropdown('lcNo');
                                                                setActiveItemIndex(pIdx);
                                                                setActiveEntryIndex(bIdx);
                                                                setHighlightedIndex(-1);
                                                                updateBrandEntry(pIdx, bIdx, 'lcNo', e.target.value);
                                                            }}
                                                            autoComplete="off"
                                                            onFocus={() => {
                                                                setActiveDropdown('lcNo');
                                                                setActiveItemIndex(pIdx);
                                                                setActiveEntryIndex(bIdx);
                                                                setLcSearch(be.lcNo || '');
                                                                setHighlightedIndex(-1);
                                                            }}
                                                            onKeyDown={(e) => handleDropdownKeyDown(e, getFilteredLCs(pIdx, bIdx), (lc) => handleLcSelect(lc, pIdx, bIdx))}
                                                            className={`sale-mgmt-input pr-10 !text-xs ${be.lcNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                        />
                                                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                                            {be.lcNo && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        handleLcSelect(null, pIdx, bIdx);
                                                                    }}
                                                                    className="text-gray-400 hover:text-red-500"
                                                                >
                                                                    <XIcon className="w-3.5 h-3.5" />
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setActiveDropdown(activeDropdown === 'lcNo' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? null : 'lcNo');
                                                                    setActiveItemIndex(pIdx);
                                                                    setActiveEntryIndex(bIdx);
                                                                }}
                                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                                            >
                                                                <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeDropdown === 'lcNo' && activeItemIndex === pIdx && activeEntryIndex === bIdx ? 'rotate-180' : ''}`} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                    {activeDropdown === 'lcNo' && activeItemIndex === pIdx && activeEntryIndex === bIdx && getFilteredLCs(pIdx, bIdx).length > 0 && (
                                                        <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in fade-in slide-in-from-top-1 duration-200">
                                                            {getFilteredLCs(pIdx, bIdx).map((lc, idx) => (
                                                                <button
                                                                    key={lc._id || `lc-${idx}`}
                                                                    type="button"
                                                                    onClick={() => handleLcSelect(lc, pIdx, bIdx)}
                                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`w-full px-4 py-2 text-left text-xs font-medium transition-colors ${be.lcNo === lc.lcNo ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                >
                                                                    <div className="flex flex-col">
                                                                        <span className="font-bold text-[11px]">{lc.lcNo}</span>
                                                                        <span className="text-[9px] text-gray-500">
                                                                            {[lc.importerName, lc.productName].filter(Boolean).join(' | ')}
                                                                        </span>
                                                                    </div>
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Inhouse Qty */}
                                                <div className="col-span-1 md:col-span-1">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Inhouse</label>
                                                    <div className="w-full h-10 flex items-center justify-center bg-white/50 border border-gray-200/60 rounded-lg backdrop-blur-sm text-[13px] font-bold text-gray-900">
                                                        {be.inhouseQty || '0'}
                                                    </div>
                                                </div>

                                                {/* Wh Stock (Warehouse Qty with Live Deduction) */}
                                                <div className="col-span-1 md:col-span-1">
                                                    <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block text-center leading-tight">Saleable Wh Stock ({item.uom === 'BAG' ? 'BAG' : 'KG'})</label>
                                                    {(() => {
                                                        const currentBrand = (be.brand || be.brandName || '').trim().toLowerCase();
                                                        const currentWh = (be.warehouseName || '').trim().toLowerCase();
                                                        const currentProd = (item.productName || '').trim().toLowerCase();
                                                        const currentLc = (be.lcNo || '').trim().toLowerCase();

                                                        let baseWhStock = parseFloat(be.warehouseQty) || 0;
                                                        if (baseWhStock === 0 && currentBrand) {
                                                            for (let pI = 0; pI < (formData.items || []).length; pI++) {
                                                                const it = formData.items[pI];
                                                                if (!it) continue;
                                                                const itProd = (it.productName || '').trim().toLowerCase();
                                                                if (currentProd && itProd && currentProd !== itProd) continue;
                                                                for (const bEntry of (it.brandEntries || [])) {
                                                                    const b = (bEntry.brand || bEntry.brandName || '').trim().toLowerCase();
                                                                    const w = (bEntry.warehouseName || '').trim().toLowerCase();
                                                                    const l = (bEntry.lcNo || '').trim().toLowerCase();
                                                                    if (b === currentBrand && (!currentWh || !w || currentWh === w) && (currentLc ? l === currentLc : !l)) {
                                                                        const whVal = parseFloat(bEntry.warehouseQty) || 0;
                                                                        if (whVal > 0) {
                                                                            baseWhStock = whVal;
                                                                            break;
                                                                        }
                                                                    }
                                                                }
                                                                if (baseWhStock > 0) break;
                                                            }
                                                        }

                                                        let priorQty = 0;
                                                        for (let pI = 0; pI <= pIdx; pI++) {
                                                            const it = formData.items[pI];
                                                            if (!it) continue;
                                                            const itProd = (it.productName || '').trim().toLowerCase();
                                                            if (currentProd && itProd && currentProd !== itProd) continue;

                                                            const bEntries = it.brandEntries || [];
                                                            const maxEIdx = (pI === pIdx) ? bIdx : bEntries.length;
                                                            for (let eI = 0; eI < maxEIdx; eI++) {
                                                                const prevEntry = bEntries[eI];
                                                                if (!prevEntry) continue;
                                                                const prevBrand = (prevEntry.brand || prevEntry.brandName || '').trim().toLowerCase();
                                                                const prevWh = (prevEntry.warehouseName || '').trim().toLowerCase();
                                                                const prevLc = (prevEntry.lcNo || '').trim().toLowerCase();

                                                                if (currentBrand && prevBrand === currentBrand && (!currentWh || !prevWh || currentWh === prevWh) && (currentLc ? prevLc === currentLc : !prevLc)) {
                                                                    const prevVal = (item.uom === 'BAG')
                                                                        ? (parseFloat(prevEntry.packet) || 0)
                                                                        : (parseFloat(prevEntry.quantity) || 0);
                                                                    priorQty += prevVal;
                                                                }
                                                            }
                                                        }

                                                        const subVal = item.uom === 'BAG' ? (parseFloat(be.packet) || 0) : (parseFloat(be.quantity) || 0);
                                                        const origOrderQty = getOriginalQtyForEntry(
                                                            item.productName,
                                                            be.brand || be.brandName,
                                                            be.lcNo,
                                                            be.warehouseName,
                                                            item.uom === 'BAG'
                                                        );
                                                        const effectiveWhStock = Math.max(0, baseWhStock) + (editingId ? origOrderQty : 0);
                                                        const startingWhStock = effectiveWhStock - priorQty;
                                                        const displayVal = Number((startingWhStock - subVal).toFixed(2));

                                                        return (
                                                            <div className={`w-full h-10 flex items-center justify-center bg-white/50 border border-gray-200/60 rounded-lg text-[13px] font-bold ${displayVal < 0 ? 'text-red-600' : 'text-gray-900'}`}>
                                                                {displayVal}
                                                            </div>
                                                        );
                                                    })()}
                                                </div>

                                                {/* Bag / Pkt */}
                                                <div className="col-span-1 md:col-span-1">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Bag / Pkt</label>
                                                    <input autoComplete="off" type="number" placeholder="0" value={be.packet} onChange={(e) => updateBrandEntry(pIdx, bIdx, 'packet', e.target.value)} className="sale-mgmt-input !px-2 !text-[13px] font-bold text-blue-600 text-center" />
                                                </div>

                                                {/* Qty */}
                                                <div className="col-span-1 md:col-span-1">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Qty (kg)</label>
                                                    <input autoComplete="off" type="number" required placeholder="0" value={be.quantity} onChange={(e) => updateBrandEntry(pIdx, bIdx, 'quantity', e.target.value)} className="sale-mgmt-input !px-2 !text-[13px] font-black text-orange-700 text-center" />
                                                </div>

                                                {/* Rate */}
                                                <div className="col-span-1 md:col-span-1">
                                                    <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Rate (৳)</label>
                                                    <input autoComplete="off" type="number" placeholder="0" value={be.rate} onChange={(e) => updateBrandEntry(pIdx, bIdx, 'rate', e.target.value)} className="sale-mgmt-input !px-2 !text-[13px] font-bold text-center" />
                                                </div>

                                                {/* Total + Actions */}
                                                <div className="col-span-1 md:col-span-2 flex items-center gap-1.5">
                                                    <div className="flex-1 min-w-0">
                                                        <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Total</label>
                                                        <div className="h-10 flex items-center justify-center bg-white/50 border border-gray-200/60 rounded-lg text-[13px] font-black text-blue-600 truncate px-1">
                                                            {Math.round(parseFloat(be.amount) || 0).toLocaleString('en-US')}
                                                        </div>
                                                    </div>
                                                    <div className="flex flex-row gap-1 items-center shrink-0 self-end mb-1 md:self-auto md:mb-0">
                                                        {bIdx === item.brandEntries.length - 1 && (
                                                            <button type="button" onClick={() => addBrandEntry(pIdx)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-all" title="Add Brand">
                                                                <span className="text-xl font-bold">+</span>
                                                            </button>
                                                        )}
                                                        {item.brandEntries.length > 1 && (
                                                            <button type="button" onClick={() => removeBrandEntry(pIdx, bIdx)} className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg transition-all">×</button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {showSubtotal && (
                                                <React.Fragment>
                                                    {/* Desktop Subtotal Line */}
                                                    <div className="hidden md:grid grid-cols-12 gap-3 items-center px-6 py-2 my-1.5 bg-gradient-to-r from-blue-50/80 via-indigo-50/40 to-blue-50/80 rounded-xl border border-blue-200/90 shadow-xs">
                                                        <div className="col-span-2 text-center text-xs font-black text-blue-950 uppercase tracking-wider truncate">
                                                            {be.brand || be.brandName} Total
                                                        </div>
                                                        <div className="col-span-1 text-center text-[11px] font-bold text-gray-400">—</div>
                                                        <div className="col-span-2 text-center text-[11px] font-bold text-gray-400">—</div>
                                                        <div className="col-span-1 text-center text-[11px] font-bold text-gray-400">—</div>
                                                        <div className="col-span-1 text-center text-[11px] font-bold text-gray-400">—</div>
                                                        <div className="col-span-1 text-center">
                                                            {totalBag > 0 ? (
                                                                <span className="text-[12px] font-black text-blue-800">
                                                                    {Number(totalBag.toFixed(2)).toLocaleString('en-IN')} <span className="text-[9px] text-gray-500 font-semibold">BAG</span>
                                                                </span>
                                                            ) : (
                                                                <span className="text-[11px] font-bold text-gray-400">—</span>
                                                            )}
                                                        </div>
                                                        <div className="col-span-1 text-center">
                                                            <span className="text-[13px] font-black text-blue-900 bg-white px-2.5 py-1 rounded-lg border border-blue-300 shadow-xs inline-block">
                                                                {Number(totalQty.toFixed(2)).toLocaleString('en-IN')} <span className="text-[10px] text-blue-600 font-bold">{item.uom === 'BAG' ? 'BAG' : 'KG'}</span>
                                                            </span>
                                                        </div>
                                                        <div className="col-span-1 text-center text-[11px] font-bold text-gray-400">—</div>
                                                        <div className="col-span-2 text-center text-[13px] font-black text-blue-800">
                                                            ৳{Math.round(totalAmount).toLocaleString('en-IN')}
                                                        </div>
                                                    </div>

                                                    {/* Mobile Subtotal Line */}
                                                    <div className="md:hidden flex justify-between items-center px-4 py-2.5 my-1.5 bg-blue-50/90 border border-blue-200 rounded-xl text-xs font-bold text-blue-950 shadow-xs">
                                                        <span className="uppercase tracking-wider font-extrabold text-blue-950">
                                                            {be.brand || be.brandName} Total:
                                                        </span>
                                                        <div className="flex items-center gap-2">
                                                            {totalBag > 0 && (
                                                                <span className="text-gray-600 font-bold text-[11px]">
                                                                    {Number(totalBag.toFixed(2)).toLocaleString('en-IN')} BAG
                                                                </span>
                                                            )}
                                                            <span className="text-blue-900 font-black px-2.5 py-1 bg-white border border-blue-300 rounded-lg text-xs shadow-xs">
                                                                {Number(totalQty.toFixed(2)).toLocaleString('en-IN')} {item.uom === 'BAG' ? 'BAG' : 'KG'}
                                                            </span>
                                                            <span className="text-blue-800 font-black text-xs">
                                                                ৳{Math.round(totalAmount).toLocaleString('en-IN')}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </React.Fragment>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                                </div>
                                </div>
                            ))}
                            </div>

                            {/* Stock Management Details Table - After Product Details Section */}
                            {(() => {
                                const activeProductsWithBrands = (formData.items || []).map((item, pIndex) => {
                                    if (!item.productName) return null;
                                    const norm = str => (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
                                    const brandEntries = item.brandEntries || [];

                                    const selectedBrandNames = Array.from(new Set([
                                        ...brandEntries.map(e => (e.brandName || e.brand || '').trim()),
                                        (item.brand || item.brandName || '').trim()
                                    ].filter(Boolean)));
                                    if (selectedBrandNames.length === 0) return null;

                                    const selectedBrandLcs = new Set(
                                        brandEntries
                                            .filter(e => (e.brandName || e.brand) && e.lcNo)
                                            .map(e => `${norm(e.brandName || e.brand)}:::${(e.lcNo || '').trim().toLowerCase()}`)
                                    );

                                    const entriesNeedingLc = brandEntries.filter(e => {
                                        const bName = norm(e.brandName || e.brand);
                                        return bName && !(e.lcNo && e.lcNo.trim());
                                    });

                                    if (entriesNeedingLc.length === 0) return null;

                                    const effectiveBrandList = [];
                                    const seenBrandLcWh = new Set();
                                    let sampleGroup = null;

                                    entriesNeedingLc.forEach(entry => {
                                        const bName = norm(entry.brandName || entry.brand);
                                        const whName = (entry.warehouseName || '').trim();

                                        const pSummary = getProductStockSummary(item.productName, whName);
                                        const grp = pSummary?.group;
                                        if (!sampleGroup && grp) {
                                            sampleGroup = grp;
                                        }
                                        if (!grp || !Array.isArray(grp.brandList)) return;

                                        grp.brandList.forEach(b => {
                                            const bBrand = norm(b.brand);
                                            if (bBrand !== bName) return;

                                            const salQty = b.saleableQuantity !== undefined
                                                ? (parseFloat(b.saleableQuantity) || 0)
                                                : ((parseFloat(b.inHouseQuantity) || 0) - (parseFloat(b.orderQuantity) || 0));
                                            if (Math.round(salQty) === 0) return;

                                            const bLc = (b.lcNo || '').trim().toLowerCase();
                                            const effBLc = isPlaceholderLc(bLc) ? '0000' : bLc;
                                            if (effBLc && selectedBrandLcs.has(`${bBrand}:::${effBLc}`)) return;

                                            const dedupKey = `${bBrand}:::${bLc}:::${whName.toLowerCase()}`;
                                            if (seenBrandLcWh.has(dedupKey)) return;
                                            seenBrandLcWh.add(dedupKey);

                                            effectiveBrandList.push({
                                                ...b,
                                                warehouse: whName || b.warehouse || ''
                                            });
                                        });
                                    });

                                    if (effectiveBrandList.length === 0) return null;

                                    const group = sampleGroup || { productName: item.productName };
                                    return { item, group, effectiveBrandList, productIndex: pIndex };
                                }).filter(Boolean);

                                if (activeProductsWithBrands.length === 0) return null;

                                return (
                                    <div className="space-y-4 pt-1">
                                        {activeProductsWithBrands.map(({ item, group, effectiveBrandList, productIndex }, pIdx) => {
                                            const brandSpans = [];
                                            effectiveBrandList.forEach((ent, i) => {
                                                const bName = (ent.brand || 'No Brand').trim().toLowerCase();
                                                const prevB = i > 0 ? (effectiveBrandList[i - 1].brand || 'No Brand').trim().toLowerCase() : null;
                                                if (bName === prevB) {
                                                    brandSpans.push({ name: bName, span: 0 });
                                                    let parentIdx = i - 1;
                                                    while (parentIdx >= 0 && brandSpans[parentIdx].span === 0) {
                                                        parentIdx--;
                                                    }
                                                    if (parentIdx >= 0) brandSpans[parentIdx].span++;
                                                } else {
                                                    brandSpans.push({ name: bName, span: 1 });
                                                }
                                            });

                                            return (
                                                <div key={pIdx} className="bg-white border border-gray-200/80 rounded-2xl shadow-sm overflow-hidden">
                                                    {/* Desktop Table View - Unchanged */}
                                                    <div className="hidden md:block overflow-x-auto">
                                                        <table className="w-full text-left border-collapse">
                                                            <thead>
                                                                <tr className="bg-gray-50/80 border-b border-gray-100 text-xs font-bold text-gray-500 uppercase tracking-wider">
                                                                    <th className="px-5 py-3.5 whitespace-nowrap">Product Name</th>
                                                                    <th className="px-5 py-3.5 whitespace-nowrap text-gray-900">Brand</th>
                                                                    <th className="px-5 py-3.5 text-center whitespace-nowrap text-purple-800">LC No</th>
                                                                    <th className="px-5 py-3.5 text-center whitespace-nowrap text-teal-800">Saleable Bag</th>
                                                                    <th className="px-5 py-3.5 text-center whitespace-nowrap text-teal-800">Saleable QTY (KG)</th>
                                                                    <th className="px-5 py-3.5 text-center whitespace-nowrap">Status</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-gray-100 text-sm">
                                                                {effectiveBrandList.map((brand, bIdx) => {
                                                                    let startIdx = bIdx;
                                                                    while (startIdx > 0 && brandSpans[startIdx]?.span === 0) {
                                                                        startIdx--;
                                                                    }
                                                                    const spanInfo = brandSpans[startIdx] || { span: 1 };
                                                                    const isLastOfBrandGroup = bIdx === startIdx + spanInfo.span - 1;
                                                                    const hasMultipleLcs = spanInfo.span > 1;
                                                                    const showBrandName = brandSpans[bIdx]?.span > 0;
                                                                    const salQty = brand.saleableQuantity !== undefined
                                                                        ? (parseFloat(brand.saleableQuantity) || 0)
                                                                        : ((parseFloat(brand.inHouseQuantity) || 0) - (parseFloat(brand.orderQuantity) || 0));
                                                                    const isPreSold = Math.round(brand.inHouseQuantity || 0) < 0 && (brand.orderQuantity || 0) <= 0;
                                                                    const isPreOrder = Math.round(salQty) < 0;
                                                                    const isInStock = Math.round(brand.inHouseQuantity || 0) > 0;

                                                                    return (
                                                                        <React.Fragment key={bIdx}>
                                                                            <tr className="hover:bg-gray-50/40 transition-colors">
                                                                                <td className="px-5 py-3 font-bold text-gray-900 whitespace-nowrap align-middle">
                                                                                    {bIdx === 0 ? group.productName : ''}
                                                                                </td>
                                                                                <td className="px-5 py-3 font-semibold text-gray-700 whitespace-nowrap align-middle">
                                                                                    {showBrandName ? (brand.brand || '-').trim() : ''}
                                                                                </td>
                                                                                <td className="px-5 py-3 text-center whitespace-nowrap align-middle">
                                                                                    <span
                                                                                        onClick={() => {
                                                                                            const targetLcVal = isPlaceholderLc(brand.lcNo) ? '0000' : brand.lcNo;
                                                                                            const norm = str => (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
                                                                                            const targetBrand = norm(brand.brand);
                                                                                            const entryIndex = (item.brandEntries || []).findIndex(e => {
                                                                                                const bName = norm(e.brandName || e.brand);
                                                                                                const whName = (e.warehouseName || '').trim().toLowerCase();
                                                                                                const bWh = (brand.warehouse || '').trim().toLowerCase();
                                                                                                return bName === targetBrand && !(e.lcNo && e.lcNo.trim()) && (!bWh || !whName || whName === bWh);
                                                                                            });
                                                                                            if (entryIndex >= 0) {
                                                                                                handleLcSelect(targetLcVal, productIndex, entryIndex);
                                                                                            }
                                                                                        }}
                                                                                        className="text-sm text-purple-800 bg-purple-50/60 hover:bg-purple-100 hover:text-purple-900 px-3 py-1 rounded-xl font-bold inline-block cursor-pointer transition-all active:scale-95"
                                                                                        title={isPlaceholderLc(brand.lcNo) ? "Click to select No LC stock (0000)" : "Click to select this LC"}
                                                                                    >
                                                                                        {brand.lcNo || '—'}
                                                                                    </span>
                                                                                </td>
                                                                                <td className="px-5 py-3 text-center whitespace-nowrap align-middle">
                                                                                    <span className={`text-sm px-3 py-1 rounded-xl font-bold border inline-block ${salQty < 0 ? 'text-purple-800 bg-purple-50/60 border-purple-100/60' : 'text-teal-800 bg-teal-50/70 border-teal-200/60'}`}>
                                                                                        {(() => {
                                                                                            const { whole, remainder } = calculatePktRemainder(salQty, brand.packetSize || 30);
                                                                                            return `${whole.toLocaleString('en-US')} - ${Math.abs(Math.round(remainder)).toLocaleString('en-US')} kg`;
                                                                                        })()}
                                                                                    </span>
                                                                                </td>
                                                                                <td className="px-5 py-3 text-center whitespace-nowrap align-middle">
                                                                                    <span className={`text-sm px-3 py-1 rounded-xl font-bold border inline-block ${salQty < 0 ? 'text-purple-800 bg-purple-50/60 border-purple-100/60' : 'text-teal-800 bg-teal-50/70 border-teal-200/60'}`}>
                                                                                        {Math.round(salQty).toLocaleString('en-US')}
                                                                                    </span>
                                                                                </td>
                                                                                <td className="px-5 py-3 text-center whitespace-nowrap align-middle">
                                                                                    <span className={`text-xs px-2.5 py-1 rounded-lg font-bold ${
                                                                                        isPreSold
                                                                                            ? 'bg-blue-50 text-blue-700'
                                                                                            : isPreOrder
                                                                                                ? 'bg-purple-50 text-purple-700'
                                                                                                : isInStock
                                                                                                    ? 'bg-emerald-50 text-emerald-700'
                                                                                                    : 'bg-red-50 text-red-700'
                                                                                    }`}>
                                                                                        {isPreSold ? 'Pre-Sold' : isPreOrder ? 'Pre-Order' : isInStock ? 'In Stock' : 'Out of Stock'}
                                                                                    </span>
                                                                                </td>
                                                                            </tr>
                                                                            {hasMultipleLcs && isLastOfBrandGroup && (
                                                                                <tr className="bg-purple-50/20 border-t border-dashed border-purple-200">
                                                                                    <td></td>
                                                                                    <td className="px-5 py-2 text-xs text-purple-950 font-black uppercase tracking-wider whitespace-nowrap">
                                                                                        {(brand.brand || '-').trim()} TOTAL
                                                                                    </td>
                                                                                    <td></td>
                                                                                    <td className="px-5 py-2 text-center whitespace-nowrap">
                                                                                        <span className="text-xs text-purple-900 font-extrabold bg-purple-100/60 px-3 py-1 rounded-lg inline-block">
                                                                                            {(() => {
                                                                                                const brandGroup = effectiveBrandList.slice(startIdx, startIdx + spanInfo.span);
                                                                                                const totalQty = brandGroup.reduce((sum, b) => {
                                                                                                    const sQ = b.saleableQuantity !== undefined ? (parseFloat(b.saleableQuantity) || 0) : ((parseFloat(b.inHouseQuantity) || 0) - (parseFloat(b.orderQuantity) || 0));
                                                                                                    return sum + Math.max(0, sQ);
                                                                                                }, 0);
                                                                                                const pktSize = brand.packetSize || 30;
                                                                                                const { whole, remainder = 0 } = calculatePktRemainder(totalQty, pktSize);
                                                                                                return `${whole.toLocaleString('en-US')} - ${Math.abs(Math.round(remainder)).toLocaleString('en-US')} kg`;
                                                                                            })()}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="px-5 py-2 text-center whitespace-nowrap">
                                                                                        <span className="text-xs text-purple-900 font-extrabold bg-purple-100/60 px-3 py-1 rounded-lg inline-block">
                                                                                            {(() => {
                                                                                                const brandGroup = effectiveBrandList.slice(startIdx, startIdx + spanInfo.span);
                                                                                                const totalQty = brandGroup.reduce((sum, b) => {
                                                                                                    const sQ = b.saleableQuantity !== undefined ? (parseFloat(b.saleableQuantity) || 0) : ((parseFloat(b.inHouseQuantity) || 0) - (parseFloat(b.orderQuantity) || 0));
                                                                                                    return sum + Math.max(0, sQ);
                                                                                                }, 0);
                                                                                                return Math.round(totalQty).toLocaleString('en-US');
                                                                                            })()}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td></td>
                                                                                </tr>
                                                                            )}
                                                                        </React.Fragment>
                                                                    );
                                                                })}
                                                                <tr className="bg-blue-50/20 border-t border-dashed border-blue-200">
                                                                    <td></td>
                                                                    <td className="px-5 py-2.5 text-xs font-black text-blue-950 uppercase tracking-wider whitespace-nowrap">
                                                                        TOTAL:
                                                                    </td>
                                                                    <td></td>
                                                                    <td className="px-5 py-2.5 text-center whitespace-nowrap">
                                                                        <span className="text-xs text-blue-900 font-extrabold bg-blue-100/60 px-3 py-1 rounded-lg inline-block">
                                                                            {(() => {
                                                                                let totalWhole = effectiveBrandList.reduce((sum, ent) => {
                                                                                    const sQ = ent.saleableQuantity !== undefined ? (parseFloat(ent.saleableQuantity) || 0) : ((parseFloat(ent.inHouseQuantity) || 0) - (parseFloat(ent.orderQuantity) || 0));
                                                                                    return sum + calculatePktRemainder(Math.max(0, sQ), ent.packetSize || 30).whole;
                                                                                }, 0);
                                                                                let totalRem = effectiveBrandList.reduce((sum, ent) => {
                                                                                    const sQ = ent.saleableQuantity !== undefined ? (parseFloat(ent.saleableQuantity) || 0) : ((parseFloat(ent.inHouseQuantity) || 0) - (parseFloat(ent.orderQuantity) || 0));
                                                                                    return sum + calculatePktRemainder(Math.max(0, sQ), ent.packetSize || 30).remainder;
                                                                                }, 0);
                                                                                const pktSize = group.packetSize || effectiveBrandList.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                                                                                if (pktSize > 0 && Math.abs(totalRem) >= pktSize) {
                                                                                    const extra = Math.floor(Math.abs(totalRem) / pktSize);
                                                                                    totalWhole += totalRem >= 0 ? extra : -extra;
                                                                                    totalRem = totalRem % pktSize;
                                                                                }
                                                                                return `${totalWhole.toLocaleString('en-US')}${totalRem !== 0 ? ` - ${Math.abs(Math.round(totalRem)).toLocaleString('en-US')} kg` : ''}`;
                                                                            })()}
                                                                        </span>
                                                                    </td>
                                                                    <td className="px-5 py-2.5 text-center whitespace-nowrap">
                                                                        <span className="text-xs text-blue-900 font-extrabold bg-blue-100/60 px-3 py-1 rounded-lg inline-block">
                                                                            {(() => {
                                                                                const totalQty = effectiveBrandList.reduce((sum, ent) => {
                                                                                    const sQ = ent.saleableQuantity !== undefined ? (parseFloat(ent.saleableQuantity) || 0) : ((parseFloat(ent.inHouseQuantity) || 0) - (parseFloat(ent.orderQuantity) || 0));
                                                                                    return sum + Math.max(0, sQ);
                                                                                }, 0);
                                                                                return Math.round(totalQty).toLocaleString('en-US');
                                                                            })()}
                                                                        </span>
                                                                    </td>
                                                                    <td></td>
                                                                </tr>
                                                            </tbody>
                                                        </table>
                                                    </div>

                                                    {/* Mobile Card View */}
                                                    <div className="md:hidden divide-y divide-gray-100">
                                                        <div className="px-4 py-3 bg-gray-50/80 flex items-center justify-between">
                                                            <div className="flex items-center gap-1.5 min-w-0">
                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Product:</span>
                                                                <span className="text-xs font-black text-gray-900 uppercase truncate">{group.productName}</span>
                                                            </div>
                                                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider shrink-0">Available Stock</span>
                                                        </div>
                                                        {effectiveBrandList.map((brand, bIdx) => {
                                                            let startIdx = bIdx;
                                                            while (startIdx > 0 && brandSpans[startIdx]?.span === 0) {
                                                                startIdx--;
                                                            }
                                                            const spanInfo = brandSpans[startIdx] || { span: 1 };
                                                            const isLastOfBrandGroup = bIdx === startIdx + spanInfo.span - 1;
                                                            const hasMultipleLcs = spanInfo.span > 1;
                                                            const salQty = brand.saleableQuantity !== undefined
                                                                ? (parseFloat(brand.saleableQuantity) || 0)
                                                                : ((parseFloat(brand.inHouseQuantity) || 0) - (parseFloat(brand.orderQuantity) || 0));
                                                            const isPreSold = Math.round(brand.inHouseQuantity || 0) < 0 && (brand.orderQuantity || 0) <= 0;
                                                            const isPreOrder = Math.round(salQty) < 0;
                                                            const isInStock = Math.round(brand.inHouseQuantity || 0) > 0;
                                                            const { whole, remainder } = calculatePktRemainder(salQty, brand.packetSize || 30);

                                                            return (
                                                                <React.Fragment key={bIdx}>
                                                                    <div className="p-3.5 space-y-2.5 bg-white">
                                                                        <div className="flex items-center justify-between gap-2">
                                                                            <span className="font-bold text-gray-900 text-xs truncate">{(brand.brand || '-').trim()}</span>
                                                                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                                                                isPreSold ? 'bg-blue-50 text-blue-700' :
                                                                                isPreOrder ? 'bg-purple-50 text-purple-700' :
                                                                                isInStock ? 'bg-emerald-50 text-emerald-700' :
                                                                                'bg-red-50 text-red-700'
                                                                            }`}>
                                                                                {isPreSold ? 'Pre-Sold' : isPreOrder ? 'Pre-Order' : isInStock ? 'In Stock' : 'Out of Stock'}
                                                                            </span>
                                                                        </div>

                                                                        <div className="flex items-center justify-between gap-2">
                                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">LC No</span>
                                                                            <span
                                                                                onClick={() => {
                                                                                    const targetLcVal = isPlaceholderLc(brand.lcNo) ? '0000' : brand.lcNo;
                                                                                    const norm = str => (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
                                                                                    const targetBrand = norm(brand.brand);
                                                                                    const entryIndex = (item.brandEntries || []).findIndex(e => {
                                                                                        const bName = norm(e.brandName || e.brand);
                                                                                        const whName = (e.warehouseName || '').trim().toLowerCase();
                                                                                        const bWh = (brand.warehouse || '').trim().toLowerCase();
                                                                                        return bName === targetBrand && !(e.lcNo && e.lcNo.trim()) && (!bWh || !whName || whName === bWh);
                                                                                    });
                                                                                    if (entryIndex >= 0) {
                                                                                        handleLcSelect(targetLcVal, productIndex, entryIndex);
                                                                                    }
                                                                                }}
                                                                                className="text-xs text-purple-800 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 rounded-xl font-bold cursor-pointer transition-all active:scale-95 inline-flex items-center gap-1.5"
                                                                                title={isPlaceholderLc(brand.lcNo) ? "Click to select No LC stock (0000)" : "Click to select this LC"}
                                                                            >
                                                                                <span>{brand.lcNo || '—'}</span>
                                                                                <span className="text-[9px] text-purple-600 font-semibold">(tap to select)</span>
                                                                            </span>
                                                                        </div>

                                                                        <div className="grid grid-cols-2 gap-2 pt-0.5 text-center">
                                                                            <div className="bg-teal-50/60 border border-teal-200/60 rounded-xl p-2">
                                                                                <span className="text-[9px] font-bold text-teal-800 uppercase tracking-widest block mb-0.5">Saleable Bag</span>
                                                                                <span className="text-xs font-bold text-teal-900">
                                                                                    {whole.toLocaleString('en-US')} - {Math.abs(Math.round(remainder)).toLocaleString('en-US')} kg
                                                                                </span>
                                                                            </div>
                                                                            <div className="bg-teal-50/60 border border-teal-200/60 rounded-xl p-2">
                                                                                <span className="text-[9px] font-bold text-teal-800 uppercase tracking-widest block mb-0.5">Saleable QTY</span>
                                                                                <span className="text-xs font-black text-teal-900">
                                                                                    {Math.round(salQty).toLocaleString('en-US')} kg
                                                                                </span>
                                                                            </div>
                                                                        </div>
                                                                    </div>

                                                                    {hasMultipleLcs && isLastOfBrandGroup && (
                                                                        <div className="bg-purple-50/30 border-t border-dashed border-purple-200 px-3.5 py-2.5 flex items-center justify-between text-xs">
                                                                            <span className="text-[11px] text-purple-950 font-black uppercase tracking-wider">
                                                                                {(brand.brand || '-').trim()} TOTAL
                                                                            </span>
                                                                            <div className="flex items-center gap-2">
                                                                                {(() => {
                                                                                    const brandGroup = effectiveBrandList.slice(startIdx, startIdx + spanInfo.span);
                                                                                    const totalQty = brandGroup.reduce((sum, b) => {
                                                                                        const sQ = b.saleableQuantity !== undefined ? (parseFloat(b.saleableQuantity) || 0) : ((parseFloat(b.inHouseQuantity) || 0) - (parseFloat(b.orderQuantity) || 0));
                                                                                        return sum + Math.max(0, sQ);
                                                                                    }, 0);
                                                                                    const pktSize = brand.packetSize || 30;
                                                                                    const { whole: tW, remainder: tR = 0 } = calculatePktRemainder(totalQty, pktSize);
                                                                                    return (
                                                                                        <React.Fragment>
                                                                                            <span className="text-xs text-purple-900 font-extrabold bg-purple-100/70 px-2 py-0.5 rounded-lg">
                                                                                                {tW.toLocaleString('en-US')} - {Math.abs(Math.round(tR)).toLocaleString('en-US')} kg
                                                                                            </span>
                                                                                            <span className="text-xs text-purple-900 font-black bg-purple-100/70 px-2 py-0.5 rounded-lg">
                                                                                                {Math.round(totalQty).toLocaleString('en-US')} kg
                                                                                            </span>
                                                                                        </React.Fragment>
                                                                                    );
                                                                                })()}
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                </React.Fragment>
                                                            );
                                                        })}

                                                        {/* Product Grand Total Row on Mobile */}
                                                        <div className="bg-blue-50/40 border-t border-blue-200 px-3.5 py-2.5 flex items-center justify-between text-xs">
                                                            <span className="text-xs font-black text-blue-950 uppercase tracking-wider">
                                                                TOTAL:
                                                            </span>
                                                            <div className="flex items-center gap-2">
                                                                {(() => {
                                                                    let totalWhole = effectiveBrandList.reduce((sum, ent) => {
                                                                        const sQ = ent.saleableQuantity !== undefined ? (parseFloat(ent.saleableQuantity) || 0) : ((parseFloat(ent.inHouseQuantity) || 0) - (parseFloat(ent.orderQuantity) || 0));
                                                                        return sum + calculatePktRemainder(Math.max(0, sQ), ent.packetSize || 30).whole;
                                                                    }, 0);
                                                                    let totalRem = effectiveBrandList.reduce((sum, ent) => {
                                                                        const sQ = ent.saleableQuantity !== undefined ? (parseFloat(ent.saleableQuantity) || 0) : ((parseFloat(ent.inHouseQuantity) || 0) - (parseFloat(ent.orderQuantity) || 0));
                                                                        return sum + calculatePktRemainder(Math.max(0, sQ), ent.packetSize || 30).remainder;
                                                                    }, 0);
                                                                    const pktSize = group.packetSize || effectiveBrandList.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                                                                    if (pktSize > 0 && Math.abs(totalRem) >= pktSize) {
                                                                        const extra = Math.floor(Math.abs(totalRem) / pktSize);
                                                                        totalWhole += totalRem >= 0 ? extra : -extra;
                                                                        totalRem = totalRem % pktSize;
                                                                    }
                                                                    const totalQty = effectiveBrandList.reduce((sum, ent) => {
                                                                        const sQ = ent.saleableQuantity !== undefined ? (parseFloat(ent.saleableQuantity) || 0) : ((parseFloat(ent.inHouseQuantity) || 0) - (parseFloat(ent.orderQuantity) || 0));
                                                                        return sum + Math.max(0, sQ);
                                                                    }, 0);
                                                                    return (
                                                                        <React.Fragment>
                                                                            <span className="text-xs text-blue-900 font-extrabold bg-blue-100/70 px-2 py-0.5 rounded-lg">
                                                                                {totalWhole.toLocaleString('en-US')}{totalRem !== 0 ? ` - ${Math.abs(Math.round(totalRem)).toLocaleString('en-US')} kg` : ''}
                                                                            </span>
                                                                            <span className="text-xs text-blue-900 font-black bg-blue-100/70 px-2 py-0.5 rounded-lg">
                                                                                {Math.round(totalQty).toLocaleString('en-US')} kg
                                                                            </span>
                                                                        </React.Fragment>
                                                                    );
                                                                })()}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                );
                            })()}
                        </div>

                        <div className="flex items-center justify-between bg-blue-50/50 p-4 rounded-xl border border-blue-100">
                            <span className="font-bold text-blue-900 text-sm">Total Order Value:</span>
                            <span className="text-xl font-black text-blue-950">
                                ৳{Math.round(calculateOrderTotal(formData.items)).toLocaleString('en-US')}
                            </span>
                        </div>

                        <div>
                            <label className="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                                Remark
                            </label>
                            <input
                                type="text"
                                name="notes"
                                value={formData.notes || ''}
                                onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                                placeholder="Enter remark..."
                                className="sale-mgmt-input w-full"
                            />
                        </div>

                        {(() => {
                            const deficit = findDeficitEntry(formData.items);
                            if (!deficit) return null;
                            return (
                                <div className="mt-3 px-4 py-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-semibold flex items-center gap-2 animate-in fade-in">
                                    <span>⚠️ Cannot save order: Saleable Wh Stock ({deficit.available.toLocaleString('en-US')} {deficit.unit}) is less than Qty ({deficit.requested.toLocaleString('en-US')} {deficit.unit}) for <strong>{deficit.productName} ({deficit.brandName})</strong>. Select LC No <strong>Advance</strong> to allow pre-orders.</span>
                                </div>
                            );
                        })()}

                        <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
                            <button
                                type="button"
                                onClick={() => setShowForm(false)}
                                className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold text-sm"
                            >
                                Cancel
                            </button>
                            {(() => {
                                const deficit = findDeficitEntry(formData.items);
                                return (
                                    <button
                                        type="submit"
                                        disabled={isSubmitting}
                                        title={deficit ? `Cannot save: Saleable Wh Stock is less than Qty for ${deficit.productName} (${deficit.brandName}). Allowed only when LC No is Advance.` : undefined}
                                        className={`px-6 py-2.5 text-white rounded-xl font-bold shadow-lg text-sm transition-all ${deficit ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                                    >
                                        {isSubmitting ? 'Saving...' : editingId ? 'Update Order' : 'Save Order'}
                                    </button>
                                );
                            })()}
                        </div>
                    </form>
                </div>
            )}

            {/* Bulk Actions Bar */}
            {selectedItems.size > 0 && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] animate-in fade-in slide-in-from-bottom-4 duration-300">
                    <div className="bg-white/40 backdrop-blur-2xl border border-white/60 shadow-[0_8px_32px_0_rgba(31,38,135,0.15)] ring-1 ring-white/20 px-4 py-2 rounded-full flex items-center gap-4 overflow-hidden">
                        <div className="absolute inset-0 bg-gradient-to-tr from-blue-50/20 to-white/5 pointer-events-none"></div>
                        <div className="flex items-center gap-2.5 pr-4 border-r border-slate-900/10 relative z-10">
                            <div className="w-7 h-7 rounded-full bg-blue-600 shadow-md flex items-center justify-center font-black text-[11px] text-white border border-white/20">
                                {selectedItems.size}
                            </div>
                            <span className="text-[11px] font-black text-slate-800 tracking-tight">Items Selected</span>
                        </div>
                        <div className="flex items-center gap-2 relative z-10">
                            <button
                                type="button"
                                onClick={handleBulkAccept}
                                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-full text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95"
                            >
                                <CheckIcon className="w-4 h-4" />
                                <span>Bulk Accept</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleBulkReject}
                                className="px-3.5 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-full text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95"
                            >
                                <XIcon className="w-4 h-4" />
                                <span>Bulk Reject</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { if (setSelectedItems) setSelectedItems(new Set()); if (setIsSelectionMode) setIsSelectionMode(false); }}
                                className="px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-900 text-white rounded-full text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95"
                            >
                                <span>Deselect All</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Table Container matching General Sale */}
            {!showForm && (
                <div className="sale-mgmt-table-container">
                    <div className="hidden md:block overflow-x-auto">
                        <table className="sale-mgmt-table">
                            <thead>
                                <tr>
                                    <th className="sale-mgmt-th text-center">
                                        {(isSelectionMode || selectedItems.size > 0) ? (
                                            <input autoComplete="off"
                                                type="checkbox"
                                                checked={getFilteredData.length > 0 && selectedItems.size === getFilteredData.length}
                                                onChange={() => {
                                                    const data = getFilteredData;
                                                    if (selectedItems.size === data.length) {
                                                        if (setSelectedItems) setSelectedItems(new Set());
                                                        if (setIsSelectionMode) setIsSelectionMode(false);
                                                    } else {
                                                        if (setSelectedItems) setSelectedItems(new Set(data.map(s => s._id)));
                                                        if (setIsSelectionMode) setIsSelectionMode(true);
                                                    }
                                                }}
                                                className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                            />
                                        ) : 'SL'}
                                    </th>
                                    <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('date')}>
                                        <div className="flex items-center">Date {renderSortIcon('date')}</div>
                                    </th>

                                    <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('invoiceNo')}>
                                        <div className="flex items-center justify-center">Order No {renderSortIcon('invoiceNo')}</div>
                                    </th>
                                    <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('companyName')}>
                                        <div className="flex items-center">Customer {renderSortIcon('companyName')}</div>
                                    </th>
                                    <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('lcNo')}>
                                        <div className="flex items-center">LC No {renderSortIcon('lcNo')}</div>
                                    </th>
                                    <th className="sale-mgmt-th">Product</th>
                                    <th className="sale-mgmt-th">Brand</th>
                                    <th className="sale-mgmt-th">Warehouse</th>
                                    {showBag && <th className="sale-mgmt-th text-center font-bold">Order Bag</th>}
                                    {showQty && <th className="sale-mgmt-th text-center font-bold">Quantity</th>}
                                    <th className="sale-mgmt-th text-center font-bold">Rate</th>
                                    <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('totalAmount')}>
                                        <div className="flex items-center justify-center">Total {renderSortIcon('totalAmount')}</div>
                                    </th>
                                    <th className="sale-mgmt-th text-center font-bold">Delivered</th>
                                    <th className="sale-mgmt-th text-center font-bold">Remain</th>
                                    <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('status')}>
                                        <div className="flex items-center justify-center">Status {renderSortIcon('status')}</div>
                                    </th>
                                    {canShowEntryBy && <th className="sale-mgmt-th text-center">Entry By</th>}
                                    <th className="sale-mgmt-th text-center">Actions</th>
                                </tr>
                            </thead>

                                <tbody className="divide-y divide-gray-50">
                                {isLoading ? (
                                    <tr><td colSpan={16 + (canShowEntryBy ? 1 : 0)} className="px-3 py-20 text-center text-gray-400 font-medium">Loading orders...</td></tr>
                                ) : getFilteredData.length === 0 ? (
                                    <tr><td colSpan={16 + (canShowEntryBy ? 1 : 0)} className="px-3 py-20 text-center text-gray-400 font-medium">No order records found</td></tr>
                                ) : paginatedOrders.map((order, index) => {
                                    const sl = (currentPage - 1) * pageSize + index + 1;
                                    const { deliveryMap, totalOrderedQty, totalDeliveredQty, statusText, statusBadgeClass } = computeOrderFulfillment(order, allSalesRecords, returnsList);
                                    const totalAmt = calculateOrderTotal(order.items);
                                    const allEntriesCount = (order.items || []).reduce((acc, item) => acc + Math.max(1, (item.brandEntries || []).length), 0);
                                    const isRequested = (order.status || '').toLowerCase() === 'requested';
                                    const isEditRequested = order.isEdited === true && !isRequested;

                                    return (
                                        <tr
                                            key={order._id}
                                            onMouseDown={() => startLongPress && startLongPress(order._id)}
                                            onMouseUp={endLongPress}
                                            onMouseLeave={endLongPress}
                                            onTouchStart={() => startLongPress && startLongPress(order._id)}
                                            onTouchEnd={endLongPress}
                                            onClick={(e) => {
                                                if (isLongPressTriggered && isLongPressTriggered.current) return;
                                                if (e.target.closest('button') || e.target.closest('a') || e.target.closest('input')) return;
                                                if (isSelectionMode || selectedItems.size > 0) {
                                                    toggleSelection(order._id);
                                                }
                                            }}
                                            className={`hover:bg-blue-50/50 transition-all group border-b border-gray-50 last:border-0 align-top ${selectedItems.has(order._id) ? 'bg-blue-50' : ''} ${highlightId && (String(order._id) === String(highlightId) || (order.invoiceNo && String(order.invoiceNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`}
                                            ref={el => { const id = order.invoiceNo || order.orderNo; if (id) rowRefs.current[id] = el; }}
                                                    style={highlightId && (String(order._id) === String(highlightId) || (order.invoiceNo && String(order.invoiceNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}
                                        >
                                            <td className="px-3 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                                                {(isSelectionMode || selectedItems.size > 0) ? (
                                                    <input autoComplete="off"
                                                        type="checkbox"
                                                        checked={selectedItems.has(order._id)}
                                                        onChange={() => toggleSelection(order._id)}
                                                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                    />
                                                ) : (
                                                    <span className="text-gray-400 font-medium">{sl}</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap">
                                                <div className="text-[13px] font-medium text-gray-600">{formatDate(order.date)}</div>
                                            </td>

                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                <div className="text-[13px] font-semibold text-blue-600">
                                                    {(order.orderNo && order.orderNo.toUpperCase().startsWith('ORD')) ? order.orderNo : (order.invoiceNo && order.invoiceNo.toUpperCase().startsWith('ORD')) ? order.invoiceNo : (order.orderNo || order.invoiceNo || '-')}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4 whitespace-nowrap">
                                                <div className="text-[13px] font-semibold text-gray-800">{order.companyName || order.customerName || '-'}</div>
                                            </td>

                                            <td className="px-3 py-4">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            {(item.brandEntries || []).length > 0 ? (
                                                                item.brandEntries.map((b, bIdx) => {
                                                                    const lc = (b.lcNo || item.lcNo || order.lcNo || '').toString().trim();
                                                                    const isMissing = isMissingLcValue(lc);
                                                                    return (
                                                                        <div key={bIdx} className={`text-[13px] whitespace-nowrap ${!isMissing ? 'font-bold text-purple-700' : 'font-semibold text-rose-500'}`}>
                                                                            {!isMissing ? lc : 'Missing LC'}
                                                                        </div>
                                                                    );
                                                                })
                                                            ) : (
                                                                (() => {
                                                                    const lc = (item.lcNo || order.lcNo || '').toString().trim();
                                                                    const isMissing = isMissingLcValue(lc);
                                                                    return (
                                                                        <div className={`text-[13px] whitespace-nowrap ${!isMissing ? 'font-bold text-purple-700' : 'font-semibold text-rose-500'}`}>
                                                                            {!isMissing ? lc : 'Missing LC'}
                                                                        </div>
                                                                    );
                                                                })()
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            <div className="text-[13px] font-semibold text-gray-800 whitespace-nowrap">{item.productName || '-'}</div>
                                                            {(item.brandEntries || []).slice(1).map((_, bIdx) => (
                                                                <div key={bIdx} className="text-[13px] opacity-0 pointer-events-none select-none">&nbsp;</div>
                                                            ))}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            {(item.brandEntries || []).length > 0 ? (
                                                                item.brandEntries.map((b, bIdx) => (
                                                                    <div key={bIdx} className="text-[13px] font-medium text-gray-700 whitespace-nowrap">
                                                                        {b.brandName || b.brand || '-'}
                                                                    </div>
                                                                ))
                                                            ) : (
                                                                <div className="text-[13px] font-medium text-gray-600">-</div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            {(item.brandEntries || []).length > 0 ? (
                                                                item.brandEntries.map((b, bIdx) => (
                                                                    <div key={bIdx} className="text-[13px] font-medium text-gray-600 whitespace-nowrap">
                                                                        {b.warehouseName || b.warehouse || '-'}
                                                                    </div>
                                                                ))
                                                            ) : (
                                                                <div className="text-[13px] font-medium text-gray-600">-</div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            {showBag && (
                                                <td className="px-3 py-4 text-center">
                                                    <div className="flex flex-col gap-2">
                                                        {(order.items || []).map((item, i) => (
                                                            <div key={i} className="flex flex-col gap-1">
                                                                {(item.brandEntries || []).length > 0 ? (
                                                                    item.brandEntries.map((b, bIdx) => {
                                                                        const pktSize = parseFloat(b.packetSize) || parseFloat(item.packetSize) || 30;
                                                                        const p = parseFloat(b.bag || b.packet || 0) || (parseFloat(b.quantity || b.qty || 0) / pktSize);
                                                                        return (
                                                                            <div key={bIdx} className="text-[13px] font-bold text-purple-700 whitespace-nowrap">
                                                                                {Math.round(p).toLocaleString('en-US')} Bag
                                                                            </div>
                                                                        );
                                                                    })
                                                                ) : (
                                                                    <div className="text-[13px] font-bold text-purple-700">-</div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </td>
                                            )}

                                            {showQty && (
                                                <td className="px-3 py-4 text-center">
                                                    <div className="flex flex-col gap-2">
                                                        {(order.items || []).map((item, i) => (
                                                            <div key={i} className="flex flex-col gap-1">
                                                                {(item.brandEntries || []).length > 0 ? (
                                                                    item.brandEntries.map((b, bIdx) => {
                                                                        const pktSize = parseFloat(b.packetSize) || parseFloat(item.packetSize) || 30;
                                                                        const q = parseFloat(b.quantity || b.qty || 0) || (parseFloat(b.bag || b.packet || 0) * pktSize);
                                                                        return (
                                                                            <div key={bIdx} className="text-[13px] font-bold text-orange-800 whitespace-nowrap">
                                                                                {Math.round(q).toLocaleString('en-US')} kg
                                                                            </div>
                                                                        );
                                                                    })
                                                                ) : (
                                                                    <div className="text-[13px] font-bold text-orange-800">-</div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </td>
                                            )}

                                            <td className="px-3 py-4 text-center">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            {(item.brandEntries || []).length > 0 ? (
                                                                item.brandEntries.map((b, bIdx) => (
                                                                    <div key={bIdx} className="text-[13px] font-bold text-gray-700 whitespace-nowrap">
                                                                        {b.rate ? `৳${parseFloat(b.rate).toLocaleString('en-US')}` : '-'}
                                                                    </div>
                                                                ))
                                                            ) : (
                                                                <div className="text-[13px] font-bold text-gray-700">-</div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                {allEntriesCount > 1 ? (
                                                    <div className="flex flex-col gap-2">
                                                        {(order.items || []).map((item, i) => (
                                                            <div key={i} className="flex flex-col gap-1">
                                                                {(item.brandEntries || []).length > 0 ? (
                                                                    item.brandEntries.map((b, bIdx) => {
                                                                        const qty = parseFloat(b.quantity) || 0;
                                                                        const rate = parseFloat(b.rate) || 0;
                                                                        const amt = parseFloat(b.amount) || (qty * rate);
                                                                        return (
                                                                            <div key={bIdx} className="text-[13px] font-bold text-gray-900 whitespace-nowrap">
                                                                                ৳{amt.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                                            </div>
                                                                        );
                                                                    })
                                                                ) : (
                                                                    <div className="text-[13px] font-bold text-gray-900 whitespace-nowrap">-</div>
                                                                )}
                                                            </div>
                                                        ))}
                                                        <div className="border-t border-gray-300 pt-1 text-[13px] font-black text-emerald-700 whitespace-nowrap">
                                                            ৳{totalAmt.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="text-[13px] font-black text-emerald-700 whitespace-nowrap">
                                                        ৳{totalAmt.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                    </div>
                                                )}
                                            </td>

                                            <td className="px-3 py-4 text-center">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            {(item.brandEntries || []).length > 0 ? (
                                                                item.brandEntries.map((b, bIdx) => {
                                                                    const itemDelivery = deliveryMap[`${i}_${bIdx}`] || { deliveredQty: 0, remainQty: 0 };
                                                                    const finalQty = itemDelivery.deliveredQty;
                                                                    const labelStr = finalQty > 0 ? `${Math.round(finalQty).toLocaleString('en-US')} kg` : '-';

                                                                    return (
                                                                        <div key={bIdx} className="text-[13px] font-bold text-blue-700 whitespace-nowrap">
                                                                            {labelStr}
                                                                        </div>
                                                                    );
                                                                })
                                                            ) : (
                                                                <div className="text-[13px] font-bold text-gray-400">-</div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4 text-center">
                                                <div className="flex flex-col gap-2">
                                                    {(order.items || []).map((item, i) => (
                                                        <div key={i} className="flex flex-col gap-1">
                                                            {(item.brandEntries || []).length > 0 ? (
                                                                item.brandEntries.map((b, bIdx) => {
                                                                    const itemDelivery = deliveryMap[`${i}_${bIdx}`] || { deliveredQty: 0, remainQty: 0 };
                                                                    const remainQty = itemDelivery.remainQty;
                                                                    const labelStr = remainQty > 0 ? `${Math.round(remainQty).toLocaleString('en-US')} kg` : '0 kg';

                                                                    return (
                                                                        <div key={bIdx} className={`text-[13px] font-bold whitespace-nowrap ${remainQty > 0 ? 'text-amber-700' : 'text-gray-400'}`}>
                                                                            {labelStr}
                                                                        </div>
                                                                    );
                                                                })
                                                            ) : (
                                                                <div className="text-[13px] font-bold text-gray-400">-</div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-3 py-4 text-center whitespace-nowrap">
                                                <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border ${statusBadgeClass}`}>
                                                    {order.isEdited === true && (order.status || '').toLowerCase() !== 'requested' && (
                                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mr-1"></span>
                                                    )}
                                                    {statusText}
                                                </span>
                                            </td>

                                            {canShowEntryBy && (
                                                <td className="px-3 py-4 whitespace-nowrap text-center">
                                                    <div className="flex flex-col items-center gap-0.5">
                                                        <span className="text-xs font-semibold text-gray-700">
                                                            {getEntryByFirstName(order)}
                                                        </span>
                                                        {(order.editedBy || order.editedByName || order.editRequestedBy) &&
                                                         (order.editedBy || '').toLowerCase() !== 'admin' &&
                                                         (order.editedByName || '').toLowerCase() !== 'admin' && (
                                                            <span className="text-[10px] text-amber-600 font-medium">
                                                                ✎ {getEditedByFirstName(order)}
                                                            </span>
                                                        )}
                                                        {order.smApprovedByName && (
                                                            <span className="text-[10px] text-blue-600 font-medium" title="1st Approval">
                                                                ✓ {getFirstNameFromIdentifier(order.smApprovedByName || order.smApprovedBy)}
                                                            </span>
                                                        )}
                                                        {(order.approvedByName || order.approvedBy || order.acceptedByName || order.acceptedBy) && (
                                                            <span className="text-[10px] text-emerald-600 font-semibold" title="Approval">
                                                                ✓✓ {getFirstNameFromIdentifier(order.approvedByName || order.approvedBy || order.acceptedByName || order.acceptedBy)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                            )}

                                            <td className="px-3 py-4 text-center whitespace-nowrap">
                                                <div className="flex items-center justify-center gap-1.5">
                                                    <button
                                                        onClick={() => setViewRecord(order)}
                                                        className="text-gray-400 hover:text-blue-600 transition-colors p-1"
                                                        title="View Details"
                                                    >
                                                        <EyeIcon className="w-5 h-5" />
                                                    </button>
                                                    {canUserEditOrder(order) && (
                                                        <button
                                                            onClick={() => handleEdit(order)}
                                                            className="text-gray-400 hover:text-blue-600 transition-colors p-1"
                                                            title="Edit Order"
                                                        >
                                                            <EditIcon className="w-5 h-5" />
                                                        </button>
                                                    )}
                                                    {(isRequested ? canApprove : (order.isEdited === true && (canApproveEditRequest || canApprove))) && (() => {
                                                        const missingLc = isOrderMissingLc(order);
                                                        return (
                                                            <>
                                                                <button
                                                                    onClick={() => {
                                                                        if (missingLc) {
                                                                            showAlertModal('Cannot Accept Order', `Cannot accept order ${order.orderNo || order.invoiceNo || ''}: LC No is missing. Please edit the order to select an LC No before accepting.`, 'danger');
                                                                            return;
                                                                        }
                                                                        handleStatusUpdate(order, 'Accepted');
                                                                    }}
                                                                    className={`p-1 transition-colors ${missingLc ? 'text-gray-300 hover:text-amber-500 cursor-not-allowed' : 'text-gray-400 hover:text-emerald-600'}`}
                                                                    title={missingLc ? "Cannot accept: LC No is missing (Please edit to select LC No)" : "Accept Order / Edit"}
                                                                >
                                                                    <CheckIcon className="w-5 h-5" />
                                                                </button>
                                                                <button
                                                                    onClick={() => handleStatusUpdate(order, 'Rejected')}
                                                                    className="text-gray-400 hover:text-red-600 transition-colors p-1"
                                                                    title="Reject Order / Edit"
                                                                >
                                                                    <XIcon className="w-5 h-5" />
                                                                </button>
                                                            </>
                                                        );
                                                    })()}
                                                    {!isRequested && !order.isEdited && canDelete && (
                                                        <button
                                                            onClick={() => handleDeleteOrder(order)}
                                                            className="text-gray-400 hover:text-red-600 transition-colors p-1"
                                                            title="Delete Order"
                                                        >
                                                            <TrashIcon className="w-5 h-5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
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
                        ) : getFilteredData.length > 0 ? (
                            paginatedOrders.map((order, idx) => {
                                const { deliveryMap, statusText, statusBadgeClass } = computeOrderFulfillment(order, allSalesRecords, returnsList);
                                const totalAmt = calculateOrderTotal(order.items);
                                const isRequested = (order.status || '').toLowerCase() === 'requested';
                                const isEditRequested = order.isEdited === true && !isRequested;
                                const cardKey = order._id || idx;
                                const isExpanded = expandedMobileCardId === cardKey;

                                const paid = parseFloat(order.paidAmount) || 0;
                                const due = !isNaN(parseFloat(order.dueAmount)) ? parseFloat(order.dueAmount) : Math.max(0, totalAmt - paid);

                                const orderDisplayNo = (order.orderNo && order.orderNo.toUpperCase().startsWith('ORD'))
                                    ? order.orderNo
                                    : (order.invoiceNo && order.invoiceNo.toUpperCase().startsWith('ORD'))
                                    ? order.invoiceNo
                                    : (order.orderNo || order.invoiceNo || '—');

                                // Collect all order brand entries
                                const orderEntries = [];
                                (order.items || []).forEach((item, itemIdx) => {
                                    const pName = item.productName || item.product || '—';
                                    const entries = (item.brandEntries && item.brandEntries.length > 0)
                                        ? item.brandEntries
                                        : [{
                                            brand: item.brand || item.brandName || '—',
                                            warehouse: item.warehouseName || item.warehouse || order.warehouse || '—',
                                            bag: item.bag || item.packet || 0,
                                            qty: item.quantity || item.qty || 0,
                                            rate: item.rate || item.unitPrice || 0,
                                            amount: item.amount || item.totalAmount || 0,
                                            packetSize: item.packetSize || 30
                                        }];

                                    entries.forEach((b, bIdx) => {
                                        const pktSize = parseFloat(b.packetSize) || parseFloat(item.packetSize) || 30;
                                        const bQty = parseFloat(b.quantity || b.qty || 0) || (parseFloat(b.bag || b.packet || 0) * pktSize);
                                        const bBag = parseFloat(b.bag || b.packet || 0) || (pktSize > 0 ? bQty / pktSize : 0);
                                        const bRate = parseFloat(b.rate || b.unitPrice || 0);
                                        const bAmt = parseFloat(b.amount || b.totalAmount || 0) || (bQty * bRate);

                                        const itemDelivery = deliveryMap[`${itemIdx}_${bIdx}`] || { deliveredQty: 0, remainQty: 0, deliveredBag: 0, remainBag: 0 };

                                        orderEntries.push({
                                            productName: pName,
                                            brand: b.brandName || b.brand || '—',
                                            lcNo: b.lcNo || item.lcNo || order.lcNo || '',
                                            warehouse: b.warehouseName || b.warehouse || order.warehouse || '—',
                                            bag: bBag,
                                            qty: bQty,
                                            rate: bRate,
                                            amount: bAmt,
                                            deliveredQty: itemDelivery.deliveredQty || 0,
                                            remainQty: itemDelivery.remainQty !== undefined ? itemDelivery.remainQty : Math.max(0, bQty - (itemDelivery.deliveredQty || 0)),
                                            deliveredBag: itemDelivery.deliveredBag || 0,
                                            remainBag: itemDelivery.remainBag !== undefined ? itemDelivery.remainBag : Math.max(0, bBag - (itemDelivery.deliveredBag || 0))
                                        });
                                    });
                                });

                                return (
                                    <div
                                        key={cardKey}
                                        onMouseDown={() => startLongPress && startLongPress(order._id)}
                                        onMouseUp={endLongPress}
                                        onMouseLeave={endLongPress}
                                        onTouchStart={() => startLongPress && startLongPress(order._id)}
                                        onTouchEnd={endLongPress}
                                        onClick={() => {
                                            if (isLongPressTriggered && isLongPressTriggered.current) return;
                                            if (isSelectionMode || selectedItems.size > 0) {
                                                toggleSelection(order._id);
                                            } else {
                                                toggleCardExpansion(cardKey);
                                            }
                                        }}
                                        className={`bg-white border rounded-2xl overflow-hidden shadow-sm select-none transition-all duration-200 cursor-pointer ${
                                            selectedItems.has(order._id) ? 'ring-2 ring-blue-500 bg-blue-50/20' : ''
                                        } ${
                                            isExpanded ? 'border-blue-200 ring-2 ring-blue-500/10 shadow-md' : 'border-gray-200 hover:border-gray-300'
                                        }`}
                                    >
                                        {/* Card Header (Always Visible) */}
                                        <div className={`bg-gray-50/70 px-3.5 py-2.5 flex flex-col gap-1.5 transition-colors ${isExpanded ? 'border-b border-gray-100 bg-blue-50/20' : ''}`}>
                                            {/* Line 1: Order No & Status Badge */}
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    {(isSelectionMode || selectedItems.size > 0) ? (
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedItems.has(order._id)}
                                                            onChange={() => toggleSelection(order._id)}
                                                            onClick={(e) => e.stopPropagation()}
                                                            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                        />
                                                    ) : (
                                                        <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                                                            #{idx + 1}
                                                        </span>
                                                    )}
                                                    <span className="text-xs font-black text-blue-600 truncate">
                                                        {orderDisplayNo}
                                                    </span>
                                                </div>
                                                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass}`}>
                                                    {isEditRequested && (
                                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mr-1"></span>
                                                    )}
                                                    {statusText}
                                                </span>
                                            </div>

                                            {/* Line 2: Date on top of Customer on left & Total Amount on right */}
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex-1 min-w-0 pr-2">
                                                    <div className="text-[10px] font-bold text-gray-400 tracking-wider">
                                                        {formatDate(order.date)}
                                                    </div>
                                                    <div className="font-black text-gray-900 text-sm tracking-tight truncate">
                                                        {order.companyName || order.customerName || '—'}
                                                    </div>
                                                </div>
                                                <div className="shrink-0 text-right">
                                                    <span className="font-black text-blue-600 text-sm">
                                                        ৳{Number(totalAmt || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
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
                                                        Products ({orderEntries.length})
                                                    </div>
                                                    {orderEntries.map((e, eIdx) => (
                                                        <div key={eIdx} className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Product:</span>
                                                                <span className="font-bold text-gray-900 text-right">{e.productName}</span>
                                                            </div>
                                                            {e.lcNo && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">LC No:</span>
                                                                    <span className="font-bold text-purple-700 text-right">{e.lcNo}</span>
                                                                </div>
                                                            )}
                                                            {e.brand && e.brand !== '—' && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Brand:</span>
                                                                    <span className="font-bold text-gray-800 text-right">{e.brand}</span>
                                                                </div>
                                                            )}
                                                            {e.warehouse && e.warehouse !== '—' && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Warehouse:</span>
                                                                    <span className="font-bold text-gray-800 text-right">{e.warehouse}</span>
                                                                </div>
                                                            )}
                                                            {showBag && (
                                                                <>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Order Bag:</span>
                                                                        <span className="font-bold text-purple-700 text-right">{Math.round(e.bag).toLocaleString('en-US')} Bag</span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Delivered Bag:</span>
                                                                        <span className="font-bold text-blue-700 text-right">{e.deliveredBag > 0 ? `${Math.round(e.deliveredBag).toLocaleString('en-US')} Bag` : '—'}</span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Remaining Bag:</span>
                                                                        <span className={`font-bold text-right ${e.remainBag > 0 ? 'text-amber-700' : 'text-gray-400'}`}>
                                                                            {e.remainBag > 0 ? `${Math.round(e.remainBag).toLocaleString('en-US')} Bag` : '0 Bag'}
                                                                        </span>
                                                                    </div>
                                                                </>
                                                            )}
                                                            {showQty && (
                                                                <>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Order Qty:</span>
                                                                        <span className="font-bold text-orange-800 text-right">{Math.round(e.qty).toLocaleString('en-US')} kg</span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Delivered:</span>
                                                                        <span className="font-bold text-blue-700 text-right">{e.deliveredQty > 0 ? `${Math.round(e.deliveredQty).toLocaleString('en-US')} kg` : '—'}</span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Remaining:</span>
                                                                        <span className={`font-bold text-right ${e.remainQty > 0 ? 'text-amber-700' : 'text-gray-400'}`}>
                                                                            {e.remainQty > 0 ? `${Math.round(e.remainQty).toLocaleString('en-US')} kg` : '0 kg'}
                                                                        </span>
                                                                    </div>
                                                                </>
                                                            )}
                                                            {e.rate > 0 && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Rate:</span>
                                                                    <span className="font-bold text-gray-900 text-right">৳{Number(e.rate).toLocaleString('en-IN')}{showQty ? '/kg' : ''}</span>
                                                                </div>
                                                            )}
                                                            {orderEntries.length === 1 && (
                                                                <>
                                                                    <div className="flex justify-between items-center pt-1.5 border-t border-gray-200/60">
                                                                        <span className="text-gray-500 font-medium">Paid:</span>
                                                                        <span className="font-bold text-emerald-600 text-right">৳{Number(paid || 0).toLocaleString('en-IN')}</span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center">
                                                                        <span className="text-gray-500 font-medium">Due:</span>
                                                                        <span className={`font-bold text-right ${due > 0 ? 'text-rose-600' : 'text-gray-700'}`}>৳{Number(due || 0).toLocaleString('en-IN')}</span>
                                                                    </div>
                                                                </>
                                                            )}
                                                        </div>
                                                    ))}

                                                    {orderEntries.length > 1 && (
                                                        <div className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Paid:</span>
                                                                <span className="font-bold text-emerald-600 text-right">৳{Number(paid || 0).toLocaleString('en-IN')}</span>
                                                            </div>
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Due:</span>
                                                                <span className={`font-bold text-right ${due > 0 ? 'text-rose-600' : 'text-gray-700'}`}>৳{Number(due || 0).toLocaleString('en-IN')}</span>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Footer: Entry By & Action Buttons */}
                                                <div className="flex items-center justify-between pt-2 border-t border-gray-100 gap-2">
                                                    <div className="text-[10px] text-gray-500 truncate flex items-center gap-1">
                                                        {canShowEntryBy && (
                                                            <span>By: <strong className="text-gray-700">{getEntryByFirstName(order)}</strong></span>
                                                        )}
                                                        {(order.approvedByName || order.approvedBy || order.acceptedByName || order.acceptedBy) && (
                                                            <span className="text-emerald-600 font-semibold" title="Approval">
                                                                ✓✓ {getFirstNameFromIdentifier(order.approvedByName || order.approvedBy || order.acceptedByName || order.acceptedBy)}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                        <button
                                                            onClick={() => setViewRecord(order)}
                                                            className="p-1.5 text-blue-600 bg-blue-50/80 hover:bg-blue-100 rounded-lg transition-colors"
                                                            title="View Details"
                                                        >
                                                            <EyeIcon className="w-4 h-4" />
                                                        </button>
                                                        {canUserEditOrder(order) && (
                                                            <button
                                                                onClick={() => handleEdit(order)}
                                                                className="p-1.5 text-blue-600 bg-blue-50/80 hover:bg-blue-100 rounded-lg transition-colors"
                                                                title="Edit Order"
                                                            >
                                                                <EditIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        {(isRequested ? canApprove : (order.isEdited === true && (canApproveEditRequest || canApprove))) && (() => {
                                                            const missingLc = isOrderMissingLc(order);
                                                            return (
                                                                <>
                                                                    <button
                                                                        onClick={() => {
                                                                            if (missingLc) {
                                                                                showAlertModal('Cannot Accept Order', `Cannot accept order ${order.orderNo || order.invoiceNo || ''}: LC No is missing. Please edit the order to select an LC No before accepting.`, 'danger');
                                                                                return;
                                                                            }
                                                                            handleStatusUpdate(order, 'Accepted');
                                                                        }}
                                                                        className={`px-2.5 py-1 border rounded-lg text-xs font-bold transition-colors flex items-center gap-1 ${missingLc ? 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border-emerald-200'}`}
                                                                        title={missingLc ? "Cannot accept: LC No is missing (Please edit to select LC No)" : "Accept Order / Edit"}
                                                                    >
                                                                        <CheckIcon className="w-3.5 h-3.5" /> Accept
                                                                    </button>
                                                                    <button
                                                                        onClick={() => handleStatusUpdate(order, 'Rejected')}
                                                                        className="px-2.5 py-1 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                                                                        title="Reject Order / Edit"
                                                                    >
                                                                        <XIcon className="w-3.5 h-3.5" /> Reject
                                                                    </button>
                                                                </>
                                                            );
                                                        })()}
                                                        {!isRequested && !order.isEdited && canDelete && (
                                                            <button
                                                                onClick={() => handleDeleteOrder(order)}
                                                                className="p-1.5 text-rose-600 bg-rose-50/80 hover:bg-rose-100 rounded-lg transition-colors"
                                                                title="Delete Order"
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
                                No order records found.
                            </div>
                        )}
                    </div>

                    <PaginationBar
                        currentPage={currentPage}
                        pageSize={pageSize}
                        totalItems={getFilteredData.length}
                        totalUnfiltered={sales.filter(s => {
                            const sType = (s.saleType || '').toLowerCase();
                            const inv = (s.invoiceNo || '').toLowerCase();
                            const ordNo = (s.orderNo || '').toLowerCase();
                            return sType === 'order' || inv.startsWith('ord') || ordNo.startsWith('ord') || s.isOrderEntry === true;
                        }).length}
                        onPageChange={setCurrentPage}
                        onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
                        pageSizeOptions={['all', 15, 30, 50, 100]}
                        itemName="Orders"
                    />
                </div>
            )}

            {/* View Order Modal */}
            {viewRecord && typeof document !== 'undefined' && document.body && (() => {
                const targetOrderNo = (viewRecord.invoiceNo || viewRecord.orderNo || '').trim().toUpperCase();
                const linkedDelivery = allSalesRecords.find(s => {
                    const ord = (s.orderNo || '').trim().toUpperCase();
                    const inv = (s.invoiceNo || '').trim().toUpperCase();
                    return ord === targetOrderNo && inv !== targetOrderNo && (s.acceptedBy || s.acceptedByName);
                });
                const resolvedAcceptedBy = viewRecord.acceptedBy || viewRecord.acceptedByName || linkedDelivery?.acceptedBy || linkedDelivery?.acceptedByName || viewRecord.approvedByName || viewRecord.approvedBy;
                const resolvedAcceptedByUsername = viewRecord.acceptedByUsername || linkedDelivery?.acceptedByUsername || viewRecord.approvedByUsername;

                return createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setViewRecord(null)}></div>
                    <div className="relative bg-white border border-gray-100 rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden animate-in zoom-in duration-300 z-10">
                        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-50 bg-white">
                            <div className="flex items-center gap-4">
                                <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl border border-blue-100">
                                    <ReceiptIcon className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="text-xl font-bold text-gray-900 tracking-tight">Order Details</h3>
                                    <p className="text-xs text-gray-500 font-medium">{viewRecord.invoiceNo || viewRecord.orderNo || 'No Order Number'}</p>
                                </div>
                            </div>
                            <button onClick={() => setViewRecord(null)} className="p-2 text-gray-400 hover:text-gray-600 rounded-xl border border-gray-100 hover:bg-gray-50 transition-all shadow-sm">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="overflow-y-auto max-h-[70vh] p-6 space-y-6 bg-gray-50/30">
                            <div className="grid grid-cols-2 lg:grid-cols-5 gap-6 p-6 bg-white rounded-2xl border border-gray-100/50 shadow-sm">
                                <div className="space-y-1">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Transaction Date</span>
                                    <div className="text-sm font-bold text-gray-900 flex items-center gap-2">
                                        <div className="w-1.5 h-1.5 rounded-full bg-blue-500"></div>
                                        {formatDate(viewRecord.date)}
                                    </div>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Company Name</span>
                                    <div className="text-sm font-bold text-gray-900 truncate" title={getSafeString(viewRecord.companyName)}>{getSafeString(viewRecord.companyName) || '-'}</div>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Customer</span>
                                    <div className="text-sm font-bold text-gray-900">{getSafeString(viewRecord.customerName) || '-'}</div>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Entry / Audit</span>
                                    <div className="text-xs space-y-0.5">
                                        <div className="font-bold text-gray-900"><span className="text-gray-500 font-normal">Entry:</span> {getDisplayName(viewRecord.requestedByUsername || viewRecord.createdByUsername, viewRecord.requestedBy || viewRecord.createdByName || 'N/A')}</div>
                                        {resolvedAcceptedBy && (
                                            <div className="text-emerald-600 font-semibold"><span className="text-emerald-500 font-normal">Accepted:</span> ✓ {getDisplayName(resolvedAcceptedByUsername, resolvedAcceptedBy)}</div>
                                        )}
                                        {(viewRecord.editedByName || viewRecord.editedBy || viewRecord.editRequestedBy) && (
                                            <div className="text-amber-600 font-medium"><span className="text-amber-500 font-normal">Edited:</span> ✎ {getDisplayName(viewRecord.editedByUsername || viewRecord.editRequestedByUsername, viewRecord.editedByName || viewRecord.editedBy || viewRecord.editRequestedBy)}</div>
                                        )}
                                        {(viewRecord.editApprovedByName || viewRecord.editApprovedBy) && !viewRecord.isEdited && (
                                            <div className="text-purple-600 font-medium"><span className="text-purple-500 font-normal">Edit Approved:</span> ✓✎ {getDisplayName(viewRecord.editApprovedByUsername, viewRecord.editApprovedByName || viewRecord.editApprovedBy)}</div>
                                        )}
                                    </div>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Status / Payment</span>
                                    <div className="flex flex-col gap-1.5">
                                        {(() => {
                                            const modalFulfillment = viewRecord ? computeOrderFulfillment(viewRecord, allSalesRecords, returnsList) : null;
                                            const modalStatusText = modalFulfillment?.statusText || viewRecord.status || 'Completed';
                                            const isModalReturn = modalStatusText === 'Return' || modalStatusText === 'Partial Return';
                                            return (
                                                <div className={`px-2 py-0.5 w-fit rounded text-[10px] font-bold uppercase tracking-wider ${
                                                    modalStatusText === 'Requested' ? 'bg-amber-50 text-amber-600 border border-amber-100' :
                                                    modalStatusText === 'Rejected' ? 'bg-red-50 text-red-600 border border-red-100' :
                                                    isModalReturn ? 'bg-rose-50 text-rose-600 border border-rose-100' :
                                                    modalStatusText === 'Completed' ? 'bg-blue-50 text-blue-600 border border-blue-100' :
                                                    'bg-emerald-50 text-emerald-600 border border-emerald-100'
                                                }`}>
                                                    {modalStatusText}
                                                </div>
                                            );
                                        })()}
                                        <div className={`px-2 py-0.5 w-fit rounded text-[10px] font-bold inline-flex items-center gap-1 ${parseFloat(viewRecord.dueAmount) > 0 ? 'bg-amber-50 text-amber-600 border border-amber-100/50' : 'bg-emerald-50 text-emerald-600 border border-emerald-100/50'}`}>
                                            <div className={`w-1 h-1 rounded-full ${parseFloat(viewRecord.dueAmount) > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}></div>
                                            {parseFloat(viewRecord.dueAmount) > 0 ? 'Partial Pay' : 'Paid in Full'}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-white rounded-2xl border border-gray-100/50 overflow-hidden shadow-sm">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="bg-white border-b border-gray-50 group">
                                            <th className="px-6 py-4 text-[9px] font-black text-gray-400 uppercase tracking-widest w-1/4">Product Description</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-gray-400 uppercase tracking-widest">Brand Information</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-gray-400 uppercase tracking-widest text-right">Qty / Bag</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-gray-400 uppercase tracking-widest text-right">Unit Price</th>
                                            <th className="px-6 py-4 text-[9px] font-black text-gray-400 uppercase tracking-widest text-right">Subtotal</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-50">
                                        {viewRecord.items?.map((product, pIdx) => {
                                            const entries = (product.brandEntries && product.brandEntries.length > 0)
                                                ? product.brandEntries
                                                : [{
                                                    brand: product.brand || '-',
                                                    warehouseName: product.warehouseName || '-',
                                                    bag: product.bag || product.packet || 0,
                                                    quantity: product.quantity || 0,
                                                    unitPrice: product.unitPrice || product.rate || 0,
                                                    totalAmount: product.totalAmount || product.amount || 0
                                                }];
                                            return (
                                                <React.Fragment key={pIdx}>
                                                    <tr className="bg-white transition-colors">
                                                        <td className="px-6 py-5 align-top border-r border-gray-50/50" rowSpan={entries.length ? entries.length + 1 : 1}>
                                                            <div className="flex items-center gap-2">
                                                                <div className="w-1.5 h-4 bg-blue-600 rounded-sm"></div>
                                                                <span className="text-[13px] font-bold text-blue-800">{product.productName || '-'}</span>
                                                            </div>
                                                        </td>
                                                        {!entries.length && (
                                                            <>
                                                                <td className="px-6 py-4"></td>
                                                                <td className="px-6 py-4"></td>
                                                                <td className="px-6 py-4"></td>
                                                                <td className="px-6 py-4"></td>
                                                            </>
                                                        )}
                                                    </tr>
                                                    {entries.map((entry, eIdx) => (
                                                        <tr key={eIdx} className="bg-white hover:bg-gray-50/30 transition-all duration-200">
                                                            <td className="px-6 py-4 align-middle">
                                                                <div className="flex flex-col gap-0.5">
                                                                    <div className="text-[12px] font-bold text-gray-800">{entry.brand || entry.brandName || '-'}</div>
                                                                    {(entry.lcNo || product.lcNo || viewRecord.lcNo) && (
                                                                        <div className="text-[10px] font-bold text-purple-700">LC: {entry.lcNo || product.lcNo || viewRecord.lcNo}</div>
                                                                    )}
                                                                    <div className="text-[9px] font-black text-blue-500 uppercase tracking-wider flex items-center gap-1">
                                                                        <div className="w-1 h-1 rounded-full bg-blue-400"></div>
                                                                        {entry.warehouseName || '-'}
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-4 text-right align-middle">
                                                                <div className="text-[13px] font-bold text-gray-900">
                                                                    {product.uom === 'BAG'
                                                                        ? `${parseFloat(entry.bag || entry.packet || 0).toLocaleString('en-US')} Bag`
                                                                        : `${parseFloat(entry.quantity || 0).toLocaleString('en-US')} kg`}
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-4 text-right align-middle">
                                                                <div className="text-[12px] font-bold text-gray-400">৳{parseFloat(entry.unitPrice || entry.rate || 0).toLocaleString('en-IN')}</div>
                                                            </td>
                                                            <td className="px-6 py-4 text-right align-middle">
                                                                <div className="text-[14px] font-black text-blue-900 group-hover:scale-[1.02] transition-transform origin-right">৳{parseFloat(entry.totalAmount || entry.amount || (parseFloat(entry.quantity || 0) * parseFloat(entry.rate || entry.unitPrice || 0)) || 0).toLocaleString('en-IN')}</div>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </React.Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                                <div className="p-5 bg-orange-50/30 rounded-2xl border border-orange-100/50 group hover:bg-orange-50/50 transition-colors">
                                    <div className="text-[9px] font-black text-orange-400 uppercase tracking-widest mb-1.5">Total Discount</div>
                                    <div className="text-xl font-black text-orange-600 group-hover:scale-[1.02] transition-transform origin-left">৳{parseFloat(viewRecord.discount || 0).toLocaleString('en-IN')}</div>
                                </div>
                                <div className="p-5 bg-emerald-50/30 rounded-2xl border border-emerald-100/50 group hover:bg-emerald-50/50 transition-colors">
                                    <div className="text-[9px] font-black text-emerald-400 uppercase tracking-widest mb-1.5">Truck Fare</div>
                                    <div className="text-xl font-black text-emerald-500 group-hover:scale-[1.02] transition-transform origin-left">৳{parseFloat(viewRecord.paidAmount || 0).toLocaleString('en-IN')}</div>
                                </div>
                                <div className="p-5 bg-[#1a368b] rounded-2xl border border-blue-900 shadow-xl shadow-blue-500/10 group overflow-hidden relative">
                                    <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/20 rounded-full -mr-16 -mt-16 blur-3xl"></div>
                                    <div className="text-[9px] font-black text-blue-200 uppercase tracking-widest mb-1.5 relative z-10">Grand Total Invoice</div>
                                    <div className="text-2xl font-black text-white relative z-10 group-hover:scale-[1.02] transition-transform origin-left tracking-tight">৳{parseFloat(viewRecord.totalAmount || calculateOrderTotal(viewRecord.items) || 0).toLocaleString('en-IN')}</div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            );
        })()}

            {confirmModalConfig && (
                <ConfirmModal
                    isOpen={!!confirmModalConfig}
                    title={confirmModalConfig.title}
                    message={confirmModalConfig.message}
                    type={confirmModalConfig.type}
                    confirmText={confirmModalConfig.confirmText}
                    cancelText={confirmModalConfig.cancelText}
                    onConfirm={confirmModalConfig.onConfirm}
                    onClose={() => setConfirmModalConfig(null)}
                    isSubmitting={isSubmitting}
                />
            )}
        </div>
    );
};

const ConfirmModal = ({ isOpen, onClose, onConfirm, title, message, type = 'danger', confirmText = 'Confirm', cancelText = 'Cancel', isSubmitting = false }) => {
    if (!isOpen || typeof document === 'undefined' || !document.body) return null;

    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-gray-900/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={onClose}>
            <div className="bg-white border border-gray-100 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center transform transition-all animate-in zoom-in-95 duration-200 z-10" onClick={(e) => e.stopPropagation()}>
                <div className={`mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full ${
                    type === 'danger' ? 'bg-red-100 text-red-600' :
                    type === 'success' ? 'bg-emerald-100 text-emerald-600' : 'bg-blue-100 text-blue-600'
                }`}>
                    {type === 'danger' ? (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                    ) : (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                        </svg>
                    )}
                </div>
                <h3 className="text-lg font-bold text-gray-900 mb-2">{title}</h3>
                <p className="text-sm text-gray-500 mb-6">{message}</p>
                <div className="flex gap-3">
                    {cancelText && (
                        <button
                            onClick={onClose}
                            disabled={isSubmitting}
                            className="flex-1 px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold transition-all text-sm disabled:opacity-50"
                        >
                            {cancelText}
                        </button>
                    )}
                    <button
                        onClick={onConfirm || onClose}
                        disabled={isSubmitting}
                        className={`flex-1 px-4 py-2 text-white rounded-xl font-bold transition-all text-sm shadow-md disabled:opacity-50 ${
                            type === 'danger' ? 'bg-red-600 hover:bg-red-700' :
                            type === 'success' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'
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

export default React.memo(OrderManagement);
