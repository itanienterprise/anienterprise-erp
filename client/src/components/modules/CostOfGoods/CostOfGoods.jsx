import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { EditIcon, TrashIcon, EyeIcon, XIcon, BoxIcon, SearchIcon, PlusIcon, FunnelIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, PrinterIcon, CheckIcon, ArrowUpRightIcon, LCManagerIcon } from '../../Icons';
import { API_BASE_URL, SortIcon, formatDate } from '../../../utils/helpers';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight } from '../../../utils/notifNavigation';
import './CostOfGoods.css';
import { hasPermission } from '../../../utils/permissionHelper';
import CustomDatePicker from '../../shared/CustomDatePicker';
import TableScrollNav from '../../shared/TableScrollNav';
import { generateCostOfGoodsReportPDF } from '../../../utils/pdfGenerator';
import { generateCostOfGoodsReportExcel } from '../../../utils/excelGenerator';
import ReportFormatModal from '../../shared/ReportFormatModal';
import { ViewDetailsModal } from '../LCManagement/LCManagement';

const normalizeLcKey = (val) => String(val || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
const normalizeInvoiceKey = (val) => String(val || '').trim().toLowerCase();
const isPurchaseReceiveStock = (item) => {
    if (!item) return false;
    if (item.purchaseReceiveId) return true;
    if (item.requestedBy === 'PurchaseReceive' || item.requestedByUsername === 'PurchaseReceive') return true;
    if (item.isPurchase) return true;
    const lc = (item.lcNo || '').trim().toUpperCase();
    if (lc.startsWith('PUR-') || lc === 'PURCHASE') return true;
    return false;
};

const CostOfGoods = ({
    currentUser,
    isSelectionMode,
    setIsSelectionMode,
    selectedItems,
    setSelectedItems,
    editingId,
    setEditingId,
    onDeleteConfirm,
    addNotification,
    onNavigate,
    highlightId,
}) => {
    const rowRefs = useRef({});
    const isHighlighted = (record) => {
        if (!highlightId || !record) return false;
        const rawH = String(highlightId).trim().toLowerCase();
        const cleanH = rawH.replace(/-/g, '');
        return (
            String(record._id) === String(highlightId).trim() ||
            (record.invoiceNo && String(record.invoiceNo).trim().toLowerCase() === rawH) ||
            (record.dealReceiveId && String(record.dealReceiveId).replace(/-/g, '').trim().toLowerCase() === cleanH) ||
            (record.lcNo && String(record.lcNo).trim().toLowerCase() === rawH)
        );
    };
    const canEdit = hasPermission(currentUser, 'costOfGoods', 'edit');
    const canDelete = hasPermission(currentUser, 'costOfGoods', 'delete');
    const canCreate = hasPermission(currentUser, 'costOfGoods', 'add');

    const [showForm, setShowForm] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitStatus, setSubmitStatus] = useState(null);
    const [records, setRecords] = useState([]);
    const [expandedLc, setExpandedLc] = useState(null);
    const [expandedRecordIds, setExpandedRecordIds] = useState(new Set());
    const [editingGroupRatesLc, setEditingGroupRatesLc] = useState(null);
    const [groupRateForm, setGroupRateForm] = useState({
        rsToDollar: '',
        dollarRateBdt: '',
        initialRsToDollar: '',
        initialDollarRateBdt: '',
        rsWasMixed: false,
        bdtWasMixed: false
    });
    const [isSavingGroupRates, setIsSavingGroupRates] = useState(false);

    const getGroupRateSummary = (recs, field, skipChina = false) => {
        const eligible = skipChina ? recs.filter(r => String(r.country || '').toUpperCase() !== 'CHINA') : recs;
        const vals = eligible
            .map(r => r[field])
            .filter(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (vals.length === 0) return { display: '—', initial: '', isMixed: false };
        const uniqueNums = [...new Set(vals.map(v => Number(parseFloat(v).toFixed(4))))];
        if (uniqueNums.length === 1 && !isNaN(uniqueNums[0])) {
            return { display: String(vals[0]), initial: String(vals[0]), isMixed: false };
        }
        return { display: `${vals[0]} (Mixed)`, initial: String(vals[0]), isMixed: true };
    };

    const handleStartEditGroupRates = (group) => {
        const rsSummary = getGroupRateSummary(group.records, 'rsToDollar', true);
        const bdtSummary = getGroupRateSummary(group.records, 'dollarRateBdt', false);
        setEditingGroupRatesLc(group.lcNo);
        setGroupRateForm({
            rsToDollar: rsSummary.initial,
            dollarRateBdt: bdtSummary.initial,
            initialRsToDollar: rsSummary.initial,
            initialDollarRateBdt: bdtSummary.initial,
            rsWasMixed: rsSummary.isMixed,
            bdtWasMixed: bdtSummary.isMixed
        });
    };

    const handleCancelEditGroupRates = () => {
        setEditingGroupRatesLc(null);
    };

    const handleSaveGroupRates = async (group) => {
        const isChinaOnlyGroup = group.records.length > 0 && group.records.every(r => String(r.country || '').toUpperCase() === 'CHINA');
        const rsValStr = String(groupRateForm.rsToDollar ?? '').trim();
        const bdtValStr = String(groupRateForm.dollarRateBdt ?? '').trim();

        const rsChanged = !isChinaOnlyGroup && rsValStr !== '' && (rsValStr !== groupRateForm.initialRsToDollar || groupRateForm.rsWasMixed);
        const bdtChanged = bdtValStr !== '' && (bdtValStr !== groupRateForm.initialDollarRateBdt || groupRateForm.bdtWasMixed);

        if (!rsChanged && !bdtChanged) {
            setEditingGroupRatesLc(null);
            return;
        }
        if (rsChanged && (isNaN(parseFloat(rsValStr)) || parseFloat(rsValStr) <= 0)) {
            alert('Please enter a valid Rs to Dollar Rate.');
            return;
        }
        if (bdtChanged && (isNaN(parseFloat(bdtValStr)) || parseFloat(bdtValStr) <= 0)) {
            alert('Please enter a valid Dollar Rate BDT.');
            return;
        }

        setIsSavingGroupRates(true);
        try {
            const payload = {
                lcNo: group.lcNo,
                recordIds: group.records.map(r => r._id).filter(Boolean),
                ...(rsChanged ? { rsToDollar: rsValStr } : {}),
                ...(bdtChanged ? { dollarRateBdt: bdtValStr } : {})
            };

            await axios.post(`${API_BASE_URL}/api/cost-of-goods/bulk-update-rates`, payload);

            if (addNotification) {
                const userName = currentUser?.name || currentUser?.username || 'User';
                const parts = [];
                if (rsChanged) parts.push(`Rs to Dollar Rate → ${rsValStr}`);
                if (bdtChanged) parts.push(`Dollar Rate BDT → ৳${bdtValStr}`);
                addNotification(
                    'Cost of Goods Rates Updated',
                    `${parts.join(', ')} updated for all entries of LC No: ${group.lcNo} by ${userName}.`,
                    ['admin', 'incharge', 'sales manager', 'head of sales', 'lc manager'],
                    [],
                    false,
                    'cost-of-goods-section',
                    group.lcNo
                );
            }

            setEditingGroupRatesLc(null);
            queryClient.invalidateQueries({ queryKey: ['cost-of-goods'] });
            queryClient.invalidateQueries({ queryKey: ['costOfGoods'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'cost-of-goods', action: 'update' } }));
            if (bdtChanged) {
                queryClient.invalidateQueries({ queryKey: ['lc-management'] });
                window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'lc-management', action: 'update' } }));
            }
            await fetchRecords(true);
            if (bdtChanged) {
                await fetchLCs();
            }
        } catch (error) {
            console.error('Error updating group rates:', error);
            alert(error.response?.data?.message || 'Failed to update rates.');
        } finally {
            setIsSavingGroupRates(false);
        }
    };

    const toggleExpandRecord = (id) => {
        setExpandedRecordIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };
    const [isLoading, setIsLoading] = useState(false);
    const [viewData, setViewData] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });

    const [showFilterPanel, setShowFilterPanel] = useState(false);
    const [filterDropdownOpen, setFilterDropdownOpen] = useState(null);
    const [filters, setFilters] = useState({
        startDate: '',
        endDate: '',
        lcNo: '',
        supplier: '',
        product: '',
        brand: ''
    });
    const [showReportFormatModal, setShowReportFormatModal] = useState(false);

    const filterButtonRef = useRef(null);
    const filterPanelRef = useRef(null);

    const tableContainerRef = useRef(null);
    const [scrollProgress, setScrollProgress] = useState(0);

    const updateScrollProgress = () => {
        if (!tableContainerRef.current) return;
        const { scrollLeft, scrollWidth, clientWidth } = tableContainerRef.current;
        const maxScroll = scrollWidth - clientWidth;
        if (maxScroll > 0) {
            setScrollProgress(Math.min(100, Math.max(0, (scrollLeft / maxScroll) * 100)));
        } else {
            setScrollProgress(0);
        }
    };

    useEffect(() => {
        updateScrollProgress();
        const handleResize = () => updateScrollProgress();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, [records, expandedLc]);

    const handleTableScroll = () => {
        updateScrollProgress();
    };

    const handleSliderChange = (e) => {
        const val = parseFloat(e.target.value);
        setScrollProgress(val);
        if (!tableContainerRef.current) return;
        const { scrollWidth, clientWidth } = tableContainerRef.current;
        const maxScroll = scrollWidth - clientWidth;
        if (maxScroll > 0) {
            tableContainerRef.current.scrollLeft = (val / 100) * maxScroll;
        }
    };

    const handleScrollStep = (direction) => {
        if (!tableContainerRef.current) return;
        const step = 350;
        tableContainerRef.current.scrollBy({
            left: direction === 'left' ? -step : step,
            behavior: 'smooth'
        });
    };

    const handleJumpToStart = () => {
        if (!tableContainerRef.current) return;
        tableContainerRef.current.scrollTo({
            left: 0,
            behavior: 'smooth'
        });
    };

    const handleJumpToEnd = () => {
        if (!tableContainerRef.current) return;
        const { scrollWidth, clientWidth } = tableContainerRef.current;
        tableContainerRef.current.scrollTo({
            left: scrollWidth - clientWidth,
            behavior: 'smooth'
        });
    };

    // Relational options states
    const [lcs, setLcs] = useState([]);
    const [dealReceives, setDealReceives] = useState([]);
    const [suppliers, setSuppliers] = useState([]);
    const [products, setProducts] = useState([]);
    const [stockRecords, setStockRecords] = useState([]);

    // LC Consumption History Modal state
    const [selectedLcForHistory, setSelectedLcForHistory] = useState(null);
    const [lcHistoryMetadata, setLcHistoryMetadata] = useState({
        stocks: [],
        sales: [],
        gps: [],
        expenses: [],
        marginReturns: []
    });
    const [_isLoadingLcHistory, setIsLoadingLcHistory] = useState(false);

    const handleOpenLcConsumption = async (lcNo) => {
        if (!lcNo) return;
        const cleanTarget = String(lcNo).trim().toLowerCase();

        let targetLc = lcs.find(l => String(l.lcNo || '').trim().toLowerCase() === cleanTarget);

        if (!targetLc) {
            try {
                const res = await axios.get(`${API_BASE_URL}/api/lc-management`);
                const freshLcs = Array.isArray(res.data) ? res.data : [];
                setLcs(freshLcs);
                targetLc = freshLcs.find(l => String(l.lcNo || '').trim().toLowerCase() === cleanTarget);
            } catch (err) {
                console.error('Error fetching LC:', err);
            }
        }

        if (!targetLc) {
            targetLc = { lcNo: lcNo };
        }

        if (lcHistoryMetadata.stocks.length === 0) {
            setIsLoadingLcHistory(true);
            try {
                const [stockRes, saleRes, gpRes, expRes, marginRes] = await Promise.all([
                    axios.get(`${API_BASE_URL}/api/stock`).catch(() => ({ data: [] })),
                    axios.get(`${API_BASE_URL}/api/sales`).catch(() => ({ data: [] })),
                    axios.get(`${API_BASE_URL}/api/lc-gp`).catch(() => ({ data: [] })),
                    axios.get(`${API_BASE_URL}/api/lc-expenses`).catch(() => ({ data: [] })),
                    axios.get(`${API_BASE_URL}/api/margin-returns`).catch(() => ({ data: [] }))
                ]);
                setLcHistoryMetadata({
                    stocks: Array.isArray(stockRes.data) ? stockRes.data : [],
                    sales: Array.isArray(saleRes.data) ? saleRes.data : [],
                    gps: Array.isArray(gpRes.data) ? gpRes.data : [],
                    expenses: Array.isArray(expRes.data) ? expRes.data : [],
                    marginReturns: Array.isArray(marginRes.data) ? marginRes.data : []
                });
            } catch (err) {
                console.error('Error loading LC consumption metadata:', err);
            } finally {
                setIsLoadingLcHistory(false);
            }
        }

        setSelectedLcForHistory(targetLc);
    };

    // Dropdown search & toggle states
    const [dealReceiveDropdownOpen, setDealReceiveDropdownOpen] = useState(false);
    const [dealReceiveSearchQuery, setDealReceiveSearchQuery] = useState('');
    const [highlightedDealReceiveIndex, setHighlightedDealReceiveIndex] = useState(-1);

    const [lcDropdownOpen, setLcDropdownOpen] = useState(false);
    const [lcSearchQuery, setLcSearchQuery] = useState('');
    const [highlightedLcIndex, setHighlightedLcIndex] = useState(-1);

    const [supplierDropdownOpen, setSupplierDropdownOpen] = useState(false);
    const [supplierSearchQuery, setSupplierSearchQuery] = useState('');
    const [highlightedSupplierIndex, setHighlightedSupplierIndex] = useState(-1);

    const [productDropdownOpen, setProductDropdownOpen] = useState(false);
    const [highlightedProductIndex, setHighlightedProductIndex] = useState(-1);

    const [brandDropdownOpen, setBrandDropdownOpen] = useState(false);
    const [brandSearchQuery, setBrandSearchQuery] = useState('');
    const [highlightedBrandIndex, setHighlightedBrandIndex] = useState(-1);

    const [countryDropdownOpen, setCountryDropdownOpen] = useState(false);

    // Refs for click outside detection
    const dealReceiveDropdownRef = useRef(null);
    const lcDropdownRef = useRef(null);
    const supplierDropdownRef = useRef(null);
    const productDropdownRef = useRef(null);
    const brandDropdownRef = useRef(null);
    const countryDropdownRef = useRef(null);

    const [formData, setFormData] = useState({
        country: 'INDIA',
        dealReceiveId: '',
        dealReceiveRefId: '',
        lcNo: '',
        importer: '',
        exporter: '',
        supplier: '',
        invoiceNo: '',
        truckNo: '',
        product: '',
        brand: '',
        quantity: '',
        amount: '',
        indTruckFare: '',
        truckChangeFare: '',
        slofCf: '',
        rebate: '2.9',
        rebateAmount: '',
        netBill: '',
        rateKg: '',
        rsToDollar: '',
        rateKgUsd: '',
        dollarRateBdt: '',
        rateKgBdt: '',
        cfOtherExpense: '9',
        costingKg: '',
        date: ''
    });

    const [emptyFieldsModal, setEmptyFieldsModal] = useState({
        isOpen: false,
        emptyFields: [],
        onConfirm: null
    });

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (showFilterPanel &&
                filterPanelRef.current &&
                !filterPanelRef.current.contains(event.target) &&
                !filterButtonRef.current?.contains(event.target)) {
                setShowFilterPanel(false);
            }
            if (countryDropdownRef.current && !countryDropdownRef.current.contains(event.target)) {
                setCountryDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showFilterPanel]);

    const resetFilters = () => {
        setFilters({
            startDate: '',
            endDate: '',
            lcNo: '',
            supplier: '',
            product: '',
            brand: ''
        });
    };

    const fetchRecords = async (silent = false) => {
        const cached = queryClient.getQueryData(['cost-of-goods']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setRecords(cached);
        } else if (!silent) {
            setIsLoading(true);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['cost-of-goods'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/cost-of-goods?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setRecords(data);
        } catch (error) {
            console.error('Error fetching cost of goods:', error);
        } finally {
            setIsLoading(false);
        }
    };

    const fetchLCs = async () => {
        const cached = queryClient.getQueryData(['lc-management']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setLcs(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['lc-management'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/lc-management?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setLcs(data);
        } catch (error) {
            console.error('Error fetching LCs:', error);
        }
    };

    const fetchSuppliers = async () => {
        const cached = queryClient.getQueryData(['suppliers']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setSuppliers(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['suppliers'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/suppliers?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setSuppliers(data);
        } catch (error) {
            console.error('Error fetching suppliers:', error);
        }
    };

    const fetchProducts = async () => {
        const cached = queryClient.getQueryData(['products']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setProducts(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['products'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/products?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setProducts(data);
        } catch (error) {
            console.error('Error fetching products:', error);
        }
    };

    const fetchDealReceives = async () => {
        const cached = queryClient.getQueryData(['deal-receives']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setDealReceives(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['deal-receives'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/deal-receives?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : []).catch(() => [])
            });
            setDealReceives(data);
        } catch (error) {
            console.error('Error fetching deal receives:', error);
        }
    };

    const fetchStockRecords = async (bypassServerCache = false) => {
        const cached = queryClient.getQueryData(['stock']);
        if (cached && Array.isArray(cached) && cached.length > 0) {
            setStockRecords(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['stock'],
                staleTime: 0,
                queryFn: () => axios.get(
                    bypassServerCache
                        ? `${API_BASE_URL}/api/stock?_t=${Date.now()}`
                        : `${API_BASE_URL}/api/stock`
                ).then(r => Array.isArray(r.data) ? r.data : []).catch(() => [])
            });
            setStockRecords(data);
        } catch (error) {
            console.error('Error fetching stock records:', error);
        }
    };

    useEffect(() => {
        fetchRecords();
        fetchLCs();
        fetchDealReceives();
        fetchSuppliers();
        fetchProducts();
        fetchStockRecords();

        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || ['cost-of-goods', 'costofgoods', 'cog', 'all'].includes(mod)) {
                fetchRecords(true);
            }
            if (!mod || ['stock', 'lcreceive', 'lc-receive', 'cost-of-goods', 'costofgoods', 'cog', 'all'].includes(mod)) {
                fetchStockRecords(true);
            }
            if (['lc-management', 'lc', 'all'].includes(mod)) {
                fetchLCs();
            }
            if (['deal-receives', 'deal-receive', 'dealreceive', 'all'].includes(mod)) {
                fetchDealReceives();
            }
            if (['suppliers', 'supplier', 'all'].includes(mod)) {
                fetchSuppliers();
            }
            if (['products', 'product', 'all'].includes(mod)) {
                fetchProducts();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            fetchRecords(true);
            fetchStockRecords();
        }, 30000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, []);

    useEffect(() => {
        function handleClickOutside(event) {
            if (dealReceiveDropdownRef.current && !dealReceiveDropdownRef.current.contains(event.target)) {
                setDealReceiveDropdownOpen(false);
            }
            if (lcDropdownRef.current && !lcDropdownRef.current.contains(event.target)) {
                setLcDropdownOpen(false);
            }
            if (supplierDropdownRef.current && !supplierDropdownRef.current.contains(event.target)) {
                setSupplierDropdownOpen(false);
            }
            if (productDropdownRef.current && !productDropdownRef.current.contains(event.target)) {
                setProductDropdownOpen(false);
            }
            if (brandDropdownRef.current && !brandDropdownRef.current.contains(event.target)) {
                setBrandDropdownOpen(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    const handleLcSelect = (lc) => {
        // Auto fill importer and exporter when LC No is selected
        setFormData(prev => ({
            ...prev,
            lcNo: lc.lcNo || '',
            importer: lc.importerName || lc.importer || prev.importer || '',
            exporter: lc.exporterName || lc.exporter || prev.exporter || ''
        }));

        setLcDropdownOpen(false);
        setLcSearchQuery('');
        setHighlightedLcIndex(-1);
    };

    const handleDealReceiveSelect = (dr) => {
        const receiveId = dr.receiveId || '';
        const cleanPurchaseId = (dr.purchaseId || '').replace(/-/g, '');
        
        const drProduct = dr.product || '';
        const drBrand = dr.brand || '';
        
        let autoCnfExpense = (dr.cfOtherExpense !== undefined && dr.cfOtherExpense !== null && String(dr.cfOtherExpense).trim() !== '')
            ? String(dr.cfOtherExpense).trim()
            : '';
        if (!autoCnfExpense && drProduct) {
            const selectedProductObj = products.find(p => 
                (p.name || '').trim().toLowerCase() === drProduct.trim().toLowerCase() ||
                (p.ipName || '').trim().toLowerCase() === drProduct.trim().toLowerCase()
            );
            if (selectedProductObj) {
                const prodCnf = selectedProductObj.cnfOther || (selectedProductObj.cnf && selectedProductObj.other ? `${selectedProductObj.cnf} / ${selectedProductObj.other}` : selectedProductObj.cnf || selectedProductObj.other || '');
                if (prodCnf && String(prodCnf).trim() !== '') {
                    autoCnfExpense = String(prodCnf).trim();
                }
            }
        }
        if (!autoCnfExpense) {
            autoCnfExpense = '9';
        }

        const truckStr = dr.truckNo || (Array.isArray(dr.truckNumbers) ? dr.truckNumbers.filter(Boolean).join(', ') : '') || '';

        setFormData(prev => ({
            ...prev,
            dealReceiveId: receiveId,
            dealReceiveRefId: dr._id || '',
            // Do not auto-fill lcNo from deal receive as requested
            lcNo: prev.lcNo || '',
            // Do not show importer name from deal receive as requested
            importer: prev.lcNo ? (prev.importer || '') : '',
            // Do not auto-fill exporter from deal receive as requested
            exporter: prev.lcNo ? (prev.exporter || '') : '',
            supplier: dr.supplier || dr.supplierName || prev.supplier,
            invoiceNo: dr.invoiceNo || prev.invoiceNo,
            truckNo: truckStr || prev.truckNo,
            product: drProduct || prev.product,
            brand: drBrand || prev.brand,
            quantity: dr.quantity !== undefined && dr.quantity !== '' ? dr.quantity : prev.quantity,
            amount: dr.amount !== undefined && dr.amount !== '' ? dr.amount : prev.amount,
            indTruckFare: dr.indTruckFare !== undefined && dr.indTruckFare !== '' ? dr.indTruckFare : prev.indTruckFare,
            truckChangeFare: dr.truckChangeFare !== undefined && dr.truckChangeFare !== '' ? dr.truckChangeFare : prev.truckChangeFare,
            slofCf: dr.slofCf !== undefined && dr.slofCf !== '' ? dr.slofCf : prev.slofCf,
            rebate: dr.rebate !== undefined && dr.rebate !== '' ? dr.rebate : (prev.rebate || '2.9'),
            // Auto-fill rsToDollar from deal receive entry
            rsToDollar: dr.rsToDollar !== undefined && dr.rsToDollar !== '' ? dr.rsToDollar : (prev.rsToDollar || ''),
            dollarRateBdt: dr.dollarRateBdt !== undefined && dr.dollarRateBdt !== '' ? dr.dollarRateBdt : prev.dollarRateBdt,
            cfOtherExpense: autoCnfExpense,
            country: dr.country || prev.country || 'INDIA',
            date: dr.date ? dr.date.split('T')[0] : prev.date
        }));

        setDealReceiveDropdownOpen(false);
        setDealReceiveSearchQuery('');
        setHighlightedDealReceiveIndex(-1);
    };

    const handleDealReceiveClear = () => {
        setFormData(prev => ({
            ...prev,
            dealReceiveId: '',
            dealReceiveRefId: '',
            importer: '',
            exporter: '',
            supplier: '',
            invoiceNo: '',
            truckNo: '',
            product: '',
            brand: '',
            quantity: '',
            amount: '',
            indTruckFare: '',
            truckChangeFare: '',
            slofCf: '',
            rebate: '2.9',
            rsToDollar: '',
            dollarRateBdt: '',
            cfOtherExpense: '9'
        }));
        setDealReceiveSearchQuery('');
        setHighlightedDealReceiveIndex(-1);
        setDealReceiveDropdownOpen(false);
    };

    // Filter out Deal Receives already used in Cost of Goods entries
    // When editing an existing COG entry, permit its own currently assigned Deal Receive
    const availableDealReceives = useMemo(() => {
        if (!Array.isArray(dealReceives) || dealReceives.length === 0) return [];

        const usedRefIds = new Set();
        const usedReceiveIds = new Set();
        const currentEditIdStr = editingId ? String(editingId).trim() : null;

        (records || []).forEach(cog => {
            // When editing, do not treat the currently edited COG record's deal receive as "used" elsewhere
            if (currentEditIdStr && String(cog._id || '').trim() === currentEditIdStr) {
                return;
            }

            if (cog.dealReceiveRefId) {
                usedRefIds.add(String(cog.dealReceiveRefId).trim());
            }
            if (cog.dealReceiveId) {
                const normId = String(cog.dealReceiveId).trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                if (normId) usedReceiveIds.add(normId);
            }
        });

        const selectedRefId = formData.dealReceiveRefId ? String(formData.dealReceiveRefId).trim() : null;
        const selectedRecId = formData.dealReceiveId ? String(formData.dealReceiveId).trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : null;

        return dealReceives.filter(dr => {
            const drRefId = String(dr._id || '').trim();
            const drRecId = String(dr.receiveId || '').trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

            // Always allow the currently selected deal receive in this form
            if (selectedRefId && drRefId && drRefId === selectedRefId) return true;
            if (selectedRecId && drRecId && drRecId === selectedRecId) return true;

            // Filter out if already used in another COG entry
            if (drRefId && usedRefIds.has(drRefId)) return false;
            if (drRecId && usedReceiveIds.has(drRecId)) return false;

            return true;
        });
    }, [dealReceives, records, editingId, formData.dealReceiveRefId, formData.dealReceiveId]);

    const filteredDealReceives = useMemo(() => {
        const q = dealReceiveSearchQuery.trim().toLowerCase();
        if (!q) return availableDealReceives;
        return availableDealReceives.filter(dr => {
            const drId = String(dr.receiveId || '').toLowerCase();
            const pId = String(dr.purchaseId || '').toLowerCase().replace(/-/g, '');
            const prod = String(dr.product || '').toLowerCase();
            const sup = String(dr.supplier || dr.exporter || '').toLowerCase();
            const truck = String(dr.truckNo || (Array.isArray(dr.truckNumbers) ? dr.truckNumbers.join(' ') : '')).toLowerCase();
            return drId.includes(q) || pId.includes(q) || prod.includes(q) || sup.includes(q) || truck.includes(q);
        });
    }, [availableDealReceives, dealReceiveSearchQuery]);

    const handleDealReceiveKeyDown = (e) => {
        const filtered = filteredDealReceives;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!dealReceiveDropdownOpen) setDealReceiveDropdownOpen(true);
            setHighlightedDealReceiveIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedDealReceiveIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedDealReceiveIndex >= 0 && filtered[highlightedDealReceiveIndex]) {
                handleDealReceiveSelect(filtered[highlightedDealReceiveIndex]);
            } else if (filtered.length === 1) {
                handleDealReceiveSelect(filtered[0]);
            }
        } else if (e.key === 'Escape') {
            setDealReceiveDropdownOpen(false);
            setHighlightedDealReceiveIndex(-1);
        }
    };

    const handleProductSelect = (prodName) => {
        const selectedProductObj = products.find(p => 
            (p.name || '').trim().toLowerCase() === prodName.trim().toLowerCase() ||
            (p.ipName || '').trim().toLowerCase() === prodName.trim().toLowerCase()
        );
        const availableBrands = selectedProductObj ? [
            ...(selectedProductObj.brands || []).map(b => b.brand).filter(Boolean),
            selectedProductObj.brand
        ].filter(Boolean) : [];
        const uniqueBrands = [...new Set(availableBrands)];
        const autoBrand = uniqueBrands.length === 1 ? uniqueBrands[0] : '';

        let autoCnfExpense = '9';
        if (selectedProductObj) {
            const prodCnf = selectedProductObj.cnfOther || (selectedProductObj.cnf && selectedProductObj.other ? `${selectedProductObj.cnf} / ${selectedProductObj.other}` : selectedProductObj.cnf || selectedProductObj.other || '');
            if (prodCnf && String(prodCnf).trim() !== '') {
                autoCnfExpense = String(prodCnf).trim();
            }
        }

        setFormData(prev => ({
            ...prev,
            product: prodName,
            brand: autoBrand,
            cfOtherExpense: autoCnfExpense
        }));

        setProductDropdownOpen(false);
        setHighlightedProductIndex(-1);
    };

    // Auto fill C&F & Other Expense from selected product's cnfOther field if available (only when not from Deal Receive)
    useEffect(() => {
        if (!editingId && !formData.dealReceiveId && formData.product && products && products.length > 0) {
            const selectedProductObj = products.find(p => 
                (p.name || '').trim().toLowerCase() === formData.product.trim().toLowerCase() ||
                (p.ipName || '').trim().toLowerCase() === formData.product.trim().toLowerCase()
            );
            if (selectedProductObj) {
                const prodCnf = selectedProductObj.cnfOther || (selectedProductObj.cnf && selectedProductObj.other ? `${selectedProductObj.cnf} / ${selectedProductObj.other}` : selectedProductObj.cnf || selectedProductObj.other || '');
                const val = (prodCnf && String(prodCnf).trim() !== '') ? String(prodCnf).trim() : '9';
                setFormData(prev => {
                    if (prev.cfOtherExpense !== val) {
                        return { ...prev, cfOtherExpense: val };
                    }
                    return prev;
                });
            }
        }
    }, [formData.product, formData.dealReceiveId, products, editingId]);

    // Filter suppliers where supplier.exporter or supplier.exporters includes selected exporter if available, otherwise return all suppliers
    const filteredSuppliersForExporter = useMemo(() => {
        if (!formData.exporter) return suppliers;
        const targetExp = (formData.exporter || '').trim().toLowerCase();
        if (!targetExp) return suppliers;

        const filtered = suppliers.filter(s => {
            if (Array.isArray(s.exporters) && s.exporters.length > 0) {
                if (s.exporters.some(exp => (exp || '').trim().toLowerCase() === targetExp)) {
                    return true;
                }
            }

            if (s.exporter) {
                const list = s.exporter.split(',').map(str => str.trim().toLowerCase()).filter(Boolean);
                if (list.includes(targetExp)) {
                    return true;
                }
            }

            return false;
        });

        return filtered.length > 0 ? filtered : suppliers;
    }, [suppliers, formData.exporter]);

    // Get products for the currently selected LC
    const getSelectedLcProducts = () => {
        const selectedLcObj = lcs.find(l => l.lcNo === formData.lcNo);
        if (!selectedLcObj) return [];
        return [...new Set([
            ...(selectedLcObj.productsList || []).map(p => p.productName || p.product).filter(Boolean),
            selectedLcObj.productName
        ].filter(Boolean))];
    };

    const selectedLcProducts = getSelectedLcProducts();
    const hasMultipleProducts = selectedLcProducts.length > 1;

    // Get unique brand options for selected product from database
    const getProductBrands = () => {
        if (!formData.product) return [];
        const selectedProductObj = products.find(p => 
            (p.name || '').trim().toLowerCase() === formData.product.trim().toLowerCase() ||
            (p.ipName || '').trim().toLowerCase() === formData.product.trim().toLowerCase()
        );
        const availableBrands = selectedProductObj ? [
            ...(selectedProductObj.brands || []).map(b => b.brand).filter(Boolean),
            selectedProductObj.brand
        ].filter(Boolean) : [];
        return [...new Set(availableBrands)];
    };

    const productBrands = getProductBrands();
    const filteredBrands = productBrands.filter(b => b.toLowerCase().includes(brandSearchQuery.toLowerCase()));

    const filteredLcs = useMemo(() => {
        const q = lcSearchQuery.trim().toLowerCase();
        let list = lcs;

        if (formData.product) {
            const prodNorm = formData.product.trim().toLowerCase();
            const prodObj = products.find(p => 
                (p.name || '').trim().toLowerCase() === prodNorm ||
                (p.ipName || '').trim().toLowerCase() === prodNorm
            );
            const targetNames = [
                prodNorm,
                prodObj?.name?.trim().toLowerCase(),
                prodObj?.ipName?.trim().toLowerCase()
            ].filter(Boolean);

            list = list.filter(lc => {
                const uniqueProds = [
                    ...(lc.productsList || []).map(p => p.productName || p.product || p.name).filter(Boolean),
                    lc.productName,
                    lc.product
                ].filter(Boolean).map(p => String(p).trim().toLowerCase());

                return uniqueProds.some(lp => 
                    targetNames.some(tn => lp === tn || lp.includes(tn) || tn.includes(lp))
                );
            });
        }

        if (!q) return list;
        return list.filter(lc => {
            const lcNum = String(lc.lcNo || '').toLowerCase();
            const imp = String(lc.importerName || lc.importer || '').toLowerCase();
            const exp = String(lc.exporterName || lc.exporter || '').toLowerCase();
            const prodList = (lc.productsList || []).map(p => p.productName || p.product).filter(Boolean);
            const prodStr = String([lc.productName, ...prodList].filter(Boolean).join(' ')).toLowerCase();
            return lcNum.includes(q) || imp.includes(q) || exp.includes(q) || prodStr.includes(q);
        });
    }, [lcs, lcSearchQuery, formData.product, products]);

    const handleLcKeyDown = (e) => {
        const filtered = filteredLcs;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!lcDropdownOpen) setLcDropdownOpen(true);
            setHighlightedLcIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedLcIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedLcIndex >= 0 && filtered[highlightedLcIndex]) {
                handleLcSelect(filtered[highlightedLcIndex]);
            } else if (filtered.length === 1) {
                handleLcSelect(filtered[0]);
            }
        } else if (e.key === 'Escape') {
            setLcDropdownOpen(false);
            setHighlightedLcIndex(-1);
        }
    };

    const handleSupplierKeyDown = (e) => {
        const filtered = filteredSuppliersForExporter.filter(s =>
            (s.name || '').toLowerCase().includes(supplierSearchQuery.toLowerCase())
        );
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!supplierDropdownOpen) setSupplierDropdownOpen(true);
            setHighlightedSupplierIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedSupplierIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedSupplierIndex >= 0 && filtered[highlightedSupplierIndex]) {
                const sup = filtered[highlightedSupplierIndex];
                setFormData(prev => ({ ...prev, supplier: sup.name }));
                setSupplierDropdownOpen(false);
                setSupplierSearchQuery('');
                setHighlightedSupplierIndex(-1);
            } else if (filtered.length === 1) {
                const sup = filtered[0];
                setFormData(prev => ({ ...prev, supplier: sup.name }));
                setSupplierDropdownOpen(false);
                setSupplierSearchQuery('');
                setHighlightedSupplierIndex(-1);
            } else {
                setSupplierDropdownOpen(false);
                setHighlightedSupplierIndex(-1);
            }
        } else if (e.key === 'Escape') {
            setSupplierDropdownOpen(false);
            setHighlightedSupplierIndex(-1);
        }
    };

    const handleProductKeyDown = (e) => {
        const filtered = selectedLcProducts;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!productDropdownOpen) setProductDropdownOpen(true);
            setHighlightedProductIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedProductIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedProductIndex >= 0 && filtered[highlightedProductIndex]) {
                handleProductSelect(filtered[highlightedProductIndex]);
            } else if (filtered.length === 1) {
                handleProductSelect(filtered[0]);
            }
        } else if (e.key === 'Escape') {
            setProductDropdownOpen(false);
            setHighlightedProductIndex(-1);
        }
    };

    const handleBrandKeyDown = (e) => {
        const filtered = filteredBrands;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!brandDropdownOpen) setBrandDropdownOpen(true);
            setHighlightedBrandIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedBrandIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedBrandIndex >= 0 && filtered[highlightedBrandIndex]) {
                const brandVal = filtered[highlightedBrandIndex];
                setFormData(prev => ({ ...prev, brand: brandVal }));
                setBrandDropdownOpen(false);
                setBrandSearchQuery('');
                setHighlightedBrandIndex(-1);
            } else if (filtered.length === 1) {
                const brandVal = filtered[0];
                setFormData(prev => ({ ...prev, brand: brandVal }));
                setBrandDropdownOpen(false);
                setBrandSearchQuery('');
                setHighlightedBrandIndex(-1);
            }
        } else if (e.key === 'Escape') {
            setBrandDropdownOpen(false);
            setHighlightedBrandIndex(-1);
        }
    };

    const calculateFormValues = (data) => {
        const isChina = data.country === 'CHINA';
        const amount = parseFloat(data.amount) || 0;
        const qty = parseFloat(data.quantity) || 0;
        const dollarRate = parseFloat(data.rsToDollar) || 0;
        const bdtRate = parseFloat(data.dollarRateBdt) || 0;
        const expense = parseFloat(data.cfOtherExpense) || 0;

        if (isChina) {
            const totalBill = amount;
            const rebateAmount = 0;
            const netBill = amount;
            const rateKg = qty ? (amount / qty) : 0;
            const rateKgUsd = qty ? (amount / qty) : 0;
            const rateKgBdt = rateKgUsd * bdtRate;
            const costingKg = rateKgBdt + expense;
            return {
                isChina: true,
                totalBill,
                rebateAmount,
                netBill,
                rateKg,
                rateKgUsd,
                rateKgBdt,
                costingKg
            };
        } else {
            const indTruckFare = parseFloat(data.indTruckFare) || 0;
            const truckChangeFare = parseFloat(data.truckChangeFare) || 0;
            const slofCf = parseFloat(data.slofCf) || 0;
            const totalBill = amount + indTruckFare + truckChangeFare + slofCf;
            const rebatePct = parseFloat(data.rebate) || 0;
            const rebateAmount = (totalBill * rebatePct) / 100;
            const netBill = totalBill - rebateAmount;
            const rateKg = qty ? (netBill / qty) : 0;
            const rateKgUsd = dollarRate ? (rateKg / dollarRate) : 0;
            const rateKgBdt = rateKgUsd * bdtRate;
            const costingKg = rateKgBdt + expense;
            return {
                isChina: false,
                totalBill,
                rebateAmount,
                netBill,
                rateKg,
                rateKgUsd,
                rateKgBdt,
                costingKg
            };
        }
    };

    const getEmptyFieldsForCostOfGoods = (data) => {
        const empty = [];
        const check = (val, label) => {
            if (val === undefined || val === null || String(val).trim() === '') {
                empty.push(label);
            }
        };

        const isChina = (data.country || '').toUpperCase() === 'CHINA';

        check(data.date, 'Date');
        if (!data.lcNo && !data.dealReceiveId) {
            empty.push('LC No or Deal Receive ID');
        }
        if (data.lcNo) {
            check(data.importer, 'Importer');
            check(data.exporter, 'Exporter');
        }
        check(data.supplier, 'Supplier');
        check(data.invoiceNo, 'Invoice No');
        check(data.truckNo, 'Truck No');
        check(data.product, 'Product');
        check(data.brand, 'Brand');
        if (data.quantity === undefined || data.quantity === null || String(data.quantity).trim() === '' || parseFloat(data.quantity) <= 0) {
            empty.push('Quantity');
        }
        if (data.amount === undefined || data.amount === null || String(data.amount).trim() === '' || parseFloat(data.amount) <= 0) {
            empty.push('Invoice Value');
        }

        if (!isChina) {
            check(data.indTruckFare, 'IND Truck Fare');
            check(data.truckChangeFare, 'Truck Change Fare');
            check(data.slofCf, 'SLOF / CF');
            check(data.rebate, 'Rebate (%)');
            check(data.rsToDollar, 'Rs to Dollar Rate');
        }

        check(data.dollarRateBdt, 'Dollar Rate BDT');
        check(data.cfOtherExpense, 'C&F & Other Expense');

        return empty;
    };

    const executeSubmit = async () => {
        setIsSubmitting(true);
        setSubmitStatus(null);
        try {
            const {
                isChina,
                totalBill: calculatedTotalBill,
                rebateAmount: calculatedRebateAmount,
                netBill: calculatedNetBill,
                rateKg: calculatedRateKg,
                rateKgUsd: calculatedRateKgUsd,
                rateKgBdt: calculatedRateKgBdt,
                costingKg: calculatedCostingKg
            } = calculateFormValues(formData);

            const payload = {
                ...formData,
                indTruckFare: isChina ? 0 : (formData.indTruckFare || 0),
                truckChangeFare: isChina ? 0 : (formData.truckChangeFare || 0),
                slofCf: isChina ? 0 : (formData.slofCf || 0),
                rebate: isChina ? 0 : (formData.rebate || 0),
                totalBill: calculatedTotalBill,
                rebateAmount: calculatedRebateAmount,
                netBill: calculatedNetBill,
                rateKg: calculatedRateKg,
                rateKgUsd: calculatedRateKgUsd,
                rateKgBdt: calculatedRateKgBdt,
                costingKg: calculatedCostingKg
            };
            const url = editingId
                ? `${API_BASE_URL}/api/cost-of-goods/${editingId}`
                : `${API_BASE_URL}/api/cost-of-goods`;
            // Optimistic update
            const tempId = editingId || `temp-${Date.now()}`;
            const newRecord = { ...payload, _id: tempId };
            queryClient.setQueryData(['cost-of-goods'], (old = []) => {
                if (editingId) {
                    return old.map(r => r._id === editingId ? { ...r, ...payload } : r);
                }
                return [newRecord, ...old];
            });
            setRecords(prev => {
                if (editingId) {
                    return prev.map(r => r._id === editingId ? { ...r, ...payload } : r);
                }
                return [newRecord, ...prev];
            });

            // Close form immediately
            setShowForm(false);
            setEditingId(null);
            resetForm();
            setSubmitStatus(null);

            let savedRes = null;
            if (editingId) savedRes = await axios.put(url, payload);
            else savedRes = await axios.post(url, payload);

            if (addNotification) {
                const userName = currentUser?.name || currentUser?.username || 'User';
                const invLabel = payload.invoiceNo ? `Invoice No: ${payload.invoiceNo}` : (payload.lcNo ? `LC No: ${payload.lcNo}` : '');
                const hlKey = savedRes?.data?._id || editingId || payload.invoiceNo || payload.lcNo || '';
                addNotification(
                    editingId ? 'Cost of Goods Updated' : 'New Cost of Goods Created',
                    `Cost of Goods (${invLabel}${payload.brand ? ` • ${payload.brand}` : ''}) has been ${editingId ? 'updated' : 'created'} by ${userName}.`,
                    ['admin', 'incharge', 'sales manager', 'head of sales'],
                    [],
                    false,
                    'cost-of-goods-section',
                    hlKey
                );
            }

            queryClient.invalidateQueries({ queryKey: ['cost-of-goods'] });
            queryClient.invalidateQueries({ queryKey: ['costOfGoods'] });
            queryClient.invalidateQueries({ queryKey: ['deal-receives'] });
            queryClient.invalidateQueries({ queryKey: ['dealReceives'] });
            queryClient.invalidateQueries({ queryKey: ['lcPurchases'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'cost-of-goods', action: editingId ? 'update' : 'create' } }));
            fetchRecords(true);
            fetchStockRecords(true);
        } catch (error) {
            console.error('Error saving cost of goods:', error);
            setSubmitStatus('error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSubmit = async (e) => {
        if (e && e.preventDefault) e.preventDefault();

        const emptyFields = getEmptyFieldsForCostOfGoods(formData);
        if (emptyFields.length > 0) {
            setEmptyFieldsModal({
                isOpen: true,
                emptyFields,
                onConfirm: () => {
                    setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null });
                    executeSubmit();
                }
            });
            return;
        }

        executeSubmit();
    };

    const resetForm = () => {
        setFormData({
            country: 'INDIA',
            dealReceiveId: '',
            dealReceiveRefId: '',
            lcNo: '',
            importer: '',
            exporter: '',
            supplier: '',
            invoiceNo: '',
            truckNo: '',
            product: '',
            brand: '',
            quantity: '',
            amount: '',
            indTruckFare: '',
            truckChangeFare: '',
            slofCf: '',
            totalBill: '',
            rebate: '2.9',
            rebateAmount: '',
            netBill: '',
            rateKg: '',
            rsToDollar: '',
            rateKgUsd: '',
            dollarRateBdt: '',
            rateKgBdt: '',
            cfOtherExpense: '9',
            costingKg: '',
            date: ''
        });
        setEditingId(null);
        setSubmitStatus(null);
        setDealReceiveSearchQuery('');
        setDealReceiveDropdownOpen(false);
        setLcSearchQuery('');
        setSupplierSearchQuery('');
        setBrandSearchQuery('');
        setCountryDropdownOpen(false);
        setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null });
    };

    const handleEdit = (record) => {
        setFormData({
            country: record.country || 'INDIA',
            dealReceiveId: record.dealReceiveId || '',
            dealReceiveRefId: record.dealReceiveRefId || '',
            lcNo: record.lcNo || '',
            importer: record.importer || '',
            exporter: record.exporter || '',
            supplier: record.supplier || '',
            invoiceNo: record.invoiceNo || '',
            truckNo: record.truckNo || '',
            product: record.product || '',
            brand: record.brand || '',
            quantity: record.quantity || '',
            amount: record.amount || '',
            indTruckFare: record.indTruckFare || '',
            truckChangeFare: record.truckChangeFare || '',
            slofCf: record.slofCf || '',
            totalBill: record.totalBill || '',
            rebate: record.rebate !== undefined ? record.rebate : (record.redate !== undefined ? record.redate : '2.9'),
            rebateAmount: record.rebateAmount || record.redateAmount || '',
            netBill: record.netBill || '',
            rateKg: record.rateKg || '',
            rsToDollar: record.rsToDollar || '',
            rateKgUsd: record.rateKgUsd || '',
            dollarRateBdt: record.dollarRateBdt || '',
            rateKgBdt: record.rateKgBdt || '',
            cfOtherExpense: record.cfOtherExpense !== undefined ? record.cfOtherExpense : '9',
            costingKg: record.costingKg || '',
            date: record.date || '',
        });
        setEditingId(record._id);
        setShowForm(true);
    };

    const handleDelete = (id) => {
        if (!canDelete) { alert('Forbidden: You do not have permission to delete records'); return; }
        onDeleteConfirm({ show: true, type: 'cost-of-goods', id, isBulk: false });
    };

    const toggleSelection = (id) => {
        const newSelected = new Set(selectedItems);
        if (newSelected.has(id)) newSelected.delete(id); else newSelected.add(id);
        setSelectedItems(newSelected);
        if (newSelected.size === 0) setIsSelectionMode(false);
    };

    const toggleSelectAll = () => {
        if (selectedItems.size === filteredRecords.length) {
            setSelectedItems(new Set());
            setIsSelectionMode(false);
        } else {
            setSelectedItems(new Set(filteredRecords.map(r => r._id)));
        }
    };

    const requestSort = (key) => {
        setSortConfig(prev => ({
            key,
            direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc',
        }));
    };

    const uniqueLcNos = [...new Set(records.map(r => r.lcNo).filter(Boolean))];
    const uniqueSuppliers = [...new Set(records.map(r => r.supplier).filter(Boolean))];
    const uniqueProducts = [...new Set(records.map(r => r.product).filter(Boolean))];
    const uniqueBrands = [...new Set(records.map(r => r.brand).filter(Boolean))];

    // Track invoices already used in LC Receive (excluding PurchaseReceive & rejected entries)
    const lcReceiveUsedLookup = useMemo(() => {
        const usedCogIds = new Set();
        const usedLcInvoiceKeys = new Set();

        if (!Array.isArray(stockRecords) || stockRecords.length === 0) {
            return { usedCogIds, usedLcInvoiceKeys };
        }

        const cogById = new Map();
        (records || []).forEach(r => {
            if (r && r._id) {
                cogById.set(String(r._id).trim(), r);
            }
        });

        const registerStockEntry = (entry, parentLcNo = '', parentStatus = '') => {
            if (!entry || isPurchaseReceiveStock(entry)) return;
            const status = String(entry.status || parentStatus || '').toLowerCase();
            if (status.includes('reject')) return;

            const eLcKey = normalizeLcKey(entry.lcNo || parentLcNo);
            const eInvKey = normalizeInvoiceKey(entry.invoiceNo);
            const eCogId = String(entry.matchedCogId || '').trim();

            let matchedSpecificCog = false;
            if (eCogId && cogById.has(eCogId)) {
                const cogRec = cogById.get(eCogId);
                const cogLcKey = normalizeLcKey(cogRec.lcNo);
                const cogInvKey = normalizeInvoiceKey(cogRec.invoiceNo);
                const lcOk = !eLcKey || !cogLcKey || eLcKey === cogLcKey;
                const invOk = Boolean(cogInvKey) && (!eInvKey || eInvKey === cogInvKey);
                if (lcOk && invOk) {
                    usedCogIds.add(eCogId);
                    matchedSpecificCog = true;
                }
            }

            if (!matchedSpecificCog && eLcKey && eInvKey) {
                usedLcInvoiceKeys.add(`${eLcKey}::${eInvKey}`);
            }
        };

        stockRecords.forEach(st => {
            if (!st || isPurchaseReceiveStock(st)) return;
            registerStockEntry(st, st.lcNo, st.status);
            if (Array.isArray(st.entries) && st.entries.length > 0) {
                st.entries.forEach(e => registerStockEntry(e, st.lcNo, st.status));
            }
        });

        return { usedCogIds, usedLcInvoiceKeys };
    }, [stockRecords, records]);

    const isInvoiceUsedInLcReceive = (record) => {
        if (!record) return false;
        const invKey = normalizeInvoiceKey(record.invoiceNo);
        if (!invKey) return false;

        const recId = String(record._id || '').trim();
        if (recId && lcReceiveUsedLookup.usedCogIds.has(recId)) {
            return true;
        }

        const lcKey = normalizeLcKey(record.lcNo);
        if (lcKey && lcReceiveUsedLookup.usedLcInvoiceKeys.has(`${lcKey}::${invKey}`)) {
            return true;
        }

        return false;
    };

    const filteredRecords = records.filter(r => {
        const query = searchQuery.toLowerCase();
        const matchesQuery = !query ||
            (r.lcNo || '').toLowerCase().includes(query) ||
            (r.importer || '').toLowerCase().includes(query) ||
            (r.exporter || '').toLowerCase().includes(query) ||
            (r.supplier || '').toLowerCase().includes(query) ||
            (r.invoiceNo || '').toLowerCase().includes(query) ||
            (r.truckNo || '').toLowerCase().includes(query) ||
            (r.product || '').toLowerCase().includes(query) ||
            (r.brand || '').toLowerCase().includes(query) ||
            (r.quantity || '').toString().toLowerCase().includes(query) ||
            (r.indTruckFare || '').toString().toLowerCase().includes(query) ||
            (r.truckChangeFare || '').toString().toLowerCase().includes(query) ||
            (r.slofCf || '').toString().toLowerCase().includes(query) ||
            (r.totalBill || '').toString().toLowerCase().includes(query) ||
            (r.rebate || r.redate || '').toString().toLowerCase().includes(query) ||
            (r.rebateAmount || r.redateAmount || '').toString().toLowerCase().includes(query) ||
            (r.netBill || '').toString().toLowerCase().includes(query) ||
            (r.rateKg || '').toString().toLowerCase().includes(query) ||
            (r.rsToDollar || '').toString().toLowerCase().includes(query) ||
            (r.rateKgUsd || '').toString().toLowerCase().includes(query) ||
            (r.dollarRateBdt || '').toString().toLowerCase().includes(query) ||
            (r.rateKgBdt || '').toString().toLowerCase().includes(query) ||
            (r.cfOtherExpense || '').toString().toLowerCase().includes(query) ||
            (r.costingKg || '').toString().toLowerCase().includes(query);

        if (!matchesQuery) return false;

        // Date filter
        if (filters.startDate) {
            const rDate = new Date(r.date);
            const sDate = new Date(filters.startDate);
            rDate.setHours(0, 0, 0, 0);
            sDate.setHours(0, 0, 0, 0);
            if (rDate < sDate) return false;
        }
        if (filters.endDate) {
            const rDate = new Date(r.date);
            const eDate = new Date(filters.endDate);
            rDate.setHours(0, 0, 0, 0);
            eDate.setHours(23, 59, 59, 999);
            if (rDate > eDate) return false;
        }

        // Dropdown filters
        if (filters.lcNo && r.lcNo !== filters.lcNo) return false;
        if (filters.supplier && r.supplier !== filters.supplier) return false;
        if (filters.product && r.product !== filters.product) return false;
        if (filters.brand && r.brand !== filters.brand) return false;

        return true;
    });

    const sortedRecords = [...filteredRecords].sort((a, b) => {
        if (!sortConfig.key) return 0;
        const numericKeys = ['amount', 'indTruckFare', 'truckChangeFare', 'slofCf', 'totalBill', 'rebate', 'rebateAmount', 'redate', 'redateAmount', 'netBill', 'rateKg', 'rsToDollar', 'rateKgUsd', 'dollarRateBdt', 'rateKgBdt', 'cfOtherExpense', 'costingKg', 'quantity'];
        if (numericKeys.includes(sortConfig.key)) {
            let aVal, bVal;
            if (sortConfig.key === 'totalBill') {
                aVal = parseFloat(a.totalBill !== undefined ? a.totalBill : ((parseFloat(a.amount) || 0) + (parseFloat(a.indTruckFare) || 0) + (parseFloat(a.truckChangeFare) || 0) + (parseFloat(a.slofCf) || 0))) || 0;
                bVal = parseFloat(b.totalBill !== undefined ? b.totalBill : ((parseFloat(b.amount) || 0) + (parseFloat(b.indTruckFare) || 0) + (parseFloat(b.truckChangeFare) || 0) + (parseFloat(b.slofCf) || 0))) || 0;
            } else {
                aVal = parseFloat(a[sortConfig.key] !== undefined ? a[sortConfig.key] : (sortConfig.key === 'rebate' ? a.redate : (sortConfig.key === 'rebateAmount' ? a.redateAmount : 0))) || 0;
                bVal = parseFloat(b[sortConfig.key] !== undefined ? b[sortConfig.key] : (sortConfig.key === 'rebate' ? b.redate : (sortConfig.key === 'rebateAmount' ? b.redateAmount : 0))) || 0;
            }
            return sortConfig.direction === 'asc' ? aVal - bVal : bVal - aVal;
        }
        const aVal = (a[sortConfig.key] || '').toString().toLowerCase();
        const bVal = (b[sortConfig.key] || '').toString().toLowerCase();
        return sortConfig.direction === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
    });

    const groupedRecords = React.useMemo(() => {
        const groups = [];
        const groupMap = {};
        
        sortedRecords.forEach(record => {
            const lc = record.lcNo || 'No LC';
            if (!groupMap[lc]) {
                groupMap[lc] = {
                    lcNo: lc,
                    records: []
                };
                groups.push(groupMap[lc]);
            }
            groupMap[lc].records.push(record);
        });

        groups.forEach(group => {
            const lcMatch = lcs.find(l => (l.lcNo || '').trim().toLowerCase() === (group.lcNo || '').trim().toLowerCase());
            
            const expList = [...new Set(group.records.map(r => r.exporter || r.exporterName).filter(Boolean))];
            if (expList.length === 0 && lcMatch && (lcMatch.exporterName || lcMatch.exporter)) {
                expList.push(lcMatch.exporterName || lcMatch.exporter);
            }
            group.exporter = expList.join(', ');

            const prodList = [...new Set(group.records.map(r => r.product || r.productName).filter(Boolean))];
            if (prodList.length === 0 && lcMatch && (lcMatch.productName || lcMatch.product || lcMatch.commodity || lcMatch.item)) {
                prodList.push(lcMatch.productName || lcMatch.product || lcMatch.commodity || lcMatch.item);
            }
            group.product = prodList.join(', ');

            const portList = [...new Set(group.records.map(r => r.port || r.portName).filter(Boolean))];
            if (portList.length === 0 && lcMatch && (lcMatch.port || lcMatch.portOfDischarge || lcMatch.portName)) {
                portList.push(lcMatch.port || lcMatch.portOfDischarge || lcMatch.portName);
            }
            group.port = portList.join(', ');
        });
        
        return groups;
    }, [sortedRecords, lcs]);

    useEffect(() => {
        if (!highlightId) return;
        setShowForm(false);
        setViewData(null);

        const matchInSorted = sortedRecords.find(isHighlighted);
        if (matchInSorted) {
            const groupKey = matchInSorted.lcNo || 'Unassigned';
            if (expandedLc !== groupKey) {
                setExpandedLc(groupKey);
            }
        } else {
            const matchInAll = (records || []).find(isHighlighted);
            if (matchInAll) {
                if (searchQuery) setSearchQuery('');
                setFilters({ startDate: '', endDate: '', lcNo: '', supplier: '', product: '', brand: '' });
                setExpandedLc(matchInAll.lcNo || 'Unassigned');
            }
        }

        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, sortedRecords, records]);

    return (
        <div style={{ animation: 'fadeIn 0.5s ease-out' }} className="space-y-6">
            {/* Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="w-full md:w-auto">
                    <h2 className="text-xl md:text-2xl font-bold text-gray-800 text-center md:text-left">Cost of Goods</h2>
                </div>
                {!showForm && (
                    <>
                        <div className="flex-1 w-full max-w-none md:max-w-md mx-auto relative group">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                autoComplete="off"
                                type="text"
                                placeholder="Search records..."
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                className="block w-full pl-10 pr-4 py-2 bg-white/50 border border-gray-200 rounded-xl text-[13px] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition-all outline-none"
                            />
                        </div>
                        <div className="flex items-center justify-end gap-2 w-full md:w-auto">
                            {/* Filter Button & Card */}
                            <div className="relative">
                                <button
                                    ref={filterButtonRef}
                                    onClick={() => setShowFilterPanel(!showFilterPanel)}
                                    className={`h-[38px] flex items-center justify-center gap-2 px-4 rounded-xl border transition-all active:scale-95 text-xs font-semibold shadow-sm ${showFilterPanel || Object.values(filters).some(v => v !== '') ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                                >
                                    <FunnelIcon className="w-4 h-4" />
                                    <span>Filter</span>
                                </button>
                                
                                {showFilterPanel && (
                                    <>
                                        {/* Mobile backdrop */}
                                        <div className="fixed inset-0 bg-black/10 z-[2005] md:hidden" onClick={() => setShowFilterPanel(false)} />
                                        <div ref={filterPanelRef} className="fixed inset-x-4 top-24 md:absolute md:top-full md:left-auto md:right-0 md:mt-2 w-auto md:w-72 bg-white border border-gray-100 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.15)] z-[2010] p-4 flex flex-col animate-in fade-in zoom-in-95 duration-200 overflow-visible">
                                            <div className="flex items-center justify-between mb-3 pb-2 border-b border-gray-100">
                                                <h4 className="font-bold text-gray-900 text-xs uppercase tracking-wider">Filter Records</h4>
                                                <button onClick={resetFilters} className="text-[10px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-wider">Reset</button>
                                            </div>

                                            <div className="space-y-3">
                                                <CustomDatePicker
                                                    label="Start Date"
                                                    value={filters.startDate}
                                                    onChange={(e) => setFilters(prev => ({ ...prev, startDate: e.target.value }))}
                                                    compact={true}
                                                />
                                                <CustomDatePicker
                                                    label="End Date"
                                                    value={filters.endDate}
                                                    onChange={(e) => setFilters(prev => ({ ...prev, endDate: e.target.value }))}
                                                    compact={true}
                                                />

                                                {/* LC No Filter */}
                                                <div className="space-y-1 relative">
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">LC No</label>
                                                    <button
                                                        type="button"
                                                        onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'lcNo' ? null : 'lcNo')}
                                                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700"
                                                    >
                                                        <span className="truncate">{filters.lcNo || 'All LCs'}</span>
                                                        <ChevronDownIcon className="w-3.5 h-3.5 text-gray-400" />
                                                    </button>
                                                    {filterDropdownOpen === 'lcNo' && (
                                                        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg z-50 max-h-40 overflow-y-auto">
                                                            <button type="button" onClick={() => { setFilters(prev => ({ ...prev, lcNo: '' })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">All LCs</button>
                                                            {uniqueLcNos.map(lc => (
                                                                <button key={lc} type="button" onClick={() => { setFilters(prev => ({ ...prev, lcNo: lc })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">{lc}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Supplier Filter */}
                                                <div className="space-y-1 relative">
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Supplier</label>
                                                    <button
                                                        type="button"
                                                        onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'supplier' ? null : 'supplier')}
                                                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700"
                                                    >
                                                        <span className="truncate">{filters.supplier || 'All Suppliers'}</span>
                                                        <ChevronDownIcon className="w-3.5 h-3.5 text-gray-400" />
                                                    </button>
                                                    {filterDropdownOpen === 'supplier' && (
                                                        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg z-50 max-h-40 overflow-y-auto">
                                                            <button type="button" onClick={() => { setFilters(prev => ({ ...prev, supplier: '' })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">All Suppliers</button>
                                                            {uniqueSuppliers.map(sup => (
                                                                <button key={sup} type="button" onClick={() => { setFilters(prev => ({ ...prev, supplier: sup })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">{sup}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Product Filter */}
                                                <div className="space-y-1 relative">
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Product</label>
                                                    <button
                                                        type="button"
                                                        onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'product' ? null : 'product')}
                                                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700"
                                                    >
                                                        <span className="truncate">{filters.product || 'All Products'}</span>
                                                        <ChevronDownIcon className="w-3.5 h-3.5 text-gray-400" />
                                                    </button>
                                                    {filterDropdownOpen === 'product' && (
                                                        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg z-50 max-h-40 overflow-y-auto">
                                                            <button type="button" onClick={() => { setFilters(prev => ({ ...prev, product: '' })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">All Products</button>
                                                            {uniqueProducts.map(prod => (
                                                                <button key={prod} type="button" onClick={() => { setFilters(prev => ({ ...prev, product: prod })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">{prod}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Brand Filter */}
                                                <div className="space-y-1 relative">
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Brand</label>
                                                    <button
                                                        type="button"
                                                        onClick={() => setFilterDropdownOpen(filterDropdownOpen === 'brand' ? null : 'brand')}
                                                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700"
                                                    >
                                                        <span className="truncate">{filters.brand || 'All Brands'}</span>
                                                        <ChevronDownIcon className="w-3.5 h-3.5 text-gray-400" />
                                                    </button>
                                                    {filterDropdownOpen === 'brand' && (
                                                        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg z-50 max-h-40 overflow-y-auto">
                                                            <button type="button" onClick={() => { setFilters(prev => ({ ...prev, brand: '' })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">All Brands</button>
                                                            {uniqueBrands.map(b => (
                                                                <button key={b} type="button" onClick={() => { setFilters(prev => ({ ...prev, brand: b })); setFilterDropdownOpen(null); }} className="w-full px-4 py-2 text-left text-xs hover:bg-gray-50 font-medium text-gray-600">{b}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={() => setShowFilterPanel(false)}
                                                    className="w-full py-2 bg-gray-900 text-white rounded-xl text-[10px] font-bold tracking-wider hover:bg-gray-800 transition-all mt-2 active:scale-[0.98]"
                                                >
                                                    APPLY FILTERS
                                                </button>
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowReportFormatModal(true)}
                                className="h-[38px] flex items-center justify-center gap-2 px-4 rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 transition-all active:scale-95 text-xs font-semibold shadow-sm"
                                title="Export Report (PDF / Excel)"
                            >
                                <PrinterIcon className="w-4 h-4 text-gray-500" />
                                <span>Report</span>
                            </button>
                            {canCreate && (
                                <button
                                    onClick={() => {
                                        resetForm();
                                        fetchDealReceives();
                                        setShowForm(true);
                                    }}
                                    className="w-full md:w-auto px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold rounded-xl shadow-lg shadow-blue-500/30 transition-all transform hover:scale-105 flex items-center justify-center gap-2 text-sm"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                    Add New
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>

            {/* Table / Content */}
            {!showForm && (
                isLoading ? (
                    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-16 text-center">
                        <p className="text-gray-400 text-sm">Loading...</p>
                    </div>
                ) : sortedRecords.length > 0 ? (
                    <>
                        {/* Mobile Responsive Cards View */}
                        <div className="block md:hidden space-y-3.5">
                            {groupedRecords.map(group => {
                                const isExpanded = expandedLc === group.lcNo;
                                const isChinaGroup = group.records.some(r => r.country === 'CHINA');
                                const currencySymbol = isChinaGroup ? '$' : '₹';
                                const totalQty = group.records.reduce((sum, r) => sum + (parseFloat(r.quantity) || 0), 0);
                                const totalBill = group.records.reduce((sum, r) => {
                                    const isChina = r.country === 'CHINA';
                                    const amountVal = parseFloat(r.amount) || 0;
                                    const billSum = isChina ? amountVal : (r.totalBill !== undefined ? r.totalBill : ((parseFloat(r.amount) || 0) + (parseFloat(r.indTruckFare) || 0) + (parseFloat(r.truckChangeFare) || 0) + (parseFloat(r.slofCf) || 0)));
                                    return sum + (parseFloat(billSum) || 0);
                                }, 0);

                                return (
                                    <div
                                        key={`cog-mob-group-${group.lcNo}`}
                                        className="bg-white rounded-2xl border border-gray-200/90 shadow-sm overflow-hidden transition-all duration-200"
                                    >
                                        {/* Group Header Card */}
                                        <div
                                            onClick={() => setExpandedLc(prev => prev === group.lcNo ? null : group.lcNo)}
                                            className={`p-3.5 cursor-pointer select-none transition-colors ${
                                                isExpanded ? 'bg-blue-50/60 border-b border-blue-100' : 'hover:bg-gray-50/80 active:bg-gray-100'
                                            }`}
                                        >
                                            {/* Top Row: LC No, Record count, and Action / Chevron */}
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleOpenLcConsumption(group.lcNo);
                                                        }}
                                                        className="inline-flex items-center justify-center px-2.5 py-1 text-xs font-bold text-blue-700 bg-white hover:bg-blue-600 hover:text-white border border-blue-200 rounded-lg shadow-2xs font-mono shrink-0 transition-colors"
                                                        title={`View LC Consumption History (${group.lcNo})`}
                                                    >
                                                        LC No: {group.lcNo}
                                                    </button>
                                                    <span className="text-[10px] font-bold text-blue-600 bg-blue-100/70 px-2 py-0.5 rounded-full shrink-0">
                                                        {group.records.length} {group.records.length === 1 ? 'record' : 'records'}
                                                    </span>
                                                </div>

                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    {group.lcNo && onNavigate && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                onNavigate('lc-management-section', group.lcNo);
                                                            }}
                                                            className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-100 transition-colors"
                                                            title="Go to LC"
                                                        >
                                                            <ArrowUpRightIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <ChevronDownIcon
                                                        className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${
                                                            isExpanded ? 'rotate-180 text-blue-600' : ''
                                                        }`}
                                                    />
                                                </div>
                                            </div>

                                            {/* Middle Row: Supplier & Total Qty */}
                                            <div className="flex items-center justify-between gap-2 mt-2.5">
                                                <div className="font-bold text-gray-900 text-sm truncate flex-1">
                                                    {group.exporter || 'No Supplier'}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <span className="font-black text-gray-800 text-xs">
                                                        {Math.round(totalQty).toLocaleString()} KG
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Bottom Row: Product & Total Bill */}
                                            <div className="flex items-center justify-between gap-2 mt-1">
                                                <div className="text-xs text-gray-500 truncate flex-1">
                                                    {group.product || '—'} {group.port ? `• ${group.port}` : ''}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <span className="font-black text-blue-600 text-sm">
                                                        {currencySymbol}{totalBill.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Group Child Records (when expanded) */}
                                        {isExpanded && (
                                            <div className="p-3 bg-slate-50/50 space-y-2.5 border-t border-gray-100 animate-in fade-in duration-150">
                                                {group.records.map((record, index) => {
                                                    const cardId = record._id || `${group.lcNo}-${index}`;
                                                    const isRecordExpanded = expandedRecordIds.has(cardId);
                                                    const isChina = record.country === 'CHINA';
                                                    const amountVal = parseFloat(record.amount) || 0;
                                                    const billSum = isChina ? amountVal : (record.totalBill !== undefined ? record.totalBill : ((parseFloat(record.amount) || 0) + (parseFloat(record.indTruckFare) || 0) + (parseFloat(record.truckChangeFare) || 0) + (parseFloat(record.slofCf) || 0)));
                                                    const rebatePct = isChina ? 0 : (record.rebate !== undefined ? record.rebate : (record.redate !== undefined ? record.redate : '2.9'));
                                                    const rebateVal = isChina ? 0 : (record.rebateAmount !== undefined ? record.rebateAmount : (record.redateAmount !== undefined ? record.redateAmount : ((billSum * (parseFloat(rebatePct) || 0)) / 100)));
                                                    const netBillVal = isChina ? amountVal : (record.netBill !== undefined ? record.netBill : (billSum - rebateVal));
                                                    const qtyVal = parseFloat(record.quantity) || 0;
                                                    const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
                                                    const dollarRateVal = parseFloat(record.rsToDollar) || 0;
                                                    const rateKgUsdVal = isChina ? (qtyVal ? (amountVal / qtyVal) : 0) : (dollarRateVal ? (rateKgVal / dollarRateVal) : 0);
                                                    const bdtRateVal = parseFloat(record.dollarRateBdt) || 0;
                                                    const rateKgBdtVal = rateKgUsdVal * bdtRateVal;
                                                    const cfExpVal = record.cfOtherExpense !== undefined ? record.cfOtherExpense : '9';
                                                    const costingKgVal = rateKgBdtVal + (parseFloat(cfExpVal) || 0);
                                                    const invoiceUsedInLcReceive = isInvoiceUsedInLcReceive(record);

                                                    return (
                                                        <div
                                                            key={`cog-mob-rec-${cardId}`}
                                                            className="bg-white rounded-xl border border-gray-200/80 shadow-2xs overflow-hidden transition-all"
                                                        >
                                                            {/* Record Header (Clickable to toggle details) */}
                                                            <div
                                                                onClick={() => toggleExpandRecord(cardId)}
                                                                className="p-3 cursor-pointer select-none hover:bg-slate-50 active:bg-slate-100 transition-colors"
                                                            >
                                                                <div className="flex items-start justify-between gap-2">
                                                                    <div className="min-w-0 flex-1">
                                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                                                                                {record.date ? formatDate(record.date) : '—'}
                                                                            </span>
                                                                            <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">
                                                                                #{index + 1}
                                                                            </span>
                                                                        </div>
                                                                        <div
                                                                            className={`font-black text-sm tracking-tight truncate mt-0.5 ${invoiceUsedInLcReceive ? 'text-green-600' : 'text-gray-900'}`}
                                                                            title={invoiceUsedInLcReceive ? 'Used in LC Receive' : undefined}
                                                                        >
                                                                            {record.invoiceNo || 'No Invoice'}
                                                                        </div>
                                                                        <div className="text-xs font-semibold text-gray-600 truncate mt-0.5">
                                                                            {record.brand || record.product || '—'}
                                                                        </div>
                                                                    </div>

                                                                    <div className="text-right shrink-0">
                                                                        <div className="text-[11px] font-bold text-gray-500 truncate max-w-[130px]">
                                                                            {record.truckNo ? `Truck: ${record.truckNo}` : '—'}
                                                                        </div>
                                                                        <div className="text-xs font-black text-gray-800 mt-0.5">
                                                                            {qtyVal ? `${qtyVal.toLocaleString()} KG` : '—'}
                                                                        </div>
                                                                        <div className="text-sm font-black text-blue-600 mt-0.5">
                                                                            {costingKgVal ? `৳${Number(costingKgVal).toFixed(2)}/KG` : '—'}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>

                                                            {/* Expanded Details Body */}
                                                            {isRecordExpanded && (
                                                                <div className="px-3 pb-3 pt-2 border-t border-gray-100 space-y-2 text-xs bg-slate-50/40 animate-in fade-in duration-150">
                                                                    <div className="flex items-center justify-between gap-3">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Supplier :</span>
                                                                        <span className="font-bold text-gray-800 text-right truncate">{record.supplier || '—'}</span>
                                                                    </div>

                                                                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-gray-100">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Product & Brand :</span>
                                                                        <span className="font-bold text-gray-800 text-right">
                                                                            {record.product || '—'} {record.brand ? `(${record.brand})` : ''}
                                                                        </span>
                                                                    </div>

                                                                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-gray-100">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Invoice Value :</span>
                                                                        <span className="font-bold text-gray-800 text-right">
                                                                            {record.amount ? `${isChina ? '$' : '₹'}${Number(record.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                                                        </span>
                                                                    </div>

                                                                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-gray-100">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Total Bill :</span>
                                                                        <span className="font-black text-gray-900 text-right">
                                                                            {billSum ? `${isChina ? '$' : '₹'}${Number(billSum).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                                                        </span>
                                                                    </div>

                                                                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-gray-100">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Rate/KG (BDT) :</span>
                                                                        <span className="font-bold text-gray-800 text-right">
                                                                            {rateKgBdtVal ? `${Number(rateKgBdtVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—'}
                                                                        </span>
                                                                    </div>

                                                                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-gray-100">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">C&F & Other :</span>
                                                                        <span className="font-bold text-gray-800 text-right">
                                                                            {cfExpVal ? `${Number(cfExpVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—'}
                                                                        </span>
                                                                    </div>

                                                                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-gray-100">
                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0">Costing/KG :</span>
                                                                        <span className="font-black text-blue-600 text-right text-sm">
                                                                            {costingKgVal ? `${Number(costingKgVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—'}
                                                                        </span>
                                                                    </div>

                                                                    {/* Action Buttons Row */}
                                                                    <div className="flex items-center gap-2 pt-3 border-t border-gray-200/80" onClick={e => e.stopPropagation()}>
                                                                        {record.lcNo && onNavigate && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    onNavigate('lc-management-section', record.lcNo);
                                                                                }}
                                                                                className="flex items-center justify-center gap-1 py-2 px-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/70 rounded-xl text-xs font-bold transition-all active:scale-95 shrink-0"
                                                                                title={`Open LC ${record.lcNo} in LC Management`}
                                                                            >
                                                                                <ArrowUpRightIcon className="w-3.5 h-3.5" />
                                                                                <span>LC</span>
                                                                            </button>
                                                                        )}
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setViewData(record);
                                                                            }}
                                                                            className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200/80 rounded-xl text-xs font-bold transition-all active:scale-95"
                                                                            title="View Details"
                                                                        >
                                                                            <EyeIcon className="w-3.5 h-3.5" />
                                                                            <span>View</span>
                                                                        </button>
                                                                        {canEdit && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    handleEdit(record);
                                                                                }}
                                                                                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200/70 rounded-xl text-xs font-bold transition-all active:scale-95"
                                                                                title="Edit Record"
                                                                            >
                                                                                <EditIcon className="w-3.5 h-3.5" />
                                                                                <span>Edit</span>
                                                                            </button>
                                                                        )}
                                                                        {canDelete && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    handleDelete(record._id);
                                                                                }}
                                                                                className="p-2 px-2.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200/70 rounded-xl transition-all active:scale-95 shrink-0 flex items-center justify-center"
                                                                                title="Delete Record"
                                                                            >
                                                                                <TrashIcon className="w-4 h-4" />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}

                                                {/* Bottom Bulk Rate Edit Bar (Visible Only When Expanded) */}
                                                {(() => {
                                                    const isChinaOnlyGroup = group.records.length > 0 && group.records.every(r => String(r.country || '').toUpperCase() === 'CHINA');
                                                    const rsSummary = getGroupRateSummary(group.records, 'rsToDollar', true);
                                                    const bdtSummary = getGroupRateSummary(group.records, 'dollarRateBdt', false);
                                                    const isEditingRates = editingGroupRatesLc === group.lcNo;
                                                    return (
                                                        <div
                                                            className="mt-2 p-3 bg-blue-50/70 rounded-xl border border-blue-200/70"
                                                            onClick={e => e.stopPropagation()}
                                                        >
                                                            {isEditingRates ? (
                                                                <div className="space-y-2.5">
                                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                                                        {!isChinaOnlyGroup && (
                                                                            <div>
                                                                                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">
                                                                                    Rs to Dollar Rate
                                                                                </label>
                                                                                <input
                                                                                    type="number"
                                                                                    step="any"
                                                                                    value={groupRateForm.rsToDollar}
                                                                                    onChange={e => setGroupRateForm(prev => ({ ...prev, rsToDollar: e.target.value }))}
                                                                                    placeholder="e.g. 85.00"
                                                                                    className="w-full px-2.5 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-bold text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                                                                                />
                                                                            </div>
                                                                        )}
                                                                        <div>
                                                                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">
                                                                                Dollar Rate BDT
                                                                            </label>
                                                                            <input
                                                                                type="number"
                                                                                step="any"
                                                                                value={groupRateForm.dollarRateBdt}
                                                                                onChange={e => setGroupRateForm(prev => ({ ...prev, dollarRateBdt: e.target.value }))}
                                                                                placeholder="e.g. 125.60"
                                                                                className="w-full px-2.5 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-bold text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                                                                            />
                                                                        </div>
                                                                    </div>
                                                                    <div className="flex items-center justify-center gap-2">
                                                                        <button
                                                                            type="button"
                                                                            disabled={isSavingGroupRates}
                                                                            onClick={handleCancelEditGroupRates}
                                                                            className="px-3 py-1.5 text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:bg-gray-50 rounded-lg transition-colors"
                                                                        >
                                                                            Cancel
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            disabled={isSavingGroupRates}
                                                                            onClick={() => handleSaveGroupRates(group)}
                                                                            className="px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 flex items-center gap-1"
                                                                        >
                                                                            <CheckIcon className="w-3.5 h-3.5" />
                                                                            <span>{isSavingGroupRates ? 'Saving...' : 'Save'}</span>
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            ) : (
                                                                <div className="flex items-center justify-center gap-4 flex-wrap text-center">
                                                                    <div className="flex items-center justify-center gap-4 flex-wrap">
                                                                        {!isChinaOnlyGroup && (
                                                                            <div>
                                                                                <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wider">Rs to Dollar Rate</div>
                                                                                <div className="text-xs font-black text-gray-800">{rsSummary.display !== '—' ? `₹${rsSummary.display}` : '—'}</div>
                                                                            </div>
                                                                        )}
                                                                        <div>
                                                                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wider">Dollar Rate BDT</div>
                                                                            <div className="text-xs font-black text-gray-800">{bdtSummary.display !== '—' ? `৳${bdtSummary.display}` : '—'}</div>
                                                                        </div>
                                                                    </div>
                                                                    {canEdit && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleStartEditGroupRates(group)}
                                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 hover:border-blue-600 rounded-lg text-xs font-bold transition-all active:scale-95 shadow-2xs"
                                                                        >
                                                                            <EditIcon className="w-3.5 h-3.5" />
                                                                            <span>Edit Rates</span>
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Desktop View & Print: Full 15-column Table */}
                        <div className="hidden md:block print:!block bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                        <div className="overflow-x-auto pb-1 cog-table-scroll-container" ref={tableContainerRef}>
                            <table className="w-full border-collapse">
                                <thead>
                                    <tr className="bg-gray-50 border-b border-gray-100">
                                        {isSelectionMode && (
                                            <th className="px-4 py-3 text-left" style={{ width: 40 }}>
                                                <input
                                                    type="checkbox"
                                                    checked={selectedItems.size === sortedRecords.length && sortedRecords.length > 0}
                                                    onChange={toggleSelectAll}
                                                    className="rounded"
                                                />
                                            </th>
                                        )}
                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider select-none whitespace-nowrap">
                                            SL No
                                        </th>
                                        <th onClick={() => requestSort('date')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Date <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="date" /></div>
                                        </th>
                                        <th onClick={() => requestSort('lcNo')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">LC No <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="lcNo" /></div>
                                        </th>
                                        <th onClick={() => requestSort('supplier')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none max-w-[140px] truncate">
                                            <div className="flex items-center gap-1">Supplier <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="supplier" /></div>
                                        </th>
                                        <th onClick={() => requestSort('invoiceNo')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Invoice No <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="invoiceNo" /></div>
                                        </th>
                                        <th onClick={() => requestSort('truckNo')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Truck No <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="truckNo" /></div>
                                        </th>
                                        <th onClick={() => requestSort('product')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Product <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="product" /></div>
                                        </th>
                                        <th onClick={() => requestSort('brand')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Brand <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="brand" /></div>
                                        </th>
                                        <th onClick={() => requestSort('quantity')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Quantity <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="quantity" /></div>
                                        </th>
                                        <th onClick={() => requestSort('amount')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Invoice Value <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="amount" /></div>
                                        </th>
                                        <th onClick={() => requestSort('totalBill')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Total Bill <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="totalBill" /></div>
                                        </th>
                                        <th onClick={() => requestSort('rateKgBdt')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Rate/KG BDT <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="rateKgBdt" /></div>
                                        </th>
                                        <th onClick={() => requestSort('cfOtherExpense')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">C&F & Other <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="cfOtherExpense" /></div>
                                        </th>
                                        <th onClick={() => requestSort('costingKg')} className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer select-none">
                                            <div className="flex items-center gap-1">Costing/kg <SortIcon config={sortConfig} columnKey="costOfGoods" targetKey="costingKg" /></div>
                                        </th>
                                        <th className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {groupedRecords.map(group => {
                                        const isExpanded = expandedLc === group.lcNo;
                                        const isCollapsed = !isExpanded;
                                        const isChinaGroup = group.records.some(r => r.country === 'CHINA');
                                        const currencySymbol = isChinaGroup ? '$' : '₹';
                                        const totalQty = group.records.reduce((sum, r) => sum + (parseFloat(r.quantity) || 0), 0);
                                        const totalInvoiceValue = group.records.reduce((sum, r) => sum + (parseFloat(r.amount) || 0), 0);
                                        const totalTruckFare = group.records.reduce((sum, r) => sum + (parseFloat(r.indTruckFare) || 0), 0);
                                        const totalTcf = group.records.reduce((sum, r) => sum + (parseFloat(r.truckChangeFare) || 0), 0);
                                        const totalSlofCf = group.records.reduce((sum, r) => sum + (parseFloat(r.slofCf) || 0), 0);
                                        const totalBill = group.records.reduce((sum, r) => {
                                            const isChina = r.country === 'CHINA';
                                            const amountVal = parseFloat(r.amount) || 0;
                                            const billSum = isChina ? amountVal : (r.totalBill !== undefined ? r.totalBill : ((parseFloat(r.amount) || 0) + (parseFloat(r.indTruckFare) || 0) + (parseFloat(r.truckChangeFare) || 0) + (parseFloat(r.slofCf) || 0)));
                                            return sum + (parseFloat(billSum) || 0);
                                        }, 0);
                                        return (
                                            <React.Fragment key={group.lcNo}>
                                                <tr
                                                    className="bg-blue-50/40 border-b border-gray-100 hover:bg-blue-50/60 cursor-pointer select-none transition-colors"
                                                    onClick={() => setExpandedLc(prev => prev === group.lcNo ? null : group.lcNo)}
                                                >
                                                    <td colSpan={isSelectionMode ? 16 : 15} className="px-4 py-3.5 text-[13px] font-bold text-blue-700">
                                                        <div className="flex items-center justify-between gap-4">
                                                            <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
                                                                 <div className="flex items-center gap-2 shrink-0 leading-none">
                                                                     <button
                                                                         type="button"
                                                                         onClick={(e) => {
                                                                             e.stopPropagation();
                                                                             setExpandedLc(prev => prev === group.lcNo ? null : group.lcNo);
                                                                         }}
                                                                         className="p-1 hover:bg-blue-100/80 rounded-md transition-colors text-blue-600 shrink-0 cursor-pointer"
                                                                         title={isCollapsed ? "Expand Group" : "Collapse Group"}
                                                                     >
                                                                         <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 shrink-0 ${isCollapsed ? '-rotate-90' : ''}`} />
                                                                     </button>
                                                                     <button
                                                                         type="button"
                                                                         onClick={(e) => {
                                                                             e.stopPropagation();
                                                                             handleOpenLcConsumption(group.lcNo);
                                                                         }}
                                                                         className="inline-flex items-center justify-center px-2.5 py-1 text-[12px] font-bold text-blue-700 bg-white hover:bg-blue-600 hover:text-white border border-blue-200/90 hover:border-blue-600 rounded-lg shadow-2xs transition-all active:scale-95 cursor-pointer font-mono select-none"
                                                                         title={`View LC Consumption History (${group.lcNo})`}
                                                                     >
                                                                         LC No: {group.lcNo}
                                                                     </button>
                                                                 </div>
                                                                 <div className="w-[75px] shrink-0 flex items-center">
                                                                     <span className="inline-flex items-center justify-center leading-none text-[10px] font-bold text-blue-600 bg-blue-100/60 px-2 py-1 rounded-md select-none">
                                                                         {group.records.length} {group.records.length === 1 ? 'record' : 'records'}
                                                                     </span>
                                                                 </div>
                                                                 <div className="w-[240px] shrink-0 flex items-center">
                                                                     {group.exporter && (
                                                                         <span className="inline-block leading-none text-[11px] font-bold text-gray-700 bg-white border border-gray-200/90 px-2.5 py-1 rounded-md shadow-2xs max-w-full truncate select-none" title={`Exporter: ${group.exporter}`}>
                                                                             {group.exporter}
                                                                         </span>
                                                                     )}
                                                                 </div>
                                                                 <div className="w-[220px] shrink-0 flex items-center">
                                                                     {group.product && (
                                                                         <span className="inline-block leading-none text-[11px] font-bold text-gray-700 bg-white border border-gray-200/90 px-2.5 py-1 rounded-md shadow-2xs max-w-full truncate select-none" title={`Product: ${group.product}`}>
                                                                             {group.product}
                                                                         </span>
                                                                     )}
                                                                 </div>
                                                                 <div className="w-[140px] shrink-0 flex items-center">
                                                                     {group.port && (
                                                                         <span className="inline-block leading-none text-[11px] font-bold text-gray-700 bg-white border border-gray-200/90 px-2.5 py-1 rounded-md shadow-2xs max-w-full truncate select-none" title={`Port: ${group.port}`}>
                                                                             {group.port}
                                                                         </span>
                                                                     )}
                                                                 </div>
                                                             </div>
                                                             <div className="flex items-center gap-3.5 text-xs text-gray-500 pr-2 shrink-0">
                                                                  <div className="w-[110px] shrink-0 flex flex-col items-center text-center leading-tight whitespace-nowrap">
                                                                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Total Qty</span>
                                                                      <span className="text-[12.5px] font-extrabold text-gray-800">{totalQty.toLocaleString()} kg</span>
                                                                  </div>
                                                                  <div className="w-[150px] shrink-0 flex flex-col items-center text-center leading-tight whitespace-nowrap">
                                                                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Total Invoice Value</span>
                                                                      <span className="text-[12.5px] font-extrabold text-gray-800">{currencySymbol}{totalInvoiceValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                                  </div>
                                                                  <div className="w-[130px] shrink-0 flex flex-col items-center text-center leading-tight whitespace-nowrap">
                                                                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Total Truck Fare</span>
                                                                      <span className={`text-[12.5px] font-extrabold ${isChinaGroup ? 'text-gray-400' : 'text-gray-800'}`}>
                                                                          {isChinaGroup ? '—' : `₹${totalTruckFare.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                                                      </span>
                                                                  </div>
                                                                  <div className="w-[120px] shrink-0 flex flex-col items-center text-center leading-tight whitespace-nowrap">
                                                                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400" title="Truck Change Fare">Total TCF</span>
                                                                      <span className={`text-[12.5px] font-extrabold ${isChinaGroup ? 'text-gray-400' : 'text-gray-800'}`}>
                                                                          {isChinaGroup ? '—' : `₹${totalTcf.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                                                      </span>
                                                                  </div>
                                                                  <div className="w-[130px] shrink-0 flex flex-col items-center text-center leading-tight whitespace-nowrap">
                                                                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400" title="SLOF / CF">Total Slof/CF</span>
                                                                      <span className={`text-[12.5px] font-extrabold ${isChinaGroup ? 'text-gray-400' : 'text-gray-800'}`}>
                                                                          {isChinaGroup ? '—' : `₹${totalSlofCf.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                                                      </span>
                                                                  </div>
                                                                  <div className="w-[150px] shrink-0 flex flex-col items-center text-center leading-tight whitespace-nowrap">
                                                                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Total Bill</span>
                                                                      <span className="text-[12.5px] font-extrabold text-gray-800">{currencySymbol}{totalBill.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                                  </div>
                                                                  <div className="w-[95px] shrink-0 flex items-center justify-end">
                                                                      {group.lcNo && onNavigate && (
                                                                          <button
                                                                              type="button"
                                                                              onClick={(e) => {
                                                                                  e.stopPropagation();
                                                                                  onNavigate('lc-management-section', group.lcNo);
                                                                              }}
                                                                              title={`Go to LC ${group.lcNo} in LC Management`}
                                                                              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-blue-700 bg-white hover:bg-blue-600 hover:text-white border border-blue-200 hover:border-blue-600 rounded-lg shadow-xs hover:shadow transition-all duration-150 transform active:scale-95 cursor-pointer group select-none shrink-0"
                                                                          >
                                                                              <LCManagerIcon className="w-3.5 h-3.5 text-blue-600 group-hover:text-white transition-colors" />
                                                                              <span>Go to LC</span>
                                                                              <ArrowUpRightIcon className="w-3 h-3 text-blue-500 group-hover:text-white transition-colors opacity-70" />
                                                                          </button>
                                                                      )}
                                                                  </div>
                                                              </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                                {!isCollapsed && group.records.map((record, index) => {
                                                    const isSelected = selectedItems.has(record._id);
                                                    const isChina = record.country === 'CHINA';
                                                    const amountVal = parseFloat(record.amount) || 0;
                                                    const billSum = isChina ? amountVal : (record.totalBill !== undefined ? record.totalBill : ((parseFloat(record.amount) || 0) + (parseFloat(record.indTruckFare) || 0) + (parseFloat(record.truckChangeFare) || 0) + (parseFloat(record.slofCf) || 0)));
                                                    const rebatePct = isChina ? 0 : (record.rebate !== undefined ? record.rebate : (record.redate !== undefined ? record.redate : '2.9'));
                                                    const rebateVal = isChina ? 0 : (record.rebateAmount !== undefined ? record.rebateAmount : (record.redateAmount !== undefined ? record.redateAmount : ((billSum * (parseFloat(rebatePct) || 0)) / 100)));
                                                    const netBillVal = isChina ? amountVal : (record.netBill !== undefined ? record.netBill : (billSum - rebateVal));
                                                    const qtyVal = parseFloat(record.quantity) || 0;
                                                    const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
                                                    const dollarRateVal = parseFloat(record.rsToDollar) || 0;
                                                    const rateKgUsdVal = isChina ? (qtyVal ? (amountVal / qtyVal) : 0) : (dollarRateVal ? (rateKgVal / dollarRateVal) : 0);
                                                    const bdtRateVal = parseFloat(record.dollarRateBdt) || 0;
                                                    const rateKgBdtVal = rateKgUsdVal * bdtRateVal;
                                                    const cfExpVal = record.cfOtherExpense !== undefined ? record.cfOtherExpense : '9';
                                                    const costingKgVal = rateKgBdtVal + (parseFloat(cfExpVal) || 0);
                                                    const rowHighlighted = isHighlighted(record);
                                                    const invoiceUsedInLcReceive = isInvoiceUsedInLcReceive(record);
                                                    return (
                                                        <tr
                                                            key={record._id}
                                                            ref={el => {
                                                                if (record._id) rowRefs.current[record._id] = el;
                                                                if (record.invoiceNo) rowRefs.current[record.invoiceNo] = el;
                                                                if (record.dealReceiveId) rowRefs.current[record.dealReceiveId] = el;
                                                            }}
                                                            className={`border-b border-gray-50 transition-colors hover:bg-gray-50/70 ${isSelected ? 'bg-blue-50' : ''} ${rowHighlighted ? 'notif-row-highlight' : ''}`}
                                                            onClick={() => { if (isSelectionMode) toggleSelection(record._id); }}
                                                            onContextMenu={e => {
                                                                e.preventDefault();
                                                                setIsSelectionMode(true);
                                                                toggleSelection(record._id);
                                                            }}
                                                        >
                                                            {isSelectionMode && (
                                                                <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={isSelected}
                                                                        onChange={() => { if (!isSelectionMode) setIsSelectionMode(true); toggleSelection(record._id); }}
                                                                        className="rounded"
                                                                    />
                                                                </td>
                                                            )}
                                                            <td className="px-4 py-3 text-[13px] font-medium text-gray-500 whitespace-nowrap">
                                                                {index + 1}
                                                            </td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{record.date ? formatDate(record.date) : '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] font-semibold text-gray-800">
                                                                {record.lcNo ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleOpenLcConsumption(record.lcNo);
                                                                        }}
                                                                        className="inline-flex items-center justify-center px-2 py-0.5 text-[11px] font-bold text-blue-700 bg-blue-50/90 hover:bg-blue-600 hover:text-white border border-blue-200/90 hover:border-blue-600 rounded-md shadow-2xs transition-all active:scale-95 cursor-pointer font-mono select-none"
                                                                        title={`View LC Consumption History (${record.lcNo})`}
                                                                    >
                                                                        {record.lcNo}
                                                                    </button>
                                                                ) : '—'}
                                                            </td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800 max-w-[140px] truncate" title={record.supplier || ''}>{record.supplier || '—'}</td>
                                                            <td
                                                                className={`px-4 py-3 text-[13px] ${invoiceUsedInLcReceive ? 'text-green-600 font-semibold' : 'text-gray-800'}`}
                                                                title={invoiceUsedInLcReceive ? 'Used in LC Receive' : undefined}
                                                            >
                                                                {record.invoiceNo || '—'}
                                                            </td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{record.truckNo || '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{record.product || '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{record.brand || '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{record.quantity || '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{record.amount ? `${isChina ? '$' : '₹'}${Number(record.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{billSum !== undefined && billSum !== null && billSum !== '' ? `${isChina ? '$' : '₹'}${Number(billSum).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{rateKgBdtVal !== undefined && rateKgBdtVal !== null && rateKgBdtVal !== '' ? `${Number(rateKgBdtVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{cfExpVal !== undefined && cfExpVal !== null && cfExpVal !== '' ? `${Number(cfExpVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—'}</td>
                                                            <td className="px-4 py-3 text-[13px] text-gray-800">{costingKgVal !== undefined && costingKgVal !== null && costingKgVal !== '' ? `${Number(costingKgVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—'}</td>
                                                            <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
                                                                <div className="flex items-center justify-end gap-1">
                                                                    {record.lcNo && onNavigate && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                onNavigate('lc-management-section', record.lcNo);
                                                                            }}
                                                                            className="p-1.5 rounded-lg hover:bg-blue-50 text-gray-500 hover:text-blue-600 transition-colors"
                                                                            title={`Open LC ${record.lcNo} in LC Management`}
                                                                        >
                                                                            <ArrowUpRightIcon className="w-4 h-4" />
                                                                        </button>
                                                                    )}
                                                                    <button onClick={() => setViewData(record)} className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors" title="View">
                                                                        <EyeIcon className="w-4 h-4 text-gray-500 hover:text-blue-600 transition-colors" />
                                                                    </button>
                                                                    {canEdit && (
                                                                        <button onClick={() => handleEdit(record)} className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors" title="Edit">
                                                                            <EditIcon className="w-4 h-4 text-gray-500 hover:text-yellow-500 transition-colors" />
                                                                        </button>
                                                                    )}
                                                                    {canDelete && (
                                                                        <button onClick={() => handleDelete(record._id)} className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors" title="Delete">
                                                                            <TrashIcon className="w-4 h-4 text-gray-500 hover:text-red-500 transition-colors" />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                                {!isCollapsed && (() => {
                                                    const isChinaOnlyGroup = group.records.length > 0 && group.records.every(r => String(r.country || '').toUpperCase() === 'CHINA');
                                                    const rsSummary = getGroupRateSummary(group.records, 'rsToDollar', true);
                                                    const bdtSummary = getGroupRateSummary(group.records, 'dollarRateBdt', false);
                                                    const isEditingRates = editingGroupRatesLc === group.lcNo;
                                                    return (
                                                        <tr className="bg-slate-50/90 border-b border-blue-100/80 print:hidden" onClick={e => e.stopPropagation()}>
                                                            <td colSpan={isSelectionMode ? 16 : 15} className="px-4 py-2.5">
                                                                <div className="flex items-center justify-center gap-6 flex-wrap">
                                                                    {isEditingRates ? (
                                                                        <div className="flex items-center justify-center gap-4 flex-wrap">
                                                                            <div className="flex items-center justify-center gap-4 flex-wrap">
                                                                                {!isChinaOnlyGroup && (
                                                                                    <div className="flex items-center gap-2">
                                                                                        <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                                                                                            Rs to Dollar Rate:
                                                                                        </label>
                                                                                        <input
                                                                                            type="number"
                                                                                            step="any"
                                                                                            value={groupRateForm.rsToDollar}
                                                                                            onChange={e => setGroupRateForm(prev => ({ ...prev, rsToDollar: e.target.value }))}
                                                                                            placeholder="e.g. 85.00"
                                                                                            className="w-28 px-2.5 py-1 bg-white border border-blue-300 rounded-lg text-xs font-bold text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                                                                                        />
                                                                                    </div>
                                                                                )}
                                                                                <div className="flex items-center gap-2">
                                                                                    <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                                                                                        Dollar Rate BDT:
                                                                                    </label>
                                                                                    <input
                                                                                        type="number"
                                                                                        step="any"
                                                                                        value={groupRateForm.dollarRateBdt}
                                                                                        onChange={e => setGroupRateForm(prev => ({ ...prev, dollarRateBdt: e.target.value }))}
                                                                                        placeholder="e.g. 125.60"
                                                                                        className="w-28 px-2.5 py-1 bg-white border border-blue-300 rounded-lg text-xs font-bold text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                                                                                    />
                                                                                </div>
                                                                            </div>
                                                                            <div className="flex items-center gap-2">
                                                                                <button
                                                                                    type="button"
                                                                                    disabled={isSavingGroupRates}
                                                                                    onClick={handleCancelEditGroupRates}
                                                                                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:bg-gray-100 rounded-lg transition-colors"
                                                                                >
                                                                                    <XIcon className="w-3.5 h-3.5" />
                                                                                    <span>Cancel</span>
                                                                                </button>
                                                                                <button
                                                                                    type="button"
                                                                                    disabled={isSavingGroupRates}
                                                                                    onClick={() => handleSaveGroupRates(group)}
                                                                                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 shadow-2xs"
                                                                                >
                                                                                    <CheckIcon className="w-3.5 h-3.5" />
                                                                                    <span>{isSavingGroupRates ? 'Saving...' : 'Save Changes'}</span>
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    ) : (
                                                                        <>
                                                                            <div className="flex items-center justify-center gap-6 flex-wrap">
                                                                                {!isChinaOnlyGroup && (
                                                                                    <div className="flex items-center gap-2">
                                                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Rs to Dollar Rate:</span>
                                                                                        <span className="text-xs font-black text-gray-800 bg-white px-2.5 py-1 rounded-lg border border-gray-200/80">
                                                                                            {rsSummary.display !== '—' ? `₹${rsSummary.display}` : '—'}
                                                                                        </span>
                                                                                    </div>
                                                                                )}
                                                                                <div className="flex items-center gap-2">
                                                                                    <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Dollar Rate BDT:</span>
                                                                                    <span className="text-xs font-black text-gray-800 bg-white px-2.5 py-1 rounded-lg border border-gray-200/80">
                                                                                        {bdtSummary.display !== '—' ? `৳${bdtSummary.display}` : '—'}
                                                                                    </span>
                                                                                </div>
                                                                            </div>
                                                                            {canEdit && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => handleStartEditGroupRates(group)}
                                                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 hover:border-blue-600 rounded-lg text-xs font-bold transition-all active:scale-95 shadow-2xs cursor-pointer"
                                                                                    title={`Edit Rs to Dollar Rate & Dollar Rate BDT for all entries of LC ${group.lcNo}`}
                                                                                >
                                                                                    <EditIcon className="w-3.5 h-3.5" />
                                                                                    <span>Edit Rates</span>
                                                                                </button>
                                                                            )}
                                                                        </>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    );
                                                })()}
                                            </React.Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Table Bottom Navigation Bar */}
                        <TableScrollNav className="hidden md:flex" containerRef={tableContainerRef} count={sortedRecords.length} />
                    </div>
                    </>
                ) : (
                    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-16 text-center">
                        <BoxIcon className="w-14 h-14 text-gray-200 mx-auto mb-4" />
                        <p className="text-base font-semibold text-gray-500 mb-1">No records found</p>
                        <p className="text-sm text-gray-400">Add a new Cost of Goods entry to get started.</p>
                    </div>
                )
            )}

            {showForm && (
                <div className="relative overflow-hidden rounded-2xl bg-white/60 backdrop-blur-[40px] border border-white/50 shadow-2xl p-8 transition-all duration-300">
                    <div className="flex items-center justify-between pb-6 mb-6 border-b border-gray-100">
                        <div>
                            <h3 className="text-lg font-black text-gray-900 tracking-tight">{editingId ? 'Edit Record' : 'New Cost of Goods Entry'}</h3>
                            <p className="text-[10px] font-bold text-blue-600 uppercase tracking-widest mt-0.5">Cost of Goods Record</p>
                        </div>
                        <div className="flex items-center space-x-3">
                            {/* Country Dropdown (INDIA / CHINA) */}
                            <div className="relative" ref={countryDropdownRef}>
                                <button
                                    type="button"
                                    onClick={() => setCountryDropdownOpen(!countryDropdownOpen)}
                                    className="flex items-center justify-between space-x-2.5 px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 shadow-sm hover:border-blue-300 hover:bg-gray-50 transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/10 min-w-[100px]"
                                >
                                    <span>{formData.country || 'INDIA'}</span>
                                    <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${countryDropdownOpen ? 'rotate-180 text-blue-600' : ''}`} />
                                </button>
                                {countryDropdownOpen && (
                                    <div className="absolute right-0 top-full mt-1.5 w-32 bg-white border border-gray-100 rounded-xl shadow-xl z-50 py-1 overflow-hidden animate-fade-in">
                                        {['INDIA', 'CHINA'].map((country) => (
                                            <button
                                                key={country}
                                                type="button"
                                                onClick={() => {
                                                    setFormData(prev => ({ ...prev, country }));
                                                    setCountryDropdownOpen(false);
                                                }}
                                                className={`w-full text-left px-3.5 py-2 text-xs font-bold transition-colors flex items-center justify-between ${
                                                    (formData.country || 'INDIA') === country
                                                        ? 'bg-blue-50 text-blue-600'
                                                        : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                                                }`}
                                            >
                                                <span>{country}</span>
                                                {(formData.country || 'INDIA') === country && (
                                                    <CheckIcon className="w-3.5 h-3.5 text-blue-600" />
                                                )}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <button onClick={() => { setShowForm(false); resetForm(); }} className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>
                    </div>

                    <form
                        onSubmit={handleSubmit}
                        noValidate
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                e.preventDefault();
                            }
                        }}
                        className="space-y-4"
                    >
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                            {/* Date Field */}
                            <CustomDatePicker
                                label="Date"
                                value={formData.date}
                                onChange={(e) => setFormData(prev => ({ ...prev, date: e.target.value }))}
                                name="date"
                                required
                                compact={true}
                                labelClassName="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1"
                            />

                            {/* Split: 1st Deal Receive ID & 2nd LC NO */}
                            <div className="grid grid-cols-2 gap-2">
                                {/* 1st: Deal Receive ID Dropdown */}
                                <div className="space-y-1.5 relative" ref={dealReceiveDropdownRef}>
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1 truncate block" title="DEAL RECEIVE ID">
                                    Deal Receive ID
                                </label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            placeholder="Select DR..."
                                            value={dealReceiveDropdownOpen ? dealReceiveSearchQuery : (formData.dealReceiveId || '')}
                                            onChange={(e) => {
                                                setDealReceiveSearchQuery(e.target.value);
                                                setHighlightedDealReceiveIndex(-1);
                                                if (!dealReceiveDropdownOpen) setDealReceiveDropdownOpen(true);
                                            }}
                                            onFocus={() => {
                                                setDealReceiveDropdownOpen(true);
                                                setDealReceiveSearchQuery('');
                                                setHighlightedDealReceiveIndex(-1);
                                                fetchDealReceives();
                                            }}
                                            onKeyDown={handleDealReceiveKeyDown}
                                            autoComplete="off"
                                            className="w-full px-3 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none pr-7 font-bold text-blue-600"
                                        />
                                        {formData.dealReceiveId && !dealReceiveDropdownOpen ? (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleDealReceiveClear();
                                                }}
                                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 p-0.5 transition-colors"
                                                title="Clear Deal Receive"
                                            >
                                                <XIcon className="w-3.5 h-3.5" />
                                            </button>
                                        ) : (
                                            <SearchIcon className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
                                        )}
                                    </div>
                                    {dealReceiveDropdownOpen && (
                                        <div className="absolute top-full left-0 mt-1.5 bg-white border border-gray-100 rounded-2xl shadow-2xl z-[120] max-h-56 overflow-y-auto py-1 min-w-[260px] sm:min-w-[280px]">
                                            {filteredDealReceives.length > 0 ? (
                                                filteredDealReceives.map((dr, idx) => {
                                                    const drId = dr.receiveId || `DR${String(idx + 1).padStart(4, '0')}`;
                                                    const pId = (dr.purchaseId || '').replace(/-/g, '');
                                                    const truckStr = dr.truckNo || (Array.isArray(dr.truckNumbers) ? dr.truckNumbers.filter(Boolean).join(', ') : '') || '';
                                                    return (
                                                        <button
                                                            key={dr._id || idx}
                                                            type="button"
                                                            onMouseEnter={() => setHighlightedDealReceiveIndex(idx)}
                                                            onClick={() => handleDealReceiveSelect(dr)}
                                                            className={`w-full px-3.5 py-2.5 text-left text-xs transition-colors group ${
                                                                highlightedDealReceiveIndex === idx
                                                                    ? 'bg-blue-50'
                                                                    : formData.dealReceiveId === drId
                                                                        ? 'bg-blue-50/60'
                                                                        : 'hover:bg-blue-50'
                                                            }`}
                                                        >
                                                            <div className="flex items-center justify-between gap-1.5">
                                                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                                                    <span className="font-bold text-blue-600 group-hover:text-blue-700">{drId}</span>
                                                                    {truckStr ? (
                                                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200/60 truncate max-w-[130px]" title={`Truck: ${truckStr}`}>
                                                                            {truckStr}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-[10px] font-medium text-gray-400">
                                                                            (No Truck)
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {pId && (
                                                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 shrink-0">
                                                                        {pId}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="text-[10px] text-gray-400 font-medium truncate mt-0.5">
                                                                {dr.product || '—'} {dr.brand ? `(${dr.brand})` : ''} • {dr.supplier || dr.exporter || '—'}
                                                            </div>
                                                        </button>
                                                    );
                                                })
                                            ) : (
                                                <div className="px-4 py-4 text-center text-gray-400 text-xs">
                                                    {dealReceiveSearchQuery.trim()
                                                        ? 'No matching Deal Receive found'
                                                        : 'No available Deal Receive (already recorded in Cost of Goods)'}
                                                </div>
                                            )}
                                        </div>
                                    )}
                            </div>

                            {/* LC No Searchable Dropdown */}
                            <div className="space-y-1.5 relative" ref={lcDropdownRef}>
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1 truncate block" title="LC NO">
                                    LC No
                                </label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            placeholder="Search LC..."
                                            value={lcDropdownOpen ? lcSearchQuery : (formData.lcNo || '')}
                                            onChange={(e) => {
                                                setLcSearchQuery(e.target.value);
                                                setHighlightedLcIndex(-1);
                                                if (!lcDropdownOpen) setLcDropdownOpen(true);
                                            }}
                                            onFocus={() => {
                                                setLcDropdownOpen(true);
                                                setLcSearchQuery('');
                                                setHighlightedLcIndex(-1);
                                            }}
                                            onKeyDown={handleLcKeyDown}
                                            autoComplete="off"
                                            className="w-full px-3 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none pr-7 font-semibold text-gray-800"
                                            required={!formData.dealReceiveId}
                                        />
                                        {formData.lcNo && !lcDropdownOpen ? (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setFormData(prev => ({
                                                        ...prev,
                                                        lcNo: '',
                                                        importer: '',
                                                        exporter: ''
                                                    }));
                                                    setLcSearchQuery('');
                                                    setHighlightedLcIndex(-1);
                                                }}
                                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 p-0.5 transition-colors"
                                                title="Clear LC"
                                            >
                                                <XIcon className="w-3.5 h-3.5" />
                                            </button>
                                        ) : (
                                            <SearchIcon className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
                                        )}
                                    </div>
                                    {lcDropdownOpen && (
                                        <div className="absolute top-full left-0 mt-1.5 bg-white border border-gray-100 rounded-2xl shadow-2xl z-[120] max-h-56 overflow-y-auto py-1 min-w-[260px] sm:min-w-[280px]">
                                            {filteredLcs.length > 0 ? (
                                                filteredLcs.map((lc, idx) => {
                                                    const uniqueProducts = [...new Set([
                                                        ...(lc.productsList || []).map(p => p.productName || p.product).filter(Boolean),
                                                        lc.productName
                                                    ].filter(Boolean))];
                                                    const productStr = uniqueProducts.join(', ');

                                                    return (
                                                        <button
                                                            key={lc._id || idx}
                                                            type="button"
                                                            onMouseEnter={() => setHighlightedLcIndex(idx)}
                                                            onClick={() => handleLcSelect(lc)}
                                                            className={`w-full px-3.5 py-2.5 text-left text-xs transition-colors group ${highlightedLcIndex === idx
                                                                ? 'bg-blue-50'
                                                                : formData.lcNo === lc.lcNo
                                                                    ? 'bg-blue-50/60'
                                                                    : 'hover:bg-blue-50'
                                                                }`}
                                                        >
                                                            <div className="flex items-center justify-between gap-1.5">
                                                                <span className="font-bold text-blue-600 group-hover:text-blue-700">{lc.lcNo}</span>
                                                                {productStr && (
                                                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200/60 truncate max-w-[140px]" title={`Product: ${productStr}`}>
                                                                        {productStr}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="text-[10px] text-gray-400 font-medium uppercase tracking-wider mt-0.5 truncate">
                                                                {lc.importerName || '—'} → {lc.exporterName || '—'}
                                                            </div>
                                                        </button>
                                                    );
                                                })
                                            ) : (
                                                <div className="px-4 py-4 text-center text-gray-400 text-xs">
                                                    {formData.product ? `No matching LC found for ${formData.product}` : 'No LC found'}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Importer (Auto Fill) */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Importer (Auto fill)</label>
                                <input
                                    type="text"
                                    value={formData.importer}
                                    readOnly
                                    placeholder={formData.importer ? '' : 'Select LC No first'}
                                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 cursor-not-allowed outline-none"
                                />
                            </div>

                            {/* Exporter (Auto Fill) */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Exporter (Auto fill)</label>
                                <input
                                    type="text"
                                    value={formData.exporter}
                                    readOnly
                                    placeholder={formData.exporter ? '' : 'Select LC No first'}
                                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 cursor-not-allowed outline-none"
                                />
                            </div>

                            {/* Supplier Searchable Dropdown */}
                            <div className="space-y-1.5 relative" ref={supplierDropdownRef}>
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Supplier</label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        placeholder="Search & Select Supplier..."
                                        value={supplierDropdownOpen ? supplierSearchQuery : (formData.supplier || '')}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setSupplierSearchQuery(val);
                                            setFormData(prev => ({ ...prev, supplier: val }));
                                            setHighlightedSupplierIndex(-1);
                                            if (!supplierDropdownOpen) setSupplierDropdownOpen(true);
                                        }}
                                        onFocus={() => {
                                            setSupplierDropdownOpen(true);
                                            setSupplierSearchQuery('');
                                            setHighlightedSupplierIndex(-1);
                                        }}
                                        onKeyDown={handleSupplierKeyDown}
                                        autoComplete="off"
                                        className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none pr-10"
                                        required
                                    />
                                    <SearchIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                                </div>
                                {supplierDropdownOpen && (
                                    <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-gray-100 rounded-2xl shadow-2xl z-[110] max-h-56 overflow-y-auto py-1">
                                        {filteredSuppliersForExporter.filter(s => (s.name || '').toLowerCase().includes(supplierSearchQuery.toLowerCase())).length > 0 ? (
                                            filteredSuppliersForExporter.filter(s => (s.name || '').toLowerCase().includes(supplierSearchQuery.toLowerCase())).map((sup, idx) => (
                                                <button
                                                    key={sup._id}
                                                    type="button"
                                                    onMouseEnter={() => setHighlightedSupplierIndex(idx)}
                                                    onClick={() => {
                                                        setFormData(prev => ({ ...prev, supplier: sup.name }));
                                                        setSupplierDropdownOpen(false);
                                                        setSupplierSearchQuery('');
                                                        setHighlightedSupplierIndex(-1);
                                                    }}
                                                    className={`w-full px-5 py-3 text-left text-sm transition-colors group ${highlightedSupplierIndex === idx
                                                        ? 'bg-blue-50'
                                                        : formData.supplier === sup.name
                                                            ? 'bg-blue-50/60'
                                                            : 'hover:bg-blue-50'
                                                        }`}
                                                >
                                                    <div className="font-bold text-blue-600 group-hover:text-blue-700">{sup.name}</div>
                                                </button>
                                            ))
                                        ) : (
                                            <div className="px-5 py-6 text-center text-gray-400">
                                                <BoxIcon className="w-7 h-7 mb-2 mx-auto opacity-20" />
                                                <p className="text-xs font-medium">No suppliers found</p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Invoice No */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Invoice No</label>
                                <input
                                    type="text"
                                    name="invoiceNo"
                                    value={formData.invoiceNo}
                                    onChange={handleInputChange}
                                    placeholder="Enter Invoice No..."
                                    className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                />
                            </div>

                            {/* Truck No */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Truck No</label>
                                <input
                                    type="text"
                                    name="truckNo"
                                    value={formData.truckNo}
                                    onChange={handleInputChange}
                                    placeholder="Enter Truck No..."
                                    className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                />
                            </div>

                            {/* Product Auto Fill or Dropdown Select */}
                            <div className="space-y-1.5 relative" ref={productDropdownRef}>
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Product</label>
                                {hasMultipleProducts && !formData.dealReceiveId ? (
                                    <div className="relative">
                                        <input
                                            type="text"
                                            readOnly
                                            placeholder="Select Product (Multiple available)"
                                            value={formData.product || ''}
                                            onClick={() => setProductDropdownOpen(true)}
                                            onKeyDown={handleProductKeyDown}
                                            className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 cursor-pointer outline-none select-none"
                                            required
                                        />
                                        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3">
                                            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
                                        </div>
                                        {productDropdownOpen && (
                                            <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-gray-100 rounded-2xl shadow-2xl z-[110] max-h-56 overflow-y-auto py-1">
                                                {selectedLcProducts.map((prod, idx) => (
                                                    <button
                                                        key={prod}
                                                        type="button"
                                                        onMouseEnter={() => setHighlightedProductIndex(idx)}
                                                        onClick={() => handleProductSelect(prod)}
                                                        className={`w-full px-5 py-3 text-left text-sm transition-colors group ${highlightedProductIndex === idx
                                                            ? 'bg-blue-50'
                                                            : formData.product === prod
                                                                ? 'bg-blue-50/60'
                                                                : 'hover:bg-blue-50'
                                                            }`}
                                                    >
                                                        <div className="font-bold text-blue-600 group-hover:text-blue-700">{prod}</div>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <input
                                        type="text"
                                        value={formData.product}
                                        readOnly
                                        placeholder={formData.dealReceiveId ? "Auto filled" : "Select Deal Receive ID first"}
                                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 cursor-not-allowed outline-none"
                                    />
                                )}
                            </div>

                            {/* Brand searchable dropdown */}
                            <div className="space-y-1.5 relative" ref={brandDropdownRef}>
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Brand</label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        placeholder={formData.product ? "Search & Select Brand..." : "Select Product first"}
                                        value={brandDropdownOpen ? brandSearchQuery : (formData.brand || '')}
                                        onChange={(e) => {
                                            setBrandSearchQuery(e.target.value);
                                            setHighlightedBrandIndex(-1);
                                            if (!brandDropdownOpen) setBrandDropdownOpen(true);
                                        }}
                                        onFocus={() => {
                                            if (!formData.product) return;
                                            setBrandDropdownOpen(true);
                                            setBrandSearchQuery('');
                                            setHighlightedBrandIndex(-1);
                                        }}
                                        onKeyDown={handleBrandKeyDown}
                                        autoComplete="off"
                                        disabled={!formData.product}
                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none pr-10 ${!formData.product ? 'bg-gray-50 text-gray-400 cursor-not-allowed border-gray-100' : ''
                                            }`}
                                    />
                                    <SearchIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                                </div>
                                {brandDropdownOpen && formData.product && (
                                    <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-gray-100 rounded-2xl shadow-2xl z-[110] max-h-56 overflow-y-auto py-1">
                                        {filteredBrands.length > 0 ? (
                                            filteredBrands.map((b, idx) => (
                                                <button
                                                    key={b}
                                                    type="button"
                                                    onMouseEnter={() => setHighlightedBrandIndex(idx)}
                                                    onClick={() => {
                                                        setFormData(prev => ({ ...prev, brand: b }));
                                                        setBrandDropdownOpen(false);
                                                        setBrandSearchQuery('');
                                                        setHighlightedBrandIndex(-1);
                                                    }}
                                                    className={`w-full px-5 py-3 text-left text-sm transition-colors group ${highlightedBrandIndex === idx
                                                        ? 'bg-blue-50'
                                                        : formData.brand === b
                                                            ? 'bg-blue-50/60'
                                                            : 'hover:bg-blue-50'
                                                        }`}
                                                >
                                                    <div className="font-bold text-blue-600 group-hover:text-blue-700">{b}</div>
                                                </button>
                                            ))
                                        ) : (
                                            <div className="px-5 py-6 text-center text-gray-400">
                                                <BoxIcon className="w-7 h-7 mb-2 mx-auto opacity-20" />
                                                <p className="text-xs font-medium">No brands found for "{formData.product}"</p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Quantity */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Quantity</label>
                                <input
                                    type="number"
                                    name="quantity"
                                    value={formData.quantity}
                                    onChange={handleInputChange}
                                    placeholder="0"
                                    min="0"
                                    step="any"
                                    className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                />
                            </div>

                            {/* Amount */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Invoice Value</label>
                                <input type="number" name="amount" value={formData.amount} onChange={handleInputChange} required placeholder="0.00" min="0" step="0.01" className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none" />
                            </div>

                            {/* IND Truck Fare & Truck Change Fare (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="grid grid-cols-2 gap-2">
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1 truncate block" title="IND TRUCK FARE">IND TRUCK FARE</label>
                                        <input
                                            type="number"
                                            name="indTruckFare"
                                            value={formData.indTruckFare}
                                            onChange={handleInputChange}
                                            placeholder="0.00"
                                            min="0"
                                            step="0.01"
                                            className="w-full px-3 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1 truncate block" title="TRUCK CHANGE FARE">TRK CHG FARE</label>
                                        <input
                                            type="number"
                                            name="truckChangeFare"
                                            value={formData.truckChangeFare}
                                            onChange={handleInputChange}
                                            placeholder="0.00"
                                            min="0"
                                            step="0.01"
                                            className="w-full px-3 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                        />
                                    </div>
                                </div>
                            )}

                            {/* SLOF / CF (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">SLOF / CF</label>
                                    <input
                                        type="number"
                                        name="slofCf"
                                        value={formData.slofCf}
                                        onChange={handleInputChange}
                                        placeholder="0.00"
                                        min="0"
                                        step="0.01"
                                        className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                    />
                                </div>
                            )}

                            {/* Total BILL (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Total BILL</label>
                                    <input
                                        type="text"
                                        name="totalBill"
                                        value={'₹' + calculateFormValues(formData).totalBill.toLocaleString()}
                                        disabled
                                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                    />
                                </div>
                            )}

                            {/* Rebate (%) (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Rebate (%)</label>
                                    <input
                                        type="number"
                                        name="rebate"
                                        value={formData.rebate}
                                        onChange={handleInputChange}
                                        placeholder="2.9"
                                        step="0.01"
                                        className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                    />
                                </div>
                            )}

                            {/* Rebate Amount (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Rebate</label>
                                    <input
                                        type="text"
                                        name="rebateAmount"
                                        value={'₹' + calculateFormValues(formData).rebateAmount.toLocaleString()}
                                        disabled
                                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                    />
                                </div>
                            )}

                            {/* Net Bill (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Net Bill</label>
                                    <input
                                        type="text"
                                        name="netBill"
                                        value={'₹' + calculateFormValues(formData).netBill.toLocaleString()}
                                        disabled
                                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                    />
                                </div>
                            )}

                            {/* Rate/KG (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Rate/KG</label>
                                    <input
                                        type="text"
                                        name="rateKg"
                                        value={'₹' + calculateFormValues(formData).rateKg.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        disabled
                                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                    />
                                </div>
                            )}

                            {/* Rs to Dollar Rate (Hidden for CHINA) */}
                            {formData.country !== 'CHINA' && (
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Rs to Dollar Rate</label>
                                    <input
                                        type="number"
                                        name="rsToDollar"
                                        value={formData.rsToDollar}
                                        onChange={handleInputChange}
                                        placeholder="0.00"
                                        min="0"
                                        step="0.0001"
                                        className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                    />
                                </div>
                            )}

                            {/* Rate/Kg USD */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Rate/Kg USD</label>
                                <input
                                    type="text"
                                    name="rateKgUsd"
                                    value={'$' + calculateFormValues(formData).rateKgUsd.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })}
                                    disabled
                                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                />
                            </div>

                            {/* Dollar rate BDT */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Dollar rate BDT</label>
                                <input
                                    type="number"
                                    name="dollarRateBdt"
                                    value={formData.dollarRateBdt}
                                    onChange={handleInputChange}
                                    placeholder="0.00"
                                    min="0"
                                    step="0.01"
                                    className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                />
                            </div>

                            {/* Rate/KG BDT */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Rate/KG BDT</label>
                                <input
                                    type="text"
                                    name="rateKgBdt"
                                    value={calculateFormValues(formData).rateKgBdt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' BDT'}
                                    disabled
                                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                />
                            </div>

                            {/* C&F & Other Expance */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">C&F & Other Expance</label>
                                <input
                                    type="number"
                                    name="cfOtherExpense"
                                    value={formData.cfOtherExpense}
                                    onChange={handleInputChange}
                                    placeholder="9"
                                    min="0"
                                    step="0.01"
                                    className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm shadow-sm hover:border-gray-200 transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none"
                                />
                            </div>

                            {/* Costing/kg */}
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider ml-1">Costing/kg</label>
                                <input
                                    type="text"
                                    name="costingKg"
                                    value={calculateFormValues(formData).costingKg.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' BDT'}
                                    disabled
                                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-500 font-semibold cursor-not-allowed outline-none"
                                />
                            </div>

                        </div>

                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                            {submitStatus === 'success' && <span className="flex items-center gap-1.5 text-emerald-600 text-sm font-semibold"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" /></svg>Saved!</span>}
                            {submitStatus === 'error' && <span className="text-red-500 text-sm font-semibold">Failed. Try again.</span>}
                            <button type="button" onClick={() => { setShowForm(false); resetForm(); }} className="px-5 py-2 rounded-xl border border-gray-200 text-gray-600 font-semibold text-sm hover:bg-gray-50 transition-all">Cancel</button>
                            <button type="submit" disabled={isSubmitting} className="px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-sm shadow-md shadow-blue-500/20 transition-all disabled:opacity-60 disabled:cursor-not-allowed">
                                {isSubmitting ? 'Saving...' : editingId ? 'Update Record' : 'Save Record'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* View Detail Modal */}
            {viewData && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setViewData(null)}></div>
                    <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto z-10 animate-in zoom-in duration-200" onClick={e => e.stopPropagation()}>
                        <div className="px-5 py-4 sm:px-8 sm:py-6 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-gray-50/50 to-white">
                            <div>
                                <h3 className="text-base sm:text-lg font-black text-gray-900 tracking-tight">Cost of Goods Entry</h3>
                                <p className="text-[10px] font-bold text-blue-600 uppercase tracking-widest mt-0.5">Detail View</p>
                            </div>
                            <button onClick={() => setViewData(null)} className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>
                        <div>
                            {(() => {
                                const isChinaView = viewData.country === 'CHINA';
                                const fields = [
                                    ['Date', viewData.date ? formatDate(viewData.date) : '—'],
                                    ...(viewData.dealReceiveId ? [['Deal Receive ID', <span className="font-bold text-blue-600">{viewData.dealReceiveId}</span>]] : []),
                                    ['LC No', (
                                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                            <span>{viewData.lcNo || '—'}</span>
                                            {viewData.lcNo && onNavigate && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const targetLc = viewData.lcNo;
                                                        setViewData(null);
                                                        onNavigate('lc-management-section', targetLc);
                                                    }}
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-600 hover:text-white border border-blue-200/60 rounded-lg transition-colors cursor-pointer shrink-0"
                                                    title={`Open LC ${viewData.lcNo} in LC Management`}
                                                >
                                                    <LCManagerIcon className="w-3 h-3" />
                                                    <span>Go to LC</span>
                                                    <ArrowUpRightIcon className="w-3 h-3" />
                                                </button>
                                            )}
                                        </div>
                                    )],
                                    ['Importer', viewData.importer],
                                    ['Exporter', viewData.exporter],
                                    ['Supplier', viewData.supplier],
                                    ['Invoice No', viewData.invoiceNo ? (
                                        <span
                                            className={isInvoiceUsedInLcReceive(viewData) ? 'text-green-600' : undefined}
                                            title={isInvoiceUsedInLcReceive(viewData) ? 'Used in LC Receive' : undefined}
                                        >
                                            {viewData.invoiceNo}
                                        </span>
                                    ) : '—'],
                                    ['Truck No', viewData.truckNo || '—'],
                                    ['Product', viewData.product],
                                    ['Brand', viewData.brand],
                                    ['Quantity', viewData.quantity],
                                    ['Invoice Value', viewData.amount ? `${isChinaView ? '$' : '₹'}${Number(viewData.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'],
                                    !isChinaView && ['IND Truck Fare', viewData.indTruckFare ? `₹${Number(viewData.indTruckFare).toLocaleString()}` : '—'],
                                    !isChinaView && ['Truck Change Fare', viewData.truckChangeFare ? `₹${Number(viewData.truckChangeFare).toLocaleString()}` : '—'],
                                    !isChinaView && ['SLOF / CF', viewData.slofCf ? `₹${Number(viewData.slofCf).toLocaleString()}` : '—'],
                                    !isChinaView && ['Total BILL', (() => {
                                        const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                        return sumVal ? `₹${Number(sumVal).toLocaleString()}` : '—';
                                    })()],
                                    !isChinaView && ['Rebate %', (() => {
                                        const pct = viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9');
                                        return pct !== undefined && pct !== null && pct !== '' ? `${pct}%` : '—';
                                    })()],
                                    !isChinaView && ['Rebate', (() => {
                                        const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                        const rebatePct = parseFloat(viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9')) || 0;
                                        const rebateVal = viewData.rebateAmount !== undefined ? viewData.rebateAmount : (viewData.redateAmount !== undefined ? viewData.redateAmount : ((sumVal * rebatePct) / 100));
                                        return rebateVal !== undefined && rebateVal !== null && rebateVal !== '' ? `₹${Number(rebateVal).toLocaleString()}` : '—';
                                    })()],
                                    !isChinaView && ['Net Bill', (() => {
                                        const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                        const rebatePct = parseFloat(viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9')) || 0;
                                        const rebateVal = viewData.rebateAmount !== undefined ? viewData.rebateAmount : (viewData.redateAmount !== undefined ? viewData.redateAmount : ((sumVal * rebatePct) / 100));
                                        const netBillVal = viewData.netBill !== undefined ? viewData.netBill : (sumVal - rebateVal);
                                        return netBillVal !== undefined && netBillVal !== null && netBillVal !== '' ? `₹${Number(netBillVal).toLocaleString()}` : '—';
                                    })()],
                                    !isChinaView && ['Rate/KG', (() => {
                                        const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                        const rebatePct = parseFloat(viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9')) || 0;
                                        const rebateVal = viewData.rebateAmount !== undefined ? viewData.rebateAmount : (viewData.redateAmount !== undefined ? viewData.redateAmount : ((sumVal * rebatePct) / 100));
                                        const netBillVal = viewData.netBill !== undefined ? viewData.netBill : (sumVal - rebateVal);
                                        const qtyVal = parseFloat(viewData.quantity) || 0;
                                        const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
                                        return rateKgVal !== undefined && rateKgVal !== null && rateKgVal !== '' ? `₹${Number(rateKgVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
                                    })()],
                                    !isChinaView && ['Rs to Dollar Rate', viewData.rsToDollar ? `₹${Number(viewData.rsToDollar).toLocaleString()}` : '—'],
                                    ['Rate/Kg USD', (() => {
                                        if (isChinaView) {
                                            const amountVal = parseFloat(viewData.amount) || 0;
                                            const qtyVal = parseFloat(viewData.quantity) || 0;
                                            const rateKgUsdVal = qtyVal ? (amountVal / qtyVal) : 0;
                                            return `$${Number(rateKgUsdVal).toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })}`;
                                        }
                                        const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                        const rebatePct = parseFloat(viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9')) || 0;
                                        const rebateVal = viewData.rebateAmount !== undefined ? viewData.rebateAmount : (viewData.redateAmount !== undefined ? viewData.redateAmount : ((sumVal * rebatePct) / 100));
                                        const netBillVal = viewData.netBill !== undefined ? viewData.netBill : (sumVal - rebateVal);
                                        const qtyVal = parseFloat(viewData.quantity) || 0;
                                        const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
                                        const dollarRateVal = parseFloat(viewData.rsToDollar) || 0;
                                        const rateKgUsdVal = dollarRateVal ? (rateKgVal / dollarRateVal) : 0;
                                        return rateKgUsdVal !== undefined && rateKgUsdVal !== null && rateKgUsdVal !== '' ? `$${Number(rateKgUsdVal).toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })}` : '—';
                                    })()],
                                    ['Dollar rate BDT', viewData.dollarRateBdt ? `${Number(viewData.dollarRateBdt).toLocaleString()} BDT` : '—'],
                                    ['Rate/KG BDT', (() => {
                                        let rateKgUsdVal = 0;
                                        if (isChinaView) {
                                            const amountVal = parseFloat(viewData.amount) || 0;
                                            const qtyVal = parseFloat(viewData.quantity) || 0;
                                            rateKgUsdVal = qtyVal ? (amountVal / qtyVal) : 0;
                                        } else {
                                            const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                            const rebatePct = parseFloat(viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9')) || 0;
                                            const rebateVal = viewData.rebateAmount !== undefined ? viewData.rebateAmount : (viewData.redateAmount !== undefined ? viewData.redateAmount : ((sumVal * rebatePct) / 100));
                                            const netBillVal = viewData.netBill !== undefined ? viewData.netBill : (sumVal - rebateVal);
                                            const qtyVal = parseFloat(viewData.quantity) || 0;
                                            const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
                                            const dollarRateVal = parseFloat(viewData.rsToDollar) || 0;
                                            rateKgUsdVal = dollarRateVal ? (rateKgVal / dollarRateVal) : 0;
                                        }
                                        const bdtRateVal = parseFloat(viewData.dollarRateBdt) || 0;
                                        const rateKgBdtVal = rateKgUsdVal * bdtRateVal;
                                        return rateKgBdtVal !== undefined && rateKgBdtVal !== null && rateKgBdtVal !== '' ? `${Number(rateKgBdtVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT` : '—';
                                    })()],
                                    ['C&F & Other Expance', (() => {
                                        const val = viewData.cfOtherExpense !== undefined ? viewData.cfOtherExpense : '9';
                                        return val ? `${Number(val).toLocaleString()} BDT` : '—';
                                    })()],
                                    ['Costing/kg', (() => {
                                        let rateKgUsdVal = 0;
                                        if (isChinaView) {
                                            const amountVal = parseFloat(viewData.amount) || 0;
                                            const qtyVal = parseFloat(viewData.quantity) || 0;
                                            rateKgUsdVal = qtyVal ? (amountVal / qtyVal) : 0;
                                        } else {
                                            const sumVal = viewData.totalBill !== undefined ? viewData.totalBill : ((parseFloat(viewData.amount) || 0) + (parseFloat(viewData.indTruckFare) || 0) + (parseFloat(viewData.truckChangeFare) || 0) + (parseFloat(viewData.slofCf) || 0));
                                            const rebatePct = parseFloat(viewData.rebate !== undefined ? viewData.rebate : (viewData.redate !== undefined ? viewData.redate : '2.9')) || 0;
                                            const rebateVal = viewData.rebateAmount !== undefined ? viewData.rebateAmount : (viewData.redateAmount !== undefined ? viewData.redateAmount : ((sumVal * rebatePct) / 100));
                                            const netBillVal = viewData.netBill !== undefined ? viewData.netBill : (sumVal - rebateVal);
                                            const qtyVal = parseFloat(viewData.quantity) || 0;
                                            const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
                                            const dollarRateVal = parseFloat(viewData.rsToDollar) || 0;
                                            rateKgUsdVal = dollarRateVal ? (rateKgVal / dollarRateVal) : 0;
                                        }
                                        const bdtRateVal = parseFloat(viewData.dollarRateBdt) || 0;
                                        const rateKgBdtVal = rateKgUsdVal * bdtRateVal;
                                        const cfExpVal = viewData.cfOtherExpense !== undefined ? viewData.cfOtherExpense : '9';
                                        const costingKgVal = rateKgBdtVal + (parseFloat(cfExpVal) || 0);
                                        return `${Number(costingKgVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT`;
                                    })()]
                                ].filter(Boolean);

                                return (
                                    <>
                                        {/* Mobile View: Clean Label and Value Rows */}
                                        <div className="block sm:hidden p-4 space-y-1">
                                            <div className="bg-gray-50/70 rounded-2xl border border-gray-100 p-3.5 space-y-2 text-xs">
                                                {fields.map(([label, val], idx) => (
                                                    <div
                                                        key={idx}
                                                        className="flex items-start justify-between gap-3 pt-2 border-t border-gray-200/60 first:pt-0 first:border-t-0"
                                                    >
                                                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider shrink-0 mt-0.5">{label} :</span>
                                                        <div className="font-bold text-gray-800 text-right text-xs break-words">
                                                            {val || '—'}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Desktop View: Original 2-column Grid of Cards */}
                                        <div className="hidden sm:grid sm:grid-cols-2 gap-4 sm:gap-5 p-6 sm:p-8">
                                            {fields.map(([label, val], idx) => (
                                                <div key={idx} className="bg-gray-50/70 p-3.5 rounded-xl border border-gray-100/80">
                                                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{label}</p>
                                                    <div className="text-sm font-bold text-gray-800 mt-0.5">{val || '—'}</div>
                                                </div>
                                            ))}
                                        </div>
                                    </>
                                );
                            })()}
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {selectedLcForHistory && (
                <ViewDetailsModal
                    data={selectedLcForHistory}
                    onClose={() => setSelectedLcForHistory(null)}
                    allStockRecords={lcHistoryMetadata.stocks}
                    allSalesRecords={lcHistoryMetadata.sales}
                    gpRecords={lcHistoryMetadata.gps}
                    lcExpenses={lcHistoryMetadata.expenses}
                    marginReturns={lcHistoryMetadata.marginReturns}
                    lcRecords={lcs}
                    currentUser={currentUser}
                    showDetailsFirst={true}
                />
            )}

            {/* Export Format Selection Modal */}
            <ReportFormatModal
                isOpen={showReportFormatModal}
                onClose={() => setShowReportFormatModal(false)}
                title="Cost of Goods Report"
                subtitle="Select your preferred format to export or preview cost of goods records"
                onExportPdf={() => generateCostOfGoodsReportPDF(filteredRecords, filters)}
                onExportExcel={() => generateCostOfGoodsReportExcel(filteredRecords, filters, searchQuery)}
            />

            {/* Empty Fields Review / Alert Modal */}
            {emptyFieldsModal.isOpen && createPortal(
                <div 
                    className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) {
                            setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null });
                        }
                    }}
                >
                    <div 
                        className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-gray-100 flex flex-col max-h-[85vh] overflow-hidden animate-in zoom-in-95 duration-200 text-left"
                        role="dialog"
                        aria-modal="true"
                    >
                        {/* Header */}
                        <div className="px-6 py-5 border-b border-gray-100 flex items-start justify-between bg-gray-50/50">
                            <div className="flex items-center gap-3.5">
                                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
                                    <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                    </svg>
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 className="text-base font-black text-gray-900 tracking-tight">
                                            Empty Fields Detected
                                        </h3>
                                        <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                            {emptyFieldsModal.emptyFields.length}
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-500 font-medium mt-0.5">
                                        The following {emptyFieldsModal.emptyFields.length === 1 ? 'field is' : `${emptyFieldsModal.emptyFields.length} fields are`} currently empty. Please review before saving.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null })}
                                className="p-1.5 rounded-xl hover:bg-gray-200/70 text-gray-400 hover:text-gray-600 transition-colors cursor-pointer shrink-0"
                            >
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Body - Scrollable list of empty fields */}
                        <div className="p-6 py-5 overflow-y-auto max-h-[46vh] space-y-3 bg-white">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                                Missing / Unfilled Fields
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {emptyFieldsModal.emptyFields.map((field, idx) => (
                                    <div 
                                        key={idx}
                                        className="flex items-center gap-2 px-3 py-2 bg-slate-50/90 hover:bg-slate-100 border border-slate-200/80 rounded-xl text-xs font-medium text-slate-700 transition-colors"
                                    >
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
                                        <span className="truncate font-semibold" title={field}>{field}</span>
                                    </div>
                                ))}
                            </div>
                            <div className="mt-4 p-3 bg-blue-50/60 border border-blue-100 rounded-xl text-xs text-blue-700 flex items-start gap-2">
                                <span className="text-blue-500 font-bold shrink-0">ℹ</span>
                                <span>You can click <strong>Keep Editing</strong> to complete these fields, or click <strong>Confirm</strong> to proceed and save anyway.</span>
                            </div>
                        </div>

                        {/* Footer - Actions */}
                        <div className="px-6 py-4 bg-gray-50/60 border-t border-gray-100 flex items-center justify-end gap-3">
                            <button
                                type="button"
                                onClick={() => setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null })}
                                className="px-5 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 font-bold text-sm transition-all shadow-sm active:scale-95 cursor-pointer"
                            >
                                Keep Editing
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    if (emptyFieldsModal.onConfirm) {
                                        emptyFieldsModal.onConfirm();
                                    }
                                }}
                                className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all text-sm active:scale-95 flex items-center gap-2 cursor-pointer"
                            >
                                <CheckIcon className="w-4 h-4" />
                                <span>Confirm</span>
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            <style>{`@keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } } table th, table td { white-space: nowrap; }`}</style>
        </div>
    );
};

export default CostOfGoods;
