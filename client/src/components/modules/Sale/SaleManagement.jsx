import React, { useState, useEffect, useRef, useMemo, useDeferredValue, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { EditIcon, TrashIcon, XIcon, SearchIcon, FunnelIcon, ChevronDownIcon, ChevronUpIcon, EyeIcon, ReceiptIcon, BarChartIcon, TrendingUpIcon, DollarSignIcon, FileTextIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '../../Icons';
import { generateSaleInvoicePDF, generateSaleChallanPDF } from '../../../utils/pdfGenerator';
import { API_BASE_URL, SortIcon, formatDate } from '../../../utils/helpers';
import { hasPermission } from '../../../utils/permissionHelper';
import { decryptData } from '../../../utils/encryption';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar from '../../shared/PaginationBar';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import { QUERY_KEYS } from '../../../hooks/useQueries';
import { calculateStockData, isLcMatch, isPlaceholderLc, safeParse, calculatePktRemainder } from '../../../utils/stockHelpers';
import { formatFirstName } from '../IPManagement/IPManagement';
import { trackUserAction } from '../../../utils/activityTracker';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';
import './SaleManagement.css';

const getSafeString = (val) => {
    if (!val) return '';
    if (typeof val === 'object') return val.customerName || val.companyName || val.name || '';
    return String(val);
};

const SaleManagement = ({
    saleType,
    isSelectionMode,
    setIsSelectionMode,
    selectedItems,
    setSelectedItems,
    toggleSelection,
    isAllSelected,
    toggleSelectAll,
    setTotalCount,
    setPaginationDetails,
    onSaveSuccess,
    triggerReset,
    currentUser,
    addNotification,
    hasLoadedOnce,
    setHasLoadedOnce,
    activeTab,
    searchTerm = '',
    onSearchChange,
    customFilters = {},
    onFilterChange,
    onSortChange,
    isLongPressTriggered,
    onDeleteConfirm,
    startLongPress,
    endLongPress,
    setShowSalesReport,
    setSalesReportData,
    setSalesReportSearchQuery,
    saleFilters,
    setSaleFilters,
    refreshPendingIndicators,
    fetchSalesGlobal,
    highlightId, isRequestedNotif,
    activeBaseline: propActiveBaseline
}) => {
    
    const [showForm, setShowForm] = useState(false);
    const [sales, setSales] = useState([]);
    const [allSalesRecords, setAllSalesRecords] = useState([]);
    const [activeBaseline, setActiveBaseline] = useState(propActiveBaseline || null);
    const [customers, setCustomers] = useState([]);
    const [employeesMap, setEmployeesMap] = useState({});
    const [employeesFirstNameMap, setEmployeesFirstNameMap] = useState({});
    const [activePdfDropdown, setActivePdfDropdown] = useState(null);

    useEffect(() => {
        if (propActiveBaseline) {
            setActiveBaseline(propActiveBaseline);
        }
    }, [propActiveBaseline]);

    const fetchStockBaseline = async () => {
        try {
            const res = await axios.get(`${API_BASE_URL}/api/stock-baseline/active`);
            if (res.data) setActiveBaseline(res.data);
        } catch (e) {}
    };

    const fetchEmployees = async () => {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/employees?lightweight=true`).catch(() => ({ data: [] }));
            const rawData = Array.isArray(response.data) ? response.data : [];
            const map = {};
            const firstMap = {};
            rawData.forEach(emp => {
                let d = emp;
                if (emp && emp.data) {
                    if (typeof emp.data === 'string') {
                        try { d = { ...decryptData(emp.data), _id: emp._id }; } catch(e){}
                    } else if (typeof emp.data === 'object') {
                        d = { ...emp.data, _id: emp._id };
                    }
                }
                const empName = (d.name || d.nameEn || d.employeeName || d.username || '').trim();
                if (d.employeeId) map[d.employeeId] = empName;
                if (d.username) map[d.username] = empName;
                if (d._id) map[d._id] = empName;

                // First name resolution
                const rawFullName = empName;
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
                if (fName) {
                    if (d.employeeId) {
                        firstMap[d.employeeId.toLowerCase().trim()] = fName;
                        firstMap[d.employeeId] = fName;
                    }
                    if (d.username) {
                        firstMap[d.username.toLowerCase().trim()] = fName;
                        firstMap[d.username] = fName;
                    }
                    if (d._id) {
                        firstMap[String(d._id).toLowerCase()] = fName;
                        firstMap[String(d._id)] = fName;
                    }
                    if (d.name) {
                        const fullNameLower = d.name.toLowerCase().trim();
                        firstMap[fullNameLower] = fName;
                        firstMap[d.name.trim()] = fName;
                        const firstPart = fullNameLower.split(/\s+/)[0];
                        if (firstPart) firstMap[firstPart] = fName;
                    }
                    if (d.nameEn) {
                        const fullNameEnLower = d.nameEn.toLowerCase().trim();
                        firstMap[fullNameEnLower] = fName;
                        firstMap[d.nameEn.trim()] = fName;
                        const firstPartEn = fullNameEnLower.split(/\s+/)[0];
                        if (firstPartEn) firstMap[firstPartEn] = fName;
                    }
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
            firstMap['admin'] = 'Administrator';
            firstMap['administrator'] = 'Administrator';
            firstMap['a-1001'] = adminFirstName;

            setEmployeesMap(map);
            setEmployeesFirstNameMap(firstMap);
        } catch (error) {
            if (error?.response?.status !== 403) {
                console.error('Error fetching employees map:', error);
            }
        }
    };

    const getDisplayName = (code, name) => {
        if (name && !name.startsWith('E-') && !name.startsWith('A-') && name !== code) {
            return name;
        }
        if (code && employeesMap[code]) {
            return employeesMap[code];
        }
        if (name && employeesMap[name]) {
            return employeesMap[name];
        }
        return name || code || '';
    };

    const getFirstNameFromIdentifier = (identifier) => {
        if (!identifier || identifier === '-' || identifier === '—') return '';
        const rawStr = String(identifier).trim();
        const key = rawStr.toLowerCase();
        if (key === 'admin' || key === 'administrator') {
            return 'Administrator';
        }
        if (employeesFirstNameMap[key]) {
            return employeesFirstNameMap[key];
        }
        if (employeesFirstNameMap[rawStr]) {
            return employeesFirstNameMap[rawStr];
        }
        const parts = rawStr.split(/\s+/);
        if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(parts[0].toLowerCase()) && parts.length > 1) {
            const prefixKey = `${parts[0]} ${parts[1]}`.toLowerCase();
            if (employeesFirstNameMap[prefixKey]) return employeesFirstNameMap[prefixKey];
        }
        const firstWord = parts[0];
        if (employeesFirstNameMap[firstWord.toLowerCase()]) {
            return employeesFirstNameMap[firstWord.toLowerCase()];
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
        const candidate = item.entryByName || item.entryBy || item.requestedBy || item.requestedByUsername || item.createdBy || item.createdByName || item.createdByUsername || item.userName || item.user;
        if (!candidate || candidate === '-' || candidate === '—') return 'Administrator';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const getEditedByFirstName = (item) => {
        if (!item) return '';
        const candidate = item.editedByName || item.editedBy || item.editRequestedBy;
        if (!candidate || candidate === '-' || candidate === '—') return '';
        return getFirstNameFromIdentifier(candidate) || candidate;
    };

    const rowRefs = useRef({});
    const tableContainerRef = useRef(null);

    const handleTableScroll = () => {};

    const handleScrollStep = (direction) => {
        if (!tableContainerRef.current) return;
        const step = 350;
        tableContainerRef.current.scrollBy({
            left: direction === 'left' ? -step : step,
            behavior: 'smooth'
        });
    };
    useEffect(() => {
        if (isRequestedNotif) {
            setIsRequestedOnly(true);
        }
    }, [isRequestedNotif]);

    useEffect(() => {
        if (!highlightId) return;

        setShowForm(false);
        if (setShowSalesReport) setShowSalesReport(false);

        const cleanH = String(highlightId).toLowerCase().trim();
        const targetItem = sales.find(s =>
            (s.invoiceNo && String(s.invoiceNo).toLowerCase().trim() === cleanH) ||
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

    const [products, setProducts] = useState([]);
    const [warehouses, setWarehouses] = useState([]);
    const [stockRecords, setStockRecords] = useState([]);
    const [exportersList, setExportersList] = useState([]);
    const [importersList, setImportersList] = useState([]);
    const [portsList, setPortsList] = useState([]);
    const [cnfsList, setCnfsList] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const deferredSearch = useDeferredValue(searchQuery);
    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('sale_page_size');
        return saved ? Number(saved) : 15;
    });
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        localStorage.setItem('sale_page_size', pageSize);
    }, [pageSize]);

    const [editingId, setEditingId] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitStatus, setSubmitStatus] = useState(null);
    const [submitError, setSubmitError] = useState('');
    const [viewData, setViewData] = useState(null);
    const [confirmModalConfig, setConfirmModalConfig] = useState(null);

    const showNotificationModal = useCallback((title, message, type = 'danger') => {
        setConfirmModalConfig({
            title,
            message,
            type,
            confirmText: 'OK',
            cancelText: null,
            onConfirm: () => setConfirmModalConfig(null),
            onClose: () => setConfirmModalConfig(null)
        });
    }, []);
    const [_customerSearch, setCustomerSearch] = useState('');
    const [collapsedRows, setCollapsedRows] = useState([]);
    const [expandedMobileRows, setExpandedMobileRows] = useState([]);

    const toggleMobileRowExpansion = (saleId) => {
        const isCurrentlyExpanded = expandedMobileRows.includes(saleId);
        const nextState = !isCurrentlyExpanded;

        setExpandedMobileRows(prev =>
            prev.includes(saleId) ? [] : [saleId]
        );

        // Defer telemetry to next event loop tick so touch/accordion animation starts instantly
        setTimeout(() => {
            const sale = (paginatedSales || []).find(s => s._id === saleId) || (sales || []).find(s => s._id === saleId) || (allSalesRecords || []).find(s => s._id === saleId);
            const inv = sale?.invoiceNo ? `Invoice #${sale.invoiceNo}` : '';
            const name = sale?.customerName || sale?.companyName || '';
            const namePart = name ? `("${name}")` : '';
            const modName = saleType === 'Border' ? 'Border Sale' : saleType === 'Order' ? 'Order Sale' : 'Sales';

            if (nextState) {
                trackUserAction('Card Open', modName, {
                    action: 'CARD OPEN',
                    actionCategory: 'UI_INTERACTION',
                    description: `Opened card: ${inv} ${namePart} in ${modName}`.replace(/\s+/g, ' ').trim(),
                    invoiceNo: sale?.invoiceNo,
                    customerName: sale?.customerName || sale?.companyName,
                    targetId: saleId
                });
            } else {
                trackUserAction('Card Close', modName, {
                    action: 'CARD CLOSE',
                    actionCategory: 'UI_INTERACTION',
                    description: `Closed card: ${inv} ${namePart} in ${modName}`.replace(/\s+/g, ' ').trim(),
                    invoiceNo: sale?.invoiceNo,
                    customerName: sale?.customerName || sale?.companyName,
                    targetId: saleId
                });
            }
        }, 0);
    };
    const [showSaleFilterPanel, setShowSaleFilterPanel] = useState(false);
    const [saleFilterSearch, setSaleFilterSearch] = useState({ companySearch: '', invoiceSearch: '', lcSearch: '', portSearch: '', productSearch: '', brandSearch: '', indCnfSearch: '', bdCnfSearch: '' });
    const [activeFilterDropdown, setActiveFilterDropdown] = useState(null); // 'from', 'to', 'company', 'invoice', 'port', 'product', 'brand', 'indCnf', 'bdCnf'
    const [activeDropdown, setActiveDropdown] = useState(null);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);
    const [companyNameSearch, setCompanyNameSearch] = useState('');
    const [productSearch, setProductSearch] = useState('');
    const [brandSearch, setBrandSearch] = useState('');
    const [warehouseSearch, setWarehouseSearch] = useState('');
    const [importerSearch, setImporterSearch] = useState('');
    const [portSearch, setPortSearch] = useState('');
    const [indCnfSearch, setIndCnfSearch] = useState('');
    const [bdCnfSearch, setBdCnfSearch] = useState('');
    const [exporterSearch, setExporterSearch] = useState('');
    const [isRequestedOnly, setIsRequestedOnly] = useState(() => !!isRequestedNotif);
    const isRequestedOnlyRef = useRef(!!isRequestedNotif);
    useEffect(() => { isRequestedOnlyRef.current = isRequestedOnly; }, [isRequestedOnly]);
    const [isEditRequestedOnly, setIsEditRequestedOnly] = useState(false);
    const isEditRequestedOnlyRef = useRef(false);
    useEffect(() => { isEditRequestedOnlyRef.current = isEditRequestedOnly; }, [isEditRequestedOnly]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, saleType, saleFilters, isRequestedOnly, isEditRequestedOnly]);

    const deduplicateSales = (list) => {
        const seen = new Set();
        return (list || []).filter(item => {
            const id = item._id ? String(item._id) : null;
            const inv = item.invoiceNo ? String(item.invoiceNo).trim().toUpperCase() : null;
            const key = id || inv;
            if (!key) return true;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };
    const [originalData, setOriginalData] = useState(null);
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });
    // Show Unit Preference (BAG | QTY | BOTH)
    const [displayUnit, setDisplayUnit] = useState(() => {
        const saved = localStorage.getItem('sale_displayUnit_default');
        if (saved) return saved;
        const oldShowBag = localStorage.getItem('sale_showBag_default');
        if (oldShowBag === 'true') return 'BOTH';
        if (oldShowBag === 'false') return 'QTY';
        return 'BOTH';
    });

    useEffect(() => {
        localStorage.setItem('sale_displayUnit_default', displayUnit);
    }, [displayUnit]);

    const showBag = displayUnit === 'BOTH' || displayUnit === 'BAG';
    const showQty = displayUnit === 'BOTH' || displayUnit === 'QTY';

    const [showBulkRateModal, setShowBulkRateModal] = useState(false);
    const [lcRecords, setLcRecords] = useState([]);
    const [lcSearch, setLcSearch] = useState('');
    const recentStatusUpdatesRef = useRef(new Map());
    const [orderSearch, setOrderSearch] = useState('');
    const [bulkRate, setBulkRate] = useState('');

    const handleBulkRateUpdate = async () => {
        if (!bulkRate || isNaN(parseFloat(bulkRate))) {
            showNotificationModal('Invalid Input', 'Please enter a valid rate', 'danger');
            return;
        }

        setIsSubmitting(true);
        try {
            const selectedIds = Array.from(selectedItems);
            const updates = selectedIds.map(async (id) => {
                const sale = allSalesRecords.find(s => s._id === id);
                if (!sale) return;

                const newRate = parseFloat(bulkRate);

                // Update items
                const updatedItems = (sale.items || []).map(item => {
                    const updatedBrandEntries = (item.brandEntries || []).map(be => {
                        const activeUOM = be.uom || item.uom || sale.uom || (sale.saleType === 'General' ? 'QTY' : 'Truck');
                        const qty = parseFloat(be.quantity || item.quantity || sale.quantity) || 0;
                        const bag = parseFloat(be.bag || item.bag || sale.bag) || 0;
                        const truckCount = parseFloat(be.truck || item.truck || sale.truck) || 0;
                        const price = newRate;

                        let entryTotal = 0;
                        if (activeUOM === 'QTY') {
                            entryTotal = qty * price;
                        } else if (activeUOM === 'BAG') {
                            entryTotal = bag * price;
                        } else {
                            entryTotal = truckCount * price;
                        }
                        return { ...be, unitPrice: price, totalAmount: entryTotal.toFixed(2) };
                    });

                    // Calculate item total amount from brand entries OR item quantity
                    let itemTotalAmount = 0;
                    if (updatedBrandEntries.length > 0) {
                        itemTotalAmount = updatedBrandEntries.reduce((sum, be) => sum + (parseFloat(be.totalAmount) || 0), 0);
                    } else {
                        const activeItemUOM = item.uom || sale.uom || (sale.saleType === 'General' ? 'QTY' : 'Truck');
                        const itemQty = parseFloat(item.quantity || sale.quantity) || 0;
                        const itemBag = parseFloat(item.bag || sale.bag) || 0;
                        const itemTruck = parseFloat(item.truck || sale.truck) || 0;
                        const itemPrice = newRate;

                        if (activeItemUOM === 'QTY') {
                            itemTotalAmount = itemQty * itemPrice;
                        } else if (activeItemUOM === 'BAG') {
                            itemTotalAmount = itemBag * itemPrice;
                        } else {
                            itemTotalAmount = itemTruck * itemPrice;
                        }
                    }

                    return {
                        ...item,
                        brandEntries: updatedBrandEntries,
                        unitPrice: newRate,
                        totalAmount: itemTotalAmount.toFixed(2)
                    };
                });

                // If no items (old format)
                let updatedSale = { ...sale };
                if (updatedItems.length > 0) {
                    updatedSale.items = updatedItems;
                    updatedSale.totalAmount = updatedItems.reduce((sum, item) => sum + (parseFloat(item.totalAmount) || 0), 0).toFixed(2);
                } else {
                    const activeSaleUOM = sale.uom || (sale.saleType === 'General' ? 'QTY' : 'Truck');
                    const saleQty = parseFloat(sale.quantity) || 0;
                    const saleBag = parseFloat(sale.bag) || 0;
                    const saleTruck = parseFloat(sale.truck) || 0;
                    const salePrice = newRate;

                    let saleTotal = 0;
                    if (activeSaleUOM === 'QTY') {
                        saleTotal = saleQty * salePrice;
                    } else if (activeSaleUOM === 'BAG') {
                        saleTotal = saleBag * salePrice;
                    } else {
                        saleTotal = saleTruck * salePrice;
                    }

                    updatedSale.unitPrice = newRate;
                    updatedSale.totalAmount = saleTotal.toFixed(2);
                }

                // Update due amount
                updatedSale.dueAmount = Math.max(0, (parseFloat(updatedSale.totalAmount) || 0) - (parseFloat(updatedSale.discount) || 0) - (parseFloat(updatedSale.paidAmount) || 0));

                const { _id, createdAt: _createdAt, ...dataToSend } = updatedSale;

                if (id) {
                    return axios.put(`${API_BASE_URL}/api/sales/${id}`, dataToSend);
                }
            });

            await Promise.all(updates);
            queryClient.invalidateQueries({ queryKey: ['customers'] });
            addNotification('Bulk Update Success', `Updated rate for ${selectedIds.length} sales`);
            fetchSales();
            setSelectedItems(new Set());
            setIsSelectionMode(false);
            setShowBulkRateModal(false);
            setBulkRate('');
        } catch (err) {
            console.error('Bulk update error:', err);
            showNotificationModal('Operation Failed', 'Failed to update sales in bulk', 'danger');
        } finally {
            setIsSubmitting(false);
        }
    };

    const executeBulkAccept = async (recordsToAccept) => {
        try {
            setIsSubmitting(true);
            setConfirmModalConfig(null);

            const actionBy = currentUser ? (currentUser.name || currentUser.username || '') : '';
            const now = new Date();
            const dateStr = formatDate(now);
            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const adminName = currentUser?.name || currentUser?.username || 'Admin';

            const acceptedIds = new Set(recordsToAccept.map(r => String(r._id || r.id)).filter(Boolean));
            const acceptedInvoices = new Set(recordsToAccept.map(r => String(r.invoiceNo || r.orderNo || '').trim().toUpperCase()).filter(Boolean));
            recordsToAccept.forEach(r => {
                const rId = String(r._id || r.id || '');
                const rInv = String(r.invoiceNo || r.orderNo || '').trim().toUpperCase();
                const finalStatus = (parseFloat(r.paidAmount || 0) >= parseFloat(r.totalAmount || 0) && parseFloat(r.totalAmount || 0) > 0) ? 'Complete' : 'Pending';
                if (rId) recentStatusUpdatesRef.current.set(rId, { status: finalStatus, isEdited: false, time: Date.now() });
                if (rInv) recentStatusUpdatesRef.current.set(rInv, { status: finalStatus, isEdited: false, time: Date.now() });
            });
            const isTargetAccepted = (s) => acceptedIds.has(String(s._id || s.id)) || (s.invoiceNo && acceptedInvoices.has(String(s.invoiceNo).trim().toUpperCase())) || (s.orderNo && acceptedInvoices.has(String(s.orderNo).trim().toUpperCase()));
            const updateAcceptedSale = (s) => {
                if (isTargetAccepted(s)) {
                    const finalStatus = (parseFloat(s.paidAmount || 0) >= parseFloat(s.totalAmount || 0) && parseFloat(s.totalAmount || 0) > 0) ? 'Complete' : 'Pending';
                    return { ...s, status: finalStatus, isEdited: false, acceptedBy: actionBy, approvedBy: actionBy };
                }
                return s;
            };
            setAllSalesRecords(prev => deduplicateSales((prev || []).map(updateAcceptedSale)));
            setSales(prev => {
                const list = (isRequestedOnly || isEditRequestedOnly)
                    ? (prev || []).filter(s => !isTargetAccepted(s))
                    : (prev || []).map(updateAcceptedSale);
                return deduplicateSales(list);
            });
            queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
                deduplicateSales(Array.isArray(old) ? old.map(updateAcceptedSale) : [])
            );
            if (refreshPendingIndicators) refreshPendingIndicators();
            setSelectedItems(new Set());
            if (setIsSelectionMode) setIsSelectionMode(false);

            await Promise.all(
                recordsToAccept.map(async (sale) => {
                    const { _id, createdAt: _createdAt, ...rest } = sale;
                    const finalStatus = (parseFloat(sale.paidAmount || 0) >= parseFloat(sale.totalAmount || 0) && parseFloat(sale.totalAmount || 0) > 0)
                        ? 'Complete'
                        : 'Pending';

                    const isEditAcceptance = sale.isEdited === true || (sale.status || '').toLowerCase() === 'edit_requested';
                    const updatedData = {
                        ...rest,
                        status: finalStatus,
                        isEdited: false,
                        acceptedBy: sale.acceptedBy || actionBy,
                        acceptedByUsername: sale.acceptedByUsername || (currentUser?.username || ''),
                        approvedBy: sale.approvedBy || actionBy,
                        approvedByName: sale.approvedByName || actionBy,
                        ...(isEditAcceptance ? {
                            editApprovedBy: actionBy,
                            editApprovedByName: actionBy,
                            editApprovedByUsername: (currentUser?.username || '')
                        } : {})
                    };

                    await axios.put(`${API_BASE_URL}/api/sales/${_id}`, updatedData);

                    if (addNotification) {
                        try {
                            const requesterName = sale.requestedBy || sale.requestedByUsername || 'an employee';
                            const sType = saleType === 'Border' ? 'Border Sale' : 'General Sale';

                            const targetRoles = ['admin', 'incharge', 'sales manager'];
                            const targetUsers = [sale.requestedByUsername].filter(Boolean);
                            if (!targetUsers.includes('admin')) targetUsers.push('admin');

                            addNotification(
                                `${sType} Accepted`,
                                `${dateStr} | ${timeStr} | ${adminName} has accepted the ${sType.toLowerCase()} entry (${sale.invoiceNo || 'No Invoice'}) requested by ${requesterName}`,
                                targetRoles,
                                targetUsers
                            ).catch(err => console.error('Error sending bulk accept notification:', err));
                        } catch (err) {
                            console.error('Error sending bulk accept notification:', err);
                        }
                    }
                })
            );

            queryClient.invalidateQueries({ queryKey: QUERY_KEYS.stock });
            queryClient.invalidateQueries({ queryKey: QUERY_KEYS.warehouses });
            queryClient.invalidateQueries({ queryKey: ['customers'] });
        } catch (error) {
            console.error('Error performing bulk accept:', error);
            setConfirmModalConfig({
                title: 'Operation Failed',
                message: 'Failed to accept selected items. Please try again.',
                type: 'danger',
                confirmText: 'OK',
                onConfirm: () => setConfirmModalConfig(null)
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleBulkAccept = () => {
        if (!selectedItems || selectedItems.size === 0) return;

        const requestedSelectedRecords = displayedSales.filter(item => {
            const isSelected = selectedItems.has(item._id);
            const statusLow = (item.status || '').toLowerCase();
            const isReq = statusLow.includes('requested') || item.isEdited === true;
            return isSelected && isReq;
        });

        if (requestedSelectedRecords.length === 0) {
            setConfirmModalConfig({
                title: 'No Pending Requests Selected',
                message: requestedCount > 0 
                    ? `The selected items are already approved. You have ${requestedCount} pending request(s) waiting for approval.`
                    : 'The selected items are already approved and there are no pending requests.',
                type: 'info',
                confirmText: requestedCount > 0 ? `Switch to Requested (${requestedCount})` : 'OK',
                cancelText: requestedCount > 0 ? 'Close' : null,
                onConfirm: () => {
                    setConfirmModalConfig(null);
                    if (requestedCount > 0) {
                        setIsRequestedOnly(true);
                        setSelectedItems(new Set());
                    }
                },
                onClose: () => setConfirmModalConfig(null)
            });
            return;
        }

        setConfirmModalConfig({
            title: 'Confirm Bulk Accept',
            message: `Are you sure you want to accept ${requestedSelectedRecords.length} selected ${saleType === 'Border' ? 'Border Sale' : 'Sale'} request(s)?`,
            type: 'success',
            confirmText: 'Accept Selected',
            cancelText: 'Cancel',
            onConfirm: () => executeBulkAccept(requestedSelectedRecords),
            onClose: () => setConfirmModalConfig(null)
        });
    };

    const executeBulkReject = async (recordsToReject) => {
        try {
            setIsSubmitting(true);
            setConfirmModalConfig(null);

            const actionBy = currentUser ? (currentUser.name || currentUser.username || '') : '';
            const now = new Date();
            const dateStr = formatDate(now);
            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const adminName = currentUser?.name || currentUser?.username || 'Admin';

            const rejectedIds = new Set(recordsToReject.map(r => String(r._id)));
            recordsToReject.forEach(r => {
                const rId = String(r._id || r.id || '');
                const rInv = String(r.invoiceNo || r.orderNo || '').trim().toUpperCase();
                if (rId) recentStatusUpdatesRef.current.set(rId, { status: 'Rejected', isEdited: false, time: Date.now() });
                if (rInv) recentStatusUpdatesRef.current.set(rInv, { status: 'Rejected', isEdited: false, time: Date.now() });
            });
            setAllSalesRecords(prev => (prev || []).map(s => rejectedIds.has(String(s._id)) ? { ...s, status: 'Rejected', isEdited: false, rejectedBy: actionBy } : s));
            setSales(prev => {
                if (isRequestedOnly || isEditRequestedOnly) {
                    return (prev || []).filter(s => !rejectedIds.has(String(s._id)));
                }
                return (prev || []).map(s => rejectedIds.has(String(s._id)) ? { ...s, status: 'Rejected', isEdited: false, rejectedBy: actionBy } : s);
            });
            queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
                Array.isArray(old) ? old.map(s => rejectedIds.has(String(s._id)) ? { ...s, status: 'Rejected', isEdited: false, rejectedBy: actionBy } : s) : []
            );
            if (refreshPendingIndicators) refreshPendingIndicators();
            setSelectedItems(new Set());
            if (setIsSelectionMode) setIsSelectionMode(false);

            await Promise.all(
                recordsToReject.map(async (sale) => {
                    const { _id, createdAt: _createdAt, ...rest } = sale;
                    const updatedData = {
                        ...rest,
                        status: 'Rejected',
                        isEdited: false,
                        rejectedBy: actionBy,
                    };

                    await axios.put(`${API_BASE_URL}/api/sales/${_id}`, updatedData);

                    if (addNotification) {
                        try {
                            const requesterName = sale.requestedBy || sale.requestedByUsername || 'an employee';
                            const sType = saleType === 'Border' ? 'Border Sale' : 'General Sale';

                            const targetRoles = ['admin', 'incharge', 'sales manager'];
                            const targetUsers = [sale.requestedByUsername].filter(Boolean);
                            if (!targetUsers.includes('admin')) targetUsers.push('admin');

                            addNotification(
                                `${sType} Rejected`,
                                `${dateStr} | ${timeStr} | ${adminName} has rejected the ${sType.toLowerCase()} entry (${sale.invoiceNo || 'No Invoice'}) requested by ${requesterName}`,
                                targetRoles,
                                targetUsers
                            ).catch(err => console.error('Error sending bulk reject notification:', err));
                        } catch (err) {
                            console.error('Error sending bulk reject notification:', err);
                        }
                    }
                })
            );

            queryClient.invalidateQueries({ queryKey: QUERY_KEYS.stock });
            queryClient.invalidateQueries({ queryKey: QUERY_KEYS.warehouses });
            queryClient.invalidateQueries({ queryKey: ['customers'] });
        } catch (error) {
            console.error('Error performing bulk reject:', error);
            setConfirmModalConfig({
                title: 'Operation Failed',
                message: 'Failed to reject selected items.',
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

        const requestedSelectedRecords = displayedSales.filter(item => {
            const isSelected = selectedItems.has(item._id);
            const statusLow = (item.status || '').toLowerCase();
            const isReq = statusLow.includes('requested') || item.isEdited === true;
            return isSelected && isReq;
        });

        if (requestedSelectedRecords.length === 0) {
            setConfirmModalConfig({
                title: 'No Pending Requests Selected',
                message: requestedCount > 0 
                    ? `The selected items are already processed. You have ${requestedCount} pending request(s) waiting for approval.`
                    : 'The selected items are already processed and there are no pending requests.',
                type: 'info',
                confirmText: requestedCount > 0 ? `Switch to Requested (${requestedCount})` : 'OK',
                cancelText: requestedCount > 0 ? 'Close' : null,
                onConfirm: () => {
                    setConfirmModalConfig(null);
                    if (requestedCount > 0) {
                        setIsRequestedOnly(true);
                        setSelectedItems(new Set());
                    }
                },
                onClose: () => setConfirmModalConfig(null)
            });
            return;
        }

        setConfirmModalConfig({
            title: 'Confirm Bulk Reject',
            message: `Are you sure you want to reject ${requestedSelectedRecords.length} selected ${saleType === 'Border' ? 'Border Sale' : 'Sale'} request(s)?`,
            type: 'danger',
            confirmText: 'Reject Selected',
            cancelText: 'Cancel',
            onConfirm: () => executeBulkReject(requestedSelectedRecords),
            onClose: () => setConfirmModalConfig(null)
        });
    };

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

    const isFullAdmin = useMemo(() => {
        if (!currentUser) return false;
        return currentUser.username === 'admin' || (currentUser.role || '').toLowerCase() === 'admin';
    }, [currentUser]);

    const isIncharge = useMemo(() => {
        if (!currentUser) return false;
        return (currentUser.role || '').toLowerCase() === 'incharge';
    }, [currentUser]);

    const isSalesManager = useMemo(() => {
        if (!currentUser) return false;
        return (currentUser.role || '').toLowerCase() === 'sales manager';
    }, [currentUser]);

    const isBorderManager = useMemo(() => {
        if (!currentUser) return false;
        return (currentUser.role || '').toLowerCase() === 'border manager';
    }, [currentUser]);

    const moduleKey = saleType === 'Border' ? 'borderSale' : (saleType === 'Order' ? 'order' : (saleType === 'Purchase' ? 'purchase' : 'sales'));
    const canApprove = hasPermission(currentUser, moduleKey, 'special');
    const canViewSaleRequest = hasPermission(currentUser, moduleKey, 'saleRequest');
    const canViewEditRequest = hasPermission(currentUser, moduleKey, 'editRequest');
    const canShowEntryBy = useMemo(() => {
        const isAdmin = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin' || (currentUser?.role || '').toLowerCase() === 'superadmin';
        const isIncharge = (currentUser?.role || '').toLowerCase() === 'incharge';
        const isBorderManagerRole = (currentUser?.role || '').toLowerCase() === 'border manager';
        return isAdmin || isIncharge || isBorderManagerRole || hasPermission(currentUser, moduleKey, 'showEntryBy') || hasPermission(currentUser, 'sales', 'showEntryBy') || hasPermission(currentUser, 'borderSale', 'showEntryBy');
    }, [currentUser, moduleKey]);

    const canShowStockRate = useMemo(() => {
        if (!currentUser) return true;
        const isAdmin = currentUser.username === 'admin' || (currentUser.role || '').toLowerCase() === 'admin' || (currentUser.role || '').toLowerCase() === 'superadmin' || isFullAdmin;
        const isIncharge = (currentUser.role || '').toLowerCase() === 'incharge';
        return isAdmin || isIncharge || hasPermission(currentUser, 'stock', 'showRate') || hasPermission(currentUser, 'stock', 'showPrice') || hasPermission(currentUser, 'purchase', 'showRate') || hasPermission(currentUser, 'sales', 'showRate');
    }, [currentUser, isFullAdmin]);

    // Fine-grained permission flags from System Access
    const canAdd = hasPermission(currentUser, moduleKey, 'add');
    const canEdit = hasPermission(currentUser, moduleKey, 'edit');
    const canDelete = hasPermission(currentUser, moduleKey, 'delete');

    const canUserEditSale = (sale) => {
        if (!sale) return false;
        const sStatus = (sale.status || '').toLowerCase();
        if (sStatus === 'requested') {
            const owner = sale.requestedByUsername || sale.createdByName || sale.createdByUsername || sale.createdBy;
            const currentUsername = currentUser ? currentUser.username : null;
            if (owner && currentUsername && owner.toString().toLowerCase() === currentUsername.toString().toLowerCase()) {
                return true;
            }
            if (isFullAdmin || canEdit) return true;
        }
        if (!canEdit && !isFullAdmin) return false;
        return true;
    };

    const canUserDeleteSale = (sale) => {
        if (sale && (sale.status || '').toLowerCase() === 'requested') return false;
        return canDelete;
    };

    const canViewSale = (sale) => {
        return true;
    };

    const canEditRequestedSale = (sale) => {
        if (!currentUser || !sale) return false;
        if (currentUser.username === 'admin' || isFullAdmin || canEdit) return true;
        const owner = sale.requestedByUsername || sale.createdByName || sale.createdByUsername || sale.createdBy;
        const currentUsername = currentUser.username;
        return !!(owner && currentUsername && owner.toString().toLowerCase() === currentUsername.toString().toLowerCase());
    };

    const isFieldReadOnly = (value) => {
        if (isFullAdmin || canEdit) return false;
        if (!editingId) return false; // New entries are always editable
        if (formData && (formData.status || '').toLowerCase() === 'requested') {
            const owner = formData.requestedByUsername || formData.createdByName || formData.createdByUsername || formData.createdBy;
            const currentUsername = currentUser ? currentUser.username : null;
            if (owner && currentUsername && owner.toString().toLowerCase() === currentUsername.toString().toLowerCase()) {
                return false;
            }
        }
        if (value === null || value === undefined) return false;
        if (typeof value === 'number') return value !== 0;
        if (typeof value === 'string') return value.trim() !== '' && value.trim() !== '0';
        return !!value;
    };

    async function fetchExporters() {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/exporters`);
            setExportersList(Array.isArray(response.data) ? response.data : []);
        } catch (error) {
            console.error('Error fetching exporters:', error);
        }
    };

    useEffect(() => {
        if (saleType === 'Border') {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            fetchExporters();
        }
    }, [saleType]);


    const processSaleEffects = async () => {
        // Customer sales history is synchronized automatically & authoritatively by the backend syncSaleOnSave service
    };

    const handleStatusUpdate = async (sale, newStatus) => {
        try {
            const actionBy = currentUser ? (currentUser.name || currentUser.username || '') : '';
            const actionUsername = currentUser ? (currentUser.username || '') : '';
            const saleId = String(sale._id || sale.id || '');
            const targetInvoice = String(sale.invoiceNo || sale.orderNo || '').trim().toUpperCase();
            const { _id, createdAt: _createdAt, ...rest } = sale;

            const finalStatus = newStatus === 'accepted'
                ? ((parseFloat(sale.paidAmount || 0) >= parseFloat(sale.totalAmount || 0) && parseFloat(sale.totalAmount || 0) > 0) ? 'Complete' : 'Pending')
                : newStatus;

            const isEditAcceptance = sale.isEdited === true || (sale.status || '').toLowerCase() === 'edit_requested';

            const updatedData = {
                ...rest,
                status: finalStatus,
                isEdited: false,
                ...(newStatus === 'Pending' || newStatus === 'accepted' ? {
                    acceptedBy: sale.acceptedBy || actionBy,
                    acceptedByUsername: sale.acceptedByUsername || actionUsername,
                    approvedBy: sale.approvedBy || actionBy,
                    approvedByName: sale.approvedByName || actionBy,
                    approvedByUsername: sale.approvedByUsername || actionUsername,
                    ...(isEditAcceptance ? {
                        editApprovedBy: actionBy,
                        editApprovedByName: actionBy,
                        editApprovedByUsername: actionUsername
                    } : {})
                } : {}),
                ...(newStatus === 'Rejected' ? { rejectedBy: actionBy } : {}),
            };

            const isMatch = (s) => (saleId && String(s._id || s.id || '') === saleId) || (targetInvoice && String(s.invoiceNo || s.orderNo || '').trim().toUpperCase() === targetInvoice);
            // Instant optimistic update (0ms disappearance from requested/edit view)
            const optimisticSale = { ...sale, ...updatedData, _id: sale._id || sale.id };

            if (saleId) recentStatusUpdatesRef.current.set(saleId, { status: finalStatus, isEdited: false, time: Date.now() });
            if (sale.invoiceNo) recentStatusUpdatesRef.current.set(String(sale.invoiceNo).trim().toUpperCase(), { status: finalStatus, isEdited: false, time: Date.now() });

            setAllSalesRecords(prev => deduplicateSales((prev || []).map(s => isMatch(s) ? optimisticSale : s)));
            setSales(prev => {
                const list = isRequestedOnly || isEditRequestedOnly
                    ? (prev || []).filter(s => !isMatch(s))
                    : (prev || []).map(s => isMatch(s) ? optimisticSale : s);
                return deduplicateSales(list);
            });
            queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
                deduplicateSales(Array.isArray(old) ? old.map(s => isMatch(s) ? optimisticSale : s) : [])
            );
            if (refreshPendingIndicators) refreshPendingIndicators();

            const response = await axios.put(`${API_BASE_URL}/api/sales/${saleId}`, updatedData);

            if (response.status >= 200 && response.status < 300) {
                // Invalidate dependent background queries without blocking UI
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.stock });
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.warehouses });
                queryClient.invalidateQueries({ queryKey: ['customers'] });

                if (addNotification) {
                    (async () => {
                        try {
                            const now = new Date();
                            const dateStr = formatDate(now);
                            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                            const adminName = currentUser?.name || currentUser?.username || 'Admin';
                            const statusLabel = newStatus === 'accepted' ? 'Accepted' : (newStatus === 'Pending' ? 'Pending' : newStatus);
                            const actionLabel = newStatus === 'accepted' ? 'accepted' : (newStatus === 'Pending' ? 'set to pending' : 'rejected');
                            const requesterName = sale.requestedBy || sale.requestedByUsername || 'an employee';
                            const sType = saleType === 'Border' ? 'Border Sale' : 'General Sale';

                            const targetRoles = ['admin', 'incharge', 'sales manager'];
                            const targetUsers = [sale.requestedByUsername].filter(Boolean);
                            if (!targetUsers.includes('admin')) targetUsers.push('admin');

                            await addNotification(
                                `${sType} ${statusLabel}`,
                                `${dateStr} | ${timeStr} | ${adminName} has ${actionLabel} the ${sType.toLowerCase()} entry (${sale.invoiceNo}) requested by ${requesterName}`,
                                targetRoles,
                                targetUsers
                            );
                        } catch (err) {
                            console.error(`[handleStatusUpdate] Error in addNotification:`, err);
                        }
                    })();
                }
            } else {
                console.warn(`[handleStatusUpdate] Unexpected response status:`, response.status);
                showNotificationModal('Status Update Error', `Status update returned unexpected status code: ${response.status}`, 'danger');
            }
        } catch (error) {
            console.error(`Error updating sale status to ${newStatus}:`, error);
            showNotificationModal('Status Update Error', `Failed to update status to ${newStatus}. See console for details: ${error.message || 'Unknown error'}`, 'danger');
        }
    };
    const saleFilterRef = useRef(null);
    const saleFilterButtonRef = useRef(null);
    const saleCompanyFilterRef = useRef(null);
    const saleInvoiceFilterRef = useRef(null);
    const salePortFilterRef = useRef(null);
    const saleProductFilterRef = useRef(null);
    const saleIndCnfFilterRef = useRef(null);
    const saleBdCnfFilterRef = useRef(null);
    const saleFromDateFilterRef = useRef(null);
    const saleToDateFilterRef = useRef(null);
    const saleBrandFilterRef = useRef(null);
    const saleLcFilterRef = useRef(null);
    const lcRef = useRef(null);

    const normalizeLcFilterValues = (val) => {
        if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean);
        if (typeof val === 'string' && val.trim()) return val.split(',').map(v => v.trim()).filter(Boolean);
        return [];
    };

    const toggleRowExpansion = (saleId) => {
        const sale = (sales || []).find(s => s._id === saleId) || (allSalesRecords || []).find(s => s._id === saleId);
        const isCurrentlyCollapsed = collapsedRows.includes(saleId);
        const nextStateExpanded = isCurrentlyCollapsed;

        setCollapsedRows(prev =>
            prev.includes(saleId) ? prev.filter(id => id !== saleId) : [...prev, saleId]
        );

        const inv = sale?.invoiceNo ? `Invoice #${sale.invoiceNo}` : '';
        const name = sale?.customerName || sale?.companyName || '';
        const namePart = name ? `("${name}")` : '';
        const modName = saleType === 'Border' ? 'Border Sale' : saleType === 'Order' ? 'Order Sale' : 'Sales';

        if (nextStateExpanded) {
            trackUserAction('Card Open', modName, {
                action: 'CARD OPEN',
                actionCategory: 'UI_INTERACTION',
                description: `Opened card: ${inv} ${namePart} in ${modName}`.replace(/\s+/g, ' ').trim(),
                invoiceNo: sale?.invoiceNo,
                customerName: sale?.customerName || sale?.companyName,
                targetId: saleId
            });
        } else {
            trackUserAction('Card Close', modName, {
                action: 'CARD CLOSE',
                actionCategory: 'UI_INTERACTION',
                description: `Closed card: ${inv} ${namePart} in ${modName}`.replace(/\s+/g, ' ').trim(),
                invoiceNo: sale?.invoiceNo,
                customerName: sale?.customerName || sale?.companyName,
                targetId: saleId
            });
        }
    };

    const activeFilterCount = Object.entries(saleFilters).filter(([key, val]) => {
        if (key === 'quickRange') return val !== 'all' && val !== '';
        if (key === 'selectedMonth' || key === 'selectedYear') return false;
        if (Array.isArray(val)) return val.length > 0;
        return val !== '';
    }).length;

    const hasActiveFilters = activeFilterCount > 0;

    useEffect(() => {
        const handleClickOutside = (event) => {
            // Check if the click is on an element that is still in the document
            // If the element is detached (e.g., a selection item that just got removed),
            // don't close the panel.
            if (event.target && !document.body.contains(event.target)) {
                return;
            }

            if (
                showSaleFilterPanel &&
                saleFilterRef.current &&
                !saleFilterRef.current.contains(event.target) &&
                saleFilterButtonRef.current &&
                !saleFilterButtonRef.current.contains(event.target)
            ) {
                setShowSaleFilterPanel(false);
            }
            if (activeFilterDropdown) {
                // Determine if click was inside any specific filter container
                const inCompany = saleCompanyFilterRef.current?.contains(event.target);
                const inInvoice = saleInvoiceFilterRef.current?.contains(event.target);
                const inPort = salePortFilterRef.current?.contains(event.target);
                const inProduct = saleProductFilterRef.current?.contains(event.target);
                const inBrand = saleBrandFilterRef.current?.contains(event.target);
                const inIndCnf = saleIndCnfFilterRef.current?.contains(event.target);
                const inBdCnf = saleBdCnfFilterRef.current?.contains(event.target);
                const inFromDate = saleFromDateFilterRef.current?.contains(event.target);
                const inToDate = saleToDateFilterRef.current?.contains(event.target);
                const inSaleLc = saleLcFilterRef.current?.contains(event.target);
                const inLc = lcRef.current?.contains(event.target);

                if (
                    (activeFilterDropdown === 'company' && !inCompany) ||
                    (activeFilterDropdown === 'invoice' && !inInvoice) ||
                    (activeFilterDropdown === 'lcNo' && !inSaleLc) ||
                    (activeFilterDropdown === 'port' && !inPort) ||
                    (activeFilterDropdown === 'product' && !inProduct) ||
                    (activeFilterDropdown === 'brand' && !inBrand) ||
                    (activeFilterDropdown === 'indCnf' && !inIndCnf) ||
                    (activeFilterDropdown === 'bdCnf' && !inBdCnf) ||
                    (activeFilterDropdown === 'from' && !inFromDate) ||
                    (activeFilterDropdown === 'to' && !inToDate) ||
                    (activeDropdown === 'lcNo' && !inLc)
                ) {
                    setActiveFilterDropdown(null);
                }
            }
            if (activePdfDropdown && !event.target.closest('.sale-pdf-dropdown-container')) {
                setActivePdfDropdown(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showSaleFilterPanel, activeFilterDropdown, activePdfDropdown]);

    // Scroll Lock when Filter Panel is active
    useEffect(() => {
        if (showSaleFilterPanel) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => {
            document.body.style.overflow = '';
        };
    }, [showSaleFilterPanel]);

    const [formData, setFormData] = useState({
        date: '',
        invoiceNo: '',
        orderNo: '',
        challanNo: '',
        truckNo: '',
        customerId: '',
        companyName: '',
        customerName: '',
        address: '',
        lcNo: '',
        contact: '',
        importer: '',
        port: '',
        indianCnF: '',
        bdCnf: '',
        truck: '',
        items: [{
            productId: '',
            productName: '',
            uom: saleType === 'General' ? 'QTY' : 'Truck',
            brandEntries: [{
                lcNo: '',
                brand: '',
                brandName: '',
                inhouseQty: '',
                warehouseId: '',
                warehouseName: '',
                warehouseQty: '',
                quantity: '',
                truck: '',
                uom: saleType === 'General' ? 'QTY' : 'Truck',
                unitPrice: '',
                totalAmount: ''
            }]
        }],
        currentTotalTrucks: 0,
        currentTotalQty: 0,
        indCommissionRate: '',
        indCommissionUom: 'Truck',
        indCommissionTotal: '0.00',
        bdCommissionRate: '',
        bdCommissionUom: 'Truck',
        bdCommissionTotal: '0.00',
        indCommissionEdited: false,
        bdCommissionEdited: false,
        totalAmount: '0.00',
        discount: '0.00',
        paidAmount: '0.00',
        dueAmount: '0.00',
        paymentMethod: 'Cash',
        status: 'Requested',
        saleType: saleType, // Initialize with prop value
        previousBalance: '0.00',
        requestedBy: currentUser?.name || currentUser?.username || '',
        requestedByUsername: currentUser?.username || ''
    });
    const [damagesRecords, setDamagesRecords] = useState([]);

    useEffect(() => {
        fetchSales();
        fetchCustomers();
        fetchProducts();
        fetchWarehouses();
        fetchStockRecords();
        fetchDamagesRecords();
        fetchImportersList();
        fetchPortsList();
        fetchCnfsList();
        fetchLCRecords();
        fetchEmployees();
    }, [saleType]); // Refetch if saleType changes

    // Real-time synchronization: listen for database mutations via Socket.IO & erp_data_updated
    useEffect(() => {
        const socket = getSocket();
        let salesTimer = null;
        let custTimer = null;

        const debouncedFetchSales = () => {
            if (salesTimer) clearTimeout(salesTimer);
            salesTimer = setTimeout(() => {
                fetchSales(true);
                if (refreshPendingIndicators) refreshPendingIndicators();
            }, 300);
        };

        const debouncedFetchCustomers = () => {
            if (custTimer) clearTimeout(custTimer);
            custTimer = setTimeout(() => {
                fetchCustomers();
            }, 300);
        };

        const handleRealtimeUpdate = (data) => {
            const mod = data?.module;
            console.log('[SaleManagement] Real-time event received:', data);
            if (!mod || mod === 'sales' || mod === 'orders' || mod === 'all') {
                if (data?.action === 'update' && data?.payload?.sale) {
                    const updatedSale = data.payload.sale;
                    const uId = String(updatedSale._id || updatedSale.id || '');
                    const uInv = String(updatedSale.invoiceNo || '').trim().toUpperCase();
                    const isMatch = (s) => (uId && String(s._id || s.id || '') === uId) || (uInv && String(s.invoiceNo || '').trim().toUpperCase() === uInv);

                    setAllSalesRecords(prev => deduplicateSales((prev || []).map(s => isMatch(s) ? { ...s, ...updatedSale } : s)));
                    setSales(prev => {
                        const statusLow = (updatedSale.status || '').toLowerCase();
                        const isReq = statusLow === 'requested';
                        const isEditReq = updatedSale.isEdited === true && !isReq;
                        if (isRequestedOnlyRef.current && !isReq) return (prev || []).filter(s => !isMatch(s));
                        if (isEditRequestedOnlyRef.current && !isEditReq) return (prev || []).filter(s => !isMatch(s));
                        return deduplicateSales((prev || []).map(s => isMatch(s) ? { ...s, ...updatedSale } : s));
                    });
                    queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
                        deduplicateSales(Array.isArray(old) ? old.map(s => isMatch(s) ? { ...s, ...updatedSale } : s) : [])
                    );
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } else if (data?.action === 'delete' && data?.payload?.id) {
                    const delId = String(data.payload.id);
                    setAllSalesRecords(prev => (prev || []).filter(s => String(s._id || s.id) !== delId));
                    setSales(prev => (prev || []).filter(s => String(s._id || s.id) !== delId));
                    queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
                        Array.isArray(old) ? old.filter(s => String(s._id || s.id) !== delId) : []
                    );
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } else if (data?.action === 'create' && data?.payload?.sale) {
                    const nSale = data.payload.sale;
                    const nId = String(nSale._id || nSale.id || '');
                    const nInv = String(nSale.invoiceNo || '').trim().toUpperCase();
                    const isMatch = (s) => (nId && String(s._id || s.id || '') === nId) || (nInv && String(s.invoiceNo || '').trim().toUpperCase() === nInv);

                    setAllSalesRecords(prev => {
                        const exists = (prev || []).some(isMatch);
                        const list = exists ? prev.map(s => isMatch(s) ? { ...s, ...nSale } : s) : [nSale, ...(prev || [])];
                        return deduplicateSales(list);
                    });
                    setSales(prev => {
                        const statusLow = (nSale.status || '').toLowerCase();
                        const isReq = statusLow === 'requested';
                        const isEditReq = nSale.isEdited === true && !isReq;
                        if (isRequestedOnlyRef.current && !isReq) return (prev || []).filter(s => !isMatch(s));
                        if (isEditRequestedOnlyRef.current && !isEditReq) return (prev || []).filter(s => !isMatch(s));
                        const exists = (prev || []).some(isMatch);
                        const list = exists ? prev.map(s => isMatch(s) ? { ...s, ...nSale } : s) : [nSale, ...(prev || [])];
                        return deduplicateSales(list);
                    });
                    queryClient.setQueryData(QUERY_KEYS.sales, (old = []) => {
                        const arr = Array.isArray(old) ? old : [];
                        const exists = arr.some(isMatch);
                        const list = exists ? arr.map(s => isMatch(s) ? { ...s, ...nSale } : s) : [nSale, ...arr];
                        return deduplicateSales(list);
                    });
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } else if (data?.action === 'reconnect' || data?.action === 'refresh') {
                    debouncedFetchSales();
                }
            }
            if (mod === 'customers' || mod === 'all') {
                debouncedFetchCustomers();
            }
            if (mod === 'stock' || mod === 'warehouses' || mod === 'stock-baseline' || mod === 'all') {
                fetchStockRecords();
                fetchWarehouses();
            }
            if (mod === 'ports' || mod === 'port' || mod === 'all') {
                fetchPortsList();
            }
            if (mod === 'importers' || mod === 'importer' || mod === 'all') {
                fetchImportersList();
            }
            if (mod === 'exporters' || mod === 'exporter' || mod === 'all') {
                fetchExporters();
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

        // Fallback polling every 60s while viewing SaleManagement to ensure consistency (paused when tab hidden)
        const pollTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchSales();
        }, 60000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            if (salesTimer) clearTimeout(salesTimer);
            if (custTimer) clearTimeout(custTimer);
            clearInterval(pollTimer);
        };
    }, [saleType]);

    async function fetchLCRecords() {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/lc-management`);
            setLcRecords(Array.isArray(response.data) ? response.data : []);
        } catch (error) {
            console.error('Error fetching LC records:', error);
        }
    };

    // Reset filters when switching between General and Border sales
    useEffect(() => {
        if (setSaleFilters) {
            setSaleFilters({
                quickRange: localStorage.getItem('sale_quick_range_default') || 'all',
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
            });
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (setSearchQuery) setSearchQuery('');
        if (saleType === 'Order') {
            setIsRequestedOnly(true);
        } else {
            setIsRequestedOnly(false);
        }
        setIsEditRequestedOnly(false);
    }, [saleType, setSaleFilters, setSearchQuery]);

    const _generateInvoiceNo = () => {
        const prefix = saleType === 'Border' ? 'BS' : 'GS';
        // Extract all numeric parts from invoice numbers starting with the same prefix
        const numbers = [];
        let maxDigits = 4;
        allSalesRecords
            .filter(s => {
                const st = (s.status || '').toLowerCase();
                if (saleType === 'Order') return st === 'requested' && (s.invoiceNo || '').startsWith(prefix);
                return st !== 'rejected' && st !== 'cancelled' && (s.invoiceNo || '').startsWith(prefix);
            })
            .forEach(s => {
                const match = (s.invoiceNo || '').match(/\d+/);
                if (match) {
                    numbers.push(parseInt(match[0], 10));
                    if (match[0].length > maxDigits) maxDigits = match[0].length;
                }
            });
        const nextNum = numbers.length > 0 ? Math.max(...numbers) + 1 : 1;
        return `${prefix}${nextNum.toString().padStart(maxDigits, '0')}`;
    };

    /* Moved to backend for better uniqueness
    useEffect(() => {
        if (showForm && !editingId && allSalesRecords.length >= 0) {
            setFormData(prev => ({ ...prev, invoiceNo: generateInvoiceNo() }));
        }
    }, [showForm, editingId, saleType, allSalesRecords]);
    */

    async function fetchSales(force = false) {
        const filterSalesList = (records) => {
            return (records || []).filter(s => {
                const sTypeLow = (s.saleType || '').toLowerCase().trim();
                const invUpper = (s.invoiceNo || s.orderNo || '').toUpperCase();
                const isOrderRecord = sTypeLow === 'order' || invUpper.startsWith('ORD') || s.isOrderEntry === true;

                if (isOrderRecord && saleType !== 'Order') return false;

                const isBorder = sTypeLow === 'border' || sTypeLow === 'border sale' ||
                    invUpper.startsWith('BS') ||
                    (!s.saleType && !!(s.lcNo || s.port || s.importer));

                if (saleType === 'Order') {
                    return isOrderRecord;
                }
                if (saleType === 'General') {
                    return !isBorder && !isOrderRecord && (sTypeLow === 'general' || sTypeLow === 'general sale' || !s.saleType || invUpper.startsWith('GS'));
                }
                if (saleType === 'Border') {
                    return isBorder && !isOrderRecord;
                }
                return sTypeLow === saleType.toLowerCase();
            });
        };

        const cached = queryClient.getQueryData(QUERY_KEYS.sales);
        const queryState = queryClient.getQueryState(QUERY_KEYS.sales);
        const isFresh = !force && !queryState?.isInvalidated && queryState?.dataUpdatedAt &&
            (Date.now() - queryState.dataUpdatedAt < 1000 * 60 * 5);

        if (cached && cached.length > 0) {
            const dedupedCached = deduplicateSales(cached);
            setAllSalesRecords(dedupedCached);
            setSales(deduplicateSales(filterSalesList(dedupedCached)));
            if (isFresh) {
                setIsLoading(false);
                return;
            }
        }
        try {
            const rawSales = await queryClient.fetchQuery({
                queryKey: QUERY_KEYS.sales,
                staleTime: force ? 0 : 1000 * 60 * 5,
                queryFn: () => axios.get(`${API_BASE_URL}/api/sales`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            const now = Date.now();
            const decryptedSales = deduplicateSales(rawSales.map(s => {
                const sId = String(s._id || s.id || '');
                const sInv = String(s.invoiceNo || '').trim().toUpperCase();
                const recent = (sId && recentStatusUpdatesRef.current.get(sId)) || (sInv && recentStatusUpdatesRef.current.get(sInv));
                if (recent && (now - recent.time < 30000)) {
                    return { ...s, status: recent.status, isEdited: recent.isEdited };
                }
                return s;
            }));
            setAllSalesRecords(decryptedSales);
            setSales(deduplicateSales(filterSalesList(decryptedSales)));
            queryClient.setQueryData(QUERY_KEYS.sales, decryptedSales);
            if (fetchSalesGlobal) {
                fetchSalesGlobal(decryptedSales);
            }
        } catch (error) {
            console.error('Error fetching sales:', error);
        } finally {
            setIsLoading(false);
        }
    };

    async function fetchCustomers() {
        const cached = queryClient.getQueryData(['customers-lightweight']) || queryClient.getQueryData(['customers']);
        if (cached && cached.length > 0) {
            setCustomers(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['customers-lightweight'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/customers?lightweight=true`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setCustomers(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching customers:', error);
        }
    };

    async function fetchProducts() {
        const cached = queryClient.getQueryData(QUERY_KEYS.products);
        if (cached && cached.length > 0) {
            setProducts(cached);
        }
        try {
            const data = await queryClient.fetchQuery({
                queryKey: QUERY_KEYS.products,
                queryFn: () => axios.get(`${API_BASE_URL}/api/products`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setProducts(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching products:', error);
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

    async function fetchWarehouses() {
        try {
            const response = await queryClient.fetchQuery({
                queryKey: ['rawWarehouses'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/warehouses`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setWarehouses(ensureDecryptedList(response));
        } catch (error) {
            console.error('Error fetching warehouses:', error);
        }
    };

    async function fetchStockRecords() {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: QUERY_KEYS.stock,
                queryFn: () => axios.get(`${API_BASE_URL}/api/stock`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setStockRecords(ensureDecryptedList(list));
            fetchStockBaseline();
        } catch (error) {
            console.error('Error fetching stock records:', error);
        }
    };

    async function fetchDamagesRecords() {
        try {
            const list = await queryClient.fetchQuery({
                queryKey: QUERY_KEYS.damages,
                queryFn: () => axios.get(`${API_BASE_URL}/api/damages`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            const decrypted = ensureDecryptedList(list);
            setDamagesRecords(decrypted);
        } catch (error) {
            console.error('Error fetching damages records:', error);
        }
    };

    async function fetchImportersList() {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/importers`);
            setImportersList(Array.isArray(response.data) ? response.data : []);
        } catch (error) {
            console.error('Error fetching importers:', error);
        }
    };

    async function fetchPortsList() {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/ports`);
            setPortsList(Array.isArray(response.data) ? response.data : []);
        } catch (error) {
            console.error('Error fetching ports:', error);
        }
    };

    async function fetchCnfsList() {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/cnfs`);
            setCnfsList(Array.isArray(response.data) ? response.data : []);
        } catch (error) {
            console.error('Error fetching C&Fs:', error);
        }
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

    const [activeItemIndex, setActiveItemIndex] = useState(null);
    const [activeEntryIndex, setActiveEntryIndex] = useState(null);

    // Filter out current order / invoice so live stock calculations are not self-deducted
    const salesForCalc = useMemo(() => {
        const currentOrderNo = (formData.orderNo || '').trim().toLowerCase();
        const currentInvoiceNo = (formData.invoiceNo || '').trim().toLowerCase();
        return allSalesRecords.filter(s => {
            if (editingId && (s._id === editingId || (s._id && s._id.toString() === editingId.toString()))) return false;
            const sInv = (s.invoiceNo || '').trim().toLowerCase();
            if (currentInvoiceNo && sInv === currentInvoiceNo) return false;

            const sType = (s.saleType || '').toLowerCase();
            const isOrd = sType === 'order' || sInv.startsWith('ord') || s.isOrderEntry === true;
            if (isOrd && currentOrderNo) {
                const sOrd = (s.orderNo || '').trim().toLowerCase();
                if (sInv === currentOrderNo || sOrd === currentOrderNo) return false;
            }
            return true;
        });
    }, [allSalesRecords, editingId, formData.orderNo, formData.invoiceNo]);

    // Helper to calculate inhouse and warehouse saleable stock for an entry
    const getStockForEntry = (pName, bName, lcNo, whName, isBagUom) => {
        let inhouseVal = 0;
        let whSaleable = 0;
        const cleanPName = (pName || '').trim();
        if (!cleanPName) return { inhouseQty: '0', warehouseQty: '' };

        const cleanBrand = (bName || '').trim();
        const cleanLc = (lcNo || '').trim();
        const cleanWhName = (whName || '').trim();
        const isAdvanceLc = cleanLc.toLowerCase() === 'advance';

        // Calculate physical and saleable stock for selected warehouse if provided, otherwise across all warehouses
        const stockFilters = {
            productName: cleanPName,
            brand: cleanBrand || undefined,
            ...(cleanWhName ? { warehouse: cleanWhName } : {}),
            reportType: 'price'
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

    // Helper to calculate product-level total stock and stock management rates (both overall and per-warehouse)
    const productStockSummaries = useMemo(() => {
        if (!formData.items || formData.items.length === 0) return {};
        const map = {};

        // Collect all (productName, warehouseName) pairs needed
        const pairs = [];
        formData.items.forEach(item => {
            const cleanPName = (item.productName || '').trim();
            if (!cleanPName) return;

            // Overall product stock across all warehouses
            pairs.push({ productName: cleanPName, warehouseName: '' });

            // Per selected warehouse in brandEntries
            (item.brandEntries || []).forEach(e => {
                const wh = (e.warehouseName || '').trim();
                if (wh) {
                    pairs.push({ productName: cleanPName, warehouseName: wh });
                }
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
                    reportType: 'price'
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

                    const ratesSet = new Set();
                    (matchedGroup.brandList || []).forEach(b => {
                        const price = safeParse(b.purchasedPrice ?? b.rate);
                        if (price > 0) ratesSet.add(price);
                    });

                    // Fallback to stockRecords directly if no rates in brandList
                    if (ratesSet.size === 0 && Array.isArray(stockRecords)) {
                        stockRecords.forEach(r => {
                            const rProd = (r.productName || r.product || '').trim().toLowerCase();
                            if (rProd === cleanP) {
                                const entries = r.brandEntries || r.entries || [];
                                entries.forEach(e => {
                                    const price = safeParse(e.purchasedPrice ?? e.rate);
                                    if (price > 0) ratesSet.add(price);
                                });
                            }
                        });
                    }

                    const rates = Array.from(ratesSet).sort((a, b) => a - b);
                    let rateString = '—';
                    if (rates.length === 1) {
                        rateString = `৳${rates[0].toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    } else if (rates.length > 1) {
                        rateString = `৳${rates[0].toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} - ৳${rates[rates.length - 1].toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    }

                    map[key] = {
                        group: matchedGroup,
                        inHouseQty,
                        inHousePkt,
                        saleableQty,
                        saleablePkt,
                        rates,
                        rateString,
                        brandList: matchedGroup.brandList || []
                    };
                } else {
                    map[key] = {
                        group: null,
                        inHouseQty: 0,
                        inHousePkt: 0,
                        saleableQty: 0,
                        saleablePkt: 0,
                        rates: [],
                        rateString: '—',
                        brandList: []
                    };
                }
            } catch (err) {
                console.error('Error calculating product stock summary:', err);
                map[key] = {
                    group: null,
                    inHouseQty: 0,
                    inHousePkt: 0,
                    saleableQty: 0,
                    saleablePkt: 0,
                    rates: [],
                    rateString: '—',
                    brandList: []
                };
            }
        });

        return map;
    }, [stockRecords, warehouses, allSalesRecords, damagesRecords, activeBaseline, editingId, formData.invoiceNo, formData.orderNo, formData.items]);

    const getProductStockSummary = (productName, warehouseName = '') => {
        if (!productName) return null;
        const cleanP = (productName || '').trim().toLowerCase();
        const cleanWh = (warehouseName || '').trim().toLowerCase();
        if (cleanWh) {
            return productStockSummaries[`${cleanP}:::${cleanWh}`] || null;
        }
        return productStockSummaries[cleanP] || null;
    };

    const getBrandStockRate = (productName, brandName, lcNo) => {
        if (!productName || !brandName) return null;
        const stockInfo = getProductStockSummary(productName);
        const cleanB = (brandName || '').trim().toLowerCase();
        const cleanLc = (lcNo || '').trim();

        if (stockInfo && stockInfo.brandList && stockInfo.brandList.length > 0) {
            let matched = stockInfo.brandList.find(b => {
                const bBrand = (b.brand || '').trim().toLowerCase();
                const bMatches = bBrand === cleanB || bBrand.replace(/\s+/g, ' ') === cleanB.replace(/\s+/g, ' ');
                if (!bMatches) return false;
                if (cleanLc) return isLcMatch(b.lcNo, cleanLc);
                return true;
            });

            if (!matched && cleanLc) {
                matched = stockInfo.brandList.find(b => {
                    const bBrand = (b.brand || '').trim().toLowerCase();
                    return bBrand === cleanB || bBrand.replace(/\s+/g, ' ') === cleanB.replace(/\s+/g, ' ');
                });
            }

            if (matched) {
                const price = safeParse(matched.purchasedPrice ?? matched.rate);
                if (price > 0) return price;
            }
        }

        // Fallback: check stockRecords directly
        if (stockRecords && Array.isArray(stockRecords)) {
            const cleanP = (productName || '').trim().toLowerCase();
            for (const r of stockRecords) {
                const rProd = (r.productName || r.product || '').trim().toLowerCase();
                if (rProd === cleanP) {
                    const entries = r.brandEntries || r.entries || [];
                    for (const e of entries) {
                        const eBrand = (e.brand || '').trim().toLowerCase();
                        if (eBrand === cleanB || eBrand.replace(/\s+/g, ' ') === cleanB.replace(/\s+/g, ' ')) {
                            if (!cleanLc || isLcMatch(e.lcNo, cleanLc)) {
                                const price = safeParse(e.purchasedPrice ?? e.rate);
                                if (price > 0) return price;
                            }
                        }
                    }
                }
            }
        }
        return null;
    };

    // Refetch latest stock and warehouse data whenever the modal opens
    useEffect(() => {
        if (showForm) {
            fetchWarehouses();
            fetchStockRecords();
            fetchDamagesRecords();
            fetchSales();
        }
    }, [showForm]);

    // Recalculate and update Inhouse & Warehouse Saleable stock for all brand entries in formData
    useEffect(() => {
        if (!formData.items || formData.items.length === 0) return;

        setFormData(prev => {
            let hasChanges = false;
            const newItems = prev.items.map(item => {
                if (!item.productId && !item.productName) return item;

                const isBagUom = item.uom === 'BAG';
                const pName = (item.productName || '').trim();
                if (!pName) return item;

                let itemChanged = false;
                const newBrandEntries = item.brandEntries.map(entry => {
                    let updatedEntry = { ...entry };
                    const bName = (entry.brand || entry.brandName || '').trim();
                    const lcNo = (entry.lcNo || '').trim();
                    const whName = (entry.warehouseName || '').trim();

                    const stockInfo = getStockForEntry(pName, bName, lcNo, whName, isBagUom);

                    let effInhouse = stockInfo.inhouseQty;
                    let effWarehouse = stockInfo.warehouseQty;

                    if (!stockRecords || stockRecords.length === 0) {
                        if ((!effWarehouse || effWarehouse === '0') && updatedEntry.warehouseQty && parseFloat(updatedEntry.warehouseQty) > 0) {
                            effWarehouse = updatedEntry.warehouseQty;
                        }
                        if ((!effInhouse || effInhouse === '0') && updatedEntry.inhouseQty && parseFloat(updatedEntry.inhouseQty) > 0) {
                            effInhouse = updatedEntry.inhouseQty;
                        } else if ((!effInhouse || effInhouse === '0') && effWarehouse && parseFloat(effWarehouse) > 0) {
                            effInhouse = effWarehouse;
                        }
                    }

                    if (updatedEntry.inhouseQty !== effInhouse) {
                        updatedEntry.inhouseQty = effInhouse;
                        itemChanged = true;
                    }
                    if (updatedEntry.warehouseQty !== effWarehouse) {
                        updatedEntry.warehouseQty = effWarehouse;
                        itemChanged = true;
                    }

                    return updatedEntry;
                });

                let finalEntries = newBrandEntries;
                if (!isBrandEntriesGrouped(finalEntries)) {
                    finalEntries = groupBrandEntries(finalEntries);
                    itemChanged = true;
                }

                if (itemChanged) {
                    hasChanges = true;
                    return { ...item, brandEntries: finalEntries };
                }
                return item;
            });

            return hasChanges ? { ...prev, items: newItems } : prev;
        });
    }, [
        formData.items.map(i => `${i.productId}-${i.productName}-${i.uom}`).join(','),
        formData.items.map(i => i.brandEntries.map(e => `${e.brand}-${e.brandName}-${e.warehouseName}-${e.lcNo}`).join(',')).join('|'),
        stockRecords,
        warehouses,
        salesForCalc,
        damagesRecords,
        editingId
    ]);

    const addProductItem = () => {
        setFormData(prev => ({
            ...prev,
            items: [...prev.items, {
                productId: '',
                productName: '',
                uom: saleType === 'General' ? 'QTY' : 'Truck',
                brandEntries: [{
                    lcNo: '',
                    brand: '',
                    brandName: '',
                    inhouseQty: '',
                    warehouseId: '',
                    warehouseName: '',
                    warehouseQty: '',
                    quantity: '',
                    truck: '',
                    uom: saleType === 'General' ? 'QTY' : 'Truck',
                    unitPrice: '',
                    totalAmount: ''
                }]
            }]
        }));
    };

    const addBrandEntry = (productIdx) => {
        setFormData(prev => {
            const newItems = [...prev.items];
            newItems[productIdx] = {
                ...newItems[productIdx],
                brandEntries: [...newItems[productIdx].brandEntries, {
                    lcNo: '',
                    brand: '',
                    brandName: '',
                    inhouseQty: '',
                    warehouseId: '',
                    warehouseName: '',
                    warehouseQty: '',
                    quantity: '',
                    truck: '',
                    uom: newItems[productIdx].uom || (saleType === 'General' ? 'QTY' : 'Truck'),
                    unitPrice: '',
                    totalAmount: ''
                }]
            };
            return { ...prev, items: newItems };
        });
    };

    const removeProductItem = (index) => {
        if (formData.items.length <= 1) return;
        setFormData(prev => {
            const newItems = prev.items.filter((_, i) => i !== index);
            const subtotal = newItems.reduce((sum, product) =>
                sum + product.brandEntries.reduce((pSum, entry) => pSum + (parseFloat(entry.totalAmount) || 0), 0)
                , 0);
            const grandTotal = Math.max(0, subtotal - (parseFloat(prev.discount) || 0));
            return {
                ...prev,
                items: newItems,
                totalAmount: grandTotal.toFixed(2),
                dueAmount: (grandTotal - (parseFloat(prev.paidAmount) || 0)).toFixed(2)
            };
        });
    };

    const removeBrandEntry = (productIdx, entryIdx) => {
        setFormData(prev => {
            const newItems = [...prev.items];
            const product = { ...newItems[productIdx] };
            if (product.brandEntries.length <= 1) return prev; // Don't remove last brand row

            product.brandEntries = product.brandEntries.filter((_, i) => i !== entryIdx);
            newItems[productIdx] = product;

            const subtotal = newItems.reduce((sum, p) =>
                sum + p.brandEntries.reduce((eSum, e) => eSum + (parseFloat(e.totalAmount) || 0), 0)
                , 0);
            const grandTotal = Math.max(0, subtotal - (parseFloat(prev.discount) || 0));

            return {
                ...prev,
                items: newItems,
                totalAmount: grandTotal.toFixed(2),
                dueAmount: (grandTotal - (parseFloat(prev.paidAmount) || 0)).toFixed(2)
            };
        });
    };

    const handleItemInputChange = (productIdx, entryIdx, e) => {
        const { name, value } = e.target;
        setFormData(prev => {
            const newItems = [...prev.items];
            const product = { ...newItems[productIdx] };

            if (entryIdx === null || entryIdx === undefined) {
                product[name] = value;
                if (name === 'uom' && prev.saleType !== 'Border') {
                    product.brandEntries = (product.brandEntries || []).map(entry => {
                        const qty = parseFloat(entry.quantity) || 0;
                        const bag = parseFloat(entry.bag) || 0;
                        const price = parseFloat(entry.unitPrice) || 0;

                        let total = 0;
                        if (value === 'BAG') {
                            total = bag * price;
                        } else {
                            total = qty * price;
                        }
                        return {
                            ...entry,
                            uom: value,
                            totalAmount: total.toFixed(2)
                        };
                    });
                }
            } else {
                const brandEntries = [...product.brandEntries];
                const entry = { ...brandEntries[entryIdx], [name]: value };

                // Synchronize brand and brandName for consistency
                if (name === 'brandName') {
                    entry.brand = value;
                } else if (name === 'brand') {
                    entry.brandName = value;
                }

                if (name === 'brandName' || name === 'brand' || name === 'warehouseName' || name === 'lcNo') {
                    const b = (name === 'brandName' || name === 'brand') ? value : (entry.brand || entry.brandName);
                    const w = name === 'warehouseName' ? value : entry.warehouseName;
                    const l = name === 'lcNo' ? value : entry.lcNo;
                    const stockInfo = getStockForEntry(product.productName, b, l, w, product.uom === 'BAG');
                    entry.inhouseQty = stockInfo.inhouseQty;
                    entry.warehouseQty = stockInfo.warehouseQty;
                }

                if (prev.saleType === 'Border') {
                    // Border Sale: Total depends on selected UOM (QTY or Truck)
                    if (name === 'truck' || name === 'quantity' || name === 'bag' || name === 'unitPrice' || name === 'uom') {
                        const activeUOM = name === 'uom' ? value : entry.uom;
                        const rawSize = entry.bagSize || entry.packetSize || product.packetSize || products.find(p => p._id === product.productId || (p.name || p.productName || '').toLowerCase().trim() === (product.productName || '').toLowerCase().trim())?.packetSize;
                        const bSize = parseFloat(String(rawSize || '').replace(/[^0-9.]/g, '')) || 30;

                        if (name === 'quantity' && bSize > 0) {
                            const valNum = parseFloat(value);
                            entry.bag = isNaN(valNum) || value === '' ? '' : Number.isInteger(valNum / bSize) ? (valNum / bSize).toString() : (valNum / bSize).toFixed(2);
                        } else if (name === 'bag' && bSize > 0) {
                            const valNum = parseFloat(value);
                            entry.quantity = isNaN(valNum) || value === '' ? '' : Number.isInteger(valNum * bSize) ? (valNum * bSize).toString() : (valNum * bSize).toFixed(2);
                        }

                        const qty = parseFloat(entry.quantity) || 0;
                        const truck = parseFloat(name === 'truck' ? value : entry.truck) || 0;
                        const price = parseFloat(name === 'unitPrice' ? value : entry.unitPrice) || 0;

                        if (activeUOM === 'QTY') {
                            entry.totalAmount = (qty * price).toFixed(2);
                        } else {
                            // Default to Truck
                            entry.totalAmount = (truck * price).toFixed(2);
                        }
                    }
                } else {
                    // General Sale: Total = Quantity * Price OR Bag * Price based on selected UOM
                    if (name === 'quantity' || name === 'bag' || name === 'unitPrice') {
                        const rawSize = entry.bagSize || entry.packetSize || product.packetSize || products.find(p => p._id === product.productId || (p.name || p.productName || '').toLowerCase().trim() === (product.productName || '').toLowerCase().trim())?.packetSize;
                        const bSize = parseFloat(String(rawSize || '').replace(/[^0-9.]/g, '')) || 30;

                        if (name === 'quantity' && bSize > 0) {
                            const valNum = parseFloat(value);
                            entry.bag = isNaN(valNum) || value === '' ? '' : Number.isInteger(valNum / bSize) ? (valNum / bSize).toString() : (valNum / bSize).toFixed(2);
                        } else if (name === 'bag' && bSize > 0) {
                            const valNum = parseFloat(value);
                            entry.quantity = isNaN(valNum) || value === '' ? '' : Number.isInteger(valNum * bSize) ? (valNum * bSize).toString() : (valNum * bSize).toFixed(2);
                        }

                        const activeUOM = product.uom || 'QTY';
                        const qty = parseFloat(entry.quantity) || 0;
                        const bag = parseFloat(entry.bag) || 0;
                        const price = parseFloat(name === 'unitPrice' ? value : entry.unitPrice) || 0;

                        if (activeUOM === 'BAG') {
                            entry.totalAmount = (bag * price).toFixed(2);
                        } else {
                            entry.totalAmount = (qty * price).toFixed(2);
                        }
                    }
                }

                brandEntries[entryIdx] = entry;
                product.brandEntries = brandEntries;
            }

            newItems[productIdx] = product;

            // Recalculate invoice totals and C&F commissions
            const subtotal = newItems.reduce((sum, p) =>
                sum + p.brandEntries.reduce((eSum, e) => eSum + (parseFloat(e.totalAmount) || 0), 0)
                , 0);

            const totalTrucks = newItems.reduce((sum, p) =>
                sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.truck) || 0), 0)
                , 0);

            const totalQty = newItems.reduce((sum, p) =>
                sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.quantity) || 0), 0)
                , 0);

            const indRate = parseFloat(prev.indCommissionRate) || 0;
            const bdRate = parseFloat(prev.bdCommissionRate) || 0;

            const indTotal = (prev.indCommissionUom === 'Truck' ? totalTrucks : totalQty) * indRate;
            const bdTotal = (prev.bdCommissionUom === 'Truck' ? totalTrucks : totalQty) * bdRate;

            const disc = parseFloat(prev.discount) || 0;
            const paid = parseFloat(prev.paidAmount) || 0;
            const grandTotal = Math.max(0, subtotal - disc);

            return {
                ...prev,
                items: newItems,
                currentTotalTrucks: totalTrucks,
                currentTotalQty: totalQty,
                indCommissionTotal: indTotal.toFixed(2),
                bdCommissionTotal: bdTotal.toFixed(2),
                totalAmount: grandTotal.toFixed(2),
                dueAmount: (grandTotal - paid).toFixed(2)
            };
        });
    };

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => {
            let updatedFormData = { ...prev, [name]: value };

            if (name === 'paidAmount' || name === 'discount' || name.includes('Commission')) {
                const subtotal = prev.items.reduce(
                    (sum, i) => sum + (i.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.totalAmount) || 0), 0),
                    0
                );

                const totalTrucks = prev.items.reduce((sum, p) =>
                    sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.truck) || 0), 0)
                    , 0);

                const totalQty = prev.items.reduce((sum, p) =>
                    sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.quantity) || 0), 0)
                    , 0);

                const indRate = parseFloat(name === 'indCommissionRate' ? value : prev.indCommissionRate) || 0;
                const bdRate = parseFloat(name === 'bdCommissionRate' ? value : prev.bdCommissionRate) || 0;
                const indUom = name === 'indCommissionUom' ? value : prev.indCommissionUom;
                const bdUom = name === 'bdCommissionUom' ? value : prev.bdCommissionUom;

                const indTotal = (indUom === 'Truck' ? totalTrucks : totalQty) * indRate;
                const bdTotal = (bdUom === 'Truck' ? totalTrucks : totalQty) * bdRate;

                const disc = parseFloat(name === 'discount' ? value : prev.discount) || 0;
                const paid = parseFloat(name === 'paidAmount' ? value : prev.paidAmount) || 0;

                const grandTotal = Math.max(0, subtotal - disc);
                updatedFormData.totalAmount = grandTotal.toFixed(2);
                updatedFormData.dueAmount = (grandTotal - paid).toFixed(2);
                updatedFormData.indCommissionTotal = indTotal.toFixed(2);
                updatedFormData.bdCommissionTotal = bdTotal.toFixed(2);
                updatedFormData.currentTotalTrucks = totalTrucks;
                updatedFormData.currentTotalQty = totalQty;
            }
            return updatedFormData;
        });
    };


    const handleSubmit = async (e) => {
        e.preventDefault();
        const isRequestedEdit = formData && (formData.status || '').toLowerCase() === 'requested';
        const isOwner = isRequestedEdit && (() => {
            const owner = formData.requestedByUsername || formData.createdByName || formData.createdByUsername || formData.createdBy;
            const currentUsername = currentUser ? currentUser.username : null;
            return !!(owner && currentUsername && owner.toString().toLowerCase() === currentUsername.toString().toLowerCase());
        })();

        const hasAccess = editingId ? (canEdit || isFullAdmin || isOwner) : canAdd;
        if (!hasAccess) {
            const msg = `Forbidden: You do not have permission to ${editingId ? 'edit' : 'add'} sales`;
            setSubmitStatus('error');
            setSubmitError(msg);
            showNotificationModal('Permission Denied', msg, 'danger');
            return;
        }

        if (saleType === 'Border') {
            if (!formData.lcNo || !formData.lcNo.trim()) {
                const msg = 'LC No is required';
                setSubmitStatus('error');
                setSubmitError(msg);
                showNotificationModal('Validation Error', msg, 'danger');
                return;
            }
            if (!formData.indianCnF || !formData.indianCnF.trim()) {
                const msg = 'IND C&F is required';
                setSubmitStatus('error');
                setSubmitError(msg);
                showNotificationModal('Validation Error', msg, 'danger');
                return;
            }
            if (!formData.bdCnf || !formData.bdCnf.trim()) {
                const msg = 'BD C&F is required';
                setSubmitStatus('error');
                setSubmitError(msg);
                showNotificationModal('Validation Error', msg, 'danger');
                return;
            }
            if (!formData.companyName || !formData.companyName.trim()) {
                const msg = 'Company Name is required';
                setSubmitStatus('error');
                setSubmitError(msg);
                showNotificationModal('Validation Error', msg, 'danger');
                return;
            }
        } else {
            // General Sale: validate LC No and ensure cumulative Saleable Wh Stock >= Quantity for all brand entries (scoped by LC)
            const remainingStockMap = new Map();
            (formData.items || []).forEach(it => {
                const p = (it.productName || '').trim().toLowerCase();
                (it.brandEntries || []).forEach(be => {
                    const b = (be.brand || be.brandName || '').trim().toLowerCase();
                    const w = (be.warehouseName || '').trim().toLowerCase();
                    const l = (be.lcNo || '').trim().toLowerCase();
                    const key = `${p}:::${b}:::${w}:::${l}`;
                    const wh = parseFloat(be.warehouseQty) || 0;
                    if (!remainingStockMap.has(key) || wh > (remainingStockMap.get(key) || 0)) {
                        remainingStockMap.set(key, wh);
                    }
                });
            });

            for (let i = 0; i < (formData.items || []).length; i++) {
                const item = formData.items[i];
                const isBag = item.uom === 'BAG';
                const unit = isBag ? 'BAG' : 'KG';
                const p = (item.productName || '').trim().toLowerCase();
                const brandEntries = item.brandEntries || [];
                for (let j = 0; j < brandEntries.length; j++) {
                    const entry = brandEntries[j];
                    if (!entry.lcNo || !entry.lcNo.trim()) {
                        const msg = `LC No is required for ${item.productName || `Product #${i + 1}`} (Row #${j + 1})`;
                        setSubmitStatus('error');
                        setSubmitError(msg);
                        showNotificationModal('Validation Error', msg, 'danger');
                        return;
                    }

                    const b = (entry.brand || entry.brandName || '').trim().toLowerCase();
                    const w = (entry.warehouseName || '').trim().toLowerCase();
                    const l = (entry.lcNo || '').trim().toLowerCase();
                    const key = `${p}:::${b}:::${w}:::${l}`;

                    // If LC No is "Advance", allow Saleable Wh Stock < Qty
                    if (l === 'advance') {
                        continue;
                    }

                    const availableStock = remainingStockMap.has(key) ? remainingStockMap.get(key) : (parseFloat(entry.warehouseQty) || 0);
                    const reqQty = isBag ? (parseFloat(entry.bag) || 0) : (parseFloat(entry.quantity) || 0);

                    if (reqQty > 0 && availableStock < reqQty) {
                        const pName = item.productName || `Product #${i + 1}`;
                        const bName = entry.brand || entry.brandName || `Row #${j + 1}`;
                        const msg = `Cannot confirm sale: Saleable Wh Stock (${availableStock.toLocaleString('en-IN')} ${unit}) is less than quantity (${reqQty.toLocaleString('en-IN')} ${unit}) for ${pName} (${bName}). Saleable Wh Stock must be greater than or equal to quantity (or select LC No Advance).`;
                        setSubmitStatus('error');
                        setSubmitError(msg);
                        showNotificationModal('Stock Deficit Error', msg, 'danger');
                        return;
                    }

                    remainingStockMap.set(key, availableStock - reqQty);
                }
            }
        }

        // Warn if selected LC total sales exceeds LC allocation
        const exceedingLc = (selectedLcSummaries || []).find(s => s.exceedsLc);
        if (exceedingLc) {
            const confirmProceed = window.confirm(`⚠️ WARNING: Total sales for LC #${exceedingLc.lcNo} (${exceedingLc.afterThisSaleKg.toLocaleString('en-IN')} KG) exceeds LC quantity (${exceedingLc.lcTotalKg.toLocaleString('en-IN')} KG) by ${exceedingLc.excessKg.toLocaleString('en-IN')} KG (${exceedingLc.excessMt.toLocaleString('en-IN', { maximumFractionDigits: 3 })} MT).\n\nDo you want to proceed anyway?`);
            if (!confirmProceed) {
                return;
            }
        }

        setIsSubmitting(true);
        setSubmitStatus(null);
        setSubmitError('');
        try {
            const url = editingId ? `${API_BASE_URL}/api/sales/${editingId}` : `${API_BASE_URL}/api/sales`;

            let response;
            if (editingId) {
                const origStatus = (originalData?.status || '').toLowerCase();
                const isAcceptedEdit = origStatus !== 'requested';
                const isAdminUser = currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase() === 'admin';
                const editorName = currentUser ? (currentUser.name || currentUser.username || '') : '';
                const editorUsername = currentUser ? (currentUser.username || '') : '';
                const diffUpdatedFields = [];
                if (originalData) {
                    const ignoreKeys = new Set(['_id', '__v', 'createdAt', 'updatedAt', 'isEdited', 'editedBy', 'editedByName', 'editedByUsername', 'status', 'saleType']);
                    const fieldLabelsMap = {
                        truckNo: 'Truck No',
                        challanNo: 'Challan No',
                        totalAmount: 'Total Price',
                        paidAmount: 'Paid Amount',
                        dueAmount: 'Due Amount',
                        discount: 'Discount',
                        date: 'Date',
                        companyName: 'Company Name',
                        customerName: 'Customer Name',
                        port: 'Port',
                        importer: 'Importer',
                        exporter: 'Exporter',
                        paymentMethod: 'Payment Method',
                        indianCnF: 'IND C&F',
                        bdCnf: 'BD C&F',
                        remarks: 'Remarks',
                        orderNo: 'Order No'
                    };

                    // Granular check of items (Price vs Quantity vs Truck)
                    let itemPriceChanged = false;
                    let itemQtyChanged = false;
                    let newPriceVal = null;
                    let newQtyVal = null;

                    if (originalData.items && Array.isArray(formData.items)) {
                        formData.items.forEach((item, pIdx) => {
                            const origItem = (originalData.items || [])[pIdx];
                            if (!origItem) {
                                itemPriceChanged = true;
                                itemQtyChanged = true;
                                return;
                            }
                            (item.brandEntries || []).forEach((entry, eIdx) => {
                                const origEntry = (origItem.brandEntries || [])[eIdx];
                                if (!origEntry) {
                                    itemPriceChanged = true;
                                    itemQtyChanged = true;
                                    return;
                                }
                                const nP = entry.unitPrice ?? entry.rate;
                                const oP = origEntry.unitPrice ?? origEntry.rate;
                                if (nP !== undefined && String(nP).trim() !== String(oP ?? '').trim()) {
                                    itemPriceChanged = true;
                                    newPriceVal = nP;
                                }
                                if (entry.quantity !== undefined && String(entry.quantity).trim() !== String(origEntry.quantity ?? '').trim()) {
                                    itemQtyChanged = true;
                                    newQtyVal = entry.quantity;
                                }
                            });
                        });
                    }

                    if (itemPriceChanged) {
                        diffUpdatedFields.push({
                            field: 'unitPrice',
                            label: 'Price',
                            value: `৳${parseFloat(newPriceVal || 0).toLocaleString('en-IN')}`
                        });
                    }
                    if (itemQtyChanged) {
                        diffUpdatedFields.push({
                            field: 'quantity',
                            label: 'Quantity',
                            value: parseFloat(newQtyVal || 0).toLocaleString()
                        });
                    }

                    for (const [k, v] of Object.entries(formData)) {
                        if (ignoreKeys.has(k) || k.startsWith('_') || k === 'items') continue;
                        const oldVal = (originalData[k] ?? '').toString().trim();
                        const newVal = (v ?? '').toString().trim();
                        if (oldVal !== newVal) {
                            diffUpdatedFields.push({
                                field: k,
                                label: fieldLabelsMap[k] || k.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase()),
                                value: (k === 'totalAmount' || k === 'dueAmount' || k === 'paidAmount' || k === 'discount')
                                    ? `৳${parseFloat(newVal || 0).toLocaleString('en-IN')}`
                                    : newVal
                            });
                        }
                    }
                }

                let resolvedCustomerId = formData.customerId;
                const compTrim = (formData.companyName || '').trim().toLowerCase();
                if (compTrim) {
                    const matchedCust = (customers || []).find(c => {
                        if (saleType === 'Border' && !(c.customerType || '').trim().toLowerCase().includes('party')) return false;
                        return (c.companyName || '').trim().toLowerCase() === compTrim;
                    });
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
                    ...formData,
                    customerId: resolvedCustomerId || formData.customerId || '',
                    isEdited: isAdminUser ? false : (isAcceptedEdit ? true : false),
                    editedBy: editorUsername || editorName,
                    editedByName: editorName || editorUsername,
                    editedByUsername: editorUsername,
                    _updatedFields: diffUpdatedFields,
                    ...(isAcceptedEdit ? {
                        editRequestedBy: editorName || editorUsername,
                        editRequestedByUsername: editorUsername
                    } : {})
                };
                response = await axios.put(url, payload);
            } else {
                let resolvedCustomerId = formData.customerId;
                const compTrim = (formData.companyName || '').trim().toLowerCase();
                if (compTrim) {
                    const matchedCust = (customers || []).find(c => {
                        if (saleType === 'Border' && !(c.customerType || '').trim().toLowerCase().includes('party')) return false;
                        return (c.companyName || '').trim().toLowerCase() === compTrim;
                    });
                    if (matchedCust) {
                        resolvedCustomerId = matchedCust._id;
                    }
                }
                response = await axios.post(url, { ...formData, customerId: resolvedCustomerId || formData.customerId || '' });
            }

            if (response.status >= 200 && response.status < 300) {
                setSubmitStatus('success');

                const savedItem = {
                    ...formData,
                    ...(response.data || {}),
                    _id: response.data?._id || editingId
                };

                // Close modal and stop submitting state immediately for instant feedback
                setShowForm(false);
                setIsSubmitting(false);
                resetForm();

                // Optimistically update component state, React Query cache, and App-level salesRecords immediately
                let updatedGlobalSales = null;
                if (editingId) {
                    setSales(prev => deduplicateSales((prev || []).map(s => (s._id === editingId ? { ...s, ...savedItem } : s))));
                    setAllSalesRecords(prev => deduplicateSales((prev || []).map(s => (s._id === editingId ? { ...s, ...savedItem } : s))));
                    updatedGlobalSales = queryClient.setQueryData(QUERY_KEYS.sales, (old) => {
                        return deduplicateSales((Array.isArray(old) ? old : []).map(s => (s._id === editingId ? { ...s, ...savedItem } : s)));
                    });
                } else {
                    const sId = String(savedItem._id || savedItem.id || '');
                    const sInv = String(savedItem.invoiceNo || '').trim().toUpperCase();
                    const isMatch = (s) => (sId && String(s._id || s.id || '') === sId) || (sInv && String(s.invoiceNo || '').trim().toUpperCase() === sInv);

                    setSales(prev => {
                        const exists = (prev || []).some(isMatch);
                        const list = exists ? prev.map(s => isMatch(s) ? { ...s, ...savedItem } : s) : [savedItem, ...(prev || [])];
                        return deduplicateSales(list);
                    });
                    setAllSalesRecords(prev => {
                        const exists = (prev || []).some(isMatch);
                        const list = exists ? prev.map(s => isMatch(s) ? { ...s, ...savedItem } : s) : [savedItem, ...(prev || [])];
                        return deduplicateSales(list);
                    });
                    updatedGlobalSales = queryClient.setQueryData(QUERY_KEYS.sales, (old) => {
                        const arr = Array.isArray(old) ? old : [];
                        const exists = arr.some(isMatch);
                        const list = exists ? arr.map(s => isMatch(s) ? { ...s, ...savedItem } : s) : [savedItem, ...arr];
                        return deduplicateSales(list);
                    });
                }
                if (typeof fetchSalesGlobal === 'function' && Array.isArray(updatedGlobalSales)) {
                    fetchSalesGlobal(updatedGlobalSales);
                }

                // Invalidate dependent background data
                if (editingId && saleType === 'Order') {
                    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sales });
                }
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.stock });
                queryClient.invalidateQueries({ queryKey: QUERY_KEYS.warehouses });
                queryClient.invalidateQueries({ queryKey: ['customers'] });

                // Asynchronously dispatch notifications in the background without blocking the UI
                const currentStatus = (formData.status || '').toLowerCase();
                const isRequested = currentStatus.includes('requested');

                if (addNotification && isRequested) {
                    (async () => {
                        try {
                            const now = new Date();
                            const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
                            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                            const employeeName = currentUser?.name || currentUser?.username || 'An employee';
                            const sType = saleType === 'Border' ? 'Border Sale' : 'General Sale';
                            const targetRoles = ['admin', 'incharge', 'sales manager'];
                            const targetUsers = [formData.requestedByUsername].filter(Boolean);
                            if (!targetUsers.includes('admin')) targetUsers.push('admin');

                            if (!editingId) {
                                const finalInvoiceNo = response.data?.invoiceNo || formData.invoiceNo || 'No Invoice';
                                await addNotification(
                                    `New ${sType} Requested`,
                                    `${dateStr} | ${timeStr} | ${employeeName} has requested a new ${sType.toLowerCase()} entry (${finalInvoiceNo})`,
                                    targetRoles,
                                    targetUsers
                                );
                            } else {
                                // Compare for detailed changes
                                const changedFields = [];
                                const fieldLabels = {
                                    date: 'Date',
                                    invoiceNo: 'Invoice',
                                    companyName: 'Company',
                                    customerName: 'Customer',
                                    lcNo: 'LC No',
                                    contact: 'Contact',
                                    importer: 'Importer',
                                    port: 'Port',
                                    indianCnF: 'Indian C&F',
                                    bdCnf: 'BD C&F',
                                    truck: 'Truck',
                                    discount: 'Discount',
                                    paidAmount: 'Paid',
                                    creditPeriod: 'Credit Period'
                                };

                                Object.keys(fieldLabels).forEach(field => {
                                    if (originalData && String(formData[field]) !== String(originalData[field])) {
                                        changedFields.push(fieldLabels[field]);
                                    }
                                });

                                let qtyChanged = false;
                                let rateChanged = false;

                                if (originalData && originalData.items) {
                                    formData.items.forEach((item, pIdx) => {
                                        const origItem = originalData.items[pIdx];
                                        if (!origItem) {
                                            qtyChanged = true;
                                            return;
                                        }

                                        (item.brandEntries || []).forEach((entry, eIdx) => {
                                            const origEntry = (origItem.brandEntries || [])[eIdx];
                                            if (!origEntry) {
                                                qtyChanged = true;
                                                return;
                                            }

                                            if (String(entry.quantity) !== String(origEntry.quantity)) qtyChanged = true;
                                            if (String(entry.unitPrice) !== String(origEntry.unitPrice)) rateChanged = true;
                                            if (entry.brand !== origEntry.brand || entry.warehouseName !== origEntry.warehouseName) {
                                                qtyChanged = true;
                                            }
                                        });
                                    });

                                    if (formData.items.length < originalData.items.length) qtyChanged = true;
                                }

                                if (qtyChanged) changedFields.push('QTY');
                                if (rateChanged) changedFields.push('Price');

                                if (!qtyChanged && !rateChanged) {
                                    if (originalData && formData.totalAmount !== originalData.totalAmount) changedFields.push('Price');
                                    if (originalData && formData.dueAmount !== originalData.dueAmount) changedFields.push('Due');
                                }

                                const detailMsg = changedFields.length > 0
                                    ? `\nUpdated fields: ${[...new Set(changedFields)].join(', ')}`
                                    : '';

                                await addNotification(
                                    `${sType} Request Updated`,
                                    `${dateStr} | ${timeStr} | ${employeeName} has updated the requested ${sType.toLowerCase()} entry (${formData.invoiceNo || 'No Invoice'})${detailMsg}`,
                                    targetRoles,
                                    targetUsers
                                );
                            }
                        } catch (notifErr) {
                            console.error('Error sending sale notification:', notifErr);
                        }
                    })();
                }
            } else {
                setSubmitStatus('error');
                setSubmitError(response?.data?.message || 'Failed to save sale. Please try again.');
            }
        } catch (error) {
            console.error('Error submitting form:', error);
            setSubmitStatus('error');
            setSubmitError(error.response?.data?.message || error.message || 'Failed to save sale. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const resetForm = () => {
        setFormData({
            date: '',
            invoiceNo: '',
            challanNo: '',
            truckNo: '',
            customerId: '',
            companyName: '',
            customerName: '',
            lcNo: '',
            contact: '',
            importer: '',
            port: '',
            indianCnF: '',
            bdCnf: '',
            exporter: '',
            truck: '',
            items: [{
                productId: '',
                productName: '',
                uom: saleType === 'General' ? 'QTY' : 'Truck',
                brandEntries: [{
                    lcNo: '',
                    brand: '',
                    brandName: '',
                    inhouseQty: '',
                    warehouseId: '',
                    warehouseName: '',
                    warehouseQty: '',
                    quantity: '',
                    bag: '',
                    bagSize: '',
                    truck: '',
                    uom: saleType === 'General' ? 'QTY' : 'Truck',
                    unitPrice: '',
                    totalAmount: ''
                }]
            }],
            currentTotalTrucks: 0,
            currentTotalQty: 0,
            indCommissionRate: '',
            indCommissionUom: 'Truck',
            indCommissionTotal: '0.00',
            bdCommissionRate: '',
            bdCommissionUom: 'Truck',
            bdCommissionTotal: '0.00',
            indCommissionEdited: false,
            bdCommissionEdited: false,
            totalAmount: '0.00',
            discount: '0.00',
            paidAmount: '0.00',
            dueAmount: '0.00',
            paymentMethod: 'Cash',
            status: 'Requested',
            saleType: saleType,
            previousBalance: '0.00',
            requestedBy: currentUser?.name || currentUser?.username || '',
            requestedByUsername: currentUser?.username || ''
        });
        setCustomerSearch('');
        setProductSearch('');
        setCompanyNameSearch('');
        setLcSearch('');
        setImporterSearch('');
        setExporterSearch('');
        setPortSearch('');
        setIndCnfSearch('');
        setBdCnfSearch('');
        setActiveDropdown(null);
        setEditingId(null);
        setOriginalData(null);
        setActiveItemIndex(null);
        setActiveEntryIndex(null);
        setSubmitStatus(null);
        setSubmitError('');
    };

    const handleEdit = (sale) => {
        let initialItems = sale.items || [];

        // Migrate single-item legacy
        if (initialItems.length === 0 && sale.productId) {
            const defUom = sale.uom || (saleType === 'General' ? 'QTY' : 'Truck');
            initialItems = [{
                productId: sale.productId,
                productName: sale.productName,
                lcNo: sale.lcNo || '',
                uom: defUom,
                brandEntries: [{
                    brand: sale.brand,
                    inhouseQty: sale.inhouseQty,
                    warehouseId: sale.warehouseId,
                    warehouseName: sale.warehouseName,
                    warehouseQty: sale.warehouseQty,
                    quantity: sale.quantity,
                    uom: defUom,
                    unitPrice: sale.unitPrice,
                    totalAmount: sale.totalAmount
                }]
            }];
        } else {
            // Check if items are flat or nested
            initialItems = initialItems.map(item => {
                const itemLcNo = (item.lcNo !== undefined && item.lcNo !== null) ? item.lcNo : (sale.lcNo || '');
                const itemUom = item.uom || sale.uom || (saleType === 'General' ? 'QTY' : 'Truck');
                if (item.brandEntries) {
                    return {
                        ...item,
                        uom: itemUom,
                        brandEntries: groupBrandEntries(item.brandEntries.map(be => ({
                            ...be,
                            lcNo: (be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : itemLcNo,
                            uom: be.uom || itemUom
                        })))
                    };
                }
                // Migrate previous flat multi-item to nested brand entries
                return {
                    productId: item.productId,
                    productName: item.productName,
                    uom: itemUom,
                    brandEntries: [{
                        lcNo: itemLcNo,
                        brand: item.brand,
                        inhouseQty: item.inhouseQty,
                        warehouseId: item.warehouseId,
                        warehouseName: item.warehouseName,
                        warehouseQty: item.warehouseQty,
                        quantity: item.quantity,
                        uom: item.uom || itemUom,
                        unitPrice: item.unitPrice,
                        totalAmount: item.totalAmount
                    }]
                };
            });
        }

        setOriginalData({
            ...sale,
            items: JSON.parse(JSON.stringify(initialItems)) // Deep copy
        });

        setFormData({
            ...sale,
            items: initialItems,
            date: sale.date ? new Date(sale.date).toISOString().split('T')[0] : '',
            discount: sale.discount || '0.00',
            previousBalance: sale.previousBalance || '0.00',
            indCommissionRate: sale.indCommissionRate || '',
            indCommissionUom: sale.indCommissionUom || 'Truck',
            indCommissionTotal: sale.indCommissionTotal || '0.00',
            bdCommissionRate: sale.bdCommissionRate || '',
            bdCommissionUom: sale.bdCommissionUom || 'Truck',
            bdCommissionTotal: sale.bdCommissionTotal || '0.00',
            indCommissionEdited: sale.indCommissionEdited || false,
            bdCommissionEdited: sale.bdCommissionEdited || false
        });
        setEditingId(sale._id);
        setShowForm(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleDelete = (sale) => {
        if (!canDelete) {
            showNotificationModal('Permission Denied', 'Forbidden: You do not have permission to delete sales', 'danger');
            return;
        }
        onDeleteConfirm({
            show: true,
            type: 'sales',
            id: sale._id,
            isBulk: false,
            extraData: {
                customerId: sale.customerId,
                invoiceNo: sale.invoiceNo,
                items: sale.items // Include items for stock restoration
            }
        });
    };

    // Note: getFilteredData is now memoized below alongside displayedSales for high performance rendering

    // Handle outside clicks for dropdowns
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (e.target && !document.body.contains(e.target)) {
                return;
            }
            if (activeDropdown === 'companyName' && !e.target.closest('.company-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'product' && !e.target.closest('.product-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'brand' && !e.target.closest('.brand-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'warehouse' && !e.target.closest('.warehouse-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'importer' && !e.target.closest('.importer-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (activeDropdown === 'exporter' && !e.target.closest('.exporter-dropdown-container')) {
                setActiveDropdown(null);
            }
            if (
                (activeDropdown === 'port' && !e.target.closest('.port-dropdown-container')) ||
                (activeDropdown === 'indianCnF' && !e.target.closest('.ind-cnf-dropdown-container')) ||
                (activeDropdown === 'bdCnf' && !e.target.closest('.bd-cnf-dropdown-container')) ||
                (activeDropdown === 'lcNo' && !e.target.closest('.lc-dropdown-container')) ||
                (activeDropdown === 'orderNo' && !e.target.closest('.order-dropdown-container'))
            ) {
                setActiveDropdown(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown]);

    const getFilteredOrders = () => {
        return allSalesRecords.filter(item => {
            const sType = (item.saleType || '').toLowerCase();
            const inv = (item.invoiceNo || item.orderNo || '').toUpperCase();

            // Exclude Border Sales (BS...) from the Order ID dropdown
            if (sType === 'border' || inv.startsWith('BS')) return false;

            const isOrd = sType === 'order' || inv.startsWith('ORD') || item.isOrderEntry === true;
            if (!isOrd) return false;

            const st = (item.status || '').toLowerCase();

            // Exclude unapproved / requested orders (only show approved/accepted orders)
            if (st === 'requested') return false;
            const isApproved = st === 'accepted' || !!(item.approvedBy || item.approvedByName || item.acceptedBy || item.acceptedByName);
            if (!isApproved) return false;

            // Exclude orders that are currently in Edit Request status
            if (item.isEdited === true) return false;

            if (orderSearch) {
                const q = orderSearch.toLowerCase();
                const ordNo = (item.orderNo || item.invoiceNo || '').toLowerCase();
                const comp = (item.companyName || item.customerName || '').toLowerCase();
                return ordNo.includes(q) || comp.includes(q);
            }
            return true;
        });
    };

    const getDeliveredQtyForOrder = (targetOrderNo, prodName, bName = '') => {
        if (!targetOrderNo || !prodName) return 0;
        const ordUpper = targetOrderNo.trim().toUpperCase();
        const pLower = prodName.trim().toLowerCase();
        const bLower = bName ? bName.trim().toLowerCase() : '';

        let deliveredQty = 0;
        allSalesRecords.forEach(s => {
            if (editingId && (s._id === editingId || s._id?.toString() === editingId?.toString())) return;
            const sInv = (s.invoiceNo || '').trim().toUpperCase();
            const curInv = (formData.invoiceNo || '').trim().toUpperCase();
            if (curInv && sInv === curInv) return;

            const sType = (s.saleType || '').toLowerCase();
            if (sType === 'order' || sInv.startsWith('ORD') || s.isOrderEntry === true) return;

            const st = (s.status || '').toLowerCase();
            if (st === 'cancelled' || st === 'rejected') return;

            const sOrd = (s.orderNo || '').trim().toUpperCase();
            if (sOrd === ordUpper) {
                (s.items || []).forEach(it => {
                    if ((it.productName || it.product || '').trim().toLowerCase() === pLower) {
                        if (Array.isArray(it.brandEntries) && it.brandEntries.length > 0) {
                            it.brandEntries.forEach(sbe => {
                                const sbeBrand = (sbe.brand || sbe.brandName || '').trim().toLowerCase();
                                if (!bLower || !sbeBrand || sbeBrand === bLower) {
                                    deliveredQty += (parseFloat(sbe.quantity) || 0);
                                }
                            });
                        } else {
                            deliveredQty += (parseFloat(it.quantity) || 0);
                        }
                    }
                });
                if ((!s.items || s.items.length === 0) && (s.productName || s.product || '').trim().toLowerCase() === pLower) {
                    deliveredQty += (parseFloat(s.quantity) || 0);
                }
            }
        });
        return deliveredQty;
    };

    const handleOrderSelect = (order) => {
        if (!order) {
            setFormData(prev => ({ ...prev, orderNo: '' }));
            setOrderSearch('');
        } else {
            const ordId = order.orderNo || order.invoiceNo || '';
            const comp = order.companyName || order.customerName || '';
            const custName = order.customerName || order.companyName || '';
            const phone = order.phone || order.contact || '';
            const address = order.address || '';
            const custId = order.customerId || order.customer?._id || '';

            setCompanyNameSearch(comp);

            const mappedItems = (order.items && order.items.length > 0) ? order.items.map((item, pIdx) => {
                const existingProduct = formData.items && formData.items[pIdx];
                const prodName = item.productName || item.product || '';
                const mappedBrandEntries = (item.brandEntries && item.brandEntries.length > 0) ? item.brandEntries.map((be, bIdx) => {
                    const existingBrand = existingProduct && existingProduct.brandEntries && existingProduct.brandEntries[bIdx];
                    const preservedLcNo = be.lcNo || (existingBrand ? existingBrand.lcNo : '') || '';

                    const pktSize = parseFloat(be.packetSize) || 30;
                    const rawQty = parseFloat(be.quantity) || 0;
                    const beBrand = be.brand || be.brandName || '';

                    let deliveredForEntry = getDeliveredQtyForOrder(ordId, prodName, beBrand);
                    if (deliveredForEntry === 0 && (!item.brandEntries || item.brandEntries.length <= 1)) {
                        deliveredForEntry = getDeliveredQtyForOrder(ordId, prodName, '');
                    }

                    const isReused = deliveredForEntry > 0.0001;
                    const remainQty = Math.max(0, rawQty - deliveredForEntry);
                    const qty = isReused ? remainQty : rawQty;

                    const rawBag = (be.bag !== undefined && be.bag !== null && be.bag !== '') ? be.bag : (be.packet !== undefined && be.packet !== null && be.packet !== '') ? be.packet : '';
                    const bagVal = isReused
                        ? (pktSize > 0 && qty > 0 ? (Number.isInteger(qty / pktSize) ? (qty / pktSize).toString() : (qty / pktSize).toFixed(2)) : '')
                        : (rawBag !== '' ? rawBag : (pktSize > 0 && qty > 0 ? (qty / pktSize) : ''));
                    const rateVal = (be.unitPrice !== undefined && be.unitPrice !== null && be.unitPrice !== '') ? be.unitPrice : (be.rate !== undefined && be.rate !== null && be.rate !== '') ? be.rate : '';
                    const totalVal = isReused
                        ? (qty > 0 && rateVal !== '' ? (item.uom === 'BAG' ? ((parseFloat(bagVal) || 0) * parseFloat(rateVal)).toFixed(2) : (qty * parseFloat(rateVal)).toFixed(2)) : '')
                        : ((be.totalAmount !== undefined && be.totalAmount !== null && be.totalAmount !== '') ? be.totalAmount : (qty > 0 && rateVal !== '' ? (qty * parseFloat(rateVal)).toFixed(2) : ''));

                    return {
                        ...be,
                        lcNo: preservedLcNo,
                        brand: be.brand || be.brandName || '',
                        brandName: be.brandName || be.brand || '',
                        warehouseName: be.warehouseName || be.warehouse || '',
                        warehouseId: be.warehouseId || '',
                        bag: bagVal,
                        packet: bagVal,
                        packetSize: pktSize,
                        quantity: qty || '',
                        unitPrice: rateVal,
                        rate: rateVal,
                        totalAmount: totalVal
                    };
                }) : [{
                    lcNo: (existingProduct && existingProduct.brandEntries && existingProduct.brandEntries[0]) ? existingProduct.brandEntries[0].lcNo : '',
                    brand: '',
                    brandName: '',
                    inhouseQty: '',
                    warehouseId: '',
                    warehouseName: '',
                    warehouseQty: '',
                    bag: '',
                    packet: '',
                    quantity: '',
                    unitPrice: '',
                    totalAmount: ''
                }];

                return {
                    ...item,
                    productId: item.productId || '',
                    productName: item.productName || item.product || '',
                    uom: item.uom || 'QTY',
                    brandEntries: groupBrandEntries(mappedBrandEntries)
                };
            }) : (formData.items || []);

            const subtotal = mappedItems.reduce((sum, p) =>
                sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.totalAmount) || 0), 0)
                , 0);

            const disc = parseFloat(order.discount !== undefined && order.discount !== null ? order.discount : (formData.discount || 0));
            const paid = parseFloat(order.paidAmount !== undefined && order.paidAmount !== null ? order.paidAmount : (formData.paidAmount || 0));
            const grandTotal = Math.max(0, subtotal - disc);
            const due = Math.max(0, grandTotal - paid);

            const ordRequestedBy = order.requestedBy || order.createdByName || order.createdBy || order.requestedByUsername || order.createdByUsername || '';
            const ordRequestedByUsername = order.requestedByUsername || order.createdByUsername || '';
            const ordCreatedByName = order.createdByName || order.requestedBy || order.createdBy || '';
            const ordCreatedBy = order.createdBy || order.createdByName || order.requestedBy || '';

            setFormData(prev => ({
                ...prev,
                orderNo: ordId,
                customerId: custId || prev.customerId || '',
                orderRequestedBy: ordRequestedBy,
                orderRequestedByUsername: ordRequestedByUsername,
                orderCreatedByName: ordCreatedByName,
                orderCreatedBy: ordCreatedBy,
                companyName: comp,
                customerName: custName,
                contact: phone,
                address: address,
                discount: order.discount !== undefined && order.discount !== null ? order.discount : prev.discount,
                paidAmount: order.paidAmount !== undefined && order.paidAmount !== null ? order.paidAmount : prev.paidAmount,
                totalAmount: grandTotal.toFixed(2),
                dueAmount: due.toFixed(2),
                items: mappedItems
            }));
            setOrderSearch('');
        }
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const getOrderQtyForBrand = (prodName, bName = '', whName = '') => {
        if (!prodName || !formData.orderNo) return 0;
        const pLower = prodName.trim().toLowerCase();
        const bLower = bName ? bName.trim().toLowerCase() : '';
        const wLower = whName ? whName.trim().toLowerCase() : '';
        const targetOrderNo = formData.orderNo.trim().toUpperCase();

        const selectedOrder = allSalesRecords.find(s => {
            if (editingId && (s._id === editingId || s._id?.toString() === editingId?.toString())) return false;
            const sInv = (s.invoiceNo || '').trim().toUpperCase();
            const curInv = (formData.invoiceNo || '').trim().toUpperCase();
            if (curInv && sInv === curInv) return false;

            const sType = (s.saleType || '').toLowerCase();
            const isOrd = sType === 'order' || sInv.startsWith('ORD') || s.isOrderEntry === true;
            if (!isOrd) return false;

            const sOrd = (s.orderNo || '').trim().toUpperCase();
            return sInv === targetOrderNo || sOrd === targetOrderNo;
        }) || allSalesRecords.find(s => {
            const sType = (s.saleType || '').toLowerCase();
            const sInv = (s.invoiceNo || '').trim().toUpperCase();
            const isOrd = sType === 'order' || sInv.startsWith('ORD') || s.isOrderEntry === true;
            const sOrd = (s.orderNo || '').trim().toUpperCase();
            return isOrd && (sInv === targetOrderNo || sOrd === targetOrderNo);
        });

        if (!selectedOrder) return 0;

        let totalOrd = 0;
        (selectedOrder.items || []).forEach(it => {
            const itProd = (it.productName || it.product || '').trim().toLowerCase();
            if (itProd === pLower) {
                (it.brandEntries || []).forEach(be => {
                    const beBrand = (be.brand || be.brandName || '').trim().toLowerCase();
                    const beWh = (be.warehouseName || be.warehouse || '').trim().toLowerCase();
                    if (!bLower || beBrand === bLower) {
                        if (!wLower || !beWh || beWh === wLower) {
                            totalOrd += (parseFloat(be.quantity) || 0);
                        }
                    }
                });
            }
        });
        return Math.round(totalOrd);
    };

    const getFilteredImporters = () => {
        return importersList
            .filter(imp => imp.status !== 'Inactive')
            .filter(imp => (imp.name || '').toLowerCase().includes(importerSearch.toLowerCase()));
    };

    const getFilteredExporters = () => {
        return exportersList
            .filter(exp => exp.status !== 'Inactive')
            .filter(exp => (exp.name || '').toLowerCase().includes(exporterSearch.toLowerCase()));
    };

    const getFilteredPorts = () => {
        return portsList
            .filter(p => p.status !== 'Inactive')
            .filter(p => p.name && p.name.toUpperCase() !== 'ANY PLACE OF INDIA')
            .filter(p => (p.name || '').toLowerCase().includes(portSearch.toLowerCase()));
    };

    const resolveProductName = (name) => {
        if (!name) return '';
        if (!products || !Array.isArray(products) || products.length === 0) return name;

        const normalize = (str) => {
            if (!str) return '';
            let s = str.trim().toLowerCase();
            if (s.endsWith('s')) {
                s = s.slice(0, -1);
            }
            return s;
        };

        const target = normalize(name);
        if (!target) return name;

        // Try exact match first
        const lowerName = name.trim().toLowerCase();
        let found = products.find(p =>
            (p.name || '').trim().toLowerCase() === lowerName ||
            (p.ipName || '').trim().toLowerCase() === lowerName
        );

        if (found) return found.name;

        // Try normalized match (ignoring plural 's')
        found = products.find(p =>
            normalize(p.name) === target ||
            normalize(p.ipName) === target
        );

        return found ? found.name : name;
    };

    const allAvailableLCs = useMemo(() => {
        const list = [...(lcRecords || [])];
        const seenLcNos = new Set(list.map(l => (l.lcNo || l.lcNumber || '').toString().trim().toLowerCase()).filter(Boolean));

        (stockRecords || []).forEach(st => {
            const stLc = (st.lcNo || '').toString().trim();
            if (stLc && !seenLcNos.has(stLc.toLowerCase())) {
                seenLcNos.add(stLc.toLowerCase());
                list.push({
                    _id: `stock-lc-${stLc}`,
                    lcNo: stLc,
                    importerName: st.importer || st.supplier || st.importerName || 'Stock Entry',
                    productName: st.productName || st.product || '',
                    brand: st.brand || '',
                    port: st.port || '',
                    isStockOnly: true
                });
            }
        });
        return list;
    }, [lcRecords, stockRecords]);

    // LC Quota & Sales Balance Tracker for Selected LC(s)
    const selectedLcSummaries = useMemo(() => {
        if (!formData) return [];

        const lcMap = new Map();

        // 1. Collect LCs selected in brand entries
        (formData.items || []).forEach(item => {
            (item.brandEntries || []).forEach(entry => {
                const rawLc = (entry.lcNo || '').toString().trim();
                if (!rawLc) return;
                const existing = lcMap.get(rawLc) || { lcNo: rawLc, currentSaleQty: 0, productName: item.productName || '' };
                const qty = parseFloat(entry.quantity) || parseFloat(entry.qty) || 0;
                existing.currentSaleQty += qty;
                if (!existing.productName && item.productName) existing.productName = item.productName;
                lcMap.set(rawLc, existing);
            });

            // If item has lcNo directly but no brand entries
            if (item.lcNo && (!item.brandEntries || item.brandEntries.length === 0)) {
                const rawLc = item.lcNo.toString().trim();
                if (rawLc) {
                    const existing = lcMap.get(rawLc) || { lcNo: rawLc, currentSaleQty: 0, productName: item.productName || '' };
                    const qty = parseFloat(item.quantity) || parseFloat(item.qty) || 0;
                    existing.currentSaleQty += qty;
                    if (!existing.productName && item.productName) existing.productName = item.productName;
                    lcMap.set(rawLc, existing);
                }
            }
        });

        // 2. Check form-level lcNo (Border Sale / single LC form)
        if (formData.lcNo && lcMap.size === 0) {
            const rawLc = formData.lcNo.toString().trim();
            if (rawLc) {
                const existing = { lcNo: rawLc, currentSaleQty: parseFloat(formData.totalQuantity) || 0, productName: '' };
                lcMap.set(rawLc, existing);
            }
        }

        if (lcMap.size === 0) return [];

        const summaries = [];
        lcMap.forEach(({ lcNo, currentSaleQty, productName }) => {
            // Find LC details in lcRecords or allAvailableLCs
            const matchedLc = (lcRecords || []).find(l => isLcMatch(l.lcNo || l.lcNumber, lcNo)) ||
                              (allAvailableLCs || []).find(l => isLcMatch(l.lcNo || l.lcNumber, lcNo));

            let lcTotalKg = 0;
            let lcTotalMt = 0;
            if (matchedLc) {
                let totalMt = 0;
                if (Array.isArray(matchedLc.productsList) && matchedLc.productsList.length > 0) {
                    const cleanP = (productName || '').trim().toLowerCase();
                    const matchedProdInLc = cleanP ? matchedLc.productsList.find(p => {
                        const pName = (p.productName || p.product || p.name || '').trim().toLowerCase();
                        return pName === cleanP;
                    }) : null;

                    if (matchedProdInLc && parseFloat(matchedProdInLc.quantity) > 0) {
                        totalMt = parseFloat(matchedProdInLc.quantity) || 0;
                    } else {
                        totalMt = matchedLc.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0);
                    }
                }
                if (!totalMt) {
                    totalMt = parseFloat(matchedLc.quantity) || 0;
                }
                if (totalMt > 2000) {
                    // Already in KG
                    lcTotalKg = totalMt;
                    lcTotalMt = totalMt / 1000;
                } else {
                    lcTotalMt = totalMt;
                    lcTotalKg = totalMt * 1000;
                }
            }

            // Calculate total sold quantity for this LC across all previous actual sales
            let totalSoldKg = 0;
            const targetProd = (productName || '').trim().toLowerCase();

            (allSalesRecords || []).forEach(s => {
                // Exclude current sale being edited or same invoice
                if (editingId && (s._id?.toString() === editingId?.toString() || s.id?.toString() === editingId?.toString())) return;
                if (formData.invoiceNo && s.invoiceNo && (s.invoiceNo.trim().toUpperCase() === formData.invoiceNo.trim().toUpperCase())) return;

                // Exclude rejected and cancelled sales
                const status = (s.status || '').toLowerCase();
                if (status.includes('rejected') || status === 'cancelled') return;

                // Exclude Order records (orders are reservations, not delivered sales consuming LC)
                const sType = (s.saleType || '').toLowerCase();
                if (sType === 'order' || (s.invoiceNo || '').toUpperCase().startsWith('ORD') || s.isOrderEntry === true) return;

                const items = s.items || [];
                items.forEach(it => {
                    const itProd = (it.productName || it.product || '').trim().toLowerCase();
                    if (targetProd && itProd && itProd !== targetProd) return;

                    if (Array.isArray(it.brandEntries) && it.brandEntries.length > 0) {
                        it.brandEntries.forEach(be => {
                            if (isLcMatch(be.lcNo, lcNo)) {
                                totalSoldKg += (parseFloat(be.quantity) || parseFloat(be.qty) || 0);
                            }
                        });
                    } else if (it.lcNo && isLcMatch(it.lcNo, lcNo)) {
                        totalSoldKg += (parseFloat(it.quantity) || parseFloat(it.qty) || 0);
                    }
                });
                if (items.length === 0 && s.lcNo && isLcMatch(s.lcNo, lcNo)) {
                    const sProd = (s.productName || s.product || '').trim().toLowerCase();
                    if (!targetProd || !sProd || sProd === targetProd) {
                        totalSoldKg += (parseFloat(s.totalQuantity) || parseFloat(s.quantity) || parseFloat(s.qty) || 0);
                    }
                }
            });

            const currentSaleMt = currentSaleQty / 1000;
            const newTotalSoldKg = totalSoldKg + currentSaleQty;
            const newTotalSoldMt = newTotalSoldKg / 1000;
            const totalSoldMt = totalSoldKg / 1000;
            const availableBeforeSaleKg = lcTotalKg > 0 ? Math.max(0, lcTotalKg - totalSoldKg) : 0;
            const availableBeforeSaleMt = availableBeforeSaleKg / 1000;
            const balanceAfterSaleKg = lcTotalKg > 0 ? (lcTotalKg - newTotalSoldKg) : 0;
            const balanceAfterSaleMt = Math.abs(balanceAfterSaleKg) / 1000;
            const exceedsLc = lcTotalKg > 0 && newTotalSoldKg > lcTotalKg;
            const excessKg = exceedsLc ? (newTotalSoldKg - lcTotalKg) : 0;
            const excessMt = excessKg / 1000;
            const remainingKg = Math.max(0, balanceAfterSaleKg);
            const remainingMt = remainingKg / 1000;

            summaries.push({
                lcNo,
                productName: productName || matchedLc?.productName || matchedLc?.product || '',
                importerName: matchedLc?.importerName || '',
                lcTotalKg,
                lcTotalMt,
                totalSoldKg,
                totalSoldMt,
                currentSaleQty,
                currentSaleMt,
                afterThisSaleKg: newTotalSoldKg,
                afterThisSaleMt: newTotalSoldMt,
                availableBeforeSaleKg,
                availableBeforeSaleMt,
                balanceAfterSaleKg,
                balanceAfterSaleMt,
                remainingKg,
                remainingMt,
                exceedsLc,
                excessKg,
                excessMt
            });
        });

        return summaries;
    }, [formData.items, formData.lcNo, formData.totalQuantity, formData.invoiceNo, formData.orderNo, lcRecords, allAvailableLCs, allSalesRecords, editingId]);

    const getLcProductNames = (lc) => {
        if (!lc) return [];
        const productNamesSet = new Set();
        if (lc.productName) productNamesSet.add(lc.productName.toString().trim());
        if (lc.product) productNamesSet.add(lc.product.toString().trim());
        if (Array.isArray(lc.productsList) && lc.productsList.length > 0) {
            lc.productsList.forEach(p => {
                if (typeof p === 'string' && p.trim()) productNamesSet.add(p.trim());
                else if (p) {
                    if (p.productName) productNamesSet.add(p.productName.toString().trim());
                    if (p.product) productNamesSet.add(p.product.toString().trim());
                    if (p.name) productNamesSet.add(p.name.toString().trim());
                }
            });
        }
        if (Array.isArray(lc.products) && lc.products.length > 0) {
            lc.products.forEach(p => {
                if (typeof p === 'string' && p.trim()) productNamesSet.add(p.trim());
                else if (p) {
                    if (p.productName) productNamesSet.add(p.productName.toString().trim());
                    if (p.product) productNamesSet.add(p.product.toString().trim());
                    if (p.name) productNamesSet.add(p.name.toString().trim());
                }
            });
        }
        if (Array.isArray(lc.items) && lc.items.length > 0) {
            lc.items.forEach(p => {
                if (typeof p === 'string' && p.trim()) productNamesSet.add(p.trim());
                else if (p) {
                    if (p.productName) productNamesSet.add(p.productName.toString().trim());
                    if (p.product) productNamesSet.add(p.product.toString().trim());
                    if (p.name) productNamesSet.add(p.name.toString().trim());
                }
            });
        }
        if (Array.isArray(lc.productEntries) && lc.productEntries.length > 0) {
            lc.productEntries.forEach(p => {
                if (typeof p === 'string' && p.trim()) productNamesSet.add(p.trim());
                else if (p) {
                    if (p.productName) productNamesSet.add(p.productName.toString().trim());
                    if (p.product) productNamesSet.add(p.product.toString().trim());
                    if (p.name) productNamesSet.add(p.name.toString().trim());
                }
            });
        }

        const cleanLc = (lc.lcNo || lc.lcNumber || '').toString().trim().toLowerCase();
        if (cleanLc && Array.isArray(stockRecords)) {
            stockRecords.forEach(st => {
                if (isLcMatch(st.lcNo, cleanLc)) {
                    if (st.productName) productNamesSet.add(st.productName.toString().trim());
                    if (st.product) productNamesSet.add(st.product.toString().trim());
                    if (Array.isArray(st.entries)) {
                        st.entries.forEach(e => {
                            if (e.productName) productNamesSet.add(e.productName.toString().trim());
                            if (e.product) productNamesSet.add(e.product.toString().trim());
                        });
                    }
                    if (Array.isArray(st.brandEntries)) {
                        st.brandEntries.forEach(be => {
                            if (be.productName) productNamesSet.add(be.productName.toString().trim());
                            if (be.product) productNamesSet.add(be.product.toString().trim());
                        });
                    }
                }
            });
        }

        return Array.from(productNamesSet).filter(Boolean);
    };

    const isLcMatchingTargetProduct = (lc, targetProd, targetIpName) => {
        if (!targetProd) return true;
        const lcProds = getLcProductNames(lc);
        if (lcProds.length === 0) return true;

        const cleanTarget = targetProd.toLowerCase().trim();
        const cleanTargetIp = (targetIpName || '').toLowerCase().trim();

        return lcProds.some(pName => {
            const cleanPName = pName.toLowerCase().trim();
            if (cleanPName === cleanTarget) return true;
            if (cleanTargetIp && cleanPName === cleanTargetIp) return true;

            const resolved = resolveProductName(pName).toLowerCase().trim();
            if (resolved === cleanTarget) return true;
            if (cleanTargetIp && resolved === cleanTargetIp) return true;

            const pDef = products.find(p =>
                (p.name || '').toLowerCase().trim() === cleanPName ||
                (p.ipName || '').toLowerCase().trim() === cleanPName
            );
            if (pDef) {
                const defName = (pDef.name || '').toLowerCase().trim();
                const defIp = (pDef.ipName || '').toLowerCase().trim();
                if (defName === cleanTarget || (cleanTargetIp && defName === cleanTargetIp)) return true;
                if (defIp === cleanTarget || (cleanTargetIp && defIp === cleanTargetIp)) return true;
            }

            return false;
        });
    };

    const getFilteredLCs = (overrideItemIdx, overrideEntryIdx) => {
        const query = (lcSearch || '').toLowerCase().trim();
        let filtered = allAvailableLCs;

        const itemIdx = (overrideItemIdx !== undefined && overrideItemIdx !== null) ? overrideItemIdx : activeItemIndex;
        const entryIdx = (overrideEntryIdx !== undefined && overrideEntryIdx !== null) ? overrideEntryIdx : activeEntryIndex;

        let targetProd = '';
        let targetIpName = '';
        let targetBrand = '';
        let targetWh = '';
        let currentSelectedLc = '';

        if (saleType !== 'Border' && itemIdx !== null && itemIdx !== undefined) {
            const item = formData.items?.[itemIdx];
            if (item && item.productName) {
                targetProd = item.productName.toLowerCase().trim();
                const matchedProdDef = products.find(p => p.name.toLowerCase().trim() === targetProd);
                targetIpName = matchedProdDef?.ipName?.toLowerCase().trim();
            }
            if (item && entryIdx !== null && entryIdx !== undefined && item.brandEntries?.[entryIdx]) {
                const entry = item.brandEntries[entryIdx];
                targetBrand = (entry.brandName || entry.brand || item.brand || item.brandName || '').trim();
                targetWh = (entry.warehouseName || '').trim();
                currentSelectedLc = (entry.lcNo || '').trim();
            }
        } else if (saleType === 'Border' && formData.items?.[0]?.productName) {
            targetProd = formData.items[0].productName.toLowerCase().trim();
            const matchedProdDef = products.find(p => p.name.toLowerCase().trim() === targetProd);
            targetIpName = matchedProdDef?.ipName?.toLowerCase().trim();
        }

        // Collect LC numbers that are already selected in other rows so they are not shown again
        const alreadySelectedLcs = new Set();
        if (saleType !== 'Border') {
            (formData.items || []).forEach((it, pIdx) => {
                (it.brandEntries || []).forEach((be, bIdx) => {
                    // Do not exclude the LC of the current row being edited
                    if (itemIdx !== null && itemIdx !== undefined && entryIdx !== null && entryIdx !== undefined) {
                        if (pIdx === itemIdx && bIdx === entryIdx) return;
                    }
                    const l = (be.lcNo || '').trim().toLowerCase();
                    if (l && l !== 'advance') {
                        alreadySelectedLcs.add(l);
                    }
                });
            });
        }

        if (targetProd) {
            filtered = filtered.filter(lc => isLcMatchingTargetProduct(lc, targetProd, targetIpName));
        } else if (saleType === 'Border') {
            filtered = filtered.filter(lc => {
                const lcProds = getLcProductNames(lc);
                return lcProds.some(pName => {
                    const cleanPName = pName.toLowerCase().trim();
                    const resolved = resolveProductName(pName).toLowerCase().trim();
                    const matched = products.find(p =>
                        (p.name || '').toLowerCase().trim() === cleanPName ||
                        (p.ipName || '').toLowerCase().trim() === cleanPName ||
                        (resolved && (p.name || '').toLowerCase().trim() === resolved)
                    );
                    return isBorderProduct(matched || { name: pName });
                });
            });
        }

        if (saleType !== 'Border' && targetProd) {
            const cleanP = targetProd.toLowerCase();
            const cleanWh = targetWh.toLowerCase();
            const pSummary = cleanWh
                ? (productStockSummaries[`${cleanP}:::${cleanWh}`] || getProductStockSummary(targetProd, targetWh))
                : (productStockSummaries[cleanP] || getProductStockSummary(targetProd, ''));

            let brandList = pSummary?.group?.brandList || pSummary?.brandList;

            if (!brandList) {
                try {
                    const stockFilters = {
                        productName: targetProd,
                        ...(targetWh ? { warehouse: targetWh } : {}),
                        reportType: 'price'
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
                    const matchedGroup = (stockRes?.displayRecords || []).find(g => (g.productName || '').trim().toLowerCase() === cleanP);
                    brandList = matchedGroup?.brandList;
                } catch (e) {
                    console.error('Error calculating stock for LC filtering:', e);
                }
            }

            if (brandList && Array.isArray(brandList)) {
                const norm = str => (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
                const cleanTargetBrand = norm(targetBrand);

                const lcStockTotals = new Map();
                brandList.forEach(b => {
                    const bLc = (b.lcNo || '').trim();
                    const isBlankLc = isPlaceholderLc(bLc);
                    if (isBlankLc && saleType === 'Border') return;
                    if (cleanTargetBrand) {
                        const bBrand = norm(b.brand);
                        if (bBrand !== cleanTargetBrand) return;
                    }
                    const inHouse = safeParse(b.inHouseQuantity);
                    const closing = safeParse(b.closingQuantity);
                    const saleable = safeParse(b.saleableQuantity);
                    const q = Math.max(inHouse, closing, saleable);

                    const key = isBlankLc ? '0000' : bLc.toLowerCase();
                    lcStockTotals.set(key, (lcStockTotals.get(key) || 0) + q);
                });

                const inStockLcs = new Set();
                lcStockTotals.forEach((totalQty, key) => {
                    if (totalQty > 0 || Math.round(totalQty) > 0) {
                        inStockLcs.add(key);
                    }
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

        // Filter out any LCs that are already selected in another row
        if (alreadySelectedLcs.size > 0) {
            filtered = filtered.filter(lc => {
                const lcNum = (lc.lcNo || lc.lcNumber || '').toString().trim().toLowerCase();
                if (!lcNum || lcNum === 'advance') return true;
                return !Array.from(alreadySelectedLcs).some(sel => isLcMatch(lcNum, sel) || lcNum === sel);
            });
        }

        if (saleType !== 'Border') {
            const advanceOption = {
                _id: 'advance-option',
                lcNo: 'Advance',
                importerName: 'Advance Sale',
                productName: targetProd || '',
                isAdvance: true
            };
            filtered = [advanceOption, ...filtered.filter(l => (l.lcNo || '').toLowerCase() !== 'advance')];
        }

        const isCurrentSelectionQuery = currentSelectedLc && query === currentSelectedLc.toLowerCase();
        if (!query || isCurrentSelectionQuery) {
            return filtered.slice(0, 50);
        }

        return filtered.filter(lc => {
            const lcProds = getLcProductNames(lc);
            const dispProductNames = lcProds.map(pName => {
                const matched = products.find(p =>
                    (p.name || '').toLowerCase().trim() === (pName || '').toLowerCase().trim() ||
                    (p.ipName || '').toLowerCase().trim() === (pName || '').toLowerCase().trim()
                );
                return matched ? matched.name : pName;
            });

            return (lc.lcNo || '').toLowerCase().includes(query) ||
                (lc.importerName || '').toLowerCase().includes(query) ||
                (lc.productName || '').toLowerCase().includes(query) ||
                lcProds.some(p => p.toLowerCase().includes(query)) ||
                dispProductNames.some(p => p.toLowerCase().includes(query));
        }).slice(0, 50);
    };

    const getFilteredCompanies = () => {
        const query = (companyNameSearch || '').toLowerCase().trim();
        return customers.filter(c => {
            if (saleType === 'Border') {
                const type = (c.customerType || '').trim().toLowerCase();
                const isParty = type === 'party customer' || type.includes('party');
                if (!isParty) return false;
            }
            if (!query) return true;
            return (
                (c.companyName || '').toLowerCase().includes(query) ||
                (c.customerName || '').toLowerCase().includes(query)
            );
        });
    };

    const getFilteredIndianCnfs = () => {
        const query = (indCnfSearch || '').toLowerCase();
        return cnfsList
            .filter(c => c.type === 'Indian' && (c.name || '').toLowerCase().includes(query))
            .slice(0, 50);
    };

    const getFilteredBdCnfs = () => {
        const query = (bdCnfSearch || '').toLowerCase();
        return cnfsList
            .filter(c => c.type === 'BD' && (c.name || '').toLowerCase().includes(query))
            .slice(0, 50);
    };

    const getProductsForLc = (lcNo) => {
        if (!lcNo || !lcNo.toString().trim()) return [];
        const cleanLc = lcNo.toString().trim().toLowerCase();

        const productNamesSet = new Set();

        // 1. From allAvailableLCs / lcRecords
        (allAvailableLCs || []).forEach(lc => {
            const curLcNo = (lc.lcNo || lc.lcNumber || '').toString().trim().toLowerCase();
            if (curLcNo === cleanLc || isLcMatch(curLcNo, cleanLc)) {
                getLcProductNames(lc).forEach(pName => {
                    productNamesSet.add(pName);
                });
            }
        });

        // 2. From stockRecords (LC Receive / Stock)
        (stockRecords || []).forEach(st => {
            const curLcNo = (st.lcNo || '').toString().trim().toLowerCase();
            if (curLcNo === cleanLc || isLcMatch(curLcNo, cleanLc)) {
                if (st.productName) productNamesSet.add(st.productName.toString().trim());
                if (st.product) productNamesSet.add(st.product.toString().trim());
                if (Array.isArray(st.entries)) {
                    st.entries.forEach(e => {
                        if (e.productName) productNamesSet.add(e.productName.toString().trim());
                        if (e.product) productNamesSet.add(e.product.toString().trim());
                    });
                }
                if (Array.isArray(st.brandEntries)) {
                    st.brandEntries.forEach(be => {
                        if (be.productName) productNamesSet.add(be.productName.toString().trim());
                        if (be.product) productNamesSet.add(be.product.toString().trim());
                    });
                }
                if (Array.isArray(st.productEntries)) {
                    st.productEntries.forEach(pe => {
                        if (pe.productName) productNamesSet.add(pe.productName.toString().trim());
                        if (pe.product) productNamesSet.add(pe.product.toString().trim());
                    });
                }
            }
        });

        const matchedProducts = [];
        const matchedIds = new Set();

        productNamesSet.forEach(pName => {
            const resolvedName = resolveProductName(pName);
            const prodObj = products.find(p =>
                (p.name || '').trim().toLowerCase() === (resolvedName || '').trim().toLowerCase() ||
                (p.name || '').trim().toLowerCase() === (pName || '').trim().toLowerCase() ||
                (p.ipName || '').trim().toLowerCase() === (pName || '').trim().toLowerCase()
            );

            if (prodObj && !matchedIds.has(prodObj._id)) {
                matchedIds.add(prodObj._id);
                matchedProducts.push(prodObj);
            } else if (!prodObj) {
                const dummyId = `raw-${pName}`;
                if (!matchedIds.has(dummyId)) {
                    matchedIds.add(dummyId);
                    matchedProducts.push({ _id: dummyId, name: pName });
                }
            }
        });

        return matchedProducts;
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

    const isBorderProduct = (prod) => {
        if (!prod) return false;
        const name = (prod.name || prod.productName || '').trim().toLowerCase();
        if (name === 'payment') return false;
        const ipName = (prod.ipName || '').trim().toLowerCase();
        const category = (prod.category || '').toUpperCase().trim();

        if (category === 'BORDER') return true;
        if (category === 'GENERAL') return false;

        const knownBorderPatterns = [
            'tomato', 'orange', 'kinnow', 'malta', 'apple', 'anar', 'pomegranate', 'grape', 'dates', 'chili', 'chilli', 'drum stick', 'ginger'
        ];
        if (knownBorderPatterns.some(pat => name.includes(pat) || ipName.includes(pat))) {
            return true;
        }

        const knownGeneralPatterns = [
            'dal', 'lentil', 'bran', 'wheat', 'rice', 'garlic', 'chick pea', 'chickpea', 'chana', 'maize', 'matpe', 'ground nut', 'groundnut', 'pea'
        ];
        if (knownGeneralPatterns.some(pat => name.includes(pat) || ipName.includes(pat))) {
            return false;
        }

        return false;
    };

    const getFilteredProducts = () => {
        let selectedLcNo = '';
        if (saleType === 'Border') {
            selectedLcNo = formData.lcNo || '';
        } else if (activeItemIndex !== null) {
            const item = formData.items[activeItemIndex];
            const entry = item?.brandEntries?.[activeEntryIndex || 0];
            selectedLcNo = entry?.lcNo || formData.lcNo || '';
        }

        const lcProducts = getProductsForLc(selectedLcNo);

        let targetProducts = products || [];
        if (selectedLcNo && lcProducts.length > 0) {
            targetProducts = lcProducts;
        }

        if (saleType === 'Border') {
            targetProducts = targetProducts.filter(isBorderProduct);
        } else {
            targetProducts = targetProducts.filter(isGeneralProduct);
        }

        const search = (productSearch || '').toLowerCase();
        const filtered = targetProducts.filter(p =>
            (p.name || '').toLowerCase().includes(search) ||
            (p.ipName || '').toLowerCase().includes(search) ||
            (p.hsCode || '').toLowerCase().includes(search)
        );

        return [...filtered].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    };

    const getFilteredBrands = (pIdx) => {
        const targetIdx = (pIdx !== undefined && pIdx !== null) ? pIdx : activeItemIndex;
        let selectedProductName = '';
        let selectedProductId = '';
        let selectedLcNo = '';
        if (targetIdx !== null && targetIdx !== undefined && formData.items?.[targetIdx]) {
            selectedProductName = formData.items[targetIdx].productName || '';
            selectedProductId = formData.items[targetIdx].productId || '';
            if (activeEntryIndex !== null && activeEntryIndex !== undefined) {
                selectedLcNo = formData.items[targetIdx].brandEntries?.[activeEntryIndex]?.lcNo || '';
            }
        }

        const brandsSet = new Set();
        const selectedProduct = (products || []).find(p =>
            (selectedProductId && p._id === selectedProductId) ||
            (selectedProductName && (
                (p.name || '').toLowerCase().trim() === selectedProductName.toLowerCase().trim() ||
                (p.ipName || '').toLowerCase().trim() === selectedProductName.toLowerCase().trim()
            ))
        );

        if (selectedProduct) {
            if (selectedProduct.brand) brandsSet.add(selectedProduct.brand);
            if (Array.isArray(selectedProduct.brands)) {
                selectedProduct.brands.forEach(b => { if (b && b.brand) brandsSet.add(b.brand); });
            }
        }

        // Check stockRecords for matching product
        if (stockRecords && Array.isArray(stockRecords)) {
            const pNameLower = (selectedProductName || selectedProduct?.name || '').toLowerCase().trim();
            stockRecords.forEach(r => {
                const rProdName = (r.productName || r.product || '').trim().toLowerCase();
                if (!pNameLower || rProdName === pNameLower) {
                    if (r.brand) brandsSet.add(r.brand);
                    if (Array.isArray(r.entries)) r.entries.forEach(e => { if (e && e.brand) brandsSet.add(e.brand); });
                    if (Array.isArray(r.brandEntries)) r.brandEntries.forEach(e => { if (e && e.brand) brandsSet.add(e.brand); });
                }
            });
        }

        // Check lcRecords for matching product or LC
        if (lcRecords && Array.isArray(lcRecords)) {
            const pNameLower = (selectedProductName || selectedProduct?.name || '').toLowerCase().trim();
            const cleanLc = (selectedLcNo || '').toLowerCase().trim();
            lcRecords.forEach(lc => {
                const curLcNo = (lc.lcNo || lc.lcNumber || '').toString().trim().toLowerCase();
                const lcMatches = cleanLc && (curLcNo === cleanLc || isLcMatch(curLcNo, cleanLc));
                const lcProds = getLcProductNames(lc).map(p => p.toLowerCase().trim());
                const prodMatches = pNameLower && lcProds.some(p => p === pNameLower || resolveProductName(p).toLowerCase().trim() === pNameLower);

                if ((!pNameLower && lcMatches) || (cleanLc && lcMatches) || prodMatches) {
                    if (lc.brand) brandsSet.add(lc.brand);
                    if (Array.isArray(lc.productsList)) {
                        lc.productsList.forEach(p => {
                            if (p && p.brand) brandsSet.add(p.brand);
                        });
                    }
                    if (Array.isArray(lc.products)) {
                        lc.products.forEach(p => {
                            if (p && p.brand) brandsSet.add(p.brand);
                        });
                    }
                }
            });
        }

        // Fallback: if no product selected or set is empty, collect all brands from products list
        if (brandsSet.size === 0 && (!selectedProductName && !selectedProductId)) {
            (products || []).forEach(p => {
                if (p.brand) brandsSet.add(p.brand);
                if (Array.isArray(p.brands)) {
                    p.brands.forEach(b => { if (b && b.brand) brandsSet.add(b.brand); });
                }
            });
        }

        const query = (brandSearch || '').toLowerCase();
        return Array.from(brandsSet)
            .filter(Boolean)
            .filter(b => (b || '').toLowerCase().includes(query))
            .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    };

    const getBrandsForSelectedProduct = () => {
        const pName = saleFilters.productName;
        if (!pName) return [];
        const pNameLower = pName.toLowerCase().trim();
        const brandsSet = new Set();

        const selectedProduct = (products || []).find(p =>
            (p.name || '').toLowerCase().trim() === pNameLower ||
            (p.ipName || '').toLowerCase().trim() === pNameLower ||
            p._id === pName
        );
        if (selectedProduct) {
            if (selectedProduct.brand) brandsSet.add(selectedProduct.brand);
            if (Array.isArray(selectedProduct.brands)) {
                selectedProduct.brands.forEach(b => { if (b && b.brand) brandsSet.add(b.brand); });
            }
        }

        if (stockRecords && Array.isArray(stockRecords)) {
            stockRecords.forEach(r => {
                const rProdName = (r.productName || r.product || '').trim().toLowerCase();
                if (rProdName === pNameLower) {
                    if (r.brand) brandsSet.add(r.brand);
                    if (Array.isArray(r.entries)) r.entries.forEach(e => { if (e && e.brand) brandsSet.add(e.brand); });
                    if (Array.isArray(r.brandEntries)) r.brandEntries.forEach(e => { if (e && e.brand) brandsSet.add(e.brand); });
                }
            });
        }

        if (allSalesRecords && Array.isArray(allSalesRecords)) {
            allSalesRecords.forEach(s => {
                (s.items || []).forEach(item => {
                    if ((item.productName || '').trim().toLowerCase() === pNameLower) {
                        (item.brandEntries || []).forEach(b => {
                            if (b && (b.brand || b.brandName)) brandsSet.add(b.brand || b.brandName);
                        });
                    }
                });
            });
        }

        return Array.from(brandsSet).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    };

    const getFilteredWarehouses = () => {
        const query = (warehouseSearch || '').toLowerCase().trim();
        const seen = new Set();
        const uniqueWarehouses = [];

        (warehouses || []).forEach(w => {
            const name = (w?.whName || w?.name || '').trim();
            if (name && !seen.has(name.toLowerCase())) {
                seen.add(name.toLowerCase());
                uniqueWarehouses.push({
                    _id: w._id || name,
                    whName: name,
                    name: name
                });
            }
        });

        if (uniqueWarehouses.length === 0) {
            ['HILI', 'DINAJPUR', 'CHATTOGRAM', 'DHAKA'].forEach(name => {
                if (!seen.has(name.toLowerCase())) {
                    seen.add(name.toLowerCase());
                    uniqueWarehouses.push({ _id: name, whName: name, name: name });
                }
            });
        }

        return uniqueWarehouses.filter(w =>
            (w.whName || '').toLowerCase().includes(query)
        );
    };

    const handleLcSelect = (lc, overrideItemIdx, overrideEntryIdx) => {
        const itemIdx = (overrideItemIdx !== undefined && overrideItemIdx !== null) ? overrideItemIdx : activeItemIndex;
        const entryIdx = (overrideEntryIdx !== undefined && overrideEntryIdx !== null) ? overrideEntryIdx : activeEntryIndex;
        const selectedLcNo = lc?.lcNo || (typeof lc === 'string' ? lc : '');

        if (saleType === 'Border') {
            if (!lc) {
                setFormData(prev => ({
                    ...prev,
                    lcNo: ''
                }));
                setLcSearch('');
            } else {
                const lcProducts = getProductsForLc(selectedLcNo);
                if (lc.productName && !lcProducts.some(p => p.name === lc.productName)) {
                    const resolved = resolveProductName(lc.productName);
                    const matched = products.find(p => p.name === resolved || p.name === lc.productName);
                    if (matched) lcProducts.push(matched);
                    else lcProducts.push({ _id: `raw-${lc.productName}`, name: lc.productName });
                }
                if (Array.isArray(lc.productsList)) {
                    lc.productsList.forEach(p => {
                        const pName = p.productName || p.product;
                        if (pName && !lcProducts.some(lp => lp.name === pName)) {
                            const resolved = resolveProductName(pName);
                            const matched = products.find(m => m.name === resolved || m.name === pName);
                            if (matched) lcProducts.push(matched);
                            else lcProducts.push({ _id: `raw-${pName}`, name: pName });
                        }
                    });
                }

                setFormData(prev => {
                    const newData = {
                        ...prev,
                        lcNo: selectedLcNo
                    };

                    // Auto-fill associated fields if they are empty
                    if (!newData.importer && lc.importerName) newData.importer = lc.importerName;
                    if (!newData.exporter && lc.exporterName) newData.exporter = lc.exporterName;
                    if (!newData.port && lc.port) newData.port = lc.port;

                    // Auto-select product if there is ONLY 1 product for this LC No
                    if (lcProducts.length === 1 && newData.items && newData.items.length > 0) {
                        const singleProd = lcProducts[0];
                        const newItems = [...newData.items];
                        newItems[0] = {
                            ...newItems[0],
                            productId: singleProd._id,
                            productName: singleProd.name,
                            brand: '',
                            brandEntries: (newItems[0].brandEntries || [{}]).map(be => ({
                                ...be,
                                lcNo: selectedLcNo
                            }))
                        };
                        newData.items = newItems;
                    }

                    return newData;
                });
                setLcSearch('');
            }
        } else {
            // General sale (brand-wise LC)
            if (itemIdx === null || entryIdx === null) return;

            const lcProducts = getProductsForLc(selectedLcNo);

            setFormData(prev => {
                const newItems = [...prev.items];
                const item = { ...newItems[itemIdx] };
                const newBrandEntries = [...item.brandEntries];
                const entry = { ...newBrandEntries[entryIdx] };

                if (!lc) {
                    entry.lcNo = '';
                } else {
                    entry.lcNo = selectedLcNo;
                    // Only auto-fill brand if brand is not already selected by the user
                    if (lc.brand && !entry.brand && !entry.brandName) {
                        entry.brand = lc.brand;
                        entry.brandName = lc.brand;
                        const selectedProduct = products.find(p => p._id === item.productId || (p.name || '').toLowerCase().trim() === (item.productName || '').toLowerCase().trim());
                        const selectedBrandObj = selectedProduct?.brands?.find(b => b.brand === lc.brand);
                        entry.bagSize = selectedBrandObj?.packetSize || selectedProduct?.packetSize || '';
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

                newBrandEntries[entryIdx] = entry;
                item.brandEntries = newBrandEntries;

                // Auto-select product if there is ONLY 1 product for this LC and item doesn't have a product selected yet
                if (lc && lcProducts.length === 1 && !item.productId) {
                    const singleProd = lcProducts[0];
                    item.productId = singleProd._id;
                    item.productName = singleProd.name;
                }

                newItems[itemIdx] = item;

                const newData = {
                    ...prev,
                    items: newItems
                };

                if (lc && !lc.isAdvance) {
                    if (!newData.importer && lc.importerName) newData.importer = lc.importerName;
                    if (!newData.exporter && lc.exporterName) newData.exporter = lc.exporterName;
                    if (!newData.port && lc.port) newData.port = lc.port;
                }

                return newData;
            });
            setLcSearch('');
        }
        setActiveDropdown(null);
    };

    const handleProductSelect = (product) => {
        if (activeItemIndex === null) return;
        setFormData(prev => {
            const newItems = [...prev.items];
            newItems[activeItemIndex] = {
                ...newItems[activeItemIndex],
                productId: product._id,
                productName: product.name,
                brand: '', // Clear item-level brand
                brandEntries: [{ // Reset brand entries for new product
                    lcNo: '',
                    brand: '',
                    brandName: '',
                    inhouseQty: '',
                    warehouseId: '',
                    warehouseName: '',
                    warehouseQty: '',
                    quantity: '',
                    bag: '',
                    bagSize: '',
                    truck: '',
                    unitPrice: '',
                    totalAmount: ''
                }]
            };
            return { ...prev, items: newItems };
        });
        setProductSearch('');
        setActiveDropdown(null);
    };

    const handleBrandSelect = (brand) => {
        if (activeItemIndex === null || activeEntryIndex === null) return;

        // polymorphic: can be a string (from dropdown) or an object (from reset button)
        const brandNameStr = typeof brand === 'string' ? brand : (brand?.brandName || '');

        setFormData(prev => {
            const newItems = [...prev.items];
            const item = { ...newItems[activeItemIndex] };
            const brandEntries = [...item.brandEntries];

            // Link packet size for bag calculations
            const selectedProduct = products.find(p => p._id === item.productId || (p.name || '').toLowerCase().trim() === (item.productName || '').toLowerCase().trim());
            const selectedBrandObj = selectedProduct?.brands?.find(b => b.brand === brandNameStr);
            const packetSize = selectedBrandObj?.packetSize || selectedProduct?.packetSize || '';

            const stockInfo = getStockForEntry(item.productName, brandNameStr, brandEntries[activeEntryIndex]?.lcNo, brandEntries[activeEntryIndex]?.warehouseName, item.uom === 'BAG');

            brandEntries[activeEntryIndex] = {
                ...brandEntries[activeEntryIndex],
                brand: brandNameStr,
                brandName: brandNameStr, // Ensure both are set for UI/Stock calculation
                bagSize: packetSize,
                inhouseQty: stockInfo.inhouseQty,
                warehouseQty: stockInfo.warehouseQty
            };
            item.brandEntries = groupBrandEntries(brandEntries);
            newItems[activeItemIndex] = item;
            return { ...prev, items: newItems };
        });
        setBrandSearch('');
        setActiveDropdown(null);
    };

    const handleWarehouseSelect = (warehouse) => {
        if (activeItemIndex === null || activeEntryIndex === null) return;
        const whName = typeof warehouse === 'string' ? warehouse : (warehouse?.whName || warehouse?.name || '');
        const whId = typeof warehouse === 'object' ? (warehouse?._id || '') : '';
        setFormData(prev => {
            const newItems = [...prev.items];
            const item = { ...newItems[activeItemIndex] };
            const brandEntries = [...item.brandEntries];
            const stockInfo = getStockForEntry(item.productName, brandEntries[activeEntryIndex]?.brand || brandEntries[activeEntryIndex]?.brandName, brandEntries[activeEntryIndex]?.lcNo, whName, item.uom === 'BAG');
            brandEntries[activeEntryIndex] = {
                ...brandEntries[activeEntryIndex],
                warehouseId: whId,
                warehouseName: whName,
                inhouseQty: stockInfo.inhouseQty,
                warehouseQty: stockInfo.warehouseQty
            };
            item.brandEntries = groupBrandEntries(brandEntries);
            newItems[activeItemIndex] = item;
            return { ...prev, items: newItems };
        });
        setWarehouseSearch('');
        setActiveDropdown(null);
    };

    const handleIndCnfSelect = (cnfName) => {
        const value = typeof cnfName === 'object' ? (cnfName.name || '') : (cnfName || '');
        setFormData(prev => ({ ...prev, indianCnF: value }));
        setIndCnfSearch('');
        setActiveDropdown(null);
    };

    const handleBdCnfSelect = (cnfName) => {
        const value = typeof cnfName === 'object' ? (cnfName.name || '') : (cnfName || '');
        setFormData(prev => ({ ...prev, bdCnf: value }));
        setBdCnfSearch('');
        setActiveDropdown(null);
    };

    const handleCompanyNameSelect = (customer) => {
        if (!customer) {
            setFormData(prev => ({
                ...prev,
                customerId: '',
                companyName: '',
                customerName: '',
                contact: '',
                address: ''
            }));
            setCompanyNameSearch('');
        } else {
            const comp = typeof customer === 'object' ? (customer.companyName || customer.customerName || '') : customer;
            const custName = typeof customer === 'object' ? (customer.customerName || customer.companyName || '') : customer;
            const custId = typeof customer === 'object' ? (customer._id || '') : '';
            const phone = typeof customer === 'object' ? (customer.phone || customer.contact || '') : '';
            const addr = typeof customer === 'object' ? (customer.address || '') : '';

            setFormData(prev => ({
                ...prev,
                customerId: custId,
                companyName: comp,
                customerName: custName,
                contact: phone,
                address: addr
            }));
            setCompanyNameSearch(comp);
        }
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleImporterSelect = (importer) => {
        const value = typeof importer === 'object' ? (importer.name || '') : (importer || '');
        setFormData(prev => ({ ...prev, importer: value }));
        setImporterSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleExporterSelect = (exporter) => {
        const value = typeof exporter === 'object' ? (exporter.name || '') : (exporter || '');
        setFormData(prev => ({ ...prev, exporter: value }));
        setExporterSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handlePortSelect = (port) => {
        const value = typeof port === 'object' ? (port.name || '') : (port || '');
        setFormData(prev => ({ ...prev, port: value }));
        setPortSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleDropdownKeyDown = (e, type, filteredOptions, onSelect) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedIndex(prev => Math.min(prev + 1, filteredOptions.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (highlightedIndex >= 0 && filteredOptions && filteredOptions[highlightedIndex]) {
                onSelect(filteredOptions[highlightedIndex]);
            } else if (filteredOptions && filteredOptions.length > 0) {
                onSelect(filteredOptions[0]);
            } else {
                setActiveDropdown(null);
            }
        } else if (e.key === 'Escape') {
            setActiveDropdown(null);
        }
    };

    const handleOpenOrderDetails = async (orderNo, currentSale = null) => {
        if (!orderNo || orderNo === '-') return;
        const target = orderNo.trim().toUpperCase();

        // 1. Look in allSalesRecords for matching Order record
        let orderRecord = allSalesRecords.find(s => {
            const inv = (s.invoiceNo || '').trim().toUpperCase();
            const ord = (s.orderNo || '').trim().toUpperCase();
            return (inv === target || ord === target) && (s.saleType === 'Order' || inv.startsWith('ORD') || s.isOrderEntry);
        });

        // 2. Look for any record where invoiceNo matches target
        if (!orderRecord) {
            orderRecord = allSalesRecords.find(s => (s.invoiceNo || '').trim().toUpperCase() === target);
        }

        if (orderRecord) {
            const targetOrd = (orderRecord.invoiceNo || orderRecord.orderNo || orderNo).trim().toUpperCase();
            const linkedDelivery = (currentSale && (currentSale.acceptedBy || currentSale.acceptedByName))
                ? currentSale
                : allSalesRecords.find(s => {
                    const ord = (s.orderNo || '').trim().toUpperCase();
                    const inv = (s.invoiceNo || '').trim().toUpperCase();
                    return ord === targetOrd && inv !== targetOrd && (s.acceptedBy || s.acceptedByName);
                });

            const resolvedRecord = {
                ...orderRecord,
                acceptedBy: orderRecord.acceptedBy || linkedDelivery?.acceptedBy || linkedDelivery?.acceptedByName || '',
                acceptedByName: orderRecord.acceptedByName || linkedDelivery?.acceptedByName || linkedDelivery?.acceptedBy || '',
                acceptedByUsername: orderRecord.acceptedByUsername || linkedDelivery?.acceptedByUsername || ''
            };
            setViewData(resolvedRecord);
            return;
        }

        // 3. Fallback: try fetching fresh sales from API if not yet in memory
        try {
            const res = await axios.get(`${API_BASE_URL}/api/sales`);
            const freshList = Array.isArray(res.data) ? res.data : (res.data?.data || []);
            const found = freshList.find(s => {
                const inv = (s.invoiceNo || '').trim().toUpperCase();
                const ord = (s.orderNo || '').trim().toUpperCase();
                return (inv === target || ord === target);
            });
            if (found) {
                const linkedDelivery = (currentSale && (currentSale.acceptedBy || currentSale.acceptedByName))
                    ? currentSale
                    : freshList.find(s => {
                        const ord = (s.orderNo || '').trim().toUpperCase();
                        const inv = (s.invoiceNo || '').trim().toUpperCase();
                        return ord === target && inv !== target && (s.acceptedBy || s.acceptedByName);
                    });
                setViewData({
                    ...found,
                    acceptedBy: found.acceptedBy || linkedDelivery?.acceptedBy || linkedDelivery?.acceptedByName || '',
                    acceptedByName: found.acceptedByName || linkedDelivery?.acceptedByName || linkedDelivery?.acceptedBy || '',
                    acceptedByUsername: found.acceptedByUsername || linkedDelivery?.acceptedByUsername || ''
                });
                return;
            }
        } catch (err) {
            console.error('Failed to fetch order details:', err);
        }

        // 4. Fallback using current sale info if order document is not found
        if (currentSale) {
            setViewData({
                saleType: 'Order',
                invoiceNo: orderNo,
                orderNo: orderNo,
                date: currentSale.date,
                companyName: currentSale.companyName,
                customerName: currentSale.customerName,
                items: currentSale.items,
                status: 'Confirmed',
                totalAmount: currentSale.totalAmount,
                paidAmount: currentSale.paidAmount,
                dueAmount: currentSale.dueAmount,
                acceptedBy: currentSale.acceptedBy || currentSale.acceptedByName || '',
                acceptedByName: currentSale.acceptedByName || currentSale.acceptedBy || '',
                acceptedByUsername: currentSale.acceptedByUsername || ''
            });
        }
    };

    const renderViewModal = () => {
        if (!viewData || typeof document === 'undefined' || !document.body) return null;
        const targetOrderNo = (viewData.invoiceNo || viewData.orderNo || '').trim().toUpperCase();
        const linkedDelivery = allSalesRecords.find(s => {
            const ord = (s.orderNo || '').trim().toUpperCase();
            const inv = (s.invoiceNo || '').trim().toUpperCase();
            return ord === targetOrderNo && inv !== targetOrderNo && (s.acceptedBy || s.acceptedByName);
        });
        const resolvedAcceptedBy = viewData.acceptedBy || viewData.acceptedByName || linkedDelivery?.acceptedBy || linkedDelivery?.acceptedByName || viewData.approvedByName || viewData.approvedBy;
        const resolvedAcceptedByUsername = viewData.acceptedByUsername || linkedDelivery?.acceptedByUsername || viewData.approvedByUsername;

        return createPortal(
            <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4">
                <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setViewData(null)}></div>
                <div className="relative bg-white border border-gray-100 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden animate-in zoom-in duration-300 z-10 flex flex-col max-h-[92vh] md:max-h-[85vh]">
                    <div className="flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4 border-b border-gray-50 bg-white shrink-0">
                        <div className="flex items-center gap-3 sm:gap-4">
                            <div className="p-2 sm:p-2.5 bg-blue-50 text-blue-600 rounded-xl border border-blue-100">
                                <ReceiptIcon className="w-5 h-5 sm:w-6 sm:h-6" />
                            </div>
                            <div>
                                <h3 className="text-base sm:text-xl font-bold text-gray-900 tracking-tight">
                                    {(viewData.saleType === 'Order' || (viewData.invoiceNo || '').startsWith('ORD')) ? 'Order Details' : 'Sale Invoice Details'}
                                </h3>
                                <p className="text-[11px] sm:text-xs text-gray-500 font-medium">{viewData.invoiceNo || viewData.orderNo || 'No Invoice Number'}</p>
                            </div>
                        </div>
                        <button onClick={() => setViewData(null)} className="p-1.5 sm:p-2 text-gray-400 hover:text-gray-600 rounded-xl border border-gray-100 hover:bg-gray-50 transition-all shadow-sm cursor-pointer">
                            <XIcon className="w-5 h-5" />
                        </button>
                    </div>

                    <div className="overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-6 bg-gray-50/30 flex-1">

                        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-6 p-4 sm:p-6 bg-white rounded-2xl border border-gray-100/50 shadow-sm">
                            <div className="space-y-1">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Transaction Date</span>
                                <div className="text-xs sm:text-sm font-bold text-gray-900 flex items-center gap-1.5 sm:gap-2">
                                    <div className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"></div>
                                    <span>{formatDate(viewData.date)}</span>
                                </div>
                            </div>
                            <div className="space-y-1">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Company Name</span>
                                <div className="text-xs sm:text-sm font-bold text-gray-900 break-words md:truncate" title={getSafeString(viewData.companyName)}>{getSafeString(viewData.companyName) || '-'}</div>
                            </div>
                            <div className="space-y-1">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Customer</span>
                                <div className="text-xs sm:text-sm font-bold text-gray-900 break-words">{getSafeString(viewData.customerName) || '-'}</div>
                            </div>
                            <div className="space-y-1">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Entry / Audit</span>
                                <div className="text-[11px] sm:text-xs space-y-0.5">
                                    <div className="font-bold text-gray-900"><span className="text-gray-500 font-normal">Entry:</span> {getDisplayName(viewData.requestedByUsername || viewData.createdByUsername, viewData.requestedBy || viewData.createdByName || 'N/A')}</div>
                                    {resolvedAcceptedBy && (
                                        <div className="text-emerald-600 font-semibold"><span className="text-emerald-500 font-normal">Accepted:</span> ✓ {getDisplayName(resolvedAcceptedByUsername, resolvedAcceptedBy)}</div>
                                    )}
                                    {(viewData.editedByName || viewData.editedBy || viewData.editRequestedBy) && (
                                        <div className="text-amber-600 font-medium"><span className="text-amber-500 font-normal">Edited:</span> ✎ {getDisplayName(viewData.editedByUsername || viewData.editRequestedByUsername, viewData.editedByName || viewData.editedBy || viewData.editRequestedBy)}</div>
                                    )}
                                    {(viewData.editApprovedByName || viewData.editApprovedBy) && !viewData.isEdited && (
                                        <div className="text-purple-600 font-medium"><span className="text-purple-500 font-normal">Edit Approved:</span> ✓✎ {getDisplayName(viewData.editApprovedByUsername, viewData.editApprovedByName || viewData.editApprovedBy)}</div>
                                    )}
                                </div>
                            </div>
                            <div className="space-y-1 col-span-2 lg:col-span-1">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Status / Payment</span>
                                <div className="flex flex-row lg:flex-col gap-1.5 flex-wrap">
                                    <div className={`px-2 py-0.5 w-fit rounded text-[10px] font-bold uppercase tracking-wider ${viewData.status === 'Requested' ? 'bg-amber-50 text-amber-600 border border-amber-100' :
                                        viewData.status === 'Rejected' ? 'bg-red-50 text-red-600 border border-red-100' :
                                            'bg-emerald-50 text-emerald-600 border border-emerald-100'
                                        }`}>
                                        {viewData.status || 'Completed'}
                                    </div>
                                    <div className={`px-2 py-0.5 w-fit rounded text-[10px] font-bold inline-flex items-center gap-1 ${parseFloat(viewData.dueAmount) > 0 ? 'bg-amber-50 text-amber-600 border border-amber-100/50' : 'bg-emerald-50 text-emerald-600 border border-emerald-100/50'}`}>
                                        <div className={`w-1 h-1 rounded-full ${parseFloat(viewData.dueAmount) > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}></div>
                                        {parseFloat(viewData.dueAmount) > 0 ? 'Partial Pay' : 'Paid in Full'}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Desktop Products Table - Unchanged */}
                        <div className="hidden md:block bg-white rounded-2xl border border-gray-100/50 overflow-hidden shadow-sm">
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
                                    {viewData.items?.map((product, pIdx) => {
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
                                                            <span className="text-[13px] font-bold text-blue-800">{resolveProductName(product.productName)}</span>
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
                                                            <div className="text-[14px] font-black text-blue-900 group-hover:scale-[1.02] transition-transform origin-right">৳{parseFloat(entry.totalAmount || entry.amount || 0).toLocaleString('en-IN')}</div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </React.Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Products Breakdown */}
                        <div className="block md:hidden space-y-3">
                            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider px-1">
                                Products ({viewData.items?.length || 0})
                            </div>
                            {viewData.items?.map((product, pIdx) => {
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
                                    <div key={pIdx} className="bg-white rounded-2xl border border-gray-100 p-3.5 shadow-xs space-y-2.5">
                                        <div className="flex items-center gap-2 pb-2 border-b border-gray-100">
                                            <div className="w-1.5 h-3.5 bg-blue-600 rounded-sm shrink-0"></div>
                                            <span className="text-xs font-bold text-blue-900 truncate">
                                                {resolveProductName(product.productName)}
                                            </span>
                                        </div>
                                        <div className="space-y-2">
                                            {entries.map((entry, eIdx) => (
                                                <div key={eIdx} className="bg-gray-50/70 rounded-xl p-2.5 border border-gray-100 text-xs space-y-2">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="font-bold text-gray-800 text-xs truncate">
                                                            {entry.brand || entry.brandName || '-'}
                                                        </div>
                                                        {(entry.warehouseName && entry.warehouseName !== '-') && (
                                                            <div className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100 flex items-center gap-1 shrink-0">
                                                                <div className="w-1 h-1 rounded-full bg-blue-500"></div>
                                                                {entry.warehouseName}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-gray-100">
                                                        <div>
                                                            <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block">Qty / Bag</span>
                                                            <span className="font-bold text-gray-900 text-xs">
                                                                {product.uom === 'BAG'
                                                                    ? `${parseFloat(entry.bag || entry.packet || 0).toLocaleString('en-US')} Bag`
                                                                    : `${parseFloat(entry.quantity || 0).toLocaleString('en-US')} kg`}
                                                            </span>
                                                        </div>
                                                        <div className="text-center">
                                                            <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block">Unit Price</span>
                                                            <span className="font-semibold text-gray-600 text-xs">
                                                                ৳{parseFloat(entry.unitPrice || entry.rate || 0).toLocaleString('en-IN')}
                                                            </span>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block">Subtotal</span>
                                                            <span className="font-black text-blue-700 text-xs">
                                                                ৳{parseFloat(entry.totalAmount || entry.amount || 0).toLocaleString('en-IN')}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Summary Cards */}
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-4 pt-1 md:pt-2">
                            <div className="p-3.5 sm:p-5 bg-orange-50/30 rounded-2xl border border-orange-100/50 group hover:bg-orange-50/50 transition-colors">
                                <div className="text-[9px] font-black text-orange-400 uppercase tracking-widest mb-1 sm:mb-1.5">Total Discount</div>
                                <div className="text-base sm:text-xl font-black text-orange-600 group-hover:scale-[1.02] transition-transform origin-left">৳{parseFloat(viewData.discount || 0).toLocaleString('en-IN')}</div>
                            </div>
                            <div className="p-3.5 sm:p-5 bg-emerald-50/30 rounded-2xl border border-emerald-100/50 group hover:bg-emerald-50/50 transition-colors">
                                <div className="text-[9px] font-black text-emerald-400 uppercase tracking-widest mb-1 sm:mb-1.5">Truck Fare</div>
                                <div className="text-base sm:text-xl font-black text-emerald-500 group-hover:scale-[1.02] transition-transform origin-left">৳{parseFloat(viewData.paidAmount || 0).toLocaleString('en-IN')}</div>
                            </div>
                            <div className="col-span-2 md:col-span-1 p-3.5 sm:p-5 bg-[#1a368b] rounded-2xl border border-blue-900 shadow-xl shadow-blue-500/10 group overflow-hidden relative">
                                <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/20 rounded-full -mr-16 -mt-16 blur-3xl"></div>
                                <div className="text-[9px] font-black text-blue-200 uppercase tracking-widest mb-1 sm:mb-1.5 relative z-10">Grand Total Invoice</div>
                                <div className="text-lg sm:text-2xl font-black text-white relative z-10 group-hover:scale-[1.02] transition-transform origin-left tracking-tight">৳{parseFloat(viewData.totalAmount || 0).toLocaleString('en-IN')}</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>,
            document.body
        );
    };

    const requestedCount = useMemo(() => {
        return sales.filter(s => (s.status || '').toLowerCase().includes('requested')).length;
    }, [sales]);

    const editRequestedCount = useMemo(() => {
        return sales.filter(s => s.isEdited === true && (s.status || '').toLowerCase() !== 'requested').length;
    }, [sales]);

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

    // Apply search + advanced filters (Memoized for high performance)
    const displayedSales = useMemo(() => sales.filter(sale => {
        const isSearching = Boolean(deferredSearch && deferredSearch.trim());
        const statusLower = (sale.status || '').toLowerCase();
        if (statusLower === 'rejected') return false;

        const isReq = statusLower === 'requested';
        const isEditReq = sale.isEdited === true && !isReq;

        if (isRequestedOnly) {
            if (!isReq) return false;
        } else if (isEditRequestedOnly) {
            if (!isEditReq) return false;
        } else {
            if (isReq || isEditReq) return false;
        }

        // Text search
        if (isSearching) {
            const q = deferredSearch.toLowerCase().trim();

            if (saleType === 'Border') {
                // Gather searchable flat-text fields
                const date = (sale.date || '').toLowerCase();
                const lcNo = (sale.lcNo || sale.lcNumber || sale.lc_no || sale.lcNoClean || '').toLowerCase();
                const invNo = (sale.invoiceNo || sale.orderNo || sale.challanNo || '').toLowerCase();
                const importer = (sale.importer || '').toLowerCase();
                const port = (sale.port || '').toLowerCase();
                const indCnf = (sale.indianCnF || '').toLowerCase();
                const bdCnf = (sale.bdCnf || '').toLowerCase();
                const party = (sale.companyName || sale.customerName || '').toLowerCase();
                const truck = String(sale.truck || '').toLowerCase();
                const total = String(sale.totalAmount || '').toLowerCase();

                // Search inside product names, LC numbers, and quantities across items
                const itemsMatch = (sale.items || []).some(item => {
                    const pName = (item.productName || item.product || '').toLowerCase();
                    const resolvedPName = (resolveProductName(item.productName || item.product || '')).toLowerCase();
                    const itemLcNo = (item.lcNo || item.lcNumber || item.lc_no || '').toLowerCase();
                    const brandLcMatch = (item.brandEntries || []).some(e =>
                        (e.lcNo || e.lcNumber || e.lc_no || '').toLowerCase().includes(q) ||
                        (e.brand || e.brandName || '').toLowerCase().includes(q) ||
                        String(e.quantity || '').includes(q) || String(e.truck || '').includes(q) ||
                        String(e.unitPrice || '').includes(q) || String(e.totalAmount || '').includes(q)
                    );
                    return pName.includes(q) || resolvedPName.includes(q) || itemLcNo.includes(q) || (item.brand || '').toLowerCase().includes(q) || brandLcMatch;
                });

                const matches = date.includes(q) || lcNo.includes(q) || invNo.includes(q) || importer.includes(q) ||
                    port.includes(q) || indCnf.includes(q) || bdCnf.includes(q) ||
                    party.includes(q) || truck.includes(q) || total.includes(q) || itemsMatch;

                if (!matches) return false;
            } else {
                const inv = (sale.invoiceNo || sale.orderNo || '').toLowerCase();
                const lcNo = (sale.lcNo || '').toLowerCase();
                const challan = (sale.challanNo || '').toLowerCase();
                const truck = (sale.truckNo || sale.truck || '').toLowerCase();
                const cname = (sale.companyName || sale.customerName || '').toLowerCase();
                const remarks = (sale.remarks || '').toLowerCase();
                const entry = (sale.entryByName || sale.entryBy || sale.requestedBy || sale.createdBy || sale.createdByName || sale.userName || sale.user || '').toLowerCase();
                const entryFirst = (getEntryByFirstName(sale) || '').toLowerCase();
                const approved = (sale.approvedByName || sale.approvedBy || sale.acceptedByName || sale.acceptedBy || '').toLowerCase();
                const approvedFirst = (getFirstNameFromIdentifier(sale.acceptedBy || sale.approvedByName || sale.approvedBy) || '').toLowerCase();

                const itemsMatch = (sale.items || []).some(item => {
                    const pName = (item.productName || item.product || '').toLowerCase();
                    const resolvedPName = (resolveProductName(item.productName || item.product || '')).toLowerCase();
                    const itemBrand = (item.brand || item.brandName || '').toLowerCase();
                    const itemLc = (item.lcNo || '').toLowerCase();
                    const brandEntriesMatch = (item.brandEntries || []).some(e =>
                        (e.lcNo || '').toLowerCase().includes(q) ||
                        (e.brand || e.brandName || '').toLowerCase().includes(q) ||
                        (e.warehouseName || e.whName || '').toLowerCase().includes(q) ||
                        String(e.quantity || '').includes(q) || String(e.unitPrice || '').includes(q) || String(e.totalAmount || '').includes(q)
                    );
                    return pName.includes(q) || resolvedPName.includes(q) || itemBrand.includes(q) || itemLc.includes(q) || brandEntriesMatch;
                });
                if (!inv.includes(q) && !lcNo.includes(q) && !challan.includes(q) && !truck.includes(q) && !cname.includes(q) && !remarks.includes(q) && !entry.includes(q) && !entryFirst.includes(q) && !approved.includes(q) && !approvedFirst.includes(q) && !itemsMatch) return false;
            }
        }

        // Date range (bypassed when searching)
        if (!isSearching) {
            if (saleFilters.startDate && sale.date) {
                if (sale.date < saleFilters.startDate) return false;
            }
            if (saleFilters.endDate && sale.date) {
                if (sale.date > saleFilters.endDate) return false;
            }
            // Quick range filtering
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
            }
        }
        // LC No (multi-select)
        const selectedLcs = normalizeLcFilterValues(saleFilters.lcNo);
        if (selectedLcs.length > 0) {
            const saleLcSet = new Set();
            if (sale.lcNo) saleLcSet.add(String(sale.lcNo).trim().toLowerCase());
            (sale.items || []).forEach(item => {
                if (item.lcNo) saleLcSet.add(String(item.lcNo).trim().toLowerCase());
                (item.brandEntries || []).forEach(be => {
                    if (be.lcNo) saleLcSet.add(String(be.lcNo).trim().toLowerCase());
                });
            });
            const hasMatchingLc = selectedLcs.some(target => {
                const tLow = target.toLowerCase();
                for (const sLc of saleLcSet) {
                    if (sLc === tLow || sLc.includes(tLow)) return true;
                }
                return false;
            });
            if (!hasMatchingLc) return false;
        }
        // Company
        if (saleFilters.companyName) {
            const c = (sale.companyName || sale.customerName || '').toLowerCase();
            if (!c.includes(saleFilters.companyName.toLowerCase())) return false;
        }
        // Port
        if (saleFilters.port) {
            const p = (sale.port || '').toLowerCase();
            if (!p.includes(saleFilters.port.toLowerCase())) return false;
        }
        // Product
        if (saleFilters.productName) {
            const hasProduct = (sale.items || []).some(item => {
                const rawName = (item.productName || item.product || '').toLowerCase();
                const resName = resolveProductName(item.productName || item.product || '').toLowerCase();
                return rawName.includes(saleFilters.productName.toLowerCase()) || resName.includes(saleFilters.productName.toLowerCase());
            });
            if (!hasProduct) return false;
        }
        // Brand filter
        if (saleFilters.brand) {
            const hasBrand = (sale.items || []).some(item => {
                const legacyBrandMatch = (item.brand || '').toLowerCase().includes(saleFilters.brand.toLowerCase());
                const brandEntriesMatch = (item.brandEntries || []).some(be =>
                    (be.brand || be.brandName || '').toLowerCase().includes(saleFilters.brand.toLowerCase())
                );
                return legacyBrandMatch || brandEntriesMatch;
            });
            if (!hasBrand) return false;
        }
        // IND C&F
        if (saleFilters.indCnf) {
            const ic = (sale.indianCnF || '').toLowerCase();
            if (!ic.includes(saleFilters.indCnf.toLowerCase())) return false;
        }
        // BD C&F
        if (saleFilters.bdCnf) {
            const bc = (sale.bdCnf || '').toLowerCase();
            if (!bc.includes(saleFilters.bdCnf.toLowerCase())) return false;
        }
        return true;
    }), [sales, isRequestedOnly, isEditRequestedOnly, deferredSearch, saleType, saleFilters, resolveProductName]);

    const stats = useMemo(() => ({
        totalSales: displayedSales.reduce((sum, s) => {
            const stored = parseFloat(s.totalAmount) || 0;
            if (stored > 0) return sum + stored;
            const calculated = (s.items || []).reduce((iSum, it) => {
                const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                return iSum + (qty * parseFloat(it.unitPrice || 0));
            }, 0);
            return sum + calculated;
        }, 0),
        totalDiscount: displayedSales.reduce((sum, s) => sum + (parseFloat(s.discount) || 0), 0),
        totalPaid: displayedSales.reduce((sum, s) => sum + (parseFloat(s.paidAmount) || 0), 0),
        totalDue: displayedSales.reduce((sum, s) => {
            const storedDue = parseFloat(s.dueAmount) || 0;
            const storedTotal = parseFloat(s.totalAmount) || 0;
            if (storedDue > 0 || storedTotal > 0) return sum + storedDue;
            const calculatedTotal = (s.items || []).reduce((iSum, it) => {
                const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                return iSum + (qty * parseFloat(it.unitPrice || 0));
            }, 0);
            const dueVal = Math.max(0, calculatedTotal - parseFloat(s.discount || 0) - parseFloat(s.paidAmount || 0));
            return sum + dueVal;
        }, 0),
        totalTrucks: saleType === 'Border' ? displayedSales.reduce((sum, sale) => {
            const items = sale.items || [];
            const truckTotal = items.reduce((iSum, item) => {
                const brandEntries = item.brandEntries || [];
                return iSum + brandEntries.reduce((bSum, entry) => bSum + (parseFloat(entry.truck) || 0), 0);
            }, 0);
            return sum + (items.length > 0 ? truckTotal : (parseFloat(sale.truck) || 0));
        }, 0) : 0
    }), [displayedSales, saleType]);

    // High performance memoized filtered & sorted data
    const sortedFilteredData = useMemo(() => {
        let result = [];
        const trimmedQuery = (deferredSearch || '').toLowerCase().trim();
        if (!trimmedQuery) {
            result = displayedSales;
        } else {
            const searchTokens = trimmedQuery.split(/\s+/).filter(Boolean);
            result = displayedSales.filter(s => {
                if (saleType === 'Border') {
                    const date = (s.date || '').toLowerCase();
                    const lcNo = (s.lcNo || s.lcNumber || s.lc_no || s.lcNoClean || '').toLowerCase();
                    const invNo = (s.invoiceNo || s.orderNo || s.challanNo || '').toLowerCase();
                    const importer = (s.importer || '').toLowerCase();
                    const port = (s.port || '').toLowerCase();
                    const indCnf = (s.indianCnF || '').toLowerCase();
                    const bdCnf = (s.bdCnf || '').toLowerCase();
                    const party = (s.companyName || s.customerName || '').toLowerCase();
                    const truck = String(s.truck || '').toLowerCase();
                    const total = String(s.totalAmount || '').toLowerCase();

                    const itemsText = (s.items || []).map(item => {
                        const pName = item.productName || item.product || '';
                        const resolvedPName = resolveProductName(item.productName || item.product || '');
                        const itemLcNo = item.lcNo || item.lcNumber || item.lc_no || '';
                        const brandText = (item.brandEntries || []).map(e => `${e.lcNo || ''} ${e.quantity || ''} ${e.truck || ''} ${e.unitPrice || ''} ${e.totalAmount || ''}`).join(' ');
                        return `${pName} ${resolvedPName} ${itemLcNo} ${brandText}`;
                    }).join(' ').toLowerCase();

                    const combined = `${date} ${lcNo} ${invNo} ${importer} ${port} ${indCnf} ${bdCnf} ${party} ${truck} ${total} ${itemsText}`;
                    return searchTokens.every(tok => combined.includes(tok));
                }

                const basicText = [
                    s.invoiceNo,
                    s.lcNo,
                    s.customerName,
                    s.companyName,
                    s.productName,
                    resolveProductName(s.productName),
                    s.brand,
                    s.remarks,
                    s.requestedBy,
                    s.createdByName,
                    s.createdBy,
                    s.entryBy,
                    s.entryByName,
                    getEntryByFirstName(s),
                    s.acceptedBy,
                    s.approvedByName,
                    getFirstNameFromIdentifier(s.acceptedBy || s.approvedByName || s.approvedBy)
                ].filter(Boolean).join(' ').toLowerCase();

                const itemsText = (s.items && Array.isArray(s.items)) ? s.items.map(item => {
                    const pName = item.productName || item.product || '';
                    const resolvedPName = resolveProductName(item.productName || item.product || '');
                    const itemBrand = item.brand || item.brandName || '';
                    const itemLc = item.lcNo || '';
                    const brandEntriesText = (item.brandEntries || []).map(be => `${be.lcNo || ''} ${be.brand || be.brandName || ''} ${be.warehouseName || be.whName || ''}`).join(' ');
                    return `${pName} ${resolvedPName} ${itemBrand} ${itemLc} ${brandEntriesText}`;
                }).join(' ').toLowerCase() : '';

                const combined = `${basicText} ${itemsText}`;
                return searchTokens.every(tok => combined.includes(tok));
            });
        }

        // Apply Interactive Sort
        return [...result].sort((a, b) => {
            const key = sortConfig.key;
            let valA = a[key] || '';
            let valB = b[key] || '';

            if (key === 'date') {
                valA = new Date(valA);
                valB = new Date(valB);
            } else if (key === 'party') {
                valA = (a.companyName || a.customerName || '').toString().toLowerCase();
                valB = (b.companyName || b.customerName || '').toString().toLowerCase();
            } else if (key === 'warehouseName') {
                const getWhName = (sale) => {
                    if (sale.warehouseName) return sale.warehouseName;
                    if (sale.items && sale.items.length > 0) {
                        const item = sale.items[0];
                        if (item.brandEntries && item.brandEntries.length > 0) {
                            return item.brandEntries[0].warehouseName || '';
                        }
                        return item.warehouseName || '';
                    }
                    return '';
                };
                valA = getWhName(a).toString().toLowerCase();
                valB = getWhName(b).toString().toLowerCase();
            } else if (['totalAmount', 'discount', 'paidAmount', 'dueAmount'].includes(key)) {
                valA = parseFloat(valA) || 0;
                valB = parseFloat(valB) || 0;
            } else {
                valA = valA.toString().toLowerCase();
                valB = valB.toString().toLowerCase();
            }

            if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
            if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });
    }, [displayedSales, deferredSearch, sortConfig, saleType, resolveProductName]);

    const getFilteredData = useCallback(() => sortedFilteredData, [sortedFilteredData]);

    const paginatedSales = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return sortedFilteredData.slice(start, start + pageSize);
    }, [sortedFilteredData, currentPage, pageSize]);

    // Jump to the exact page & scroll visible highlighted entry into view
    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const matcher = (s) =>
            String(s._id) === cleanH ||
            (s.invoiceNo && String(s.invoiceNo).toLowerCase().trim() === cleanH);

        const targetPage = computePageForMatch(sortedFilteredData, matcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) {
                setCurrentPage(targetPage);
            }
        } else if (sales.some(matcher)) {
            // Item exists in full dataset but is hidden by search/date/column filters — clear filters
            if (searchQuery) setSearchQuery('');
            if (setSaleFilters && saleFilters) {
                const hasActiveFilter =
                    (saleFilters.quickRange && saleFilters.quickRange !== 'all') ||
                    saleFilters.startDate || saleFilters.endDate ||
                    saleFilters.companyName || saleFilters.invoiceNo ||
                    normalizeLcFilterValues(saleFilters.lcNo).length > 0 ||
                    saleFilters.port || saleFilters.productName ||
                    saleFilters.brand || saleFilters.indCnf || saleFilters.bdCnf;
                if (hasActiveFilter) {
                    setSaleFilters(prev => ({
                        ...prev,
                        quickRange: 'all',
                        startDate: '',
                        endDate: '',
                        companyName: '',
                        invoiceNo: '',
                        lcNo: [],
                        port: '',
                        productName: '',
                        brand: '',
                        indCnf: '',
                        bdCnf: ''
                    }));
                }
            }
        }

        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, sortedFilteredData, pageSize]);

    return (
        <div className="sale-management-container">
            <div className="sale-mgmt-header">
                <div className="w-full md:w-auto">
                    <h2 className="sale-mgmt-title">{saleType === 'Order' ? 'Order Management' : `${saleType} Sale Management`}</h2>
                </div>

                {!showForm && (
                    <div className="flex-1 w-full max-w-none md:max-w-md mx-auto flex flex-col items-center gap-2">
                        <div className="sale-mgmt-search-container group w-full relative">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input autoComplete="off"
                                type="text"
                                placeholder={saleType === 'Border' ? "Search invoice, customer, LC no, product, brand..." : "Search invoice, customer, product, brand, warehouse..."}
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="sale-mgmt-search-input"
                            />
                        </div>
                        <div className="flex items-center gap-2 overflow-visible">
                            {canViewSaleRequest && (
                                <button
                                    onClick={() => {
                                        setIsRequestedOnly(!isRequestedOnly);
                                        setIsEditRequestedOnly(false);
                                    }}
                                    className={`relative px-4 py-1.5 rounded-full text-xs font-bold transition-all border ${isRequestedOnly ? 'bg-blue-600 border-blue-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300 hover:text-blue-600'}`}
                                >
                                    Sale Request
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
                    <div className="grid grid-cols-3 md:flex items-center justify-center md:justify-end gap-1.5 md:gap-3 z-50 w-full md:w-auto">
                        {/* Filter Button */}
                        <div className="relative">
                            <button
                                ref={saleFilterButtonRef}
                                onClick={() => setShowSaleFilterPanel(prev => !prev)}
                                className={`sale-mgmt-btn-action ${showSaleFilterPanel || hasActiveFilters
                                    ? 'sale-mgmt-btn-blue'
                                    : 'sale-mgmt-btn-white'
                                    }`}
                            >
                                <FunnelIcon className="w-5 h-5" />
                                <span>Filter</span>
                                {hasActiveFilters && (
                                    <span className="flex items-center justify-center w-4 h-4 text-[10px] font-black bg-white text-blue-600 rounded-full ml-1">
                                        {activeFilterCount}
                                    </span>
                                )}
                            </button>

                            {showSaleFilterPanel && (
                                <>
                                    {/* Mobile backdrop */}
                                    <div
                                        className="md:hidden fixed inset-0 bg-black/20 backdrop-blur-2xl z-[55]"
                                        onClick={() => setShowSaleFilterPanel(false)}
                                    />
                                    <div ref={saleFilterRef} className={`fixed inset-x-4 top-24 md:absolute md:inset-auto md:right-0 md:mt-3 w-auto md:w-[450px] bg-white/95 backdrop-blur-2xl border border-gray-100 rounded-2xl shadow-2xl z-[60] p-4 md:p-6 animate-in fade-in zoom-in duration-200 ${activeFilterDropdown ? 'overflow-visible' : 'max-h-[85vh] overflow-y-auto custom-scrollbar'}`}>
                                        {/* Filter Header */}
                                        <div className="flex items-center justify-between mb-6 pb-2 border-b border-gray-50">
                                            <h4 className="font-extrabold text-gray-900 text-lg">Advance Filter</h4>
                                            <button
                                                onMouseDown={(e) => {
                                                    e.preventDefault();
                                                    localStorage.setItem('sale_quick_range_default', 'all');
                                                    setSaleFilters({ quickRange: 'all', selectedMonth: new Date().getMonth() + 1, selectedYear: new Date().getFullYear(), startDate: '', endDate: '', companyName: '', invoiceNo: '', lcNo: [], port: '', productName: '', brand: '', indCnf: '', bdCnf: '' });
                                                    setSaleFilterSearch({ companySearch: '', invoiceSearch: '', lcSearch: '', portSearch: '', productSearch: '', brandSearch: '', indCnfSearch: '', bdCnfSearch: '' });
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

                                            {/* Quick Range */}
                                            <div className="space-y-2 text-center">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">Quick Range</label>
                                                <div className="flex flex-wrap justify-center gap-2">
                                                    {['all', 'weekly', 'monthly', 'yearly'].map(range => (
                                                        <button
                                                            key={range}
                                                            type="button"
                                                            onClick={() => {
                                                                localStorage.setItem('sale_quick_range_default', range);
                                                                setSaleFilters(prev => ({ ...prev, quickRange: range, startDate: '', endDate: '' }));
                                                            }}
                                                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${saleFilters.quickRange === range ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                                                        >
                                                            {range.charAt(0).toUpperCase() + range.slice(1)}
                                                        </button>
                                                    ))}
                                                </div>
                                                {/* Month dropdown for monthly */}
                                                {saleFilters.quickRange === 'monthly' && (
                                                    <div className="flex items-center justify-center gap-2 mt-1">
                                                        <select
                                                            value={saleFilters.selectedMonth || new Date().getMonth() + 1}
                                                            onChange={(e) => setSaleFilters(prev => ({ ...prev, selectedMonth: parseInt(e.target.value) }))}
                                                            className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                        >
                                                            {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => (
                                                                <option key={i + 1} value={i + 1}>{m}</option>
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
                                                    <div className="flex items-center justify-center gap-2 mt-1">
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

                                            {/* Type Specific and Product Filters */}
                                            <div className="space-y-5">
                                                {saleType === 'Border' ? (
                                                    <>
                                                        <div className="grid grid-cols-2 gap-4">
                                                            {/* Party Name Filter */}
                                                            <div className="space-y-1.5 relative" ref={saleCompanyFilterRef}>
                                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">PARTY NAME</label>
                                                                <div className="relative">
                                                                    <input autoComplete="off"
                                                                        type="text"
                                                                        value={saleFilterSearch.companySearch}
                                                                        onChange={(e) => {
                                                                            setSaleFilterSearch(prev => ({ ...prev, companySearch: e.target.value }));
                                                                            setSaleFilters(prev => ({ ...prev, companyName: e.target.value }));
                                                                            setActiveFilterDropdown('company');
                                                                        }}
                                                                        onFocus={() => setActiveFilterDropdown('company')}
                                                                        placeholder={saleFilters.companyName || 'Search party...'}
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

                                                            {/* Entry Port Filter */}
                                                            <div className="space-y-1.5 relative" ref={salePortFilterRef}>
                                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">ENTRY PORT</label>
                                                                <div className="relative">
                                                                    <input autoComplete="off"
                                                                        type="text"
                                                                        value={saleFilterSearch.portSearch}
                                                                        onChange={(e) => {
                                                                            setSaleFilterSearch(prev => ({ ...prev, portSearch: e.target.value }));
                                                                            setSaleFilters(prev => ({ ...prev, port: e.target.value }));
                                                                            setActiveFilterDropdown('port');
                                                                        }}
                                                                        onFocus={() => setActiveFilterDropdown('port')}
                                                                        placeholder={saleFilters.port || 'Search port...'}
                                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.port ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                                    />
                                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                        {saleFilters.port && (
                                                                            <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, port: '' })); setSaleFilterSearch(prev => ({ ...prev, portSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                                <XIcon className="w-4 h-4" />
                                                                            </button>
                                                                        )}
                                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                    </div>
                                                                </div>
                                                                {activeFilterDropdown === 'port' && (() => {
                                                                    const options = [...new Set(sales.map(s => s.port).filter(Boolean))].sort();
                                                                    const filtered = options.filter(port => port.toLowerCase().includes((saleFilterSearch.portSearch || '').toLowerCase()));
                                                                    return filtered.length > 0 ? (
                                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                            {filtered.map(port => (
                                                                                <button key={port} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, port: port })); setSaleFilterSearch(prev => ({ ...prev, portSearch: port })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                                    {port}
                                                                                </button>
                                                                            ))}
                                                                        </div>
                                                                    ) : null;
                                                                })()}
                                                            </div>
                                                        </div>

                                                        <div className="grid grid-cols-2 gap-4">
                                                            {/* Indian C&F Filter */}
                                                            <div className="space-y-1.5 relative" ref={saleIndCnfFilterRef}>
                                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">INDIAN C&F</label>
                                                                <div className="relative">
                                                                    <input autoComplete="off"
                                                                        type="text"
                                                                        value={saleFilterSearch.indCnfSearch}
                                                                        onChange={(e) => {
                                                                            setSaleFilterSearch(prev => ({ ...prev, indCnfSearch: e.target.value }));
                                                                            setSaleFilters(prev => ({ ...prev, indCnf: e.target.value }));
                                                                            setActiveFilterDropdown('indCnf');
                                                                        }}
                                                                        onFocus={() => setActiveFilterDropdown('indCnf')}
                                                                        placeholder={saleFilters.indCnf || 'India...'}
                                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.indCnf ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                                    />
                                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                        {saleFilters.indCnf && (
                                                                            <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, indCnf: '' })); setSaleFilterSearch(prev => ({ ...prev, indCnfSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                                <XIcon className="w-4 h-4" />
                                                                            </button>
                                                                        )}
                                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                    </div>
                                                                </div>
                                                                {activeFilterDropdown === 'indCnf' && (() => {
                                                                    const options = [...new Set(sales.map(s => s.indianCnF).filter(Boolean))].sort();
                                                                    const filtered = options.filter(name => name.toLowerCase().includes((saleFilterSearch.indCnfSearch || '').toLowerCase()));
                                                                    return filtered.length > 0 ? (
                                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                            {filtered.map(name => (
                                                                                <button key={name} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, indCnf: name })); setSaleFilterSearch(prev => ({ ...prev, indCnfSearch: name })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                                    {name}
                                                                                </button>
                                                                            ))}
                                                                        </div>
                                                                    ) : null;
                                                                })()}
                                                            </div>
                                                            {/* BD C&F Filter */}
                                                            <div className="space-y-1.5 relative" ref={saleBdCnfFilterRef}>
                                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">BD C&F</label>
                                                                <div className="relative">
                                                                    <input autoComplete="off"
                                                                        type="text"
                                                                        value={saleFilterSearch.bdCnfSearch}
                                                                        onChange={(e) => {
                                                                            setSaleFilterSearch(prev => ({ ...prev, bdCnfSearch: e.target.value }));
                                                                            setSaleFilters(prev => ({ ...prev, bdCnf: e.target.value }));
                                                                            setActiveFilterDropdown('bdCnf');
                                                                        }}
                                                                        onFocus={() => setActiveFilterDropdown('bdCnf')}
                                                                        placeholder={saleFilters.bdCnf || 'BD...'}
                                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.bdCnf ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                                    />
                                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                        {saleFilters.bdCnf && (
                                                                            <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, bdCnf: '' })); setSaleFilterSearch(prev => ({ ...prev, bdCnfSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                                <XIcon className="w-4 h-4" />
                                                                            </button>
                                                                        )}
                                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                    </div>
                                                                </div>
                                                                {activeFilterDropdown === 'bdCnf' && (() => {
                                                                    const options = [...new Set(sales.map(s => s.bdCnf).filter(Boolean))].sort();
                                                                    const filtered = options.filter(name => name.toLowerCase().includes((saleFilterSearch.bdCnfSearch || '').toLowerCase()));
                                                                    return filtered.length > 0 ? (
                                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                            {filtered.map(name => (
                                                                                <button key={name} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, bdCnf: name })); setSaleFilterSearch(prev => ({ ...prev, bdCnfSearch: name })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                                    {name}
                                                                                </button>
                                                                            ))}
                                                                        </div>
                                                                    ) : null;
                                                                })()}
                                                            </div>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <div className="grid grid-cols-2 gap-4">
                                                        {/* Company Filter (General) */}
                                                        <div className="space-y-1.5 relative" ref={saleCompanyFilterRef}>
                                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">COMPANY NAME</label>
                                                            <div className="relative">
                                                                <input autoComplete="off"
                                                                    type="text"
                                                                    value={saleFilterSearch.companySearch}
                                                                    onChange={(e) => {
                                                                        setSaleFilterSearch(prev => ({ ...prev, companySearch: e.target.value }));
                                                                        setSaleFilters(prev => ({ ...prev, companyName: e.target.value }));
                                                                        setActiveFilterDropdown('company');
                                                                    }}
                                                                    onFocus={() => setActiveFilterDropdown('company')}
                                                                    placeholder={saleFilters.companyName || 'Search company...'}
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
                                                                const filtered = options.filter(c => c.toLowerCase().includes((saleFilterSearch.companySearch || '').toLowerCase()));
                                                                return filtered.length > 0 ? (
                                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                        {filtered.map(c => (
                                                                            <button key={c} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, companyName: c })); setSaleFilterSearch(prev => ({ ...prev, companySearch: c })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                                {c}
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                ) : null;
                                                            })()}
                                                        </div>

                                                        {/* Invoice Filter (General) */}
                                                        <div className="space-y-1.5 relative" ref={saleInvoiceFilterRef}>
                                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">INVOICE NUMBER</label>
                                                            <div className="relative">
                                                                <input autoComplete="off"
                                                                    type="text"
                                                                    value={saleFilterSearch.invoiceSearch}
                                                                    onChange={(e) => {
                                                                        setSaleFilterSearch(prev => ({ ...prev, invoiceSearch: e.target.value }));
                                                                        setSaleFilters(prev => ({ ...prev, invoiceNo: e.target.value }));
                                                                        setActiveFilterDropdown('invoice');
                                                                    }}
                                                                    onFocus={() => setActiveFilterDropdown('invoice')}
                                                                    placeholder={saleFilters.invoiceNo || 'Search invoice...'}
                                                                    className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.invoiceNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                                />
                                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                    {saleFilters.invoiceNo && (
                                                                        <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, invoiceNo: '' })); setSaleFilterSearch(prev => ({ ...prev, invoiceSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                            <XIcon className="w-4 h-4" />
                                                                        </button>
                                                                    )}
                                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                </div>
                                                            </div>
                                                            {activeFilterDropdown === 'invoice' && (() => {
                                                                const options = [...new Set(sales.map(s => s.invoiceNo).filter(Boolean))].sort();
                                                                const filtered = options.filter(inv => inv.toLowerCase().includes((saleFilterSearch.invoiceSearch || '').toLowerCase()));
                                                                return filtered.length > 0 ? (
                                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                        {filtered.map(inv => (
                                                                            <button key={inv} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, invoiceNo: inv })); setSaleFilterSearch(prev => ({ ...prev, invoiceSearch: inv })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                                {inv}
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                ) : null;
                                                            })()}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Common LC No Multi-Select Filter */}
                                                {(() => {
                                                    const selectedLcs = normalizeLcFilterValues(saleFilters.lcNo);
                                                    const selectedLcSet = new Set(selectedLcs.map(v => v.toLowerCase()));
                                                    const toggleLcOption = (lcVal) => {
                                                        const cleanVal = String(lcVal || '').trim();
                                                        if (!cleanVal) return;
                                                        setSaleFilters(prev => {
                                                            const curr = normalizeLcFilterValues(prev.lcNo);
                                                            const exists = curr.some(x => x.toLowerCase() === cleanVal.toLowerCase());
                                                            const next = exists
                                                                ? curr.filter(x => x.toLowerCase() !== cleanVal.toLowerCase())
                                                                : [...curr, cleanVal];
                                                            return { ...prev, lcNo: next };
                                                        });
                                                    };
                                                    return (
                                                        <div className="space-y-1.5 relative" ref={saleLcFilterRef}>
                                                            <div className="flex items-center justify-between pl-1">
                                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">LC NO</label>
                                                                {selectedLcs.length > 0 && (
                                                                    <span className="text-[10px] font-bold text-blue-600">{selectedLcs.length} selected</span>
                                                                )}
                                                            </div>
                                                            {selectedLcs.length > 0 && (
                                                                <div className="flex flex-wrap gap-1.5 pb-0.5">
                                                                    {selectedLcs.map(lcVal => (
                                                                        <span
                                                                            key={lcVal}
                                                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200/70 text-blue-700 text-[11px] font-semibold"
                                                                        >
                                                                            <span>{lcVal}</span>
                                                                            <button
                                                                                type="button"
                                                                                onMouseDown={(e) => {
                                                                                    e.preventDefault();
                                                                                    toggleLcOption(lcVal);
                                                                                }}
                                                                                className="text-blue-500 hover:text-blue-800 transition-colors"
                                                                            >
                                                                                <XIcon className="w-3 h-3" />
                                                                            </button>
                                                                        </span>
                                                                    ))}
                                                                </div>
                                                            )}
                                                            <div className="relative">
                                                                <input autoComplete="off"
                                                                    type="text"
                                                                    value={saleFilterSearch.lcSearch || ''}
                                                                    onChange={(e) => {
                                                                        setSaleFilterSearch(prev => ({ ...prev, lcSearch: e.target.value }));
                                                                        setActiveFilterDropdown('lcNo');
                                                                    }}
                                                                    onFocus={() => setActiveFilterDropdown('lcNo')}
                                                                    placeholder={selectedLcs.length > 0 ? 'Add another LC No...' : 'Search LC No...'}
                                                                    className="w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 placeholder:text-gray-300"
                                                                />
                                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                    {(selectedLcs.length > 0 || saleFilterSearch.lcSearch) && (
                                                                        <button
                                                                            type="button"
                                                                            onMouseDown={(e) => {
                                                                                e.preventDefault();
                                                                                setSaleFilters(prev => ({ ...prev, lcNo: [] }));
                                                                                setSaleFilterSearch(prev => ({ ...prev, lcSearch: '' }));
                                                                                setActiveFilterDropdown(null);
                                                                            }}
                                                                            className="text-gray-400 hover:text-gray-600 transition-colors"
                                                                        >
                                                                            <XIcon className="w-4 h-4" />
                                                                        </button>
                                                                    )}
                                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                </div>
                                                            </div>
                                                            {activeFilterDropdown === 'lcNo' && (() => {
                                                                const allLcs = new Set();
                                                                sales.forEach(s => {
                                                                    if (s.lcNo && String(s.lcNo).trim() && String(s.lcNo).trim() !== '-') allLcs.add(String(s.lcNo).trim());
                                                                    (s.items || []).forEach(it => {
                                                                        if (it.lcNo && String(it.lcNo).trim() && String(it.lcNo).trim() !== '-') allLcs.add(String(it.lcNo).trim());
                                                                        (it.brandEntries || []).forEach(be => {
                                                                            if (be.lcNo && String(be.lcNo).trim() && String(be.lcNo).trim() !== '-') allLcs.add(String(be.lcNo).trim());
                                                                        });
                                                                    });
                                                                });
                                                                const options = [...allLcs].sort();
                                                                const q = (saleFilterSearch.lcSearch || '').trim().toLowerCase();
                                                                const filtered = options.filter(lc => lc.toLowerCase().includes(q));
                                                                return filtered.length > 0 ? (
                                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                        {filtered.map(lcVal => {
                                                                            const isSelected = selectedLcSet.has(lcVal.toLowerCase());
                                                                            return (
                                                                                <button
                                                                                    key={lcVal}
                                                                                    type="button"
                                                                                    onMouseDown={(e) => {
                                                                                        e.preventDefault();
                                                                                        toggleLcOption(lcVal);
                                                                                    }}
                                                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium flex items-center justify-between gap-2 ${isSelected ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                                >
                                                                                    <span className="truncate">{lcVal}</span>
                                                                                    <span className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 text-[10px] ${isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300'}`}>
                                                                                        {isSelected ? '✓' : ''}
                                                                                    </span>
                                                                                </button>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                ) : null;
                                                            })()}
                                                        </div>
                                                    );
                                                })()}

                                                {/* Common Product Filter */}
                                                <div className="space-y-1.5 relative" ref={saleProductFilterRef}>
                                                    <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">PRODUCT NAME</label>
                                                    <div className="relative">
                                                        <input autoComplete="off"
                                                            type="text"
                                                            value={saleFilterSearch.productSearch}
                                                            onChange={(e) => {
                                                                setSaleFilterSearch(prev => ({ ...prev, productSearch: e.target.value }));
                                                                setSaleFilters(prev => ({ ...prev, productName: e.target.value, brand: '' }));
                                                                setActiveFilterDropdown('product');
                                                            }}
                                                            onFocus={() => setActiveFilterDropdown('product')}
                                                            placeholder={saleFilters.productName || 'Search product...'}
                                                            className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${saleFilters.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                        />
                                                        <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                            {saleFilters.productName && (
                                                                <button onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, productName: '', brand: '' })); setSaleFilterSearch(prev => ({ ...prev, productSearch: '', brandSearch: '' })); setActiveFilterDropdown(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">
                                                                    <XIcon className="w-4 h-4" />
                                                                </button>
                                                            )}
                                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                        </div>
                                                    </div>
                                                    {activeFilterDropdown === 'product' && (() => {
                                                        const allProds = sales.flatMap(s => (s.items || []).map(i => resolveProductName(i.productName || i.product))).filter(Boolean);
                                                        const options = [...new Set(allProds)].sort();
                                                        const filtered = options.filter(p => p.toLowerCase().includes((saleFilterSearch.productSearch || '').toLowerCase()));
                                                        return filtered.length > 0 ? (
                                                            <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                {filtered.map(p => (
                                                                    <button key={p} type="button" onMouseDown={(e) => { e.preventDefault(); setSaleFilters(prev => ({ ...prev, productName: p, brand: '' })); setSaleFilterSearch(prev => ({ ...prev, productSearch: p, brandSearch: '' })); setActiveFilterDropdown(null); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors font-medium text-gray-700">
                                                                        {p}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        ) : null;
                                                    })()}
                                                </div>

                                                {/* Common Brand Filter */}
                                                <div className="space-y-1.5 relative" ref={saleBrandFilterRef}>
                                                    <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">BRAND</label>
                                                    <div className="relative">
                                                        <input autoComplete="off"
                                                            type="text"
                                                            value={saleFilterSearch.brandSearch || ''}
                                                            onChange={(e) => {
                                                                if (!saleFilters.productName) return;
                                                                setSaleFilterSearch(prev => ({ ...prev, brandSearch: e.target.value }));
                                                                setSaleFilters(prev => ({ ...prev, brand: e.target.value }));
                                                                setActiveFilterDropdown('brand');
                                                            }}
                                                            onFocus={() => {
                                                                if (saleFilters.productName) {
                                                                    setActiveFilterDropdown('brand');
                                                                }
                                                            }}
                                                            disabled={!saleFilters.productName}
                                                            placeholder={!saleFilters.productName ? 'Select product first' : (saleFilters.brand || 'Search brand...')}
                                                            className={`w-full px-4 py-2 rounded-xl text-sm focus:ring-2 outline-none transition-all shadow-sm pr-14 ${!saleFilters.productName ? 'bg-gray-50 border border-gray-100 text-gray-400 cursor-not-allowed' : `bg-white border border-gray-100 hover:border-gray-200 focus:ring-blue-500/10 focus:border-blue-500 ${saleFilters.brand ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}`}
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
                                                    {activeFilterDropdown === 'brand' && saleFilters.productName && (() => {
                                                        const brands = getBrandsForSelectedProduct();
                                                        const filtered = brands.filter(b => b.toLowerCase().includes((saleFilterSearch.brandSearch || '').toLowerCase()));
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
                                    </div>
                                </>
                            )}
                        </div>

                        <button
                            onClick={() => {
                                const currentData = getFilteredData ? getFilteredData() : (displayedSales || []);
                                if (setSalesReportData) setSalesReportData(currentData);
                                if (setSalesReportSearchQuery) setSalesReportSearchQuery(searchQuery);
                                setShowSalesReport(true);
                            }}
                            className="sale-mgmt-btn-action sale-mgmt-btn-white"
                        >
                            <BarChartIcon className="w-5 h-5" />
                            <span>Report</span>
                        </button>

                        {canAdd && (
                            <button
                                onClick={() => {
                                    resetForm();
                                    setEditingId(null);
                                    setShowForm(true);
                                }}
                                className="sale-mgmt-btn-action sale-mgmt-btn-blue"
                            >
                                <span className="flex items-center gap-2"><span className="text-xl leading-none">+</span> {saleType === 'Border' ? 'New G.P' : 'Add Sale'}</span>
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Summary Cards */}
            {!showForm && (
                <div className={`sale-mgmt-summary-grid ${saleType === 'Border' ? 'md:!grid-cols-5' : ''}`}>
                    {saleType === 'Border' && (
                        <div className="sale-mgmt-card bg-blue-50/50 border-blue-100">
                            <div className="sale-mgmt-card-label text-blue-500">Total Truck</div>
                            <div className="sale-mgmt-card-value text-blue-700">{stats.totalTrucks.toLocaleString('en-US')}</div>
                        </div>
                    )}
                    <div className="sale-mgmt-card sale-mgmt-card-default">
                        <div className="sale-mgmt-card-label text-gray-400">Total Sales</div>
                        <div className="sale-mgmt-card-value text-gray-900">৳ {stats.totalSales.toLocaleString('en-IN')}</div>
                    </div>
                    <div className="sale-mgmt-card sale-mgmt-card-red">
                        <div className="sale-mgmt-card-label text-red-600">Total Disc.</div>
                        <div className="sale-mgmt-card-value text-red-700">৳ {stats.totalDiscount.toLocaleString('en-IN')}</div>
                    </div>
                    <div className="sale-mgmt-card sale-mgmt-card-emerald">
                        <div className="sale-mgmt-card-label text-emerald-600">Truck Fare</div>
                        <div className="sale-mgmt-card-value text-emerald-700">৳ {stats.totalPaid.toLocaleString('en-IN')}</div>
                    </div>
                    <div className="sale-mgmt-card sale-mgmt-card-orange">
                        <div className="sale-mgmt-card-label text-orange-600">Total Balance</div>
                        <div className="sale-mgmt-card-value text-orange-700">৳ {stats.totalDue.toLocaleString('en-IN')}</div>
                    </div>
                </div>
            )}

            {showForm && (
                <div className="sale-mgmt-form-container">

                    <div className="sale-mgmt-form-header">
                        <h3 className="sale-mgmt-form-title">{editingId ? 'Edit Sale' : (saleType === 'Border' ? 'New Gate Pass Entry' : 'New Sale Entry')}</h3>
                        <button onClick={() => { setShowForm(false); resetForm(); }} className="text-gray-400 hover:text-red-500 transition-colors">
                            <XIcon className="w-6 h-6" />
                        </button>
                    </div>

                    <form
                        onSubmit={handleSubmit}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                e.preventDefault();
                            }
                        }}
                        autoComplete="off"
                        className="grid grid-cols-1 md:grid-cols-2 gap-6 relative z-10"
                    >
                        <div className={`grid grid-cols-1 gap-4 col-span-2 ${saleType === 'Border' ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
                            <CustomDatePicker
                                label="Date"
                                name="date"
                                value={formData.date}
                                onChange={handleInputChange}
                                compact={true}
                                readOnly={isFieldReadOnly(originalData?.date)}
                            />
                            {saleType !== 'Border' && (
                                <div className="sale-mgmt-input-group relative order-dropdown-container">
                                    <label className="sale-mgmt-label">Order ID</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="orderNo"
                                            placeholder={formData.orderNo || "Search Order..."}
                                            value={activeDropdown === 'orderNo' ? orderSearch : formData.orderNo}
                                            readOnly={isFieldReadOnly(originalData?.orderNo)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.orderNo)) return;
                                                setOrderSearch(e.target.value);
                                                setActiveDropdown('orderNo');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e);
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.orderNo)) return;
                                                setOrderSearch(formData.orderNo || '');
                                                setActiveDropdown('orderNo');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.orderNo) && handleDropdownKeyDown(e, 'orderNo', getFilteredOrders(), handleOrderSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.orderNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.orderNo) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.orderNo && (
                                                <button type="button" onClick={() => handleOrderSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'orderNo' ? null : 'orderNo')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'orderNo' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'orderNo' && getFilteredOrders().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredOrders().map((ord, idx) => {
                                                const ordId = ord.orderNo || ord.invoiceNo || '-';
                                                const comp = ord.companyName || ord.customerName || '-';
                                                return (
                                                    <button
                                                        key={ord._id || `ord-${idx}`}
                                                        type="button"
                                                        onMouseDown={(e) => {
                                                            e.preventDefault();
                                                            handleOrderSelect(ord);
                                                        }}
                                                        onMouseEnter={() => setHighlightedIndex(idx)}
                                                        className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.orderNo === ordId ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                    >
                                                        <div className="flex flex-col">
                                                            <span className="font-bold text-blue-600">{ordId}</span>
                                                            <span className="text-[11px] text-gray-500">{comp} | {formatDate(ord.date)}</span>
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                            <div className="sale-mgmt-input-group" style={saleType !== 'Border' ? { display: 'none' } : {}}>
                                <label className="sale-mgmt-label">Invoice No</label>
                                <input autoComplete="off" type="text" name="invoiceNo" value={formData.invoiceNo} readOnly placeholder="Auto-generated" className="sale-mgmt-input sale-mgmt-input-readonly cursor-default" />
                            </div>

                            {saleType === 'Border' && (
                                <div className="sale-mgmt-input-group relative lc-dropdown-container">
                                    <label className="sale-mgmt-label">LC No <span className="text-red-500">*</span></label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="lcNo"
                                            placeholder={formData.lcNo || "Search LC..."}
                                            value={activeDropdown === 'lcNo' ? lcSearch : formData.lcNo}
                                            readOnly={isFieldReadOnly(originalData?.lcNo)}
                                            required
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.lcNo)) return;
                                                setLcSearch(e.target.value);
                                                setActiveDropdown('lcNo');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e);
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.lcNo)) return;
                                                setLcSearch(formData.lcNo || '');
                                                setActiveDropdown('lcNo');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.lcNo) && handleDropdownKeyDown(e, 'lcNo', getFilteredLCs(), handleLcSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.lcNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.lcNo) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.lcNo && (
                                                <button type="button" onClick={() => handleLcSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'lcNo' ? null : 'lcNo')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'lcNo' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcNo' && getFilteredLCs().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredLCs().map((lc, idx) => (
                                                <button
                                                    key={lc._id || `lc-${idx}`}
                                                    type="button"
                                                    onClick={() => handleLcSelect(lc)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.lcNo === lc.lcNo ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    <div className="flex flex-col">
                                                        <span className="font-bold">{lc.lcNo}</span>
                                                        <span className="text-[10px] text-gray-500">
                                                            {lc.importerName} | {
                                                                (() => {
                                                                    const lcProds = getLcProductNames(lc);
                                                                    const dispNames = lcProds.map(pName => {
                                                                        const matched = products.find(p =>
                                                                            (p.name || '').toLowerCase().trim() === (pName || '').toLowerCase().trim() ||
                                                                            (p.ipName || '').toLowerCase().trim() === (pName || '').toLowerCase().trim()
                                                                        );
                                                                        return matched ? matched.name : pName;
                                                                    }).filter(Boolean);
                                                                    return dispNames.length > 0 ? Array.from(new Set(dispNames)).join(', ') : (lc.productName || '');
                                                                })()
                                                            }
                                                        </span>
                                                    </div>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {saleType !== 'Border' && (
                                <>
                                    <div className="sale-mgmt-input-group">
                                        <label className="sale-mgmt-label">Challan- No</label>
                                        <input
                                            autoComplete="off"
                                            type="text"
                                            name="challanNo"
                                            value={formData.challanNo || ''}
                                            onChange={handleInputChange}
                                            placeholder="Challan No"
                                            className="sale-mgmt-input"
                                        />
                                    </div>
                                    <div className="sale-mgmt-input-group">
                                        <label className="sale-mgmt-label">Truck No</label>
                                        <input
                                            autoComplete="off"
                                            type="text"
                                            name="truckNo"
                                            value={formData.truckNo || ''}
                                            onChange={handleInputChange}
                                            placeholder="Truck No"
                                            className="sale-mgmt-input"
                                        />
                                    </div>
                                </>
                            )}

                            {/* Border Field: Importer */}
                            {saleType === 'Border' && (
                                <div className="sale-mgmt-input-group relative importer-dropdown-container">
                                    <label className="sale-mgmt-label">Importer</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="importer"
                                            placeholder={formData.importer || "Search importer..."}
                                            value={activeDropdown === 'importer' ? importerSearch : formData.importer}
                                            readOnly={isFieldReadOnly(originalData?.importer)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.importer)) return;
                                                setImporterSearch(e.target.value);
                                                setActiveDropdown('importer');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e); // allow fallback text input
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.importer)) return;
                                                setImporterSearch(formData.importer || '');
                                                setActiveDropdown('importer');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.importer) && handleDropdownKeyDown(e, 'importer', getFilteredImporters(), handleImporterSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.importer ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.importer) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.importer && (
                                                <button type="button" onClick={() => handleImporterSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'importer' ? null : 'importer')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'importer' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'importer' && getFilteredImporters().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredImporters().map((importer, idx) => (
                                                <button
                                                    key={importer._id || `imp-${idx}`}
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); handleImporterSelect(importer.name); }}
                                                    onClick={() => handleImporterSelect(importer.name)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.importer === importer.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {importer.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Border Field: Exporter */}
                            {saleType === 'Border' && (
                                <div className="sale-mgmt-input-group relative exporter-dropdown-container">
                                    <label className="sale-mgmt-label">Exporter</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="exporter"
                                            placeholder={formData.exporter || "Search exporter..."}
                                            value={activeDropdown === 'exporter' ? exporterSearch : formData.exporter}
                                            readOnly={isFieldReadOnly(originalData?.exporter)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.exporter)) return;
                                                setExporterSearch(e.target.value);
                                                setActiveDropdown('exporter');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e); // allow fallback text input
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.exporter)) return;
                                                setExporterSearch(formData.exporter || '');
                                                setActiveDropdown('exporter');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.exporter) && handleDropdownKeyDown(e, 'exporter', getFilteredExporters(), handleExporterSelect)}
                                            className={`sale-mgmt-input appearance-none pr-14 ${formData.exporter ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.exporter) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.exporter && (
                                                <button type="button" onClick={() => handleExporterSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'exporter' ? null : 'exporter')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'exporter' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'exporter' && getFilteredExporters().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredExporters().map((exp, idx) => (
                                                <button
                                                    key={exp._id || `exp-${idx}`}
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); handleExporterSelect(exp.name); }}
                                                    onClick={() => handleExporterSelect(exp.name)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.exporter === exp.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {exp.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Border Field: IND C&F */}
                            {saleType === 'Border' && (
                                <div className="sale-mgmt-input-group relative ind-cnf-dropdown-container">
                                    <label className="sale-mgmt-label">IND C&F <span className="text-red-500">*</span></label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="indianCnF"
                                            placeholder={formData.indianCnF || "Search IND C&F..."}
                                            value={activeDropdown === 'indianCnF' ? indCnfSearch : formData.indianCnF}
                                            readOnly={isFieldReadOnly(originalData?.indianCnF)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.indianCnF)) return;
                                                setIndCnfSearch(e.target.value);
                                                setActiveDropdown('indianCnF');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e); // allow fallback text input
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.indianCnF)) return;
                                                setIndCnfSearch(formData.indianCnF || '');
                                                setActiveDropdown('indianCnF');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.indianCnF) && handleDropdownKeyDown(e, 'indianCnF', getFilteredIndianCnfs(), handleIndCnfSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.indianCnF ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.indianCnF) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.indianCnF && (
                                                <button type="button" onClick={() => handleIndCnfSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'indianCnF' ? null : 'indianCnF')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'indianCnF' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'indianCnF' && getFilteredIndianCnfs().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredIndianCnfs().map((cnf, idx) => (
                                                <button
                                                    key={cnf._id || `indcnf-${idx}`}
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); handleIndCnfSelect(cnf.name); }}
                                                    onClick={() => handleIndCnfSelect(cnf.name)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.indianCnF === cnf.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {cnf.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Border Field: BD C&F */}
                            {saleType === 'Border' && (
                                <div className="sale-mgmt-input-group relative bd-cnf-dropdown-container">
                                    <label className="sale-mgmt-label">BD C&F <span className="text-red-500">*</span></label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="bdCnf"
                                            placeholder={formData.bdCnf || "Search BD C&F..."}
                                            value={activeDropdown === 'bdCnf' ? bdCnfSearch : formData.bdCnf}
                                            readOnly={isFieldReadOnly(originalData?.bdCnf)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.bdCnf)) return;
                                                setBdCnfSearch(e.target.value);
                                                setActiveDropdown('bdCnf');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e); // allow fallback text input
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.bdCnf)) return;
                                                setBdCnfSearch(formData.bdCnf || '');
                                                setActiveDropdown('bdCnf');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.bdCnf) && handleDropdownKeyDown(e, 'bdCnf', getFilteredBdCnfs(), handleBdCnfSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.bdCnf ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.bdCnf) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.bdCnf && (
                                                <button type="button" onClick={() => handleBdCnfSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'bdCnf' ? null : 'bdCnf')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'bdCnf' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'bdCnf' && getFilteredBdCnfs().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredBdCnfs().map((cnf, idx) => (
                                                <button
                                                    key={cnf._id || `bdcnf-${idx}`}
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); handleBdCnfSelect(cnf.name); }}
                                                    onClick={() => handleBdCnfSelect(cnf.name)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.bdCnf === cnf.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {cnf.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Border Field: Port */}
                            {saleType === 'Border' && (
                                <div className="sale-mgmt-input-group relative port-dropdown-container">
                                    <label className="sale-mgmt-label">Port</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="port"
                                            placeholder={formData.port || "Search port..."}
                                            value={activeDropdown === 'port' ? portSearch : formData.port}
                                            readOnly={isFieldReadOnly(originalData?.port)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.port)) return;
                                                setPortSearch(e.target.value);
                                                setActiveDropdown('port');
                                                setHighlightedIndex(-1);
                                                handleInputChange(e); // allow fallback text input
                                            }}
                                            autoComplete="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.port)) return;
                                                setPortSearch(formData.port || '');
                                                setActiveDropdown('port');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.port) && handleDropdownKeyDown(e, 'port', getFilteredPorts(), handlePortSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.port ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.port) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.port && (
                                                <button type="button" onClick={() => handlePortSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'port' ? null : 'port')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'port' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'port' && getFilteredPorts().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredPorts().map((port, idx) => (
                                                <button
                                                    key={port._id || `port-${idx}`}
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); handlePortSelect(port.name); }}
                                                    onClick={() => handlePortSelect(port.name)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.port === port.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {port.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                            {/* Border Field: Company Name & Contact (relocated after Port) */}
                            {saleType === 'Border' && (
                                <>
                                    {/* Company Name Select */}
                                    <div className="sale-mgmt-input-group relative company-dropdown-container">
                                        <label className="sale-mgmt-label">Company Name <span className="text-red-500">*</span></label>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                name="border_company_name"
                                                placeholder={formData.companyName || "Search company..."}
                                                value={activeDropdown === 'companyName' ? companyNameSearch : (formData.companyName || '')}
                                                readOnly={isFieldReadOnly(originalData?.companyName)}
                                                onChange={(e) => {
                                                    if (isFieldReadOnly(originalData?.companyName)) return;
                                                    setCompanyNameSearch(e.target.value);
                                                    setActiveDropdown('companyName');
                                                    setHighlightedIndex(-1);
                                                    setFormData(prev => ({ ...prev, companyName: e.target.value }));
                                                }}
                                                autoComplete="one-time-code"
                                                data-lpignore="true"
                                                data-form-type="other"
                                                spellCheck={false}
                                                autoCorrect="off"
                                                onFocus={() => {
                                                    if (isFieldReadOnly(originalData?.companyName)) return;
                                                    setCompanyNameSearch(formData.companyName || '');
                                                    setActiveDropdown('companyName');
                                                    setHighlightedIndex(-1);
                                                }}
                                                onKeyDown={(e) => !isFieldReadOnly(originalData?.companyName) && handleDropdownKeyDown(e, 'companyName', getFilteredCompanies(), handleCompanyNameSelect)}
                                                className={`sale-mgmt-input pr-14 ${formData.companyName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.companyName) ? 'bg-gray-50' : ''}`}
                                            />
                                            <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                {formData.companyName && (
                                                    <button type="button" onClick={() => handleCompanyNameSelect(null)} className="text-gray-400 hover:text-red-500">
                                                        <XIcon className="w-4 h-4" />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => setActiveDropdown(activeDropdown === 'companyName' ? null : 'companyName')}
                                                    className="text-gray-300 hover:text-blue-500 transition-colors"
                                                >
                                                    <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'companyName' ? 'rotate-180' : ''}`} />
                                                </button>
                                            </div>
                                        </div>
                                        {activeDropdown === 'companyName' && getFilteredCompanies().length > 0 && (
                                            <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                {getFilteredCompanies().map((c, idx) => (
                                                    <button
                                                        key={c._id}
                                                        type="button"
                                                        onMouseDown={(e) => {
                                                            e.preventDefault();
                                                            handleCompanyNameSelect(c);
                                                        }}
                                                        onClick={() => handleCompanyNameSelect(c)}
                                                        onMouseEnter={() => setHighlightedIndex(idx)}
                                                        className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.customerId === c._id ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                    >
                                                        {c.companyName} ({c.customerName})
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                    <div className="sale-mgmt-input-group">
                                        <label className="sale-mgmt-label">Contact</label>
                                        <input autoComplete="off" type="text" name="contact" value={formData.contact} readOnly placeholder="Contact" className="sale-mgmt-input sale-mgmt-input-readonly" />
                                    </div>
                                </>
                            )}

                        </div>

                        {/* Second row: Company Name, Customer, Contact, Address */}
                        {saleType !== 'Border' && (
                            <div className="grid grid-cols-1 gap-4 col-span-2 md:grid-cols-4">

                                {/* Company Name Select */}
                                <div className="sale-mgmt-input-group relative company-dropdown-container">
                                    <label className="sale-mgmt-label">Company Name</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="sale_company_name"
                                            placeholder={formData.companyName || "Search company..."}
                                            value={activeDropdown === 'companyName' ? companyNameSearch : (formData.companyName || '')}
                                            readOnly={isFieldReadOnly(originalData?.companyName)}
                                            onChange={(e) => {
                                                if (isFieldReadOnly(originalData?.companyName)) return;
                                                setCompanyNameSearch(e.target.value);
                                                setActiveDropdown('companyName');
                                                setHighlightedIndex(-1);
                                                setFormData(prev => ({ ...prev, companyName: e.target.value }));
                                            }}
                                            autoComplete="one-time-code"
                                            data-lpignore="true"
                                            data-form-type="other"
                                            spellCheck={false}
                                            autoCorrect="off"
                                            onFocus={() => {
                                                if (isFieldReadOnly(originalData?.companyName)) return;
                                                setCompanyNameSearch(formData.companyName || '');
                                                setActiveDropdown('companyName');
                                                setHighlightedIndex(-1);
                                            }}
                                            onKeyDown={(e) => !isFieldReadOnly(originalData?.companyName) && handleDropdownKeyDown(e, 'companyName', getFilteredCompanies(), handleCompanyNameSelect)}
                                            className={`sale-mgmt-input pr-14 ${formData.companyName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.companyName) ? 'bg-gray-50' : ''}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {formData.companyName && (
                                                <button type="button" onClick={() => handleCompanyNameSelect(null)} className="text-gray-400 hover:text-red-500">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setActiveDropdown(activeDropdown === 'companyName' ? null : 'companyName')}
                                                className="text-gray-300 hover:text-blue-500 transition-colors"
                                            >
                                                <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'companyName' ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {activeDropdown === 'companyName' && getFilteredCompanies().length > 0 && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredCompanies().map((c, idx) => (
                                                <button
                                                    key={c._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        handleCompanyNameSelect(c);
                                                    }}
                                                    onClick={() => handleCompanyNameSelect(c)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.customerId === c._id ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {c.companyName} ({c.customerName})
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div className="sale-mgmt-input-group">
                                    <label className="sale-mgmt-label">Customer</label>
                                    <input autoComplete="one-time-code" data-lpignore="true" data-form-type="other" type="text" name="sale_customer_name" value={formData.customerName} readOnly placeholder="Customer" className="sale-mgmt-input sale-mgmt-input-readonly" />
                                </div>
                                <div className="sale-mgmt-input-group">
                                    <label className="sale-mgmt-label">Contact</label>
                                    <input autoComplete="one-time-code" data-lpignore="true" data-form-type="other" type="text" name="sale_customer_contact" value={formData.contact} readOnly placeholder="Contact" className="sale-mgmt-input sale-mgmt-input-readonly" />
                                </div>
                                <div className="sale-mgmt-input-group">
                                    <label className="sale-mgmt-label">Address</label>
                                    <input autoComplete="one-time-code" data-lpignore="true" data-form-type="other" type="text" name="sale_customer_address" value={formData.address} readOnly placeholder="Address" className="sale-mgmt-input sale-mgmt-input-readonly" />
                                </div>

                            </div>
                        )}

                        {/* Dummy spacer div to maintain col-span-2 for Border commissions row */}
                        {/* Border Field: Commissions Row */}
                        {saleType === 'Border' && (
                            <div className="col-span-full grid grid-cols-1 md:grid-cols-2 gap-6 p-4 bg-blue-50/30 rounded-2xl border border-blue-100/50 mb-2">
                                {/* Indian C&F Commission */}
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black text-blue-400 uppercase tracking-widest pl-1">IND C&F Commission</span>
                                        <div className="flex items-center bg-white p-0.5 rounded-lg border border-blue-100 shadow-sm h-7 w-32">
                                            <button
                                                type="button"
                                                onClick={() => handleInputChange({ target: { name: 'indCommissionUom', value: 'Truck' } })}
                                                className={`flex-1 h-full flex items-center justify-center rounded-md text-[9px] font-bold transition-all ${formData.indCommissionUom === 'Truck' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-400 hover:text-blue-500'}`}
                                            >
                                                TRUCK
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleInputChange({ target: { name: 'indCommissionUom', value: 'QTY' } })}
                                                className={`flex-1 h-full flex items-center justify-center rounded-md text-[9px] font-bold transition-all ${formData.indCommissionUom === 'QTY' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-400 hover:text-blue-500'}`}
                                            >
                                                QTY
                                            </button>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <div className="flex-1 relative">
                                            <input autoComplete="off"
                                                type="number"
                                                name="indCommissionRate"
                                                value={formData.indCommissionRate}
                                                onChange={handleInputChange}
                                                placeholder="Rate"
                                                className="w-full px-4 py-2 bg-white border border-blue-100 rounded-xl text-sm font-bold text-gray-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                                            />
                                            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-gray-400">Rate</div>
                                        </div>
                                        <div className="flex-1 px-4 py-2 bg-blue-100/50 border border-blue-200 rounded-xl flex items-center justify-between">
                                            <span className="text-[10px] font-bold text-blue-400 uppercase">Total</span>
                                            <span className="text-sm font-black text-blue-700">৳{formData.indCommissionTotal}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* BD C&F Commission */}
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black text-blue-400 uppercase tracking-widest pl-1">BD C&F Commission</span>
                                        <div className="flex items-center bg-white p-0.5 rounded-lg border border-blue-100 shadow-sm h-7 w-32">
                                            <button
                                                type="button"
                                                onClick={() => handleInputChange({ target: { name: 'bdCommissionUom', value: 'Truck' } })}
                                                className={`flex-1 h-full flex items-center justify-center rounded-md text-[9px] font-bold transition-all ${formData.bdCommissionUom === 'Truck' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-400 hover:text-blue-500'}`}
                                            >
                                                TRUCK
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleInputChange({ target: { name: 'bdCommissionUom', value: 'QTY' } })}
                                                className={`flex-1 h-full flex items-center justify-center rounded-md text-[9px] font-bold transition-all ${formData.bdCommissionUom === 'QTY' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-400 hover:text-blue-500'}`}
                                            >
                                                QTY
                                            </button>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <div className="flex-1 relative">
                                            <input autoComplete="off"
                                                type="number"
                                                name="bdCommissionRate"
                                                value={formData.bdCommissionRate}
                                                readOnly={isFieldReadOnly(originalData?.bdCommissionRate)}
                                                onChange={handleInputChange}
                                                placeholder="Rate"
                                                className={`w-full px-4 py-2 bg-white border border-blue-100 rounded-xl text-sm font-bold text-gray-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all ${isFieldReadOnly(originalData?.bdCommissionRate) ? 'bg-gray-50' : ''}`}
                                            />
                                            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-gray-400">Rate</div>
                                        </div>
                                        <div className="flex-1 px-4 py-2 bg-blue-100/50 border border-blue-200 rounded-xl flex items-center justify-between">
                                            <span className="text-[10px] font-bold text-blue-400 uppercase">Total</span>
                                            <span className="text-sm font-black text-blue-700">৳{formData.bdCommissionTotal}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className="col-span-2 space-y-6">
                            <div className="flex items-center justify-between">
                                <h4 className="text-base font-bold text-gray-800 flex items-center gap-3">
                                    <div className="w-1.5 h-6 bg-blue-600 rounded-full"></div>
                                    Product Details
                                </h4>
                                {(isFullAdmin || canEdit || !editingId) && (
                                    <button
                                        type="button"
                                        onClick={addProductItem}
                                        className="px-4 py-2 bg-blue-50 text-blue-600 rounded-xl text-xs font-bold hover:bg-blue-100 transition-all flex items-center gap-2"
                                    >
                                        <span className="text-lg">+</span> Add Product
                                    </button>
                                )}
                            </div>

                            <div className="space-y-8">
                                {formData.items.map((item, index) => (
                                    <div key={index} className="sale-mgmt-product-card group/item">
                                        {/* Remove Product Button */}
                                        {formData.items.length > 1 && (isFullAdmin || canEdit || !editingId) && (
                                            <button
                                                type="button"
                                                onClick={() => removeProductItem(index)}
                                                className="absolute -top-3 -right-3 p-2.5 bg-white text-gray-400 hover:text-red-500 rounded-xl shadow-lg border border-gray-100 opacity-0 group-hover/item:opacity-100 transition-all z-20"
                                            >
                                                < TrashIcon className="w-4 h-4" />
                                            </button>
                                        )}

                                        <div className="flex flex-wrap items-center gap-3 mb-6 px-4">
                                            {/* Product Selection */}
                                            <div className="space-y-1.5 relative product-dropdown-container flex-1 min-w-[200px]">
                                                <label className="sale-mgmt-item-label">Product</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        placeholder="Select Product"
                                                        value={activeDropdown === 'product' && activeItemIndex === index ? productSearch : (item.productName || '')}
                                                        readOnly={isFieldReadOnly(originalData?.items?.[index]?.productName)}
                                                        onChange={(e) => {
                                                            if (isFieldReadOnly(originalData?.items?.[index]?.productName)) return;
                                                            setProductSearch(e.target.value);
                                                            setActiveDropdown('product');
                                                            setActiveItemIndex(index);
                                                            setHighlightedIndex(-1);
                                                            handleItemInputChange(index, null, { target: { name: 'productName', value: e.target.value } });
                                                        }}
                                                        required
                                                        autoComplete="off"
                                                        onFocus={() => {
                                                            if (isFieldReadOnly(originalData?.items?.[index]?.productName)) return;
                                                            setProductSearch('');
                                                            setActiveDropdown('product');
                                                            setActiveItemIndex(index);
                                                            setHighlightedIndex(-1);
                                                        }}
                                                        onKeyDown={(e) => !isFieldReadOnly(originalData?.items?.[index]?.productName) && handleDropdownKeyDown(e, 'product', getFilteredProducts(), handleProductSelect)}
                                                        className={`sale-mgmt-input pr-14 ${item.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.items?.[index]?.productName) ? 'bg-gray-50' : ''}`}
                                                    />
                                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {item.productName && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    handleProductSelect({ _id: '', name: '' });
                                                                    setProductSearch('');
                                                                }}
                                                                className="text-gray-400 hover:text-red-500"
                                                            >
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                if (activeDropdown !== 'product' || activeItemIndex !== index) {
                                                                    setProductSearch('');
                                                                }
                                                                setActiveDropdown(activeDropdown === 'product' && activeItemIndex === index ? null : 'product');
                                                                setActiveItemIndex(index);
                                                            }}
                                                            className="text-gray-300 hover:text-blue-500 transition-colors"
                                                        >
                                                            <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${activeDropdown === 'product' && activeItemIndex === index ? 'rotate-180' : ''}`} />
                                                        </button>
                                                    </div>
                                                    {activeDropdown === 'product' && activeItemIndex === index && getFilteredProducts().length > 0 && (
                                                        <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in fade-in slide-in-from-top-2 duration-200">
                                                            {getFilteredProducts().map((p, idx) => (
                                                                <button
                                                                    key={p._id || `prod-${idx}`}
                                                                    type="button"
                                                                    onClick={() => handleProductSelect(p)}
                                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`w-full px-4 py-2.5 text-left text-sm transition-colors font-medium ${item.productName === p.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                >
                                                                    {p.name}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Order QTY, Delivered QTY, Remain QTY, Total QTY, and Next Remain Display */}
                                            {(() => {
                                                const orderQty = formData.orderNo ? getOrderQtyForBrand(item.productName) : 0;
                                                const totalQty = (item.brandEntries || []).reduce((sum, be) => sum + (parseFloat(be.quantity) || 0), 0);
                                                const totalBag = (item.brandEntries || []).reduce((sum, be) => sum + (parseFloat(be.bag) || 0), 0);
                                                const isBagUom = item.uom === 'BAG';

                                                // Quantity already delivered in other sales for this order (excluding current sale being edited)
                                                const deliveredQty = formData.orderNo ? getDeliveredQtyForOrder(formData.orderNo, item.productName) : 0;

                                                const isReusedOrder = deliveredQty > 0.0001;
                                                const remainQty = orderQty - deliveredQty;
                                                const nextRemain = orderQty - (deliveredQty + totalQty);
                                                const singleRemainQty = orderQty - totalQty;

                                                return (
                                                    <React.Fragment>
                                                        {formData.orderNo && (
                                                            <div className="space-y-1.5 flex-1 min-w-[95px] md:max-w-[140px]">
                                                                <label className="sale-mgmt-item-label">Order QTY</label>
                                                                <div className="h-10 flex items-center justify-center bg-purple-50/50 border border-purple-100 rounded-xl text-sm font-bold text-purple-900 shadow-sm">
                                                                    {Number(orderQty.toFixed(2)).toLocaleString('en-IN')} kg
                                                                </div>
                                                            </div>
                                                        )}

                                                        {formData.orderNo && isReusedOrder && (
                                                            <div className="space-y-1.5 flex-1 min-w-[95px] md:max-w-[140px]">
                                                                <label className="sale-mgmt-item-label">Delivered QTY</label>
                                                                <div className="h-10 flex items-center justify-center bg-cyan-50/60 border border-cyan-200 rounded-xl text-sm font-bold text-cyan-900 shadow-sm">
                                                                    {Number(deliveredQty.toFixed(2)).toLocaleString('en-IN')} kg
                                                                </div>
                                                            </div>
                                                        )}

                                                        {formData.orderNo && isReusedOrder && (
                                                            <div className="space-y-1.5 flex-1 min-w-[95px] md:max-w-[140px]">
                                                                <label className="sale-mgmt-item-label">Remain QTY</label>
                                                                <div className="h-10 flex items-center justify-center bg-amber-50/60 border border-amber-200 rounded-xl text-sm font-bold text-amber-900 shadow-sm">
                                                                    {Number(remainQty.toFixed(2)).toLocaleString('en-IN')} kg
                                                                </div>
                                                            </div>
                                                        )}

                                                        <div className="space-y-1.5 flex-1 min-w-[95px] md:max-w-[140px]">
                                                            <label className="sale-mgmt-item-label">Total QTY</label>
                                                            <div className="h-10 flex flex-col items-center justify-center bg-blue-50/50 border border-blue-100 rounded-xl text-sm font-bold text-blue-900 shadow-sm">
                                                                <span>{Number(totalQty.toFixed(2)).toLocaleString('en-IN')} kg</span>
                                                                {isBagUom && totalBag > 0 && (
                                                                    <span className="text-[10px] text-blue-600 font-semibold -mt-0.5">
                                                                        ({Number(totalBag.toFixed(2)).toLocaleString('en-IN')} bag)
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {formData.orderNo && isReusedOrder && (
                                                            <div className="space-y-1.5 flex-1 min-w-[95px] md:max-w-[140px]">
                                                                <label className="sale-mgmt-item-label">Next Remain</label>
                                                                <div className={`h-10 flex items-center justify-center rounded-xl text-sm font-bold shadow-sm border ${nextRemain < 0 ? 'bg-red-50/60 border-red-200 text-red-600' : nextRemain === 0 ? 'bg-green-50/60 border-green-200 text-green-700' : 'bg-emerald-50/60 border-emerald-200 text-emerald-800'}`}>
                                                                    {Number(nextRemain.toFixed(2)).toLocaleString('en-IN')} kg
                                                                </div>
                                                            </div>
                                                        )}

                                                        {formData.orderNo && !isReusedOrder && (
                                                            <div className="space-y-1.5 flex-1 min-w-[95px] md:max-w-[140px]">
                                                                <label className="sale-mgmt-item-label">Remain QTY</label>
                                                                <div className={`h-10 flex items-center justify-center rounded-xl text-sm font-bold shadow-sm border ${singleRemainQty < 0 ? 'bg-red-50/60 border-red-200 text-red-600' : singleRemainQty === 0 ? 'bg-green-50/60 border-green-200 text-green-700' : 'bg-amber-50/60 border-amber-200 text-amber-800'}`}>
                                                                    {Number(singleRemainQty.toFixed(2)).toLocaleString('en-IN')} kg
                                                                </div>
                                                            </div>
                                                        )}
                                                    </React.Fragment>
                                                );
                                            })()}

                                            {/* UOM Selector for General Sales */}
                                            {saleType !== 'Border' && (
                                                <div className="space-y-1.5 flex-1 md:max-w-[200px]">
                                                    <label className="sale-mgmt-item-label">UOM</label>
                                                    <div className="flex items-center bg-gray-50/50 p-1 rounded-xl border border-gray-100/50 h-10 shadow-inner group/uom">
                                                        <button
                                                            type="button"
                                                            disabled={isFieldReadOnly(originalData?.items?.[index]?.uom)}
                                                            onClick={() => handleItemInputChange(index, null, { target: { name: 'uom', value: 'QTY' } })}
                                                            className={`flex-1 h-full flex items-center justify-center rounded-lg text-xs font-black transition-all duration-200 ${item.uom === 'QTY' || !item.uom ? 'bg-white text-blue-600 shadow-md ring-1 ring-black/5' : 'text-gray-400 hover:text-gray-600'} ${isFieldReadOnly(originalData?.items?.[index]?.uom) ? 'cursor-not-allowed opacity-50' : ''}`}
                                                        >
                                                            QTY
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={isFieldReadOnly(originalData?.items?.[index]?.uom)}
                                                            onClick={() => handleItemInputChange(index, null, { target: { name: 'uom', value: 'BAG' } })}
                                                            className={`flex-1 h-full flex items-center justify-center rounded-lg text-xs font-black transition-all duration-200 ${item.uom === 'BAG' ? 'bg-white text-blue-600 shadow-md ring-1 ring-black/5' : 'text-gray-400 hover:text-gray-600'} ${isFieldReadOnly(originalData?.items?.[index]?.uom) ? 'cursor-not-allowed opacity-50' : ''}`}
                                                        >
                                                            BAG
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {saleType === 'Border' && (
                                            <div className="flex-[3] space-y-4 pt-1">
                                                <div className="hidden md:grid grid-cols-6 gap-4 px-4">
                                                    <div className="sale-mgmt-item-label text-center">UOM</div>
                                                    <div className="sale-mgmt-item-label text-center">Qty</div>
                                                    <div className="sale-mgmt-item-label text-center">Bag</div>
                                                    <div className="sale-mgmt-item-label text-center">Truck</div>
                                                    <div className="sale-mgmt-item-label text-center">Price</div>
                                                    <div className="sale-mgmt-item-label text-center">Total</div>
                                                </div>
                                                {item.brandEntries.map((entry, entryIndex) => (
                                                    <div key={entryIndex} className="grid grid-cols-1 md:grid-cols-6 gap-4 items-center px-4">
                                                        {/* UOM Toggle */}
                                                        <div className="relative">
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block">UOM</label>
                                                            <div className="flex items-center bg-gray-50/50 p-1 rounded-xl border border-gray-100/50 h-10 shadow-inner group/uom">
                                                                <button
                                                                    type="button"
                                                                    disabled={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.uom)}
                                                                    onClick={() => handleItemInputChange(index, entryIndex, { target: { name: 'uom', value: 'QTY' } })}
                                                                    className={`flex-1 h-full flex items-center justify-center rounded-lg text-[10px] font-black transition-all duration-200 ${entry.uom === 'QTY' ? 'bg-white text-blue-600 shadow-md ring-1 ring-black/5' : 'text-gray-400 hover:text-gray-600'} ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.uom) ? 'cursor-not-allowed opacity-50' : ''}`}
                                                                >
                                                                    QTY
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.uom)}
                                                                    onClick={() => handleItemInputChange(index, entryIndex, { target: { name: 'uom', value: 'Truck' } })}
                                                                    className={`flex-1 h-full flex items-center justify-center rounded-lg text-[10px] font-black transition-all duration-200 ${entry.uom === 'Truck' || !entry.uom ? 'bg-white text-blue-600 shadow-md ring-1 ring-black/5' : 'text-gray-400 hover:text-gray-600'} ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.uom) ? 'cursor-not-allowed opacity-50' : ''}`}
                                                                >
                                                                    TRUCK
                                                                </button>
                                                            </div>
                                                        </div>
                                                        <div>
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Qty</label>
                                                            <input autoComplete="off" type="number" name="quantity" value={entry.quantity} onChange={(e) => handleItemInputChange(index, entryIndex, e)} readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.quantity)} placeholder="0" required className={`sale-mgmt-input !px-2 !text-[13px] font-black text-gray-900 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.quantity) ? 'bg-gray-50' : ''}`} />
                                                        </div>
                                                        <div>
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Bag</label>
                                                            <input autoComplete="off" type="number" name="bag" value={entry.bag} onChange={(e) => handleItemInputChange(index, entryIndex, e)} readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.bag)} placeholder="0" className={`sale-mgmt-input !px-2 !text-[13px] font-bold text-blue-600 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.bag) ? 'bg-gray-50' : ''}`} />
                                                        </div>
                                                        <div>
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Truck</label>
                                                            <input autoComplete="off" type="number" name="truck" value={entry.truck || ''} onChange={(e) => handleItemInputChange(index, entryIndex, e)} readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.truck)} placeholder="0" required className={`sale-mgmt-input !px-2 !text-[13px] font-bold text-gray-600 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.truck) ? 'bg-gray-50' : ''}`} />
                                                        </div>
                                                        <div>
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Price</label>
                                                            <input autoComplete="off" type="number" name="unitPrice" value={entry.unitPrice} onChange={(e) => handleItemInputChange(index, entryIndex, e)} readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.unitPrice)} placeholder="0" className={`sale-mgmt-input !px-2 !text-[13px] font-bold text-gray-600 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.unitPrice) ? 'bg-gray-50' : ''}`} />
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            <div className="flex-1">
                                                                <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Total</label>
                                                                <div className="h-10 flex items-center justify-center bg-white/50 border border-gray-200/60 rounded-lg backdrop-blur-sm text-[13px] font-black text-blue-600">
                                                                    {parseFloat(entry.totalAmount || 0).toLocaleString('en-IN')}
                                                                </div>
                                                            </div>
                                                            <div className="flex flex-row gap-1 items-center justify-center">
                                                                {entryIndex === item.brandEntries.length - 1 && (isFullAdmin || canEdit || !editingId) && (
                                                                    <button type="button" onClick={() => addBrandEntry(index)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-all active:scale-90" title="Add Brand"><span className="text-xl font-bold">+</span></button>
                                                                )}
                                                                {item.brandEntries.length > 1 && (isFullAdmin || canEdit || !editingId) && (
                                                                    <button type="button" onClick={() => removeBrandEntry(index, entryIndex)} className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition-all active:scale-90" title="Remove Brand"><TrashIcon className="w-3.5 h-3.5" /></button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {saleType !== 'Border' && (
                                            <div className="space-y-1">
                                                {/* Header Row for Brands (Hidden on Mobile) */}
                                                <div className="hidden md:grid grid-cols-12 gap-4 px-6 py-1 border border-transparent">
                                                    <div className="col-span-2 sale-mgmt-item-label text-center">Brand</div>
                                                    <div className="sale-mgmt-item-label text-center">Warehouse</div>
                                                    <div className="col-span-2 sale-mgmt-item-label text-center">LC No <span className="text-red-500">*</span></div>
                                                    <div className="sale-mgmt-item-label text-center">Inhouse</div>
                                                    <div className="sale-mgmt-item-label text-center leading-tight">Saleable Wh Stock ({item.uom === 'BAG' ? 'BAG' : 'KG'})</div>
                                                    <div className="sale-mgmt-item-label text-center">Bag</div>
                                                    <div className="sale-mgmt-item-label text-center">Qty</div>
                                                    <div className="sale-mgmt-item-label text-center">Price</div>
                                                    <div className="col-span-2 sale-mgmt-item-label text-center">Total</div>
                                                </div>

                                                {item.brandEntries.map((entry, entryIndex) => {
                                                    const cleanBrand = (entry.brand || entry.brandName || '').trim().toLowerCase();
                                                    const nextEntry = item.brandEntries[entryIndex + 1];
                                                    const nextBrand = (nextEntry?.brand || nextEntry?.brandName || '').trim().toLowerCase();
                                                    const isLastOfBrand = cleanBrand && cleanBrand !== nextBrand;
                                                    const sameBrandEntries = cleanBrand ? item.brandEntries.filter(e => (e.brand || e.brandName || '').trim().toLowerCase() === cleanBrand) : [];
                                                    const showSubtotal = isLastOfBrand && sameBrandEntries.length > 1;

                                                    let totalQty = 0;
                                                    let totalBag = 0;
                                                    let totalAmount = 0;
                                                    if (showSubtotal) {
                                                        totalQty = sameBrandEntries.reduce((sum, e) => sum + (parseFloat(e.quantity) || 0), 0);
                                                        totalBag = sameBrandEntries.reduce((sum, e) => sum + (parseFloat(e.bag) || 0), 0);
                                                        totalAmount = sameBrandEntries.reduce((sum, e) => sum + (parseFloat(e.totalAmount) || 0), 0);
                                                    }

                                                    return (
                                                        <React.Fragment key={entryIndex}>
                                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-4 items-center px-3 md:px-6 group/entry transition-all hover:bg-gray-50/50 rounded-xl py-2 md:py-1.5 border border-transparent hover:border-gray-100/50 relative">

                                                        {/* Brand Selection */}
                                                        <div className="col-span-1 md:col-span-2 space-y-1 relative brand-dropdown-container">
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block">Brand</label>
                                                            <div className="relative">
                                                                <input
                                                                    type="text"
                                                                    placeholder={entry.brandName || "Brand"}
                                                                    value={activeDropdown === 'brand' && activeItemIndex === index && activeEntryIndex === entryIndex ? brandSearch : (entry.brandName || '')}
                                                                    readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.brandName)}
                                                                    onChange={(e) => {
                                                                        if (isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.brandName)) return;
                                                                        setBrandSearch(e.target.value);
                                                                        setActiveDropdown('brand');
                                                                        setActiveItemIndex(index);
                                                                        setActiveEntryIndex(entryIndex);
                                                                        setHighlightedIndex(-1);
                                                                        handleItemInputChange(index, entryIndex, { target: { name: 'brandName', value: e.target.value } });
                                                                    }}
                                                                    autoComplete="off"
                                                                    onFocus={() => {
                                                                        if (isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.brandName)) return;
                                                                        setActiveDropdown('brand');
                                                                        setActiveItemIndex(index);
                                                                        setActiveEntryIndex(entryIndex);
                                                                        setBrandSearch(entry.brandName || '');
                                                                        setHighlightedIndex(-1);
                                                                    }}
                                                                    onKeyDown={(e) => !isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.brandName) && handleDropdownKeyDown(e, 'brand', getFilteredBrands(), handleBrandSelect)}
                                                                    className={`sale-mgmt-input pr-10 !text-xs ${entry.brandName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.brandName) ? 'bg-gray-50' : ''}`}
                                                                />
                                                                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                                                    {entry.brandName && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                handleBrandSelect({ _id: '', brandName: '' });
                                                                                setBrandSearch('');
                                                                            }}
                                                                            className="text-gray-400 hover:text-red-500"
                                                                        >
                                                                            <XIcon className="w-3.5 h-3.5" />
                                                                        </button>
                                                                    )}
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setActiveDropdown(activeDropdown === 'brand' && activeItemIndex === index && activeEntryIndex === entryIndex ? null : 'brand');
                                                                            setActiveItemIndex(index);
                                                                            setActiveEntryIndex(entryIndex);
                                                                        }}
                                                                        className="text-gray-300 hover:text-blue-500 transition-colors"
                                                                    >
                                                                        <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeDropdown === 'brand' && activeItemIndex === index && activeEntryIndex === entryIndex ? 'rotate-180' : ''}`} />
                                                                    </button>
                                                                </div>
                                                            </div>
                                                            {activeDropdown === 'brand' && activeItemIndex === index && activeEntryIndex === entryIndex && getFilteredBrands().length > 0 && (
                                                                <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in fade-in slide-in-from-top-1 duration-200">
                                                                    {getFilteredBrands().map((sb, idx) => (
                                                                        <button
                                                                            key={idx}
                                                                            type="button"
                                                                            onClick={() => handleBrandSelect(sb)}
                                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                                            className={`w-full px-4 py-2 text-left text-xs font-medium transition-colors ${entry.brandName === sb ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                        >
                                                                            {sb}
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>

                                                        {/* Warehouse Selection */}
                                                        <div className="col-span-1 md:col-span-1">
                                                            <div className="space-y-1 relative warehouse-dropdown-container">
                                                                <label className="md:hidden sale-mgmt-item-label mb-1 block">Warehouse</label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="text"
                                                                        placeholder={entry.warehouseName || "Warehouse"}
                                                                        value={activeDropdown === 'warehouse' && activeItemIndex === index && activeEntryIndex === entryIndex ? warehouseSearch : (entry.warehouseName || '')}
                                                                        readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.warehouseName)}
                                                                        onChange={(e) => {
                                                                            if (isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.warehouseName)) return;
                                                                            setWarehouseSearch(e.target.value);
                                                                            setActiveDropdown('warehouse');
                                                                            setActiveItemIndex(index);
                                                                            setActiveEntryIndex(entryIndex);
                                                                            setHighlightedIndex(-1);
                                                                            handleItemInputChange(index, entryIndex, { target: { name: 'warehouseName', value: e.target.value } });
                                                                        }}
                                                                        autoComplete="off"
                                                                        onFocus={() => {
                                                                            if (isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.warehouseName)) return;
                                                                            setActiveDropdown('warehouse');
                                                                            setActiveItemIndex(index);
                                                                            setActiveEntryIndex(entryIndex);
                                                                            setWarehouseSearch(entry.warehouseName || '');
                                                                            setHighlightedIndex(-1);
                                                                        }}
                                                                        onKeyDown={(e) => !isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.warehouseName) && handleDropdownKeyDown(e, 'warehouse', getFilteredWarehouses(), handleWarehouseSelect)}
                                                                        className={`sale-mgmt-input pr-10 !text-xs ${entry.warehouseName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.warehouseName) ? 'bg-gray-50' : ''}`}
                                                                    />
                                                                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                                                        {entry.warehouseName && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => {
                                                                                    handleWarehouseSelect({ _id: '', whName: '' });
                                                                                    setWarehouseSearch('');
                                                                                }}
                                                                                className="text-gray-400 hover:text-red-500"
                                                                            >
                                                                                <XIcon className="w-3.5 h-3.5" />
                                                                            </button>
                                                                        )}
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setActiveDropdown(activeDropdown === 'warehouse' && activeItemIndex === index && activeEntryIndex === entryIndex ? null : 'warehouse');
                                                                                setActiveItemIndex(index);
                                                                                setActiveEntryIndex(entryIndex);
                                                                            }}
                                                                            className="text-gray-300 hover:text-blue-500 transition-colors"
                                                                        >
                                                                            <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeDropdown === 'warehouse' && activeItemIndex === index && activeEntryIndex === entryIndex ? 'rotate-180' : ''}`} />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                                {activeDropdown === 'warehouse' && activeItemIndex === index && activeEntryIndex === entryIndex && getFilteredWarehouses().length > 0 && (
                                                                    <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1">
                                                                        {getFilteredWarehouses().map((w, idx) => (
                                                                            <button
                                                                                key={w._id || `wh-${idx}`}
                                                                                type="button"
                                                                                onClick={() => handleWarehouseSelect(w)}
                                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                                className={`w-full px-4 py-2 text-left text-xs font-medium transition-colors ${entry.warehouseName === w.whName ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                            >
                                                                                {w.whName}
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* LC No Selection */}
                                                        <div className="col-span-1 md:col-span-2 space-y-1 relative lc-dropdown-container">
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block">LC No <span className="text-red-500">*</span></label>
                                                            <div className="relative">
                                                                <input
                                                                    type="text"
                                                                    placeholder={entry.lcNo || "LC No"}
                                                                    value={activeDropdown === 'lcNo' && activeItemIndex === index && activeEntryIndex === entryIndex ? lcSearch : (entry.lcNo || '')}
                                                                    readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.lcNo)}
                                                                    required
                                                                    onChange={(e) => {
                                                                        if (isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.lcNo)) return;
                                                                        setLcSearch(e.target.value);
                                                                        setActiveDropdown('lcNo');
                                                                        setActiveItemIndex(index);
                                                                        setActiveEntryIndex(entryIndex);
                                                                        setHighlightedIndex(-1);
                                                                        handleItemInputChange(index, entryIndex, { target: { name: 'lcNo', value: e.target.value } });
                                                                    }}
                                                                    autoComplete="off"
                                                                    onFocus={() => {
                                                                        if (isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.lcNo)) return;
                                                                        setActiveDropdown('lcNo');
                                                                        setActiveItemIndex(index);
                                                                        setActiveEntryIndex(entryIndex);
                                                                        setLcSearch(entry.lcNo || '');
                                                                        setHighlightedIndex(-1);
                                                                    }}
                                                                    onKeyDown={(e) => !isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.lcNo) && handleDropdownKeyDown(e, 'lcNo', getFilteredLCs(index, entryIndex), handleLcSelect)}
                                                                    className={`sale-mgmt-input pr-10 !text-xs ${entry.lcNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'} ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.lcNo) ? 'bg-gray-50' : ''}`}
                                                                />
                                                                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                                                    {entry.lcNo && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setActiveItemIndex(index);
                                                                                setActiveEntryIndex(entryIndex);
                                                                                handleLcSelect(null, index, entryIndex);
                                                                            }}
                                                                            className="text-gray-400 hover:text-red-500"
                                                                        >
                                                                            <XIcon className="w-3.5 h-3.5" />
                                                                        </button>
                                                                    )}
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setActiveDropdown(activeDropdown === 'lcNo' && activeItemIndex === index && activeEntryIndex === entryIndex ? null : 'lcNo');
                                                                            setActiveItemIndex(index);
                                                                            setActiveEntryIndex(entryIndex);
                                                                        }}
                                                                        className="text-gray-300 hover:text-blue-500 transition-colors"
                                                                    >
                                                                        <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform duration-200 ${activeDropdown === 'lcNo' && activeItemIndex === index && activeEntryIndex === entryIndex ? 'rotate-180' : ''}`} />
                                                                    </button>
                                                                </div>
                                                            </div>
                                                            {activeDropdown === 'lcNo' && activeItemIndex === index && activeEntryIndex === entryIndex && getFilteredLCs(index, entryIndex).length > 0 && (
                                                                <div className="absolute z-[70] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in fade-in slide-in-from-top-1 duration-200">
                                                                    {getFilteredLCs(index, entryIndex).map((lc, idx) => (
                                                                        <button
                                                                            key={lc._id || `lc-${idx}`}
                                                                            type="button"
                                                                            onClick={() => handleLcSelect(lc, index, entryIndex)}
                                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                                            className={`w-full px-4 py-2 text-left text-xs font-medium transition-colors ${entry.lcNo === lc.lcNo ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                        >
                                                                            <div className="flex flex-col">
                                                                                <span className="font-bold text-[11px]">{lc.lcNo}</span>
                                                                                <span className="text-[9px] text-gray-500">
                                                                                    {(() => {
                                                                                        const lcProds = getLcProductNames(lc);
                                                                                        const dispNames = lcProds.map(pName => {
                                                                                            const matched = products.find(p =>
                                                                                                (p.name || '').toLowerCase().trim() === (pName || '').toLowerCase().trim() ||
                                                                                                (p.ipName || '').toLowerCase().trim() === (pName || '').toLowerCase().trim()
                                                                                            );
                                                                                            return matched ? matched.name : pName;
                                                                                        }).filter(Boolean);
                                                                                        const prodStr = dispNames.length > 0 ? Array.from(new Set(dispNames)).join(', ') : (lc.productName || '');
                                                                                        return [lc.importerName, prodStr].filter(Boolean).join(' | ');
                                                                                    })()}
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
                                                                {entry.inhouseQty || '0'}
                                                            </div>
                                                        </div>

                                                        {/* Wh Stock */}
                                                        <div className="col-span-1 md:col-span-1">
                                                            <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block text-center leading-tight">Saleable Wh Stock ({item.uom === 'BAG' ? 'BAG' : 'KG'})</label>
                                                            {(() => {
                                                                const currentBrand = (entry.brand || entry.brandName || '').trim().toLowerCase();
                                                                const currentWh = (entry.warehouseName || '').trim().toLowerCase();
                                                                const currentProd = (item.productName || '').trim().toLowerCase();
                                                                const currentLc = (entry.lcNo || '').trim().toLowerCase();

                                                                // 1. Determine base warehouse stock for this brand + warehouse + LC
                                                                let baseWhStock = parseFloat(entry.warehouseQty) || 0;
                                                                if (baseWhStock === 0 && currentBrand) {
                                                                    for (let pIdx = 0; pIdx < (formData.items || []).length; pIdx++) {
                                                                        const it = formData.items[pIdx];
                                                                        if (!it) continue;
                                                                        const itProd = (it.productName || '').trim().toLowerCase();
                                                                        if (currentProd && itProd && currentProd !== itProd) continue;
                                                                        for (const be of (it.brandEntries || [])) {
                                                                            const b = (be.brand || be.brandName || '').trim().toLowerCase();
                                                                            const w = (be.warehouseName || '').trim().toLowerCase();
                                                                            const l = (be.lcNo || '').trim().toLowerCase();
                                                                            const sameBrand = b === currentBrand;
                                                                            const sameWh = (!currentWh || !w || currentWh === w);
                                                                            const sameLc = currentLc ? (l === currentLc) : (!l);
                                                                            if (sameBrand && sameWh && sameLc) {
                                                                                const whVal = parseFloat(be.warehouseQty) || 0;
                                                                                if (whVal > 0) {
                                                                                    baseWhStock = whVal;
                                                                                    break;
                                                                                }
                                                                            }
                                                                        }
                                                                        if (baseWhStock > 0) break;
                                                                    }
                                                                }

                                                                // 2. Sum up quantities from prior rows matching the exact same brand + warehouse + LC
                                                                let priorQty = 0;
                                                                for (let pIdx = 0; pIdx <= index; pIdx++) {
                                                                    const it = formData.items[pIdx];
                                                                    if (!it) continue;
                                                                    const itProd = (it.productName || '').trim().toLowerCase();
                                                                    if (currentProd && itProd && currentProd !== itProd) continue;

                                                                    const bEntries = it.brandEntries || [];
                                                                    const maxEIdx = (pIdx === index) ? entryIndex : bEntries.length;
                                                                    for (let eIdx = 0; eIdx < maxEIdx; eIdx++) {
                                                                        const prevEntry = bEntries[eIdx];
                                                                        if (!prevEntry) continue;
                                                                        const prevBrand = (prevEntry.brand || prevEntry.brandName || '').trim().toLowerCase();
                                                                        const prevWh = (prevEntry.warehouseName || '').trim().toLowerCase();
                                                                        const prevLc = (prevEntry.lcNo || '').trim().toLowerCase();

                                                                        const sameBrand = currentBrand && prevBrand === currentBrand;
                                                                        const sameWh = (!currentWh || !prevWh || currentWh === prevWh);
                                                                        const sameLc = currentLc ? (prevLc === currentLc) : (!prevLc);

                                                                        if (sameBrand && sameWh && sameLc) {
                                                                            const prevVal = (item.uom === 'BAG')
                                                                                ? (parseFloat(prevEntry.bag) || 0)
                                                                                : (parseFloat(prevEntry.quantity) || 0);
                                                                            priorQty += prevVal;
                                                                        }
                                                                    }
                                                                }

                                                                // 3. Current row's entered quantity
                                                                const subVal = item.uom === 'BAG' ? (parseFloat(entry.bag) || 0) : (parseFloat(entry.quantity) || 0);

                                                                // 4. Starting stock from prior rows, and display stock after current row's qty
                                                                const startingWhStock = baseWhStock - priorQty;
                                                                const displayVal = Number((startingWhStock - subVal).toFixed(2));

                                                                return (
                                                                    <div className={`w-full h-10 flex items-center justify-center bg-white/50 border border-gray-200/60 rounded-lg backdrop-blur-sm text-[13px] font-bold ${displayVal < 0 ? 'text-red-600' : 'text-gray-900'}`}>
                                                                        {displayVal}
                                                                    </div>
                                                                );
                                                            })()}
                                                        </div>

                                                        {/* Bag */}
                                                        <div className="col-span-1 md:col-span-1">
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Bag</label>
                                                            <input autoComplete="off"
                                                                type="number"
                                                                name="bag"
                                                                value={entry.bag}
                                                                readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.bag)}
                                                                onChange={(e) => handleItemInputChange(index, entryIndex, e)}
                                                                placeholder="0"
                                                                className={`sale-mgmt-input !px-2 !text-[13px] font-bold text-blue-600 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.bag) ? 'bg-gray-50' : ''}`}
                                                            />
                                                        </div>

                                                        {/* Quantity */}
                                                        <div className="col-span-1 md:col-span-1">
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Qty</label>
                                                            <input autoComplete="off"
                                                                type="number"
                                                                name="quantity"
                                                                value={entry.quantity}
                                                                readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.quantity)}
                                                                onChange={(e) => handleItemInputChange(index, entryIndex, e)}
                                                                placeholder="0"
                                                                required
                                                                className={`sale-mgmt-input !px-2 !text-[13px] font-black text-gray-900 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.quantity) ? 'bg-gray-50' : ''}`}
                                                            />
                                                        </div>

                                                        {/* Unit Price */}
                                                        <div className="col-span-1 md:col-span-1">
                                                            <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Price</label>
                                                            <input autoComplete="off"
                                                                type="number"
                                                                name="unitPrice"
                                                                value={entry.unitPrice}
                                                                readOnly={isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.unitPrice)}
                                                                onChange={(e) => handleItemInputChange(index, entryIndex, e)}
                                                                placeholder="0"
                                                                className={`sale-mgmt-input !px-2 !text-[13px] font-bold text-gray-600 text-center ${isFieldReadOnly(originalData?.items?.[index]?.brandEntries?.[entryIndex]?.unitPrice) ? 'bg-gray-50' : ''}`}
                                                            />
                                                        </div>

                                                        {/* Total + Add/Remove */}
                                                        <div className="col-span-1 md:col-span-2 flex items-center gap-1.5">
                                                            <div className="flex-1 min-w-0">
                                                                <label className="md:hidden sale-mgmt-item-label mb-1 block text-center">Total</label>
                                                                <div className="w-full h-10 flex items-center justify-center bg-white/50 border border-gray-200/60 rounded-lg backdrop-blur-sm text-[13px] font-black text-blue-600 truncate px-1">
                                                                    {parseFloat(entry.totalAmount || 0).toLocaleString('en-IN')}
                                                                </div>
                                                            </div>
                                                            <div className="flex flex-row items-center gap-0.5 shrink-0 self-end mb-1 md:self-auto md:mb-0">
                                                                {(entryIndex === item.brandEntries.length - 1 && (isFullAdmin || canEdit || !editingId)) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => addBrandEntry(index)}
                                                                        className="p-1 text-blue-600 hover:bg-blue-50 rounded-full transition-all active:scale-95 hover:scale-110"
                                                                        title="Add Brand"
                                                                    >
                                                                        <span className="text-xl font-black">+</span>
                                                                    </button>
                                                                )}
                                                                {(item.brandEntries.length > 1 && (isFullAdmin || canEdit || !editingId)) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => removeBrandEntry(index, entryIndex)}
                                                                        className="p-1 text-gray-300 hover:text-red-500 transition-all opacity-0 group-hover/entry:opacity-100"
                                                                        title="Remove Brand"
                                                                    >
                                                                        <TrashIcon className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {showSubtotal && (
                                                        <React.Fragment>
                                                            {/* Desktop Subtotal Line */}
                                                            <div className="hidden md:grid grid-cols-12 gap-4 items-center px-6 py-2 my-1.5 bg-gradient-to-r from-blue-50/80 via-indigo-50/40 to-blue-50/80 rounded-xl border border-blue-200/90 shadow-xs">
                                                                <div className="col-span-2 text-center text-xs font-black text-blue-950 uppercase tracking-wider truncate">
                                                                    {entry.brand || entry.brandName} Total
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
                                                                    ৳{Number(totalAmount.toFixed(2)).toLocaleString('en-IN')}
                                                                </div>
                                                            </div>

                                                            {/* Mobile Subtotal Line */}
                                                            <div className="md:hidden flex justify-between items-center px-4 py-2.5 my-1.5 bg-blue-50/90 border border-blue-200 rounded-xl text-xs font-bold text-blue-950 shadow-xs">
                                                                <span className="uppercase tracking-wider font-extrabold text-blue-950">
                                                                    {entry.brand || entry.brandName} Total:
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
                                                                </div>
                                                            </div>
                                                        </React.Fragment>
                                                    )}
                                                </React.Fragment>
                                            );
                                        })}
                                            </div>
                                        )}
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

                                    // Brand + LC combinations already selected in this product
                                    const selectedBrandLcs = new Set(
                                        brandEntries
                                            .filter(e => (e.brandName || e.brand) && e.lcNo)
                                            .map(e => `${norm(e.brandName || e.brand)}:::${(e.lcNo || '').trim().toLowerCase()}`)
                                    );

                                    // Entries that still need an LC
                                    const entriesNeedingLc = brandEntries.filter(e => {
                                        const bName = norm(e.brandName || e.brand);
                                        return bName && !(e.lcNo && e.lcNo.trim());
                                    });

                                    // If all brand rows already have an LC selected, hide table for this product
                                    if (entriesNeedingLc.length === 0) return null;

                                    // Collect effective brand list based on each entry's selected warehouse (or all warehouses if no warehouse selected)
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

                                            const bLc = (b.lcNo || '').trim().toLowerCase();
                                            const effBLc = isPlaceholderLc(bLc) ? '0000' : bLc;
                                            // Hide specific LC if this exact brand + LC combination has already been selected in this product
                                            if (effBLc && selectedBrandLcs.has(`${bBrand}:::${effBLc}`)) return;

                                            // Prevent duplicate display if multiple entries have the same brand and warehouse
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
                                                                                                setActiveItemIndex(productIndex);
                                                                                                setActiveEntryIndex(entryIndex);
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
                                                                                    <span className={`text-sm px-3.5 py-1 rounded-xl font-black border inline-block ${salQty < 0 ? 'text-purple-900 bg-purple-50/60 border-purple-100/60' : 'text-teal-900 bg-teal-50/70 border-teal-200/60'}`}>
                                                                                        {Math.round(salQty).toLocaleString('en-US')}
                                                                                    </span>
                                                                                </td>
                                                                                <td className="px-5 py-3 text-center whitespace-nowrap align-middle">
                                                                                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                                                                                        isPreSold
                                                                                            ? 'bg-blue-50 text-blue-600 border border-blue-100'
                                                                                            : isPreOrder
                                                                                                ? 'bg-purple-50 text-purple-700 border border-purple-100'
                                                                                                : isInStock
                                                                                                    ? 'bg-emerald-50 text-emerald-600 border border-emerald-100'
                                                                                                    : 'bg-red-50 text-red-600 border border-red-100'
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
                                                                        Total:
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
                                                                                isPreSold ? 'bg-blue-50 text-blue-600 border border-blue-100' :
                                                                                isPreOrder ? 'bg-purple-50 text-purple-700 border border-purple-100' :
                                                                                isInStock ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' :
                                                                                'bg-red-50 text-red-600 border border-red-100'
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
                                                                                        setActiveItemIndex(productIndex);
                                                                                        setActiveEntryIndex(entryIndex);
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

                            {/* Invoice Summary */}
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-6 col-span-2 pt-4 bg-blue-50/50 p-6 rounded-2xl border border-blue-100/50 mt-4 overflow-hidden">
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-gray-700">Discount</label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold">৳</span>
                                        <input autoComplete="off"
                                            type="number"
                                            name="discount"
                                            value={formData.discount}
                                            readOnly={isFieldReadOnly(originalData?.discount)}
                                            onChange={handleInputChange}
                                            className={`w-full pl-8 pr-4 py-2.5 bg-white border border-orange-200 rounded-xl focus:ring-4 focus:ring-orange-500/10 focus:border-orange-500 outline-none transition-all font-bold text-orange-700 ${isFieldReadOnly(originalData?.discount) ? 'bg-gray-50' : ''}`}
                                            placeholder="0"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-gray-700">Grand Total</label>
                                    <div className="text-2xl font-black text-gray-900">৳ {parseFloat(formData.totalAmount).toLocaleString('en-IN')}</div>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-gray-700">Truck Fare</label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold">৳</span>
                                        <input autoComplete="off"
                                            type="number"
                                            name="paidAmount"
                                            value={formData.paidAmount}
                                            readOnly={isFieldReadOnly(originalData?.paidAmount)}
                                            onChange={handleInputChange}
                                            className={`w-full pl-8 pr-4 py-2.5 bg-white border border-blue-200 rounded-xl focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all font-bold text-blue-700 ${isFieldReadOnly(originalData?.paidAmount) ? 'bg-gray-50' : ''}`}
                                            placeholder="0"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-gray-700">Balance</label>
                                    <div className={`text-2xl font-black ${parseFloat(formData.dueAmount) > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                        ৳ {parseFloat(formData.dueAmount).toLocaleString('en-IN')}
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-gray-700">Status</label>
                                    <div className="relative">
                                        <select
                                            name="status"
                                            value={(formData.status === 'accepted' || formData.status === 'Complete') ? 'Complete' : 'Pending'}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                const newStatus = val === 'Complete' ? 'accepted' : 'Pending';
                                                setFormData(prev => ({
                                                    ...prev,
                                                    status: newStatus
                                                }));
                                            }}
                                            className={`w-full pl-4 pr-10 py-2.5 bg-white border rounded-xl font-bold text-sm outline-none transition-all cursor-pointer appearance-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 ${(formData.status === 'accepted' || formData.status === 'Complete')
                                                ? 'border-emerald-300 text-emerald-700 bg-emerald-50/50'
                                                : 'border-amber-300 text-amber-700 bg-amber-50/50'
                                                }`}
                                        >
                                            <option value="Pending" className="text-amber-700 font-bold">Pending</option>
                                            <option value="Complete" className="text-emerald-700 font-bold">Complete</option>
                                        </select>
                                        <ChevronDownIcon className="w-4 h-4 text-gray-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                    </div>
                                </div>

                                {/* LC Allocation & Sales Tracking Summary */}
                                {selectedLcSummaries && selectedLcSummaries.length > 0 && (
                                    <div className="col-span-full pt-4 mt-1 border-t border-blue-100/70">
                                        <div className="space-y-3">
                                            {selectedLcSummaries.map((summary, idx) => {
                                                const isWarning = summary.exceedsLc;
                                                return (
                                                    <div 
                                                        key={summary.lcNo || idx}
                                                        className={`bg-white/95 backdrop-blur-sm border rounded-2xl p-4 shadow-sm transition-all ${isWarning ? 'border-red-300 ring-2 ring-red-400/20' : 'border-blue-200/90'}`}
                                                    >
                                                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-gray-100">
                                                            <div className="flex items-center flex-wrap gap-2">
                                                                <span className={`inline-flex items-center justify-center px-2 py-0.5 rounded-lg text-white font-black text-xs tracking-wider ${isWarning ? 'bg-red-600' : 'bg-blue-600'}`}>
                                                                    LC
                                                                </span>
                                                                <span className="text-sm font-black text-gray-900 tracking-tight">
                                                                    {summary.lcNo}
                                                                </span>
                                                                {summary.productName && (
                                                                    <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                                                                        {summary.productName}
                                                                    </span>
                                                                )}
                                                                {summary.importerName && (
                                                                    <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100">
                                                                        {summary.importerName}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                                                                Live LC Balance
                                                            </div>
                                                        </div>

                                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                                            {/* LC QTY */}
                                                            <div className="bg-gradient-to-br from-blue-50/80 to-indigo-50/50 rounded-xl p-3 border border-blue-100/90 flex flex-col justify-between">
                                                                <div>
                                                                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 mb-1">
                                                                        LC QTY
                                                                    </div>
                                                                    <div className="text-lg font-black text-gray-900">
                                                                        {summary.lcTotalKg.toLocaleString('en-IN')} <span className="text-xs font-bold text-gray-500">KG</span>
                                                                    </div>
                                                                    <div className="text-[11px] font-medium text-gray-500 mt-0.5">
                                                                        ≈ {summary.lcTotalMt.toLocaleString('en-IN', { maximumFractionDigits: 3 })} MT
                                                                    </div>
                                                                </div>
                                                                <div className="text-[10px] text-gray-500 mt-2 pt-1.5 border-t border-blue-100/70 flex items-center justify-between">
                                                                    <span>LC Quota</span>
                                                                    <span className="font-semibold text-blue-700">Avail: {summary.availableBeforeSaleKg.toLocaleString('en-IN')} KG</span>
                                                                </div>
                                                            </div>

                                                            {/* Sale. Qty */}
                                                            <div className="bg-gradient-to-br from-amber-50/80 to-orange-50/50 rounded-xl p-3 border border-amber-100/90 flex flex-col justify-between">
                                                                <div>
                                                                    <div className="flex items-center justify-between mb-1">
                                                                        <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                                                                            Sale. Qty
                                                                        </div>
                                                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                                                            Using this LC
                                                                        </span>
                                                                    </div>
                                                                    <div className="text-lg font-black text-gray-900">
                                                                        {summary.totalSoldKg.toLocaleString('en-IN')} <span className="text-xs font-bold text-gray-500">KG</span>
                                                                    </div>
                                                                    <div className="text-[11px] font-medium text-gray-500 mt-0.5">
                                                                        ≈ {summary.totalSoldMt.toLocaleString('en-IN', { maximumFractionDigits: 3 })} MT
                                                                    </div>
                                                                </div>
                                                                <div className="text-[10px] text-gray-500 mt-2 pt-1.5 border-t border-amber-100/70 flex items-center justify-between">
                                                                    <span>Total sale qty using this LC</span>
                                                                </div>
                                                            </div>

                                                            {/* After Sale */}
                                                            <div className={`bg-gradient-to-br ${isWarning ? 'from-rose-50 to-red-100/60 border-red-300' : 'from-indigo-50/80 to-blue-50/50 border-indigo-200/90'} rounded-xl p-3 border flex flex-col justify-between`}>
                                                                <div>
                                                                    <div className="flex items-center justify-between mb-1">
                                                                        <div className={`text-[11px] font-bold uppercase tracking-wider ${isWarning ? 'text-red-700' : 'text-indigo-700'}`}>
                                                                            After Sale
                                                                        </div>
                                                                        {summary.currentSaleQty > 0 && (
                                                                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${isWarning ? 'bg-red-100 text-red-700 border border-red-200' : 'bg-indigo-100 text-indigo-800 border border-indigo-200'}`}>
                                                                                +{summary.currentSaleQty.toLocaleString('en-IN')} KG (This Entry)
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div className={`text-lg font-black ${isWarning ? 'text-red-600' : 'text-indigo-950'}`}>
                                                                        {summary.afterThisSaleKg.toLocaleString('en-IN')} <span className="text-xs font-bold text-gray-500">KG</span>
                                                                    </div>
                                                                    <div className={`text-[11px] font-medium ${isWarning ? 'text-red-500 font-bold' : 'text-gray-500'} mt-0.5`}>
                                                                        ≈ {summary.afterThisSaleMt.toLocaleString('en-IN', { maximumFractionDigits: 3 })} MT
                                                                    </div>
                                                                </div>
                                                                <div className={`text-[10px] font-semibold mt-2 pt-1.5 border-t ${isWarning ? 'text-red-600 border-red-200/70' : 'text-emerald-700 border-indigo-100/70'} flex items-center justify-between`}>
                                                                    {isWarning ? (
                                                                        <>
                                                                            <span>Deficit:</span>
                                                                            <span>-{summary.excessKg.toLocaleString('en-IN')} KG (Exceeds LC)</span>
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <span>Balance:</span>
                                                                            <span className="font-bold text-emerald-700">{summary.remainingKg.toLocaleString('en-IN')} KG</span>
                                                                        </>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        {/* Warning banner when new sales qty exceeds LC quantity */}
                                                        {summary.exceedsLc && (
                                                            <div className="mt-3 p-3 bg-red-50/95 border border-red-300 rounded-xl flex items-start gap-2.5 text-red-800 shadow-sm animate-pulse">
                                                                <svg className="w-5 h-5 text-red-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                                                </svg>
                                                                <div className="flex-1">
                                                                    <div className="text-xs font-black text-red-700 uppercase tracking-wide">
                                                                        Warning: Sales Exceeds LC Quantity!
                                                                    </div>
                                                                    <div className="text-xs font-semibold text-red-600 mt-0.5">
                                                                        Total sales after this entry ({summary.afterThisSaleKg.toLocaleString('en-IN')} KG) exceeds LC Quantity ({summary.lcTotalKg.toLocaleString('en-IN')} KG) by <span className="underline font-black">{summary.excessKg.toLocaleString('en-IN')} KG</span> (≈ {summary.excessMt.toLocaleString('en-IN', { maximumFractionDigits: 3 })} MT).
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                <div className="col-span-full flex flex-col items-center justify-center border-t border-blue-100/60 pt-4 mt-2 gap-3 w-full text-center">
                                    {submitStatus === 'success' && (
                                        <p className="text-green-600 font-medium flex items-center justify-center animate-bounce">
                                            <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>
                                            Sale saved successfully!
                                        </p>
                                    )}
                                    {submitStatus === 'error' && (
                                        <p className="text-red-600 font-medium flex items-center justify-center">
                                            <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                                            {submitError || 'Failed to save sale. Please try again.'}
                                        </p>
                                    )}
                                    {(() => {
                                        if (saleType === 'Border') return null;
                                        const runningStockMap = new Map();
                                        (formData.items || []).forEach(it => {
                                            const p = (it.productName || '').trim().toLowerCase();
                                            (it.brandEntries || []).forEach(be => {
                                                const b = (be.brand || be.brandName || '').trim().toLowerCase();
                                                const w = (be.warehouseName || '').trim().toLowerCase();
                                                const l = (be.lcNo || '').trim().toLowerCase();
                                                const key = `${p}:::${b}:::${w}:::${l}`;
                                                const wh = parseFloat(be.warehouseQty) || 0;
                                                if (!runningStockMap.has(key) || wh > (runningStockMap.get(key) || 0)) {
                                                    runningStockMap.set(key, wh);
                                                }
                                            });
                                        });

                                        let deficitEntry = null;
                                        for (let pIdx = 0; pIdx < (formData.items || []).length; pIdx++) {
                                            const it = formData.items[pIdx];
                                            const isBag = it.uom === 'BAG';
                                            const unit = isBag ? 'BAG' : 'KG';
                                            const p = (it.productName || '').trim().toLowerCase();
                                            for (let bIdx = 0; bIdx < (it.brandEntries || []).length; bIdx++) {
                                                const be = it.brandEntries[bIdx];
                                                const b = (be.brand || be.brandName || '').trim().toLowerCase();
                                                const w = (be.warehouseName || '').trim().toLowerCase();
                                                const l = (be.lcNo || '').trim().toLowerCase();
                                                const key = `${p}:::${b}:::${w}:::${l}`;

                                                // If LC No is "Advance", allow Saleable Wh Stock < Qty
                                                if (l === 'advance') {
                                                    continue;
                                                }

                                                const available = runningStockMap.has(key) ? runningStockMap.get(key) : (parseFloat(be.warehouseQty) || 0);
                                                const q = isBag ? (parseFloat(be.bag) || 0) : (parseFloat(be.quantity) || 0);

                                                if (q > 0 && available < q) {
                                                    deficitEntry = {
                                                        product: it.productName || `Product #${pIdx + 1}`,
                                                        brand: be.brand || be.brandName || `Row #${bIdx + 1}`,
                                                        wh: available,
                                                        q,
                                                        unit
                                                    };
                                                    break;
                                                }
                                                runningStockMap.set(key, available - q);
                                            }
                                            if (deficitEntry) break;
                                        }

                                        if (!deficitEntry) return null;
                                        return (
                                            <p className="text-red-600 text-xs font-bold text-center mb-2 px-4 py-1.5 bg-red-50 border border-red-200 rounded-lg">
                                                ⚠️ Saleable Wh Stock ({deficitEntry.wh.toLocaleString('en-IN')} {deficitEntry.unit}) is less than Qty ({deficitEntry.q.toLocaleString('en-IN')} {deficitEntry.unit}) for {deficitEntry.product} ({deficitEntry.brand}). It must be ≥ Qty to confirm, or select LC No Advance.
                                            </p>
                                        );
                                    })()}
                                    <div className="flex items-center justify-center w-full relative z-10">
                                        <button
                                            type="submit"
                                            disabled={isSubmitting}
                                            data-action={editingId ? `Update ${saleType || 'General'} Sale (${[formData.orderNo, formData.invoiceNo].filter(Boolean).join(' - ')})` : `Confirm ${saleType || 'General'} Sale`}
                                            data-customer-name={formData.customerName || ''}
                                            data-total-amount={formData.totalAmount || ''}
                                            data-invoice-no={formData.invoiceNo || ''}
                                            data-order-no={formData.orderNo || ''}
                                            className={`px-10 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all text-sm flex items-center justify-center gap-2 ${isSubmitting ? 'opacity-50 cursor-not-allowed' : ''}`}
                                        >
                                            {isSubmitting ? (
                                                <span className="flex items-center">
                                                    <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                    </svg>
                                                    Processing...
                                                </span>
                                            ) : (
                                                <span className="flex items-center gap-1.5">
                                                    {editingId ? (
                                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7"></path></svg>
                                                    ) : (
                                                        <span className="text-base font-bold leading-none">+</span>
                                                    )}
                                                    <span>{editingId ? 'Update Sale' : 'Confirm Sale'}</span>
                                                </span>
                                            )}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </form >
                </div >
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
                                onClick={() => setShowBulkRateModal(true)}
                                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-full text-[11px] font-black transition-all active:scale-95 flex items-center gap-2 shadow-sm group"
                            >
                                <EditIcon className="w-3.5 h-3.5 group-hover:rotate-12 transition-transform" />
                                Edit Rate
                            </button>
                            <button
                                onClick={() => {
                                    setSelectedItems(new Set());
                                    setIsSelectionMode(false);
                                }}
                                className="px-4 py-1.5 bg-slate-900/10 hover:bg-slate-900/20 text-slate-800 rounded-full text-[11px] font-black transition-all active:scale-95 border border-white/20"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Sales Table & Cards */}
            {!showForm && (
                <div className="space-y-4">
                    {/* Bulk Action Bar - LC Receive Style */}
                    {selectedItems.size > 0 && (
                        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200/80 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-4 animate-in fade-in duration-200">
                            <div className="flex items-center gap-3">
                                <span className="inline-flex items-center justify-center bg-blue-600 text-white font-extrabold text-xs px-3 py-1 rounded-full shadow-sm">
                                    {selectedItems.size} Selected
                                </span>
                                <span className="text-xs font-semibold text-gray-700">
                                    {saleType === 'Border' ? 'Border Sale' : 'Sale'} entries selected
                                </span>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                                {isRequestedOnly && canApprove && (
                                    <button
                                        onClick={handleBulkAccept}
                                        data-action={`Bulk Accept Sales Requests (${selectedItems.size} items)`}
                                        disabled={isSubmitting}
                                        className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md shadow-emerald-600/20 transition-all disabled:opacity-50 cursor-pointer"
                                        title="Accept all selected requests"
                                    >
                                        <CheckIcon className="w-4 h-4" />
                                        <span>Bulk Accept ({selectedItems.size})</span>
                                    </button>
                                )}
                                {isRequestedOnly && canApprove && (
                                    <button
                                        onClick={handleBulkReject}
                                        disabled={isSubmitting}
                                        className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md shadow-red-600/20 transition-all disabled:opacity-50 cursor-pointer"
                                        title="Reject all selected requests"
                                    >
                                        <XIcon className="w-4 h-4" />
                                        <span>Bulk Reject ({selectedItems.size})</span>
                                    </button>
                                )}
                                {saleType === 'Border' && !isRequestedOnly && (
                                    <button
                                        onClick={() => setShowBulkRateModal(true)}
                                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer flex items-center gap-1.5"
                                    >
                                        <EditIcon className="w-4 h-4" />
                                        <span>Edit Rate</span>
                                    </button>
                                )}
                                <button
                                    onClick={() => { setSelectedItems(new Set()); if (setIsSelectionMode) setIsSelectionMode(false); }}
                                    className="px-3.5 py-2 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 font-semibold text-xs rounded-xl transition-all shadow-sm cursor-pointer"
                                >
                                    Deselect All
                                </button>
                            </div>
                        </div>
                    )}

                <div className="sale-mgmt-table-container">
                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto" ref={tableContainerRef}>
                        <table className="sale-mgmt-table">
                            <thead>
                                {saleType === 'Border' ? (
                                    <tr>
                                        <th className="sale-mgmt-th text-center">
                                            {(isSelectionMode || selectedItems.size > 0) ? (
                                                <input autoComplete="off"
                                                    type="checkbox"
                                                    checked={getFilteredData().length > 0 && selectedItems.size === getFilteredData().length}
                                                    onChange={() => {
                                                        const data = getFilteredData();
                                                        if (selectedItems.size === data.length) {
                                                            setSelectedItems(new Set());
                                                            if (setIsSelectionMode) setIsSelectionMode(false);
                                                        } else {
                                                            setSelectedItems(new Set(data.map(s => s._id)));
                                                            if (setIsSelectionMode) setIsSelectionMode(true);
                                                        }
                                                    }}
                                                    className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                />
                                            ) : '#'}
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('date')}>
                                            <div className="flex items-center">Date {renderSortIcon('date')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('invoiceNo')}>
                                            <div className="flex items-center justify-center">Invoice {renderSortIcon('invoiceNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('lcNo')}>
                                            <div className="flex items-center">LC No {renderSortIcon('lcNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('importer')}>
                                            <div className="flex items-center">Importer {renderSortIcon('importer')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('port')}>
                                            <div className="flex items-center">port {renderSortIcon('port')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('indianCnF')}>
                                            <div className="flex items-center">IND C&F {renderSortIcon('indianCnF')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('bdCnf')}>
                                            <div className="flex items-center">BD C&F {renderSortIcon('bdCnf')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('party')}>
                                            <div className="flex items-center">Party {renderSortIcon('party')}</div>
                                        </th>
                                        <th className="sale-mgmt-th">Product</th>
                                        <th className="sale-mgmt-th text-center">QTY</th>
                                        <th className="sale-mgmt-th">Truck</th>
                                        <th className="sale-mgmt-th text-center">rate</th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('totalAmount')}>
                                            <div className="flex items-center justify-center">total price {renderSortIcon('totalAmount')}</div>
                                        </th>
                                        {canShowEntryBy && <th className="sale-mgmt-th text-center whitespace-nowrap font-bold">Entry By</th>}
                                        <th className="sale-mgmt-th text-center">Actions</th>
                                    </tr>
                                ) : (
                                    <tr>
                                        <th className="sale-mgmt-th text-center">
                                            {(isSelectionMode || selectedItems.size > 0) ? (
                                                <input autoComplete="off"
                                                    type="checkbox"
                                                    checked={getFilteredData().length > 0 && selectedItems.size === getFilteredData().length}
                                                    onChange={() => {
                                                        const data = getFilteredData();
                                                        if (selectedItems.size === data.length) {
                                                            setSelectedItems(new Set());
                                                            if (setIsSelectionMode) setIsSelectionMode(false);
                                                        } else {
                                                            setSelectedItems(new Set(data.map(s => s._id)));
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
                                        <th className="sale-mgmt-th text-center cursor-pointer group whitespace-nowrap" onClick={() => handleSort('orderNo')}>
                                            <div className="flex items-center justify-center">Order No {renderSortIcon('orderNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('invoiceNo')}>
                                            <div className="flex items-center justify-center">Invoice {renderSortIcon('invoiceNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('lcNo')}>
                                            <div className="flex items-center">LC No {renderSortIcon('lcNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group" onClick={() => handleSort('challanNo')}>
                                            <div className="flex items-center">CH. No {renderSortIcon('challanNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group whitespace-nowrap" onClick={() => handleSort('truckNo')}>
                                            <div className="flex items-center">Truck No {renderSortIcon('truckNo')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group whitespace-nowrap" onClick={() => handleSort('warehouseName')}>
                                            <div className="flex items-center">W.HHOUSE {renderSortIcon('warehouseName')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group !px-1.5" onClick={() => handleSort('companyName')}>
                                            <div className="flex items-center">Company {renderSortIcon('companyName')}</div>
                                        </th>
                                        <th className="sale-mgmt-th cursor-pointer group !px-1.5" onClick={() => handleSort('customerName')}>
                                            <div className="flex items-center">Customer {renderSortIcon('customerName')}</div>
                                        </th>
                                        <th className="sale-mgmt-th">Product</th>
                                        <th className="sale-mgmt-th">Brand</th>
                                        <th className="sale-mgmt-th text-center font-bold">Bag</th>
                                        <th className="sale-mgmt-th text-center font-bold">Quantity</th>
                                        <th className="sale-mgmt-th text-center font-bold">Rate</th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('discount')} style={{ display: 'none' }}>
                                            <div className="flex items-center justify-center">Discount {renderSortIcon('discount')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('totalAmount')}>
                                            <div className="flex items-center justify-center">Total {renderSortIcon('totalAmount')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('paidAmount')}>
                                            <div className="flex items-center justify-center">Truck Fare {renderSortIcon('paidAmount')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('dueAmount')}>
                                            <div className="flex items-center justify-center">Balance {renderSortIcon('dueAmount')}</div>
                                        </th>
                                        <th className="sale-mgmt-th text-center cursor-pointer group" onClick={() => handleSort('status')} style={{ display: 'none' }}>
                                            <div className="flex items-center justify-center">Status {renderSortIcon('status')}</div>
                                        </th>
                                        {canShowEntryBy && <th className="sale-mgmt-th text-center whitespace-nowrap font-bold">Entry By</th>}
                                        <th className="sale-mgmt-th text-center">Actions</th>
                                    </tr>
                                )}
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {isLoading ? (
                                    <tr><td colSpan="21" className="px-3 py-20 text-center text-gray-400 font-medium">Loading sales records...</td></tr>
                                ) : getFilteredData().length === 0 ? (
                                    <tr><td colSpan="21" className="px-3 py-20 text-center text-gray-400 font-medium">No sales records found</td></tr>
                                ) : paginatedSales.map((sale, index) => {
                                    const sl = (currentPage - 1) * pageSize + index + 1;
                                    const isExpanded = !collapsedRows.includes(sale._id);
                                    const isMultiple = (sale.items && sale.items.length > 0)
                                        ? sale.items.flatMap(item => (item.brandEntries || [])).length > 1
                                        : false;

                                    let items = sale.items && sale.items.length > 0
                                        ? sale.items.flatMap(item =>
                                            (item.brandEntries || []).length > 0
                                                ? item.brandEntries.map(be => ({
                                                    ...be,
                                                    productName: item.productName,
                                                    lcNo: (be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : (item.lcNo || sale.lcNo || ''),
                                                    bag: (be.bag !== undefined && be.bag !== null && be.bag !== '') ? be.bag : (item.bag !== undefined && item.bag !== null && item.bag !== '') ? item.bag : (sale.bag || ''),
                                                    warehouseName: be.warehouseName || item.warehouseName || sale.warehouseName || '',
                                                    uom: be.uom || item.uom || 'QTY'
                                                }))
                                                : [{
                                                    ...item,
                                                    productName: item.productName,
                                                    bag: (item.bag !== undefined && item.bag !== null && item.bag !== '') ? item.bag : (sale.bag || ''),
                                                    lcNo: (item.lcNo !== undefined && item.lcNo !== null) ? item.lcNo : (sale.lcNo || ''),
                                                    warehouseName: item.warehouseName || sale.warehouseName || '',
                                                    uom: item.uom || 'QTY'
                                                }]
                                        )
                                        : [{
                                            productName: sale.productName,
                                            brand: sale.brand,
                                            bag: sale.bag || '',
                                            quantity: sale.quantity,
                                            unitPrice: sale.unitPrice,
                                            lcNo: sale.lcNo || '',
                                            warehouseName: sale.warehouseName || '',
                                            uom: sale.uom || 'QTY'
                                        }];


                                    if (deferredSearch) {
                                        const query = deferredSearch.toLowerCase();
                                        const filteredItems = items.filter(it => {
                                            const lcNoMatch = (it.lcNo || '').toLowerCase().includes(query);
                                            const prodMatch = (it.productName || '').toLowerCase().includes(query);
                                            const brandMatch = (it.brand || '').toLowerCase().includes(query);
                                            const truckMatch = (it.truck || '').toLowerCase().includes(query);
                                            return lcNoMatch || prodMatch || brandMatch || truckMatch;
                                        });
                                        if (filteredItems.length > 0) {
                                            items = filteredItems;
                                        }
                                    }

                                    if (saleType === 'Border') {
                                        return (
                                            <tr
                                                key={sale._id}
                                                onMouseDown={() => startLongPress(sale._id)}
                                                onMouseUp={endLongPress}
                                                onMouseLeave={endLongPress}
                                                onTouchStart={() => startLongPress(sale._id)}
                                                onTouchEnd={endLongPress}
                                                onClick={() => {
                                                    if (isLongPressTriggered && isLongPressTriggered.current) return;
                                                    (isSelectionMode || selectedItems.size > 0) && toggleSelection(sale._id);
                                                }}
                                                className={`hover:bg-blue-50/50 transition-all border-b border-gray-50 text-[13px] ${selectedItems.has(sale._id) ? 'bg-blue-50' : ''} ${highlightId && (String(sale._id) === String(highlightId) || (sale.invoiceNo && String(sale.invoiceNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`}
                                                ref={el => { const id = sale.invoiceNo || sale._id; if (id) rowRefs.current[id] = el; }}
                                                    style={highlightId && (String(sale._id) === String(highlightId) || (sale.invoiceNo && String(sale.invoiceNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}
                                            >
                                                <td className="px-3 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                                                    {(isSelectionMode || selectedItems.size > 0) ? (
                                                        <input autoComplete="off"
                                                            type="checkbox"
                                                            checked={selectedItems.has(sale._id)}
                                                            onChange={() => toggleSelection(sale._id)}
                                                            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                        />
                                                    ) : (
                                                        <span className="text-gray-400 font-medium">{sl}</span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-4 whitespace-nowrap text-gray-600">{formatDate(sale.date)}</td>
                                                <td className="px-3 py-4 whitespace-nowrap text-center font-semibold text-gray-800">{sale.invoiceNo || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap font-semibold text-gray-800">{sale.lcNo || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap font-semibold text-gray-800">{getSafeString(sale.importer) || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap font-semibold text-gray-800">{getSafeString(sale.port) || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap font-semibold text-gray-800">{getSafeString(sale.indianCnF) || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap font-semibold text-gray-800">{getSafeString(sale.bdCnf) || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap font-semibold text-gray-800">{getSafeString(sale.companyName) || getSafeString(sale.customerName) || '-'}</td>
                                                <td className="px-3 py-4 whitespace-nowrap">
                                                    <div className="flex flex-col gap-1">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className="font-bold text-gray-800 border-b border-gray-100 last:border-0 pb-0.5">{resolveProductName(it.productName) || '-'}</div>
                                                        ))}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-4 whitespace-nowrap text-center">
                                                    <div className="flex flex-col gap-1">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className="font-semibold text-gray-800 border-b border-gray-100 last:border-0 pb-0.5">{parseFloat(it.quantity || 0).toLocaleString('en-US')}</div>
                                                        ))}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-4 whitespace-nowrap text-center text-gray-800">
                                                    <div className="flex flex-col gap-1">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className="font-semibold text-gray-800 border-b border-gray-100 last:border-0 pb-0.5">
                                                                {it.truck || sale.truck || '-'}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-4 whitespace-nowrap text-center">
                                                    <div className="flex flex-col gap-1">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className="font-semibold text-gray-800 border-b border-gray-100 last:border-0 pb-0.5">৳ {parseFloat(it.unitPrice || 0).toLocaleString('en-IN')}</div>
                                                        ))}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-4 whitespace-nowrap text-center font-black text-gray-900">৳ {parseFloat(sale.totalAmount).toLocaleString('en-IN')}</td>
                                                {canShowEntryBy && (
                                                    <td className="px-3 py-4 text-center whitespace-nowrap">
                                                        {(() => {
                                                            const entryUser = getEntryByFirstName(sale);

                                                            const isReq = (sale.status || '').toLowerCase() === 'requested';
                                                            const isEditReq = sale.isEdited === true || (sale.status || '').toLowerCase() === 'edit_requested';

                                                            const rawApproved = sale.acceptedBy || sale.approvedByName || sale.approvedBy;
                                                            const approvedUser = !isReq && rawApproved ? getFirstNameFromIdentifier(sale.acceptedByUsername || sale.approvedByUsername || rawApproved) : null;

                                                            const rawEdited = sale.editedByName || sale.editedBy || sale.editRequestedBy;
                                                            const editedUser = rawEdited && rawEdited.toLowerCase() !== 'admin' ? getEditedByFirstName(sale) : (rawEdited && rawEdited.toLowerCase() === 'admin' ? 'Admin' : null);

                                                            const rawEditApproved = sale.editApprovedByName || sale.editApprovedBy;
                                                            const editApprovedUser = !isEditReq && rawEditApproved ? getFirstNameFromIdentifier(sale.editApprovedByUsername || rawEditApproved) : null;

                                                            return (
                                                                <div className="flex flex-col items-center justify-center gap-0.5">
                                                                    <span className="text-xs font-bold text-gray-800" title="Entry By">
                                                                        {entryUser}
                                                                    </span>

                                                                    {approvedUser && (
                                                                        <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-0.5" title={`Approved by: ${approvedUser}`}>
                                                                            <span>✓</span> {approvedUser}
                                                                        </span>
                                                                    )}

                                                                    {editedUser && (
                                                                        <span className="text-[10px] text-amber-600 font-medium flex items-center gap-0.5" title={`Edited by: ${editedUser}`}>
                                                                            <span>✎</span> {editedUser}
                                                                        </span>
                                                                    )}

                                                                    {editApprovedUser && (
                                                                        <span className="text-[10px] text-purple-600 font-medium flex items-center gap-0.5" title={`Edit Approved by: ${editApprovedUser}`}>
                                                                            <span>✓✎</span> {editApprovedUser}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            );
                                                        })()}
                                                    </td>
                                                )}
                                                <td className="px-3 py-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                                    <div className="flex items-center justify-center gap-1.5">
                                                        {(sale.status === 'Requested' || sale.status === 'Edit_Requested' || sale.isEdited === true) ? (
                                                            <>
                                                                <button onClick={(e) => { e.stopPropagation(); setViewData(sale); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="View Details"><EyeIcon className="w-5 h-5" /></button>
                                                                {canEditRequestedSale(sale) && (
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handleEdit(sale); }}
                                                                        data-action={`Edit ${saleType === 'Border' ? 'Border Sale' : 'General Sale'} (${sale.orderNo && sale.invoiceNo ? `${sale.orderNo} - ${sale.invoiceNo}` : (sale.invoiceNo || sale.orderNo || 'Sale')})`}
                                                                        data-order-no={sale.orderNo || ''}
                                                                        data-invoice-no={sale.invoiceNo || ''}
                                                                        data-customer-name={sale.customerName || sale.companyName || ''}
                                                                        data-total-amount={sale.grandTotal || sale.totalAmount || ''}
                                                                        data-sale-type={saleType || ''}
                                                                        data-status={sale.status || ''}
                                                                        className="text-gray-400 hover:text-blue-600 transition-colors"
                                                                        title="Edit"
                                                                    >
                                                                        <EditIcon className="w-5 h-5" />
                                                                    </button>
                                                                )}
                                                                {canApprove && (
                                                                    <>
                                                                        <button
                                                                            onClick={(e) => { e.stopPropagation(); handleStatusUpdate(sale, 'accepted'); }}
                                                                            data-action={`Accept ${sale.status === 'Edit_Requested' ? 'Edit Request' : 'Sale Request'} (${sale.orderNo || sale.invoiceNo || 'Sale'}${sale.customerName ? ` - ${sale.customerName}` : ''})`}
                                                                            className="text-gray-400 hover:text-emerald-600 transition-colors"
                                                                            title="Accept"
                                                                        >
                                                                            <CheckIcon className="w-5 h-5" />
                                                                        </button>
                                                                        <button
                                                                            onClick={(e) => { e.stopPropagation(); handleStatusUpdate(sale, 'Rejected'); }}
                                                                            data-action={`Reject ${sale.status === 'Edit_Requested' ? 'Edit Request' : 'Sale Request'} (${sale.orderNo || sale.invoiceNo || 'Sale'}${sale.customerName ? ` - ${sale.customerName}` : ''})`}
                                                                            className="text-gray-400 hover:text-red-600 transition-colors"
                                                                            title="Reject"
                                                                        >
                                                                            <XIcon className="w-5 h-5" />
                                                                        </button>
                                                                    </>
                                                                )}
                                                            </>
                                                        ) : (
                                                            <>
                                                                {canViewSale(sale) && (
                                                                    <button onClick={(e) => { e.stopPropagation(); setViewData(sale); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="View Details"><EyeIcon className="w-5 h-5" /></button>
                                                                )}
                                                                {saleType === 'General' ? (
                                                                    <div className="relative inline-block sale-pdf-dropdown-container">
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setActivePdfDropdown(activePdfDropdown === sale._id ? null : sale._id);
                                                                            }}
                                                                            className={`transition-colors ${activePdfDropdown === sale._id ? 'text-emerald-600' : 'text-gray-400 hover:text-emerald-600'}`}
                                                                            title="Download PDF"
                                                                        >
                                                                            <FileTextIcon className="w-5 h-5" />
                                                                        </button>
                                                                        {activePdfDropdown === sale._id && (
                                                                            <div
                                                                                className="absolute right-0 top-full mt-1.5 w-32 bg-white rounded-xl shadow-xl border border-gray-100 py-1 z-50 animate-in fade-in zoom-in-95 duration-100"
                                                                                onClick={(e) => e.stopPropagation()}
                                                                            >
                                                                                <button
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        setActivePdfDropdown(null);
                                                                                        generateSaleInvoicePDF(sale, customers);
                                                                                    }}
                                                                                    className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2 transition-colors"
                                                                                >
                                                                                    <FileTextIcon className="w-4 h-4 text-emerald-600" />
                                                                                    <span>Invoice</span>
                                                                                </button>
                                                                                <button
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        setActivePdfDropdown(null);
                                                                                        generateSaleChallanPDF(sale, customers);
                                                                                    }}
                                                                                    className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center gap-2 transition-colors border-t border-gray-50"
                                                                                >
                                                                                    <ReceiptIcon className="w-4 h-4 text-blue-600" />
                                                                                    <span>Challan</span>
                                                                                </button>
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ) : (
                                                                    <button onClick={(e) => { e.stopPropagation(); generateSaleInvoicePDF(sale, customers); }} className="text-gray-400 hover:text-emerald-600 transition-colors" title="Invoice"><FileTextIcon className="w-5 h-5" /></button>
                                                                )}
                                                                {canUserEditSale(sale) && (
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handleEdit(sale); }}
                                                                        data-action={`Edit ${saleType === 'Border' ? 'Border Sale' : 'General Sale'} (${sale.orderNo && sale.invoiceNo ? `${sale.orderNo} - ${sale.invoiceNo}` : (sale.invoiceNo || sale.orderNo || 'Sale')})`}
                                                                        data-order-no={sale.orderNo || ''}
                                                                        data-invoice-no={sale.invoiceNo || ''}
                                                                        data-customer-name={sale.customerName || sale.companyName || ''}
                                                                        data-total-amount={sale.grandTotal || sale.totalAmount || ''}
                                                                        data-sale-type={saleType || ''}
                                                                        data-status={sale.status || ''}
                                                                        className="text-gray-400 hover:text-blue-600 transition-colors"
                                                                        title="Edit"
                                                                    >
                                                                        <EditIcon className="w-5 h-5" />
                                                                    </button>
                                                                )}
                                                                {canUserDeleteSale(sale) && (
                                                                    <button onClick={(e) => { e.stopPropagation(); handleDelete(sale); }} className="text-gray-400 hover:text-red-600 transition-colors" title="Delete"><TrashIcon className="w-5 h-5" /></button>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    }

                                    return (
                                        <tr
                                            key={sale._id}
                                            onMouseDown={() => startLongPress(sale._id)}
                                            onMouseUp={endLongPress}
                                            onMouseLeave={endLongPress}
                                            onTouchStart={() => startLongPress(sale._id)}
                                            onTouchEnd={endLongPress}
                                            onClick={() => {
                                                if (isLongPressTriggered && isLongPressTriggered.current) return;
                                                if (isSelectionMode || selectedItems.size > 0) {
                                                    toggleSelection(sale._id);
                                                } else if (isMultiple) {
                                                    toggleRowExpansion(sale._id);
                                                }
                                            }}
                                            className={`hover:bg-blue-50/50 transition-all group border-b border-gray-50 last:border-0 align-top ${isMultiple ? 'cursor-pointer' : ''} ${highlightId && (String(sale._id) === String(highlightId) || (sale.invoiceNo && String(sale.invoiceNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`}
                                        ref={el => { if (sale.invoiceNo) rowRefs.current[sale.invoiceNo] = el; }}
                                                    style={highlightId && (String(sale._id) === String(highlightId) || (sale.invoiceNo && String(sale.invoiceNo).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}
                                        >
                                            <td className="px-3 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                                                {(isSelectionMode || selectedItems.size > 0) ? (
                                                    <input autoComplete="off"
                                                        type="checkbox"
                                                        checked={selectedItems.has(sale._id)}
                                                        onChange={() => toggleSelection(sale._id)}
                                                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                    />
                                                ) : (
                                                    <span className="text-gray-400 font-medium">{sl}</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap">
                                                <div className="text-[13px] font-medium text-gray-600">{formatDate(sale.date)}</div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                {sale.orderNo ? (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleOpenOrderDetails(sale.orderNo, sale);
                                                        }}
                                                        className="inline-flex items-center justify-center px-2.5 py-1 text-[12px] font-bold text-blue-700 bg-blue-50/90 hover:bg-blue-100 hover:text-blue-900 border border-blue-200/90 rounded-lg shadow-2xs transition-all active:scale-95 cursor-pointer"
                                                        title={`View Order Details (${sale.orderNo})`}
                                                    >
                                                        {sale.orderNo}
                                                    </button>
                                                ) : (
                                                    <div className="text-[13px] font-semibold text-gray-400">-</div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                <div className="text-[13px] font-semibold text-gray-800">{sale.invoiceNo || '-'}</div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap">
                                                {isMultiple && !isExpanded ? (
                                                    <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 border border-blue-100/50 rounded text-[9px] font-bold uppercase tracking-wider">Multiple</span>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => {
                                                            const rawLc = it.lcNo || sale.lcNo || '-';
                                                            const displayLc = (!rawLc || rawLc === '-') ? '-' : (/^\d+$/.test(rawLc.toString().trim()) && rawLc.toString().trim().length > 4 ? rawLc.toString().trim().slice(-4) : rawLc.toString().trim());
                                                            return (
                                                                <div key={idx} className={`text-[13px] font-semibold text-gray-800 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                    {displayLc}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4">
                                                <div className="text-[13px] font-semibold text-gray-800">
                                                    {sale.challanNo ? (
                                                        sale.challanNo.split(/(.{5})/).filter(Boolean).map((chunk, idx) => (
                                                            <div key={idx}>{chunk}</div>
                                                        ))
                                                    ) : (
                                                        '-'
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-3 py-4">
                                                <div className="text-[13px] font-semibold text-gray-800">
                                                    {sale.truckNo ? (
                                                        sale.truckNo.split(/(.{14})/).filter(Boolean).map((chunk, idx) => (
                                                            <div key={idx}>{chunk}</div>
                                                        ))
                                                    ) : (
                                                        '-'
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap">
                                                {isMultiple && !isExpanded ? (
                                                    <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 border border-blue-100/50 rounded text-[9px] font-bold uppercase tracking-wider">Multiple</span>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className={`text-[13px] font-semibold text-gray-800 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                {it.warehouseName || sale.warehouseName || '-'}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="!px-1.5 py-4 max-w-[130px]">
                                                <div className="text-[13px] font-semibold text-gray-800 break-words leading-tight">{getSafeString(sale.companyName) || '-'}</div>
                                            </td>
                                            <td className="!px-1.5 py-4 max-w-[110px]">
                                                <div className="text-[13px] font-semibold text-gray-800 break-words leading-tight">{getSafeString(sale.customerName) || '-'}</div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap">
                                                {isMultiple && !isExpanded ? (
                                                    <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 border border-blue-100/50 rounded text-[9px] font-bold uppercase tracking-wider">Multiple</span>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className={`text-[13px] text-gray-800 font-bold ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                {it.productName || '-'}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap">
                                                {isMultiple && !isExpanded ? (
                                                    <span className="px-1.5 py-0.5 bg-gray-50 text-gray-500 border border-gray-100 rounded text-[9px] font-bold uppercase tracking-wider">Multiple</span>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className={`text-[13px] font-semibold text-gray-700 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                {it.brand || '-'}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                {isMultiple && !isExpanded ? (
                                                    <div className="inline-block px-2 py-0.5 bg-gray-50 text-gray-700 rounded border border-gray-200 text-[12px] font-bold">
                                                        {items.reduce((sum, it) => sum + (parseFloat(it.bag) || 0), 0).toLocaleString('en-US')}
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className={`text-[13px] font-semibold text-gray-800 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                {it.bag !== undefined && it.bag !== null && it.bag !== '' ? parseFloat(it.bag || 0).toLocaleString('en-US') : '-'}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                {isMultiple && !isExpanded ? (
                                                    <div className="inline-block px-3 py-1 bg-blue-50 text-blue-700 rounded-lg border border-blue-100/50 text-[13px] font-black">
                                                        {(() => {
                                                            const sumQty = items.reduce((sum, it) => sum + (parseFloat(it.quantity) || 0), 0);
                                                            return `${sumQty.toLocaleString('en-US')} kg`;
                                                        })()}
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className={`text-[13px] font-semibold text-gray-800 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                {parseFloat(it.quantity || 0).toLocaleString('en-US')} kg
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                {isMultiple && !isExpanded ? (
                                                    <span className="px-2 py-1 bg-amber-50 text-amber-700 border border-amber-100 rounded text-[10px] font-bold uppercase tracking-wider inline-block">Multiple</span>
                                                ) : (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => (
                                                            <div key={idx} className={`text-[13px] font-semibold text-gray-800 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                ৳ {parseFloat(it.unitPrice || 0).toLocaleString('en-IN')}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center" style={{ display: 'none' }}>
                                                <div className="text-[13px] font-bold text-red-600">
                                                    {parseFloat(sale.discount || 0) > 0 ? `-৳ ${parseFloat(sale.discount).toLocaleString('en-IN')}` : '-'}
                                                </div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                {items.length > 1 && (!isMultiple || isExpanded) ? (
                                                    <div className="flex flex-col gap-2">
                                                        {items.map((it, idx) => {
                                                            const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                                                            const price = parseFloat(it.unitPrice || 0);
                                                            const itTotal = (it.totalAmount !== undefined && it.totalAmount !== null && it.totalAmount !== '' && !isNaN(parseFloat(it.totalAmount)))
                                                                ? parseFloat(it.totalAmount)
                                                                : (qty * price);
                                                            return (
                                                                <div key={idx} className={`text-[13px] font-bold text-gray-900 ${idx < items.length - 1 ? 'border-b border-gray-100 pb-1' : ''}`}>
                                                                    ৳ {itTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                                </div>
                                                            );
                                                        })}
                                                        <div className="border-t border-gray-300 pt-1 text-[13px] font-black text-blue-600">
                                                            ৳ {(() => {
                                                                const storedTotal = parseFloat(sale.totalAmount) || 0;
                                                                if (storedTotal > 0) return storedTotal.toLocaleString('en-IN');
                                                                // Fallback for corrupted data: Recalculate from items
                                                                const calculatedTotal = items.reduce((sum, it) => {
                                                                    const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                                                                    return sum + (qty * parseFloat(it.unitPrice || 0));
                                                                }, 0);
                                                                return calculatedTotal.toLocaleString('en-IN');
                                                            })()}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="text-[13px] font-black text-blue-600">
                                                        ৳ {(() => {
                                                            const storedTotal = parseFloat(sale.totalAmount) || 0;
                                                            if (storedTotal > 0) return storedTotal.toLocaleString('en-IN');
                                                            // Fallback for corrupted data: Recalculate from items
                                                            const calculatedTotal = items.reduce((sum, it) => {
                                                                const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                                                                return sum + (qty * parseFloat(it.unitPrice || 0));
                                                            }, 0);
                                                            return calculatedTotal.toLocaleString('en-IN');
                                                        })()}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                <div className="px-2 py-1 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold inline-block border border-emerald-100/50">
                                                    ৳ {parseFloat(sale.paidAmount || 0).toLocaleString('en-IN')}
                                                </div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center">
                                                <div className="px-2 py-1 bg-orange-50 text-orange-700 rounded-lg text-xs font-bold inline-block border border-orange-100/50">
                                                    ৳ {(() => {
                                                        const storedDue = parseFloat(sale.dueAmount) || 0;
                                                        const storedTotal = parseFloat(sale.totalAmount) || 0;
                                                        if (storedDue > 0 || storedTotal > 0) return storedDue.toLocaleString('en-IN');

                                                        // Fallback calculation
                                                        const calculatedTotal = items.reduce((sum, it) => {
                                                            const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                                                            return sum + (qty * parseFloat(it.unitPrice || 0));
                                                        }, 0);
                                                        const calculatedDue = Math.max(0, calculatedTotal - parseFloat(sale.discount || 0) - parseFloat(sale.paidAmount || 0));
                                                        return calculatedDue.toLocaleString('en-IN');
                                                    })()}
                                                </div>
                                            </td>
                                            <td className="px-3 py-4 whitespace-nowrap text-center" style={{ display: 'none' }}>
                                                {(() => {
                                                    const storedDue = parseFloat(sale.dueAmount);
                                                    const storedTotal = parseFloat(sale.totalAmount) || 0;
                                                    let dueVal = 0;
                                                    if (!isNaN(storedDue) && (storedDue > 0 || storedTotal > 0)) {
                                                        dueVal = storedDue;
                                                    } else {
                                                        const calculatedTotal = items.reduce((sum, it) => {
                                                            const qty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                                                            return sum + (qty * parseFloat(it.unitPrice || 0));
                                                        }, 0);
                                                        dueVal = Math.max(0, calculatedTotal - parseFloat(sale.discount || 0) - parseFloat(sale.paidAmount || 0));
                                                    }
                                                    const st = (sale.status || '').toLowerCase();
                                                    if (st === 'requested') {
                                                        return (
                                                            <span className="px-2.5 py-1 bg-amber-50 text-amber-700 rounded-full text-xs font-bold border border-amber-200/60 inline-flex items-center gap-1 shadow-sm">
                                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                                                Requested
                                                            </span>
                                                        );
                                                    }
                                                    if (st === 'rejected') {
                                                        return (
                                                            <span className="px-2.5 py-1 bg-red-50 text-red-700 rounded-full text-xs font-bold border border-red-200/60 inline-flex items-center gap-1 shadow-sm">
                                                                <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                                                                Rejected
                                                            </span>
                                                        );
                                                    }
                                                    const isComplete = st === 'complete' || st === 'accepted' || (st !== 'pending' && dueVal <= 0);
                                                    return isComplete ? (
                                                        <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-full text-xs font-bold border border-emerald-200/60 inline-flex items-center gap-1 shadow-sm">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                                            Complete
                                                        </span>
                                                    ) : (
                                                        <span className="px-2.5 py-1 bg-amber-50 text-amber-700 rounded-full text-xs font-bold border border-amber-200/60 inline-flex items-center gap-1 shadow-sm">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                                            Pending
                                                        </span>
                                                    );
                                                })()}
                                            </td>
                                            {canShowEntryBy && (
                                                <td className="px-3 py-4 text-center whitespace-nowrap">
                                                    {(() => {
                                                        const entryUser = getEntryByFirstName(sale);

                                                        const isReq = (sale.status || '').toLowerCase() === 'requested';
                                                        const isEditReq = sale.isEdited === true || (sale.status || '').toLowerCase() === 'edit_requested';

                                                        const rawApproved = sale.acceptedBy || sale.approvedByName || sale.approvedBy;
                                                        const approvedUser = !isReq && rawApproved ? getFirstNameFromIdentifier(sale.acceptedByUsername || sale.approvedByUsername || rawApproved) : null;

                                                        const rawEdited = sale.editedByName || sale.editedBy || sale.editRequestedBy;
                                                        const editedUser = rawEdited && rawEdited.toLowerCase() !== 'admin' ? getEditedByFirstName(sale) : (rawEdited && rawEdited.toLowerCase() === 'admin' ? 'Admin' : null);

                                                        const rawEditApproved = sale.editApprovedByName || sale.editApprovedBy;
                                                        const editApprovedUser = !isEditReq && rawEditApproved ? getFirstNameFromIdentifier(sale.editApprovedByUsername || rawEditApproved) : null;

                                                        return (
                                                            <div className="flex flex-col items-center justify-center gap-0.5">
                                                                <span className="text-xs font-bold text-gray-800" title="Entry By">
                                                                    {entryUser}
                                                                </span>

                                                                {approvedUser && (
                                                                    <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-0.5" title={`Approved by: ${approvedUser}`}>
                                                                        <span>✓</span> {approvedUser}
                                                                    </span>
                                                                )}

                                                                {editedUser && (
                                                                    <span className="text-[10px] text-amber-600 font-medium flex items-center gap-0.5" title={`Edited by: ${editedUser}`}>
                                                                        <span>✎</span> {editedUser}
                                                                    </span>
                                                                )}

                                                                {editApprovedUser && (
                                                                    <span className="text-[10px] text-purple-600 font-medium flex items-center gap-0.5" title={`Edit Approved by: ${editApprovedUser}`}>
                                                                        <span>✓✎</span> {editApprovedUser}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}
                                                </td>
                                            )}
                                            <td className="px-3 py-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                                <div className="flex items-center justify-center gap-1.5">
                                                    {(sale.status === 'Requested' || sale.status === 'Edit_Requested' || sale.isEdited === true) ? (
                                                        <>
                                                            <button onClick={(e) => { e.stopPropagation(); setViewData(sale); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="View Details"><EyeIcon className="w-5 h-5" /></button>
                                                            {(canEditRequestedSale(sale) || canUserEditSale(sale)) && (
                                                                <button
                                                                    onClick={(e) => { e.stopPropagation(); handleEdit(sale); }}
                                                                    data-action={`Edit ${saleType === 'Border' ? 'Border Sale' : 'General Sale'} (${sale.orderNo && sale.invoiceNo ? `${sale.orderNo} - ${sale.invoiceNo}` : (sale.invoiceNo || sale.orderNo || 'Sale')})`}
                                                                    data-order-no={sale.orderNo || ''}
                                                                    data-invoice-no={sale.invoiceNo || ''}
                                                                    data-customer-name={sale.customerName || sale.companyName || ''}
                                                                    data-total-amount={sale.grandTotal || sale.totalAmount || ''}
                                                                    data-sale-type={saleType || ''}
                                                                    data-status={sale.status || ''}
                                                                    className="text-gray-400 hover:text-blue-600 transition-colors"
                                                                    title="Edit"
                                                                >
                                                                    <EditIcon className="w-5 h-5" />
                                                                </button>
                                                            )}
                                                            {canApprove && (
                                                                <>
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handleStatusUpdate(sale, 'accepted'); }}
                                                                        data-action={`Accept ${sale.status === 'Edit_Requested' ? 'Edit Request' : 'Sale Request'} (${sale.orderNo || sale.invoiceNo || 'Sale'}${sale.customerName ? ` - ${sale.customerName}` : ''})`}
                                                                        className="text-gray-400 hover:text-emerald-600 transition-colors"
                                                                        title="Accept"
                                                                    >
                                                                        <CheckIcon className="w-5 h-5" />
                                                                    </button>
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handleStatusUpdate(sale, 'Rejected'); }}
                                                                        data-action={`Reject ${sale.status === 'Edit_Requested' ? 'Edit Request' : 'Sale Request'} (${sale.orderNo || sale.invoiceNo || 'Sale'}${sale.customerName ? ` - ${sale.customerName}` : ''})`}
                                                                        className="text-gray-400 hover:text-red-600 transition-colors"
                                                                        title="Reject"
                                                                    >
                                                                        <XIcon className="w-5 h-5" />
                                                                    </button>
                                                                </>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <>
                                                            {canViewSale(sale) && (
                                                                <button onClick={(e) => { e.stopPropagation(); setViewData(sale); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="View Details"><EyeIcon className="w-5 h-5" /></button>
                                                            )}
                                                            {saleType === 'General' ? (
                                                                <div className="relative inline-block sale-pdf-dropdown-container">
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setActivePdfDropdown(activePdfDropdown === sale._id ? null : sale._id);
                                                                        }}
                                                                        className={`transition-colors ${activePdfDropdown === sale._id ? 'text-emerald-600' : 'text-gray-400 hover:text-emerald-600'}`}
                                                                        title="Download PDF"
                                                                    >
                                                                        <FileTextIcon className="w-5 h-5" />
                                                                    </button>
                                                                    {activePdfDropdown === sale._id && (
                                                                        <div
                                                                            className="absolute right-0 top-full mt-1.5 w-32 bg-white rounded-xl shadow-xl border border-gray-100 py-1 z-50 animate-in fade-in zoom-in-95 duration-100"
                                                                            onClick={(e) => e.stopPropagation()}
                                                                        >
                                                                            <button
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    setActivePdfDropdown(null);
                                                                                    generateSaleInvoicePDF(sale, customers);
                                                                                }}
                                                                                className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2 transition-colors"
                                                                            >
                                                                                <FileTextIcon className="w-4 h-4 text-emerald-600" />
                                                                                <span>Invoice</span>
                                                                            </button>
                                                                            <button
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    setActivePdfDropdown(null);
                                                                                    generateSaleChallanPDF(sale, customers);
                                                                                }}
                                                                                className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center gap-2 transition-colors border-t border-gray-50"
                                                                            >
                                                                                <ReceiptIcon className="w-4 h-4 text-blue-600" />
                                                                                <span>Challan</span>
                                                                            </button>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <button onClick={(e) => { e.stopPropagation(); generateSaleInvoicePDF(sale, customers); }} className="text-gray-400 hover:text-emerald-600 transition-colors" title="Invoice"><FileTextIcon className="w-5 h-5" /></button>
                                                            )}
                                                            {canUserEditSale(sale) && (
                                                                <button
                                                                    onClick={(e) => { e.stopPropagation(); handleEdit(sale); }}
                                                                    data-action={`Edit ${saleType === 'Border' ? 'Border Sale' : 'General Sale'} (${sale.orderNo && sale.invoiceNo ? `${sale.orderNo} - ${sale.invoiceNo}` : (sale.invoiceNo || sale.orderNo || 'Sale')})`}
                                                                    data-order-no={sale.orderNo || ''}
                                                                    data-invoice-no={sale.invoiceNo || ''}
                                                                    data-customer-name={sale.customerName || sale.companyName || ''}
                                                                    data-total-amount={sale.grandTotal || sale.totalAmount || ''}
                                                                    data-sale-type={saleType || ''}
                                                                    data-status={sale.status || ''}
                                                                    className="text-gray-400 hover:text-blue-600 transition-colors"
                                                                    title="Edit"
                                                                >
                                                                    <EditIcon className="w-5 h-5" />
                                                                </button>
                                                            )}
                                                            {canUserDeleteSale(sale) && (
                                                                <button onClick={(e) => { e.stopPropagation(); handleDelete(sale); }} className="text-gray-400 hover:text-red-600 transition-colors" title="Delete"><TrashIcon className="w-5 h-5" /></button>
                                                            )}
                                                        </>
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
                        ) : getFilteredData().length > 0 ? (
                            paginatedSales.map((sale, idx) => {
                            const isExpanded = expandedMobileRows.includes(sale._id);
                            const isMultiple = (sale.items && sale.items.length > 0)
                                ? sale.items.flatMap(item => (item.brandEntries || [])).length > 1
                                : false;

                            let items = sale.items && sale.items.length > 0
                                ? sale.items.flatMap(item =>
                                    (item.brandEntries || []).length > 0
                                        ? item.brandEntries.map(be => ({
                                            ...be,
                                            productName: item.productName,
                                            lcNo: be.lcNo || item.lcNo || sale.lcNo || '',
                                            bag: (be.bag !== undefined && be.bag !== null && be.bag !== '') ? be.bag : (item.bag !== undefined && item.bag !== null && item.bag !== '') ? item.bag : (sale.bag || ''),
                                            warehouseName: be.warehouseName || item.warehouseName || sale.warehouseName || '',
                                            uom: be.uom || item.uom || 'QTY'
                                        }))
                                        : [{
                                            ...item,
                                            productName: item.productName,
                                            bag: (item.bag !== undefined && item.bag !== null && item.bag !== '') ? item.bag : (sale.bag || ''),
                                            lcNo: item.lcNo || sale.lcNo || '',
                                            warehouseName: item.warehouseName || sale.warehouseName || '',
                                            uom: item.uom || 'QTY'
                                        }]
                                )
                                : [{
                                    productName: sale.productName,
                                    brand: sale.brand,
                                    bag: sale.bag || '',
                                    quantity: sale.quantity,
                                    unitPrice: sale.unitPrice,
                                    lcNo: sale.lcNo || '',
                                    warehouseName: sale.warehouseName || '',
                                    uom: sale.uom || 'QTY'
                                }];

                            if (deferredSearch) {
                                const query = deferredSearch.toLowerCase();
                                const filteredItems = items.filter(it => {
                                    const lcNoMatch = (it.lcNo || '').toLowerCase().includes(query);
                                    const prodMatch = (it.productName || '').toLowerCase().includes(query);
                                    const brandMatch = (it.brand || '').toLowerCase().includes(query);
                                    const truckMatch = (it.truck || '').toLowerCase().includes(query);
                                    return lcNoMatch || prodMatch || brandMatch || truckMatch;
                                });
                                if (filteredItems.length > 0) {
                                    items = filteredItems;
                                }
                            }

                            return (
                                <div
                                    key={sale._id}
                                    onMouseDown={() => startLongPress && startLongPress(sale._id)}
                                    onMouseUp={endLongPress}
                                    onMouseLeave={endLongPress}
                                    onTouchStart={() => startLongPress && startLongPress(sale._id)}
                                    onTouchEnd={endLongPress}
                                    onClick={() => {
                                        if (isLongPressTriggered && isLongPressTriggered.current) return;
                                        (isSelectionMode || selectedItems.size > 0) ? toggleSelection(sale._id) : toggleMobileRowExpansion(sale._id);
                                    }}
                                    className={`bg-white border rounded-2xl overflow-hidden shadow-sm select-none transition-all duration-200 cursor-pointer ${
                                        selectedItems.has(sale._id) ? 'ring-2 ring-blue-500 bg-blue-50/20' : ''
                                    } ${
                                        isExpanded ? 'border-blue-200 ring-2 ring-blue-500/10 shadow-md' : 'border-gray-200 hover:border-gray-300'
                                    }`}
                                >
                                    {/* Card Header (Always Visible) */}
                                    <div className={`bg-gray-50/70 px-3.5 py-2.5 flex flex-col gap-1.5 transition-colors ${isExpanded ? 'border-b border-gray-100 bg-blue-50/20' : ''}`}>
                                        {/* Line 1: #{idx + 1} & Invoice No on left, Status / Edited Badge on right */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                {(isSelectionMode || selectedItems.size > 0) ? (
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedItems.has(sale._id)}
                                                        onChange={() => toggleSelection(sale._id)}
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                    />
                                                ) : (
                                                    <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                                                        #{idx + 1}
                                                    </span>
                                                )}
                                                <span className="text-xs font-black text-blue-600 truncate">
                                                    {sale.invoiceNo || (saleType === 'Border' ? (sale.lcNo || sale.importer) : (sale.companyName || sale.customerName)) || '—'}
                                                </span>
                                                {sale.isEdited && (
                                                    <span className="px-1.5 py-0.5 bg-amber-50 text-amber-600 rounded text-[9px] font-medium border border-amber-100 shrink-0">
                                                        Edited
                                                    </span>
                                                )}
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <span className="text-xs font-semibold text-gray-400 tracking-wider">
                                                    {formatDate(sale.date)}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Line 2: Company Name on left, Total Amount on right */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex-1 min-w-0 pr-2">
                                                <div className="font-black text-gray-900 text-sm tracking-tight truncate">
                                                    {getSafeString(sale.companyName) || sale.customerName || sale.port || '—'}
                                                </div>
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <span className="font-black text-blue-600 text-sm">
                                                    ৳{parseFloat(sale.totalAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Card Body: Products Breakdown, Summary & Actions (Expanded View) */}
                                    {isExpanded && (
                                        <div className="p-3.5 space-y-3 animate-in slide-in-from-top-2 duration-200 border-t border-gray-100" onClick={(e) => e.stopPropagation()}>
                                            {/* Products Breakdown */}
                                            <div className="space-y-2">
                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                                                    Products ({items.length})
                                                </div>
                                                {items.map((it, itIdx) => {
                                                    const itQty = it.uom === 'BAG' ? (parseFloat(it.bag) || 0) : (parseFloat(it.quantity) || 0);
                                                    const itPrice = parseFloat(it.unitPrice || 0);
                                                    const itTotal = itQty * itPrice;
                                                    const hasBag = it.bag !== undefined && it.bag !== null && it.bag !== '';

                                                    return (
                                                        <div key={itIdx} className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Product:</span>
                                                                <span className="font-bold text-gray-900 text-right">{it.productName || '—'}</span>
                                                            </div>
                                                            {it.brand && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Brand:</span>
                                                                    <span className="font-semibold text-gray-800 text-right">{it.brand}</span>
                                                                </div>
                                                            )}
                                                            {it.warehouseName && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Warehouse:</span>
                                                                    <span className="font-semibold text-gray-700 text-right">{it.warehouseName}</span>
                                                                </div>
                                                            )}
                                                            {it.lcNo && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">LC No:</span>
                                                                    <span className="font-semibold text-gray-700 text-right">{it.lcNo}</span>
                                                                </div>
                                                            )}
                                                            {hasBag && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Bag:</span>
                                                                    <span className="font-bold text-purple-700 text-right">
                                                                        {Math.round(parseFloat(it.bag || 0)).toLocaleString('en-US')} Bag
                                                                    </span>
                                                                </div>
                                                            )}
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 font-medium">Quantity:</span>
                                                                <span className="font-bold text-orange-800 text-right">
                                                                    {parseFloat(it.quantity || 0).toLocaleString('en-US')} kg
                                                                </span>
                                                            </div>
                                                            {itPrice > 0 && (
                                                                <div className="flex justify-between items-center">
                                                                    <span className="text-gray-500 font-medium">Rate:</span>
                                                                    <span className="font-bold text-blue-600 text-right">
                                                                        ৳{itPrice.toLocaleString('en-IN')}{it.uom === 'BAG' ? '/bag' : '/kg'}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {itTotal > 0 && (
                                                                <div className="flex justify-between items-center pt-1 border-t border-gray-200/60">
                                                                    <span className="text-gray-500 font-medium">Item Total:</span>
                                                                    <span className="font-black text-gray-900 text-right">
                                                                        ৳{itTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                                    </span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>

                                            {/* Financial Summary */}
                                            <div className="bg-gray-50/70 border border-gray-100 rounded-xl p-3 text-xs space-y-1.5">
                                                <div className="flex justify-between items-center">
                                                    <span className="text-gray-500 font-medium">Total Amount:</span>
                                                    <span className="font-black text-gray-900 text-right">
                                                        ৳{parseFloat(sale.totalAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                                {parseFloat(sale.discount || 0) > 0 && (
                                                    <div className="flex justify-between items-center">
                                                        <span className="text-red-500 font-medium">Discount:</span>
                                                        <span className="font-bold text-red-600 text-right">
                                                            -৳{parseFloat(sale.discount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                )}
                                                {parseFloat(sale.paidAmount || 0) > 0 && (
                                                    <div className="flex justify-between items-center">
                                                        <span className="text-emerald-600 font-medium">Truck Fare:</span>
                                                        <span className="font-bold text-emerald-700 text-right">
                                                            ৳{parseFloat(sale.paidAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                )}
                                                <div className="flex justify-between items-center pt-1 border-t border-gray-200/60">
                                                    <span className="text-gray-700 font-bold">Total Balance:</span>
                                                    <span className="font-black text-blue-600 text-right">
                                                        ৳{parseFloat(sale.dueAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                                {getEntryByFirstName(sale) && (
                                                    <div className="flex justify-between items-center pt-1">
                                                        <span className="text-gray-400 text-[11px]">Entry By:</span>
                                                        <span className="text-indigo-600 font-semibold text-[11px] text-right">
                                                            {getEntryByFirstName(sale)}
                                                        </span>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Action Buttons Toolbar */}
                                            <div className="pt-2.5 border-t border-gray-100 flex items-center justify-center gap-2.5 w-full" onClick={(e) => e.stopPropagation()}>
                                            {(sale.status === 'Requested' || sale.status === 'Edit_Requested') ? (
                                                <>
                                                    <button onClick={(e) => { e.stopPropagation(); setViewData(sale); }} className="flex-1 max-w-[80px] h-9 flex items-center justify-center text-blue-600 bg-blue-50/80 hover:bg-blue-100 border border-blue-100 rounded-xl transition-colors shadow-2xs" title="View Details"><EyeIcon className="w-4.5 h-4.5" /></button>
                                                    {(canEditRequestedSale(sale) || canUserEditSale(sale)) && (
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); handleEdit(sale); }}
                                                            data-action={`Edit ${saleType === 'Border' ? 'Border Sale' : 'General Sale'} (${sale.orderNo && sale.invoiceNo ? `${sale.orderNo} - ${sale.invoiceNo}` : (sale.invoiceNo || sale.orderNo || 'Sale')})`}
                                                            data-order-no={sale.orderNo || ''}
                                                            data-invoice-no={sale.invoiceNo || ''}
                                                            data-customer-name={sale.customerName || sale.companyName || ''}
                                                            data-total-amount={sale.grandTotal || sale.totalAmount || ''}
                                                            data-sale-type={saleType || ''}
                                                            data-status={sale.status || ''}
                                                            className="flex-1 max-w-[80px] h-9 flex items-center justify-center text-blue-600 bg-blue-50/80 hover:bg-blue-100 border border-blue-100 rounded-xl transition-colors shadow-2xs"
                                                            title="Edit"
                                                        >
                                                            <EditIcon className="w-4.5 h-4.5" />
                                                        </button>
                                                    )}
                                                    {canApprove && (
                                                        <>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleStatusUpdate(sale, 'accepted'); }}
                                                                data-action={`Accept ${sale.status === 'Edit_Requested' ? 'Edit Request' : 'Sale Request'} (${sale.orderNo || sale.invoiceNo || 'Sale'}${sale.customerName ? ` - ${sale.customerName}` : ''})`}
                                                                className="flex-1 min-w-[85px] h-9 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1 shadow-2xs"
                                                                title="Accept"
                                                            >
                                                                <CheckIcon className="w-4 h-4" /> Accept
                                                            </button>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleStatusUpdate(sale, 'Rejected'); }}
                                                                data-action={`Reject ${sale.status === 'Edit_Requested' ? 'Edit Request' : 'Sale Request'} (${sale.orderNo || sale.invoiceNo || 'Sale'}${sale.customerName ? ` - ${sale.customerName}` : ''})`}
                                                                className="flex-1 min-w-[85px] h-9 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1 shadow-2xs"
                                                                title="Reject"
                                                            >
                                                                <XIcon className="w-4 h-4" /> Reject
                                                            </button>
                                                        </>
                                                    )}
                                                </>
                                            ) : (
                                                <>
                                                    {canViewSale(sale) && (
                                                        <button onClick={(e) => { e.stopPropagation(); setViewData(sale); }} className="flex-1 max-w-[80px] h-9 flex items-center justify-center text-blue-600 bg-blue-50/80 hover:bg-blue-100 border border-blue-100 rounded-xl transition-colors shadow-2xs" title="View Details"><EyeIcon className="w-4.5 h-4.5" /></button>
                                                    )}
                                                    {canUserEditSale(sale) && (
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); handleEdit(sale); }}
                                                            data-action={`Edit ${saleType === 'Border' ? 'Border Sale' : 'General Sale'} (${sale.orderNo && sale.invoiceNo ? `${sale.orderNo} - ${sale.invoiceNo}` : (sale.invoiceNo || sale.orderNo || 'Sale')})`}
                                                            data-order-no={sale.orderNo || ''}
                                                            data-invoice-no={sale.invoiceNo || ''}
                                                            data-customer-name={sale.customerName || sale.companyName || ''}
                                                            data-total-amount={sale.grandTotal || sale.totalAmount || ''}
                                                            data-sale-type={saleType || ''}
                                                            data-status={sale.status || ''}
                                                            className="flex-1 max-w-[80px] h-9 flex items-center justify-center text-blue-600 bg-blue-50/80 hover:bg-blue-100 border border-blue-100 rounded-xl transition-colors shadow-2xs"
                                                            title="Edit"
                                                        >
                                                            <EditIcon className="w-4.5 h-4.5" />
                                                        </button>
                                                    )}
                                                    {saleType === 'General' ? (
                                                        <div className="flex-1 max-w-[80px] relative inline-block sale-pdf-dropdown-container">
                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setActivePdfDropdown(activePdfDropdown === sale._id ? null : sale._id);
                                                                }}
                                                                className="w-full h-9 flex items-center justify-center bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors shadow-2xs"
                                                                title="Download PDF"
                                                            >
                                                                <FileTextIcon className="w-4.5 h-4.5" />
                                                            </button>
                                                            {activePdfDropdown === sale._id && (
                                                                <div
                                                                    className="absolute right-0 bottom-full mb-1.5 w-32 bg-white rounded-xl shadow-2xl border border-gray-100 py-1 z-[100] animate-in fade-in zoom-in-95 duration-100"
                                                                    onClick={(e) => e.stopPropagation()}
                                                                >
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setActivePdfDropdown(null);
                                                                            generateSaleInvoicePDF(sale, customers);
                                                                        }}
                                                                        className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2 transition-colors"
                                                                    >
                                                                        <FileTextIcon className="w-3.5 h-3.5 text-emerald-600" />
                                                                        <span>Invoice</span>
                                                                    </button>
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setActivePdfDropdown(null);
                                                                            generateSaleChallanPDF(sale, customers);
                                                                        }}
                                                                        className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center gap-2 transition-colors border-t border-gray-50"
                                                                    >
                                                                        <ReceiptIcon className="w-3.5 h-3.5 text-blue-600" />
                                                                        <span>Challan</span>
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <button onClick={(e) => { e.stopPropagation(); generateSaleInvoicePDF(sale, customers); }} className="flex-1 max-w-[80px] h-9 flex items-center justify-center bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors shadow-2xs"><FileTextIcon className="w-4.5 h-4.5" /></button>
                                                    )}
                                                    {canUserDeleteSale(sale) && (
                                                        <button onClick={(e) => { e.stopPropagation(); handleDelete(sale); }} className="flex-1 max-w-[80px] h-9 flex items-center justify-center bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors shadow-2xs"><TrashIcon className="w-4.5 h-4.5" /></button>
                                                    )}
                                                </>
                                            )}
                                                </div>
                                            </div>
                                        )}
                                </div>
                            );
                        })
                    ) : (
                        <div className="py-12 px-4 text-center text-gray-400 bg-white rounded-2xl border border-gray-100">
                            No sales records found.
                        </div>
                    )}
                    </div>

                    <PaginationBar
                        currentPage={currentPage}
                        pageSize={pageSize}
                        totalItems={sortedFilteredData.length}
                        totalUnfiltered={displayedSales.length}
                        onPageChange={setCurrentPage}
                        onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
                        pageSizeOptions={['all', 15, 30, 50, 100]}
                        itemName={saleType === 'Border' ? 'Border Sales' : 'Sales'}
                        tableContainerRef={tableContainerRef}
                    />
                </div>
                </div>
            )}
            {viewData && renderViewModal()}

            {/* Bulk Rate Edit Modal */}
            {showBulkRateModal && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setShowBulkRateModal(false)}></div>
                    <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200 z-10">
                        <div className="p-6 border-b border-gray-100 flex items-center justify-between">
                            <h3 className="text-xl font-bold text-gray-900">Edit Rate</h3>
                            <button onClick={() => setShowBulkRateModal(false)} className="p-2 hover:bg-gray-100 rounded-xl transition-colors text-gray-400">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="p-6 space-y-4">
                            <div className="p-4 bg-blue-50 border border-blue-100 rounded-xl">
                                <p className="text-sm text-blue-700 font-medium">
                                    Updating rate for <span className="font-bold">{selectedItems.size}</span> selected border sales.
                                </p>
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-bold text-gray-700">New Rate (৳)</label>
                                <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 font-bold">৳</span>
                                    <input autoComplete="off"
                                        type="number"
                                        value={bulkRate}
                                        onChange={(e) => setBulkRate(e.target.value)}
                                        className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all font-bold text-gray-900"
                                        placeholder="0.00"
                                        autoFocus
                                    />
                                </div>
                            </div>
                        </div>
                        <div className="p-6 bg-gray-50 border-t border-gray-100 flex gap-3">
                            <button
                                onClick={() => setShowBulkRateModal(false)}
                                className="flex-1 px-4 py-2.5 bg-white border border-gray-200 text-gray-600 rounded-xl font-bold hover:bg-gray-100 transition-all active:scale-95"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleBulkRateUpdate}
                                disabled={isSubmitting || !bulkRate}
                                className="flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-500 transition-all active:scale-95 disabled:opacity-50 disabled:active:scale-100"
                            >
                                {isSubmitting ? 'Updating...' : 'Update Rate'}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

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
                <div className={`mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full ${
                    type === 'danger' ? 'bg-red-100 text-red-600' :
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
                            className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
                        >
                            {cancelText}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onConfirm}
                        disabled={isSubmitting}
                        className={`px-5 py-2.5 text-white font-bold text-xs rounded-xl shadow-md transition-all disabled:opacity-50 flex items-center justify-center gap-2 ${
                            type === 'danger' ? 'bg-red-600 hover:bg-red-700 shadow-red-600/20' :
                            type === 'success' ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20' : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                        }`}
                    >
                        {isSubmitting ? (
                            <>
                                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                <span>Processing...</span>
                            </>
                        ) : (
                            confirmText
                        )}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default React.memo(SaleManagement);
