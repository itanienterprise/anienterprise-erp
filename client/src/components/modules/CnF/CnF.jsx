import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { EditIcon, TrashIcon, UserIcon, EyeIcon, XIcon, BoxIcon, SearchIcon, ChevronDownIcon, ChevronUpIcon, TrendingUpIcon, DollarSignIcon, FunnelIcon, PrinterIcon, BarChartIcon, ReceiptIcon, TruckIcon, FileTextIcon } from '../../Icons';
import CustomDatePicker from "../../shared/CustomDatePicker";
import { generateCnFHistoryReportPDF, generateCnFLCWiseReportPDF, generateCnFAgentListReportPDF, generateCnFExpenseReportPDF, generateCnFPaymentReportPDF, generateCnFAllReportPDF } from '../../../utils/pdfGenerator';
import { generateCnFHistoryExcel } from '../../../utils/excelGenerator';
import ReportFormatModal from '../../shared/ReportFormatModal';
import TableScrollNav from '../../shared/TableScrollNav';
import { API_BASE_URL, SortIcon, formatDate } from '../../../utils/helpers';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import { QUERY_KEYS } from '../../../hooks/useQueries';
import './CnF.css';
import { hasPermission } from '../../../utils/permissionHelper';
import CnFReport from './CnFReport';
import { getSocket } from '../../../utils/socket';
import { toYYYYMMDD, normalizeLcNo, allocateAgentPayments, computeAgentCnfBalance } from '../../../utils/cnfBalanceHelper';

const CnF = ({
    moduleType,
    currentUser,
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
    fetchCnFsGlobal
}) => {
    const [showForm, setShowForm] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitStatus, setSubmitStatus] = useState(null);
    const [toast, setToast] = useState(null);
    const [isReportModalOpen, setIsReportModalOpen] = useState(false);
    const toastTimerRef = useRef(null);
    const getEffectiveUser = () => {
        if (currentUser && currentUser.username) return currentUser;
        try {
            const stored = localStorage.getItem('erp_user');
            if (stored) return JSON.parse(stored);
        } catch (e) {
            console.error('Error parsing stored user:', e);
        }
        return null;
    };
    const effectiveUser = getEffectiveUser();
    const isAdmin = effectiveUser?.username === 'admin' || String(effectiveUser?.role || '').toLowerCase() === 'admin';
    const isAccountManager = (effectiveUser?.role || '').toLowerCase() === 'accounts manager' || (effectiveUser?.role || '').toLowerCase() === 'account manager';
    const isLcManager = (effectiveUser?.role || '').toLowerCase() === 'lc manager';
    const isDataEntry = (effectiveUser?.role || '').toLowerCase() === 'data entry';
    const canAdd = hasPermission(effectiveUser, 'cnf', 'add');
    const canEdit = hasPermission(effectiveUser, 'cnf', 'edit');
    const canDelete = hasPermission(effectiveUser, 'cnf', 'delete');
    const canManage = canAdd || canEdit || canDelete;
    const canUserEditRecord = (row) => {
        if (!canEdit || !row) return false;
        if (row.isLcGroup) {
            return isAdmin || (row.groupRows || []).some(sub => canUserEditRecord(sub));
        }
        if (isAdmin) return true;
        if (row.source !== 'Sale') {
            return !row.indCnFEdited && !row.bdCnFEdited && !row.indCnFBulkEdited && !row.bdCnFBulkEdited;
        } else {
            return row.cnfType === 'Indian' ? !row.indCommissionEdited : !row.bdCommissionEdited;
        }
    };
    const showToast = (type, message, duration = 3000) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast({ type, message });
        toastTimerRef.current = setTimeout(() => setToast(null), duration);
    };
    const [cnfs, setCnfs] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [viewData, setViewData] = useState(null);
    const [historySearchQuery, setHistorySearchQuery] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [historyRecords, setHistoryRecords] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [expandedHistoryIdx, setExpandedHistoryIdx] = useState(null);
    const [expandedBoeRows, setExpandedBoeRows] = useState({});
    const [expandedExpenseIdx, setExpandedExpenseIdx] = useState(null);
    const [expandedCnFId, setExpandedCnFId] = useState(null);
    const [editRecord, setEditRecord] = useState(null);
    const [isSavingHistory, setIsSavingHistory] = useState(false);
    const [editHistoryData, setEditHistoryData] = useState({
        uom: 'QTY',
        commission: '',
        totalCommission: 0
    });
    const [historyViewMode, setHistoryViewMode] = useState('earnings');
    const [paymentRecords, setPaymentRecords] = useState([]);
    const [expenseRecords, setExpenseRecords] = useState([]);
    const [paymentLoading, setPaymentLoading] = useState(false);
    const [formData, setFormData] = useState({
        cnfId: '',
        name: '',
        cnf_location_full: '',
        contactPerson: '',
        email: '',
        phone: moduleType === 'Indian' ? '' : '+880',
        uom: 'QTY',
        commission: '',
        status: 'Active'
    });

    const [isHistorySelectionMode, setIsHistorySelectionMode] = useState(false);
    const [selectedHistoryIds, setSelectedHistoryIds] = useState(new Set());
    const [showHistoryFilterPanel, setShowHistoryFilterPanel] = useState(false);
    const [historyFilters, setHistoryFilters] = useState({
        startDate: '',
        endDate: '',
        lcNo: '',
        productName: '',
        port: ''
    });
    const historyFilterButtonRef = useRef(null);
    const historyFilterButtonMobileRef = useRef(null);
    const historyFilterPanelRef = useRef(null);
    const [showAgentHistoryFormatModal, setShowAgentHistoryFormatModal] = useState(false);
    const [showPrintMenu, setShowPrintMenu] = useState(false);
    const printMenuDesktopRef = useRef(null);
    const printMenuMobileRef = useRef(null);
    const [historyFilterSearchInputs, setHistoryFilterSearchInputs] = useState({ lcNo: '', product: '', port: '' });
    const [historyFilterDropdownOpen, setHistoryFilterDropdownOpen] = useState({ lcNo: false, product: false, port: false });
    const lcNoFilterRef = useRef(null);
    const productFilterSearchRef = useRef(null);
    const portFilterSearchRef = useRef(null);
    const [highlightedHistoryFilterIndex, setHighlightedHistoryFilterIndex] = useState(-1);

    const getUniqueHistoryOptions = (key) => {
        return [...new Set(historyRecords.map(item => (item[key] || '').trim()).filter(Boolean))].sort();
    };

    const handleHistoryFilterKeyDown = (e, filterKey, searchKey, field) => {
        const query = historyFilterSearchInputs[searchKey];
        const options = getUniqueHistoryOptions(filterKey);
        const filtered = options.filter(opt => opt.toLowerCase().includes(query.toLowerCase()));

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedHistoryFilterIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedHistoryFilterIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const indexToSelect = highlightedHistoryFilterIndex >= 0 ? highlightedHistoryFilterIndex : 0;
            if (filtered && filtered[indexToSelect]) {
                const selectedVal = filtered[indexToSelect];
                setHistoryFilters(prev => ({ ...prev, [field]: selectedVal }));
                setHistoryFilterSearchInputs(prev => ({ ...prev, [searchKey]: '' }));
                setHistoryFilterDropdownOpen(prev => ({ ...prev, [searchKey]: false }));
                setHighlightedHistoryFilterIndex(-1);
            } else {
                setHistoryFilterDropdownOpen(prev => ({ ...prev, [searchKey]: false }));
            }
        } else if (e.key === 'Escape') {
            setHistoryFilterDropdownOpen(prev => ({ ...prev, [searchKey]: false }));
        }
    };

    const [isBulkEditModalOpen, setIsBulkEditModalOpen] = useState(false);
    const [bulkEditData, setBulkEditData] = useState({ uom: 'QTY', commission: '' });

    const historyLongPressTimer = React.useRef(null);
    const isHistoryLongPressTriggered = React.useRef(false);


    useEffect(() => {
        if (viewData && cnfs.length > 0) {
            const freshViewData = cnfs.find(c => c._id === viewData._id);
            if (freshViewData) {
                setViewData(prev => {
                    if (!prev) return null;
                    const isSame =
                        prev._id === freshViewData._id &&
                        prev.name === freshViewData.name &&
                        prev.commission === freshViewData.commission &&
                        prev.uom === freshViewData.uom &&
                        prev.commissionType === freshViewData.commissionType &&
                        prev.balance === freshViewData.balance &&
                        prev.totalEarned === freshViewData.totalEarned &&
                        prev.totalPaid === freshViewData.totalPaid &&
                        prev.phone === freshViewData.phone &&
                        prev.cnfId === freshViewData.cnfId;
                    return isSame ? prev : freshViewData;
                });
            }
        }
    }, [cnfs]);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (showHistoryFilterPanel && historyFilterPanelRef.current && !historyFilterPanelRef.current.contains(event.target) && !historyFilterButtonRef.current?.contains(event.target) && !historyFilterButtonMobileRef.current?.contains(event.target)) {
                setShowHistoryFilterPanel(false);
            }
            if (showPrintMenu && printMenuDesktopRef.current && !printMenuDesktopRef.current.contains(event.target) && !printMenuMobileRef.current?.contains(event.target)) {
                setShowPrintMenu(false);
            }
            if (lcNoFilterRef.current && !lcNoFilterRef.current.contains(event.target)) {
                setHistoryFilterDropdownOpen(prev => prev.lcNo ? { ...prev, lcNo: false } : prev);
            }
            if (productFilterSearchRef.current && !productFilterSearchRef.current.contains(event.target)) {
                setHistoryFilterDropdownOpen(prev => prev.product ? { ...prev, product: false } : prev);
            }
            if (portFilterSearchRef.current && !portFilterSearchRef.current.contains(event.target)) {
                setHistoryFilterDropdownOpen(prev => prev.port ? { ...prev, port: false } : prev);
            }
        };
        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                setShowHistoryFilterPanel(false);
                setShowPrintMenu(false);
                setHistoryFilterDropdownOpen({ lcNo: false, product: false, port: false });
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [showHistoryFilterPanel, showPrintMenu, historyFilterDropdownOpen]);

    useEffect(() => {
        if (viewData?._id) {
            document.body.style.overflow = 'hidden';
            fetchCnFHistory(viewData.name);
            fetchCnFPayments(viewData._id);
            setHistoryViewMode('earnings');
            setHistorySearchQuery('');
            setHistoryFilters({ startDate: '', endDate: '', lcNo: '', productName: '' });
            setExpandedHistoryIdx(null);
            setExpandedBoeRows({});
            setIsHistorySelectionMode(false);
            setSelectedHistoryIds(new Set());
        } else {
            document.body.style.overflow = 'auto';
            setHistoryRecords([]);
            setPaymentRecords([]);
        }
        return () => {
            document.body.style.overflow = 'auto';
        };
    }, [viewData?._id]);

    const fetchCnFPayments = async (cnfId) => {
        setPaymentLoading(true);
        try {
            const response = await axios.get(`${API_BASE_URL}/api/cnf-payments`);
            const allPayments = Array.isArray(response.data) ? response.data : [];
            const filtered = allPayments.filter(p => p.cnfId === cnfId && (p.status || '').toLowerCase() !== 'requested' && (p.status || '').toLowerCase() !== 'rejected');
            setPaymentRecords([...filtered].sort((a, b) => new Date(a.date) - new Date(b.date)));
        } catch (error) {
            console.error('Error fetching C&F payments:', error);
            setPaymentRecords([]);
        } finally {
            setPaymentLoading(false);
        }
    };

    const { historyRecordsWithStatus, expenseRecordsWithStatus } = useMemo(() => {
        const { earningsWithStatus, expensesWithStatus } = allocateAgentPayments(
            historyRecords,
            expenseRecords,
            paymentRecords
        );
        return {
            historyRecordsWithStatus: earningsWithStatus,
            expenseRecordsWithStatus: expensesWithStatus
        };
    }, [historyRecords, expenseRecords, paymentRecords]);

    const filteredHistory = historyRecordsWithStatus.filter(row => {
        const q = historySearchQuery.toLowerCase();

        // Date Filtering
        if (historyFilters.startDate || historyFilters.endDate) {
            const rowDate = new Date(row.date);
            if (historyFilters.startDate && rowDate < new Date(historyFilters.startDate)) return false;
            if (historyFilters.endDate && rowDate > new Date(historyFilters.endDate)) return false;
        }

        // Field Specific Filtering
        if (historyFilters.lcNo && !(row.lcNo || '').toLowerCase().includes(historyFilters.lcNo.toLowerCase())) return false;
        if (historyFilters.productName && !(row.product || '').toLowerCase().includes(historyFilters.productName.toLowerCase())) return false;
        if (historyFilters.port && !(row.port || '').toLowerCase().includes(historyFilters.port.toLowerCase())) return false;

        // Search Query Filtering
        if (!q) return true;
        return (row.date || '').toLowerCase().includes(q) || (row.lcNo || '').toLowerCase().includes(q) || (row.port || '').toLowerCase().includes(q) || (row.product || '').toLowerCase().includes(q) || (row.brand || '').toLowerCase().includes(q) || String(row.truck || '').toLowerCase().includes(q);
    });

    const isBdCnf = viewData?.type === 'BD' || moduleType === 'BD';

    const getBoeList = (rawBoe) => {
        return Array.from(
            new Set(
                String(rawBoe || '')
                    .split(',')
                    .map(s => s.trim())
                    .filter(s => s && s !== '-' && s !== '—')
            )
        );
    };

    const toggleBoeRow = (rowKey, e) => {
        if (e) e.stopPropagation();
        setExpandedBoeRows(prev => ({
            ...prev,
            [rowKey]: !prev[rowKey]
        }));
    };

    const renderBoeCell = (row, idx, align = 'center') => {
        if (!isBdCnf) {
            return row.billOfEntry || (align === 'right' ? '—' : '-');
        }
        const boeList = getBoeList(row.billOfEntry);
        if (boeList.length === 0) {
            return align === 'right' ? '—' : '-';
        }
        if (boeList.length === 1) {
            return <span className="whitespace-nowrap">{boeList[0]}</span>;
        }
        const rowKey = row._id || `boe-${idx}`;
        const isBoeExpanded = !!expandedBoeRows[rowKey];
        const alignItemsClass = align === 'right' ? 'items-end' : 'items-center';

        return (
            <div className={`inline-flex flex-col ${alignItemsClass} gap-1`}>
                {isBoeExpanded ? (
                    <>
                        {boeList.map((boe, bIdx) => (
                            <span key={bIdx} className="whitespace-nowrap leading-snug">
                                {boe}
                            </span>
                        ))}
                        <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onClick={(e) => toggleBoeRow(rowKey, e)}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gray-100 hover:bg-gray-200 text-gray-600 text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                            title="Collapse BOE numbers"
                        >
                            <ChevronUpIcon className="w-3 h-3" />
                            <span>Collapse</span>
                        </button>
                    </>
                ) : (
                    <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span>{boeList[0]}</span>
                        <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onClick={(e) => toggleBoeRow(rowKey, e)}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-200/70 text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                            title={`Show all ${boeList.length} BOE numbers`}
                        >
                            <span>+{boeList.length - 1}</span>
                            <ChevronDownIcon className="w-3 h-3" />
                        </button>
                    </div>
                )}
            </div>
        );
    };

    const filteredExpenses = expenseRecordsWithStatus.filter(exp => {
        const q = historySearchQuery.toLowerCase();

        // Date Filtering
        if (historyFilters.startDate || historyFilters.endDate) {
            const rowDate = new Date(exp.date);
            if (historyFilters.startDate && rowDate < new Date(historyFilters.startDate)) return false;
            if (historyFilters.endDate && rowDate > new Date(historyFilters.endDate)) return false;
        }

        // Field Specific Filtering
        if (historyFilters.lcNo && !(exp.lcNo || '').toLowerCase().includes(historyFilters.lcNo.toLowerCase())) return false;
        if (historyFilters.productName && !(exp.product || '').toLowerCase().includes(historyFilters.productName.toLowerCase())) return false;
        if (historyFilters.port && !(exp.port || '').toLowerCase().includes(historyFilters.port.toLowerCase())) return false;

        if (!q) return true;
        return (exp.lcNo || '').toLowerCase().includes(q) || (exp.importer || '').toLowerCase().includes(q) || (exp.product || '').toLowerCase().includes(q) || (exp.port || '').toLowerCase().includes(q);
    });

    const groupHistoryByLc = (earningList, expenseList) => {
        const lcGroupsMap = new Map();
        const ensureGroup = (lcKey) => {
            if (!lcGroupsMap.has(lcKey)) {
                lcGroupsMap.set(lcKey, { earningRows: [], expenseRows: [] });
            }
            return lcGroupsMap.get(lcKey);
        };
        const joinUnique = (vals) => {
            const set = new Set();
            vals.forEach(v => {
                const s = String(v || '').trim();
                if (s && s !== '-' && s !== '—') set.add(s);
            });
            return set.size > 0 ? Array.from(set).join(', ') : '-';
        };

        earningList.forEach((row, idx) => {
            const normLc = normalizeLcNo(row.lcNo);
            const lcKey = (normLc && normLc !== '-') ? normLc : `__no_lc_${row._id || idx}`;
            ensureGroup(lcKey).earningRows.push(row);
        });

        expenseList.forEach((exp, idx) => {
            const normLc = normalizeLcNo(exp.lcNo);
            const lcKey = (normLc && normLc !== '-') ? normLc : `__exp_no_lc_${exp._id || idx}`;
            ensureGroup(lcKey).expenseRows.push(exp);
        });

        return Array.from(lcGroupsMap.entries()).map(([lcKey, { earningRows, expenseRows }]) => {
            const hasEarnings = earningRows.length > 0;
            const first = hasEarnings ? earningRows[0] : expenseRows[0];
            let truckSum = 0;
            let hasTruck = false;
            let bagSum = 0;
            let hasBag = false;
            let qtySum = 0;
            let earningCommSum = 0;
            let expenseBillSum = 0;
            let expensePaidSum = 0;
            let paidSum = 0;
            let remainingSum = 0;

            const sources = new Set();
            const uoms = new Set();
            const rates = new Set();

            earningRows.forEach(r => {
                const t = parseFloat(r.truck);
                if (!isNaN(t)) { truckSum += t; hasTruck = true; }
                const b = parseFloat(r.bag);
                if (!isNaN(b)) { bagSum += b; hasBag = true; }
                qtySum += parseFloat(r.qty) || 0;
                earningCommSum += parseFloat(r.totalCommission) || 0;
                paidSum += parseFloat(r.paidAmount) || 0;
                remainingSum += parseFloat(r.remainingDue) || 0;
                if (r.source) sources.add(r.source);
                if (r.uom) uoms.add(String(r.uom).toUpperCase());
                if (r.commission !== undefined && r.commission !== null && r.commission !== '') {
                    rates.add(String(r.commission));
                }
            });

            expenseRows.forEach(exp => {
                const expPaid = parseFloat(exp.paidAmount) || 0;
                expenseBillSum += parseFloat(exp.amount) || 0;
                expensePaidSum += expPaid;
                paidSum += expPaid;
                remainingSum += parseFloat(exp.remainingDue) || 0;
                if (!hasEarnings) {
                    const t = parseFloat(exp.truck);
                    if (!isNaN(t)) { truckSum += t; hasTruck = true; }
                    qtySum += parseFloat(exp.qty) || 0;
                }
            });

            const totalCommSum = earningCommSum + expenseBillSum;

            let paymentStatus = 'Due';
            if (remainingSum <= 0.01) paymentStatus = 'Paid';
            else if (paidSum > 0.01) paymentStatus = 'Partial Paid';

            const uniformUom = uoms.size === 1 ? Array.from(uoms)[0] : (first.uom || 'QTY');
            const displayRate = (!hasEarnings || uniformUom === 'BOE' || (expenseBillSum > 0 && earningCommSum === 0))
                ? '-'
                : (rates.size === 1 ? Number(Array.from(rates)[0]) : '-');
            const sourceLabel = hasEarnings
                ? (sources.size === 1 ? Array.from(sources)[0] : (sources.size > 1 ? 'LC / Sale' : 'LC'))
                : 'LC Bill';

            const allMetaRows = hasEarnings ? [...earningRows, ...expenseRows] : expenseRows;

            return {
                _id: `lc_${lcKey}`,
                isLcGroup: true,
                groupRows: earningRows,
                date: first.date,
                lcNo: first.lcNo || '-',
                importer: joinUnique(allMetaRows.map(r => r.importer)),
                exporter: joinUnique(earningRows.map(r => r.exporter)),
                product: joinUnique(allMetaRows.map(r => r.product)),
                port: joinUnique(allMetaRows.map(r => r.port)),
                truck: hasTruck ? truckSum : '-',
                billOfEntry: joinUnique(earningRows.map(r => r.billOfEntry)),
                bag: hasBag ? bagSum : '-',
                qty: qtySum,
                uom: uniformUom,
                commission: displayRate === '-' ? 0 : displayRate,
                displayCommission: displayRate,
                totalCommission: parseFloat(totalCommSum.toFixed(2)),
                earningCommSum,
                expensePaidSum,
                paidAmount: paidSum,
                remainingDue: remainingSum,
                source: sourceLabel,
                cnfType: first.cnfType || 'BD',
                paymentStatus
            };
        }).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
    };

    const displayedHistory = useMemo(() => {
        if (!isBdCnf) return filteredHistory;
        return groupHistoryByLc(filteredHistory, filteredExpenses);
    }, [filteredHistory, filteredExpenses, isBdCnf]);

    const filteredPayments = paymentRecords.filter(p => {
        const q = historySearchQuery.toLowerCase();

        // Date Filtering
        if (historyFilters.startDate || historyFilters.endDate) {
            const rowDate = new Date(p.date);
            if (historyFilters.startDate && rowDate < new Date(historyFilters.startDate)) return false;
            if (historyFilters.endDate && rowDate > new Date(historyFilters.endDate)) return false;
        }

        if (!q) return true;
        return (p.date || '').toLowerCase().includes(q) || (p.method || '').toLowerCase().includes(q) || (p.reference || '').toLowerCase().includes(q) || String(p.amount || '').toLowerCase().includes(q);
    });

    const filteredAll = useMemo(() => {
        const combined = [];

        if (isBdCnf) {
            const lcGroupedRows = groupHistoryByLc(historyRecordsWithStatus, expenseRecordsWithStatus);
            lcGroupedRows.forEach(row => {
                const rawTruck = row.truck !== undefined && row.truck !== null && row.truck !== '' && row.truck !== '-' ? row.truck : '-';
                combined.push({
                    type: row.source === 'LC Bill' ? 'expense' : 'earning',
                    date: row.date,
                    lcNo: row.lcNo,
                    importer: row.importer,
                    product: row.product,
                    port: row.port || '-',
                    qty: parseFloat(row.qty) || 0,
                    truck: rawTruck,
                    truckCount: !isNaN(parseFloat(rawTruck)) ? parseFloat(rawTruck) : 0,
                    billingAmount: parseFloat(row.totalCommission) || 0,
                    balanceContribution: parseFloat(row.totalCommission) || 0,
                    source: row.source,
                    paymentStatus: row.paymentStatus,
                    amount: 0,
                    discount: 0,
                    method: '-',
                    reference: '-'
                });
            });
        } else {
            // Add Earnings
            historyRecords.forEach(row => {
                const rawTruck = row.truck !== undefined && row.truck !== null && row.truck !== '' && row.truck !== '-' ? row.truck : (row.truckCount || '-');
                combined.push({
                    type: 'earning',
                    date: row.date,
                    lcNo: row.lcNo,
                    importer: row.importer,
                    product: row.product,
                    port: row.port || '-',
                    qty: parseFloat(row.qty) || 0,
                    truck: rawTruck,
                    truckCount: !isNaN(parseFloat(rawTruck)) ? parseFloat(rawTruck) : 0,
                    billingAmount: parseFloat(row.totalCommission) || 0,
                    balanceContribution: parseFloat(row.totalCommission) || 0,
                    amount: 0,
                    discount: 0,
                    method: '-',
                    reference: '-'
                });
            });

            // Add Expenses
            expenseRecordsWithStatus.forEach(row => {
                const rawTruck = row.truck !== undefined && row.truck !== null && row.truck !== '' && row.truck !== '-' ? row.truck : (row.truckCount || '-');
                combined.push({
                    type: 'expense',
                    date: row.date,
                    lcNo: row.lcNo,
                    importer: row.importer,
                    product: row.product,
                    port: row.port || '-',
                    qty: parseFloat(row.qty) || 0,
                    truck: rawTruck,
                    truckCount: !isNaN(parseFloat(rawTruck)) ? parseFloat(rawTruck) : 0,
                    billingAmount: parseFloat(row.amount) || 0,
                    balanceContribution: parseFloat(row.amount) || 0,
                    amount: 0,
                    discount: 0,
                    method: '-',
                    reference: '-'
                });
            });
        }

        // Add Payments
        paymentRecords.forEach(row => {
            combined.push({
                type: 'payment',
                date: row.date,
                lcNo: '-',
                importer: '-',
                product: '-',
                port: '-',
                qty: 0,
                truck: '-',
                truckCount: 0,
                billingAmount: 0,
                amount: parseFloat(row.amount) || 0,
                discount: parseFloat(row.discount) || 0,
                method: row.method,
                reference: row.reference,
                bankName: row.bankName,
                branch: row.branch,
                accountNo: row.accountNo,
                remarks: row.remarks
            });
        });

        // Filter and Sort
        const filtered = combined.filter(row => {
            const q = historySearchQuery.toLowerCase();
            if (historyFilters.startDate || historyFilters.endDate) {
                const rowDate = new Date(row.date);
                if (historyFilters.startDate && rowDate < new Date(historyFilters.startDate)) return false;
                if (historyFilters.endDate && rowDate > new Date(historyFilters.endDate)) return false;
            }
            if (historyFilters.port && (row.port || '').toLowerCase() !== historyFilters.port.toLowerCase()) return false;
            if (historyFilters.lcNo && (row.lcNo || '').toLowerCase() !== historyFilters.lcNo.toLowerCase()) return false;
            if (historyFilters.productName && (row.product || '').toLowerCase() !== historyFilters.productName.toLowerCase()) return false;
            if (!q) return true;
            return (row.lcNo || '').toLowerCase().includes(q) ||
                   (row.importer || '').toLowerCase().includes(q) ||
                   (row.product || '').toLowerCase().includes(q) ||
                   (row.port || '').toLowerCase().includes(q) ||
                   String(row.truck || '').toLowerCase().includes(q) ||
                   (row.method || '').toLowerCase().includes(q) ||
                   (row.reference || '').toLowerCase().includes(q);
        }).sort((a, b) => new Date(a.date) - new Date(b.date));

        // Add Running Balance
        let balance = 0;
        return filtered.map(row => {
            if (row.type === 'earning' || row.type === 'expense') {
                balance += row.balanceContribution || 0;
            } else {
                balance -= (row.amount + (row.discount || 0));
            }
            return { ...row, runningBalance: balance };
        });
    }, [historyRecords, historyRecordsWithStatus, expenseRecordsWithStatus, paymentRecords, historySearchQuery, historyFilters, isBdCnf]);

    const handlePrintHistory = () => {
        if (!viewData) return;
        setShowPrintMenu(prev => !prev);
    };

    const handlePrintLCWise = () => {
        if (!viewData) return;
        const agentInfo = { name: viewData.name, cnfId: viewData.cnfId, phone: viewData.phone };
        const activeMode = historyViewMode === 'payments' ? 'earnings' : historyViewMode;
        const data = activeMode === 'expense' ? filteredExpenses :
                     activeMode === 'all' ? filteredAll : filteredHistory;
        generateCnFLCWiseReportPDF(data, agentInfo, historyFilters, activeMode);
    };

    const fetchCnFs = async (silent = false) => {
        if (!silent) {
            const cached = queryClient.getQueryData(QUERY_KEYS.cnfs);
            if (cached && cached.length > 0 && cnfs.length === 0) {
                const filteredCached = moduleType ? cached.filter(c => c.type === moduleType) : cached;
                setCnfs(filteredCached);
            } else if (cnfs.length === 0) {
                setIsLoading(true);
            }
        }
        try {
            const [cnfsRes, stockRes, salesRes, paymentsRes, expenseRes] = await Promise.all([
                axios.get(`${API_BASE_URL}/api/cnfs?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : []),
                queryClient.fetchQuery({
                    queryKey: QUERY_KEYS.stock,
                    queryFn: () => axios.get(`${API_BASE_URL}/api/stock`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.fetchQuery({
                    queryKey: QUERY_KEYS.sales,
                    queryFn: () => axios.get(`${API_BASE_URL}/api/sales`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.fetchQuery({
                    queryKey: ['cnf-payments'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/cnf-payments`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.fetchQuery({
                    queryKey: ['lc-expenses'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/lc-expenses`).then(r => Array.isArray(r.data) ? r.data : [])
                })
            ]);

            const allCnfs = Array.isArray(cnfsRes) ? cnfsRes : [];
            queryClient.setQueryData(QUERY_KEYS.cnfs, allCnfs);
            if (typeof fetchCnFsGlobal === 'function') {
                fetchCnFsGlobal();
            }
            const allStock = Array.isArray(stockRes) ? stockRes : [];
            const allSales = Array.isArray(salesRes) ? salesRes : [];
            const allPayments = Array.isArray(paymentsRes) ? paymentsRes : [];
            const allExpenses = Array.isArray(expenseRes) ? expenseRes : [];

            const cnfsWithBalance = allCnfs.map(cnf => ({
                ...cnf,
                totalBalance: computeAgentCnfBalance({ cnf, allStock, allSales, allPayments, allExpenses })
            }));

            const filtered = moduleType
                ? cnfsWithBalance.filter(c => c.type === moduleType)
                : cnfsWithBalance;
            setCnfs(filtered);
        } catch (error) {
            console.error('Error fetching C&Fs:', error);
        } finally {
            setIsLoading(false);
        }
    };

    // Real-time synchronization: listen for database mutations via Socket.IO & erp_data_updated
    useEffect(() => {
        fetchCnFs();

        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            console.log('[CnF] Real-time event received:', data);
            if (!mod || mod === 'cnfs' || mod === 'cnf' || mod === 'cnf-payments' || mod === 'cnf-payment' || mod === 'stock' || mod === 'sales' || mod === 'orders' || mod === 'all') {
                fetchCnFs(true);
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        // Fallback polling every 30s while viewing C&F module
        const pollTimer = setInterval(() => {
            fetchCnFs(true);
        }, 30000);

        return () => {
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, [moduleType]);

    const fetchCnFHistory = async (cnfName) => {
        setHistoryLoading(true);
        try {
            const [stockRes, salesRes, expenseRes, lcRes] = await Promise.all([
                axios.get(`${API_BASE_URL}/api/stock`),
                axios.get(`${API_BASE_URL}/api/sales`),
                axios.get(`${API_BASE_URL}/api/lc-expenses`),
                axios.get(`${API_BASE_URL}/api/lc-management`)
            ]);

            const stockData = Array.isArray(stockRes.data) ? stockRes.data : [];
            const salesData = Array.isArray(salesRes.data) ? salesRes.data : [];
            const expenseData = Array.isArray(expenseRes.data) ? expenseRes.data : [];
            const lcData = Array.isArray(lcRes.data) ? lcRes.data : [];
            const rows = [];
            const expenseRows = [];
            const targetCnF = (cnfName || '').toLowerCase().trim();

            // 1. Process Stock (LC) Records
            stockData.forEach(record => {
                const indCnF = (record.indianCnF || '').toLowerCase().trim();
                const bdCnF = (record.bdCnF || '').toLowerCase().trim();

                const isBaseMatch = moduleType === 'Indian'
                    ? indCnF === targetCnF
                    : moduleType === 'BD'
                        ? bdCnF === targetCnF
                        : (indCnF === targetCnF || bdCnF === targetCnF);

                const status = (record.status || '').toLowerCase();
                const isAccepted = !status.includes('requested') && !status.includes('rejected');
                const isMatch = isBaseMatch && isAccepted;

                if (isMatch) {
                    const qty = !isNaN(parseFloat(record.totalLcQuantity)) ? parseFloat(record.totalLcQuantity) : (!isNaN(parseFloat(record.quantity)) ? parseFloat(record.quantity) : (parseFloat(record.inHouseQuantity) || 0));

                    let commissionRate = parseFloat(viewData?.commission) || 0;
                    if (indCnF === targetCnF && record.indCnFComm !== undefined && record.indCnFComm !== null && record.indCnFComm !== '') {
                        commissionRate = parseFloat(record.indCnFComm);
                    } else if (bdCnF === targetCnF && record.bdCnFComm !== undefined && record.bdCnFComm !== null && record.bdCnFComm !== '') {
                        commissionRate = parseFloat(record.bdCnFComm);
                    }

                    const rawUom = indCnF === targetCnF
                        ? (record.indCnFUom || record.uom || viewData?.uom || viewData?.commissionType || 'QTY')
                        : (record.bdCnFUom || record.uom || viewData?.uom || viewData?.commissionType || 'QTY');
                    const uom = typeof rawUom === 'string' ? rawUom.toUpperCase() : 'QTY';

                    let totalCommission = 0;
                    if (indCnF === targetCnF && record.indCnFCost !== undefined && record.indCnFCost !== null && record.indCnFCost !== '') {
                        totalCommission = parseFloat(record.indCnFCost);
                    } else if (bdCnF === targetCnF && record.bdCnFCost !== undefined && record.bdCnFCost !== null && record.bdCnFCost !== '') {
                        totalCommission = parseFloat(record.bdCnFCost);
                    } else {
                        if (uom === 'QTY') {
                            totalCommission = qty * commissionRate;
                        } else if (uom === 'BAG') {
                            const bagQty = !isNaN(parseFloat(record.totalLcPacket)) ? parseFloat(record.totalLcPacket) : (!isNaN(parseFloat(record.packet)) ? parseFloat(record.packet) : (record.inHousePacket || 0));
                            totalCommission = bagQty * commissionRate;
                        } else if (uom === 'TRUCK') {
                            const truckCount = !isNaN(parseFloat(record.totalLcTruck)) ? parseFloat(record.totalLcTruck) : (parseFloat(record.truckNo) || 1);
                            totalCommission = truckCount * commissionRate;
                        } else {
                            totalCommission = commissionRate;
                        }
                    }
                    totalCommission = parseFloat(totalCommission.toFixed(2));

                    console.log('CnF Stock Record:', { id: record._id, lcNo: record.lcNo, billOfEntry: record.billOfEntry });
                    const matchingLc = lcData.find(l => l.lcNo && record.lcNo && l.lcNo.trim().toLowerCase() === record.lcNo.trim().toLowerCase());
                    rows.push({
                        _id: record._id,
                        date: record.date,
                        lcNo: record.lcNo,
                        importer: record.importer,
                        exporter: record.exporter,
                        port: record.port || matchingLc?.port || '-',
                        product: record.productName,
                        brand: record.brand,
                        rate: record.purchasedPrice,
                        bag: !isNaN(parseFloat(record.totalLcPacket)) ? parseFloat(record.totalLcPacket) : (!isNaN(parseFloat(record.packet)) ? parseFloat(record.packet) : (record.inHousePacket || 0)),
                        qty: qty,
                        truck: !isNaN(parseFloat(record.totalLcTruck)) ? record.totalLcTruck : (record.truckNo || record.truck || record.itemTruck || '-'),
                        billOfEntry: record.billOfEntry || '-',
                        commission: commissionRate,
                        uom: uom,
                        totalCommission: totalCommission,
                        cnfType: indCnF === targetCnF ? 'Indian' : 'BD',
                        source: 'LC',
                        indCnFEdited: record.indCnFEdited,
                        bdCnFEdited: record.bdCnFEdited,
                        indCnFBulkEdited: record.indCnFBulkEdited,
                        bdCnFBulkEdited: record.bdCnFBulkEdited
                    });
                }
            });

            // 2. Process Border Sale Records
            salesData.forEach(sale => {
                const sTypeLow = (sale.saleType || '').toLowerCase().trim();
                const isBorder = sTypeLow === 'border' || sTypeLow === 'border sale' || (sale.invoiceNo || '').startsWith('BS');
                if (!isBorder) return;

                // Skip rejected sales
                if (sale.status && sale.status.toLowerCase().includes('rejected')) return;

                const saleIndCnF = (sale.indianCnF || '').toLowerCase().trim();
                const saleBdCnf = (sale.bdCnf || '').toLowerCase().trim();

                const isMatch = cnfName.toLowerCase().trim() === saleIndCnF || cnfName.toLowerCase().trim() === saleBdCnf;
                if (!isMatch) return;

                const isIndianAgent = (saleIndCnF === targetCnF);
                const commissionFactor = isIndianAgent
                    ? (parseFloat(sale.indCommissionRate) || parseFloat(viewData?.commission) || 0)
                    : (parseFloat(sale.bdCommissionRate) || parseFloat(viewData?.commission) || 0);

                const uom = isIndianAgent
                    ? (sale.indCommissionUom || (typeof viewData?.uom === 'string' ? viewData.uom : (viewData?.commissionType || 'QTY'))).toUpperCase()
                    : (sale.bdCommissionUom || (typeof viewData?.uom === 'string' ? viewData.uom : (viewData?.commissionType || 'QTY'))).toUpperCase();

                const savedTotalComm = isIndianAgent ? (parseFloat(sale.indCommissionTotal) || 0) : (parseFloat(sale.bdCommissionTotal) || 0);

                let rawTotalMath = 0;
                (sale.items || []).forEach(item => {
                    (item.brandEntries || []).forEach(entry => {
                        const qty = parseFloat(entry.quantity) || 0;
                        const truck = parseFloat(entry.truck) || 0;
                        if (uom === 'QTY') rawTotalMath += qty;
                        else if (uom === 'TRUCK') rawTotalMath += truck || 0;
                        else rawTotalMath += 1;
                    });
                });

                (sale.items || []).forEach(item => {
                    (item.brandEntries || []).forEach(entry => {
                        let totalEntryComm = 0;
                        let rateToDisplay = commissionFactor;
                        const qty = parseFloat(entry.quantity) || 0;
                        const truck = parseFloat(entry.truck) || 0;

                        let mathVal = 0;
                        if (uom === 'QTY') mathVal = qty;
                        else if (uom === 'TRUCK') mathVal = truck || 0;
                        else mathVal = 1;

                        if (savedTotalComm > 0 && rawTotalMath > 0) {
                             totalEntryComm = (mathVal / rawTotalMath) * savedTotalComm;
                             rateToDisplay = mathVal > 0 ? parseFloat((totalEntryComm / mathVal).toFixed(2)) : 0;
                        } else if (savedTotalComm > 0 && rawTotalMath === 0) {
                             totalEntryComm = savedTotalComm; 
                        } else if (savedTotalComm === 0 && sale.indCommissionTotal === undefined && sale.bdCommissionTotal === undefined) {
                             if (uom === 'QTY') totalEntryComm = qty * commissionFactor;
                             else if (uom === 'TRUCK') totalEntryComm = (truck || 1) * commissionFactor;
                             else totalEntryComm = commissionFactor;
                             rateToDisplay = commissionFactor;
                        }

                        // Find matching stock record to resolve bill of entry
                        const relatedStock = stockData.find(st => st.lcNo && sale.lcNo && st.lcNo.trim().toLowerCase() === sale.lcNo.trim().toLowerCase());
                        const relatedLc = lcData.find(l => l.lcNo && sale.lcNo && l.lcNo.trim().toLowerCase() === sale.lcNo.trim().toLowerCase());
                        const boeNo = relatedStock ? (relatedStock.billOfEntry || '-') : '-';

                        rows.push({
                            _id: `${sale._id}-${entry.brand}-${entry.warehouseName}`,
                            date: sale.date,
                            lcNo: sale.lcNo || '-',
                            importer: sale.importer,
                            exporter: sale.exporter,
                            port: sale.port || (relatedStock && relatedStock.port) || (relatedLc && relatedLc.port) || '-',
                            product: item.productName || '-',
                            brand: entry.brand || '-',
                            rate: entry.unitPrice || 0,
                            bag: '-',
                            qty: qty,
                            truck: truck || '-',
                            billOfEntry: boeNo,
                            commission: rateToDisplay,
                            uom: uom,
                            totalCommission: parseFloat(totalEntryComm.toFixed(2)),
                            cnfType: isIndianAgent ? 'Indian' : 'BD',
                            source: 'Sale',
                            originalId: sale._id,
                            indCommissionEdited: sale.indCommissionEdited,
                            bdCommissionEdited: sale.bdCommissionEdited
                        });
                    });
                });
            });

            // 3. Process LC Expense Records
            expenseData.forEach(exp => {
                const expCnF = (exp.cnfAgent || '').toLowerCase().trim();
                if (expCnF === targetCnF && exp.type === 'bill') {
                    let importer = '-';
                    let product = '-';
                    let port = '-';
                    let expQty = '-';
                    let expTruck = '-';
                    
                    const relatedStock = exp.lcNo ? stockData.find(st => st.lcNo && st.lcNo.trim().toLowerCase() === exp.lcNo.trim().toLowerCase()) : null;
                    const relatedLc = exp.lcNo ? lcData.find(l => l.lcNo && l.lcNo.trim().toLowerCase() === exp.lcNo.trim().toLowerCase()) : null;

                    if (relatedStock) {
                        importer = relatedStock.importer || '-';
                        product = relatedStock.productName || '-';
                        port = relatedStock.port || '-';
                        expQty = !isNaN(parseFloat(relatedStock.totalLcQuantity)) ? parseFloat(relatedStock.totalLcQuantity) : (!isNaN(parseFloat(relatedStock.quantity)) ? parseFloat(relatedStock.quantity) : (parseFloat(relatedStock.inHouseQuantity) || '-'));
                        expTruck = !isNaN(parseFloat(relatedStock.totalLcTruck)) ? relatedStock.totalLcTruck : (relatedStock.truckNo || relatedStock.truck || relatedStock.itemTruck || '-');
                    }
                    if (relatedLc) {
                        if (importer === '-') importer = relatedLc.importerName || '-';
                        if (product === '-') product = relatedLc.productName || '-';
                        if (port === '-') port = relatedLc.port || '-';
                        if (expQty === '-') expQty = relatedLc.quantity || relatedLc.totalQuantity || relatedLc.netWeight || '-';
                        if (expTruck === '-') expTruck = relatedLc.totalTruck || relatedLc.truckNo || relatedLc.truckCount || '-';
                    }

                    expenseRows.push({
                        _id: exp._id,
                        date: exp.date || exp.createdAt,
                        lcNo: exp.lcNo || '-',
                        importer: importer,
                        product: product,
                        port: port,
                        qty: expQty,
                        truck: expTruck,
                        amount: parseFloat(exp.amount) || 0
                    });
                }
            });

            rows.sort((a, b) => new Date(a.date) - new Date(b.date));
            expenseRows.sort((a, b) => new Date(a.date) - new Date(b.date));
            setHistoryRecords(rows);
            setExpenseRecords(expenseRows);
        } catch (error) {
            console.error('Error fetching C&F history:', error);
            setHistoryRecords([]);
        } finally {
            setHistoryLoading(false);
        }
    };

    const handleEditHistory = (record) => {
        setEditRecord(record);

        // record.uom is already resolved per C&F type by fetchCnFHistory (reads indCnFUom or bdCnFUom)
        const resolvedUom = record.uom || viewData?.uom || viewData?.commissionType || 'QTY';

        setEditHistoryData({
            uom: (typeof resolvedUom === 'string' ? resolvedUom : 'QTY').toUpperCase(),
            commission: record.commission || 0,
            totalCommission: record.totalCommission || 0
        });
    };

    const handleEditHistoryChange = (e) => {
        const { name, value } = e.target;

        setEditHistoryData(prev => {
            const newData = { ...prev, [name]: value };
            const currentUom = name === 'uom' ? value : prev.uom;
            const rate = name === 'commission' ? parseFloat(value) || 0 : parseFloat(prev.commission) || 0;
            const qty = parseFloat(editRecord?.qty) || 0;

            if (currentUom === 'QTY') {
                newData.totalCommission = qty * rate;
            } else if (currentUom === 'BAG') {
                const bagCount = parseFloat(editRecord?.bag) || 0;
                newData.totalCommission = bagCount * rate;
            } else if (currentUom === 'TRUCK') {
                const truckCount = !isNaN(parseFloat(editRecord?.truck)) ? parseFloat(editRecord.truck) : 1;
                newData.totalCommission = truckCount * rate;
            } else {
                newData.totalCommission = rate;
            }
            return newData;
        });
    };

    const applyCommissionUpdate = async (targetRows, { uom, commission, isLcGroupBoe = false }) => {
        const editableMap = new Map();
        targetRows.forEach(row => {
            const subRows = row.isLcGroup ? (row.groupRows || []) : [row];
            subRows.forEach(sub => {
                if (canUserEditRecord(sub) && !editableMap.has(sub._id)) {
                    editableMap.set(sub._id, sub);
                }
            });
        });

        const editableRows = Array.from(editableMap.values());
        if (editableRows.length === 0) return;

        const selectedStockRecords = editableRows.filter(r => r.source !== 'Sale');
        const selectedSaleRecords = editableRows.filter(r => r.source === 'Sale');
        const rate = parseFloat(commission) || 0;
        const normUom = (uom || 'QTY').toUpperCase();

        if (selectedStockRecords.length > 0) {
            const res = await axios.get(`${API_BASE_URL}/api/stock`);
            const allStock = Array.isArray(res.data) ? res.data : [];
            const stockUpdates = selectedStockRecords.map((row, idx) => {
                const originalRecord = allStock.find(r => r._id === row._id);
                if (!originalRecord) return null;

                const updatedData = { ...originalRecord };
                const recordIndCnF = (originalRecord.indianCnF || '').toLowerCase().trim();
                const recordBdCnF = (originalRecord.bdCnF || '').toLowerCase().trim();
                const targetCnF = (viewData?.name || '').toLowerCase().trim();
                const qty = parseFloat(row.qty) || 0;

                let totalCommission = 0;
                if (normUom === 'QTY') {
                    totalCommission = qty * rate;
                } else if (normUom === 'TRUCK') {
                    const truckCount = !isNaN(parseFloat(row.truck)) ? parseFloat(row.truck) : 1;
                    totalCommission = truckCount * rate;
                } else if (normUom === 'BAG') {
                    const bagCount = !isNaN(parseFloat(row.bag)) ? parseFloat(row.bag) : 0;
                    totalCommission = bagCount * rate;
                } else {
                    totalCommission = isLcGroupBoe ? (idx === 0 && selectedSaleRecords.length === 0 ? rate : 0) : rate;
                }

                if (row.cnfType === 'Indian' || recordIndCnF === targetCnF) {
                    updatedData.indCnFComm = rate;
                    updatedData.indCnFCost = totalCommission;
                    updatedData.indCnFUom = normUom;
                    updatedData.indCnFEdited = true;
                    updatedData.indCnFBulkEdited = true;
                } else if (row.cnfType === 'BD' || recordBdCnF === targetCnF) {
                    updatedData.bdCnFComm = rate;
                    updatedData.bdCnFCost = totalCommission;
                    updatedData.bdCnFUom = normUom;
                    updatedData.bdCnFEdited = true;
                    updatedData.bdCnFBulkEdited = true;
                }

                updatedData.isCnfCommissionUpdate = true;
                updatedData.actionType = 'UPDATE';
                updatedData.cnfName = viewData?.name;
                return axios.put(`${API_BASE_URL}/api/stock/${originalRecord._id}`, updatedData);
            }).filter(Boolean);
            await Promise.all(stockUpdates);
        }

        if (selectedSaleRecords.length > 0) {
            const salesRes = await axios.get(`${API_BASE_URL}/api/sales`);
            const allSales = Array.isArray(salesRes.data) ? salesRes.data : [];
            const saleIds = [...new Set(selectedSaleRecords.map(r => r.originalId))];

            const saleUpdates = saleIds.map((saleId, idx) => {
                const originalSale = allSales.find(s => s._id === saleId);
                if (!originalSale) return null;

                const updatedSale = { ...originalSale };
                const sampleRow = selectedSaleRecords.find(r => r.originalId === saleId);
                const isIndian = sampleRow?.cnfType === 'Indian';

                if (isIndian) {
                    updatedSale.indCommissionRate = rate;
                    updatedSale.indCommissionUom = normUom;
                    updatedSale.indCommissionEdited = true;
                } else {
                    updatedSale.bdCommissionRate = rate;
                    updatedSale.bdCommissionUom = normUom;
                    updatedSale.bdCommissionEdited = true;
                }

                const totalTrucks = (updatedSale.items || []).reduce((sum, p) =>
                    sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.truck) || 0), 0)
                , 0);
                const totalQty = (updatedSale.items || []).reduce((sum, p) =>
                    sum + (p.brandEntries || []).reduce((eSum, e) => eSum + (parseFloat(e.quantity) || 0), 0)
                , 0);

                const newTotal = normUom === 'BOE'
                    ? (isLcGroupBoe && idx > 0 ? 0 : rate)
                    : (normUom === 'TRUCK' ? totalTrucks : totalQty) * rate;

                if (isIndian) {
                    updatedSale.indCommissionTotal = newTotal.toFixed(2);
                } else {
                    updatedSale.bdCommissionTotal = newTotal.toFixed(2);
                }

                updatedSale.isCnfCommissionUpdate = true;
                updatedSale.actionType = 'UPDATE';
                updatedSale.cnfName = viewData?.name;
                return axios.put(`${API_BASE_URL}/api/sales/${saleId}`, updatedSale);
            }).filter(Boolean);
            await Promise.all(saleUpdates);
        }
    };

    const handleSaveHistory = async () => {
        if (!canEdit) {
            alert('Forbidden: You do not have permission to edit C&F records');
            return;
        }
        if (!editRecord || !editRecord._id) return;
        setIsSavingHistory(true);
        try {
            await applyCommissionUpdate([editRecord], {
                uom: editHistoryData.uom,
                commission: editHistoryData.commission,
                isLcGroupBoe: !!editRecord.isLcGroup
            });
            setEditRecord(null);
            fetchCnFHistory(viewData.name);
            fetchCnFs();
        } catch (error) {
            console.error('Error saving history update:', error);
            showToast('error', 'Failed to save changes. Please try again.');
        } finally {
            setIsSavingHistory(false);
        }
    };

    const startHistoryLongPress = (id) => {
        historyLongPressTimer.current = setTimeout(() => {
            isHistoryLongPressTriggered.current = true;
            setIsHistorySelectionMode(true);
            setSelectedHistoryIds(new Set([id]));
        }, 500);
    };

    const endHistoryLongPress = () => {
        if (historyLongPressTimer.current) {
            clearTimeout(historyLongPressTimer.current);
            historyLongPressTimer.current = null;
        }
    };

    const toggleHistorySelection = (id) => {
        const row = displayedHistory.find(r => r._id === id);
        if (!row) return;

        const isEditable = canUserEditRecord(row);
        if (!isEditable) return;

        setSelectedHistoryIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
                if (next.size === 0) setIsHistorySelectionMode(false);
            } else {
                next.add(id);
            }
            return next;
        });
    };

    const toggleSelectAllHistory = () => {
        const editableIds = displayedHistory
            .filter(row => canUserEditRecord(row))
            .map(row => row._id);

        if (selectedHistoryIds.size === editableIds.length && editableIds.length > 0) {
            setSelectedHistoryIds(new Set());
            setIsHistorySelectionMode(false);
        } else {
            setSelectedHistoryIds(new Set(editableIds));
        }
    };

    const handleBulkUpdateHistory = async () => {
        if (selectedHistoryIds.size === 0) return;
        setIsSubmitting(true);
        try {
            const selectedRecords = displayedHistory.filter(r => selectedHistoryIds.has(r._id));
            await applyCommissionUpdate(selectedRecords, {
                uom: bulkEditData.uom,
                commission: bulkEditData.commission
            });

            setIsBulkEditModalOpen(false);
            setIsHistorySelectionMode(false);
            setSelectedHistoryIds(new Set());
            fetchCnFHistory(viewData.name);
            fetchCnFs();
            showToast('success', `Bulk updated successfully!`);
        } catch (error) {
            console.error('Error in bulk update:', error);
            showToast('error', 'Failed to update some records. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleInputChange = (e) => {
        const { name } = e.target;
        let { value } = e.target;
        if (name === 'phone') {
            if (moduleType === 'Indian') {
                if (value.length <= 20) setFormData(prev => ({ ...prev, [name]: value }));
            } else {
                if (!value.startsWith('+880')) value = '+880' + value.replace(/^\+880?/, '');
                if (value.length <= 14) setFormData(prev => ({ ...prev, [name]: value }));
            }
            return;
        }
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    const generateNextId = (type, existing) => {
        const prefix = type === 'Indian' ? 'IND' : 'BD';
        const padding = type === 'Indian' ? 3 : 4;
        const typedAgents = existing.filter(a => (a.cnfId || '').startsWith(prefix));
        if (typedAgents.length === 0) return prefix + (1).toString().padStart(padding, '0');
        const numbers = typedAgents.map(a => parseInt((a.cnfId || '').replace(prefix, '')) || 0);
        return prefix + (Math.max(...numbers) + 1).toString().padStart(padding, '0');
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (isAccountManager) {
            showToast('error', 'Forbidden: Account managers are not allowed to register C&F agents.');
            return;
        }
        if (moduleType === 'Indian') {
            if (formData.phone.length > 20) {
                showToast('error', 'Phone number must be at most 20 characters long.');
                return;
            }
        } else if (formData.phone.length !== 14) {
            showToast('error', 'Phone number must be exactly 14 characters long.');
            return;
        }
        setIsSubmitting(true);
        setSubmitStatus(null);
        try {
            const { cnf_location_full, ...rest } = formData;
            const submitData = { ...rest, address: cnf_location_full, type: moduleType };
            // Optimistic update
            if (editingId) {
                setCnfs(prev => prev.map(c => c._id === editingId ? { ...c, ...submitData } : c));
                queryClient.setQueryData(QUERY_KEYS.cnfs, (old) => {
                    if (!Array.isArray(old)) return old;
                    return old.map(c => c._id === editingId ? { ...c, ...submitData } : c);
                });
            }

            const url = editingId ? `${API_BASE_URL}/api/cnfs/${editingId}` : `${API_BASE_URL}/api/cnfs`;
            if (editingId) {
                await axios.put(url, submitData);
            } else {
                const res = await axios.post(url, submitData);
                const newCnf = res?.data?.cnf || res?.data;
                if (newCnf && newCnf._id) {
                    setCnfs(prev => [newCnf, ...prev]);
                    queryClient.setQueryData(QUERY_KEYS.cnfs, (old) => [newCnf, ...(Array.isArray(old) ? old : [])]);
                }
            }
            queryClient.invalidateQueries({ queryKey: QUERY_KEYS.cnfs });
            fetchCnFs(true);
            setShowForm(false);
            setEditingId(null);
            resetForm();
        } catch (error) {
            console.error('Error saving C&F:', error);
            setSubmitStatus('error');
            fetchCnFs(true);
        } finally {
            setIsSubmitting(false);
        }
    };

    const resetForm = () => {
        setFormData({
            cnfId: generateNextId(moduleType, cnfs),
            name: '',
            cnf_location_full: '',
            contactPerson: '',
            email: '',
            phone: moduleType === 'Indian' ? '' : '+880',
            uom: 'QTY',
            commission: '',
            status: 'Active'
        });
        setEditingId(null);
        setSubmitStatus(null);
    };

    const handleEdit = (cnf) => {
        setFormData({
            cnfId: cnf.cnfId || '',
            name: cnf.name || '',
            cnf_location_full: cnf.address || '',
            contactPerson: cnf.contactPerson || '',
            email: cnf.email || '',
            phone: cnf.phone || (moduleType === 'Indian' ? '' : '+880'),
            uom: cnf.uom || cnf.commissionType || 'QTY',
            commission: cnf.commission || '',
            status: cnf.status || 'Active'
        });
        setEditingId(cnf._id);
        setShowForm(true);
    };

    const handleDelete = (id) => {
        if (!canDelete) {
            alert('Forbidden: You do not have permission to delete C&F records');
            return;
        }
        onDeleteConfirm({ show: true, type: 'cnf', id, isBulk: false });
    };

    const toggleSelection = (id) => {
        const newSelected = new Set(selectedItems);
        if (newSelected.has(id)) newSelected.delete(id); else newSelected.add(id);
        setSelectedItems(newSelected);
        if (newSelected.size === 0) setIsSelectionMode(false);
    };

    const toggleSelectAll = () => {
        if (selectedItems.size === cnfs.length) { setSelectedItems(new Set()); setIsSelectionMode(false); }
        else setSelectedItems(new Set(cnfs.map(i => i._id)));
    };

    const requestSort = (key) => {
        let direction = 'asc';
        if (sortConfig.cnf?.key === key && sortConfig.cnf?.direction === 'asc') direction = 'desc';
        setSortConfig({ ...sortConfig, cnf: { key, direction } });
    };

    const sortData = (data) => {
        const config = sortConfig.cnf || { key: 'cnfId', direction: 'asc' };
        const { key, direction } = config;
        return [...data].sort((a, b) => {
            const aVal = (a[key] || '').toString().toLowerCase();
            const bVal = (b[key] || '').toString().toLowerCase();
            if (aVal < bVal) return direction === 'asc' ? -1 : 1;
            if (aVal > bVal) return direction === 'asc' ? 1 : -1;
            return 0;
        });
    };


    return (
        <div className="cnf-container">
            {/* Toast Notification */}
            {toast && (
                <div style={{
                    position: 'fixed', top: '20px', right: '20px', zIndex: 9999,
                    display: 'flex', alignItems: 'center', gap: '10px',
                    padding: '12px 18px', borderRadius: '12px', minWidth: '260px', maxWidth: '380px',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.15)',
                    background: toast.type === 'success' ? '#f0fdf4' : '#fef2f2',
                    border: `1px solid ${toast.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
                    animation: 'fadeIn 0.3s ease',
                }}>
                    <span style={{ fontSize: '18px' }}>{toast.type === 'success' ? '✅' : '❌'}</span>
                    <p style={{
                        margin: 0, fontSize: '13px', fontWeight: 600,
                        color: toast.type === 'success' ? '#166534' : '#991b1b'
                    }}>{toast.message}</p>
                    <button onClick={() => setToast(null)} style={{
                        marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer',
                        color: toast.type === 'success' ? '#166534' : '#991b1b', fontSize: '16px', lineHeight: 1
                    }}>×</button>
                </div>
            )}
            <div className="cnf-header flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="w-full md:w-1/4 text-center md:text-left">
                    <h2 className="cnf-title whitespace-nowrap">{moduleType || 'C&F'} C&F Agent Management</h2>
                </div>

                {!showForm && (
                    <div className="w-full md:flex-1 md:max-w-md md:mx-auto relative group px-2 md:px-0">
                        <div className="absolute inset-y-0 left-0 pl-5 md:pl-3.5 flex items-center pointer-events-none">
                            <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                        </div>
                        <input
                            type="text"
                            placeholder="Search agents..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="block w-full pl-12 md:pl-10 pr-4 py-2.5 md:py-2 bg-white/50 border border-gray-200 rounded-xl text-[13px] md:text-[13px] text-center md:text-left placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition-all outline-none shadow-sm"
                        />
                    </div>
                )}

                {!showForm && (
                    <div className="w-full md:w-1/4 flex justify-end gap-2 z-10">
                        <button
                            onClick={() => setIsReportModalOpen(true)}
                            className="w-full md:w-auto flex items-center justify-center gap-2 h-10 px-5 bg-white border border-gray-200 text-gray-700 rounded-xl text-[13px] font-bold shadow-sm hover:bg-gray-50 active:scale-95 transition-all whitespace-nowrap"
                            title={`View ${moduleType} C&F Agent Report`}
                        >
                            <BarChartIcon className="w-5 h-5 text-gray-500" />
                            <span>Report</span>
                        </button>
                        {!isAccountManager && (
                            <button onClick={() => { resetForm(); setShowForm(true); }} className="w-full md:w-auto cnf-add-btn whitespace-nowrap">+ Add New</button>
                        )}
                    </div>
                )}
            </div>

            {showForm && (
                <div className="cnf-form-container">
                    <div className="cnf-form-header">
                        <h3 className="cnf-form-title">{editingId ? `Edit ${moduleType}` : `New ${moduleType} Registration`}</h3>
                        <button onClick={() => { setShowForm(false); resetForm(); }} className="cnf-form-close"><XIcon className="w-6 h-6" /></button>
                    </div>
                    <form
                        onSubmit={handleSubmit}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                e.preventDefault();
                            }
                        }}
                        className="cnf-form"
                        autoComplete="off"
                    >
                        <div className="cnf-form-field"><label className="cnf-form-label">ID</label><input type="text" name="cnfId" value={formData.cnfId} readOnly className="cnf-form-input bg-gray-50/50 cursor-not-allowed font-bold" /></div>
                        <div className="cnf-form-field"><label className="cnf-form-label">{moduleType} Name</label><input type="text" name="name" value={formData.name} onChange={handleInputChange} required placeholder="Full Name" className="cnf-form-input" /></div>
                        <div className="cnf-form-field"><label className="cnf-form-label">Address</label><textarea name="cnf_location_full" value={formData.cnf_location_full} onChange={handleInputChange} required placeholder="Full Address" rows="1" className="cnf-form-textarea" /></div>
                        <div className="cnf-form-field"><label className="cnf-form-label">Contact Person</label><input type="text" name="contactPerson" value={formData.contactPerson} onChange={handleInputChange} required placeholder="Contact Name" className="cnf-form-input" /></div>
                        <div className="cnf-form-field"><label className="cnf-form-label">Email</label><input type="email" name="email" value={formData.email} onChange={handleInputChange} required placeholder="email@example.com" className="cnf-form-input" /></div>
                        <div className="cnf-form-field"><label className="cnf-form-label">Phone</label><input type="tel" name="phone" value={formData.phone} onChange={handleInputChange} maxLength={moduleType === 'Indian' ? 20 : 14} placeholder={moduleType === 'Indian' ? 'Phone Number' : '+880...'} required className="cnf-form-input" /></div>
                        <div className="cnf-form-field">
                            <label className="cnf-form-label">UOM</label>
                            <select name="uom" value={formData.uom} onChange={handleInputChange} className="cnf-form-select">
                                <option value="QTY">QTY</option>
                                <option value="Truck">Truck</option>
                            </select>
                        </div>
                        <div className="cnf-form-field"><label className="cnf-form-label">Commission</label><input type="number" step="0.01" name="commission" value={formData.commission} onChange={handleInputChange} placeholder="0.00" className="cnf-form-input" /></div>
                        <div className="cnf-form-field">
                            <label className="cnf-form-label">Status</label>
                            <select name="status" value={formData.status} onChange={handleInputChange} className="cnf-form-select">
                                <option>Active</option>
                                <option>Inactive</option>
                            </select>
                        </div>
                        <div className="cnf-form-footer">
                            <div className="flex items-center gap-4">
                                {submitStatus === 'success' && <p className="cnf-form-success">C&F saved successfully!</p>}
                                {submitStatus === 'error' && <p className="cnf-form-error">Failed to save C&F.</p>}
                            </div>
                            <div className="cnf-form-spacer"></div>
                            <button type="submit" disabled={isSubmitting} className="px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all disabled:opacity-50">{isSubmitting ? 'Saving...' : 'Save Record'}</button>
                        </div>
                    </form>
                </div>
            )}

            {!showForm && (() => {
                const filteredCnfs = cnfs.filter(cnf =>
                    (cnf.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                    (cnf.cnfId || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                    (cnf.phone || '').includes(searchQuery)
                );

                return (
                    <div className="cnf-table-container">
                        {selectedItems.size > 0 && (
                            <div className="cnf-selection-bar flex items-center justify-between px-6 py-4 bg-gray-900 rounded-2xl mb-4 shadow-xl shadow-gray-900/20 animate-in slide-in-from-top-4 duration-300">
                                <div className="flex items-center gap-3 font-black text-white">
                                    <div className="px-2 py-1 bg-white/20 rounded-md text-[10px]">{selectedItems.size}</div>
                                    <span className="text-sm">Items Selected</span>
                                </div>
                                <div className="flex gap-2">
                                    <button onClick={() => { setSelectedItems(new Set()); setIsSelectionMode(false); }} className="px-4 py-2 text-xs font-bold text-gray-400 hover:text-white transition-colors">Cancel</button>
                                    <button onClick={() => onDeleteConfirm({ show: true, type: 'cnf', id: null, isBulk: true })} className="px-4 py-2 bg-red-500 text-white rounded-xl text-xs font-black hover:bg-red-600 transition-all flex items-center gap-2">
                                        <TrashIcon className="w-3.5 h-3.5" /> Delete Bulk
                                    </button>
                                </div>
                            </div>
                        )}
                        {isLoading ? (
                            <div className="cnf-loading"><div className="cnf-spinner"></div></div>
                        ) : cnfs.length > 0 ? (
                            <>
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="cnf-table">
                                        <thead>
                                            <tr className="cnf-table-header-row">
                                                {isSelectionMode && <th className="cnf-table-checkbox-header"><input type="checkbox" checked={selectedItems.size === cnfs.length} onChange={toggleSelectAll} /></th>}
                                                <th className="cnf-table-header !text-left px-6" onClick={() => requestSort('cnfId')}>
                                                    <div className="flex items-center gap-1">ID <SortIcon config={sortConfig.cnf} columnKey="cnfId" /></div>
                                                </th>
                                                <th className="cnf-table-header !text-left px-6" onClick={() => requestSort('name')}>
                                                    <div className="flex items-center gap-1">Name <SortIcon config={sortConfig.cnf} columnKey="name" /></div>
                                                </th>
                                                <th className="cnf-table-header !text-left px-6">Contact</th>
                                                <th className="cnf-table-header !text-left px-6">Phone</th>
                                                <th className="cnf-table-header !text-left px-6">UOM</th>
                                                <th className="cnf-table-header !text-right px-6">Commission (Tk)</th>
                                                <th className="cnf-table-header !text-right px-6">Balance (Tk)</th>
                                                <th className="cnf-table-header !text-center px-6">Status</th>
                                                <th className="cnf-table-header !text-right px-6">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody className="cnf-table-body">
                                            {sortData(filteredCnfs).map((cnf) => (
                                                <tr key={cnf._id} className="cnf-table-row"
                                                    onMouseDown={() => startLongPress(cnf._id)}
                                                    onMouseUp={endLongPress}
                                                    onMouseLeave={endLongPress}
                                                    onTouchStart={(e) => startLongPress(cnf._id)}
                                                    onTouchEnd={endLongPress}
                                                    onClick={(e) => {
                                                        if (isLongPressTriggered.current) {
                                                            isLongPressTriggered.current = false;
                                                            return;
                                                        }
                                                        if (isSelectionMode) toggleSelection(cnf._id);
                                                    }}>
                                                    {isSelectionMode && <td className="cnf-table-cell px-6"><input type="checkbox" checked={selectedItems.has(cnf._id)} readOnly /></td>}
                                                    <td className="cnf-table-cell px-6 font-bold !text-left">{cnf.cnfId}</td>
                                                    <td className="cnf-table-cell px-6 !text-left">{cnf.name}</td>
                                                    <td className="cnf-table-cell px-6 !text-left">{cnf.contactPerson}</td>
                                                    <td className="cnf-table-cell px-6 !text-left">{cnf.phone}</td>
                                                    <td className="cnf-table-cell px-6 !text-left">{cnf.uom || 'QTY'}</td>
                                                    <td className="cnf-table-cell px-6 font-bold !text-right">{cnf.commission}</td>
                                                    <td className="cnf-table-cell px-6 font-black !text-right">{(cnf.totalBalance || 0).toLocaleString('en-IN')}</td>
                                                    <td className="cnf-table-cell px-6 !text-center"><span className={`cnf-status-badge ${cnf.status === 'Active' ? 'active' : 'inactive'}`}>{cnf.status}</span></td>
                                                    <td className="cnf-table-cell px-6">
                                                        <div className="cnf-table-actions justify-end">
                                                            <button onClick={(e) => { e.stopPropagation(); setViewData(cnf); }} className="cnf-action-btn hover:bg-gray-100 text-gray-400 hover:text-gray-600"><EyeIcon className="w-5 h-5" /></button>
                                                            {canManage && (
                                                                <button onClick={(e) => { e.stopPropagation(); handleEdit(cnf); }} className="cnf-action-btn cnf-action-edit"><EditIcon className="w-5 h-5" /></button>
                                                            )}
                                                            {canDelete && (
                                                                <button onClick={(e) => { e.stopPropagation(); handleDelete(cnf._id); }} className="cnf-action-btn cnf-action-delete"><TrashIcon className="w-5 h-5" /></button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <TableScrollNav className="hidden md:flex" count={cnfs.length} />
                                <div className="block md:hidden px-2 py-3 space-y-3">
                                    {sortData(filteredCnfs).map((cnf) => {
                                        const isExpanded = expandedCnFId === cnf._id;
                                        return (
                                            <div
                                                key={cnf._id}
                                                className={`bg-white rounded-xl border transition-all duration-300 overflow-hidden ${selectedItems.has(cnf._id) ? 'border-blue-300 bg-blue-50/30' : 'border-gray-100 shadow-sm'} ${isExpanded ? 'ring-1 ring-blue-50 shadow-md border-blue-200' : 'hover:border-gray-200 shadow-sm'}`}
                                                onMouseDown={() => startLongPress(cnf._id)}
                                                onMouseUp={endLongPress}
                                                onMouseLeave={endLongPress}
                                                onTouchStart={(e) => startLongPress(cnf._id)}
                                                onTouchEnd={endLongPress}
                                                onClick={(e) => {
                                                    if (isLongPressTriggered.current) {
                                                        isLongPressTriggered.current = false;
                                                        return;
                                                    }
                                                    if (isSelectionMode) {
                                                        toggleSelection(cnf._id);
                                                    } else {
                                                        setExpandedCnFId(isExpanded ? null : cnf._id);
                                                    }
                                                }}
                                            >
                                                <div className="flex justify-between items-center p-4">
                                                    <div className="flex items-center gap-3 flex-1 min-w-0">
                                                        {isSelectionMode && (
                                                            <input type="checkbox" checked={selectedItems.has(cnf._id)} readOnly className="w-5 h-5 accent-blue-600 shrink-0" />
                                                        )}
                                                        <div className="min-w-0">
                                                            <p className="font-bold text-gray-900 text-sm truncate uppercase tracking-tight">{cnf.name}</p>
                                                            <p className="text-[10px] font-bold text-gray-900 mt-0.5 tracking-wider uppercase opacity-80">{cnf.cnfId}</p>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-3">
                                                        <span className="bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-full px-2.5 py-0.5 text-xs font-black shrink-0">
                                                            {(cnf.totalBalance || 0).toLocaleString('en-IN')} Tk
                                                        </span>
                                                        <div className={`p-1.5 rounded-lg transition-colors ${isExpanded ? 'bg-blue-50 text-blue-600' : 'text-gray-400'}`}>
                                                            {isExpanded ? <ChevronUpIcon className="w-4 h-4" /> : <ChevronDownIcon className="w-4 h-4" />}
                                                        </div>
                                                    </div>
                                                </div>
                                                {isExpanded && (
                                                    <div className="px-4 pb-4 animate-in slide-in-from-top-2 duration-300">
                                                        <div className="space-y-2.5 pt-3 border-t border-gray-50 text-xs">
                                                            <div className="flex justify-between items-center"><span className="text-gray-400 font-bold uppercase tracking-widest text-[9px]">Contact Person</span><span className="text-gray-900 font-black">{cnf.contactPerson}</span></div>
                                                            <div className="flex justify-between items-center"><span className="text-gray-400 font-bold uppercase tracking-widest text-[9px]">Phone</span><span className="text-gray-900 font-black font-mono">{cnf.phone}</span></div>
                                                            <div className="flex justify-between items-center bg-gray-50/50 p-2 rounded-lg border border-gray-100">
                                                                <span className="text-gray-400 font-bold uppercase tracking-widest text-[9px]">Balance</span>
                                                                <span className="text-gray-900 font-black">{(cnf.totalBalance || 0).toLocaleString('en-IN')} Tk</span>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-2 mt-4 pt-4 border-t border-gray-100">
                                                            <button onClick={(e) => { e.stopPropagation(); setViewData(cnf); }} className="flex items-center justify-center gap-2 py-2.5 px-4 bg-gray-50 text-gray-700 rounded-xl text-xs font-black flex-1 hover:bg-gray-100 transition-all active:scale-95"><EyeIcon className="w-4 h-4" /> History</button>
                                                            {canManage && (
                                                                <button onClick={(e) => { e.stopPropagation(); handleEdit(cnf); }} className="flex items-center justify-center gap-2 py-2.5 px-4 bg-blue-50 text-blue-700 rounded-xl text-xs font-black flex-1 hover:bg-blue-100 transition-all active:scale-95"><EditIcon className="w-4 h-4" /> Edit</button>
                                                            )}
                                                            {canDelete && (
                                                                <button onClick={(e) => { e.stopPropagation(); handleDelete(cnf._id); }} className="p-2.5 bg-red-50 text-red-600 rounded-xl hover:bg-red-100 transition-all active:scale-95"><TrashIcon className="w-4 h-4" /></button>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </>
                        ) : <div className="cnf-empty"><p>{searchQuery ? 'No agents found matching your search.' : 'No agents found.'}</p></div>}
                    </div>
                );
            })()}

            {viewData && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 app-modal-overlay">
                    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => { setViewData(null); setShowAgentHistoryFormatModal(false); setShowPrintMenu(false); }}></div>
                    <div className="relative bg-white border border-gray-100 rounded-2xl shadow-2xl max-w-[96vw] xl:max-w-[1750px] w-full flex flex-col max-h-[90vh] animate-in zoom-in duration-200 z-10">
                        <div className="relative px-4 py-4 md:px-8 md:py-6 border-b border-gray-100 flex flex-col md:flex-row items-start md:items-center gap-3 md:gap-4 bg-white flex-shrink-0 z-10 rounded-t-2xl">
                            <div className="flex-1 text-left w-full flex items-center justify-between md:block">
                                <div className="min-w-0 pr-2">
                                    <h2 className="text-xl font-bold text-gray-900 truncate">{viewData.name}</h2>
                                    {viewData.cnfId && <p className="text-xs text-gray-500 mt-0.5">ID: {viewData.cnfId}</p>}
                                </div>
                                {/* Mobile Action Buttons: Filter, Print, Close */}
                                <div className="md:hidden flex items-center gap-2 shrink-0">
                                    <button
                                        ref={historyFilterButtonMobileRef}
                                        onClick={() => setShowHistoryFilterPanel(!showHistoryFilterPanel)}
                                        className={`w-9 h-9 flex items-center justify-center rounded-xl transition-all border ${showHistoryFilterPanel || Object.values(historyFilters).some(v => v !== '')
                                            ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30'
                                            : 'bg-white border-gray-200 text-gray-600 hover:border-blue-200 hover:bg-blue-50/30'
                                            }`}
                                        title="Filter History"
                                    >
                                        <FunnelIcon className={`w-4 h-4 ${showHistoryFilterPanel || Object.values(historyFilters).some(v => v !== '') ? 'text-white' : 'text-gray-400'}`} />
                                    </button>
                                    <div className="relative" ref={printMenuMobileRef}>
                                        <button
                                            onClick={() => setShowPrintMenu(!showPrintMenu)}
                                            className={`w-9 h-9 flex items-center justify-center rounded-xl transition-all border ${showPrintMenu
                                                ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30'
                                                : 'bg-white border-gray-200 text-gray-600 hover:border-blue-200 hover:bg-blue-50/30'
                                                }`}
                                            title="Print Report"
                                        >
                                            <PrinterIcon className={`w-4 h-4 ${showPrintMenu ? 'text-white' : 'text-gray-400'}`} />
                                        </button>

                                        {showPrintMenu && (
                                            <div className="absolute right-0 top-full mt-2 w-52 bg-white border border-gray-200 rounded-2xl shadow-[0_15px_35px_rgba(0,0,0,0.15)] z-[2020] p-1.5 animate-in fade-in zoom-in-95 duration-150">
                                                <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between">
                                                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Select Report Type</span>
                                                </div>
                                                <div className="space-y-1 mt-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowPrintMenu(false);
                                                            setShowAgentHistoryFormatModal(true);
                                                        }}
                                                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-blue-50/70 transition-colors group cursor-pointer"
                                                    >
                                                        <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                                                            <FileTextIcon className="w-3.5 h-3.5" />
                                                        </div>
                                                        <span className="text-sm font-semibold text-gray-800 group-hover:text-blue-600 transition-colors">
                                                            General Report
                                                        </span>
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowPrintMenu(false);
                                                            handlePrintLCWise();
                                                        }}
                                                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-indigo-50/70 transition-colors group cursor-pointer"
                                                    >
                                                        <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                                                            <BoxIcon className="w-3.5 h-3.5" />
                                                        </div>
                                                        <span className="text-sm font-semibold text-gray-800 group-hover:text-indigo-600 transition-colors">
                                                            LC Base Report
                                                        </span>
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    <button
                                        onClick={() => { setViewData(null); setShowAgentHistoryFormatModal(false); setShowPrintMenu(false); }}
                                        className="w-9 h-9 flex items-center justify-center rounded-xl transition-all border bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                                        title="Close"
                                    >
                                        <XIcon className="w-4 h-4 text-gray-400" />
                                    </button>
                                </div>
                            </div>
                            {/* Search bar */}
                            <div className="flex-1 flex flex-col items-center gap-3 w-full">
                                <div className="w-full md:max-w-sm relative">
                                    <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                                    <input
                                        type="text"
                                        placeholder={historyViewMode === 'earnings' ? "Search history..." : "Search payments..."}
                                        value={historySearchQuery}
                                        onChange={(e) => setHistorySearchQuery(e.target.value)}
                                        className="w-full pl-9 pr-4 py-2 text-sm bg-gray-50 border border-gray-200 rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all"
                                    />
                                </div>

                                {/* Desktop View Tabs */}
                                <div className="hidden md:flex items-center gap-2 max-w-full overflow-x-auto hide-scrollbar shrink-0 px-1 py-0.5">
                                    <button
                                        onClick={() => { setHistoryViewMode('earnings'); setExpandedHistoryIdx(null); }}
                                        className={`px-5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all whitespace-nowrap border cursor-pointer ${historyViewMode === 'earnings'
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                            : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                                            }`}
                                    >
                                        Earnings
                                    </button>
                                    <button
                                        onClick={() => { setHistoryViewMode('expense'); setExpandedHistoryIdx(null); }}
                                        className={`px-5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all whitespace-nowrap border cursor-pointer ${historyViewMode === 'expense'
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                            : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                                            }`}
                                    >
                                        LC Expense
                                    </button>
                                    <button
                                        onClick={() => { setHistoryViewMode('payments'); setExpandedHistoryIdx(null); }}
                                        className={`px-5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all whitespace-nowrap border cursor-pointer ${historyViewMode === 'payments'
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                            : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                                            }`}
                                    >
                                        Payment History
                                    </button>
                                    <button
                                        onClick={() => { setHistoryViewMode('all'); setExpandedHistoryIdx(null); }}
                                        className={`px-5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all whitespace-nowrap border cursor-pointer ${historyViewMode === 'all'
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                            : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                                            }`}
                                    >
                                        All
                                    </button>
                                </div>

                                {/* Mobile View Tabs: Circular Icons with Labels Below */}
                                <div className="md:hidden w-full pt-1">
                                    <div className="bg-white/95 backdrop-blur-md rounded-2xl p-2 sm:p-2.5 border border-gray-100 shadow-sm grid grid-cols-4 gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => { setHistoryViewMode('earnings'); setExpandedHistoryIdx(null); }}
                                            className="flex flex-col items-center justify-center gap-1.5 py-1 px-0.5 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                                        >
                                            <div
                                                className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                                                    historyViewMode === 'earnings'
                                                        ? 'bg-blue-600 text-white shadow-md shadow-blue-500/35 ring-4 ring-blue-50'
                                                        : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                                }`}
                                            >
                                                <TrendingUpIcon className="w-5 h-5" />
                                            </div>
                                            <span
                                                className={`text-[10px] sm:text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                                    historyViewMode === 'earnings' ? 'text-blue-600 font-extrabold' : 'text-slate-600'
                                                }`}
                                            >
                                                Earnings
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => { setHistoryViewMode('expense'); setExpandedHistoryIdx(null); }}
                                            className="flex flex-col items-center justify-center gap-1.5 py-1 px-0.5 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                                        >
                                            <div
                                                className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                                                    historyViewMode === 'expense'
                                                        ? 'bg-blue-600 text-white shadow-md shadow-blue-500/35 ring-4 ring-blue-50'
                                                        : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                                }`}
                                            >
                                                <ReceiptIcon className="w-5 h-5" />
                                            </div>
                                            <span
                                                className={`text-[10px] sm:text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                                    historyViewMode === 'expense' ? 'text-blue-600 font-extrabold' : 'text-slate-600'
                                                }`}
                                            >
                                                LC Expense
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => { setHistoryViewMode('payments'); setExpandedHistoryIdx(null); }}
                                            className="flex flex-col items-center justify-center gap-1.5 py-1 px-0.5 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                                        >
                                            <div
                                                className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                                                    historyViewMode === 'payments'
                                                        ? 'bg-blue-600 text-white shadow-md shadow-blue-500/35 ring-4 ring-blue-50'
                                                        : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                                }`}
                                            >
                                                <DollarSignIcon className="w-5 h-5" />
                                            </div>
                                            <span
                                                className={`text-[10px] sm:text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                                    historyViewMode === 'payments' ? 'text-blue-600 font-extrabold' : 'text-slate-600'
                                                }`}
                                            >
                                                Payments
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => { setHistoryViewMode('all'); setExpandedHistoryIdx(null); }}
                                            className="flex flex-col items-center justify-center gap-1.5 py-1 px-0.5 rounded-xl transition-all cursor-pointer select-none active:scale-95"
                                        >
                                            <div
                                                className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                                                    historyViewMode === 'all'
                                                        ? 'bg-blue-600 text-white shadow-md shadow-blue-500/35 ring-4 ring-blue-50'
                                                        : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                                                }`}
                                            >
                                                <BarChartIcon className="w-5 h-5" />
                                            </div>
                                            <span
                                                className={`text-[10px] sm:text-[11px] font-bold tracking-tight text-center transition-colors truncate max-w-full ${
                                                    historyViewMode === 'all' ? 'text-blue-600 font-extrabold' : 'text-slate-600'
                                                }`}
                                            >
                                                All
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                            {/* Desktop Actions Column */}
                            <div className="hidden md:flex flex-1 items-center justify-end gap-2">
                                <div className="relative">
                                    <button
                                        ref={historyFilterButtonRef}
                                        onClick={() => setShowHistoryFilterPanel(!showHistoryFilterPanel)}
                                        className={`w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-lg sm:rounded-xl transition-all border ${showHistoryFilterPanel || Object.values(historyFilters).some(v => v !== '')
                                            ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30'
                                            : 'bg-white border-gray-200 text-gray-600 hover:border-blue-200 hover:bg-blue-50/30'
                                            }`}
                                    >
                                        <FunnelIcon className={`w-4 h-4 sm:w-5 sm:h-5 ${showHistoryFilterPanel || Object.values(historyFilters).some(v => v !== '') ? 'text-white' : 'text-gray-400'}`} />
                                    </button>
                                </div>

                                <div className="relative" ref={printMenuDesktopRef}>
                                    <button
                                        onClick={() => setShowPrintMenu(!showPrintMenu)}
                                        className={`w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-lg sm:rounded-xl transition-all border ${showPrintMenu
                                            ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30'
                                            : 'bg-white border-gray-200 text-gray-600 hover:border-blue-200 hover:bg-blue-50/30'
                                            }`}
                                        title="Print Report"
                                    >
                                        <PrinterIcon className={`w-4 h-4 sm:w-5 sm:h-5 ${showPrintMenu ? 'text-white' : 'text-gray-400'}`} />
                                    </button>

                                    {showPrintMenu && (
                                        <div className="absolute right-0 top-full mt-2 w-52 bg-white border border-gray-200 rounded-2xl shadow-[0_15px_35px_rgba(0,0,0,0.15)] z-[2020] p-1.5 animate-in fade-in zoom-in-95 duration-150">
                                            <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between">
                                                <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Select Report Type</span>
                                            </div>
                                            <div className="space-y-1 mt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setShowPrintMenu(false);
                                                        setShowAgentHistoryFormatModal(true);
                                                    }}
                                                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-blue-50/70 transition-colors group cursor-pointer"
                                                >
                                                    <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                                                        <FileTextIcon className="w-3.5 h-3.5" />
                                                    </div>
                                                    <span className="text-sm font-semibold text-gray-800 group-hover:text-blue-600 transition-colors">
                                                        General Report
                                                    </span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setShowPrintMenu(false);
                                                        handlePrintLCWise();
                                                    }}
                                                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-indigo-50/70 transition-colors group cursor-pointer"
                                                >
                                                    <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                                                        <BoxIcon className="w-3.5 h-3.5" />
                                                    </div>
                                                    <span className="text-sm font-semibold text-gray-800 group-hover:text-indigo-600 transition-colors">
                                                        LC Base Report
                                                    </span>
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {isHistorySelectionMode && (
                                    <button onClick={() => setIsBulkEditModalOpen(true)} className="flex items-center gap-2 px-3 py-1.5 md:px-4 md:py-2 rounded-full border border-blue-600 bg-blue-600 text-white hover:bg-blue-700 hover:border-blue-700 transition-all shadow shadow-blue-500/30 text-sm font-medium whitespace-nowrap">
                                        Bulk Edit ({selectedHistoryIds.size})
                                    </button>
                                )}
                                <button
                                    onClick={() => { setViewData(null); setShowAgentHistoryFormatModal(false); setShowPrintMenu(false); }}
                                    className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-lg sm:rounded-xl transition-all border bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                                    title="Close"
                                >
                                    <XIcon className="w-4 h-4 sm:w-5 sm:h-5 text-gray-400" />
                                </button>
                            </div>

                            {/* History Filter Panel */}
                            {showHistoryFilterPanel && (
                                <>
                                    {/* Mobile Backdrop */}
                                    <div 
                                        className="fixed inset-0 bg-gray-900/40 backdrop-blur-sm z-[2005] md:hidden"
                                        onClick={() => setShowHistoryFilterPanel(false)}
                                    />
                                    <div 
                                        ref={historyFilterPanelRef} 
                                        className="fixed inset-x-4 top-24 md:absolute md:top-full md:left-auto md:right-8 md:mt-2 w-auto md:w-80 bg-white border border-gray-100 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.15)] z-[2010] p-4 flex flex-col animate-in fade-in zoom-in-95 duration-200"
                                    >
                                        <div className="flex items-center justify-between mb-4 pb-2 border-b border-gray-100">
                                            <h4 className="font-bold text-gray-900 text-sm">Advanced Filter</h4>
                                            <button
                                                onClick={() => {
                                                    setHistoryFilters({ startDate: '', endDate: '', lcNo: '', productName: '', port: '' });
                                                    setHistoryFilterSearchInputs({ lcNo: '', product: '', port: '' });
                                                    setHistoryFilterDropdownOpen({ lcNo: false, product: false, port: false });
                                                    setHighlightedHistoryFilterIndex(-1);
                                                }}
                                                className="text-[10px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-wider"
                                            >
                                                Reset
                                            </button>
                                        </div>

                                        <div className="space-y-4 text-left">
                                            <div className="space-y-2">
                                                <CustomDatePicker
                                                    label="From Date"
                                                    value={historyFilters.startDate}
                                                    onChange={(e) => setHistoryFilters(prev => ({ ...prev, startDate: e.target.value }))}
                                                    compact={true}
                                                />
                                                <CustomDatePicker
                                                    label="To Date"
                                                    value={historyFilters.endDate}
                                                    onChange={(e) => setHistoryFilters(prev => ({ ...prev, endDate: e.target.value }))}
                                                    compact={true}
                                                />
                                            </div>

                                            <div className="space-y-3 pt-2">
                                                {/* LC No Dropdown */}
                                                <div className="space-y-1.5 relative" ref={lcNoFilterRef}>
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider pl-1">LC NUMBER</label>
                                                    <div className="relative">
                                                        <input
                                                            type="text"
                                                            value={historyFilterSearchInputs.lcNo}
                                                            onChange={(e) => {
                                                                setHistoryFilterSearchInputs(prev => ({ ...prev, lcNo: e.target.value }));
                                                                setHistoryFilters(prev => ({ ...prev, lcNo: e.target.value }));
                                                                setHistoryFilterDropdownOpen(prev => ({ ...prev, lcNo: true, product: false, port: false }));
                                                                setHighlightedHistoryFilterIndex(-1);
                                                            }}
                                                            onFocus={() => {
                                                                setHistoryFilterDropdownOpen(prev => ({ ...prev, lcNo: true, product: false, port: false }));
                                                                setHighlightedHistoryFilterIndex(-1);
                                                            }}
                                                            onKeyDown={(e) => handleHistoryFilterKeyDown(e, 'lcNo', 'lcNo', 'lcNo')}
                                                            placeholder={historyFilters.lcNo || "Select LC No..."}
                                                            className="w-full px-4 py-2 bg-gray-50 border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all pr-8"
                                                        />
                                                        {historyFilters.lcNo && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setHistoryFilters(prev => ({ ...prev, lcNo: '' }));
                                                                    setHistoryFilterSearchInputs(prev => ({ ...prev, lcNo: '' }));
                                                                }}
                                                                className="absolute right-8 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-200/50 transition-colors"
                                                            >
                                                                <XIcon className="w-3 h-3" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                                                    </div>
                                                    {historyFilterDropdownOpen.lcNo && (() => {
                                                        const options = getUniqueHistoryOptions('lcNo');
                                                        const filtered = options.filter(opt => opt.toLowerCase().includes(historyFilterSearchInputs.lcNo.toLowerCase()));
                                                        return filtered.length > 0 ? (
                                                            <div className="absolute z-[2020] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1">
                                                                {filtered.map((opt, idx) => (
                                                                    <button
                                                                        key={opt}
                                                                        onClick={() => {
                                                                            setHistoryFilters(prev => ({ ...prev, lcNo: opt }));
                                                                            setHistoryFilterSearchInputs(prev => ({ ...prev, lcNo: '' }));
                                                                            setHistoryFilterDropdownOpen(prev => ({ ...prev, lcNo: false }));
                                                                            setHighlightedHistoryFilterIndex(-1);
                                                                        }}
                                                                        onMouseEnter={() => setHighlightedHistoryFilterIndex(idx)}
                                                                        className={`w-full px-4 py-1.5 text-left text-xs transition-colors ${highlightedHistoryFilterIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                    >
                                                                        {opt}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        ) : null;
                                                    })()}
                                                </div>

                                                {/* Product Dropdown */}
                                                <div className="space-y-1.5 relative" ref={productFilterSearchRef}>
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider pl-1">PRODUCT</label>
                                                    <div className="relative">
                                                        <input
                                                            type="text"
                                                            value={historyFilterSearchInputs.product}
                                                            onChange={(e) => {
                                                                setHistoryFilterSearchInputs(prev => ({ ...prev, product: e.target.value }));
                                                                setHistoryFilters(prev => ({ ...prev, productName: e.target.value }));
                                                                setHistoryFilterDropdownOpen(prev => ({ ...prev, product: true, lcNo: false, port: false }));
                                                                setHighlightedHistoryFilterIndex(-1);
                                                            }}
                                                            onFocus={() => {
                                                                setHistoryFilterDropdownOpen(prev => ({ ...prev, product: true, lcNo: false, port: false }));
                                                                setHighlightedHistoryFilterIndex(-1);
                                                            }}
                                                            onKeyDown={(e) => handleHistoryFilterKeyDown(e, 'product', 'product', 'productName')}
                                                            placeholder={historyFilters.productName || "Select Product..."}
                                                            className="w-full px-4 py-2 bg-gray-50 border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all pr-8"
                                                        />
                                                        {historyFilters.productName && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setHistoryFilters(prev => ({ ...prev, productName: '' }));
                                                                    setHistoryFilterSearchInputs(prev => ({ ...prev, product: '' }));
                                                                }}
                                                                className="absolute right-8 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-200/50 transition-colors"
                                                            >
                                                                <XIcon className="w-3 h-3" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                                                    </div>
                                                    {historyFilterDropdownOpen.product && (() => {
                                                        const options = getUniqueHistoryOptions('product');
                                                        const filtered = options.filter(opt => opt.toLowerCase().includes(historyFilterSearchInputs.product.toLowerCase()));
                                                        return filtered.length > 0 ? (
                                                            <div className="absolute z-[2020] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1">
                                                                {filtered.map((opt, idx) => (
                                                                    <button
                                                                        key={opt}
                                                                        onClick={() => {
                                                                            setHistoryFilters(prev => ({ ...prev, productName: opt }));
                                                                            setHistoryFilterSearchInputs(prev => ({ ...prev, product: '' }));
                                                                            setHistoryFilterDropdownOpen(prev => ({ ...prev, product: false }));
                                                                            setHighlightedHistoryFilterIndex(-1);
                                                                        }}
                                                                        onMouseEnter={() => setHighlightedHistoryFilterIndex(idx)}
                                                                        className={`w-full px-4 py-1.5 text-left text-xs transition-colors ${highlightedHistoryFilterIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                    >
                                                                        {opt}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        ) : null;
                                                    })()}
                                                </div>

                                                {/* Port Dropdown */}
                                                <div className="space-y-1.5 relative" ref={portFilterSearchRef}>
                                                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider pl-1">PORT</label>
                                                    <div className="relative">
                                                        <input
                                                            type="text"
                                                            value={historyFilterSearchInputs.port}
                                                            onChange={(e) => {
                                                                setHistoryFilterSearchInputs(prev => ({ ...prev, port: e.target.value }));
                                                                setHistoryFilters(prev => ({ ...prev, port: e.target.value }));
                                                                setHistoryFilterDropdownOpen(prev => ({ ...prev, port: true, lcNo: false, product: false }));
                                                                setHighlightedHistoryFilterIndex(-1);
                                                            }}
                                                            onFocus={() => {
                                                                setHistoryFilterDropdownOpen(prev => ({ ...prev, port: true, lcNo: false, product: false }));
                                                                setHighlightedHistoryFilterIndex(-1);
                                                            }}
                                                            onKeyDown={(e) => handleHistoryFilterKeyDown(e, 'port', 'port', 'port')}
                                                            placeholder={historyFilters.port || "Select Port..."}
                                                            className="w-full px-4 py-2 bg-gray-50 border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all pr-8"
                                                        />
                                                        {historyFilters.port && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setHistoryFilters(prev => ({ ...prev, port: '' }));
                                                                    setHistoryFilterSearchInputs(prev => ({ ...prev, port: '' }));
                                                                }}
                                                                className="absolute right-8 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-200/50 transition-colors"
                                                            >
                                                                <XIcon className="w-3 h-3" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                                                    </div>
                                                    {historyFilterDropdownOpen.port && (() => {
                                                        const options = getUniqueHistoryOptions('port');
                                                        const filtered = options.filter(opt => opt.toLowerCase().includes(historyFilterSearchInputs.port.toLowerCase()));
                                                        return filtered.length > 0 ? (
                                                            <div className="absolute z-[2020] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-40 overflow-y-auto py-1">
                                                                {filtered.map((opt, idx) => (
                                                                    <button
                                                                        key={opt}
                                                                        onClick={() => {
                                                                            setHistoryFilters(prev => ({ ...prev, port: opt }));
                                                                            setHistoryFilterSearchInputs(prev => ({ ...prev, port: '' }));
                                                                            setHistoryFilterDropdownOpen(prev => ({ ...prev, port: false }));
                                                                            setHighlightedHistoryFilterIndex(-1);
                                                                        }}
                                                                        onMouseEnter={() => setHighlightedHistoryFilterIndex(idx)}
                                                                        className={`w-full px-4 py-1.5 text-left text-xs transition-colors ${highlightedHistoryFilterIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                    >
                                                                        {opt}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        ) : null;
                                                    })()}
                                                </div>
                                            </div>

                                            <button onClick={() => setShowHistoryFilterPanel(false)} className="w-full py-2.5 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-gray-800 transition-all shadow-lg active:scale-[0.98]">
                                                APPLY FILTERS
                                            </button>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>
                        <div className="flex-1 overflow-auto p-4 md:p-8 pt-6 md:pt-8 hide-scrollbar min-h-0">
                            {historyLoading ? <div className="flex justify-center p-12"><div className="w-8 h-8 border-2 border-t-blue-600 rounded-full animate-spin"></div></div> : (
                                <div className="space-y-6">
                                    {(() => {
                                        const totalTrucks = filteredHistory.reduce((acc, row) => acc + (parseFloat(row.truck) || 0), 0);
                                        const totalBill = filteredHistory.reduce((acc, row) => acc + (parseFloat(row.totalCommission) || 0), 0) +
                                                          filteredExpenses.reduce((acc, exp) => acc + (parseFloat(exp.amount) || 0), 0);
                                        const totalPaid = filteredPayments.reduce((acc, p) => acc + (parseFloat(p.amount) || 0), 0);
                                        const totalDiscount = filteredPayments.reduce((acc, p) => acc + (parseFloat(p.discount) || 0), 0);
                                        const currentBalance = totalBill - (totalPaid + totalDiscount);

                                        return (
                                            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-4">
                                                {/* Total Truck Card */}
                                                <div className="bg-gradient-to-br from-blue-50 to-cyan-50 border border-blue-100/50 p-3 sm:p-5 rounded-2xl shadow-sm group hover:shadow-md transition-all duration-300 flex flex-col justify-between">
                                                    <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                                        <p className="text-[10px] sm:text-xs font-bold text-blue-600 uppercase tracking-wider leading-tight">Total Truck</p>
                                                        <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-blue-100 text-blue-600 shrink-0">
                                                            <TruckIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                                        </div>
                                                    </div>
                                                    <div className="flex items-baseline gap-1">
                                                        <h3 className="text-[13px] sm:text-base lg:text-xl font-black text-gray-900 tracking-tight leading-snug break-words">
                                                            {totalTrucks.toLocaleString('en-IN')}
                                                        </h3>
                                                        <span className="text-[9px] sm:text-[10px] font-bold text-gray-400">Units</span>
                                                    </div>
                                                </div>

                                                {/* Total Bill Card */}
                                                <div className="bg-gradient-to-br from-purple-50 to-indigo-50 border border-purple-100/50 p-3 sm:p-5 rounded-2xl shadow-sm group hover:shadow-md transition-all duration-300 flex flex-col justify-between">
                                                    <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                                        <p className="text-[10px] sm:text-xs font-bold text-purple-600 uppercase tracking-wider leading-tight">Total Bill</p>
                                                        <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-purple-100 text-purple-600 shrink-0">
                                                            <BarChartIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                                        </div>
                                                    </div>
                                                    <div className="flex items-baseline gap-1">
                                                        <h3 className="text-[13px] sm:text-base lg:text-xl font-black text-gray-900 tracking-tight leading-snug break-words">
                                                            {totalBill.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </h3>
                                                        <span className="text-[9px] sm:text-[10px] font-bold text-gray-400">TK</span>
                                                    </div>
                                                </div>

                                                {/* Total Paid Card */}
                                                <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-100/50 p-3 sm:p-5 rounded-2xl shadow-sm group hover:shadow-md transition-all duration-300 flex flex-col justify-between">
                                                    <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                                        <p className="text-[10px] sm:text-xs font-bold text-blue-600 uppercase tracking-wider leading-tight">Total Paid</p>
                                                        <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-blue-100 text-blue-600 shrink-0">
                                                            <DollarSignIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                                        </div>
                                                    </div>
                                                    <div className="flex items-baseline gap-1">
                                                        <h3 className="text-[13px] sm:text-base lg:text-xl font-black text-gray-900 tracking-tight leading-snug break-words">
                                                            {totalPaid.toLocaleString('en-IN')}
                                                        </h3>
                                                        <span className="text-[9px] sm:text-[10px] font-bold text-gray-400">TK</span>
                                                    </div>
                                                </div>

                                                {/* Total Discount Card */}
                                                <div className="bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-100/50 p-3 sm:p-5 rounded-2xl shadow-sm group hover:shadow-md transition-all duration-300 flex flex-col justify-between">
                                                    <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                                        <p className="text-[10px] sm:text-xs font-bold text-emerald-600 uppercase tracking-wider leading-tight">Total Discount</p>
                                                        <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-emerald-100 text-emerald-600 shrink-0">
                                                            <ReceiptIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                                        </div>
                                                    </div>
                                                    <div className="flex items-baseline gap-1">
                                                        <h3 className="text-[13px] sm:text-base lg:text-xl font-black text-gray-900 tracking-tight leading-snug break-words">
                                                            {totalDiscount.toLocaleString('en-IN')}
                                                        </h3>
                                                        <span className="text-[9px] sm:text-[10px] font-bold text-gray-400">TK</span>
                                                    </div>
                                                </div>

                                                {/* Balance Card - spans 2 cols on mobile */}
                                                <div className="col-span-2 md:col-span-1 lg:col-span-1 bg-gradient-to-br from-rose-50 to-red-50 border border-rose-100/50 p-3 sm:p-5 rounded-2xl shadow-sm group hover:shadow-md transition-all duration-300 flex flex-col justify-between">
                                                    <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                                                        <p className="text-[10px] sm:text-xs font-bold text-rose-600 uppercase tracking-wider leading-tight">Current Balance</p>
                                                        <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-rose-100 text-rose-600 shrink-0">
                                                            <TrendingUpIcon className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                                                        </div>
                                                    </div>
                                                    <div className="flex items-baseline gap-1">
                                                        <h3 className="text-[13px] sm:text-base lg:text-xl font-black text-rose-600 tracking-tight leading-snug break-words">
                                                            {currentBalance < 0
                                                                ? `-${Math.abs(currentBalance).toLocaleString('en-IN')}`
                                                                : currentBalance.toLocaleString('en-IN')}
                                                        </h3>
                                                        <span className="text-[9px] sm:text-[10px] font-bold text-gray-400">TK</span>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })()}


                                    {historyViewMode === 'earnings' ? (
                                        <>
                                            <div className="hidden md:block overflow-x-auto">
                                                <table className="cnf-table">
                                                    <thead>
                                                        <tr className="cnf-table-header-row">
                                                            {isHistorySelectionMode && <th className="cnf-table-checkbox-header"><input type="checkbox" checked={displayedHistory.filter(r => canUserEditRecord(r)).length > 0 && selectedHistoryIds.size === displayedHistory.filter(r => canUserEditRecord(r)).length} onChange={toggleSelectAllHistory} /></th>}
                                                            <th className="cnf-table-header">Date</th>
                                                            <th className="cnf-table-header whitespace-nowrap">LC No</th>
                                                            <th className="cnf-table-header">Importer</th>
                                                            <th className="cnf-table-header">Exporter</th>
                                                            <th className="cnf-table-header">Product</th>
                                                            <th className="cnf-table-header">Port</th>
                                                            <th className="cnf-table-header text-center">Truck</th>
                                                            <th className="cnf-table-header text-center whitespace-nowrap">BOE No</th>
                                                            <th className="cnf-table-header text-right">Bag</th>
                                                            <th className="cnf-table-header text-right">Qty</th>
                                                            <th className="cnf-table-header text-right">Commission</th>
                                                            <th className="cnf-table-header text-right">Total</th>
                                                            <th className="cnf-table-header text-center whitespace-nowrap">Source</th>
                                                            <th className="cnf-table-header text-center whitespace-nowrap">Status</th>
                                                            <th className="cnf-table-header text-center">Action</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="cnf-table-body">
                                                        {displayedHistory.map((row, idx) => (
                                                            <tr key={row._id || idx} className={`cnf-table-row cursor-pointer transition-colors ${selectedHistoryIds.has(row._id) ? 'bg-blue-50/50' : ''}`}
                                                                onMouseDown={() => startHistoryLongPress(row._id)}
                                                                onMouseUp={endHistoryLongPress}
                                                                onMouseLeave={endHistoryLongPress}
                                                                onTouchStart={(e) => startHistoryLongPress(row._id)}
                                                                onTouchEnd={endHistoryLongPress}
                                                                onClick={(e) => {
                                                                    if (isHistoryLongPressTriggered.current) {
                                                                        isHistoryLongPressTriggered.current = false;
                                                                        return;
                                                                    }
                                                                    if (isHistorySelectionMode) {
                                                                        toggleHistorySelection(row._id);
                                                                    }
                                                                }}>
                                                                {isHistorySelectionMode && (
                                                                    <td className="cnf-table-cell">
                                                                        {canUserEditRecord(row) ? (
                                                                            <input type="checkbox" checked={selectedHistoryIds.has(row._id)} readOnly />
                                                                        ) : null}
                                                                    </td>
                                                                )}
                                                                <td className="cnf-table-cell whitespace-nowrap">{formatDate(row.date)}</td>
                                                                <td className="cnf-table-cell font-bold whitespace-nowrap">{row.lcNo}</td>
                                                                <td className="cnf-table-cell truncate max-w-[200px]" title={row.importer || '-'}>{row.importer || '-'}</td>
                                                                <td className="cnf-table-cell truncate max-w-[200px]" title={row.exporter || '-'}>{row.exporter || '-'}</td>
                                                                <td className="cnf-table-cell font-medium">{row.product || '-'}</td>
                                                                <td className="cnf-table-cell">{row.port || '-'}</td>
                                                                <td className="cnf-table-cell text-center uppercase">{row.truck || '-'}</td>
                                                                <td className="cnf-table-cell text-center whitespace-nowrap font-medium">{renderBoeCell(row, idx, 'center')}</td>
                                                                <td className="cnf-table-cell text-right font-bold">{(!isNaN(parseFloat(row.bag))) ? Math.round(row.bag).toLocaleString('en-US') : '-'}</td>
                                                                <td className="cnf-table-cell text-right font-bold">{(!isNaN(parseFloat(row.qty))) ? Math.round(row.qty).toLocaleString('en-US') : '-'}</td>
                                                                <td className="cnf-table-cell text-right">{row.displayCommission !== undefined ? row.displayCommission : (row.uom === 'BOE' ? '-' : row.commission)}</td>
                                                                <td className="cnf-table-cell text-right font-black">{(row.totalCommission || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                                <td className="cnf-table-cell text-center">
                                                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest ${row.source === 'Sale' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'} border ${row.source === 'Sale' ? 'border-amber-200' : 'border-blue-200'}`}>
                                                                        {row.source || 'LC'}
                                                                    </span>
                                                                </td>
                                                                <td className="cnf-table-cell text-center">
                                                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                                                        row.paymentStatus === 'Paid'
                                                                            ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                                                                            : row.paymentStatus === 'Partial Paid'
                                                                                ? 'bg-amber-100 text-amber-700 border-amber-200'
                                                                                : 'bg-rose-100 text-rose-700 border-rose-200'
                                                                    }`}>
                                                                        {row.paymentStatus}
                                                                    </span>
                                                                </td>
                                                                <td className="cnf-table-cell text-center">
                                                                    {canUserEditRecord(row) ? (
                                                                        <button onClick={(e) => { e.stopPropagation(); handleEditHistory(row); }} data-action={`Edit C&F Commission (${viewData?.name || 'C&F'})`} title="Edit C&F Commission" aria-label="Edit C&F Commission" className="hover:bg-gray-100 p-1.5 rounded-md transition-colors">
                                                                            <EditIcon className="w-4 h-4 text-gray-400 hover:text-gray-900" />
                                                                        </button>
                                                                    ) : row.source === 'LC Bill' ? (
                                                                        <span className="text-[8px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter shadow-sm inline-block">LC Bill</span>
                                                                    ) : (
                                                                        row.source === 'Sale' ? (
                                                                            <span className="text-[8px] bg-amber-50 text-amber-500 px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter shadow-sm inline-block">Sale Edited</span>
                                                                        ) : (
                                                                            <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter shadow-sm inline-block">Edited</span>
                                                                        )
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                            <div className="block md:hidden space-y-3">
                                                {displayedHistory.length > 0 ? (
                                                    displayedHistory.map((row, idx) => {
                                                        const isExpanded = expandedHistoryIdx === idx;
                                                        const isSelected = selectedHistoryIds.has(row._id);
                                                        return (
                                                            <div
                                                                key={idx}
                                                                className={`bg-white rounded-xl border transition-all duration-300 overflow-hidden ${isSelected ? 'border-gray-900 shadow-md ring-1 ring-gray-900/10' : 'border-gray-100 shadow-sm hover:border-gray-200'} ${isExpanded ? 'border-gray-200' : ''}`}
                                                                onMouseDown={() => startHistoryLongPress(row._id)}
                                                                onMouseUp={endHistoryLongPress}
                                                                onMouseLeave={endHistoryLongPress}
                                                                onTouchStart={(e) => startHistoryLongPress(row._id)}
                                                                onTouchEnd={endHistoryLongPress}
                                                                onClick={(e) => {
                                                                    if (isHistoryLongPressTriggered.current) {
                                                                        isHistoryLongPressTriggered.current = false;
                                                                        return;
                                                                    }
                                                                    if (isHistorySelectionMode) {
                                                                        const isEditable = canUserEditRecord(row);
                                                                        if (isEditable) {
                                                                            toggleHistorySelection(row._id);
                                                                        }
                                                                    } else {
                                                                        setExpandedHistoryIdx(isExpanded ? null : idx);
                                                                    }
                                                                }}
                                                            >
                                                                <div
                                                                    className="flex justify-between items-start p-3.5 sm:p-4 cursor-pointer select-none active:bg-gray-50/50 transition-colors gap-3"
                                                                >
                                                                    {/* Left Side: Checkbox (if selection mode), Date, Importer, Full LC No, Product */}
                                                                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                                                        {isHistorySelectionMode && canUserEditRecord(row) && (
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={isSelected}
                                                                                readOnly
                                                                                className="w-5 h-5 accent-gray-900 shrink-0 mt-0.5 cursor-pointer"
                                                                                onClick={(e) => e.stopPropagation()}
                                                                            />
                                                                        )}
                                                                        <div className="space-y-0.5 min-w-0 flex-1 text-left">
                                                                            {/* Line 1: Date */}
                                                                            <div className="text-[11px] font-semibold text-gray-400">
                                                                                {formatDate(row.date)}
                                                                            </div>
                                                                            {/* Line 2: Importer */}
                                                                            {row.importer && (
                                                                                <div className="text-xs font-bold text-gray-800 truncate" title={row.importer}>
                                                                                    {row.importer}
                                                                                </div>
                                                                            )}
                                                                            {/* Line 3: Full LC No */}
                                                                            <div className="text-sm font-black text-gray-900 font-mono tracking-tight truncate leading-tight" title={row.lcNo || '—'}>
                                                                                {row.lcNo || '—'}
                                                                            </div>
                                                                            {/* Line 4: Product */}
                                                                            <div className="text-xs font-semibold text-gray-600 truncate leading-tight" title={row.product || '—'}>
                                                                                {row.product || '—'}
                                                                            </div>
                                                                        </div>
                                                                    </div>

                                                                    {/* Right Side: Badges, Total Commission Amount, Truck Count */}
                                                                    <div className="text-right flex flex-col items-end shrink-0 space-y-1">
                                                                        <div className="flex items-center gap-1.5 justify-end flex-wrap">
                                                                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                                                                row.source === 'Sale'
                                                                                    ? 'bg-amber-100 text-amber-700 border border-amber-200'
                                                                                    : 'bg-blue-100 text-blue-700 border border-blue-200'
                                                                            }`}>
                                                                                {row.source || 'LC'}
                                                                            </span>
                                                                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                                                                                row.paymentStatus === 'Paid'
                                                                                    ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                                                                                    : row.paymentStatus === 'Partial Paid'
                                                                                        ? 'bg-amber-100 text-amber-700 border-amber-200'
                                                                                        : 'bg-rose-100 text-rose-700 border-rose-200'
                                                                            }`}>
                                                                                {row.paymentStatus}
                                                                            </span>
                                                                            {row.source === 'Sale' ? (
                                                                                (row.cnfType === 'Indian' ? row.indCommissionEdited : row.bdCommissionEdited) && (
                                                                                    <span className="text-[8px] bg-amber-50 text-amber-500 px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter shrink-0">Sale Edited</span>
                                                                                )
                                                                            ) : (
                                                                                (row.indCnFEdited || row.bdCnFEdited || row.indCnFBulkEdited || row.bdCnFBulkEdited) && (
                                                                                    <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0.5 rounded-md font-black uppercase tracking-tighter shrink-0">Edited</span>
                                                                                )
                                                                            )}
                                                                        </div>
                                                                        <div className="text-sm sm:text-base font-black text-gray-900 font-mono leading-tight">
                                                                            {(row.totalCommission || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                        </div>
                                                                        {row.truck && (
                                                                            <div className="text-[11px] text-gray-400 font-medium leading-tight">
                                                                                {row.truck} {row.truck === '1' || row.truck === 1 ? 'Truck' : 'Trucks'}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {isExpanded && (
                                                                    <div className="px-4 pb-4 animate-in slide-in-from-top-2 duration-200">
                                                                        <div className="space-y-2.5 pt-3 border-t border-gray-100 text-xs sm:text-sm">
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Port</span>
                                                                                <span className="font-semibold text-gray-800">{row.port || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-start justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Importer</span>
                                                                                <span className="font-semibold text-gray-800 text-right truncate max-w-[200px]" title={row.importer || '—'}>{row.importer || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-start justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Exporter</span>
                                                                                <span className="font-semibold text-gray-800 text-right truncate max-w-[200px]" title={row.exporter || '—'}>{row.exporter || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Truck No</span>
                                                                                <span className="font-semibold text-gray-800">{row.truck || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-start justify-between gap-3">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">BOE No</span>
                                                                                <div className="font-semibold text-gray-800 text-right">{renderBoeCell(row, idx, 'right')}</div>
                                                                            </div>
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Bag / Qty</span>
                                                                                <span className="font-bold text-gray-900">
                                                                                    {row.bag && !isNaN(parseFloat(row.bag)) ? Math.round(parseFloat(row.bag)).toLocaleString('en-US') : '0'} / {row.qty && !isNaN(parseFloat(row.qty)) ? Math.round(parseFloat(row.qty)).toLocaleString('en-US') : '0'}
                                                                                </span>
                                                                            </div>
                                                                             <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Commission ({row.uom || viewData?.uom || 'QTY'})</span>
                                                                                <span className="font-semibold text-gray-900 font-mono">{(row.displayCommission === '-' || row.uom === 'BOE') ? '—' : `${(row.commission || 0).toLocaleString('en-IN')} Tk`}</span>
                                                                            </div>
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Total Commission</span>
                                                                                <span className="font-black text-blue-600 font-mono text-sm">{(row.totalCommission || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk</span>
                                                                            </div>
                                                                        </div>
                                                                        <div className="mt-4 pt-3 border-t border-gray-100 flex gap-2">
                                                                            {canUserEditRecord(row) ? (
                                                                                <button
                                                                                    onClick={(e) => { e.stopPropagation(); handleEditHistory(row); }}
                                                                                    className="flex items-center justify-center gap-2 py-2.5 bg-gray-900 hover:bg-gray-800 text-white rounded-xl text-xs font-black flex-1 active:scale-95 shadow-md transition-all cursor-pointer"
                                                                                >
                                                                                    <EditIcon className="w-4 h-4" /> Edit Record
                                                                                </button>
                                                                            ) : row.source === 'LC Bill' ? (
                                                                                <div className="flex items-center justify-center gap-2 py-2.5 bg-gray-100 text-gray-500 rounded-xl text-[10px] font-black flex-1 uppercase tracking-widest">
                                                                                    Managed in LC Bill
                                                                                </div>
                                                                            ) : (
                                                                                <div className="flex items-center justify-center gap-2 py-2.5 bg-blue-50 text-blue-500 rounded-xl text-[10px] font-black flex-1 uppercase tracking-widest">
                                                                                    <LockIcon className="w-4 h-4" /> {row.source === 'Sale' ? 'Sale Edited & Locked' : 'Edited & Locked'}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })
                                                ) : (
                                                    <div className="text-center py-12 text-gray-400"><BoxIcon className="w-8 h-8 mb-2 mx-auto opacity-20" /><p className="text-sm">No history results found</p></div>
                                                )}
                                            </div>
                                        </>
                                    ) : historyViewMode === 'expense' ? (
                                        <>
                                            <div className="hidden md:block overflow-x-auto">
                                                <table className="cnf-table">
                                                    <thead>
                                                        <tr className="cnf-table-header-row">
                                                            <th className="cnf-table-header">Billing Date</th>
                                                            <th className="cnf-table-header whitespace-nowrap">LC No</th>
                                                            <th className="cnf-table-header">Importer</th>
                                                            <th className="cnf-table-header">Product</th>
                                                            <th className="cnf-table-header">Port</th>
                                                            <th className="cnf-table-header text-right">Amount</th>
                                                            <th className="cnf-table-header text-center whitespace-nowrap">Status</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="cnf-table-body">
                                                        {filteredExpenses.map((row, idx) => (
                                                            <tr key={idx} className="cnf-table-row transition-colors">
                                                                <td className="cnf-table-cell whitespace-nowrap">{formatDate(row.date)}</td>
                                                                <td className="cnf-table-cell font-bold whitespace-nowrap text-blue-600">{row.lcNo}</td>
                                                                <td className="cnf-table-cell truncate max-w-[150px]">{row.importer}</td>
                                                                <td className="cnf-table-cell">{row.product}</td>
                                                                <td className="cnf-table-cell">{row.port}</td>
                                                                <td className="cnf-table-cell text-right font-black text-rose-600">
                                                                    {parseFloat(row.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </td>
                                                                <td className="cnf-table-cell text-center">
                                                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                                                                        row.paymentStatus === 'Paid'
                                                                            ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                                                                            : row.paymentStatus === 'Partial Paid'
                                                                                ? 'bg-amber-100 text-amber-700 border-amber-200'
                                                                                : 'bg-rose-100 text-rose-700 border-rose-200'
                                                                    }`}>
                                                                        {row.paymentStatus}
                                                                    </span>
                                                                </td>
                                                            </tr>
                                                        ))}
                                                        {filteredExpenses.length === 0 && (
                                                            <tr>
                                                                <td colSpan="7" className="py-12 text-center text-gray-400">
                                                                    <div className="flex flex-col items-center justify-center">
                                                                        <DollarSignIcon className="w-12 h-12 mb-3 text-gray-200" />
                                                                        <p>No expense records found</p>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                            <div className="block md:hidden space-y-3">
                                                {filteredExpenses.length > 0 ? (
                                                    filteredExpenses.map((row, idx) => {
                                                        const isExpanded = expandedExpenseIdx === idx;
                                                        return (
                                                            <div key={idx} className="bg-white rounded-xl border border-gray-100 shadow-sm transition-all overflow-hidden">
                                                                <div
                                                                    className="flex justify-between items-start p-3.5 sm:p-4 cursor-pointer select-none active:bg-gray-50/50 transition-colors gap-3"
                                                                    onClick={() => setExpandedExpenseIdx(isExpanded ? null : idx)}
                                                                >
                                                                    <div className="space-y-0.5 min-w-0 flex-1 text-left">
                                                                        {/* Line 1: Date */}
                                                                        <div className="text-[11px] font-semibold text-gray-400">
                                                                            {formatDate(row.date)}
                                                                        </div>
                                                                        {/* Line 2: Importer */}
                                                                        {row.importer && (
                                                                            <div className="text-xs font-bold text-gray-800 truncate" title={row.importer}>
                                                                                {row.importer}
                                                                            </div>
                                                                        )}
                                                                        {/* Line 3: Full LC No */}
                                                                        <div className="text-sm font-black text-gray-900 font-mono tracking-tight truncate leading-tight" title={row.lcNo || '—'}>
                                                                            {row.lcNo || '—'}
                                                                        </div>
                                                                        {/* Line 4: Product */}
                                                                        <div className="text-xs font-semibold text-gray-600 truncate leading-tight" title={row.product || 'Expense'}>
                                                                            {row.product || 'Expense'}
                                                                        </div>
                                                                    </div>
                                                                    <div className="text-right flex flex-col items-end shrink-0 space-y-1">
                                                                        <div className="flex items-center gap-1.5 justify-end flex-wrap">
                                                                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-rose-100 text-rose-700 border border-rose-200">
                                                                                Expense
                                                                            </span>
                                                                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                                                                                row.paymentStatus === 'Paid'
                                                                                    ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                                                                                    : row.paymentStatus === 'Partial Paid'
                                                                                        ? 'bg-amber-100 text-amber-700 border-amber-200'
                                                                                        : 'bg-rose-100 text-rose-700 border-rose-200'
                                                                            }`}>
                                                                                {row.paymentStatus}
                                                                            </span>
                                                                        </div>
                                                                        <div className="text-sm sm:text-base font-black text-rose-600 font-mono leading-tight">
                                                                            {parseFloat(row.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                                {isExpanded && (
                                                                    <div className="px-4 pb-4 animate-in slide-in-from-top-2 duration-200">
                                                                        <div className="space-y-2.5 pt-3 border-t border-gray-100 text-xs sm:text-sm">
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Product</span>
                                                                                <span className="font-semibold text-gray-800">{row.product || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Port</span>
                                                                                <span className="font-semibold text-gray-800">{row.port || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-start justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Importer</span>
                                                                                <span className="font-semibold text-gray-800 text-right truncate max-w-[200px]" title={row.importer || '—'}>{row.importer || '—'}</span>
                                                                            </div>
                                                                            <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Amount</span>
                                                                                <span className="font-black text-rose-600 font-mono text-sm">
                                                                                    {parseFloat(row.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                                </span>
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })
                                                ) : (
                                                    <div className="text-center py-12 text-gray-400">
                                                        <DollarSignIcon className="w-8 h-8 mb-2 mx-auto opacity-20" />
                                                        <p className="text-sm">No expense records found</p>
                                                    </div>
                                                )}
                                            </div>
                                        </>
                                    ) : historyViewMode === 'payments' ? (
                                        <>
                                            <div className="hidden md:block overflow-x-auto">
                                                <table className="cnf-table">
                                                    <thead>
                                                        <tr className="cnf-table-header-row">
                                                            <th className="cnf-table-header">Date</th>
                                                            <th className="cnf-table-header">Method</th>
                                                            <th className="cnf-table-header">Reference / Bank</th>
                                                            <th className="cnf-table-header text-right">Amount</th>
                                                            <th className="cnf-table-header text-right">Discount</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="cnf-table-body">
                                                        {filteredPayments.length > 0 ? (
                                                            filteredPayments.map((p, idx) => (
                                                                <tr key={idx} className="cnf-table-row">
                                                                    <td className="cnf-table-cell">{formatDate(p.date)}</td>
                                                                    <td className="cnf-table-cell font-bold">{p.method}</td>
                                                                    <td className="cnf-table-cell truncate max-w-[400px]" title={p.bankName || p.reference || '-'}>{p.bankName || p.reference || '-'}</td>
                                                                    <td className="cnf-table-cell text-right font-black">{(p.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk</td>
                                                                    <td className="cnf-table-cell text-right font-bold text-emerald-600">
                                                                        {p.discount > 0 ? `${(p.discount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk` : '-'}
                                                                    </td>
                                                                </tr>
                                                            ))
                                                        ) : (
                                                            <tr><td colSpan="5" className="text-center py-12 text-gray-400"><DollarSignIcon className="w-8 h-8 mb-2 mx-auto opacity-20" /><p className="text-sm">No payment records found</p></td></tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                            <div className="block md:hidden space-y-3">
                                                {filteredPayments.length > 0 ? (
                                                    filteredPayments.map((p, idx) => {
                                                        const hasBank = p.bankName && p.bankName !== '-';
                                                        const hasRef = p.reference && p.reference !== '-';
                                                        const title = hasBank ? p.bankName : (hasRef ? p.reference : `${p.method || 'Cash'} Payment`);
                                                        const subtitle = hasBank && hasRef ? `Ref: ${p.reference}` : null;
                                                        return (
                                                            <div key={idx} className="bg-white rounded-xl border border-gray-100 shadow-sm transition-all overflow-hidden p-3.5 sm:p-4">
                                                                <div className="flex justify-between items-start gap-3">
                                                                    {/* Left Side: Date, Bank / Reference */}
                                                                    <div className="space-y-0.5 min-w-0 flex-1 text-left">
                                                                        <div className="text-[11px] font-semibold text-gray-400">
                                                                            {formatDate(p.date)}
                                                                        </div>
                                                                        <div className="text-sm font-black text-gray-900 tracking-tight truncate leading-tight" title={title}>
                                                                            {title}
                                                                        </div>
                                                                        {subtitle && (
                                                                            <div className="text-xs font-semibold text-gray-500 truncate leading-tight" title={subtitle}>
                                                                                {subtitle}
                                                                            </div>
                                                                        )}
                                                                    </div>

                                                                    {/* Right Side: Method Badge, Paid Amount, Discount */}
                                                                    <div className="text-right flex flex-col items-end shrink-0 space-y-1">
                                                                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-blue-100 text-blue-700 border border-blue-200">
                                                                            {p.method || 'Payment'}
                                                                        </span>
                                                                        <div className="text-sm sm:text-base font-black text-gray-900 font-mono leading-tight">
                                                                            {(p.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                        </div>
                                                                        {p.discount > 0 && (
                                                                            <div className="text-[11px] font-bold text-emerald-600 leading-tight">
                                                                                Discount: {(p.discount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })
                                                ) : (
                                                    <div className="text-center py-12 text-gray-400"><DollarSignIcon className="w-8 h-8 mb-2 mx-auto opacity-20" /><p className="text-sm">No payment history found</p></div>
                                                )}
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="hidden md:block overflow-x-auto">
                                                {isBdCnf ? (
                                                    <table className="cnf-table">
                                                        <thead>
                                                            <tr className="cnf-table-header-row bg-gray-50">
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Date</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Ref / LC No</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Particulars</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Port</th>
                                                                <th className="cnf-table-header py-3 px-4 text-center font-bold uppercase tracking-widest text-[9px]">Truck</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">Qty</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px] text-purple-700">Bill / Credit (+)</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px] text-rose-700">Paid / Debit (-)</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px] text-emerald-700">Discount</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">Balance</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="cnf-table-body">
                                                            {filteredAll.map((row, idx) => {
                                                                const isPayment = row.type === 'payment';
                                                                const hasRef = row.reference && row.reference !== '-';
                                                                const paymentTitle = row.bankName
                                                                    ? `${row.method || 'Payment'} (${row.bankName}${row.branch ? ` - ${row.branch}` : ''})`
                                                                    : `${row.method || 'Cash'} Payment`;
                                                                return (
                                                                    <tr key={idx} className={`cnf-table-row transition-colors ${isPayment ? 'bg-rose-50/15 hover:bg-rose-50/30' : 'hover:bg-gray-50/50'}`}>
                                                                        <td className="cnf-table-cell py-3 px-4 whitespace-nowrap text-[11px] font-medium text-gray-500">{formatDate(row.date)}</td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-[11px] font-bold whitespace-nowrap">
                                                                            {isPayment ? (
                                                                                <span className="text-gray-700 font-mono">{hasRef ? row.reference : '-'}</span>
                                                                            ) : (
                                                                                <span className="text-blue-600 font-mono">{row.lcNo || '-'}</span>
                                                                            )}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-[11px] max-w-[260px]">
                                                                            {isPayment ? (
                                                                                <div className="space-y-0.5">
                                                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                                                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[8.5px] font-black uppercase tracking-wider">Payment</span>
                                                                                        <span className="font-bold text-gray-800 truncate" title={paymentTitle}>{paymentTitle}</span>
                                                                                    </div>
                                                                                    {(row.accountNo || row.remarks) && (
                                                                                        <div className="text-[10px] text-gray-500 truncate" title={row.remarks || row.accountNo}>
                                                                                            {[row.accountNo ? `A/C: ${row.accountNo}` : null, row.remarks].filter(Boolean).join(' • ')}
                                                                                        </div>
                                                                                    )}
                                                                                </div>
                                                                            ) : (
                                                                                <div className="space-y-0.5">
                                                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                                                        <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-black uppercase tracking-wider ${
                                                                                            row.type === 'expense'
                                                                                                ? 'bg-rose-100 text-rose-700'
                                                                                                : row.source === 'Sale'
                                                                                                    ? 'bg-amber-100 text-amber-700'
                                                                                                    : 'bg-blue-100 text-blue-700'
                                                                                        }`}>
                                                                                            {row.source || (row.type === 'expense' ? 'LC Bill' : 'LC')}
                                                                                        </span>
                                                                                        <span className="font-bold text-gray-900 truncate" title={row.product || '-'}>{row.product || '-'}</span>
                                                                                        {row.paymentStatus && (
                                                                                            <span className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider ${
                                                                                                row.paymentStatus === 'Paid'
                                                                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                                                                    : row.paymentStatus === 'Partial Paid'
                                                                                                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                                                                                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                                                                                            }`}>
                                                                                                {row.paymentStatus}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                    {row.importer && row.importer !== '-' && (
                                                                                        <div className="text-[10px] text-gray-500 truncate" title={row.importer}>
                                                                                            {row.importer}
                                                                                        </div>
                                                                                    )}
                                                                                </div>
                                                                            )}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-[11px] font-medium text-gray-600">{!isPayment ? (row.port || '-') : '-'}</td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-center text-[11px] font-medium text-gray-600 whitespace-nowrap">
                                                                            {!isPayment ? (row.truck && row.truck !== '-' ? row.truck : (row.truckCount && row.truckCount !== '-' ? row.truckCount : '-')) : '-'}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-medium text-gray-600 whitespace-nowrap">
                                                                            {!isPayment && parseFloat(row.qty) > 0 ? `${parseFloat(row.qty).toLocaleString('en-US')} kg` : '-'}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-black text-purple-700 whitespace-nowrap">
                                                                            {row.billingAmount > 0 ? row.billingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-black text-rose-600 whitespace-nowrap">
                                                                            {row.amount > 0 ? row.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-bold text-emerald-600 whitespace-nowrap">
                                                                            {row.discount > 0 ? row.discount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}
                                                                        </td>
                                                                        <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-black text-gray-900 bg-gray-50/40 whitespace-nowrap">
                                                                            {row.runningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            })}
                                                            {filteredAll.length === 0 && (
                                                                <tr>
                                                                    <td colSpan="10" className="py-20 text-center text-gray-400">
                                                                        <div className="flex flex-col items-center justify-center gap-3">
                                                                            <BoxIcon className="w-12 h-12 opacity-20" />
                                                                            <p className="text-sm font-medium uppercase tracking-widest opacity-50">No ledger entries found</p>
                                                                        </div>
                                                                    </td>
                                                                </tr>
                                                            )}
                                                        </tbody>
                                                        {filteredAll.length > 0 && (
                                                            <tfoot className="bg-gray-50/70 border-t border-gray-200 font-bold">
                                                                <tr>
                                                                    <td colSpan="4" className="py-3 px-4 text-right text-[10px] font-black uppercase tracking-widest text-gray-500">Total</td>
                                                                    <td className="py-3 px-4 text-center text-[11px] font-black text-gray-800">
                                                                        {filteredAll.reduce((sum, r) => sum + (parseFloat(r.truck) || parseFloat(r.truckCount) || 0), 0).toLocaleString('en-US')}
                                                                    </td>
                                                                    <td className="py-3 px-4 text-right text-[11px] font-black text-gray-800 whitespace-nowrap">
                                                                        {(() => {
                                                                            const totalQ = filteredAll.reduce((sum, r) => sum + (parseFloat(r.qty) || 0), 0);
                                                                            return totalQ > 0 ? `${totalQ.toLocaleString('en-US')} kg` : '-';
                                                                        })()}
                                                                    </td>
                                                                    <td className="py-3 px-4 text-right text-[11px] font-black text-purple-700 whitespace-nowrap">
                                                                        {filteredAll.reduce((sum, r) => sum + (parseFloat(r.billingAmount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                                    </td>
                                                                    <td className="py-3 px-4 text-right text-[11px] font-black text-rose-600 whitespace-nowrap">
                                                                        {filteredAll.reduce((sum, r) => sum + (parseFloat(r.amount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                                    </td>
                                                                    <td className="py-3 px-4 text-right text-[11px] font-black text-emerald-600 whitespace-nowrap">
                                                                        {filteredAll.reduce((sum, r) => sum + (parseFloat(r.discount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                                    </td>
                                                                    <td className="py-3 px-4 text-right text-[11px] font-black text-gray-900 whitespace-nowrap">
                                                                        {filteredAll[filteredAll.length - 1].runningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                                    </td>
                                                                </tr>
                                                            </tfoot>
                                                        )}
                                                    </table>
                                                ) : (
                                                    <table className="cnf-table">
                                                        <thead>
                                                            <tr className="cnf-table-header-row bg-gray-50">
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Date</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">LC No</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Importer</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Product</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Port</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">QTY</th>
                                                                <th className="cnf-table-header py-3 px-4 text-center font-bold uppercase tracking-widest text-[9px]">Truck</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">Billing Amount</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Payment Method</th>
                                                                <th className="cnf-table-header py-3 px-4 text-left font-bold uppercase tracking-widest text-[9px]">Reference / Bank</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">Amount</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">Discount</th>
                                                                <th className="cnf-table-header py-3 px-4 text-right font-bold uppercase tracking-widest text-[9px]">Balance</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="cnf-table-body">
                                                            {filteredAll.map((row, idx) => (
                                                                <tr key={idx} className="cnf-table-row hover:bg-gray-50/50 transition-colors">
                                                                    <td className="cnf-table-cell py-3 px-4 whitespace-nowrap text-[11px] font-medium text-gray-500">{formatDate(row.date)}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-[11px] font-bold text-blue-600">{row.lcNo}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-[11px] font-medium text-gray-700 truncate max-w-[120px]">{row.importer}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-[11px] font-medium text-gray-700 truncate max-w-[120px]">{row.product}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-[11px] font-medium text-gray-600">{row.port || '-'}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-medium text-gray-600 whitespace-nowrap">
                                                                        {parseFloat(row.qty) > 0 ? `${parseFloat(row.qty).toLocaleString('en-US')} kg` : '-'}
                                                                    </td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-center text-[11px] font-medium text-gray-600 whitespace-nowrap">
                                                                        {row.truck && row.truck !== '-' ? row.truck : (row.truckCount && row.truckCount !== '-' ? row.truckCount : '-')}
                                                                    </td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-bold text-gray-900">
                                                                        {row.billingAmount > 0 ? row.billingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}
                                                                    </td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-[11px] font-medium text-gray-600 uppercase tracking-wider">{row.method}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-[11px] font-medium text-gray-600 truncate max-w-[150px]">{row.bankName || row.reference || '-'}</td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-black text-rose-600">
                                                                        {row.amount > 0 ? row.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}
                                                                    </td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-bold text-emerald-600">
                                                                        {row.discount > 0 ? row.discount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}
                                                                    </td>
                                                                    <td className="cnf-table-cell py-3 px-4 text-right text-[11px] font-black text-gray-900 bg-gray-50/30">
                                                                        {row.runningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                            {filteredAll.length === 0 && (
                                                                <tr>
                                                                    <td colSpan="13" className="py-20 text-center text-gray-400">
                                                                        <div className="flex flex-col items-center justify-center gap-3">
                                                                            <BoxIcon className="w-12 h-12 opacity-20" />
                                                                            <p className="text-sm font-medium uppercase tracking-widest opacity-50">No ledger entries found</p>
                                                                        </div>
                                                                    </td>
                                                                </tr>
                                                            )}
                                                        </tbody>
                                                    </table>
                                                )}
                                            </div>
                                            <div className="block md:hidden space-y-3">
                                                {filteredAll.length > 0 ? (
                                                    filteredAll.map((row, idx) => (
                                                        <div key={idx} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 space-y-2.5">
                                                            <div className="flex justify-between items-center pb-2 border-b border-gray-100">
                                                                <span className="text-[11px] font-semibold text-gray-400">{formatDate(row.date)}</span>
                                                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                                                    row.type === 'earning'
                                                                        ? 'bg-purple-100 text-purple-700 border border-purple-200'
                                                                        : row.type === 'expense'
                                                                        ? 'bg-rose-100 text-rose-700 border border-rose-200'
                                                                        : 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                                                                }`}>
                                                                    {row.type === 'earning' ? 'Earning' : row.type === 'expense' ? 'Expense' : 'Payment'}
                                                                </span>
                                                            </div>
                                                            <div className="space-y-2 text-xs sm:text-sm">
                                                                {row.type !== 'payment' ? (
                                                                    <>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">LC No:</span>
                                                                            <span className="font-bold text-gray-900 font-mono text-xs">{row.lcNo || '—'}</span>
                                                                        </div>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Product:</span>
                                                                            <span className="font-semibold text-gray-800 text-right truncate max-w-[200px]" title={row.product || '—'}>{row.product || '—'}</span>
                                                                        </div>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Importer:</span>
                                                                            <span className="font-semibold text-gray-800 text-right truncate max-w-[200px]" title={row.importer || '—'}>{row.importer || '—'}</span>
                                                                        </div>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Port:</span>
                                                                            <span className="font-semibold text-gray-800">{row.port || '—'}</span>
                                                                        </div>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Quantity:</span>
                                                                            <span className="font-semibold text-gray-800">
                                                                                {parseFloat(row.qty) > 0 ? `${parseFloat(row.qty).toLocaleString('en-US')} kg` : '—'}
                                                                            </span>
                                                                        </div>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Truck:</span>
                                                                            <span className="font-semibold text-gray-800">
                                                                                {row.truck && row.truck !== '-' ? row.truck : (row.truckCount && row.truckCount !== '-' ? row.truckCount : '—')}
                                                                            </span>
                                                                        </div>
                                                                        <div className="flex items-center justify-between pt-1.5 border-t border-gray-100">
                                                                            <span className="text-gray-500 font-bold uppercase tracking-wider text-[11px] shrink-0">Billing Amount:</span>
                                                                            <span className="text-sm font-black text-gray-900 font-mono">
                                                                                +{row.billingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Method:</span>
                                                                            <span className="font-bold text-gray-800">{row.method || '—'}</span>
                                                                        </div>
                                                                        {(row.bankName || row.reference) && (
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px] shrink-0">Ref / Bank:</span>
                                                                                <span className="font-semibold text-gray-800 text-right truncate max-w-[200px]" title={row.bankName || row.reference}>
                                                                                    {row.bankName || row.reference}
                                                                                </span>
                                                                            </div>
                                                                        )}
                                                                        {row.discount > 0 && (
                                                                            <div className="flex items-center justify-between">
                                                                                <span className="text-emerald-600 font-bold uppercase tracking-wider text-[11px] shrink-0">Discount:</span>
                                                                                <span className="font-black text-emerald-600 font-mono">
                                                                                    {(row.discount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                                </span>
                                                                            </div>
                                                                        )}
                                                                        <div className="flex items-center justify-between pt-1.5 border-t border-gray-100">
                                                                            <span className="text-rose-600 font-bold uppercase tracking-wider text-[11px] shrink-0">Payment Amount:</span>
                                                                            <span className="text-sm font-black text-rose-600 font-mono">
                                                                                -{row.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                )}
                                                                <div className="flex items-center justify-between bg-gray-50 p-2.5 rounded-lg border border-gray-100 mt-2">
                                                                    <span className="text-gray-500 font-bold uppercase tracking-wider text-[11px] shrink-0">Running Balance:</span>
                                                                    <span className="text-xs sm:text-sm font-black text-gray-900 font-mono">
                                                                        {row.runningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Tk
                                                                    </span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    ))
                                                ) : (
                                                    <div className="text-center py-12 text-gray-400">
                                                        <BoxIcon className="w-8 h-8 mb-2 mx-auto opacity-20" />
                                                        <p className="text-sm">No ledger entries found</p>
                                                    </div>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* C&F Agent History Export Format Selection Modal */}
            <ReportFormatModal
                isOpen={showAgentHistoryFormatModal}
                onClose={() => setShowAgentHistoryFormatModal(false)}
                title={`${viewData?.name || 'Agent'} History Report (${(historyViewMode || '').toUpperCase()})`}
                subtitle="Select your preferred format to export or preview history records"
                onExportPdf={() => {
                    if (!viewData) return;
                    const agentInfo = { name: viewData.name, cnfId: viewData.cnfId, phone: viewData.phone, type: viewData.type || moduleType, isBdCnf };
                    if (historyViewMode === 'earnings') {
                        generateCnFHistoryReportPDF(displayedHistory, agentInfo, historyFilters);
                    } else if (historyViewMode === 'expense') {
                        generateCnFExpenseReportPDF(filteredExpenses, agentInfo, historyFilters);
                    } else if (historyViewMode === 'payments') {
                        generateCnFPaymentReportPDF(filteredPayments, agentInfo, historyFilters);
                    } else if (historyViewMode === 'all') {
                        generateCnFAllReportPDF(filteredAll, agentInfo, historyFilters);
                    }
                }}
                onExportExcel={() => {
                    if (!viewData) return;
                    const agentInfo = { name: viewData.name, cnfId: viewData.cnfId, phone: viewData.phone };
                    const data = historyViewMode === 'earnings' ? displayedHistory :
                                 historyViewMode === 'expense' ? filteredExpenses :
                                 historyViewMode === 'payments' ? filteredPayments : filteredAll;
                    generateCnFHistoryExcel(historyViewMode, data, agentInfo, historyFilters);
                }}
            />

            {editRecord && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 app-modal-overlay">
                    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setEditRecord(null)}></div>
                    <div className="cnf-form-container w-full max-w-xl relative z-10">

                        <div className="cnf-form-header">
                            <h3 className="cnf-form-title">Edit History Record</h3>
                            <button onClick={() => setEditRecord(null)} className="cnf-form-close"><XIcon className="w-6 h-6" /></button>
                        </div>

                        <div className="relative z-10 space-y-6">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                <div className="cnf-form-field">
                                    <label className="cnf-form-label">Calculation UOM</label>
                                    <select name="uom" value={editHistoryData.uom || 'QTY'} onChange={handleEditHistoryChange} className="cnf-form-select cursor-pointer">
                                        <option value="QTY">Based on QTY</option>
                                        <option value="BAG">Based on BAG</option>
                                        <option value="TRUCK">Based on TRUCK</option>
                                        <option value="BOE">ON BOE</option>
                                    </select>
                                </div>
                                <div className="cnf-form-field">
                                    <label className="cnf-form-label">{editHistoryData.uom === 'BOE' ? 'Amount' : 'Commission Rate'}</label>
                                    <input type="number" step="0.01" name="commission" value={editHistoryData.commission} onChange={handleEditHistoryChange} className="cnf-form-input" />
                                </div>
                            </div>

                            <div className="flex gap-3">
                                <button onClick={() => setEditRecord(null)} className="flex-1 py-3 bg-gray-100 hover:bg-gray-200 transition-colors rounded-xl font-bold text-gray-700">Cancel</button>
                                <button onClick={handleSaveHistory} data-action={`Update C&F Commission (${viewData?.name || 'C&F'})`} className="px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all flex-[2] justify-center text-lg h-[50px]">Update Record</button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {isBulkEditModalOpen && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 app-modal-overlay">
                    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setIsBulkEditModalOpen(false)}></div>
                    <div className="cnf-form-container w-full max-w-xl relative z-10">

                        <div className="cnf-form-header">
                            <h3 className="cnf-form-title">Bulk Edit History</h3>
                            <button onClick={() => setIsBulkEditModalOpen(false)} className="cnf-form-close"><XIcon className="w-6 h-6" /></button>
                        </div>

                        <div className="relative z-10 space-y-6">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                <div className="cnf-form-field">
                                    <label className="cnf-form-label">Calculation UOM</label>
                                    <select value={bulkEditData.uom} onChange={(e) => setBulkEditData(p => ({ ...p, uom: e.target.value }))} className="cnf-form-select cursor-pointer">
                                        <option value="QTY">Based on QTY</option>
                                        <option value="BAG">Based on BAG</option>
                                        <option value="TRUCK">Based on TRUCK</option>
                                        <option value="BOE">ON BOE</option>
                                    </select>
                                </div>
                                <div className="cnf-form-field">
                                    <label className="cnf-form-label">{bulkEditData.uom === 'BOE' ? 'Amount' : 'Commission Rate'}</label>
                                    <input type="number" step="0.01" value={bulkEditData.commission} onChange={(e) => setBulkEditData(p => ({ ...p, commission: e.target.value }))} className="cnf-form-input" />
                                </div>
                            </div>

                            <div className="flex gap-3">
                                <button onClick={() => setIsBulkEditModalOpen(false)} className="flex-1 py-3 bg-gray-100 hover:bg-gray-200 transition-colors rounded-xl font-bold text-gray-700">Cancel</button>
                                <button onClick={handleBulkUpdateHistory} data-action={`Bulk Update C&F Commission (${viewData?.name || 'C&F'})`} className="px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all flex-[2] justify-center text-lg h-[50px]">Apply to {selectedHistoryIds.size} Records</button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            <CnFReport
                isOpen={isReportModalOpen}
                onClose={() => setIsReportModalOpen(false)}
                agents={cnfs}
                moduleType={moduleType}
            />
        </div>
    );
};

export default CnF;
