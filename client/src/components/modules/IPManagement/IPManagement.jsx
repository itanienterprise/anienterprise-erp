import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
    FunnelIcon, XIcon, CheckIcon, ChevronDownIcon, EditIcon, TrashIcon, BoxIcon, ChevronUpIcon, SearchIcon, EyeIcon, PDFIcon, PlusIcon, DownloadIcon, BarChartIcon, ChevronLeftIcon, ChevronRightIcon
} from '../../Icons';
import { API_BASE_URL, formatDate, SortIcon } from '../../../utils/helpers';
import axios from '../../../utils/api';
import { decryptData } from '../../../utils/encryption';
import { queryClient } from '../../../utils/queryClient';
import CustomDatePicker from '../../shared/CustomDatePicker';
import './IPManagement.css';
import { hasPermission } from '../../../utils/permissionHelper';
import { generateIPManagementReportPDF } from '../../../utils/pdfGenerator';
import { generateIPManagementReportExcel } from '../../../utils/excelGenerator';
import ReportFormatModal from '../../shared/ReportFormatModal';
import PaginationBar from '../../shared/PaginationBar';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';

import IPDetailsModal, { PDFViewerModal } from './IPDetailsModal';
const ViewIPLCsModal = IPDetailsModal;

export const formatFirstName = (nameStr) => {
    if (!nameStr) return '';
    const clean = String(nameStr).trim();
    if (!clean || clean === '-' || clean === '—') return '';
    if (/^[A-Z\s.]+$/.test(clean) && clean.length > 1) {
        return clean.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    }
    return clean;
};

export { IPDetailsModal, ViewIPLCsModal, PDFViewerModal };

const getSavedStatusFilter = () => {
    try {
        const saved = localStorage.getItem('ip_status_filter_default');
        if (!saved) return ['except_expired'];
        try {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            if (typeof parsed === 'string' && parsed) return [parsed];
        } catch (_) {
            if (typeof saved === 'string' && saved.trim()) return [saved.trim()];
        }
        return ['except_expired'];
    } catch (e) {
        return ['except_expired'];
    }
};

const getPageNumbers = (current, total) => {
    if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
    }
    if (current <= 4) {
        return [1, 2, 3, 4, 5, '...', total];
    }
    if (current >= total - 3) {
        return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
    }
    return [1, '...', current - 1, current, current + 1, '...', total];
};


function IPManagement({
    isSelectionMode,
    setIsSelectionMode,
    selectedItems,
    setSelectedItems,
    editingId,
    setEditingId,
    sortConfig,
    setSortConfig,
    onDeleteConfirm,
    startLongPress,
    endLongPress,
    isLongPressTriggered,
    importers,
    ports,
    products = [],
    addNotification,
    currentUser,
    highlightId
}) {

    const [showIpForm, setShowIpForm] = useState(false);
    const [showReportFormatModal, setShowReportFormatModal] = useState(false);
    const [ipRecords, setIpRecords] = useState([]);
    const [lcRecords, setLcRecords] = useState([]);
    const [isLoading, setIsLoading] = useState(false);

    const rowRefs = useRef({});
    useEffect(() => {
        if (!highlightId) return;
        setShowIpForm(false);
    }, [highlightId]);

    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitStatus, setSubmitStatus] = useState(null);
    const [showFilters, setShowFilters] = useState(false);
    const [activeDropdown, setActiveDropdown] = useState(null);
    const sentNotificationsRef = useRef(new Set()); // Session cache to prevent duplicate notifications
    const [highlightedIndex, setHighlightedIndex] = useState(0);
    const [expandedIpId, setExpandedIpId] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [pageSize, setPageSize] = useState(() => {
        try {
            const saved = localStorage.getItem('ip_management_page_size');
            if (saved) {
                const parsed = Number(saved);
                if ([15, 30, 50, 100].includes(parsed)) return parsed;
            }
        } catch (_) {}
        return 15;
    });
    const [currentPage, setCurrentPage] = useState(1);
    const [viewIpLcData, setViewIpLcData] = useState(null);
    const [viewingPdf, setViewingPdf] = useState(null);
    const [viewingPdfName, setViewingPdfName] = useState("");
    const [allStockRecords, setAllStockRecords] = useState([]);
    const [allSalesRecords, setAllSalesRecords] = useState([]);
    const [piRecords, setPiRecords] = useState([]);
    const [employeesMap, setEmployeesMap] = useState({});
    const [employeesFullNameMap, setEmployeesFullNameMap] = useState({});

    // Authorization check for administrative actions
    const canAdd = hasPermission(currentUser, 'ipManagement', 'add');
    const canEdit = hasPermission(currentUser, 'ipManagement', 'edit');
    const canDelete = hasPermission(currentUser, 'ipManagement', 'delete');
    const canShowEntryBy = hasPermission(currentUser, 'ipManagement', 'showEntryBy');
    const canManage = canAdd || canEdit || canDelete;
    const isDataEntry = (currentUser?.role || '').toLowerCase() === 'data entry';

    const fetchEmployees = async () => {
        try {
            const rawData = await queryClient.ensureQueryData({
                queryKey: ['employees', 'lightweight'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/employees?lightweight=true`).then(r => Array.isArray(r.data) ? r.data : [])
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

                // Full name mapping
                const empFullName = (d.name || d.nameEn || d.employeeName || d.fullName || d.username || '').trim();
                if (empFullName) {
                    if (d.employeeId) {
                        fullMap[d.employeeId.toLowerCase().trim()] = empFullName;
                        fullMap[d.employeeId] = empFullName;
                    }
                    if (d.username) {
                        fullMap[d.username.toLowerCase().trim()] = empFullName;
                        fullMap[d.username] = empFullName;
                    }
                    if (d._id) {
                        fullMap[String(d._id).toLowerCase()] = empFullName;
                        fullMap[String(d._id)] = empFullName;
                    }
                    if (d.id) {
                        fullMap[String(d.id).toLowerCase()] = empFullName;
                        fullMap[String(d.id)] = empFullName;
                    }
                    if (d.name) {
                        fullMap[d.name.toLowerCase().trim()] = empFullName;
                        fullMap[d.name.trim()] = empFullName;
                    }
                }

                // First name resolution for table
                let rawFName = (d.firstName || '').trim();
                if (!rawFName && d.name) {
                    const parts = d.name.trim().split(/\s+/);
                    if (['md', 'md.', 'mohammad', 'mst', 'mst.'].includes(parts[0].toLowerCase()) && parts.length > 1) {
                        rawFName = `${parts[0]} ${parts[1]}`;
                    } else {
                        rawFName = parts[0];
                    }
                }
                if (!rawFName && d.employeeName) {
                    const parts = d.employeeName.trim().split(/\s+/);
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

                const fName = formatFirstName(rawFName);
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
            let adminFullName = 'Anil Kumar Poddar';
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
                if (d.name || d.nameEn) adminFullName = (d.name || d.nameEn).trim();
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
            console.error('Error fetching employees map:', error);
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
        if (entryByCode && entryByCode !== '-' && entryByCode !== '—') {
            const res = getFirstNameFromIdentifier(entryByCode);
            if (res && res.toLowerCase() !== String(entryByCode).toLowerCase().trim()) {
                return res;
            }
        }
        if (entryByName && entryByName !== '-' && entryByName !== '—') {
            const res = getFirstNameFromIdentifier(entryByName);
            if (res) return res;
        }
        if (entryByCode && entryByCode !== '-' && entryByCode !== '—') {
            return getFirstNameFromIdentifier(entryByCode) || entryByCode;
        }
        return entryByName || entryByCode || '—';
    };

    const [formData, setFormData] = useState({
        openingDate: '',
        closeDate: '',
        ipNumber: '',
        referenceNo: '',
        ipParty: '',
        productName: '',
        product: null,
        quantity: '',
        remainingQuantity: '',
        port: '',
        status: 'Active',
        ipAttachment: '',
        ipAttachmentName: '',
        isExtended: false
    });

    const [emptyFieldsModal, setEmptyFieldsModal] = useState({
        isOpen: false,
        emptyFields: [],
        onConfirm: null
    });

    const [filters, setFilters] = useState({
        quickRange: 'all',
        selectedMonth: new Date().getMonth() + 1,
        selectedYear: new Date().getFullYear(),
        startDate: '',
        endDate: '',
        port: '',
        importer: '',
        productName: '',
        status: getSavedStatusFilter()
    });

    const hasCustomFilters = useMemo(() => {
        const currentStatuses = Array.isArray(filters.status)
            ? filters.status
            : (filters.status ? [filters.status] : ['except_expired']);
        const isCustomStatus = !(currentStatuses.length === 1 && currentStatuses[0] === 'except_expired');

        return (
            filters.quickRange !== 'all' ||
            Boolean(filters.startDate) ||
            Boolean(filters.endDate) ||
            Boolean(filters.port) ||
            Boolean(filters.importer) ||
            Boolean(filters.productName) ||
            isCustomStatus
        );
    }, [filters]);

    const handleStatusToggle = (val) => {
        let nextStatuses;
        const current = Array.isArray(filters.status)
            ? filters.status
            : (filters.status ? [filters.status] : ['except_expired']);

        if (val === 'all') {
            nextStatuses = ['all'];
        } else if (val === 'except_expired') {
            nextStatuses = ['except_expired'];
        } else {
            if (current.includes('all') || current.includes('except_expired')) {
                nextStatuses = [val];
            } else {
                if (current.includes(val)) {
                    const filtered = current.filter(s => s !== val);
                    nextStatuses = filtered.length > 0 ? filtered : ['except_expired'];
                } else {
                    nextStatuses = [...current, val];
                }
            }
        }

        try {
            localStorage.setItem('ip_status_filter_default', JSON.stringify(nextStatuses));
        } catch (e) {
            console.error(e);
        }
        setFilters(prev => ({ ...prev, status: nextStatuses }));
    };

    const activePorts = useMemo(() => (ports || []).filter(p => !p.isLoadingPort), [ports]);

    const isDuplicateIpNumber = useMemo(() => {
        if (!formData.ipNumber || !formData.ipNumber.trim()) return false;
        const cleanNum = formData.ipNumber.trim().toLowerCase();
        return (ipRecords || []).some(r =>
            r.ipNumber &&
            r.ipNumber.trim().toLowerCase() === cleanNum &&
            r._id !== editingId
        );
    }, [formData.ipNumber, ipRecords, editingId]);

    const ipImporterRef = useRef(null);
    const ipPortRef = useRef(null);
    const ipProductRef = useRef(null);
    const filterPortRef = useRef(null);
    const filterImporterRef = useRef(null);
    const filterProductRef = useRef(null);
    const filterPanelRef = useRef(null);
    const filterButtonRef = useRef(null);
    const ipStatusRef = useRef(null);

    // Real-time synchronization: listen for database mutations via Socket.IO & erp_data_updated
    useEffect(() => {
        fetchIpRecords();
        fetchEmployees();

        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            const action = (data?.action || '').toLowerCase().trim();
            const payload = data?.payload || {};

            if (mod === 'ip-records' || mod === 'ip') {
                if (action === 'create' && payload.ipRecord) {
                    const newRec = payload.ipRecord;
                    setIpRecords(prev => {
                        if (prev.some(r => r._id === newRec._id)) return prev;
                        return [newRec, ...prev];
                    });
                    queryClient.setQueryData(['ip-records'], old => Array.isArray(old) ? [newRec, ...old.filter(r => r._id !== newRec._id)] : [newRec]);
                    return;
                }
                if (action === 'update' && payload.ipRecord) {
                    const updated = payload.ipRecord;
                    setIpRecords(prev => prev.map(r => r._id === updated._id ? { ...r, ...updated } : r));
                    queryClient.setQueryData(['ip-records'], old => Array.isArray(old) ? old.map(r => r._id === updated._id ? { ...r, ...updated } : r) : []);
                    return;
                }
                if (action === 'delete' && payload.id) {
                    const delId = payload.id;
                    setIpRecords(prev => prev.filter(r => r._id !== delId));
                    queryClient.setQueryData(['ip-records'], old => Array.isArray(old) ? old.filter(r => r._id !== delId) : []);
                    return;
                }
                fetchIpRecords(true);
            } else if (mod === 'lc-management' || mod === 'stock' || mod === 'sales' || mod === 'pi' || mod === 'all') {
                // Background update of secondary calculations without re-fetching IP records
                fetchSecondaryData();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchIpRecords(true);
        }, 60000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, []);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (activeDropdown && !event.target.closest('.dropdown-container')) {
                setActiveDropdown(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown]);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (
                showFilters &&
                filterPanelRef.current &&
                !filterPanelRef.current.contains(event.target) &&
                filterButtonRef.current &&
                !filterButtonRef.current.contains(event.target)
            ) {
                setShowFilters(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showFilters]);

    const fetchSecondaryData = async () => {
        try {
            const [lcData, stockData, saleData, piData] = await Promise.all([
                queryClient.ensureQueryData({
                    queryKey: ['lc-management'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/lc-management`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.ensureQueryData({
                    queryKey: ['stock'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/stock`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.ensureQueryData({
                    queryKey: ['sales'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/sales`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.ensureQueryData({
                    queryKey: ['pi'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/pi`).then(r => Array.isArray(r.data) ? r.data : [])
                })
            ]);

            setLcRecords(Array.isArray(lcData) ? lcData : []);

            const rawPi = Array.isArray(piData) ? piData : [];
            const decryptedPi = rawPi.map(item => {
                if (!item) return item;
                if (!item.data) return item;
                try {
                    let d = decryptData(item.data);
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.piNumber) { try { d = decryptData(d.data); } catch (e) { } }
                    return { ...d, _id: item._id };
                } catch { return item; }
            });
            setPiRecords(decryptedPi);

            const rawStock = Array.isArray(stockData) ? stockData : (Array.isArray(stockData?.data) ? stockData.data : []);
            const decryptedStock = rawStock.map(item => {
                if (!item) return item;
                if (!item.data) return item;
                try {
                    let d = decryptData(item.data);
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.lcNo) { try { d = decryptData(d.data); } catch (e) { } }
                    return d;
                } catch { return item; }
            });
            setAllStockRecords(decryptedStock);

            const rawSales = Array.isArray(saleData) ? saleData : (Array.isArray(saleData?.data) ? saleData.data : []);
            const decryptedSales = rawSales.map(item => {
                if (!item) return item;
                if (!item.data) return item;
                try {
                    let d = decryptData(item.data);
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.lcNo && !d.saleType) { try { d = decryptData(d.data); } catch (e) { } }
                    return d;
                } catch { return item; }
            });
            setAllSalesRecords(decryptedSales);
        } catch (error) {
            console.error('Error fetching secondary metadata:', error);
        }
    };

    const fetchIpRecords = async (silent = false) => {
        // 1. Immediately hydrate from in-memory React Query cache for 0ms initial render!
        const cachedIp = queryClient.getQueryData(['ip-records']);
        if (cachedIp && Array.isArray(cachedIp) && cachedIp.length > 0) {
            setIpRecords(cachedIp);
            setIsLoading(false);
        } else if (!silent && ipRecords.length === 0) {
            setIsLoading(true);
        }

        // 2. Immediately hydrate secondary data from React Query cache if present
        const cachedLc = queryClient.getQueryData(['lc-management']);
        if (cachedLc && Array.isArray(cachedLc) && lcRecords.length === 0) {
            setLcRecords(cachedLc);
        }

        const cachedStock = queryClient.getQueryData(['stock']);
        if (cachedStock && Array.isArray(cachedStock) && allStockRecords.length === 0) {
            const raw = Array.isArray(cachedStock?.data) ? cachedStock.data : cachedStock;
            setAllStockRecords(raw.map(item => {
                try {
                    let d = item.data ? decryptData(item.data) : item;
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.lcNo) { try { d = decryptData(d.data); } catch (e) { } }
                    return d;
                } catch { return item; }
            }));
        }

        const cachedSales = queryClient.getQueryData(['sales']);
        if (cachedSales && Array.isArray(cachedSales) && allSalesRecords.length === 0) {
            const raw = Array.isArray(cachedSales?.data) ? cachedSales.data : cachedSales;
            setAllSalesRecords(raw.map(item => {
                try {
                    let d = item.data ? decryptData(item.data) : item;
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.lcNo && !d.saleType) { try { d = decryptData(d.data); } catch (e) { } }
                    return d;
                } catch { return item; }
            }));
        }

        const cachedPi = queryClient.getQueryData(['pi']);
        if (cachedPi && Array.isArray(cachedPi) && piRecords.length === 0) {
            setPiRecords(cachedPi.map(item => {
                try {
                    let d = item.data ? decryptData(item.data) : item;
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.piNumber) { try { d = decryptData(d.data); } catch (e) { } }
                    return { ...d, _id: item._id };
                } catch { return item; }
            }));
        }

        try {
            // 3. Fetch lightweight IP records (38 KB instead of 18 MB!)
            const res = await axios.get(`${API_BASE_URL}/api/ip-records?excludeAttachments=true`);
            const ipData = Array.isArray(res.data) ? res.data : [];
            setIpRecords(ipData);
            queryClient.setQueryData(['ip-records'], ipData);
            setIsLoading(false);

            // 4. Fetch or reuse secondary metadata asynchronously in background
            fetchSecondaryData();
        } catch (error) {
            console.error('Error fetching IP records:', error);
        } finally {
            setIsLoading(false);
        }
    };

    // Helpers for robust calculations
    const cleanLc = (val) => String(val || '').replace(/\D/g, '');
    const parseNum = (val) => {
        if (val === null || val === undefined) return 0;
        return parseFloat(String(val).replace(/[^0-9.]/g, '')) || 0;
    };

    // Pre-indexed maps for O(1) balance calculations
    const stockByLc = useMemo(() => {
        const map = {};
        (allStockRecords || []).forEach(s => {
            const rawLc = String(s.lcNo || '').trim().toUpperCase();
            if (!rawLc || rawLc.startsWith('PUR-') || rawLc === 'PURCHASE' || s.requestedBy === 'PurchaseReceive') return;
            const lcClean = cleanLc(rawLc);
            if (!lcClean) return;
            const status = (s.status || '').toLowerCase();
            if (status !== 'accepted' && status !== 'in stock') return;
            if (!map[lcClean]) map[lcClean] = [];
            map[lcClean].push(s);
        });
        return map;
    }, [allStockRecords]);

    const borderSalesByLc = useMemo(() => {
        const map = {};
        (allSalesRecords || []).forEach(s => {
            const sTypeLow = (s.saleType || '').toLowerCase().trim();
            const isBorder = (sTypeLow === 'border' || sTypeLow === 'border sale' || (s.invoiceNo || '').toUpperCase().startsWith('BS') || s.isBorderSale === true) && sTypeLow !== 'general' && sTypeLow !== 'warehouse';
            const status = (s.status || '').toLowerCase();
            const isValidStatus = !status.includes('rejected') && status !== 'requested';
            if (!isBorder || !isValidStatus) return;

            const collectLcs = new Set();
            if (s.lcNo) collectLcs.add(cleanLc(s.lcNo));
            if (s.lcNumber) collectLcs.add(cleanLc(s.lcNumber));
            if (s.lc_no) collectLcs.add(cleanLc(s.lc_no));
            (s.items || []).forEach(i => {
                if (i.lcNo) collectLcs.add(cleanLc(i.lcNo));
                (i.brandEntries || []).forEach(b => {
                    if (b.lcNo) collectLcs.add(cleanLc(b.lcNo));
                });
            });
            collectLcs.forEach(lcClean => {
                if (!lcClean) return;
                if (!map[lcClean]) map[lcClean] = [];
                map[lcClean].push(s);
            });
        });
        return map;
    }, [allSalesRecords]);

    // Resolve a single stock record's own received quantity in kg (aligned with LCManagement.jsx)
    const getStockRecordOwnQtyKg = (s) => {
        const itemSubtotal = (s.entries || []).reduce((iSum, item) => iSum + parseNum(item.inHouseQuantity || item.quantity), 0);
        if (itemSubtotal > 0) return itemSubtotal;
        const inHouse = parseNum(s.inHouseQuantity);
        if (inHouse > 0) return inHouse;
        const qty = parseNum(s.quantity);
        if (qty > 0) return qty;
        return 0;
    };

    const sumStockReceiveQtyKg = (stocks) => {
        let total = 0;
        const legacySeen = new Set();
        (stocks || []).forEach(s => {
            const ownQty = getStockRecordOwnQtyKg(s);
            if (ownQty > 0) {
                total += ownQty;
                return;
            }
            const lcTotal = parseNum(s.totalLcQuantity);
            if (lcTotal > 0) {
                const rawDate = s.date || s.receiveDate || s.createdAt || '';
                const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
                const legacyKey = `${dateStr}_${lcTotal}`;
                if (!legacySeen.has(legacyKey)) {
                    legacySeen.add(legacyKey);
                    total += lcTotal;
                }
            }
        });
        return total;
    };

    // Resolve border sale qty for a specific LC (avoids double-counting on multi-LC border sales)
    const getBorderSaleQtyForLc = (s, lcNoClean) => {
        const items = Array.isArray(s.items) ? s.items : [];
        let hasOtherLc = false;
        let matchedLcQty = 0;
        let hasAnyItemLc = false;

        items.forEach(item => {
            const bEntries = Array.isArray(item.brandEntries) ? item.brandEntries : [];
            if (bEntries.length > 0) {
                bEntries.forEach(b => {
                    const bLc = cleanLc(b.lcNo || item.lcNo || s.lcNo || s.lcNumber || s.lc_no);
                    if (bLc) {
                        hasAnyItemLc = true;
                        if (bLc === lcNoClean) matchedLcQty += parseNum(b.quantity);
                        else hasOtherLc = true;
                    }
                });
            } else {
                const iLc = cleanLc(item.lcNo || s.lcNo || s.lcNumber || s.lc_no);
                if (iLc) {
                    hasAnyItemLc = true;
                    if (iLc === lcNoClean) matchedLcQty += parseNum(item.quantity);
                    else hasOtherLc = true;
                }
            }
        });

        if (hasAnyItemLc && hasOtherLc) {
            return matchedLcQty;
        }

        const itemSubtotal = items.reduce((iSum, item) => {
            const brandSubtotal = (item.brandEntries || []).reduce((bSum, b) => bSum + parseNum(b.quantity), 0);
            return iSum + (brandSubtotal || parseNum(item.quantity));
        }, 0);
        return parseNum(s.currentTotalQty) || parseNum(s.totalQuantity) || parseNum(s.totalQty) || parseNum(s.qty) || parseNum(s.quantity) || parseNum(s.total) || itemSubtotal;
    };

    // Calculate total receive quantity for an LC (with updatedLcReceive override support)
    const getLcReceiveQty = (lc) => {
        if (!lc) return 0;
        const lcNoClean = cleanLc(lc.lcNo);
        if (!lcNoClean) return 0;

        const hasCustomReceive = lc.updatedLcReceive !== undefined && lc.updatedLcReceive !== null && lc.updatedLcReceive !== '';
        if (hasCustomReceive) {
            return parseNum(lc.updatedLcReceive);
        }

        const matchedStocks = stockByLc[lcNoClean] || [];
        const receivedQtyKg = sumStockReceiveQtyKg(matchedStocks);

        const matchedSales = borderSalesByLc[lcNoClean] || [];
        const borderSaleQtyKg = matchedSales.reduce((sum, s) => sum + getBorderSaleQtyForLc(s, lcNoClean), 0);

        return Math.round((receivedQtyKg + borderSaleQtyKg) * 100) / 100;
    };

    // Calculate dynamic remaining quantity for each IP using sequential consumption.
    // IPs with the same product share a pool of LC consumption — fill first IP completely, then next.
    const enrichedIpRecords = useMemo(() => {
        // Helpers
        const matchProduct = (nameA, nameB) => {
            const cleanA = (nameA || '').toLowerCase().trim();
            const cleanB = (nameB || '').toLowerCase().trim();
            if (!cleanA || !cleanB) return false;
            if (cleanA === cleanB || cleanA.includes(cleanB) || cleanB.includes(cleanA)) return true;

            const prod = products.find(p => {
                const pName = (p.name || '').toLowerCase().trim();
                const pIpName = (p.ipName || '').toLowerCase().trim();
                return (pName === cleanA && pIpName === cleanB) || (pName === cleanB && pIpName === cleanA);
            });
            return !!prod;
        };

        const isLcLinkedToIp = (lc, ip) => {
            if (!lc || !ip) return false;
            const ipNo = String(ip.ipNumber || '').trim();
            const ipNoClean = cleanLc(ipNo);
            const ipIdStr = String(ip._id || '');

            // 1. Direct ipNumbers array
            if (Array.isArray(lc.ipNumbers) && lc.ipNumbers.length > 0) {
                if (lc.ipNumbers.some(n => {
                    const str = String(n).trim();
                    return str === ipNo || (cleanLc(str) && cleanLc(str) === ipNoClean);
                })) return true;
            }

            // 2. Direct string fields: ipNo, ipNumber, ip_number, ipRef
            const singleIp = String(lc.ipNo || lc.ipNumber || lc.ip_number || lc.ipRef || '').trim();
            if (singleIp) {
                const parts = singleIp.split(',').map(s => s.trim()).filter(Boolean);
                if (parts.some(n => n === ipNo || (cleanLc(n) && cleanLc(n) === ipNoClean))) return true;
            }

            // 3. Mongo ID match
            const lcIpId = String(lc.ipId || lc.ipRecordId || lc.ip_id || '');
            if (lcIpId && ipIdStr && lcIpId === ipIdStr) return true;

            // 4. ipDetails array
            if (Array.isArray(lc.ipDetails) && lc.ipDetails.length > 0) {
                if (lc.ipDetails.some(d => {
                    const dNo = String(d.ipNo || d.ipNumber || '').trim();
                    const dId = String(d.ipId || d._id || '');
                    return dNo === ipNo || (cleanLc(dNo) && cleanLc(dNo) === ipNoClean) || (dId && dId === ipIdStr);
                })) return true;
            }

            // 5. Linked via PI (Proforma Invoice) ONLY if LC has NO explicit IP fields
            const hasExplicitIp = (Array.isArray(lc.ipNumbers) && lc.ipNumbers.length > 0) ||
                !!(lc.ipNo || lc.ipNumber || lc.ip_number || lc.ipRef || lc.ipId || lc.ipRecordId || lc.ip_id) ||
                (Array.isArray(lc.ipDetails) && lc.ipDetails.length > 0);

            if (!hasExplicitIp && Array.isArray(piRecords) && piRecords.length > 0) {
                const lcPiNo = String(lc.piNo || lc.piNumber || '').trim();
                const lcPiId = String(lc.piId || lc.pi_id || '');
                if (lcPiNo || lcPiId) {
                    const matchingPi = piRecords.find(pi => {
                        if (lcPiId && String(pi._id || '') === lcPiId) return true;
                        if (lcPiNo && String(pi.piNo || pi.piNumber || '').trim() === lcPiNo) return true;
                        return false;
                    });
                    if (matchingPi) {
                        const piIps = Array.isArray(matchingPi.ipNumbers) && matchingPi.ipNumbers.length > 0
                            ? matchingPi.ipNumbers.map(s => String(s).trim())
                            : String(matchingPi.ipNo || matchingPi.ipNumber || '').split(',').map(s => s.trim()).filter(Boolean);
                        if (piIps.some(n => n === ipNo || (cleanLc(n) && cleanLc(n) === ipNoClean))) return true;
                    }
                }
            }

            return false;
        };

        const getLcProductQtyInKg = (lc, productKey, ipNo = '') => {
            let baseQtyKg = 0;
            if (Array.isArray(lc.productsList) && lc.productsList.length > 0) {
                let matched = lc.productsList;
                if (productKey) {
                    matched = lc.productsList.filter(p => matchProduct(p.productName, productKey));
                }
                if (matched.length > 0) {
                    baseQtyKg = matched.reduce((sum, p) => {
                        const q = parseNum(p.quantity);
                        return sum + (q < 50000 ? q * 1000 : q);
                    }, 0);
                }
            }
            if (baseQtyKg === 0 && Array.isArray(lc.items) && lc.items.length > 0) {
                let matched = lc.items;
                if (productKey) {
                    matched = lc.items.filter(i => matchProduct(i.productName || i.name, productKey));
                }
                if (matched.length > 0) {
                    baseQtyKg = matched.reduce((sum, i) => {
                        const q = parseNum(i.quantity || i.qty);
                        return sum + (q < 50000 ? q * 1000 : q);
                    }, 0);
                }
            }
            if (baseQtyKg === 0 && (!productKey || matchProduct(lc.productName, productKey))) {
                const q = parseNum(lc.quantity || lc.totalQuantity || lc.lcQuantity);
                if (q > 0) baseQtyKg = q < 50000 ? q * 1000 : q;
            }

            // Add tolerance extra qty if this is for a specific IP and it's the designated tolerance IP
            if (baseQtyKg > 0 && ipNo && lc.enableValueQtyAdjustment && lc.adjustedQuantity) {
                const lcIpNos = Array.isArray(lc.ipNumbers) && lc.ipNumbers.length > 0
                    ? lc.ipNumbers.map(s => String(s).trim()).filter(Boolean)
                    : (lc.ipNo ? lc.ipNo.split(',').map(s => s.trim()).filter(Boolean) : []);
                const toleranceIpNo = String(lc.toleranceIpNo || lcIpNos[0] || '').trim();
                if (ipNo === toleranceIpNo) {
                    const adjQtyRaw = parseNum(lc.adjustedQuantity);
                    const adjQtyKg = adjQtyRaw < 50000 ? adjQtyRaw * 1000 : adjQtyRaw;
                    const extraKg = Math.max(0, adjQtyKg - baseQtyKg);
                    baseQtyKg += extraKg;
                }
            }

            return baseQtyKg;
        };


        // --- Step 1: Compute LC REM per IP using sequential FIFO multi-IP deduction ---
        const isValidLcStatus = (lc) => {
            const st = (lc?.status || '').toLowerCase();
            return !st.includes('rejected') && st !== 'requested';
        };
        const validLcRecords = (lcRecords || []).filter(isValidLcStatus);

        const lcRemMap = {}; // ipNumber -> LC REM value
        ipRecords.forEach(ip => {
            lcRemMap[ip.ipNumber] = parseNum(ip.quantity) || 0;
        });

        const sortedLcRecords = [...validLcRecords].sort((a, b) => new Date(a.openingDate || a.createdAt || 0) - new Date(b.openingDate || b.createdAt || 0));

        // Track allocated quantity per (lc, ip)
        const lcIpAllocatedMap = {};

        sortedLcRecords.forEach(lc => {
            const baseLcQtyKg = getLcProductQtyInKg(lc, '');
            if (baseLcQtyKg <= 0) return;

            // Get explicit list of IP numbers on the LC
            let linkedIpNos = Array.isArray(lc.ipNumbers) && lc.ipNumbers.length > 0
                ? lc.ipNumbers.map(s => String(s).trim()).filter(Boolean)
                : (lc.ipNo ? lc.ipNo.split(',').map(s => s.trim()).filter(Boolean) : []);

            let linkedIpsForLc = [];
            if (linkedIpNos.length > 0) {
                linkedIpsForLc = linkedIpNos.map(ipNo => {
                    const clean = cleanLc(ipNo);
                    return ipRecords.find(ip => ip.ipNumber === ipNo || cleanLc(ip.ipNumber) === clean);
                }).filter(Boolean);
            }

            if (linkedIpsForLc.length === 0) {
                linkedIpsForLc = ipRecords.filter(ip => isLcLinkedToIp(lc, ip));
            }

            if (linkedIpsForLc.length === 0) return;

            // Calculate tolerance extra qty to add to the designated IP
            const isToleranceEnabled = !!lc.enableValueQtyAdjustment;
            const toleranceIpNo = String(lc.toleranceIpNo || linkedIpNos[0] || '').trim();
            // Estimate tolerance qty: up to 10% of base qty, capped at excess above capacity
            let toleranceQtyKg = 0;
            if (isToleranceEnabled) {
                const rawBalance = baseLcQtyKg * -1; // will be recalculated per-lc
                const maxAdj = baseLcQtyKg * 0.10;
                // Use adjustedQuantity if saved on lc, else estimate
                const adjQtyTon = parseNum(lc.adjustedQuantity);
                if (adjQtyTon > 0) {
                    const adjQtyKg = adjQtyTon < 50000 ? adjQtyTon * 1000 : adjQtyTon;
                    toleranceQtyKg = Math.max(0, adjQtyKg - baseLcQtyKg);
                }
            }

            const lcId1 = lc.lcNo ? String(lc.lcNo).trim() : '';
            const lcId2 = lc._id ? String(lc._id).trim() : '';
            let remainingLcQtyToDeduct = baseLcQtyKg;
            for (const ip of linkedIpsForLc) {
                if (remainingLcQtyToDeduct <= 0) break;
                const isTolIp = isToleranceEnabled && (
                    ip.ipNumber === toleranceIpNo ||
                    (cleanLc(ip.ipNumber) && cleanLc(ip.ipNumber) === cleanLc(toleranceIpNo))
                );
                const extraForThisIp = isTolIp ? toleranceQtyKg : 0;
                const totalForThisIp = remainingLcQtyToDeduct + extraForThisIp;
                const currentAvail = lcRemMap[ip.ipNumber] || 0;
                const capForThisIp = currentAvail + extraForThisIp;
                const toDeduct = Math.min(capForThisIp, totalForThisIp);
                const baseDeduct = Math.max(0, toDeduct - extraForThisIp);
                lcRemMap[ip.ipNumber] = Math.max(0, currentAvail - baseDeduct);
                remainingLcQtyToDeduct = Math.max(0, remainingLcQtyToDeduct - baseDeduct);

                if (lcId1) lcIpAllocatedMap[`${lcId1}_${ip.ipNumber}`] = toDeduct;
                if (lcId2) lcIpAllocatedMap[`${lcId2}_${ip.ipNumber}`] = toDeduct;
                if (lcId1) lcIpAllocatedMap[`${cleanLc(lcId1)}_${cleanLc(ip.ipNumber)}`] = toDeduct;
                if (lcId2) lcIpAllocatedMap[`${lcId2}_${cleanLc(ip.ipNumber)}`] = toDeduct;
            }
        });

        const getLcReceiveQtyForIp = (lc, targetIp) => {
            const totalConsumption = getLcReceiveQty(lc);
            if (totalConsumption <= 0) return 0;

            const targetIpNo = String(targetIp?.ipNumber || '').trim();
            const targetIpNoClean = cleanLc(targetIpNo);

            let lcIpNos = Array.isArray(lc.ipNumbers) && lc.ipNumbers.length > 0
                ? lc.ipNumbers.map(s => String(s).trim()).filter(Boolean)
                : (lc.ipNo ? lc.ipNo.split(',').map(s => s.trim()).filter(Boolean) : []);

            if (lcIpNos.length === 0) {
                lcIpNos = ipRecords.filter(ip => isLcLinkedToIp(lc, ip)).map(ip => String(ip.ipNumber || '').trim()).filter(Boolean);
            }

            if (lcIpNos.length <= 1) {
                return totalConsumption;
            }

            let remCons = totalConsumption;
            const lcNoStr = lc.lcNo ? String(lc.lcNo).trim() : '';
            const lcIdStr = lc._id ? String(lc._id).trim() : '';

            for (const ipNo of lcIpNos) {
                const ipRecordForNo = (ipRecords || []).find(i => {
                    const num = String(i.ipNumber || '').trim();
                    return num === ipNo || (cleanLc(num) && cleanLc(num) === cleanLc(ipNo));
                }) || targetIp;

                const actualIpNo = ipRecordForNo?.ipNumber || ipNo;
                const cleanActualIpNo = cleanLc(actualIpNo);

                const allocatedQtyForIp = lcIpAllocatedMap[`${lcNoStr}_${actualIpNo}`] ??
                    lcIpAllocatedMap[`${lcIdStr}_${actualIpNo}`] ??
                    lcIpAllocatedMap[`${cleanLc(lcNoStr)}_${cleanActualIpNo}`] ??
                    lcIpAllocatedMap[`${lcIdStr}_${cleanActualIpNo}`] ??
                    getLcProductQtyInKg(lc, ipRecordForNo?.productName, actualIpNo);

                const consumedFromIp = Math.min(allocatedQtyForIp, remCons);
                remCons = Math.max(0, remCons - consumedFromIp);

                if (ipNo === targetIpNo || cleanLc(ipNo) === targetIpNoClean || (ipRecordForNo && cleanLc(ipRecordForNo.ipNumber) === targetIpNoClean)) {
                    return consumedFromIp;
                }
            }
            return 0;
        };

        // --- Step 2: Enrich each IP record with computed values ---
        return ipRecords.map(ip => {
            const relatedLcs = validLcRecords.filter(lc => isLcLinkedToIp(lc, ip));
            const ipQty = parseNum(ip.quantity) || 0;

            // Total IP Qty consumed by all LCs linked to this IP (including tolerance)
            const totalLcQtyKg = relatedLcs.reduce((sum, lc) => sum + getLcProductQtyInKg(lc, ip.productName, ip.ipNumber), 0);

            // LC REM = Remaining capacity for opening LCs on this IP (FIFO allocated)
            const rawRemQty = lcRemMap[ip.ipNumber] !== undefined ? lcRemMap[ip.ipNumber] : Math.max(0, ipQty - totalLcQtyKg);
            const calculatedRemQty = Math.round(rawRemQty * 100) / 100;

            // IP Balance = IP Qty - Total LC Receive on this IP
            const totalLcReceiveOnIp = relatedLcs.reduce((sum, lc) => sum + getLcReceiveQtyForIp(lc, ip), 0);
            const calculatedIpBalance = Math.round(Math.max(0, ipQty - totalLcReceiveOnIp) * 100) / 100;

            let computedStatus = "Active";
            if (ip.closeDate) {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const closeDate = new Date(ip.closeDate);
                closeDate.setHours(0, 0, 0, 0);
                const diffDays = Math.ceil((closeDate - today) / (1000 * 60 * 60 * 24));

                let isExtended = ip.isExtended;
                if (!isExtended && ip.openingDate) {
                    const openDate = new Date(ip.openingDate);
                    const closeDateObj = new Date(ip.closeDate);
                    if (!isNaN(openDate.getTime()) && !isNaN(closeDateObj.getTime())) {
                        const diffMs = closeDateObj.getTime() - openDate.getTime();
                        const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
                        if (diffDays > 121) {
                            isExtended = true;
                        }
                    }
                }

                if (closeDate < today) {
                    computedStatus = "Expired";
                } else if (diffDays <= 5) {
                    computedStatus = "Expire Soon";
                } else if (isExtended) {
                    computedStatus = "Extended";
                }
            }

            return {
                ...ip,
                remainingQuantity: calculatedRemQty,
                ipBalance: calculatedIpBalance,
                totalLcCount: relatedLcs.length,
                computedStatus
            };
        });
    }, [ipRecords, lcRecords, piRecords, allStockRecords, allSalesRecords]);



    // Client-side IP expiry notification triggers removed. Handled server-side now.

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => {
            const newData = { ...prev, [name]: value };

            // Automatically add 120 days from opening date
            if (name === 'openingDate' && value) {
                const openDate = new Date(value);
                if (!isNaN(openDate.getTime())) {
                    const closeDate = new Date(openDate);
                    closeDate.setDate(closeDate.getDate() + 120);
                    newData.closeDate = closeDate.toISOString().split('T')[0];
                    newData.isExtended = false;
                }
            }

            if (name === 'closeDate') {
                if (newData.openingDate && value) {
                    const openDate = new Date(newData.openingDate);
                    const closeDateObj = new Date(value);
                    if (!isNaN(openDate.getTime()) && !isNaN(closeDateObj.getTime())) {
                        const diffMs = closeDateObj.getTime() - openDate.getTime();
                        const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
                        if (diffDays > 120) {
                            newData.isExtended = true;
                        } else {
                            newData.isExtended = false;
                        }
                    }
                } else {
                    newData.isExtended = true;
                }
            }

            return newData;
        });
    };

    const handleIpDropdownSelect = (field, value) => {
        setFormData(prev => ({ ...prev, [field]: value }));
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleDropdownKeyDown = (e, dropdownId, options = [], field) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedIndex(prev => Math.min(prev + 1, options.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const indexToSelect = (highlightedIndex >= 0 && highlightedIndex < options.length) ? highlightedIndex : 0;
            if (options && options.length > 0) {
                const selected = options[indexToSelect];
                const value = selected.ipName || selected.name || selected.value || selected.bankName || selected.ipNumber || selected;

                if (dropdownId.startsWith('filter-')) {
                    const filterField = dropdownId.replace('filter-', '');
                    const actualField = filterField === 'product' ? 'productName' : filterField;
                    setFilters(prev => ({ ...prev, [actualField]: value }));
                    setActiveDropdown(null);
                    setHighlightedIndex(-1);
                } else if (dropdownId === 'ip-product') {
                    // For product, value is the ipName or name
                    setFormData(prev => ({ ...prev, productName: value }));
                    setActiveDropdown(null);
                    setHighlightedIndex(-1);
                } else {
                    handleIpDropdownSelect(field || dropdownId, value);
                }
            }
        } else if (e.key === 'Escape') {
            setActiveDropdown(null);
        }
    };

    const getEmptyFieldsForIP = (data) => {
        const empty = [];
        const check = (val, label) => {
            if (val === undefined || val === null || String(val).trim() === '') {
                empty.push(label);
            }
        };

        check(data.openingDate, 'Date');
        check(data.closeDate, 'Close Date');
        check(data.ipNumber, 'IP Number');
        check(data.referenceNo, 'Reference No');
        check(data.ipParty, 'Importer');
        check(data.productName, 'IP Product Name');
        if (data.quantity === undefined || data.quantity === null || String(data.quantity).trim() === '' || parseFloat(data.quantity) <= 0) {
            empty.push('Quantity (kg)');
        }
        check(data.port, 'Port');
        if (!data.ipAttachment || String(data.ipAttachment).trim() === '') {
            empty.push('PDF Attachment');
        }

        return empty;
    };

    const executeSubmit = async () => {
        setIsSubmitting(true);
        setSubmitStatus(null);

        try {
            const url = editingId
                ? `${API_BASE_URL}/api/ip-records/${editingId}`
                : `${API_BASE_URL}/api/ip-records`;

            const payload = {
                ...formData,
                entryBy: editingId ? (formData.entryBy || currentUser?.username || currentUser?.id || currentUser?.employeeId || '') : (currentUser?.username || currentUser?.id || currentUser?.employeeId || ''),
                entryByName: editingId ? (formData.entryByName || currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || currentUser?.username || '') : (currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || currentUser?.username || '')
            };

            if (editingId) {
                await axios.put(url, payload);

                // Add notification for IP Update
                if (addNotification) {
                    addNotification(
                        'IP Record Updated',
                        `IP No: ${formData.ipNumber} has been updated by ${currentUser?.name || currentUser?.username}.`,
                        ['Admin', 'Incharge', 'LC Manager', 'Border Manager', 'Data Entry']
                    );
                }
            } else {
                await axios.post(url, payload);

                // Add notification for New IP
                if (addNotification) {
                    addNotification(
                        'New IP Added',
                        `A new IP (No: ${formData.ipNumber}) has been added for ${formData.ipParty} by ${currentUser?.name || currentUser?.username}.`,
                        ['Admin', 'Incharge', 'LC Manager', 'Border Manager', 'Data Entry']
                    );
                }
            }
            setSubmitStatus('success');
            queryClient.invalidateQueries({ queryKey: ['ip-records'] });
            queryClient.invalidateQueries({ queryKey: ['pi'] });
            queryClient.invalidateQueries({ queryKey: ['lc-management'] });
            queryClient.invalidateQueries({ queryKey: ['packing-lists'] });
            queryClient.invalidateQueries({ queryKey: ['packingLists'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'ip-records' } }));
            setShowIpForm(false);
            resetIpForm();
            fetchIpRecords(true);
        } catch (error) {
            console.error('Error saving IP record:', error);
            setSubmitStatus('error');
            fetchIpRecords(true);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSubmit = async (e) => {
        if (e && e.preventDefault) e.preventDefault();

        // Prevent submission if duplicate IP Number
        if (isDuplicateIpNumber) {
            setSubmitStatus('error');
            return;
        }

        const emptyFields = getEmptyFieldsForIP(formData);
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

    const resetIpForm = () => {
        setFormData({
            openingDate: '',
            closeDate: '',
            ipNumber: '',
            referenceNo: '',
            ipParty: '',
            productName: '',
            product: null,
            quantity: '',
            remainingQuantity: '',
            port: '',
            status: 'Active',
            ipAttachment: '',
            ipAttachmentName: '',
            isExtended: false,
            entryBy: '',
            entryByName: ''
        });
        setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null });
        setEditingId(null);
        setSubmitStatus(null);
    };

    const handleFileChange = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        // Check file type
        if (file.type !== 'application/pdf') {
            alert('Only PDF files are allowed.');
            return;
        }

        // Check file size (500KB = 500 * 1024 bytes)
        const maxSize = 500 * 1024;
        if (file.size > maxSize) {
            alert('File size exceeds the 500KB limit.');
            return;
        }

        const reader = new FileReader();
        reader.onloadend = () => {
            setFormData(prev => ({
                ...prev,
                ipAttachment: reader.result,
                ipAttachmentName: file.name
            }));
        };
        reader.readAsDataURL(file);
    };

    const removeAttachment = () => {
        setFormData(prev => ({
            ...prev,
            ipAttachment: '',
            ipAttachmentName: ''
        }));
    };

    const downloadPDF = (base64Data, fileName) => {
        if (!base64Data) return;
        const link = document.createElement('a');
        link.href = base64Data;
        link.download = fileName || 'IP_Document.pdf';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const handleViewAttachment = async (record) => {
        const hasPdf = Boolean(record.ipAttachment || record.hasAttachment);
        if (!hasPdf) {
            alert("No PDF document has been uploaded for this IP record.");
            return;
        }
        if (record.ipAttachment) {
            setViewingPdf(record.ipAttachment);
            setViewingPdfName(record.ipAttachmentName || `IP_${record.ipNumber || 'document'}.pdf`);
            return;
        }
        try {
            const res = await axios.get(`${API_BASE_URL}/api/ip-records/${record._id}/attachment`);
            if (res.data?.ipAttachment) {
                record.ipAttachment = res.data.ipAttachment;
                record.ipAttachmentName = res.data.ipAttachmentName || record.ipAttachmentName;
                setViewingPdf(res.data.ipAttachment);
                setViewingPdfName(res.data.ipAttachmentName || `IP_${record.ipNumber || 'document'}.pdf`);
            } else {
                alert("No PDF document has been uploaded for this IP record.");
            }
        } catch (err) {
            console.error('Failed to load attachment:', err);
            alert("Error loading PDF attachment.");
        }
    };

    const handleEdit = async (record) => {
        setFormData({
            openingDate: record.openingDate || '',
            closeDate: record.closeDate || '',
            ipNumber: record.ipNumber || '',
            referenceNo: record.referenceNo || '',
            ipParty: record.ipParty || '',
            productName: record.productName || '',
            quantity: record.quantity || '',
            port: record.port || '',
            ipAttachment: record.ipAttachment || '',
            ipAttachmentName: record.ipAttachmentName || '',
            isExtended: record.isExtended || false,
            entryBy: record.entryBy || record.createdBy || record.userId || '',
            entryByName: record.entryByName || record.createdByName || ''
        });
        setEditingId(record._id);
        setShowIpForm(true);

        if (!record.ipAttachment && record.hasAttachment) {
            try {
                const res = await axios.get(`${API_BASE_URL}/api/ip-records/${record._id}/attachment`);
                if (res.data?.ipAttachment) {
                    record.ipAttachment = res.data.ipAttachment;
                    record.ipAttachmentName = res.data.ipAttachmentName || record.ipAttachmentName;
                    setFormData(prev => ({
                        ...prev,
                        ipAttachment: res.data.ipAttachment,
                        ipAttachmentName: res.data.ipAttachmentName || prev.ipAttachmentName
                    }));
                }
            } catch (err) {
                console.error('Failed to load attachment for editing:', err);
            }
        }
    };

    const handleDelete = (id) => {
        if (!canDelete) {
            alert('Forbidden: You do not have permission to delete IP records');
            return;
        }
        onDeleteConfirm({ show: true, type: 'ip', id, isBulk: false });
    };

    const toggleSelection = (id) => {
        const newSelected = new Set(selectedItems);
        if (newSelected.has(id)) {
            newSelected.delete(id);
        } else {
            newSelected.add(id);
        }
        setSelectedItems(newSelected);
        if (newSelected.size === 0) setIsSelectionMode(false);
    };

    const toggleSelectAll = (records) => {
        if (selectedItems.size === records.length) {
            setSelectedItems(new Set());
            setIsSelectionMode(false);
        } else {
            setSelectedItems(new Set(records.map(r => r._id)));
            setIsSelectionMode(true);
        }
    };

    const requestSort = (key) => {
        setSortConfig(prev => ({
            ...prev,
            ip: {
                key,
                direction: prev.ip?.key === key && prev.ip?.direction === 'asc' ? 'desc' : 'asc'
            }
        }));
    };

    const sortData = (data) => {
        if (!sortConfig.ip?.key) return data;
        return [...data].sort((a, b) => {
            let aVal = a[sortConfig.ip.key];
            let bVal = b[sortConfig.ip.key];
            if (sortConfig.ip.key === 'entryBy') {
                aVal = getEntryByName(a.entryBy || a.createdBy || a.userId, a.entryByName || a.createdByName);
                bVal = getEntryByName(b.entryBy || b.createdBy || b.userId, b.entryByName || b.createdByName);
            }
            if (aVal < bVal) return sortConfig.ip.direction === 'asc' ? -1 : 1;
            if (aVal > bVal) return sortConfig.ip.direction === 'asc' ? 1 : -1;
            return 0;
        });
    };


    const resetFilters = () => {
        try {
            localStorage.setItem('ip_status_filter_default', JSON.stringify(['except_expired']));
        } catch (e) {}
        setFilters({
            quickRange: 'all',
            selectedMonth: new Date().getMonth() + 1,
            selectedYear: new Date().getFullYear(),
            startDate: '',
            endDate: '',
            port: '',
            importer: '',
            productName: '',
            status: ['except_expired']
        });
    };

    const filteredIpRecords = useMemo(() => {
        const isSearching = Boolean(searchQuery && searchQuery.trim());
        const searchTokens = isSearching
            ? searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
            : [];

        return enrichedIpRecords.filter(record => {
            // Best searching option: intelligent multi-term search across all fields
            if (isSearching && searchTokens.length > 0) {
                const entryByName = getEntryByName(record.entryBy || record.createdBy || record.userId, record.entryByName || record.createdByName);
                const openDateStr = record.openingDate ? formatDate(record.openingDate) : '';
                const closeDateStr = record.closeDate ? formatDate(record.closeDate) : '';
                
                const rawIpNo = String(record.ipNumber || '').toLowerCase();
                const cleanIpNo = rawIpNo.replace(/[^a-z0-9]/g, '');
                const rawRefNo = String(record.referenceNo || '').toLowerCase();
                const cleanRefNo = rawRefNo.replace(/[^a-z0-9]/g, '');

                const qtyStr = String(record.quantity || '');
                const remQtyStr = String(record.remainingQuantity || '');
                const balStr = String(record.ipBalance || '');

                const searchTargets = [
                    rawIpNo,
                    cleanIpNo,
                    rawRefNo,
                    cleanRefNo,
                    String(record.ipParty || '').toLowerCase(),
                    String(record.port || '').toLowerCase(),
                    String(record.productName || '').toLowerCase(),
                    String(record.computedStatus || '').toLowerCase(),
                    String(record.status || '').toLowerCase(),
                    openDateStr.toLowerCase(),
                    closeDateStr.toLowerCase(),
                    qtyStr,
                    remQtyStr,
                    balStr,
                    String(record.totalLcCount || ''),
                    String(record.entryBy || '').toLowerCase(),
                    String(entryByName || '').toLowerCase()
                ];

                const combinedBlob = searchTargets.join(' ');
                const cleanBlob = combinedBlob.replace(/[^a-z0-9]/g, '');

                // Every token must match somewhere in this record
                const matchesAllTokens = searchTokens.every(token => {
                    const cleanToken = token.replace(/[^a-z0-9]/g, '');
                    if (combinedBlob.includes(token)) return true;
                    if (cleanToken && cleanBlob.includes(cleanToken)) return true;
                    return false;
                });

                if (!matchesAllTokens) return false;
            }

            // Apply filters
            if (filters.port && record.port !== filters.port) return false;
            if (filters.importer && record.ipParty !== filters.importer) return false;
            if (filters.productName && record.productName !== filters.productName) return false;

            // Status filter: when searching, show whatever the status is
            if (!isSearching) {
                const recStatus = (record.computedStatus || '').trim().toLowerCase();
                const statusList = Array.isArray(filters.status)
                    ? filters.status
                    : (filters.status ? [filters.status] : ['except_expired']);

                if (statusList.includes('all')) {
                    // Show all records
                } else if (statusList.includes('except_expired')) {
                    if (recStatus === 'expired') return false;
                } else {
                    const lowerStatuses = statusList.map(s => String(s).trim().toLowerCase());
                    if (!lowerStatuses.includes(recStatus)) return false;
                }
            }

            // Date filtering: when searching, show whatever the date is
            if (!isSearching && (filters.startDate || filters.endDate)) {
                const recordDate = new Date(record.openingDate);
                if (filters.startDate && recordDate < new Date(filters.startDate)) return false;
                if (filters.endDate && recordDate > new Date(filters.endDate)) return false;
            }

            // Quick range filtering: when searching, show whatever the date is
            if (!isSearching && filters.quickRange !== 'all' && filters.quickRange !== 'custom') {
                const now = new Date();
                const recordDate = new Date(record.openingDate);
                if (filters.quickRange === 'weekly') {
                    // Running week: Monday to Sunday of current week
                    const dayOfWeek = now.getDay();
                    const diffToMonday = (dayOfWeek === 0 ? -6 : 1 - dayOfWeek);
                    const weekStart = new Date(now);
                    weekStart.setDate(now.getDate() + diffToMonday);
                    weekStart.setHours(0, 0, 0, 0);
                    const weekEnd = new Date(weekStart);
                    weekEnd.setDate(weekStart.getDate() + 6);
                    weekEnd.setHours(23, 59, 59, 999);
                    if (recordDate < weekStart || recordDate > weekEnd) return false;
                }
                if (filters.quickRange === 'monthly') {
                    const month = filters.selectedMonth || (now.getMonth() + 1);
                    const year = filters.selectedYear || now.getFullYear();
                    if (recordDate.getMonth() + 1 !== month || recordDate.getFullYear() !== year) return false;
                }
                if (filters.quickRange === 'yearly') {
                    const year = filters.selectedYear || now.getFullYear();
                    if (recordDate.getFullYear() !== year) return false;
                }
            }

            return true;
        });
    }, [enrichedIpRecords, searchQuery, filters, getEntryByName]);

    const sortedIpRecords = useMemo(() => {
        return sortData(filteredIpRecords);
    }, [filteredIpRecords, sortConfig.ip]);

    const totalPages = Math.max(1, Math.ceil(sortedIpRecords.length / pageSize));

    useEffect(() => {
        if (currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [totalPages, currentPage]);

    // Reset to page 1 whenever search query or filters change
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, filters]);

    // Only load and render the selected page's rows in the DOM
    const paginatedIpRecords = useMemo(() => {
        if (pageSize >= sortedIpRecords.length) return sortedIpRecords;
        const startIndex = (currentPage - 1) * pageSize;
        return sortedIpRecords.slice(startIndex, startIndex + pageSize);
    }, [sortedIpRecords, currentPage, pageSize]);

    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const matcher = (r) =>
            String(r._id) === cleanH ||
            (r.ipNumber && String(r.ipNumber).toLowerCase().trim() === cleanH);

        const targetPage = computePageForMatch(sortedIpRecords, matcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) setCurrentPage(targetPage);
        } else if (ipRecords.some(matcher)) {
            if (searchQuery) setSearchQuery('');
            setFilters(prev => {
                const statusArr = Array.isArray(prev.status) ? prev.status : [prev.status];
                const hasActive =
                    (prev.quickRange && prev.quickRange !== 'all') ||
                    prev.startDate || prev.endDate ||
                    prev.port || prev.importer || prev.productName ||
                    !statusArr.includes('all');
                if (!hasActive) return prev;
                return {
                    ...prev,
                    quickRange: 'all',
                    startDate: '',
                    endDate: '',
                    port: '',
                    importer: '',
                    productName: '',
                    status: ['all']
                };
            });
        }
        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, sortedIpRecords, ipRecords, pageSize]);

    const generatePDFReport = () => {
        const totals = {
            totalQuantity: sortedIpRecords.reduce((sum, r) => sum + (parseFloat(r.quantity) || 0), 0),
            totalRemainingQuantity: sortedIpRecords.reduce((sum, r) => sum + (parseFloat(r.remainingQuantity) || 0), 0),
            totalIpBalance: sortedIpRecords.reduce((sum, r) => sum + (parseFloat(r.ipBalance) || 0), 0),
            totalLcCount: sortedIpRecords.reduce((sum, r) => sum + (parseInt(r.totalLcCount) || 0), 0)
        };

        generateIPManagementReportPDF(
            sortedIpRecords,
            totals,
            searchQuery,
            filters
        );
    };

    return (
        <div className="ip-management space-y-6">
            {!showIpForm && (
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="w-full md:w-1/4 text-center md:text-left">
                        <h2 className="text-2xl font-bold text-gray-800" style={{ margin: 0 }}>IP Management</h2>
                    </div>

                    <div className="w-full md:flex-1 md:max-w-md md:mx-auto relative group px-2 md:px-0">
                        <div className="absolute inset-y-0 left-0 pl-5 md:pl-3.5 flex items-center pointer-events-none">
                            <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                        </div>
                        <input
                            type="text"
                            placeholder="Search IP No, Party, Product or Ref..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="block w-full pl-12 md:pl-10 pr-10 py-2.5 md:py-2 bg-white/50 border border-gray-200 rounded-xl text-[13px] text-center md:text-left placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none shadow-sm focus:bg-white"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                className="absolute inset-y-0 right-0 pr-5 md:pr-3.5 flex items-center text-gray-400 hover:text-gray-600 transition-colors"
                                title="Clear search"
                            >
                                <XIcon className="h-4 w-4" />
                            </button>
                        )}
                    </div>

                    <div className="w-full md:w-1/4 flex justify-end z-50 gap-2 sm:gap-3">
                        <div className="relative flex-1 md:flex-none">
                            <button
                                ref={filterButtonRef}
                                onClick={() => setShowFilters(!showFilters)}
                                className={`w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-xl transition-all border h-[40px] ${showFilters || hasCustomFilters ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                            >
                                <FunnelIcon className={`w-4 h-4 ${(showFilters || hasCustomFilters) ? 'text-white' : 'text-gray-400'}`} />
                                <span className="text-sm font-medium">Filter</span>
                            </button>

                            {/* Floating Filter Panel */}
                            {showFilters && (
                                <div ref={filterPanelRef} className="fixed inset-x-4 top-24 md:absolute md:inset-auto md:right-0 md:mt-3 w-auto md:w-[460px] bg-white/95 backdrop-blur-2xl border border-gray-100 rounded-2xl shadow-2xl z-[60] p-4 md:p-6 animate-in fade-in zoom-in duration-200 text-left max-h-[85vh] overflow-y-auto custom-scrollbar">
                                    <div className="flex items-center justify-between mb-5 pb-2 border-b border-gray-100">
                                        <h4 className="font-extrabold text-gray-900 text-lg">Advance Filter</h4>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                resetFilters();
                                                setShowFilters(false);
                                            }}
                                            className="text-[11px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-widest transition-colors"
                                        >
                                            RESET ALL
                                        </button>
                                    </div>

                                    <div className="space-y-5">
                                        {/* Status Filter */}
                                        <div className="space-y-2 text-center pb-3 border-b border-gray-100">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">Status</label>
                                            <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2">
                                                {[
                                                    {
                                                        label: 'All Except Expired',
                                                        value: 'except_expired',
                                                        activeCls: 'bg-blue-600 text-white shadow-md shadow-blue-500/30 font-bold',
                                                        inactiveCls: 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                                    },
                                                    {
                                                        label: 'All',
                                                        value: 'all',
                                                        activeCls: 'bg-gray-800 text-white shadow-md shadow-gray-700/30 font-bold',
                                                        inactiveCls: 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                                    },
                                                    {
                                                        label: 'Active',
                                                        value: 'Active',
                                                        dot: 'bg-green-500',
                                                        activeCls: 'bg-green-600 text-white shadow-md shadow-green-500/30 font-bold',
                                                        inactiveCls: 'bg-green-50 text-green-700 border border-green-200/60 hover:bg-green-100'
                                                    },
                                                    {
                                                        label: 'Extended',
                                                        value: 'Extended',
                                                        dot: 'bg-blue-500',
                                                        activeCls: 'bg-blue-600 text-white shadow-md shadow-blue-500/30 font-bold',
                                                        inactiveCls: 'bg-blue-50 text-blue-700 border border-blue-200/60 hover:bg-blue-100'
                                                    },
                                                    {
                                                        label: 'Expire Soon',
                                                        value: 'Expire Soon',
                                                        dot: 'bg-amber-500',
                                                        activeCls: 'bg-amber-500 text-white shadow-md shadow-amber-500/30 font-bold',
                                                        inactiveCls: 'bg-amber-50 text-amber-700 border border-amber-200/60 hover:bg-amber-100'
                                                    },
                                                    {
                                                        label: 'Expired',
                                                        value: 'Expired',
                                                        dot: 'bg-red-500',
                                                        activeCls: 'bg-red-600 text-white shadow-md shadow-red-500/30 font-bold',
                                                        inactiveCls: 'bg-red-50 text-red-600 border border-red-200/60 hover:bg-red-100'
                                                    }
                                                ].map((opt) => {
                                                    const currentStatusList = Array.isArray(filters.status)
                                                        ? filters.status
                                                        : (filters.status ? [filters.status] : ['except_expired']);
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
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">Quick Range</label>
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
                                                        {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => (
                                                            <option key={i + 1} value={i + 1}>{m}</option>
                                                        ))}
                                                    </select>
                                                    <select
                                                        value={filters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                            <option key={y} value={y}>{y}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                            {/* Year dropdown for yearly */}
                                            {filters.quickRange === 'yearly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={filters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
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
                                            <CustomDatePicker
                                                label="From Date"
                                                value={filters.startDate}
                                                onChange={(e) => setFilters(prev => ({ ...prev, startDate: e.target.value, quickRange: 'custom' }))}
                                                name="startDate"
                                                compact={true}
                                            />
                                            <CustomDatePicker
                                                label="To Date"
                                                value={filters.endDate}
                                                onChange={(e) => setFilters(prev => ({ ...prev, endDate: e.target.value, quickRange: 'custom' }))}
                                                name="endDate"
                                                compact={true}
                                                rightAlign={true}
                                            />
                                        </div>

                                        {/* Port & Product Row */}
                                        <div className="grid grid-cols-2 gap-4">
                                            {/* Port Filter */}
                                            <div className="space-y-1.5 relative dropdown-container" ref={filterPortRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Port</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filters.port}
                                                        onChange={(e) => { setFilters(prev => ({ ...prev, port: e.target.value })); setActiveDropdown('filter-port'); setHighlightedIndex(-1); }}
                                                        onFocus={() => { setActiveDropdown('filter-port'); setHighlightedIndex(-1); }}
                                                        onKeyDown={(e) => handleDropdownKeyDown(e, 'filter-port', activePorts.filter(p => !filters.port || activePorts.some(x => x.name === filters.port) || p.name.toLowerCase().includes(filters.port.toLowerCase())), 'filter-port')}
                                                        placeholder="Search Port..."
                                                        autoComplete="off"
                                                        className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10"
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                                        {filters.port && (
                                                            <button type="button" onClick={() => setFilters(prev => ({ ...prev, port: '' }))} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {activeDropdown === 'filter-port' && (
                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in zoom-in duration-200">
                                                        {activePorts.filter(p => !filters.port || activePorts.some(x => x.name === filters.port) || p.name.toLowerCase().includes(filters.port.toLowerCase())).length > 0 ? (
                                                            activePorts.filter(p => !filters.port || activePorts.some(x => x.name === filters.port) || p.name.toLowerCase().includes(filters.port.toLowerCase())).map((port, idx) => (
                                                                <button
                                                                    key={port._id}
                                                                    type="button"
                                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setFilters(prev => ({ ...prev, port: port.name })); setActiveDropdown(null); }}
                                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium ${filters.port === port.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                >
                                                                    {port.name}
                                                                </button>
                                                            ))
                                                        ) : (
                                                            <div className="px-4 py-2 text-sm text-gray-500">No ports found</div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Product Filter */}
                                            <div className="space-y-1.5 relative dropdown-container" ref={filterProductRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Product</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filters.productName}
                                                        onChange={(e) => { setFilters(prev => ({ ...prev, productName: e.target.value })); setActiveDropdown('filter-product'); setHighlightedIndex(-1); }}
                                                        onFocus={() => { setActiveDropdown('filter-product'); setHighlightedIndex(-1); }}
                                                        onKeyDown={(e) => handleDropdownKeyDown(e, 'filter-product', products.filter(p => !filters.productName || p.name.toLowerCase().includes(filters.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(filters.productName.toLowerCase())), 'filter-product')}
                                                        placeholder="Search Product..."
                                                        autoComplete="off"
                                                        className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10"
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                                        {filters.productName && (
                                                            <button type="button" onClick={() => setFilters(prev => ({ ...prev, productName: '' }))} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {activeDropdown === 'filter-product' && (
                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in zoom-in duration-200">
                                                        {products.filter(p => !filters.productName || p.name.toLowerCase().includes(filters.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(filters.productName.toLowerCase())).length > 0 ? (
                                                            products.filter(p => !filters.productName || p.name.toLowerCase().includes(filters.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(filters.productName.toLowerCase())).map((p, idx) => (
                                                                <button
                                                                    key={p._id}
                                                                    type="button"
                                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setFilters(prev => ({ ...prev, productName: p.ipName || p.name })); setActiveDropdown(null); }}
                                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium ${filters.productName === (p.ipName || p.name) ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                >
                                                                    {p.ipName || p.name}
                                                                </button>
                                                            ))
                                                        ) : (
                                                            <div className="px-4 py-2 text-sm text-gray-500">No products found</div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Importer Filter */}
                                        <div className="space-y-1.5 relative dropdown-container" ref={filterImporterRef}>
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Importer</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={filters.importer}
                                                    onChange={(e) => { setFilters(prev => ({ ...prev, importer: e.target.value })); setActiveDropdown('filter-importer'); setHighlightedIndex(-1); }}
                                                    onFocus={() => { setActiveDropdown('filter-importer'); setHighlightedIndex(-1); }}
                                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'filter-importer', importers.filter(imp => !filters.importer || importers.some(x => x.name === filters.importer) || imp.name.toLowerCase().includes(filters.importer.toLowerCase())), 'filter-importer')}
                                                    placeholder="Search Importer..."
                                                    autoComplete="off"
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10"
                                                />
                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                                    {filters.importer && (
                                                        <button type="button" onClick={() => setFilters(prev => ({ ...prev, importer: '' }))} className="text-gray-400 hover:text-gray-600">
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                </div>
                                            </div>
                                            {activeDropdown === 'filter-importer' && (
                                                <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1 animate-in zoom-in duration-200">
                                                    {importers.filter(imp => !filters.importer || importers.some(x => x.name === filters.importer) || imp.name.toLowerCase().includes(filters.importer.toLowerCase())).length > 0 ? (
                                                        importers.filter(imp => !filters.importer || importers.some(x => x.name === filters.importer) || imp.name.toLowerCase().includes(filters.importer.toLowerCase())).map((imp, idx) => (
                                                            <button
                                                                key={imp._id}
                                                                type="button"
                                                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setFilters(prev => ({ ...prev, importer: imp.name })); setActiveDropdown(null); }}
                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium ${filters.importer === imp.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                            >
                                                                {imp.name}
                                                            </button>
                                                        ))
                                                    ) : (
                                                        <div className="px-4 py-2 text-sm text-gray-500">No importers found</div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <button
                            onClick={() => setShowReportFormatModal(true)}
                            className="w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 transition-all h-[40px] shadow-sm transform active:scale-95 md:hover:scale-105"
                            title="Export Report (PDF / Excel)"
                        >
                            <BarChartIcon className="w-4 h-4 text-gray-400" />
                            <span className="text-sm font-medium">Report</span>
                        </button>

                        {canManage && (
                            <button
                                onClick={() => setShowIpForm(!showIpForm)}
                                data-action="Create New IP"
                                title="Create New IP"
                                aria-label="Create New IP"
                                className="flex-1 md:flex-none px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl shadow-lg shadow-blue-500/30 transition-all transform hover:scale-105 flex items-center justify-center whitespace-nowrap"
                            >
                                <span className="mr-1.5 font-bold text-lg leading-none">+</span> New IP
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* Form Section - Continuing in next message due to length */}
            {showIpForm && (
                <div className="ip-form relative rounded-2xl bg-white/60 backdrop-blur-xl border border-white/50 shadow-2xl p-8 transition-all duration-300">

                    <div className="flex items-center justify-between mb-6 border-b border-gray-200/50 pb-4 relative z-10">
                        <h3 className="text-xl font-semibold text-gray-800">{editingId ? 'Edit IP Record' : 'Create New IP'}</h3>
                        <button
                            onClick={() => { setShowIpForm(false); resetIpForm(); }}
                            data-action="Close IP Form"
                            title="Close IP Form"
                            aria-label="Close IP Form"
                            className="text-gray-400 hover:text-red-500 transition-colors"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                        </button>
                    </div>

                    <form
                        onSubmit={handleSubmit}
                        noValidate
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                e.preventDefault();
                            }
                        }}
                        className="grid grid-cols-1 md:grid-cols-2 gap-6 relative z-10"
                    >
                        <CustomDatePicker
                            label="Date"
                            name="openingDate"
                            value={formData.openingDate}
                            onChange={handleInputChange}
                            required
                            compact={true}
                        />

                        <CustomDatePicker
                            label="Close Date"
                            name="closeDate"
                            value={formData.closeDate}
                            onChange={handleInputChange}
                            compact={true}
                            rightAlign={true}
                        />

                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="text-sm font-medium text-gray-700">IP Number</label>
                                {isDuplicateIpNumber && (
                                    <span className="text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full flex items-center gap-1 animate-pulse">
                                        ⚠️ Duplicate IP No
                                    </span>
                                )}
                            </div>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="ipNumber"
                                    value={formData.ipNumber}
                                    onChange={handleInputChange}
                                    required
                                    placeholder="Enter IP Number"
                                    autoComplete="off"
                                    className={`w-full px-4 py-2 bg-white/50 border rounded-lg focus:ring-2 outline-none transition-all backdrop-blur-sm ${isDuplicateIpNumber ? 'border-red-500 bg-red-50/30 text-red-900 focus:ring-red-500 focus:border-red-500' : 'border-gray-200/60 focus:ring-blue-500 focus:border-transparent'}`}
                                />
                            </div>
                            {isDuplicateIpNumber && (
                                <p className="text-xs text-red-600 font-semibold flex items-center gap-1 mt-1 animate-in fade-in duration-200">
                                    <svg className="w-3.5 h-3.5 shrink-0 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                    </svg>
                                    <span>Duplicate IP Number detected! This IP Number already exists and cannot be saved.</span>
                                </p>
                            )}
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Reference No</label>
                            <input
                                type="text"
                                name="referenceNo"
                                value={formData.referenceNo}
                                onChange={handleInputChange}
                                required
                                placeholder="REF-12345"
                                autoComplete="off"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm"
                            />
                        </div>

                        <div className="col-span-1 md:col-span-2 space-y-2 relative dropdown-container" ref={ipImporterRef}>
                            <label className="text-sm font-medium text-gray-700">Importer</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="ipParty"
                                    value={formData.ipParty}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('ip-importer'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('ip-importer'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'ip-importer', importers.filter(imp => !formData.ipParty || importers.some(x => x.name === formData.ipParty) || imp.name.toLowerCase().includes(formData.ipParty.toLowerCase())), 'ipParty')}
                                    placeholder="Search Importer..."
                                    autoComplete="off"
                                    required
                                    className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-10 ${formData.ipParty ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                />
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                    {formData.ipParty && (
                                        <button type="button" onClick={() => handleIpDropdownSelect('ipParty', '')} className="text-gray-400 hover:text-gray-600">
                                            <XIcon className="w-4 h-4" />
                                        </button>
                                    )}
                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                </div>
                            </div>
                            {activeDropdown === 'ip-importer' && (
                                <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in zoom-in duration-200">
                                    {importers.filter(imp => !formData.ipParty || importers.some(x => x.name === formData.ipParty) || imp.name.toLowerCase().includes(formData.ipParty.toLowerCase())).length > 0 ? (
                                        importers.filter(imp => !formData.ipParty || importers.some(x => x.name === formData.ipParty) || imp.name.toLowerCase().includes(formData.ipParty.toLowerCase())).map((imp, idx) => (
                                            <button
                                                key={imp._id}
                                                type="button"
                                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleIpDropdownSelect('ipParty', imp.name); }}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.ipParty === imp.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {imp.name}
                                            </button>
                                        ))
                                    ) : (
                                        <div className="px-4 py-2 text-sm text-gray-500">No importers found</div>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={ipProductRef}>
                            <label className="text-sm font-medium text-gray-700">IP Product Name</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="productName"
                                    value={formData.productName}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('ip-product'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('ip-product'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'ip-product', products.filter(p => !formData.productName || products.some(x => (x.ipName || x.name) === formData.productName) || p.name.toLowerCase().includes(formData.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(formData.productName.toLowerCase())), 'productName')}
                                    placeholder="Search IP Product..."
                                    autoComplete="off"
                                    required
                                    className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-10 ${formData.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                />
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                    {formData.productName && (
                                        <button type="button" onClick={() => handleIpDropdownSelect('productName', '')} className="text-gray-400 hover:text-gray-600">
                                            <XIcon className="w-4 h-4" />
                                        </button>
                                    )}
                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                </div>
                            </div>
                            {activeDropdown === 'ip-product' && (
                                <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in zoom-in duration-200">
                                    {products.filter(p => !formData.productName || products.some(x => (x.ipName || x.name) === formData.productName) || p.name.toLowerCase().includes(formData.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(formData.productName.toLowerCase())).length > 0 ? (
                                        products.filter(p => !formData.productName || products.some(x => (x.ipName || x.name) === formData.productName) || p.name.toLowerCase().includes(formData.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(formData.productName.toLowerCase())).map((p, idx) => (
                                            <button
                                                key={p._id}
                                                type="button"
                                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleIpDropdownSelect('productName', p.ipName || p.name); }}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.productName === (p.ipName || p.name) ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {p.ipName || p.name}
                                            </button>
                                        ))
                                    ) : (
                                        <div className="px-4 py-2 text-sm text-gray-500">No products found</div>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Quantity (kg)</label>
                            <div className="relative">
                                <input
                                    type="number"
                                    name="quantity"
                                    value={formData.quantity}
                                    onChange={handleInputChange}
                                    required
                                    placeholder="0.00"
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm"
                                />
                                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                                    <span className="text-gray-400 text-sm">kg</span>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Remaining Quantity (kg)</label>
                            <div className="relative">
                                <input
                                    type="number"
                                    name="remainingQuantity"
                                    value={formData.remainingQuantity}
                                    readOnly
                                    placeholder="0.00"
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-gray-50 border border-gray-200/60 rounded-lg focus:ring-0 outline-none transition-all backdrop-blur-sm cursor-not-allowed font-semibold text-blue-600"
                                />
                                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                                    <span className="text-gray-400 text-sm">kg</span>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={ipPortRef}>
                            <label className="text-sm font-medium text-gray-700">Port</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="port"
                                    value={formData.port}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('ip-port'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('ip-port'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'ip-port', activePorts.filter(p => !formData.port || activePorts.some(x => x.name === formData.port) || p.name.toLowerCase().includes(formData.port.toLowerCase())), 'port')}
                                    placeholder="Search Port..."
                                    autoComplete="off"
                                    required
                                    className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-10 ${formData.port ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                />
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                    {formData.port && (
                                        <button type="button" onClick={() => handleIpDropdownSelect('port', '')} className="text-gray-400 hover:text-red-500 shrink-0">
                                            <XIcon className="w-4 h-4" />
                                        </button>
                                    )}
                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none shrink-0" />
                                </div>
                            </div>
                            {activeDropdown === 'ip-port' && (
                                <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1 animate-in zoom-in duration-200">
                                    {activePorts.filter(p => !formData.port || activePorts.some(x => x.name === formData.port) || p.name.toLowerCase().includes(formData.port.toLowerCase())).length > 0 ? (
                                        activePorts.filter(p => !formData.port || activePorts.some(x => x.name === formData.port) || p.name.toLowerCase().includes(formData.port.toLowerCase())).map((port, idx) => (
                                            <button
                                                key={port._id}
                                                type="button"
                                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleIpDropdownSelect('port', port.name); }}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${formData.port === port.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {port.name}
                                            </button>
                                        ))
                                    ) : (
                                        <div className="px-4 py-2 text-sm text-gray-500">No ports found</div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* PDF Attachment Field */}
                        <div className="col-span-1 md:col-span-2 space-y-2">
                            <label className="text-sm font-medium text-gray-700 flex items-center gap-2">
                                PDF Attachment (Max 500KB)
                                <span className="text-[10px] bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded uppercase tracking-wider font-bold">New</span>
                            </label>
                            <div className="mt-1 flex items-center gap-4">
                                {formData.ipAttachment ? (
                                    <div className="flex-1 flex items-center justify-between p-3 bg-blue-50/50 border border-blue-100 rounded-xl group relative transition-all">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center text-blue-600 shrink-0">
                                                <PDFIcon className="w-6 h-6" />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-gray-900 truncate">
                                                    {formData.ipAttachmentName || 'IP_Document.pdf'}
                                                </p>
                                                <p className="text-[10px] text-blue-500 font-medium uppercase tracking-widest">
                                                    PDF Document Attached
                                                </p>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={removeAttachment}
                                            className="p-2 bg-white text-red-500 rounded-lg shadow-sm hover:bg-red-50 transition-colors border border-gray-100"
                                            title="Remove PDF"
                                        >
                                            <XIcon className="w-4 h-4" />
                                        </button>
                                    </div>
                                ) : (
                                    <label className="flex-1 flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-gray-200 rounded-2xl cursor-pointer hover:bg-blue-50/30 hover:border-blue-400 transition-all group overflow-hidden relative">
                                        <div className="flex flex-col items-center justify-center pt-5 pb-6 text-center px-4">
                                            <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center group-hover:scale-110 group-hover:bg-blue-100 transition-all mb-3 text-gray-400 group-hover:text-blue-600 shadow-sm border border-gray-100">
                                                <PlusIcon className="w-6 h-6" />
                                            </div>
                                            <p className="text-sm font-bold text-gray-700 group-hover:text-blue-700 mb-1">Click to upload IP PDF</p>
                                            <p className="text-[10px] text-gray-400 font-medium uppercase tracking-widest">Only PDF files are allowed • Max 500KB</p>
                                        </div>
                                        <input
                                            type="file"
                                            className="hidden"
                                            accept="application/pdf"
                                            onChange={handleFileChange}
                                        />
                                    </label>
                                )}
                            </div>
                        </div>

                        <div className="col-span-1 md:col-span-2 pt-4 flex items-center justify-between">
                            {submitStatus === 'success' && (
                                <p className="text-green-600 font-medium flex items-center animate-bounce">
                                    <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>
                                    Record saved successfully!
                                </p>
                            )}
                            {submitStatus === 'error' && (
                                <p className="text-red-600 font-medium flex items-center">
                                    <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                                    Failed to save record.
                                </p>
                            )}
                            <div className="flex-1"></div>
                            <button
                                type="submit"
                                disabled={isSubmitting || isDuplicateIpNumber}
                                data-action={editingId ? `Update IP (${formData.ipNumber || 'Record'})` : `Save IP (${formData.ipNumber || 'Record'})`}
                                className={`px-6 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-medium rounded-lg shadow-lg shadow-blue-500/30 transition-all transform hover:scale-105 flex items-center ${(isSubmitting || isDuplicateIpNumber) ? 'opacity-50 cursor-not-allowed grayscale scale-100' : ''}`}
                            >
                                {isSubmitting ? 'Saving...' : (editingId ? 'Update IP Record' : 'Save IP Record')}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Table Section */}
            {!showIpForm && (
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                    {selectedItems.size > 0 && (
                        <div className="bg-blue-50 px-6 py-3 border-b border-blue-100 flex items-center justify-between">
                            <span className="text-sm font-medium text-blue-700">{selectedItems.size} items selected</span>
                            <div className="flex items-center space-x-3">
                                <button
                                    onClick={() => { setSelectedItems(new Set()); setIsSelectionMode(false); }}
                                    className="px-3 py-1 text-gray-600 hover:text-gray-800 text-xs font-medium transition-colors"
                                >
                                    Cancel
                                </button>
                                {canDelete && (
                                    <button
                                        onClick={() => onDeleteConfirm({ show: true, type: 'ip', id: null, isBulk: true })}
                                        className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white text-xs font-medium rounded-md transition-colors flex items-center"
                                    >
                                        <TrashIcon className="w-3.5 h-3.5 mr-1" /> Delete Bulk
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                    {isLoading ? (
                        <div className="flex items-center justify-center p-20">
                            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
                        </div>
                    ) : filteredIpRecords.length > 0 ? (
                        <>
                            {/* Desktop Table View */}
                            <div className="hidden md:block overflow-x-auto overflow-y-auto max-h-[calc(100vh-210px)] custom-scrollbar text-sm lg:text-base">
                                <table className="w-full text-left border-collapse">
                                    <thead className="sticky top-0 z-10 bg-gray-50 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
                                        <tr
                                            className="bg-gray-50 border-b border-gray-200 select-none cursor-pointer"
                                            onMouseDown={() => startLongPress(null)}
                                            onMouseUp={endLongPress}
                                            onMouseLeave={endLongPress}
                                            onTouchStart={() => startLongPress(null)}
                                            onTouchEnd={endLongPress}
                                        >
                                            {isSelectionMode && (
                                                <th className="px-6 py-3.5 w-10 sticky top-0 bg-gray-50 z-10">
                                                    <input
                                                        type="checkbox"
                                                        checked={paginatedIpRecords.length > 0 && paginatedIpRecords.every(r => selectedItems.has(r._id))}
                                                        onChange={() => {
                                                            const allPageSelected = paginatedIpRecords.length > 0 && paginatedIpRecords.every(r => selectedItems.has(r._id));
                                                            setSelectedItems(prev => {
                                                                const next = new Set(prev);
                                                                if (allPageSelected) {
                                                                    paginatedIpRecords.forEach(r => next.delete(r._id));
                                                                } else {
                                                                    paginatedIpRecords.forEach(r => next.add(r._id));
                                                                }
                                                                return next;
                                                            });
                                                        }}
                                                        className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                        title={paginatedIpRecords.length > 0 && paginatedIpRecords.every(r => selectedItems.has(r._id)) ? "Deselect current page" : "Select all on current page"}
                                                    />
                                                </th>
                                            )}
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider whitespace-nowrap sticky top-0 bg-gray-50 z-10">SL</th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('openingDate')}>
                                                <div className="flex items-center">Date <SortIcon config={sortConfig.ip} columnKey="openingDate" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('closeDate')}>
                                                <div className="flex items-center">Close Date <SortIcon config={sortConfig.ip} columnKey="closeDate" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('ipNumber')}>
                                                <div className="flex items-center">IP Number <SortIcon config={sortConfig.ip} columnKey="ipNumber" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('referenceNo')}>
                                                <div className="flex items-center">Reference No <SortIcon config={sortConfig.ip} columnKey="referenceNo" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('ipParty')}>
                                                <div className="flex items-center">Importer <SortIcon config={sortConfig.ip} columnKey="ipParty" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('port')}>
                                                <div className="flex items-center">Port <SortIcon config={sortConfig.ip} columnKey="port" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('productName')}>
                                                <div className="flex items-center">IP Product Name <SortIcon config={sortConfig.ip} columnKey="productName" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('quantity')}>
                                                <div className="flex items-center">Quantity (kg) <SortIcon config={sortConfig.ip} columnKey="quantity" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('remainingQuantity')}>
                                                <div className="flex items-center">LC Rem (kg) <SortIcon config={sortConfig.ip} columnKey="remainingQuantity" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('ipBalance')}>
                                                <div className="flex items-center">IP Balance <SortIcon config={sortConfig.ip} columnKey="ipBalance" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('totalLcCount')}>
                                                <div className="flex items-center">Total LC <SortIcon config={sortConfig.ip} columnKey="totalLcCount" /></div>
                                            </th>
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('computedStatus')}>
                                                <div className="flex items-center">Status <SortIcon config={sortConfig.ip} columnKey="computedStatus" /></div>
                                            </th>
                                            {canShowEntryBy && (
                                                <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors whitespace-nowrap sticky top-0 bg-gray-50 z-10" onClick={() => requestSort('entryBy')}>
                                                    <div className="flex items-center">Entry By <SortIcon config={sortConfig.ip} columnKey="entryBy" /></div>
                                                </th>
                                            )}
                                            <th className="px-3 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider whitespace-nowrap sticky top-0 bg-gray-50 z-10">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {paginatedIpRecords.map((record, idx) => {
                                            const sl = (currentPage - 1) * pageSize + idx + 1;
                                            return (
                                            <tr
                                                key={record._id}
                                                className={`${selectedItems.has(record._id) ? 'bg-blue-50/30' : 'hover:bg-gray-50'} transition-colors cursor-pointer select-none ${highlightId && (String(record._id) === String(highlightId) || (record.ipNumber && String(record.ipNumber).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`}
                                                ref={el => { if (record.ipNumber) rowRefs.current[record.ipNumber] = el; }}
                                                style={highlightId && (String(record._id) === String(highlightId) || (record.ipNumber && String(record.ipNumber).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}
                                                onMouseDown={() => startLongPress(record._id)}
                                                onMouseUp={endLongPress}
                                                onMouseLeave={endLongPress}
                                                onTouchStart={() => startLongPress(record._id)}
                                                onTouchEnd={endLongPress}
                                                onClick={() => {
                                                    if (isLongPressTriggered.current) {
                                                        isLongPressTriggered.current = false;
                                                        return;
                                                    }
                                                    if (isSelectionMode) toggleSelection(record._id);
                                                }}
                                            >
                                                {isSelectionMode && (
                                                    <td className="px-3 py-3">
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedItems.has(record._id)}
                                                            onChange={(e) => { e.stopPropagation(); toggleSelection(record._id); }}
                                                            className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                                        />
                                                    </td>
                                                )}
                                                <td className="px-3 py-3 text-sm font-semibold text-gray-500 whitespace-nowrap">{sl}</td>
                                                <td className="px-3 py-3 text-sm text-gray-600 whitespace-nowrap">{formatDate(record.openingDate)}</td>
                                                <td className={`px-3 py-3 text-sm font-semibold whitespace-nowrap ${record.computedStatus === 'Active' ? 'text-green-700' :
                                                    record.computedStatus === 'Expired' ? 'text-red-600' :
                                                        record.computedStatus === 'Extended' ? 'text-blue-700' :
                                                            'text-amber-700'
                                                    }`}>{formatDate(record.closeDate)}</td>
                                                <td className="px-3 py-3 text-sm font-medium text-black whitespace-nowrap">{record.ipNumber}</td>
                                                <td className="px-3 py-3 text-sm text-gray-500 whitespace-nowrap">{record.referenceNo || '-'}</td>
                                                <td className="px-3 py-3 text-sm text-gray-900 whitespace-nowrap">{record.ipParty}</td>
                                                <td className="px-3 py-3 text-sm text-gray-500 whitespace-nowrap">{record.port || '-'}</td>
                                                <td className="px-3 py-3 text-sm text-gray-500 whitespace-nowrap">{record.productName}</td>
                                                <td className="px-3 py-3 text-sm font-medium text-gray-900 whitespace-nowrap">{(parseFloat(record.quantity) || 0).toLocaleString('en-IN')} kg</td>
                                                <td className="px-3 py-3 text-sm font-medium text-black whitespace-nowrap">{(parseFloat(record.remainingQuantity) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg</td>
                                                <td className="px-3 py-3 text-sm font-bold text-blue-700 whitespace-nowrap">{(record.ipBalance || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg</td>
                                                <td className="px-3 py-3 text-sm font-bold text-indigo-600 whitespace-nowrap">{record.totalLcCount || 0}</td>
                                                <td className="px-3 py-3">
                                                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${record.computedStatus === 'Active' ? 'bg-green-50 text-green-700 border-green-100' :
                                                        record.computedStatus === 'Expired' ? 'bg-red-50 text-red-600 border-red-100' :
                                                            record.computedStatus === 'Extended' ? 'bg-blue-50 text-blue-700 border-blue-100' :
                                                                'bg-amber-50 text-amber-700 border-amber-100'
                                                        }`}>
                                                        {record.computedStatus}
                                                    </span>
                                                </td>
                                                {canShowEntryBy && (
                                                    <td className="px-3 py-3 text-sm font-semibold text-gray-700 whitespace-nowrap">
                                                        {getEntryByName(record.entryBy || record.createdBy || record.userId, record.entryByName || record.createdByName)}
                                                    </td>
                                                )}
                                                <td className="px-3 py-3">
                                                    <div className="flex items-center space-x-3">
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); setViewIpLcData(record); }}
                                                            className="text-gray-400 hover:text-indigo-600 transition-colors"
                                                            title={`View LCs (${record.ipNumber || 'IP'})`}
                                                            aria-label={`View LCs (${record.ipNumber || 'IP'})`}
                                                            data-action={`View LCs (${record.ipNumber || 'IP'})`}
                                                        >
                                                            <EyeIcon className="w-5 h-5" />
                                                        </button>
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleViewAttachment(record);
                                                            }}
                                                            className={`${(record.ipAttachment || record.hasAttachment) ? 'text-blue-500 hover:text-blue-700' : 'text-gray-200 cursor-not-allowed'} transition-colors`}
                                                            title={(record.ipAttachment || record.hasAttachment) ? `View ${record.ipAttachmentName || 'PDF'}` : 'No PDF attached'}
                                                            aria-label={(record.ipAttachment || record.hasAttachment) ? `View ${record.ipAttachmentName || 'PDF'}` : 'No PDF attached'}
                                                            data-action={`View PDF (${record.ipNumber || 'IP'})`}
                                                        >
                                                            <PDFIcon className="w-5 h-5" />
                                                        </button>
                                                        {canManage && (
                                                            <>
                                                                <button
                                                                    onClick={(e) => { e.stopPropagation(); handleEdit(record); }}
                                                                    className="text-gray-400 hover:text-blue-600 transition-colors"
                                                                    title={`Edit IP (${record.ipNumber || 'Record'})`}
                                                                    aria-label={`Edit IP (${record.ipNumber || 'Record'})`}
                                                                    data-action={`Edit IP (${record.ipNumber || 'Record'})`}
                                                                >
                                                                    <EditIcon className="w-5 h-5" />
                                                                </button>
                                                                {canDelete && (
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handleDelete(record._id); }}
                                                                        className="text-gray-400 hover:text-red-600 transition-colors"
                                                                        title={`Delete IP (${record.ipNumber || 'Record'})`}
                                                                        aria-label={`Delete IP (${record.ipNumber || 'Record'})`}
                                                                        data-action={`Delete IP (${record.ipNumber || 'Record'})`}
                                                                    >
                                                                        <TrashIcon className="w-5 h-5" />
                                                                    </button>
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
                            <div className="block md:hidden px-2 py-3 space-y-3">
                                {paginatedIpRecords.map((record, idx) => {
                                    const sl = (currentPage - 1) * pageSize + idx + 1;
                                    const isExpanded = expandedIpId === record._id;
                                    return (
                                        <div
                                            key={record._id}
                                            className={`bg-white rounded-xl border transition-all duration-300 overflow-hidden ${selectedItems.has(record._id) ? 'border-blue-300 bg-blue-50/30' : 'border-gray-100 shadow-sm'} ${isExpanded ? 'ring-1 ring-blue-50 shadow-md border-blue-200' : 'hover:border-gray-200'}`}
                                            onTouchStart={() => startLongPress(record._id)}
                                            onTouchEnd={endLongPress}
                                            onClick={() => {
                                                if (isLongPressTriggered.current) {
                                                    isLongPressTriggered.current = false;
                                                    return;
                                                }
                                                if (isSelectionMode) {
                                                    toggleSelection(record._id);
                                                } else {
                                                    setExpandedIpId(isExpanded ? null : record._id);
                                                }
                                            }}
                                        >
                                            <div className="p-5 space-y-4">
                                                {/* Header: Status Tag on top of IP No, then Importer & Product */}
                                                <div className="flex items-start gap-3">
                                                    {isSelectionMode && (
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedItems.has(record._id)}
                                                            onChange={(e) => { e.stopPropagation(); toggleSelection(record._id); }}
                                                            className="w-5 h-5 accent-blue-600 shrink-0 mt-1"
                                                            onClick={(e) => e.stopPropagation()}
                                                        />
                                                    )}
                                                    <div className="min-w-0 flex-1 space-y-1.5 text-left">
                                                        {/* Line 1: IP No & Status Tag on the right */}
                                                        <div className="flex items-center justify-between gap-2">
                                                            <div className="text-xs leading-snug min-w-0 flex items-center gap-1.5">
                                                                <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-bold text-[10px]">#{sl}</span>
                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">IP No : </span>
                                                                <span className="font-black text-gray-900 tracking-tight break-all font-mono text-sm">{record.ipNumber || '—'}</span>
                                                            </div>
                                                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shrink-0 ${record.computedStatus === 'Active' ? 'bg-green-50 text-green-700 border-green-100' :
                                                                record.computedStatus === 'Expired' ? 'bg-red-50 text-red-600 border-red-100' :
                                                                    record.computedStatus === 'Extended' ? 'bg-blue-50 text-blue-700 border-blue-100' :
                                                                        'bg-amber-50 text-amber-700 border-amber-100'
                                                                }`}>
                                                                {record.computedStatus}
                                                            </span>
                                                        </div>

                                                        {/* Line 2: Importer */}
                                                        <div className="text-xs leading-snug">
                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Importer : </span>
                                                            <span className="font-bold text-gray-800 break-words">{record.ipParty || '—'}</span>
                                                        </div>

                                                        {/* Line 3: Product */}
                                                        <div className="text-xs leading-snug">
                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Product : </span>
                                                            <span className="font-semibold text-gray-700 break-words">{record.productName || '—'}</span>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Expandable Details & Actions */}
                                                {isExpanded && (
                                                    <div className="animate-in slide-in-from-top-2 duration-300 border-t border-gray-100 pt-3">
                                                        <div className="space-y-1">
                                                            {record.referenceNo && (
                                                                <div className="flex items-center">
                                                                    <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Reference</span>
                                                                    <span className="text-gray-400 font-bold mx-2">-</span>
                                                                    <span className="text-sm font-black text-emerald-600 truncate">{record.referenceNo}</span>
                                                                </div>
                                                            )}
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Opening Date</span>
                                                                <span className="text-gray-400 font-bold mx-2">-</span>
                                                                <span className="text-sm font-bold text-gray-700">{formatDate(record.openingDate)}</span>
                                                            </div>
                                                            {record.closeDate && (
                                                                <div className="flex items-center">
                                                                    <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Close Date</span>
                                                                    <span className="text-gray-400 font-bold mx-2">-</span>
                                                                    <span className={`text-sm font-bold ${record.computedStatus === 'Active' ? 'text-green-700' : record.computedStatus === 'Expired' ? 'text-red-600' : record.computedStatus === 'Extended' ? 'text-blue-700' : 'text-amber-700'}`}>{formatDate(record.closeDate)}</span>
                                                                </div>
                                                            )}
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Importer</span>
                                                                <span className="text-gray-400 font-bold mx-2">-</span>
                                                                <span className="text-sm font-bold text-gray-800 truncate">{record.ipParty}</span>
                                                            </div>
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">IP Product</span>
                                                                <span className="text-gray-400 font-bold mx-2">-</span>
                                                                <span className="text-sm font-bold text-gray-900 truncate">{record.productName}</span>
                                                            </div>
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Quantity</span>
                                                                <span className="text-gray-400 font-bold mx-2">-</span>
                                                                <span className="text-sm font-bold text-gray-900">{(parseFloat(record.quantity) || 0).toLocaleString('en-IN')} kg</span>
                                                            </div>
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Rem. Qty</span>
                                                                <span className="text-gray-400 font-bold mx-2">-</span>
                                                                <span className="text-sm font-bold text-black">{(parseFloat(record.remainingQuantity) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg</span>
                                                            </div>
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-blue-600 uppercase tracking-widest shrink-0">IP Balance</span>
                                                                <span className="text-blue-500 font-bold mx-2">-</span>
                                                                <span className="text-sm font-black text-blue-700">{(record.ipBalance || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg</span>
                                                            </div>
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-indigo-500 uppercase tracking-widest shrink-0">Total LC</span>
                                                                <span className="text-indigo-500 font-bold mx-2">-</span>
                                                                <span className="text-sm font-black text-indigo-600 tracking-tight">{record.totalLcCount || 0}</span>
                                                            </div>
                                                            <div className="flex items-center">
                                                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Port</span>
                                                                <span className="text-gray-400 font-bold mx-2">-</span>
                                                                <span className="text-sm font-bold text-gray-900">{record.port}</span>
                                                            </div>
                                                            {canShowEntryBy && (
                                                                <div className="flex items-center">
                                                                    <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Entry By</span>
                                                                    <span className="text-gray-400 font-bold mx-2">-</span>
                                                                    <span className="text-sm font-semibold text-gray-800 truncate">{getEntryByName(record.entryBy || record.createdBy || record.userId, record.entryByName || record.createdByName)}</span>
                                                                </div>
                                                            )}
                                                        </div>

                                                        {/* Card Actions - Grouped Layout */}
                                                        <div className="pt-3 border-t border-gray-100 flex items-start justify-around gap-1 mt-4">
                                                            <button
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setViewIpLcData(record); }}
                                                                data-action={`View LCs (${record.ipNumber || 'IP'})`}
                                                                className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                title="View LCs"
                                                            >
                                                                <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                    <EyeIcon className="w-5 h-5 transition-transform duration-150" />
                                                                </div>
                                                                <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                                                    LCs
                                                                </span>
                                                            </button>

                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    handleViewAttachment(record);
                                                                }}
                                                                data-action={`View PDF (${record.ipNumber || 'IP'})`}
                                                                disabled={!(record.ipAttachment || record.hasAttachment)}
                                                                className={`group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 bg-transparent border-0 ${(record.ipAttachment || record.hasAttachment) ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
                                                                title="View PDF"
                                                            >
                                                                <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                    <PDFIcon className="w-5 h-5 transition-transform duration-150" />
                                                                </div>
                                                                <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                                                    PDF
                                                                </span>
                                                            </button>

                                                            {canManage && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); handleEdit(record); }}
                                                                    data-action={`Edit IP (${record.ipNumber || 'Record'})`}
                                                                    className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                    title="Edit IP"
                                                                >
                                                                    <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                        <EditIcon className="w-5 h-5 transition-transform duration-150" />
                                                                    </div>
                                                                    <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                                                        Edit
                                                                    </span>
                                                                </button>
                                                            )}

                                                            {canManage && canDelete && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); handleDelete(record._id); }}
                                                                    data-action={`Delete IP (${record.ipNumber || 'Record'})`}
                                                                    className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                    title="Delete IP"
                                                                >
                                                                    <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-red-50 group-hover:text-red-600 group-hover:border-red-200 group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                        <TrashIcon className="w-5 h-5 transition-transform duration-150" />
                                                                    </div>
                                                                    <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-red-600">
                                                                        Delete
                                                                    </span>
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Pagination Footer */}
                            <PaginationBar
                                currentPage={currentPage}
                                pageSize={pageSize}
                                totalItems={sortedIpRecords.length}
                                totalUnfiltered={enrichedIpRecords.length}
                                onPageChange={setCurrentPage}
                                onPageSizeChange={(newSize) => {
                                    setPageSize(newSize);
                                    setCurrentPage(1);
                                    try {
                                        localStorage.setItem('ip_management_page_size', String(newSize));
                                    } catch (_) {}
                                }}
                                itemName="records"
                            />
                        </>
                    ) : (
                        <div className="flex flex-col items-center justify-center p-12">
                            <div className="p-4 bg-gray-50 rounded-full mb-4">
                                <BoxIcon className="w-8 h-8 text-gray-400" />
                            </div>
                            <p className="text-gray-500 font-medium">{searchQuery ? 'No IP records found matching your search' : 'No IP records found'}</p>
                            <p className="text-sm text-gray-400 mt-1">{searchQuery ? '' : 'Click "Add New" to create a new entry'}</p>
                        </div>
                    )}
                </div>
            )}

            {/* View IP LCs Modal */}
            {viewIpLcData && (
                <ViewIPLCsModal
                    ipRecord={viewIpLcData}
                    lcRecords={lcRecords}
                    ipRecords={ipRecords}
                    allStockRecords={allStockRecords}
                    allSalesRecords={allSalesRecords}
                    piRecords={piRecords}
                    employeesMap={employeesMap}
                    employeesFullNameMap={employeesFullNameMap}
                    currentUser={currentUser}
                    importers={importers}
                    onClose={() => setViewIpLcData(null)}
                />
            )}
            {viewingPdf && (
                <PDFViewerModal
                    pdfData={viewingPdf}
                    fileName={viewingPdfName}
                    onClose={() => { setViewingPdf(null); setViewingPdfName(""); }}
                    onDownload={downloadPDF}
                />
            )}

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

            {/* IP Management Export Format Selection Modal */}
            <ReportFormatModal
                isOpen={showReportFormatModal}
                onClose={() => setShowReportFormatModal(false)}
                title="IP Management Report"
                subtitle="Select your preferred format to export or preview IP records"
                onExportPdf={() => {
                    generatePDFReport();
                }}
                onExportExcel={() => {
                    const sortedData = sortData(filteredIpRecords);
                    const totals = {
                        totalQuantity: sortedData.reduce((sum, r) => sum + (parseFloat(r.quantity) || 0), 0),
                        totalRemainingQuantity: sortedData.reduce((sum, r) => sum + (parseFloat(r.remainingQuantity) || 0), 0),
                        totalIpBalance: sortedData.reduce((sum, r) => sum + (parseFloat(r.ipBalance) || 0), 0),
                        totalLcCount: sortedData.reduce((sum, r) => sum + (parseInt(r.totalLcCount) || 0), 0)
                    };
                    generateIPManagementReportExcel(sortedData, totals, searchQuery, filters);
                }}
            />
        </div>
    );
}

export default IPManagement;
