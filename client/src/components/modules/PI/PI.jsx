import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    FunnelIcon, XIcon, ChevronDownIcon, EditIcon, TrashIcon, SearchIcon, PlusIcon, EyeIcon, PDFIcon, FileTextIcon, DocxIcon, CheckIcon, SaveIcon
} from '../../Icons';
import { generatePIPDF, mergeRevisionIndHsCode } from '../../../utils/pipdfgenerator';
import { generatePI2PDF } from '../../../utils/pi2pdfgenerator';
import { generateBankApplicationPDF, calculateAmendmentIncreaseValues } from '../../../utils/islbankApplicationGenerator';
import { generateBankApplicationDocx } from '../../../utils/docxApplicationGenerator';
import { API_BASE_URL, formatDate, SortIcon } from '../../../utils/helpers';
import axios from '../../../utils/api';
import { decryptData } from '../../../utils/encryption';
import { queryClient } from '../../../utils/queryClient';
import CustomDatePicker from '../../shared/CustomDatePicker';
import PaginationBar from '../../shared/PaginationBar';
import DocumentExportModal from '../../shared/DocumentExportModal';
import './PI.css';
import { hasPermission } from '../../../utils/permissionHelper';
import { IPDetailsModal } from '../IPManagement/IPDetailsModal';
import { formatFirstName } from '../IPManagement/IPManagement';
import { trackUserAction } from '../../../utils/activityTracker';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';

// Memoized Mobile PI Card for high performance on Android APK and mobile devices
const PiMobileCard = React.memo(({
    record,
    sl,
    isExpanded,
    onToggleExpand,
    onView,
    onExportOptions,
    onEdit,
    onDelete,
    onOpenIpDetails,
    canEdit,
    canDelete,
    canShowEntryBy,
    isLcDone,
    getStandardProductName,
    getRecordEffectiveCreateDate,
    getPiEntryDetails
}) => {
    const displayProducts = useMemo(() => {
        if (record.productsList && record.productsList.length > 0) {
            return record.productsList.map(p => getStandardProductName(p.productName)).filter(Boolean).join(', ');
        }
        return getStandardProductName(record.productName) || 'N/A';
    }, [record.productsList, record.productName, getStandardProductName]);

    const totalQty = useMemo(() => {
        if (record.productsList && record.productsList.length > 0) {
            return record.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0);
        }
        return parseFloat(record.grandTotalQuantity || record.quantity) || 0;
    }, [record.productsList, record.grandTotalQuantity, record.quantity]);

    const displayPort = useMemo(() => {
        const actualRevs = (record.revisions || []).filter(r => r.reviseNo !== 'Original PI');
        const latestRev = actualRevs.length > 0 ? actualRevs[actualRevs.length - 1] : null;
        return latestRev?.port || latestRev?.portOfDischarge || record.port || record.portOfDischarge || record.portOfLoading || 'N/A';
    }, [record.revisions, record.port, record.portOfDischarge, record.portOfLoading]);
    const hasMultipleProducts = record.productsList && record.productsList.length > 1;

    // Only compute entry details when card is expanded AND user has permission
    const entryInfo = (isExpanded && canShowEntryBy) ? getPiEntryDetails(record) : null;

    const ipList = useMemo(() => {
        const rawIps = (record.revisions && record.revisions.length > 0 && record.revisions[record.revisions.length - 1].ipNumbers && record.revisions[record.revisions.length - 1].ipNumbers.length > 0)
            ? record.revisions[record.revisions.length - 1].ipNumbers
            : (record.ipNumbers && record.ipNumbers.length > 0 ? record.ipNumbers : (record.ipNumber ? String(record.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : []));
        return (rawIps || []).map(s => String(s).trim()).filter(Boolean);
    }, [record.revisions, record.ipNumbers, record.ipNumber]);

    const piList = useMemo(() => {
        if (record.piNumbers && Array.isArray(record.piNumbers) && record.piNumbers.length > 0) {
            return record.piNumbers.map(s => String(s).trim()).filter(Boolean);
        }
        if (record.piNumber) {
            return String(record.piNumber).split(',').map(s => s.trim()).filter(Boolean);
        }
        return [];
    }, [record.piNumbers, record.piNumber]);

    return (
        <div
            className={`bg-white rounded-2xl border transition-[border-color,box-shadow] duration-150 ${isExpanded ? 'border-blue-200 shadow-lg ring-1 ring-blue-50' : 'border-gray-100 shadow-sm'}`}
            onClick={() => onToggleExpand(record._id)}
        >
            <div className="p-5 space-y-4">
                {/* Header: PI No & Status Badges, then Importer & Product */}
                <div className="min-w-0 flex-1 space-y-1.5 text-left">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs leading-snug min-w-0 flex-wrap">
                            <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-md shrink-0">
                                SL: {sl}
                            </span>
                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider shrink-0">PI No : </span>
                            <div className="flex items-center gap-1 min-w-0 flex-wrap">
                                {piList.length > 1 ? (
                                    piList.map((pNum, idx) => (
                                        <span key={idx} className="font-black text-gray-900 tracking-tight break-all font-mono text-sm">
                                            {pNum}
                                        </span>
                                    ))
                                ) : (
                                    <span className="font-black text-gray-900 tracking-tight break-all font-mono text-sm">
                                        {record.piNumber || '—'}
                                    </span>
                                )}
                                {record.revisions && record.revisions.length > 0 && (
                                    <span className="text-[9px] font-black uppercase text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 shrink-0">
                                        REVISED
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                            {isLcDone && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shrink-0 bg-blue-50 text-blue-700 border-blue-200">
                                    LC Done
                                </span>
                            )}
                            {ipList.length === 0 && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shrink-0 bg-red-50 text-red-700 border-red-200">
                                    IP MISSING
                                </span>
                            )}
                            {!isLcDone && ipList.length > 0 && (
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shrink-0 ${record.status === 'Active' ? 'bg-green-50 text-green-700 border-green-100' : record.status === 'Closed' ? 'bg-gray-100 text-gray-600 border border-gray-200' : 'bg-amber-50 text-amber-700 border-amber-100'}`}>
                                    {record.status}
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="text-xs leading-snug">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Importer : </span>
                        <span className="font-bold text-gray-800 break-words">{record.partyName || '—'}</span>
                    </div>

                    <div className="text-xs leading-snug">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Product : </span>
                        <span className="font-semibold text-gray-700 break-words">{displayProducts || '—'}</span>
                    </div>
                </div>

                {/* Expandable Details */}
                {isExpanded && (
                    <div className="space-y-2.5 pt-3 border-t border-gray-100">
                        <div className="flex items-start">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0 mt-0.5">IP Number</span>
                            <span className="text-gray-400 font-bold mx-2 mt-0.5">-</span>
                            <div className="flex-1 text-sm font-bold text-gray-800">
                                {ipList.length > 0 ? (
                                    <div className="flex flex-wrap gap-1.5">
                                        {ipList.map((ip, idx) => (
                                            <button
                                                key={idx}
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onOpenIpDetails(ip, record);
                                                }}
                                                className="inline-flex items-center justify-center px-2 py-0.5 text-[11px] font-bold text-blue-700 bg-blue-50/90 hover:bg-blue-600 hover:text-white border border-blue-200/90 hover:border-blue-600 rounded-md shadow-2xs transition-all active:scale-95 cursor-pointer font-mono select-none"
                                                title={`View IP Details (${ip})`}
                                            >
                                                {ip}
                                            </button>
                                        ))}
                                    </div>
                                ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border bg-red-50 text-red-700 border-red-200">
                                        IP MISSING
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Create Date</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-gray-700">{formatDate(getRecordEffectiveCreateDate(record))}</span>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Date</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-gray-700">{formatDate(record.revisions && record.revisions.length > 0 ? (record.revisions[record.revisions.length - 1].reviseDate || record.date) : record.date)}</span>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Expire Date</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-red-600">{formatDate(record.validityDate)}</span>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Importer</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-gray-800 truncate">{record.partyName}</span>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Exporter</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-gray-800 truncate">{record.exporterName}</span>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Port</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-gray-800 truncate">{displayPort}</span>
                        </div>
                        <div className="flex items-start">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0 mt-0.5">Product</span>
                            <span className="text-gray-400 font-bold mx-2 mt-0.5">-</span>
                            <div className="flex-1 text-sm font-bold text-gray-700">
                                {hasMultipleProducts ? (
                                    <div className="flex flex-col gap-1">
                                        {record.productsList.map((p, idx) => {
                                            const itemQty = parseFloat(p.quantity) || 0;
                                            const stdName = getStandardProductName(p.productName);
                                            return (
                                                <div key={idx} className="flex justify-between items-center bg-gray-50 px-2 py-1 rounded-lg text-xs">
                                                    <span>{stdName}</span>
                                                    <span className="text-blue-600 font-extrabold">{itemQty > 0 ? `${itemQty.toLocaleString('en-US')} kg` : ''}</span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <span className="truncate block" title={displayProducts}>{displayProducts}</span>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Total Qty</span>
                            <span className="text-gray-400 font-bold mx-2">-</span>
                            <span className="text-sm font-bold text-gray-700">{totalQty.toLocaleString('en-US')} kg</span>
                        </div>
                        <div className="flex items-center">
                            <span className="w-[100px] text-[11px] font-black text-indigo-500 uppercase tracking-widest shrink-0">Grand Total</span>
                            <span className="text-indigo-500 font-bold mx-2">-</span>
                            <span className="text-sm font-black text-indigo-700 tracking-tight">${parseFloat(record.grandTotal || 0).toLocaleString()}</span>
                        </div>
                        {canShowEntryBy && entryInfo && (
                            <div className="flex items-center">
                                <span className="w-[100px] text-[11px] font-black text-gray-400 uppercase tracking-widest shrink-0">Entry By</span>
                                <span className="text-gray-400 font-bold mx-2">-</span>
                                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                                    <span className="font-semibold text-gray-800">
                                        {entryInfo.creator}
                                    </span>
                                    {entryInfo.reviser && (
                                        <span className="text-[10px] text-purple-600 font-semibold bg-purple-50 px-1.5 py-0.5 rounded" title="Revised By">
                                            ⟳ {entryInfo.reviser}
                                        </span>
                                    )}
                                    {entryInfo.editor && (
                                        <span className="text-[10px] text-amber-600 font-semibold bg-amber-50 px-1.5 py-0.5 rounded" title="Edited By">
                                            ✎ {entryInfo.editor}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Expandable Actions */}
            {isExpanded && (
                <div className="px-5 pb-5">
                    <div className="pt-3 border-t border-gray-100 flex items-start justify-around gap-1">
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onView(record);
                            }}
                            className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                            title="View PI History"
                        >
                            <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                <EyeIcon className="w-5 h-5 transition-transform duration-150" />
                            </div>
                            <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                View
                            </span>
                        </button>

                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onExportOptions?.(record);
                            }}
                            className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                            title="Export Options (PDF / DOCX)"
                        >
                            <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-red-600 group-hover:border-red-200 group-hover:scale-105 group-active:scale-95 shrink-0">
                                <PDFIcon className="w-5 h-5 transition-transform duration-150" />
                            </div>
                            <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-red-600">
                                Export
                            </span>
                        </button>

                        {canEdit && (
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); onEdit(record); }}
                                className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                title="Edit Original PI"
                                data-action="Edit Original PI"
                                aria-label="Edit Original PI"
                            >
                                <div className="w-12 h-12 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                    <EditIcon className="w-5 h-5 transition-transform duration-150" />
                                </div>
                                <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                    Edit Original
                                </span>
                            </button>
                        )}

                        {canDelete && (
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); onDelete(record._id); }}
                                className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                title="Delete Record"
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
    );
});

// Dedicated History Explorer Modal for PI (zero-lag, no backdrop-blur, safe fallbacks, memoized)
const PiHistoryExplorerModal = React.memo(({
    viewHistoryRecord,
    onClose,
    lcRecords = [],
    ipRecords = [],
    exporters = [],
    importers = [],
    products = [],
    canManage = false,
    canDeleteRevision = false,
    handleEdit,
    handleSelectPiForTenPercent,
    setShowReviseForm,
    setShowTenPercentForm,
    setShowForm,
    setReviseFormData,
    setSelectedRevisePiId,
    setEditingRevisionOriginalNo,
    setReviseSearchQuery,
    setReviseIpSearch,
    setActiveDropdown,
    setHighlightedIndex,
    recalcReviseProducts,
    handleDeleteRevision,
    handleDeleteTenPercentRecord,
    handleOpenIpDetails,
    getHistoryTimeline,
    getPiProductsList
}) => {
    const [showDeleteRevisionConfirm, setShowDeleteRevisionConfirm] = useState(false);
    const [deleteRevisionStatus, setDeleteRevisionStatus] = useState(null);

    const timeline = useMemo(() => {
        return getHistoryTimeline ? getHistoryTimeline(viewHistoryRecord) : [];
    }, [viewHistoryRecord, getHistoryTimeline]);

    // Local active revision state so switching revisions within timeline is instantaneous and never re-renders parent module
    const [activeHistoryIndex, setActiveHistoryIndex] = useState(() => (timeline.length > 1 ? timeline.length - 1 : 0));

    useEffect(() => {
        setActiveHistoryIndex(timeline.length > 1 ? timeline.length - 1 : 0);
    }, [viewHistoryRecord?._id, timeline.length]);

    const activeRevision = timeline[activeHistoryIndex] || timeline[0] || {};

    const activeCertifications = useMemo(() => {
        if (!activeRevision.certification || activeRevision.certification === 'N/A') return [];
        if (Array.isArray(activeRevision.certification)) return activeRevision.certification;
        return String(activeRevision.certification).split(',').map(s => s.trim()).filter(Boolean);
    }, [activeRevision.certification]);

    const hasPackingCert = useMemo(() => {
        return activeCertifications.some(c => String(c).toLowerCase().includes('packing'));
    }, [activeCertifications]);

    const activePackingTypes = useMemo(() => {
        if (!activeRevision.packingType || activeRevision.packingType === 'N/A') return [];
        if (Array.isArray(activeRevision.packingType)) return activeRevision.packingType;
        return String(activeRevision.packingType).split(',').map(s => s.trim()).filter(Boolean);
    }, [activeRevision.packingType]);

    const activeIps = useMemo(() => {
        if (Array.isArray(activeRevision.ipNumbers)) return activeRevision.ipNumbers.filter(Boolean);
        if (activeRevision.ipNumber) return String(activeRevision.ipNumber).split(',').map(s => s.trim()).filter(Boolean);
        return [];
    }, [activeRevision.ipNumbers, activeRevision.ipNumber]);

    const activeProducts = useMemo(() => {
        if (Array.isArray(activeRevision.productsList)) return activeRevision.productsList;
        return [];
    }, [activeRevision.productsList]);

    // Look up linked LC number for this PI
    const cleanPiNum = String(viewHistoryRecord?.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
    const linkedLc = useMemo(() => {
        if (!cleanPiNum) return null;
        return (lcRecords || []).find(lc => {
            const lcPi = String(lc.piNo || lc.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
            return lcPi === cleanPiNum;
        });
    }, [cleanPiNum, lcRecords]);

    const linkedLcNo = linkedLc ? linkedLc.lcNo : null;

    const handlePrintCurrentPIPDF = () => {
        const origRev = timeline.find(t => t.isOriginal || t.reviseNo === 'Original PI') || timeline[0] || viewHistoryRecord;
        const prevRev = activeHistoryIndex > 0 ? timeline[activeHistoryIndex - 1] : origRev;
        const rawProductsList = activeRevision.productsList && activeRevision.productsList.length > 0
            ? activeRevision.productsList
            : (viewHistoryRecord.productsList || []);
        const mergedProductsList = mergeRevisionIndHsCode(rawProductsList, viewHistoryRecord, products);

        const enriched = {
            ...viewHistoryRecord,
            ...activeRevision,
            piNumber: activeRevision.isTenPercent
                ? (activeRevision.piNumber || viewHistoryRecord.piNumber)
                : `${viewHistoryRecord.piNumber}${activeRevision.reviseNo !== 'Original PI' ? ' (REVISED)' : ''}`,
            originalPiNumber: viewHistoryRecord.piNumber,
            originalGrandTotal: activeRevision.originalGrandTotal || origRev?.grandTotal || viewHistoryRecord.grandTotal,
            originalGrandTotalQuantity: activeRevision.originalGrandTotalQuantity || origRev?.grandTotalQuantity || viewHistoryRecord.grandTotalQuantity,
            previousGrandTotal: prevRev?.grandTotal || origRev?.grandTotal || viewHistoryRecord.grandTotal,
            previousGrandTotalQuantity: prevRev?.grandTotalQuantity || origRev?.grandTotalQuantity || viewHistoryRecord.grandTotalQuantity,
            linkedLc,
            lcNo: linkedLc?.lcNo || viewHistoryRecord.lcNo || viewHistoryRecord.lcNumber || activeRevision.lcNo || '',
            lcDate: linkedLc?.openingDate || linkedLc?.lcDate || viewHistoryRecord.lcDate || activeRevision.lcDate || '',
            originalProductsList: origRev?.productsList || (origRev?.productName ? [{ productName: origRev.productName }] : (viewHistoryRecord.productsList || [])),
            originalIpNumbers: origRev?.ipNumbers || (origRev?.ipNumber ? String(origRev.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : (viewHistoryRecord.ipNumbers || [])),
            originalPort: origRev?.port || origRev?.portOfDischarge || viewHistoryRecord.port || viewHistoryRecord.portOfDischarge || '',
            originalPortOfDischarge: origRev?.portOfDischarge || origRev?.port || viewHistoryRecord.portOfDischarge || viewHistoryRecord.port || '',
            amendmentType: activeRevision.amendmentType || (activeRevision.reviseNo !== 'Original PI' ? 'Increase of L/C Value and Quantity' : ''),
            extendedShipmentDate: activeRevision.extendedShipmentDate || activeRevision.latestShipmentDate || '',
            extendedExpiryDate: activeRevision.extendedExpiryDate || activeRevision.expiryDate || '',
            productsList: mergedProductsList,
            showIndHsCode: mergedProductsList.some(p => p.showIndHsCode === true),
            isTenPercent: !!activeRevision.isTenPercent,
            ipRecords: ipRecords || []
        };

        if (!enriched.exporterAddress || !enriched.exporterEmail || !enriched.exporterSignature || !enriched.exporterSeal) {
            const exp = exporters?.find(e => e.name === enriched.exporterName);
            if (exp) {
                enriched.exporterAddress = enriched.exporterAddress || exp.address;
                enriched.exporterContact = enriched.exporterContact || exp.phone;
                enriched.exporterEmail = enriched.exporterEmail || exp.email;
                enriched.exporterSignature = enriched.exporterSignature || exp.signature;
                enriched.exporterSeal = enriched.exporterSeal || exp.seal;
            }
        }

        if (!enriched.partyAddress || !enriched.partyEmail || !enriched.partySignature) {
            const imp = importers?.find(i => i.name === enriched.partyName);
            if (imp) {
                enriched.partyAddress = enriched.partyAddress || imp.address;
                enriched.partyContact = enriched.partyContact || imp.phone;
                enriched.partyEmail = enriched.partyEmail || imp.email;
                enriched.partySignature = enriched.partySignature || imp.signature;
            }
        }

        if (enriched.invoiceStyle === 'Style 2 AAS' || enriched.invoiceStyle === 'Style 3') {
            generatePI2PDF(enriched);
        } else {
            generatePIPDF(enriched);
        }
    };

    const handlePrintCurrentBankApp = async () => {
        const origRev = timeline.find(t => t.isOriginal || t.reviseNo === 'Original PI') || timeline[0] || viewHistoryRecord;
        const prevRev = activeHistoryIndex > 0 ? timeline[activeHistoryIndex - 1] : origRev;

        const enriched = {
            ...viewHistoryRecord,
            ...activeRevision,
            piNumber: `${viewHistoryRecord.piNumber}${activeRevision.reviseNo !== 'Original PI' ? ' (REVISED)' : ''}`,
            originalPiNumber: viewHistoryRecord.piNumber,
            originalGrandTotal: origRev?.grandTotal || activeRevision.originalGrandTotal || viewHistoryRecord.originalGrandTotal || viewHistoryRecord.grandTotal,
            originalGrandTotalQuantity: origRev?.grandTotalQuantity || activeRevision.originalGrandTotalQuantity || viewHistoryRecord.originalGrandTotalQuantity || viewHistoryRecord.grandTotalQuantity,
            previousGrandTotal: prevRev?.grandTotal || origRev?.grandTotal || viewHistoryRecord.grandTotal,
            previousGrandTotalQuantity: prevRev?.grandTotalQuantity || origRev?.grandTotalQuantity || viewHistoryRecord.grandTotalQuantity,
            increaseValue: activeRevision.increaseValue !== undefined ? activeRevision.increaseValue : viewHistoryRecord.increaseValue,
            increaseQuantity: activeRevision.increaseQuantity !== undefined ? activeRevision.increaseQuantity : viewHistoryRecord.increaseQuantity,
            linkedLc,
            lcNo: linkedLc?.lcNo || viewHistoryRecord.lcNo || viewHistoryRecord.lcNumber || activeRevision.lcNo || '',
            lcDate: linkedLc?.openingDate || linkedLc?.lcDate || viewHistoryRecord.lcDate || activeRevision.lcDate || '',
            originalProductsList: origRev?.productsList || (origRev?.productName ? [{ productName: origRev.productName }] : (viewHistoryRecord.productsList || [])),
            originalIpNumbers: origRev?.ipNumbers || (origRev?.ipNumber ? String(origRev.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : (viewHistoryRecord.ipNumbers || [])),
            originalPort: origRev?.port || origRev?.portOfDischarge || viewHistoryRecord.port || viewHistoryRecord.portOfDischarge || '',
            originalPortOfDischarge: origRev?.portOfDischarge || origRev?.port || viewHistoryRecord.portOfDischarge || viewHistoryRecord.port || '',
            amendmentType: activeRevision.amendmentType || (activeRevision.reviseNo !== 'Original PI' ? 'Increase of L/C Value and Quantity' : ''),
            extendedShipmentDate: activeRevision.extendedShipmentDate || activeRevision.latestShipmentDate || '',
            extendedExpiryDate: activeRevision.extendedExpiryDate || activeRevision.expiryDate || '',
            ipRecords: ipRecords || []
        };
        if (!enriched.exporterAddress || !enriched.exporterEmail || !enriched.exporterSignature || !enriched.exporterSeal) {
            const exp = exporters?.find(e => e.name === enriched.exporterName);
            if (exp) {
                enriched.exporterAddress = enriched.exporterAddress || exp.address;
                enriched.exporterContact = enriched.exporterContact || exp.phone;
                enriched.exporterEmail = enriched.exporterEmail || exp.email;
                enriched.exporterSignature = enriched.exporterSignature || exp.signature;
                enriched.exporterSeal = enriched.exporterSeal || exp.seal;
            }
        }
        if (!enriched.partyAddress || !enriched.partyEmail || !enriched.partySignature) {
            const imp = importers?.find(i => i.name === enriched.partyName);
            if (imp) {
                enriched.partyAddress = enriched.partyAddress || imp.address;
                enriched.partyContact = enriched.partyContact || imp.phone;
                enriched.partyEmail = enriched.partyEmail || imp.email;
                enriched.partySignature = enriched.partySignature || imp.signature;
            }
        }
        try {
            await generateBankApplicationDocx(enriched);
        } catch (err) {
            console.error('Error generating Bank Application DOCX:', err);
        }
    };

    const handleEditCurrentRevision = () => {
        onClose();
        if (activeRevision.reviseNo === 'Original PI') {
            handleEdit(viewHistoryRecord);
        } else {
            setSelectedRevisePiId(viewHistoryRecord._id);
            setEditingRevisionOriginalNo(activeRevision.reviseNo);
            setReviseSearchQuery(viewHistoryRecord.piNumber || '');
            setReviseIpSearch('');
            setActiveDropdown(null);
            setHighlightedIndex(-1);

            const rawInitialProducts = (activeRevision.productsList && activeRevision.productsList.length > 0)
                ? activeRevision.productsList
                : (getPiProductsList ? getPiProductsList(viewHistoryRecord) : []);
            const initialProducts = mergeRevisionIndHsCode(rawInitialProducts, viewHistoryRecord, products);
            const ipNumbers = activeRevision.ipNumbers || [];
            const mappedProducts = initialProducts.map(prod => {
                if (prod._fromIp) return prod;
                const matchingIp = ipNumbers.find(ipNum => {
                    const ipRec = ipRecords.find(r => r.ipNumber === ipNum);
                    return ipRec && ipRec.productName === prod.productName;
                });
                if (matchingIp) {
                    return { ...prod, _fromIp: matchingIp };
                }
                return prod;
            });
            const { list, grandTotal, grandTotalQuantity } = recalcReviseProducts(mappedProducts);

            setReviseFormData({
                reviseNo: activeRevision.reviseNo,
                reviseDate: activeRevision.reviseDate ? String(activeRevision.reviseDate).split('T')[0] : new Date().toISOString().split('T')[0],
                validityDate: activeRevision.validityDate && activeRevision.validityDate !== 'N/A (Historical)' ? String(activeRevision.validityDate).split('T')[0] : '',
                placeOfReceipt: activeRevision.placeOfReceipt && activeRevision.placeOfReceipt !== 'N/A (Historical)' ? activeRevision.placeOfReceipt : '',
                portOfLoading: activeRevision.portOfLoading && activeRevision.portOfLoading !== 'N/A (Historical)' ? activeRevision.portOfLoading : '',
                portOfDischarge: activeRevision.portOfDischarge && activeRevision.portOfDischarge !== 'N/A (Historical)' ? activeRevision.portOfDischarge : '',
                port: activeRevision.port && activeRevision.port !== 'N/A (Historical)' ? activeRevision.port : (activeRevision.portOfDischarge || ''),
                certification: activeRevision.certification && activeRevision.certification !== 'N/A (Historical)' ? activeRevision.certification : '',
                packingType: activeRevision.packingType && activeRevision.packingType !== 'N/A (Historical)' ? activeRevision.packingType : '',
                productsList: list,
                showIndHsCode: viewHistoryRecord.showIndHsCode === true || list.some(p => p.showIndHsCode === true),
                grandTotal: grandTotal || (activeRevision.grandTotal !== 'N/A' ? activeRevision.grandTotal : 0),
                grandTotalQuantity: grandTotalQuantity || (activeRevision.grandTotalQuantity !== 'N/A' ? activeRevision.grandTotalQuantity : 0),
                remarks: activeRevision.remarks && activeRevision.remarks !== 'Historical original values were not captured prior to first revision.' ? activeRevision.remarks : '',
                ipNumbers: activeRevision.ipNumbers || [],
                amendmentType: activeRevision.amendmentType || '',
                extendedShipmentDate: activeRevision.extendedShipmentDate || activeRevision.latestShipmentDate || '',
                extendedExpiryDate: activeRevision.extendedExpiryDate || activeRevision.expiryDate || '',
                increaseValue: activeRevision.increaseValue !== undefined ? activeRevision.increaseValue : '',
                increaseQuantity: activeRevision.increaseQuantity !== undefined ? activeRevision.increaseQuantity : ''
            });
            setShowReviseForm(true);
        }
    };

    const handleTenPercentCurrentRevision = () => {
        setShowForm(false);
        setShowReviseForm(false);
        setShowTenPercentForm(true);
        const targetRev = activeRevision.isTenPercent ? (activeRevision.sourceRevisionNo || 'Original PI') : activeRevision.reviseNo;
        handleSelectPiForTenPercent(viewHistoryRecord, targetRev);
    };

    if (typeof document === 'undefined' || !document.body) return null;

    return createPortal(
        <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-4 bg-black/60 animate-in fade-in duration-150"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                className="bg-white w-full max-w-[95vw] 2xl:max-w-[1550px] xl:max-w-[1450px] h-[92vh] sm:h-[85vh] rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-gray-100 animate-in zoom-in-95 duration-150"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Modal Header */}
                <div className="px-4 sm:px-8 py-3.5 sm:py-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 shrink-0">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div className="p-2 sm:p-2.5 bg-blue-100 text-blue-600 rounded-xl sm:rounded-2xl shrink-0">
                            <EyeIcon className="w-5 h-5 sm:w-6 sm:h-6" />
                        </div>
                        <div className="min-w-0">
                            <h3 className="text-base sm:text-lg font-black text-gray-900 tracking-tight truncate">Proforma Invoice History Explorer</h3>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-gray-500 font-medium mt-0.5">
                                <span>
                                    PI Number: <span className="font-bold text-blue-600 font-mono">{activeRevision.isTenPercent ? (activeRevision.piNumber || `${viewHistoryRecord.piNumber} (10% VALUE ADDED)`) : `${viewHistoryRecord.piNumber}${viewHistoryRecord.revisions && viewHistoryRecord.revisions.length > 0 && activeRevision.reviseNo !== 'Original PI' ? ' (REVISED)' : ''}`}</span>
                                </span>
                                <span className="text-gray-300">•</span>
                                <span>
                                    Date: <span className="font-bold text-gray-800 font-mono">{formatDate(activeRevision.reviseDate || viewHistoryRecord.date)}</span>
                                </span>
                                {linkedLcNo && (
                                    <>
                                        <span className="text-gray-300">•</span>
                                        <span>
                                            LC: <span className="font-bold text-emerald-600 font-mono">{linkedLcNo}</span>
                                        </span>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 sm:p-2 rounded-xl hover:bg-gray-200 text-gray-400 hover:text-gray-600 active:scale-95 transition-all shrink-0 ml-2 cursor-pointer"
                        title="Close"
                    >
                        <XIcon className="w-5 h-5" />
                    </button>
                </div>

                {/* Mobile Action Buttons */}
                <div className="md:hidden border-b border-gray-100 bg-gray-50/50 px-4 py-3 shrink-0">
                    <div className="flex items-center justify-around gap-2 max-w-sm mx-auto">
                        <button
                            type="button"
                            onClick={handlePrintCurrentPIPDF}
                            className="group flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition-transform bg-transparent border-0 outline-none select-none min-w-[50px]"
                            title={activeRevision.isTenPercent ? 'Print 10% PI PDF' : 'Print PI PDF'}
                        >
                            <div className="w-11 h-11 rounded-full flex items-center justify-center bg-blue-50 text-blue-600 border border-blue-200/90 shadow-2xs group-hover:bg-blue-100 transition-colors shrink-0">
                                <PDFIcon className="w-5 h-5 text-blue-600" />
                            </div>
                            <span className="text-[10px] font-bold text-gray-700 leading-tight">
                                {activeRevision.isTenPercent ? '10% PDF' : 'Print PDF'}
                            </span>
                        </button>

                        {!activeRevision.isTenPercent && (
                            <button
                                type="button"
                                onClick={handlePrintCurrentBankApp}
                                className="group flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition-transform bg-transparent border-0 outline-none select-none min-w-[50px]"
                                title="Download Bank Application (DOCX)"
                            >
                                <div className="w-11 h-11 rounded-full flex items-center justify-center bg-blue-50 text-blue-700 border border-blue-200/90 shadow-2xs group-hover:bg-blue-100 transition-colors shrink-0">
                                    <DocxIcon className="w-5 h-5 text-blue-600" />
                                </div>
                                <span className="text-[10px] font-bold text-gray-700 leading-tight">
                                    Bank App (DOCX)
                                </span>
                            </button>
                        )}

                        {canManage && (
                            <button
                                type="button"
                                onClick={handleTenPercentCurrentRevision}
                                className="group flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition-transform bg-transparent border-0 outline-none select-none min-w-[50px]"
                                title={activeRevision.isTenPercent ? 'Edit 10% PI' : '10% PI'}
                            >
                                <div className="w-11 h-11 rounded-full flex items-center justify-center bg-purple-50 text-purple-700 border border-purple-200/90 shadow-2xs group-hover:bg-purple-100 transition-colors shrink-0">
                                    <FileTextIcon className="w-5 h-5 text-purple-600" />
                                </div>
                                <span className="text-[10px] font-bold text-gray-700 leading-tight">
                                    {activeRevision.isTenPercent ? 'Edit 10%' : '10% PI'}
                                </span>
                            </button>
                        )}

                        {!activeRevision.isTenPercent && canManage && (
                            <button
                                type="button"
                                onClick={handleEditCurrentRevision}
                                className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                title={activeRevision.reviseNo === 'Original PI' ? 'Edit Original PI' : `Edit Revised PI (${activeRevision.reviseNo})`}
                            >
                                <div className="w-11 h-11 rounded-full flex items-center justify-center bg-gray-100 text-gray-700 border border-gray-200 shadow-2xs group-hover:bg-gray-200 transition-colors shrink-0">
                                    <EditIcon className="w-5 h-5 text-gray-600" />
                                </div>
                                <span className="text-[10px] font-bold text-gray-700 leading-tight">
                                    Edit
                                </span>
                            </button>
                        )}

                        {!activeRevision.isOriginal && canDeleteRevision && (
                            <button
                                type="button"
                                onClick={() => setShowDeleteRevisionConfirm(true)}
                                className="group flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition-transform bg-transparent border-0 outline-none select-none min-w-[50px]"
                                title={activeRevision.isTenPercent ? 'Delete 10% PI' : 'Delete Revised PI'}
                            >
                                <div className="w-11 h-11 rounded-full flex items-center justify-center bg-red-50 text-red-600 border border-red-200 shadow-2xs group-hover:bg-red-100 transition-colors shrink-0">
                                    <TrashIcon className="w-5 h-5 text-red-500" />
                                </div>
                                <span className="text-[10px] font-bold text-red-600 leading-tight">
                                    Delete
                                </span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Modal Body */}
                <div className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0">
                    {/* Revision Timeline */}
                    {timeline.length > 1 && (
                        <div className="w-full md:w-72 border-b md:border-b-0 md:border-r border-gray-100 p-5 md:p-6 bg-gray-50/30 overflow-y-auto max-h-[35vh] md:max-h-full flex-shrink-0 text-left custom-scrollbar">
                            <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-6">Revision Timeline</h4>
                            <div className="relative border-l border-gray-200 pl-6 ml-3 space-y-6">
                                {timeline.map((rev, idx) => {
                                    const isActive = activeHistoryIndex === idx;
                                    return (
                                        <div
                                            key={idx}
                                            onClick={() => setActiveHistoryIndex(idx)}
                                            className="relative cursor-pointer group"
                                        >
                                            <div className={`absolute -left-[31px] top-1.5 w-4 h-4 rounded-full border-2 transition-all flex items-center justify-center ${isActive
                                                ? rev.isTenPercent
                                                    ? 'bg-purple-600 border-purple-600 ring-4 ring-purple-100 scale-110 shadow-sm'
                                                    : 'bg-blue-600 border-blue-600 ring-4 ring-blue-100 scale-110 shadow-sm'
                                                : rev.isTenPercent
                                                    ? 'bg-white border-purple-300 group-hover:border-purple-400 group-hover:scale-105'
                                                    : 'bg-white border-gray-300 group-hover:border-blue-400 group-hover:scale-105'
                                                }`} />

                                            <div className={`p-4 rounded-2xl border transition-all ${isActive
                                                ? rev.isTenPercent
                                                    ? 'bg-white border-purple-200 shadow-md shadow-purple-500/5 ring-1 ring-purple-100'
                                                    : 'bg-white border-blue-200 shadow-md shadow-blue-500/5'
                                                : 'bg-white/50 border-gray-100 hover:border-gray-200 hover:bg-white hover:shadow-sm'
                                                }`}>
                                                <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${rev.isTenPercent
                                                    ? 'bg-purple-100 text-purple-700 border border-purple-200'
                                                    : rev.isOriginal
                                                        ? 'bg-blue-50 text-blue-700'
                                                        : 'bg-amber-50 text-amber-700'
                                                    }`}>
                                                    {rev.reviseNo}
                                                </span>
                                                <p className="text-sm font-bold text-gray-800 mt-2">
                                                    {rev.isTenPercent
                                                        ? '10% Value Added State'
                                                        : rev.isOriginal ? 'Initial Creation' : 'Revised State'}
                                                </p>
                                                <p className="text-[11px] font-medium text-gray-500 mt-1 font-mono">
                                                    {formatDate(rev.reviseDate)}
                                                </p>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Right Pane: Details */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-6 sm:space-y-8 min-w-0">
                        {activeRevision.isPlaceholder ? (
                            <div className="h-full flex flex-col items-center justify-center text-center p-8 bg-gray-50/50 rounded-3xl border border-gray-100">
                                <div className="w-16 h-16 rounded-full bg-amber-50 text-amber-500 flex items-center justify-center mb-4">
                                    <span className="text-2xl">⚠️</span>
                                </div>
                                <h4 className="text-base font-bold text-gray-800">Original PI Data</h4>
                                <p className="text-sm text-gray-500 mt-2 max-w-md">
                                    This PI was revised prior to the deployment of the detailed history tracking system. Historical initial values were overwritten and are not fully accessible.
                                </p>
                                <p className="text-xs text-gray-400 mt-4">
                                    All subsequent revisions and updates are saved and fully trackable.
                                </p>
                            </div>
                        ) : (
                            <>
                                {/* Details Section */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
                                    {/* Card 1: Logistics */}
                                    <div className="bg-gray-50/50 border border-gray-100 rounded-2xl p-4 sm:p-5 space-y-3">
                                        <h5 className="text-[10px] font-black text-blue-600 uppercase tracking-widest">Logistics & Route</h5>
                                        <div className="grid grid-cols-[105px_8px_1fr] sm:grid-cols-[115px_8px_1fr] gap-y-2 text-xs items-baseline text-left">
                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Place of Receipt</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <span className="font-bold text-gray-800 break-words">{activeRevision.placeOfReceipt || 'N/A'}</span>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Port of Loading</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <span className="font-bold text-gray-800 break-words">{activeRevision.portOfLoading || 'N/A'}</span>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Port of Discharge</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <span className="font-bold text-gray-800 break-words">{activeRevision.portOfDischarge || 'N/A'}</span>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Port (Final Port)</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <span className="font-bold text-gray-800 break-words">{activeRevision.port || activeRevision.portOfDischarge || viewHistoryRecord?.port || 'N/A'}</span>
                                        </div>
                                    </div>

                                    {/* Card 2: Dates & Certifications */}
                                    <div className="bg-gray-50/50 border border-gray-100 rounded-2xl p-4 sm:p-5 space-y-3">
                                        <h5 className="text-[10px] font-black text-blue-600 uppercase tracking-widest">Dates & Certification</h5>
                                        <div className="grid grid-cols-[105px_8px_1fr] sm:grid-cols-[115px_8px_1fr] gap-y-2 text-xs items-baseline text-left">
                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Revise / PI Date</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <span className="font-bold text-gray-800 font-mono">{formatDate(activeRevision.reviseDate)}</span>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Validity Date</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <span className="font-bold text-rose-500 font-mono">{formatDate(activeRevision.validityDate)}</span>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Certification</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <div className="space-y-0.5 min-w-0">
                                                {activeCertifications.length > 0 ? (
                                                    activeCertifications.map((cert, cIdx) => (
                                                        <span key={cIdx} className="font-bold text-gray-800 block text-xs">{cert}</span>
                                                    ))
                                                ) : (
                                                    <span className="font-bold text-gray-800 block text-xs">N/A</span>
                                                )}
                                            </div>

                                            {hasPackingCert && (
                                                <>
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Packing Type</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <div className="space-y-0.5 min-w-0">
                                                        {activePackingTypes.length > 0 ? (
                                                            activePackingTypes.map((pack, pIdx) => (
                                                                <span key={pIdx} className="font-bold text-gray-800 block text-xs">{pack}</span>
                                                            ))
                                                        ) : (
                                                            <span className="font-bold text-gray-800 block text-xs">N/A</span>
                                                        )}
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    {/* Card 3: IP Records, LC & Reference */}
                                    <div className="bg-gray-50/50 border border-gray-100 rounded-2xl p-4 sm:p-5 space-y-3">
                                        <h5 className="text-[10px] font-black text-blue-600 uppercase tracking-widest">IP Records, LC & Remarks</h5>
                                        <div className="grid grid-cols-[105px_8px_1fr] sm:grid-cols-[115px_8px_1fr] gap-y-2 text-xs items-baseline text-left">
                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">LC Number</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <div>
                                                {linkedLcNo ? (
                                                    <span className="text-xs font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-lg border border-emerald-100 font-mono inline-block">
                                                        {linkedLcNo}
                                                    </span>
                                                ) : (
                                                    <span className="text-gray-500 font-bold text-xs">No LC Linked</span>
                                                )}
                                            </div>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Import Permission</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <div className="flex flex-wrap gap-1.5 min-w-0">
                                                {activeIps.length > 0 ? (
                                                    activeIps.map((ip, i) => (
                                                        <button
                                                            key={i}
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleOpenIpDetails(ip, viewHistoryRecord);
                                                            }}
                                                            className="inline-flex items-center justify-center px-2 py-0.5 text-[11px] font-bold text-blue-700 bg-blue-50/90 hover:bg-blue-600 hover:text-white border border-blue-200/90 hover:border-blue-600 rounded-md shadow-2xs transition-all active:scale-95 cursor-pointer font-mono select-none"
                                                            title={`View IP Details (${ip})`}
                                                        >
                                                            {ip}
                                                        </button>
                                                    ))
                                                ) : (
                                                    <span className="text-gray-500 font-bold text-xs">N/A</span>
                                                )}
                                            </div>

                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Remarks</span>
                                            <span className="text-gray-400 font-bold text-[10px]">:</span>
                                            <p className="text-xs font-bold text-gray-800 break-words">{activeRevision.remarks || 'No remarks provided.'}</p>
                                        </div>
                                    </div>
                                </div>

                                {/* Products Breakdown on Mobile Cards */}
                                <div className="md:hidden space-y-3">
                                    <h5 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Products Breakdown</h5>
                                    <div className="space-y-3">
                                        {activeProducts.map((prod, pIdx) => (
                                            <div key={pIdx} className="bg-gray-50/60 p-4 rounded-2xl border border-gray-100 text-left">
                                                {activeProducts.length > 1 && (
                                                    <div className="text-[10px] font-black text-blue-600 uppercase tracking-wider mb-2">
                                                        Product #{pIdx + 1}
                                                    </div>
                                                )}
                                                <div className="grid grid-cols-[105px_8px_1fr] sm:grid-cols-[115px_8px_1fr] gap-y-2 text-xs items-baseline text-left">
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">PRODUCT NAME</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <span className="text-xs font-bold text-gray-900 break-words">{prod.productName || 'N/A'}</span>

                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">HS CODE</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <span className="text-xs font-mono font-semibold text-gray-700">{prod.hsCode || 'N/A'}</span>

                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">QUANTITY</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <span className="text-xs font-bold text-gray-900">{parseFloat(prod.quantity || 0).toLocaleString('en-US')} kg</span>

                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">RATE</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <span className="text-xs font-semibold text-gray-800">${parseFloat(prod.rate || 0).toFixed(3)}</span>

                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">FREIGHT</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <span className="text-xs font-semibold text-gray-800">${parseFloat(prod.freight || 0).toFixed(3)}</span>

                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">TOTAL AMOUNT</span>
                                                    <span className="text-gray-400 font-bold text-[10px]">:</span>
                                                    <span className="text-xs font-black text-blue-600">${(parseFloat(prod.amount || 0) + parseFloat(prod.totalFreight || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* Products Breakdown on Desktop Table */}
                                <div className="hidden md:block space-y-3">
                                    <h5 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Products Breakdown</h5>
                                    <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white">
                                        <table className="w-full text-left border-collapse">
                                            <thead>
                                                <tr className="bg-gray-50 border-b border-gray-100 text-[10px] font-black text-gray-400 uppercase tracking-wider">
                                                    <th className="px-6 py-3">Product Name</th>
                                                    <th className="px-6 py-3">HS Code</th>
                                                    <th className="px-6 py-3 text-right">Quantity (kg)</th>
                                                    <th className="px-6 py-3 text-right">Rate ($)</th>
                                                    <th className="px-6 py-3 text-right">Freight</th>
                                                    <th className="px-6 py-3 text-right">Total Amount</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-50 text-sm">
                                                {activeProducts.map((prod, pIdx) => (
                                                    <tr key={pIdx} className="hover:bg-gray-50/30">
                                                        <td className="px-6 py-3.5 font-bold text-gray-800">{prod.productName || 'N/A'}</td>
                                                        <td className="px-6 py-3.5 font-mono font-medium text-gray-500">{prod.hsCode || 'N/A'}</td>
                                                        <td className="px-6 py-3.5 text-right font-semibold text-gray-700">{parseFloat(prod.quantity || 0).toLocaleString('en-US')} kg</td>
                                                        <td className="px-6 py-3.5 text-right font-semibold text-gray-700">${parseFloat(prod.rate || 0).toFixed(3)}</td>
                                                        <td className="px-6 py-3.5 text-right font-semibold text-gray-700">${parseFloat(prod.freight || 0).toFixed(3)}</td>
                                                        <td className="px-6 py-3.5 text-right font-black text-blue-600">${(parseFloat(prod.amount || 0) + parseFloat(prod.totalFreight || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>

                                {/* Totals Summary Cards */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 max-w-lg mx-auto pt-4 sm:pt-6">
                                    <div className="bg-blue-50/40 border border-blue-100 rounded-2xl p-4 sm:p-5 text-center shadow-sm">
                                        <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Total Quantity</span>
                                        <span className="text-lg sm:text-xl font-black text-gray-900 mt-1 block">
                                            {parseFloat(activeRevision.grandTotalQuantity || 0).toLocaleString('en-US')} kg
                                        </span>
                                    </div>
                                    <div className="bg-blue-600 text-white rounded-2xl p-4 sm:p-5 text-center shadow-lg shadow-blue-500/20">
                                        <span className="text-[10px] font-black text-blue-200 uppercase tracking-widest block">Grand Total Value</span>
                                        <span className="text-lg sm:text-xl font-black text-white mt-1 block">
                                            ${parseFloat(activeRevision.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                </div>

                                {/* Desktop Action Buttons */}
                                <div className="hidden md:block space-y-3 pt-6 pb-2">
                                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                                        <button
                                            type="button"
                                            onClick={handlePrintCurrentPIPDF}
                                            className="px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all transform hover:scale-105 active:scale-95 flex items-center justify-center gap-1.5 whitespace-nowrap"
                                        >
                                            <PDFIcon className="w-4 h-4 text-white shrink-0" />
                                            <span>{activeRevision.isTenPercent ? 'Print 10% PI PDF' : 'Print PI PDF'}</span>
                                        </button>
                                        {!activeRevision.isTenPercent && (
                                            <button
                                                type="button"
                                                onClick={handlePrintCurrentBankApp}
                                                className="px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all transform hover:scale-105 active:scale-95 flex items-center justify-center gap-1.5 whitespace-nowrap"
                                                title="Download Bank Application (DOCX)"
                                            >
                                                <DocxIcon className="w-4 h-4 text-white shrink-0" />
                                                <span>Bank Application (DOCX)</span>
                                            </button>
                                        )}
                                        {canManage && (
                                            <button
                                                type="button"
                                                onClick={handleTenPercentCurrentRevision}
                                                className="px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs sm:text-sm rounded-xl transition-all transform hover:scale-105 active:scale-95 flex items-center justify-center gap-1.5 border border-blue-200 shadow-sm whitespace-nowrap"
                                            >
                                                <FileTextIcon className="w-4 h-4 text-blue-600 shrink-0" />
                                                <span>{activeRevision.isTenPercent ? 'Edit 10% PI' : '10% PI'}</span>
                                            </button>
                                        )}
                                    </div>

                                    {(canManage || (!activeRevision.isOriginal && canDeleteRevision)) && (
                                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                                            {!activeRevision.isTenPercent && canManage && (
                                                <button
                                                    type="button"
                                                    onClick={handleEditCurrentRevision}
                                                    data-action={activeRevision.reviseNo === 'Original PI' ? 'Edit Original PI' : `Edit Revised PI (${activeRevision.reviseNo})`}
                                                    title={activeRevision.reviseNo === 'Original PI' ? 'Edit Original PI' : `Edit Revised PI (${activeRevision.reviseNo})`}
                                                    aria-label={activeRevision.reviseNo === 'Original PI' ? 'Edit Original PI' : `Edit Revised PI (${activeRevision.reviseNo})`}
                                                    className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs sm:text-sm rounded-xl transition-all transform hover:scale-105 active:scale-95 flex items-center justify-center gap-1.5 whitespace-nowrap"
                                                >
                                                    <EditIcon className="w-4 h-4 text-gray-500 shrink-0" />
                                                    <span>{activeRevision.reviseNo === 'Original PI' ? 'Edit Original PI' : `Edit Revised PI (${activeRevision.reviseNo})`}</span>
                                                </button>
                                            )}
                                            {!activeRevision.isOriginal && canDeleteRevision && (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowDeleteRevisionConfirm(true)}
                                                    className="px-4 py-2 bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs sm:text-sm rounded-xl transition-all transform hover:scale-105 active:scale-95 flex items-center justify-center gap-1.5 border border-red-200 shadow-sm whitespace-nowrap"
                                                >
                                                    <TrashIcon className="w-4 h-4 text-red-500 shrink-0" />
                                                    <span>{activeRevision.isTenPercent ? 'Delete 10% PI' : 'Delete Revised PI'}</span>
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {/* Delete Revision Confirmation Modal Card */}
            {showDeleteRevisionConfirm && (
                <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
                    <div
                        className="absolute inset-0 bg-gray-900/60 transition-opacity animate-in fade-in duration-200"
                        onClick={() => {
                            if (deleteRevisionStatus !== 'loading') {
                                setShowDeleteRevisionConfirm(false);
                                setDeleteRevisionStatus(null);
                            }
                        }}
                    />
                    <div className="relative bg-white border border-gray-100 rounded-3xl shadow-2xl w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200 z-10">
                        {deleteRevisionStatus === 'success' ? (
                            <div className="p-12 text-center">
                                <div className="w-20 h-20 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-6 animate-in zoom-in duration-300">
                                    <CheckIcon className="w-10 h-10 text-emerald-500" />
                                </div>
                                <h3 className="text-xl font-black text-gray-900 mb-2">Deleted!</h3>
                                <p className="text-sm text-gray-500">The PI revision has been removed.</p>
                            </div>
                        ) : (
                            <div className="p-8 text-center">
                                <div className="w-16 h-16 bg-red-50 rounded-2xl flex items-center justify-center mb-6 mx-auto rotate-3">
                                    <TrashIcon className="w-8 h-8 text-red-500" />
                                </div>
                                <h3 className="text-xl font-black text-gray-900 mb-2">
                                    {activeRevision.isTenPercent ? 'Delete 10% PI Record?' : 'Delete Revised PI?'}
                                </h3>
                                <p className="text-sm text-gray-500 mb-8 leading-relaxed">
                                    Are you sure you want to delete <span className="font-bold text-gray-800">{activeRevision.reviseNo || (activeRevision.isTenPercent ? '10% PI Record' : 'this revision')}</span> for PI <span className="font-bold text-blue-600">{viewHistoryRecord.piNumber}</span>? This action cannot be undone.
                                </p>

                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowDeleteRevisionConfirm(false);
                                            setDeleteRevisionStatus(null);
                                        }}
                                        className="py-3.5 px-4 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold rounded-2xl transition-all active:scale-95"
                                        disabled={deleteRevisionStatus === 'loading'}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            setDeleteRevisionStatus('loading');
                                            try {
                                                const deleted = activeRevision.isTenPercent
                                                    ? await handleDeleteTenPercentRecord(viewHistoryRecord, activeRevision)
                                                    : await handleDeleteRevision(viewHistoryRecord, activeRevision);
                                                if (deleted) {
                                                    setShowDeleteRevisionConfirm(false);
                                                    setDeleteRevisionStatus(null);
                                                    setActiveHistoryIndex(0);
                                                } else {
                                                    setDeleteRevisionStatus('error');
                                                    setTimeout(() => setDeleteRevisionStatus(null), 3000);
                                                }
                                            } catch (err) {
                                                setDeleteRevisionStatus('error');
                                                setTimeout(() => setDeleteRevisionStatus(null), 3000);
                                            }
                                        }}
                                        className="py-3.5 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-2xl shadow-lg shadow-red-200 transition-all active:scale-95 flex items-center justify-center gap-2"
                                        disabled={deleteRevisionStatus === 'loading'}
                                    >
                                        {deleteRevisionStatus === 'loading' ? (
                                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        ) : (
                                            'Delete Now'
                                        )}
                                    </button>
                                </div>
                                {deleteRevisionStatus === 'error' && (
                                    <p className="text-center text-xs font-bold text-red-500 mt-4 animate-bounce">Failed to delete revision. Please try again.</p>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>,
        document.body
    );
});

function PI({
    importers,
    exporters,
    ports,
    products = [],
    fetchPorts,
    onDeleteConfirm,
    addNotification,
    currentUser,
    highlightId
}) {

    const DEFAULT_DESC_GOODS = "Insurance to be covered by the opener.\nPartial Bill & Partial Payment be allowed.\nNegotiation is unrestricted in any Bank in India.\n\nTRANSHIPMENT: ALLOWED\nPARTIAL SHIPMENT: ALLOWED";
    const DEFAULT_DECLARATION = "1. Deliveries are quoted in good faith, however we shall not be responsible for delays due to reasons beyond our control.\n2. We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.";
    const STYLE2_DECLARATION = "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.\nWe do certify that we have no local agent in Bangladesh and the quoted price is net and no commission is payable.";

    // Authorization check for administrative actions
    const canAdd = hasPermission(currentUser, 'pi', 'add');
    const canEdit = hasPermission(currentUser, 'pi', 'edit');
    const canDelete = hasPermission(currentUser, 'pi', 'delete');
    const canDeleteRevision = hasPermission(currentUser, 'pi', 'deleteRevision');
    const canShowEntryBy = hasPermission(currentUser, 'pi', 'showEntryBy');
    const canManage = canAdd || canEdit || canDelete;
    const isDataEntry = (currentUser?.role || '').toLowerCase() === 'data entry';

    const [showForm, setShowForm] = useState(false);
    const [records, setRecords] = useState(() => {
        const cached = queryClient.getQueryData(['pi']);
        return Array.isArray(cached) ? cached : [];
    });
    const [isLoading, setIsLoading] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showDeleteRevisionConfirm, setShowDeleteRevisionConfirm] = useState(false);
    const [deleteRevisionStatus, setDeleteRevisionStatus] = useState(null);
    const [emptyFieldsModal, setEmptyFieldsModal] = useState({
        isOpen: false,
        emptyFields: [],
        onConfirm: null
    });

    const rowRefs = useRef({});
    const [autoFilledPair, setAutoFilledPair] = useState({ exp: '', imp: '' });
    useEffect(() => {
        if (!highlightId) return;
        setShowForm(false);
    }, [highlightId]);

    const [submitStatus, setSubmitStatus] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [pageSize, setPageSize] = useState(() => {
        try {
            const saved = localStorage.getItem('pi_page_size');
            if (saved) {
                const parsed = Number(saved);
                if ([15, 30, 50, 100].includes(parsed)) return parsed;
            }
        } catch (_) {}
        return 15;
    });
    const [currentPage, setCurrentPage] = useState(1);
    const [editingId, setEditingId] = useState(null);
    const [banks, setBanks] = useState(() => {
        const cached = queryClient.getQueryData(['banks']);
        return Array.isArray(cached) ? cached : [];
    });
    const [ipRecords, setIpRecords] = useState(() => {
        const cached = queryClient.getQueryData(['ip-records']);
        return Array.isArray(cached) ? cached : [];
    });
    const [isLoadingIpRecords, setIsLoadingIpRecords] = useState(false);
    const [lcRecords, setLcRecords] = useState(() => {
        const cached = queryClient.getQueryData(['lc-management']);
        return Array.isArray(cached) ? cached : [];
    });
    const [allStockRecords, setAllStockRecords] = useState(() => {
        const cached = queryClient.getQueryData(['stock']);
        return Array.isArray(cached) ? cached : [];
    });
    const [allSalesRecords, setAllSalesRecords] = useState(() => {
        const cached = queryClient.getQueryData(['sales']);
        return Array.isArray(cached) ? cached : [];
    });
    const [preCarriages, setPreCarriages] = useState([]);
    const [receiptPlaces, setReceiptPlaces] = useState([]);
    const [vessels, setVessels] = useState([]);
    const [countries, setCountries] = useState([]);
    const [certifications, setCertifications] = useState([]);
    const [certSearch, setCertSearch] = useState('');
    const [packingTypes, setPackingTypes] = useState([]);
    const [packSearch, setPackSearch] = useState('');
    const [ipSearch, setIpSearch] = useState('');
    const [activeDropdown, setActiveDropdown] = useState(null);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);
    const [toast, setToast] = useState(null);
    const [exportModalState, setExportModalState] = useState({ isOpen: false, record: null });
    const [expandedCardId, setExpandedCardId] = useState(null);
    const [showReviseForm, setShowReviseForm] = useState(false);
    const [showTenPercentForm, setShowTenPercentForm] = useState(false);
    const [isTenPercentSaving, setIsTenPercentSaving] = useState(false);
    const [selectedTenPercentPiId, setSelectedTenPercentPiId] = useState('');
    const [selectedTenPercentRevisionNo, setSelectedTenPercentRevisionNo] = useState('Original PI');
    const [tenPercentSearchQuery, setTenPercentSearchQuery] = useState('');
    const [tenPercentFormData, setTenPercentFormData] = useState({
        piNumber: '',
        piRevision: '',
        date: '',
        validityDate: '',
        partyName: '',
        partyAddress: '',
        partyContact: '',
        partyEmail: '',
        exporterName: '',
        exporterAddress: '',
        exporterContact: '',
        exporterEmail: '',
        placeOfReceipt: '',
        portOfLoading: 'ANY PLACE OF INDIA',
        portOfDischarge: '',
        certification: '',
        packingType: '',
        invoiceStyle: 'Style 1 SAA',
        indianBank: 'ICICI BANK LTD. KOLKATA.',
        bankName: '',
        bankBranch: '',
        bankAccount: '',
        bankBin: '',
        buyerOrderNo: '',
        buyerOrderDate: '',
        otherReferences: '',
        buyerName: '',
        preCarriageBy: 'ROAD',
        placeOfReceiptByPreCarrier: '',
        remarks: '',
        ipNumbers: [],
        ipNumber: '',
        productsList: [],
        grandTotal: '',
        grandTotalQuantity: ''
    });
    const [selectedIpForDetails, setSelectedIpForDetails] = useState(null);
    const [selectedRevisePiId, setSelectedRevisePiId] = useState('');
    const [editingRevisionOriginalNo, setEditingRevisionOriginalNo] = useState(null);
    const [reviseSearchQuery, setReviseSearchQuery] = useState('');
    const [isReviseSaving, setIsReviseSaving] = useState(false);
    const [reviseIpSearch, setReviseIpSearch] = useState('');
    const [reviseFormData, setReviseFormData] = useState({
        reviseNo: '',
        reviseDate: '',
        validityDate: '',
        placeOfReceipt: '',
        portOfLoading: '',
        portOfDischarge: '',
        port: '',
        certification: '',
        productsList: [],
        grandTotal: '',
        grandTotalQuantity: '',
        remarks: '',
        ipNumbers: [],
        amendmentType: '',
        extendedShipmentDate: '',
        extendedExpiryDate: '',
        increaseValue: '',
        increaseQuantity: ''
    });
    const [viewHistoryRecord, setViewHistoryRecord] = useState(null);
    const toastTimerRef = useRef(null);

    const showToast = (message, type = 'success', duration = 3000) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast({ message, type });
        toastTimerRef.current = setTimeout(() => setToast(null), duration);
    };

    const [formData, setFormData] = useState({
        date: '',
        validityDate: '',
        piNumbers: [],
        piNumber: '',
        partyName: '',
        partyAddress: '',
        partyContact: '',
        exporterName: '',
        exporterAddress: '',
        exporterContact: '',
        exporterEmail: '',
        productName: '',
        quantity: '',
        rate: '',
        amount: '',
        freight: '',
        totalFreight: '',
        grandTotal: '',
        grandTotalQuantity: '',
        showIndHsCode: false,
        productsList: [{ productName: '', hsCode: '', quantity: '', rate: '', amount: '', freight: '', totalFreight: '', showIndHsCode: false }],
        invoiceStyle: 'Style 1 SAA',
        port: '',
        placeOfReceipt: '',
        portOfLoading: 'ANY PLACE OF INDIA',
        portOfDischarge: '',
        indianBank: 'ICICI BANK LTD. KOLKATA.',
        bankName: '',
        bankBranch: '',
        bankAccount: '',
        bankBin: '',
        bankMargin: '',
        mtdr: false,
        mtdrValue: '',
        lcBillEnabled: true,
        bankLcCommission: '',
        bankVatOnCommission: '',
        bankSwiftCharge: '',
        bankVatOnSwiftCharge: '',
        bankLcApplicationForm: '',
        bankMpCharge: '',
        bankStampCharge: '',
        buyerOrderNo: '',
        buyerOrderDate: '',
        otherReferences: '',
        buyerName: '',
        preCarriageBy: 'ROAD',
        placeOfReceiptByPreCarrier: '',
        vesselFlightNo: 'BY TRUCK',
        countryOrigin: 'INDIA',
        countryFinalDest: 'BANGLADESH',
        finalDestination: 'BANGLADESH',
        hsCode: '',
        ipNumbers: [],
        ipNumber: '',
        ipQuantity: '',
        ipDate: '',
        marksNo: '',
        noKindPackage: '',
        descriptionGoods: DEFAULT_DESC_GOODS,
        termsDeliveryPayment: 'CPT [PORT OF DISCHARGE], BANGLADESH, BY ROAD, BY TRUCK AGAINST \nIrrevocable at Sight Letter of Credit valid for 90 days & Negotiable within 21 days of Shipment.\nPacking: Export Standard.',
        declaration: DEFAULT_DECLARATION,
        status: 'Active',
        certification: 'Value & Quantity, Country of Origin, Packing',
        packingType: '',
        revisions: [],
        piRevision: '',
        remarks: ''
    });

    const ipNumberRef = useRef(null);
    const piNumberRef = useRef(null);
    const partyRef = useRef(null);
    const exporterRef = useRef(null);
    const productRef = useRef(null);
    const bankRef = useRef(null);
    const issuingBankRef = useRef(null);
    const branchRef = useRef(null);
    const portLoadingRef = useRef(null);
    const portDischargeRef = useRef(null);
    const preCarriageRef = useRef(null);
    const receiptPlaceRef = useRef(null);
    const vesselRef = useRef(null);
    const countryOriginRef = useRef(null);
    const countryFinalDestRef = useRef(null);
    const certificationRef = useRef(null);
    const packingTypeRef = useRef(null);
    const statusRef = useRef(null);
    const invoiceStyleRef = useRef(null);
    const revisePiRef = useRef(null);
    const tenPercentPiRef = useRef(null);

    const initialFilterDropdownState = {
        port: false,
        product: false,
        importer: false,
        exporter: false
    };

    const initialPiFilterState = {
        quickRange: localStorage.getItem('pi_quick_range_default') || 'all',
        selectedMonth: new Date().getMonth() + 1,
        selectedYear: new Date().getFullYear(),
        startDate: '',
        endDate: '',
        port: '',
        productName: '',
        importerName: '',
        exporterName: ''
    };

    const [piFilters, setPiFilters] = useState(initialPiFilterState);

    useEffect(() => {
        try {
            localStorage.removeItem('pi_showIndHsCode_default');
        } catch { }
    }, []);

    useEffect(() => {
        if (piFilters.quickRange && piFilters.quickRange !== 'custom') {
            localStorage.setItem('pi_quick_range_default', piFilters.quickRange);
        }
    }, [piFilters.quickRange]);
    const [showPiFilterPanel, setShowPiFilterPanel] = useState(false);
    const [filterSearchInputs, setFilterSearchInputs] = useState({
        portSearch: '',
        productSearch: '',
        importerSearch: '',
        exporterSearch: ''
    });
    const [filterDropdownOpen, setFilterDropdownOpen] = useState(initialFilterDropdownState);

    const piFilterPanelRef = useRef(null);
    const piFilterButtonRef = useRef(null);
    const portFilterRef = useRef(null);
    const productFilterRef = useRef(null);
    const importerFilterRef = useRef(null);
    const exporterFilterRef = useRef(null);

    const [employeesMap, setEmployeesMap] = useState({});
    const [employeesFullNameMap, setEmployeesFullNameMap] = useState({});
    const [notificationsMap, setNotificationsMap] = useState({});

    const fetchEmployees = async () => {
        try {
            const rawData = await queryClient.fetchQuery({
                queryKey: ['employees', 'lightweight'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/employees?lightweight=true`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            const map = {};
            const fullMap = {};
            rawData.forEach(emp => {
                let d = emp;
                if (emp && emp.data) {
                    if (typeof emp.data === 'string') {
                        try { d = { ...decryptData(emp.data), _id: emp._id }; } catch (e) { }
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
            console.error('Error fetching employees map in PI:', error);
        }
    };

    const getFirstNameFromIdentifier = useCallback((identifier) => {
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
    }, [employeesMap]);

    const getEntryByName = useCallback((entryByCode, entryByName) => {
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
    }, [getFirstNameFromIdentifier]);

    const piEntryDetailsCacheRef = useRef(new Map());

    const getPiEntryDetails = useCallback((record) => {
        if (!record) return { creator: '—', reviser: null, editor: null };

        const cacheKey = record._id ? `${record._id}_${record.updatedAt || record.lastRevisedAt || (record.revisions?.length || 0)}` : null;
        if (cacheKey && piEntryDetailsCacheRef.current.has(cacheKey)) {
            return piEntryDetailsCacheRef.current.get(cacheKey);
        }

        let created = record.entryByName || record.createdByName || record.entryBy || record.createdBy || record.userId || record.username || record.user || record.author || record.addedBy;
        let revised = record.revisedByName || record.revisedBy;
        let edited = record.editedByName || record.editedBy || record.lastEditedByName || record.lastEditedBy || record.updatedByName || record.updatedBy;

        const rawPi = String(record.piNumber || '').trim();
        const cleanPi = rawPi.replace(/\s*\(revised\)/gi, '').trim().toLowerCase();

        // 1. Check revisions history on record
        if (record.revisions && Array.isArray(record.revisions) && record.revisions.length > 0) {
            const lastRev = record.revisions[record.revisions.length - 1];
            if (!revised) revised = lastRev.revisedByName || lastRev.revisedBy || lastRev.entryByName || lastRev.entryBy;
            if (!edited && (lastRev.editedByName || lastRev.editedBy)) edited = lastRev.editedByName || lastRev.editedBy;
            const origRev = record.revisions.find(r => r.reviseNo === 'Original PI') || record.revisions[0];
            if (!created && origRev) {
                created = origRev.entryByName || origRev.entryBy || origRev.createdBy || origRev.createdByName || origRev.revisedByName || origRev.revisedBy;
            }
        }

        // 2. Check notificationsMap
        if (cleanPi && notificationsMap) {
            const notifInfo = notificationsMap[cleanPi] ||
                notificationsMap[rawPi.toLowerCase()] ||
                notificationsMap[Object.keys(notificationsMap).find(k => k === cleanPi || k.includes(cleanPi) || cleanPi.includes(k))];
            if (notifInfo) {
                if (!created && notifInfo.createdByName) created = notifInfo.createdByName;
                if (!revised && notifInfo.revisedByName) revised = notifInfo.revisedByName;
                if (!edited && notifInfo.editedByName) edited = notifInfo.editedByName;
            }
        }

        // 3. Check linked IP records fallback
        if (!created && ipRecords && ipRecords.length > 0) {
            const rawIps = record.ipNumbers || (record.ipNumber ? String(record.ipNumber).split(',') : []);
            const recordIps = (Array.isArray(rawIps) ? rawIps : [rawIps]).map(s => String(s).trim().toLowerCase()).filter(Boolean);
            const matchedIp = ipRecords.find(ip => {
                const ipNum = String(ip.ipNumber || '').trim().toLowerCase();
                return ipNum && recordIps.includes(ipNum);
            });
            if (matchedIp) {
                created = matchedIp.entryByName || matchedIp.entryBy || matchedIp.createdBy || matchedIp.createdByName;
            }
        }

        // 4. Check linked LC records fallback
        if ((!created || !edited) && lcRecords && lcRecords.length > 0 && cleanPi) {
            const matchedLc = lcRecords.find(lc => {
                const lcPi = String(lc.piNumber || lc.piNo || '').trim().toLowerCase();
                return lcPi && (lcPi === cleanPi || lcPi.includes(cleanPi) || cleanPi.includes(lcPi));
            });
            if (matchedLc) {
                if (!created) created = matchedLc.entryByName || matchedLc.entryBy || matchedLc.createdBy || matchedLc.createdByName;
                if (!edited) edited = matchedLc.editedByName || matchedLc.editedBy;
            }
        }

        const resolvedCreator = getEntryByName(created, created);
        const resolvedReviser = revised ? getEntryByName(revised, revised) : null;
        const resolvedEditor = edited ? getEntryByName(edited, edited) : null;

        const result = {
            creator: (resolvedCreator && resolvedCreator !== '—') ? resolvedCreator : (created || '—'),
            reviser: (resolvedReviser && resolvedReviser !== '—') ? resolvedReviser : (revised || null),
            editor: (resolvedEditor && resolvedEditor !== '—') ? resolvedEditor : (edited || null)
        };

        if (cacheKey) {
            piEntryDetailsCacheRef.current.set(cacheKey, result);
        }

        return result;
    }, [notificationsMap, ipRecords, lcRecords, getEntryByName]);

    // Pre-indexed set of LC PI numbers for O(1) instantaneous lookup
    const lcDonePiSet = useMemo(() => {
        const set = new Set();
        if (!Array.isArray(lcRecords) || lcRecords.length === 0) return set;
        for (let i = 0; i < lcRecords.length; i++) {
            const lc = lcRecords[i];
            const mainPi = String(lc.piNo || lc.piNumber || '').replace(' (REVISED)', '').trim().toLowerCase();
            if (mainPi) set.add(mainPi);
            if (Array.isArray(lc.amendments)) {
                for (let j = 0; j < lc.amendments.length; j++) {
                    const amd = lc.amendments[j];
                    const amdPi = String(amd.piNo || amd.piNumber || '').replace(' (REVISED)', '').trim().toLowerCase();
                    if (amdPi) set.add(amdPi);
                }
            }
        }
        return set;
    }, [lcRecords]);

    const checkIsLcDone = useCallback((rec) => {
        if (!rec || !rec.piNumber) return false;
        const cleanPi = String(rec.piNumber).replace(' (REVISED)', '').trim().toLowerCase();
        return cleanPi ? lcDonePiSet.has(cleanPi) : false;
    }, [lcDonePiSet]);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (activeDropdown && !event.target.closest('.dropdown-container')) {
                setActiveDropdown(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown]);

    // Click-outside detection for PI filter panel
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (
                showPiFilterPanel &&
                piFilterPanelRef.current &&
                !piFilterPanelRef.current.contains(event.target) &&
                piFilterButtonRef.current &&
                !piFilterButtonRef.current.contains(event.target)
            ) {
                setShowPiFilterPanel(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showPiFilterPanel]);

    // Click-outside detection for filter dropdowns
    useEffect(() => {
        const handleClickOutside = (event) => {
            const openKey = Object.keys(filterDropdownOpen).find(key => filterDropdownOpen[key]);
            if (!openKey) return;

            let refsToCheck = [];
            if (openKey === 'port') {
                refsToCheck = [portFilterRef];
            } else if (openKey === 'exporter') {
                refsToCheck = [exporterFilterRef];
            } else if (openKey === 'importer') {
                refsToCheck = [importerFilterRef];
            } else if (openKey === 'product') {
                refsToCheck = [productFilterRef];
            }

            const isOutside = refsToCheck.every(ref => !ref.current || !ref.current.contains(event.target));
            if (isOutside) {
                setFilterDropdownOpen(initialFilterDropdownState);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [filterDropdownOpen]);

    const getFilteredOptions = (type) => {
        let options = [];
        let search = '';

        switch (type) {
            case 'piFilterPort':
                options = [...new Set(records.flatMap(r => [r.port, r.portOfDischarge, r.portOfLoading]).map(p => (p || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.portSearch;
                break;
            case 'piFilterExporter':
                options = [...new Set(records.map(r => (r.exporterName || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.exporterSearch;
                break;
            case 'piFilterImporter':
                options = [...new Set(records.map(r => (r.partyName || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.importerSearch;
                break;
            case 'piFilterProduct':
                const prods = [];
                records.forEach(r => {
                    if (r.productName) prods.push(r.productName.trim());
                    if (r.productsList) {
                        r.productsList.forEach(p => {
                            if (p.productName) prods.push(p.productName.trim());
                        });
                    }
                });
                options = [...new Set(prods)].sort();
                search = filterSearchInputs.productSearch;
                break;
            default:
                return [];
        }

        return options.filter(opt => opt.toLowerCase().includes(search.toLowerCase()));
    };

    const fetchMetaData = async (category, setter) => {
        try {
            const response = await axios.get(`${API_BASE_URL}/api/metadata?category=${category}`);
            const data = Array.isArray(response.data) ? response.data : [];
            data.sort((a, b) => (a.value || '').localeCompare(b.value || '', undefined, { sensitivity: 'base', numeric: true }));
            setter(data);
        } catch (error) {
            console.error(`Error fetching meta ${category}:`, error);
        }
    };

    const ensureIpRecordsLoaded = async () => {
        if (ipRecords && ipRecords.length > 0) return ipRecords;
        setIsLoadingIpRecords(true);
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['ip-records'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/ip-records?excludeAttachments=true`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            if (Array.isArray(data) && data.length > 0) {
                setIpRecords(data);
                return data;
            }
        } catch (e) {
            console.error('Error loading IP records:', e);
        } finally {
            setIsLoadingIpRecords(false);
        }
        return [];
    };

    const hasFetchedSupportingRef = useRef(false);

    const fetchSupportingData = useCallback(async (force = false) => {
        if (hasFetchedSupportingRef.current && !force) return;
        hasFetchedSupportingRef.current = true;

        try {
            const [stockData, saleData, notifRes] = await Promise.all([
                queryClient.fetchQuery({
                    queryKey: ['stock'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/stock`).then(r => Array.isArray(r.data) ? r.data : [])
                }).catch(() => []),
                queryClient.fetchQuery({
                    queryKey: ['sales'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/sales`).then(r => Array.isArray(r.data) ? r.data : [])
                }).catch(() => []),
                canShowEntryBy ? axios.get(`${API_BASE_URL}/api/notifications`).catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
            ]);

            const rawStock = Array.isArray(stockData) ? stockData : (Array.isArray(stockData?.data) ? stockData.data : []);
            const decryptedStock = rawStock.map(item => {
                try {
                    let d = item.data ? decryptData(item.data) : item;
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.lcNo) { try { d = decryptData(d.data); } catch (e) { } }
                    return d;
                } catch { return item; }
            });
            setAllStockRecords(decryptedStock);

            const rawSales = Array.isArray(saleData) ? saleData : (Array.isArray(saleData?.data) ? saleData.data : []);
            const decryptedSales = rawSales.map(item => {
                try {
                    let d = item.data ? decryptData(item.data) : item;
                    if (typeof d === 'string') { try { d = decryptData(d); } catch (e) { } }
                    else if (d && d.data && typeof d.data === 'string' && !d.lcNo && !d.saleType) { try { d = decryptData(d.data); } catch (e) { } }
                    return d;
                } catch { return item; }
            });
            setAllSalesRecords(decryptedSales);

            if (canShowEntryBy && notifRes?.data) {
                const rawNotifs = Array.isArray(notifRes.data) ? notifRes.data : [];
                const notifsMap = {};
                rawNotifs.forEach(n => {
                    let d = n;
                    if (n && n.data) {
                        if (typeof n.data === 'string') {
                            try { d = { ...decryptData(n.data), _id: n._id }; } catch (e) { }
                        } else if (typeof n.data === 'object') {
                            d = { ...n.data, _id: n._id };
                        }
                    }
                    const msg = d.message || '';
                    const piMatch = msg.match(/(?:PI\s*(?:No\.?|Number)?:\s*|PI\s*\(\s*(?:No\.?|Number)?:\s*)([A-Za-z0-9\/\-_]+)/i);
                    if (piMatch && piMatch[1]) {
                        const piNum = piMatch[1].trim();
                        let byName = '';
                        const byIdx = msg.lastIndexOf(' by ');
                        if (byIdx !== -1) {
                            byName = msg.substring(byIdx + 4).trim().replace(/\.+$/, '');
                        } else {
                            const byMatch = msg.match(/by\s+([^,\n]+)/i);
                            if (byMatch) byName = byMatch[1].trim().replace(/\.+$/, '');
                        }
                        if (byName) {
                            const cleanPi = piNum.toLowerCase();
                            if (!notifsMap[cleanPi]) notifsMap[cleanPi] = {};
                            const title = (d.title || '').toLowerCase();
                            const msgLower = msg.toLowerCase();
                            if (title.includes('created') || msgLower.includes('created') || msgLower.includes('new pi') || msgLower.includes('added')) {
                                if (!notifsMap[cleanPi].createdByName) notifsMap[cleanPi].createdByName = byName;
                            } else if (title.includes('revised') || msgLower.includes('revised')) {
                                notifsMap[cleanPi].revisedByName = byName;
                            } else if (title.includes('updated') || msgLower.includes('updated') || msgLower.includes('edited')) {
                                notifsMap[cleanPi].editedByName = byName;
                            }
                        }
                    }
                });
                setNotificationsMap(notifsMap);
            }
        } catch (error) {
            console.error('Error fetching supporting data:', error);
        }
    }, [canShowEntryBy]);

    const handleOpenIpDetails = useCallback((ipNumber, piRecord) => {
        if (!ipNumber) return;
        if (!hasFetchedSupportingRef.current) {
            fetchSupportingData(true);
        }
        const cleanNum = String(ipNumber).trim().toLowerCase();
        const cleanDigits = String(ipNumber).replace(/\D/g, '');

        let targetIp = (ipRecords || []).find(ip => {
            const ipNo = String(ip.ipNumber || '').trim().toLowerCase();
            const ipDigits = ipNo.replace(/\D/g, '');
            return ipNo === cleanNum || (cleanDigits && ipDigits && ipDigits === cleanDigits);
        });

        if (!targetIp) {
            targetIp = {
                ipNumber: ipNumber,
                ipParty: piRecord?.partyName || 'M/S. ANI ENTERPRISE',
                productName: piRecord?.productName || (piRecord?.productsList?.[0]?.productName) || '',
                port: piRecord?.port || piRecord?.portOfLoading || piRecord?.portOfDischarge || '',
                openingDate: piRecord?.date || '',
                closeDate: piRecord?.validityDate || '',
                referenceNo: piRecord?.buyerOrderNo || piRecord?.piNumber || '',
                quantity: piRecord?.grandTotalQuantity || piRecord?.quantity || 0,
                status: 'Active',
                isPlaceholder: true
            };
        }

        const resolvedEntryByName = targetIp.entryByName || (targetIp.entryBy && employeesMap[targetIp.entryBy]) || piRecord?.entryByName || (piRecord?.entryBy && employeesMap[piRecord?.entryBy]) || '';

        const enrichedIp = {
            ...targetIp,
            exporterName: targetIp.exporterName || targetIp.exporter || piRecord?.exporterName || '',
            ipParty: targetIp.ipParty || piRecord?.partyName || '',
            productName: targetIp.productName || piRecord?.productName || (piRecord?.productsList?.[0]?.productName) || '',
            port: targetIp.port || piRecord?.port || piRecord?.portOfLoading || piRecord?.portOfDischarge || '',
            openingDate: targetIp.openingDate || piRecord?.date || '',
            closeDate: targetIp.closeDate || piRecord?.validityDate || '',
            referenceNo: targetIp.referenceNo || piRecord?.buyerOrderNo || piRecord?.piNumber || '',
            entryBy: targetIp.entryBy || piRecord?.entryBy || '',
            entryByName: resolvedEntryByName,
            currentPi: piRecord || null,
        };

        setSelectedIpForDetails(enrichedIp);
    }, [ipRecords, employeesMap, fetchSupportingData]);

    const fetchRecords = async (showFullLoading = true) => {
        // Fast instant cache initialization
        const cachedPi = queryClient.getQueryData(['pi']);
        if (cachedPi && Array.isArray(cachedPi) && cachedPi.length > 0) {
            setRecords(cachedPi);
        } else if (showFullLoading) {
            setIsLoading(true);
        }

        const cachedIp = queryClient.getQueryData(['ip-records']);
        if (cachedIp && Array.isArray(cachedIp) && cachedIp.length > 0) {
            setIpRecords(cachedIp);
        }

        const cachedBanks = queryClient.getQueryData(['banks']);
        if (cachedBanks && Array.isArray(cachedBanks) && cachedBanks.length > 0) {
            setBanks(cachedBanks);
        }

        const cachedLc = queryClient.getQueryData(['lc-management']);
        if (cachedLc && Array.isArray(cachedLc) && cachedLc.length > 0) {
            setLcRecords(cachedLc);
        }

        // Kick off IP records immediately in parallel
        queryClient.fetchQuery({
            queryKey: ['ip-records'],
            queryFn: () => axios.get(`${API_BASE_URL}/api/ip-records?excludeAttachments=true`).then(r => Array.isArray(r.data) ? r.data : [])
        }).then(ipData => {
            if (Array.isArray(ipData)) {
                setIpRecords(ipData);
            }
            return ipData;
        }).catch(err => {
            console.error('Error fetching IP records:', err);
            return [];
        });

        // Kick off Banks immediately in parallel
        queryClient.fetchQuery({
            queryKey: ['banks'],
            queryFn: () => axios.get(`${API_BASE_URL}/api/banks`).then(r => Array.isArray(r.data) ? r.data : [])
        }).then(bData => {
            if (Array.isArray(bData)) {
                setBanks(bData);
            }
            return bData;
        }).catch(() => []);

        try {
            // Concurrently fetch PI records and LC records (lightweight and critical for LC Done check)
            const [piRes, lcData] = await Promise.all([
                axios.get(`${API_BASE_URL}/api/pi`),
                queryClient.fetchQuery({
                    queryKey: ['lc-management'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/lc-management`).then(r => Array.isArray(r.data) ? r.data : [])
                }).catch(() => [])
            ]);

            const piData = Array.isArray(piRes.data) ? piRes.data : [];
            setRecords(piData);
            queryClient.setQueryData(['pi'], piData);
            if (Array.isArray(lcData)) {
                setLcRecords(lcData);
            }
        } catch (error) {
            console.error('Error fetching PI records:', error);
        } finally {
            if (showFullLoading) setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchRecords();
        fetchEmployees();
        Promise.all([
            fetchMetaData('preCarriage', setPreCarriages),
            fetchMetaData('receiptPlace', setReceiptPlaces),
            fetchMetaData('vessel', setVessels),
            fetchMetaData('country', setCountries),
            fetchMetaData('certification', setCertifications),
            fetchMetaData('packingType', setPackingTypes)
        ]);

        // Deferred loading of heavy stock, sales, and notifications so initial PI load is instant and non-blocking
        const idleTimer = setTimeout(() => {
            fetchSupportingData();
        }, 2500);

        const socket = getSocket();
        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            console.log('[PI] Real-time event received:', data);
            if (!mod || mod === 'pi' || mod === 'ip-records' || mod === 'ip' || mod === 'lc-management' || mod === 'stock' || mod === 'sales' || mod === 'banks' || mod === 'bank' || mod === 'all') {
                if (mod === 'ip-records' || mod === 'ip' || mod === 'all') {
                    queryClient.invalidateQueries({ queryKey: ['ip-records'] });
                }
                if (mod === 'pi' || mod === 'all') {
                    queryClient.invalidateQueries({ queryKey: ['pi'] });
                }
                fetchRecords(false);
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchRecords(false);
        }, 60000);

        return () => {
            clearTimeout(idleTimer);
            if (socket) {
                socket.off('data_updated', handleRealtimeUpdate);
            }
            window.removeEventListener('erp_data_updated', onCustomEvent);
            clearInterval(pollTimer);
        };
    }, [fetchSupportingData]);

    useEffect(() => {
        if ((showForm || showReviseForm || selectedIpForDetails) && !hasFetchedSupportingRef.current) {
            // Non-blocking trigger so UI card opens instantly without blocking the render loop
            const timer = setTimeout(() => {
                fetchSupportingData(false);
            }, 60);
            return () => clearTimeout(timer);
        }
    }, [showForm, showReviseForm, selectedIpForDetails, fetchSupportingData]);

    // Helpers for IP balance calculation
    const cleanLc = (val) => String(val || '').replace(/\D/g, '');
    const parseNum = (val) => {
        if (val === null || val === undefined) return 0;
        return parseFloat(String(val).replace(/[^0-9.]/g, '')) || 0;
    };

    // Pre-indexed memoized lookups for ultra-fast (sub-millisecond) balance computations
    const productCanonicalMap = useMemo(() => {
        const map = new Map();
        (products || []).forEach(p => {
            const cleanName = (p.name || '').toLowerCase().trim();
            const cleanIp = (p.ipName || '').toLowerCase().trim();
            const canonical = cleanName || cleanIp;
            if (cleanName) map.set(cleanName, canonical);
            if (cleanIp) map.set(cleanIp, canonical);
        });
        return map;
    }, [products]);

    const getCanonicalProduct = useCallback((name) => {
        if (!name) return '';
        const clean = String(name).toLowerCase().trim();
        return productCanonicalMap.get(clean) || clean;
    }, [productCanonicalMap]);

    // Pre-group stock receipts by cleaned LC number (O(N) single pass)
    const stockByLcClean = useMemo(() => {
        const map = new Map();
        (allStockRecords || []).forEach(s => {
            const sLcClean = cleanLc(s.lcNo);
            const status = (s.status || '').toLowerCase();
            if (sLcClean && (status === 'accepted' || status === 'in stock')) {
                let list = map.get(sLcClean);
                if (!list) {
                    list = [];
                    map.set(sLcClean, list);
                }
                list.push(s);
            }
        });
        return map;
    }, [allStockRecords]);

    // Pre-group border sales by cleaned LC numbers (O(N) single pass)
    const salesByLcClean = useMemo(() => {
        const map = new Map();
        (allSalesRecords || []).forEach(s => {
            const status = (s.status || '').toLowerCase();
            const isValidStatus = !status.includes('rejected') && status !== 'requested';
            const sTypeLow = (s.saleType || '').toLowerCase().trim();
            const isBorder = (sTypeLow === 'border' || sTypeLow === 'border sale' || (s.invoiceNo || '').toUpperCase().startsWith('BS') || s.isBorderSale === true) && sTypeLow !== 'general' && sTypeLow !== 'warehouse';
            if (!isValidStatus || !isBorder) return;

            const lcs = new Set();
            if (s.lcNo) lcs.add(cleanLc(s.lcNo));
            if (s.lcNumber) lcs.add(cleanLc(s.lcNumber));
            if (s.lc_no) lcs.add(cleanLc(s.lc_no));
            if (Array.isArray(s.items)) {
                s.items.forEach(i => {
                    if (i.lcNo) lcs.add(cleanLc(i.lcNo));
                    if (Array.isArray(i.brandEntries)) {
                        i.brandEntries.forEach(b => {
                            if (b.lcNo) lcs.add(cleanLc(b.lcNo));
                        });
                    }
                });
            }

            lcs.forEach(lcClean => {
                if (!lcClean) return;
                let list = map.get(lcClean);
                if (!list) {
                    list = [];
                    map.set(lcClean, list);
                }
                list.push(s);
            });
        });
        return map;
    }, [allSalesRecords]);

    // Pre-calculate parsed LC records and their linked clean IPs for fast O(1) set lookups
    const preparedLcs = useMemo(() => {
        return (lcRecords || []).map(lc => {
            const lcId = lc.lcNo || String(lc._id);
            const lcNoClean = cleanLc(lc.lcNo);
            const lcIps = Array.isArray(lc.ipNumbers) && lc.ipNumbers.length > 0
                ? lc.ipNumbers.map(s => cleanLc(s)).filter(Boolean)
                : (lc.ipNo || '').split(',').map(s => cleanLc(s.trim())).filter(Boolean);
            return {
                lc,
                lcId,
                lcNoClean,
                ipSet: new Set(lcIps)
            };
        });
    }, [lcRecords]);

    // Identify active IPs currently selected in either creation form or revise form
    const activeIpNumbers = useMemo(() => {
        const set = new Set();
        if (showForm && Array.isArray(formData.ipNumbers)) {
            formData.ipNumbers.forEach(n => { if (n) set.add(String(n).trim()); });
        }
        if (showReviseForm && Array.isArray(reviseFormData.ipNumbers)) {
            reviseFormData.ipNumbers.forEach(n => { if (n) set.add(String(n).trim()); });
        }
        return set;
    }, [showForm, showReviseForm, formData.ipNumbers, reviseFormData.ipNumbers]);

    // Compute IP Balance: IP Qty - actual consumption (stock receipts + border sales)
    // Compute IP Balance using sequential group consumption per product:
    // IPs with the same product share a pool of actual receipts/sales — fill first IP completely before next.
    const computeIpBalance = useMemo(() => {
        if (!showForm && !showReviseForm) return {};
        if (activeIpNumbers.size === 0) return {};
        const balanceMap = {};

        // Group IPs by product name and track which product groups are needed
        const ipsByProduct = {};
        const neededProductKeys = new Set();

        (ipRecords || []).forEach(ip => {
            const productKey = (ip.productName || '').toLowerCase().trim();
            if (!productKey) {
                if (activeIpNumbers.has(ip.ipNumber)) {
                    balanceMap[ip.ipNumber] = parseNum(ip.quantity) || 0;
                }
                return;
            }
            if (!ipsByProduct[productKey]) ipsByProduct[productKey] = [];
            ipsByProduct[productKey].push(ip);
            if (activeIpNumbers.has(ip.ipNumber)) {
                neededProductKeys.add(productKey);
            }
        });

        if (neededProductKeys.size === 0) return balanceMap;

        const lcRemainingConsumptionMap = {};

        Object.entries(ipsByProduct).forEach(([productKey, ipsGroup]) => {
            if (!neededProductKeys.has(productKey)) return;
            const canonicalKey = getCanonicalProduct(productKey);

            // Sort IPs ascending by numeric IP number: lowest consumed first
            const sortedIps = [...ipsGroup].sort((a, b) => {
                const aNum = parseFloat(cleanLc(a.ipNumber)) || 0;
                const bNum = parseFloat(cleanLc(b.ipNumber)) || 0;
                if (aNum !== bNum) return aNum - bNum;
                return (a.ipNumber || '').localeCompare(b.ipNumber || '');
            });

            // Initialize total consumption for each LC under this product key using pre-indexed collections
            preparedLcs.forEach(({ lcId, lcNoClean }) => {
                if (!lcRemainingConsumptionMap[lcId]) lcRemainingConsumptionMap[lcId] = {};
                if (!lcNoClean) {
                    lcRemainingConsumptionMap[lcId][productKey] = 0;
                    return;
                }

                // Sum unique stock receipts for this LC matching the product name (fast lookup)
                const groupReceiptsMap = {};
                const stockList = stockByLcClean.get(lcNoClean) || [];
                stockList.forEach(s => {
                    const rawDate = s.date || s.receiveDate || s.createdAt || '';
                    const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
                    const groupVal = s.totalLcQuantity || s.billOfEntry || s.totalLcTruck || s.truckNo || s.truck || 'single';
                    const key = `${lcNoClean}_${dateStr}_${groupVal}`;

                    let productQty = 0;
                    if (s.entries && s.entries.length > 0) {
                        productQty = s.entries
                            .filter(item => getCanonicalProduct(item.productName) === canonicalKey)
                            .reduce((iSum, item) => iSum + parseNum(item.inHouseQuantity || item.quantity), 0);
                    } else if (getCanonicalProduct(s.productName) === canonicalKey) {
                        productQty = parseNum(s.inHouseQuantity) || parseNum(s.quantity);
                    }

                    if (productQty > 0) {
                        if (!groupReceiptsMap[key]) {
                            groupReceiptsMap[key] = productQty;
                        } else {
                            groupReceiptsMap[key] += productQty;
                        }
                    }
                });
                let totalConsumption = Object.values(groupReceiptsMap).reduce((sum, qty) => sum + qty, 0);

                // Sum unique border sales for this LC matching the product name (fast lookup)
                const salesList = salesByLcClean.get(lcNoClean) || [];
                salesList.forEach(s => {
                    let productSaleQty = 0;
                    if (s.items && s.items.length > 0) {
                        productSaleQty = s.items
                            .filter(item => getCanonicalProduct(item.productName) === canonicalKey)
                            .reduce((iSum, item) => {
                                const brandSubtotal = (item.brandEntries || []).reduce((bSum, b) => bSum + parseNum(b.quantity), 0);
                                return iSum + (brandSubtotal || parseNum(item.quantity));
                            }, 0);
                    } else if (getCanonicalProduct(s.productName) === canonicalKey) {
                        productSaleQty = parseNum(s.currentTotalQty) || parseNum(s.totalQuantity) || parseNum(s.totalQty) || parseNum(s.qty) || parseNum(s.quantity) || parseNum(s.total);
                    }

                    if (productSaleQty > 0) {
                        totalConsumption += productSaleQty;
                    }
                });

                lcRemainingConsumptionMap[lcId][productKey] = totalConsumption;
            });

            // Distribute sequentially: fill first IP balance, then next... but ONLY from LCs linked to the specific IP
            sortedIps.forEach(ip => {
                const ipQty = parseNum(ip.quantity) || 0;
                const ipNoClean = cleanLc(ip.ipNumber);
                const relatedLcs = preparedLcs.filter(l => l.ipSet.has(ipNoClean));

                let consumed = 0;
                relatedLcs.forEach(({ lcId }) => {
                    const available = lcRemainingConsumptionMap[lcId]?.[productKey] || 0;
                    const toConsume = Math.min(available, ipQty - consumed);
                    consumed += toConsume;
                    if (lcRemainingConsumptionMap[lcId]) {
                        lcRemainingConsumptionMap[lcId][productKey] = Math.max(0, available - toConsume);
                    }
                });

                balanceMap[ip.ipNumber] = ipQty - consumed;
            });
        });

        return balanceMap;
    }, [showForm, showReviseForm, activeIpNumbers, ipRecords, preparedLcs, stockByLcClean, salesByLcClean, getCanonicalProduct]);

    // Compute LC REM (LC Remaining) using sequential IP consumption per product group
    const computeLcBalance = useMemo(() => {
        if (!showForm && !showReviseForm) return {};
        if (activeIpNumbers.size === 0) return {};
        const balanceMap = {};

        // Helper: get LC quantity for a given canonical product key (in Kg)
        const getLcProductQtyInKg = (lc, canonicalKey) => {
            if (Array.isArray(lc.productsList) && lc.productsList.length > 0) {
                const matched = lc.productsList.filter(p =>
                    getCanonicalProduct(p.productName) === canonicalKey
                );
                if (matched.length > 0) {
                    return matched.reduce((sum, p) => sum + (parseNum(p.quantity) * 1000), 0);
                }
            }
            if (getCanonicalProduct(lc.productName) === canonicalKey) {
                return parseNum(lc.quantity) * 1000;
            }
            return 0;
        };

        // Group IPs by product name
        const ipsByProduct = {};
        const neededProductKeys = new Set();

        (ipRecords || []).forEach(ip => {
            const productKey = (ip.productName || '').toLowerCase().trim();
            if (!productKey) {
                if (activeIpNumbers.has(ip.ipNumber)) {
                    balanceMap[ip.ipNumber] = parseNum(ip.quantity) || 0;
                }
                return;
            }
            if (!ipsByProduct[productKey]) ipsByProduct[productKey] = [];
            ipsByProduct[productKey].push(ip);
            if (activeIpNumbers.has(ip.ipNumber)) {
                neededProductKeys.add(productKey);
            }
        });

        if (neededProductKeys.size === 0) return balanceMap;

        const lcRemainingQtyMap = {};
        preparedLcs.forEach(({ lcId }) => {
            lcRemainingQtyMap[lcId] = {};
        });

        Object.entries(ipsByProduct).forEach(([productKey, ipsGroup]) => {
            if (!neededProductKeys.has(productKey)) return;
            const canonicalKey = getCanonicalProduct(productKey);

            // Sort IPs ascending by numeric IP number so first IP is consumed first
            const sortedIps = [...ipsGroup].sort((a, b) => {
                const aNum = parseFloat(cleanLc(a.ipNumber)) || 0;
                const bNum = parseFloat(cleanLc(b.ipNumber)) || 0;
                if (aNum !== bNum) return aNum - bNum;
                return (a.ipNumber || '').localeCompare(b.ipNumber || '');
            });

            // Populate initial LC remaining quantities for this product key
            preparedLcs.forEach(({ lc, lcId }) => {
                lcRemainingQtyMap[lcId][productKey] = getLcProductQtyInKg(lc, canonicalKey);
            });

            // Distribute sequentially, but ONLY from LCs that are linked to the specific IP
            sortedIps.forEach(ip => {
                const ipQty = parseNum(ip.quantity) || 0;
                const ipNoClean = cleanLc(ip.ipNumber);
                const relatedLcs = preparedLcs.filter(l => l.ipSet.has(ipNoClean));

                let consumed = 0;
                relatedLcs.forEach(({ lcId }) => {
                    const available = lcRemainingQtyMap[lcId]?.[productKey] || 0;
                    const toConsume = Math.min(available, ipQty - consumed);
                    consumed += toConsume;
                    if (lcRemainingQtyMap[lcId]) {
                        lcRemainingQtyMap[lcId][productKey] = Math.max(0, available - toConsume);
                    }
                });

                balanceMap[ip.ipNumber] = ipQty - consumed;
            });
        });

        return balanceMap;
    }, [showForm, showReviseForm, activeIpNumbers, ipRecords, preparedLcs, getCanonicalProduct]);


    const calculatedGrandTotalQuantity = useMemo(() => {
        if (!formData.productsList || formData.productsList.length === 0) return 0;
        return formData.productsList.reduce((sum, item) => sum + (parseFloat(item.quantity) || 0), 0);
    }, [formData.productsList]);

    const calculatedGrandTotal = useMemo(() => {
        if (!formData.productsList || formData.productsList.length === 0) return 0;
        return formData.productsList.reduce((sum, item) => {
            const q = parseFloat(item.quantity) || 0;
            const r = parseFloat(item.rate) || 0;
            const f = parseFloat(item.freight) || 0;
            return sum + (q * r) + (q * f);
        }, 0);
    }, [formData.productsList]);

    const normalizeName = (name) => (name || '').toLowerCase().replace(/[.,\s]+/g, ' ').trim();

    const getLastUsedPi = (exporter, importer) => {
        const exp = normalizeName(exporter);
        const imp = normalizeName(importer);
        if (!exp || !imp || !records || records.length === 0) return '';

        const sorted = [...records].sort((a, b) => {
            const dateA = new Date(a.date || 0);
            const dateB = new Date(b.date || 0);
            if (dateB.getTime() !== dateA.getTime()) {
                return dateB - dateA;
            }
            return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        });

        const match = sorted.find(r =>
            normalizeName(r.exporterName) === exp &&
            normalizeName(r.partyName) === imp &&
            r.piNumber && r.piNumber.trim()
        );

        return match ? match.piNumber.replace(/\s*\(REVISED\)/i, '').trim() : '';
    };

    const handleInputChange = (e) => {
        const { name, value, type, checked } = e.target;
        const fieldValue = (type === 'checkbox' || type === 'radio') ? checked : value;
        setFormData(prev => {
            const updated = { ...prev, [name]: fieldValue };
            if (name === 'quantity' || name === 'rate' || name === 'freight') {
                const q = parseFloat(updated.quantity) || 0;
                const r = parseFloat(updated.rate) || 0;
                const f = parseFloat(updated.freight) || 0;

                const amt = q * r;
                const totalFreight = q * f;
                const grandT = amt + totalFreight;

                updated.amount = amt > 0 ? amt.toFixed(2) : '';
                updated.totalFreight = totalFreight > 0 ? totalFreight.toFixed(2) : '';
                updated.grandTotal = grandT > 0 ? grandT.toFixed(2) : '';
                updated.grandTotalQuantity = q > 0 ? q.toFixed(2) : '';
            }

            if (name === 'date' && value) {
                const selectedDate = new Date(value);
                if (!isNaN(selectedDate.getTime())) {
                    selectedDate.setDate(selectedDate.getDate() + 90);
                    updated.validityDate = selectedDate.toISOString().split('T')[0];
                }
            }

            if (name === 'countryFinalDest') {
                updated.finalDestination = value;
                if (updated.termsDeliveryPayment) {
                    updated.termsDeliveryPayment = updated.termsDeliveryPayment.replace(/(CPT\s+[^,]+,\s*)([^,]+)(,)/i, `$1${value.toUpperCase()}$3`);
                }
            }

            if (name === 'portOfDischarge') {
                updated.port = value;
                if (updated.termsDeliveryPayment) {
                    updated.termsDeliveryPayment = updated.termsDeliveryPayment.replace(/CPT\s+([^,]+),/i, `CPT ${value.toUpperCase()},`);
                }
                const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === value.toLowerCase().trim());
                if (matchedPort) {
                    updated.placeOfReceipt = matchedPort.placeOfReceipt || '';
                    if (matchedPort.portOfLoading) {
                        updated.portOfLoading = matchedPort.portOfLoading;
                    }
                }
            }

            if (name === 'piNumber') {
                updated.piNumbers = value.split(',').map(s => s.trim()).filter(Boolean);
            }

            if (!editingId && (name === 'exporterName' || name === 'partyName')) {
                const lastPi = getLastUsedPi(updated.exporterName, updated.partyName);
                if (lastPi && !updated.piNumber) {
                    updated.piNumber = lastPi;
                    updated.piNumbers = [lastPi];
                }
            }

            return updated;
        });
    };

    const handleProductFieldChange = (idx, field, value) => {
        setFormData(prev => {
            const list = [...(prev.productsList || [])];
            list[idx] = { ...list[idx], [field]: value };

            // Recalculate amounts
            const q = parseFloat(list[idx].quantity) || 0;
            const r = parseFloat(list[idx].rate) || 0;
            const f = parseFloat(list[idx].freight) || 0;

            const amt = q * r;
            const totalFreight = q * f;

            list[idx].amount = amt > 0 ? amt.toFixed(2) : '';
            list[idx].totalFreight = totalFreight > 0 ? totalFreight.toFixed(2) : '';

            // Calculate grand total of all products
            let grandTotalVal = 0;
            let grandTotalQuantityVal = 0;
            list.forEach(item => {
                const itemQ = parseFloat(item.quantity) || 0;
                const itemR = parseFloat(item.rate) || 0;
                const itemF = parseFloat(item.freight) || 0;
                grandTotalVal += (itemQ * itemR) + (itemQ * itemF);
                grandTotalQuantityVal += itemQ;
            });

            // Backward compatibility: keep root-level product fields updated with the first product
            const updated = {
                ...prev,
                productsList: list,
                showIndHsCode: list.some(item => item.showIndHsCode === true),
                grandTotal: grandTotalVal > 0 ? grandTotalVal.toFixed(2) : '',
                grandTotalQuantity: grandTotalQuantityVal > 0 ? grandTotalQuantityVal.toFixed(2) : ''
            };

            if (idx === 0) {
                updated.productName = list[0].productName || '';
                updated.hsCode = list[0].hsCode || '';
                updated.quantity = list[0].quantity || '';
                updated.rate = list[0].rate || '';
                updated.amount = list[0].amount || '';
                updated.freight = list[0].freight || '';
                updated.totalFreight = list[0].totalFreight || '';
            }

            return updated;
        });
    };

    const handleAddProduct = () => {
        setFormData(prev => {
            const currentList = prev.productsList || [];
            const updatedList = [
                ...currentList,
                {
                    productName: '',
                    hsCode: currentList.length > 0 ? currentList[0].hsCode : '',
                    quantity: '',
                    rate: '',
                    amount: '',
                    freight: currentList.length > 0 ? currentList[0].freight : '',
                    totalFreight: '',
                    showIndHsCode: false
                }
            ];
            return {
                ...prev,
                productsList: updatedList
            };
        });
    };

    const handleRemoveProduct = (idx) => {
        setFormData(prev => {
            const list = (prev.productsList || []).filter((_, i) => i !== idx);

            // Recalculate grand total
            let grandTotalVal = 0;
            let grandTotalQuantityVal = 0;
            list.forEach(item => {
                const itemQ = parseFloat(item.quantity) || 0;
                const itemR = parseFloat(item.rate) || 0;
                const itemF = parseFloat(item.freight) || 0;
                grandTotalVal += (itemQ * itemR) + (itemQ * itemF);
                grandTotalQuantityVal += itemQ;
            });

            const updated = {
                ...prev,
                productsList: list,
                showIndHsCode: list.some(item => item.showIndHsCode === true),
                grandTotal: grandTotalVal > 0 ? grandTotalVal.toFixed(2) : '',
                grandTotalQuantity: grandTotalQuantityVal > 0 ? grandTotalQuantityVal.toFixed(2) : ''
            };

            // Update root-level fields with the first item
            if (list.length > 0) {
                updated.productName = list[0].productName || '';
                updated.hsCode = list[0].hsCode || '';
                updated.quantity = list[0].quantity || '';
                updated.rate = list[0].rate || '';
                updated.amount = list[0].amount || '';
                updated.freight = list[0].freight || '';
                updated.totalFreight = list[0].totalFreight || '';
            } else {
                updated.productName = '';
                updated.hsCode = '';
                updated.quantity = '';
                updated.rate = '';
                updated.amount = '';
                updated.freight = '';
                updated.totalFreight = '';
            }

            return updated;
        });
    };

    const handleAddQuickPort = async (name) => {
        if (!name) return;
        try {
            await axios.post(`${API_BASE_URL}/api/ports`, { name, isLoadingPort: true });
            if (typeof fetchPorts === 'function') {
                await fetchPorts();
            }
        } catch (error) {
            console.error('Error adding quick port:', error);
            showToast('Failed to add port', 'error');
        }
    };

    const handleAddQuickBank = async (name) => {
        if (!name) return;
        try {
            await axios.post(`${API_BASE_URL}/api/banks`, { bankName: name, isIndian: true });
            await fetchRecords();
        } catch (error) {
            console.error('Error adding quick bank:', error);
            showToast('Failed to add bank', 'error');
        }
    };

    const handleAddQuickMetaData = async (category, value) => {
        const cleanVal = (value || '').trim();
        if (!cleanVal) return;
        try {
            await axios.post(`${API_BASE_URL}/api/metadata`, { category, value: cleanVal });
            if (category === 'preCarriage') fetchMetaData(category, setPreCarriages);
            else if (category === 'receiptPlace') fetchMetaData(category, setReceiptPlaces);
            else if (category === 'vessel') fetchMetaData(category, setVessels);
            else if (category === 'country') fetchMetaData(category, setCountries);
            else if (category === 'certification') fetchMetaData(category, setCertifications);
            else if (category === 'packingType') fetchMetaData(category, setPackingTypes);
            showToast('Option added successfully', 'success');
        } catch (error) {
            console.error(`Error adding quick ${category}:`, error);
            showToast('Failed to add option', 'error');
        }
    };

    const handleDeleteQuickMetaData = async (category, id, value) => {
        if (category === 'certification' && (value || '').trim().toUpperCase() === 'SAFTA') {
            showToast('SAFTA is a permanent certification and cannot be deleted', 'error');
            return;
        }
        if (!window.confirm("Are you sure you want to delete this option?")) return;
        try {
            const matches = (v) => v._id === id || (value && (v.value || '').trim().toLowerCase() === value.trim().toLowerCase());
            if (category === 'preCarriage') setPreCarriages(prev => prev.filter(v => !matches(v)));
            else if (category === 'receiptPlace') setReceiptPlaces(prev => prev.filter(v => !matches(v)));
            else if (category === 'vessel') setVessels(prev => prev.filter(v => !matches(v)));
            else if (category === 'country') setCountries(prev => prev.filter(v => !matches(v)));
            else if (category === 'certification') setCertifications(prev => prev.filter(v => !matches(v)));
            else if (category === 'packingType') setPackingTypes(prev => prev.filter(v => !matches(v)));

            await axios.delete(`${API_BASE_URL}/api/metadata/${id}`);
            if (category === 'preCarriage') fetchMetaData(category, setPreCarriages);
            else if (category === 'receiptPlace') fetchMetaData(category, setReceiptPlaces);
            else if (category === 'vessel') fetchMetaData(category, setVessels);
            else if (category === 'country') fetchMetaData(category, setCountries);
            else if (category === 'certification') fetchMetaData(category, setCertifications);
            else if (category === 'packingType') fetchMetaData(category, setPackingTypes);
            showToast('Option deleted successfully', 'success');
        } catch (error) {
            console.error(`Error deleting quick ${category}:`, error);
            showToast('Failed to delete option', 'error');
            if (category === 'preCarriage') fetchMetaData(category, setPreCarriages);
            else if (category === 'receiptPlace') fetchMetaData(category, setReceiptPlaces);
            else if (category === 'vessel') fetchMetaData(category, setVessels);
            else if (category === 'country') fetchMetaData(category, setCountries);
            else if (category === 'certification') fetchMetaData(category, setCertifications);
            else if (category === 'packingType') fetchMetaData(category, setPackingTypes);
        }
    };

    const handleDeleteQuickBank = async (id) => {
        if (!window.confirm("Are you sure you want to delete this bank?")) return;
        try {
            await axios.delete(`${API_BASE_URL}/api/banks/${id}`);
            await fetchRecords();
        } catch (error) {
            console.error('Error deleting quick bank:', error);
            showToast('Failed to delete bank', 'error');
        }
    };

    const handleDeleteQuickPort = async (id) => {
        if (!window.confirm("Are you sure you want to delete this port?")) return;
        try {
            await axios.delete(`${API_BASE_URL}/api/ports/${id}`);
            if (typeof fetchPorts === 'function') {
                await fetchPorts();
            }
        } catch (error) {
            console.error('Error deleting quick port:', error);
            showToast('Failed to delete port', 'error');
        }
    };

    const handleDropdownSelect = (field, value) => {
        setFormData(prev => {
            const updated = { ...prev, [field]: value };

            if (field === 'bankName') {
                updated.bankName = value;
                const matchedBank = banks.find(b => (typeof b === 'object' && (b.bankName || '').trim().toUpperCase() === (value || '').trim().toUpperCase() && (b.binNo || b.bin || b.binNumber))) || banks.find(b => typeof b === 'object' && (b.bankName || '').trim().toUpperCase() === (value || '').trim().toUpperCase());
                updated.bankBin = (matchedBank?.binNo || matchedBank?.bin || matchedBank?.binNumber || '').toString();
                if (!value) {
                    updated.bankBranch = '';
                    updated.bankAccount = '';
                    updated.bankBin = '';
                    updated.bankLcCommission = '';
                    updated.bankVatOnCommission = '';
                    updated.bankSwiftCharge = '';
                    updated.bankVatOnSwiftCharge = '';
                    updated.bankLcApplicationForm = '';
                    updated.bankMpCharge = '';
                    updated.bankStampCharge = '';
                }
            }

            if (field === 'bankBranch') {
                const branchObj = typeof value === 'object' && value !== null ? value : null;
                const branchName = branchObj ? (branchObj.branch || '') : value;

                if (branchName) {
                    let selectedBranch = branchObj;
                    if (!selectedBranch) {
                        const targetBank = (updated.bankName || prev.bankName || '').trim().toUpperCase();
                        const matchedBanks = banks.filter(b => (b.bankName || '').trim().toUpperCase() === targetBank);
                        for (const b of matchedBanks) {
                            const list = Array.isArray(b.branches) && b.branches.length > 0
                                ? b.branches
                                : (b.branch ? [{ branch: b.branch, accountName: b.accountName, accountNo: b.accountNo, lcCommission: b.lcCommission, vatOnCommission: b.vatOnCommission, swiftCharge: b.swiftCharge, vatOnSwiftCharge: b.vatOnSwiftCharge, lcApplicationForm: b.lcApplicationForm, mpCharge: b.mpCharge, stampCharge: b.stampCharge }] : []);
                            const found = list.find(br => br.branch === branchName);
                            if (found) {
                                selectedBranch = found;
                                break;
                            }
                        }
                    }

                    updated.bankBranch = branchName;
                    if (selectedBranch) {
                        updated.bankAccount = selectedBranch.accountNo || '';
                        updated.bankLcCommission = selectedBranch.lcCommission || '';
                        updated.bankVatOnCommission = selectedBranch.vatOnCommission || '';
                        updated.bankSwiftCharge = selectedBranch.swiftCharge || '';
                        updated.bankVatOnSwiftCharge = selectedBranch.vatOnSwiftCharge || '';
                        updated.bankLcApplicationForm = selectedBranch.lcApplicationForm || '';
                        updated.bankMpCharge = selectedBranch.mpCharge || '';
                        updated.bankStampCharge = selectedBranch.stampCharge || '';
                    }
                } else {
                    updated.bankBranch = '';
                    updated.bankAccount = '';
                    updated.bankLcCommission = '';
                    updated.bankVatOnCommission = '';
                    updated.bankSwiftCharge = '';
                    updated.bankVatOnSwiftCharge = '';
                    updated.bankLcApplicationForm = '';
                    updated.bankMpCharge = '';
                    updated.bankStampCharge = '';
                }
            }

            if (field === 'certification') {
                setCertSearch('');
                const currentCert = prev.certification || '';
                const parts = currentCert.split(',').map(s => s.trim()).filter(Boolean);
                const valueLower = value.toLowerCase();
                const matchedIndex = parts.findIndex(p => p.toLowerCase() === valueLower);
                if (matchedIndex > -1) {
                    // Remove if already selected
                    parts.splice(matchedIndex, 1);
                    updated.certification = parts.join(', ');
                } else {
                    // Add if not selected
                    parts.push(value);
                    updated.certification = parts.join(', ');
                }
            }

            if (field === 'packingType') {
                setPackSearch('');
                const currentPack = prev.packingType || '';
                const parts = currentPack.split(',').map(s => s.trim()).filter(Boolean);
                const valueLower = value.toLowerCase();
                const matchedIndex = parts.findIndex(p => p.toLowerCase() === valueLower);
                if (matchedIndex > -1) {
                    // Remove if already selected
                    parts.splice(matchedIndex, 1);
                    updated.packingType = parts.join(', ');
                } else {
                    // Add if not selected
                    parts.push(value);
                    updated.packingType = parts.join(', ');
                }
            }

            if (field === 'piNumber') {
                const current = (prev.piNumber || '').split(',').map(s => s.trim()).filter(Boolean);
                const valLower = value.toLowerCase();
                const matchedIndex = current.findIndex(p => p.toLowerCase() === valLower);
                let updatedList;
                if (matchedIndex > -1) {
                    current.splice(matchedIndex, 1);
                    updatedList = current;
                } else {
                    updatedList = [...current, value];
                }
                updated.piNumbers = updatedList;
                updated.piNumber = updatedList.join(', ');
            }

            if (field === 'ipNumber') {
                const ip = ipRecords.find(i => i.ipNumber === value);
                if (ip) {
                    const currentIpNumbers = [...(prev.ipNumbers || [])];
                    const alreadySelected = currentIpNumbers.includes(value);

                    if (alreadySelected) {
                        // Remove IP and its product
                        const removedIndex = currentIpNumbers.indexOf(value);
                        currentIpNumbers.splice(removedIndex, 1);
                        updated.ipNumbers = currentIpNumbers;

                        // Remove corresponding product from productsList
                        const currentProducts = [...(prev.productsList || [])];
                        const prodIdx = currentProducts.findIndex(p => p._fromIp === value);
                        if (prodIdx > -1) {
                            currentProducts.splice(prodIdx, 1);
                        }
                        if (currentProducts.length === 0) {
                            currentProducts.push({ productName: '', hsCode: '', quantity: '', rate: '', amount: '', freight: '', totalFreight: '', showIndHsCode: false });
                        }
                        updated.productsList = currentProducts;
                    } else {
                        // Add IP and its product
                        currentIpNumbers.push(value);
                        updated.ipNumbers = currentIpNumbers;

                        const product = products.find(p => (p.ipName || p.name) === ip.productName);
                        const hCode = product ? (product.hsCode || '') : '';
                        const hCodeInd = product ? (product.hsCodeInd || '') : '';

                        const newProduct = {
                            productName: ip.productName || '',
                            hsCode: hCode,
                            hsCodeInd: hCodeInd,
                            quantity: '',
                            rate: '',
                            amount: '',
                            freight: '',
                            totalFreight: '',
                            showIndHsCode: false,
                            _fromIp: value
                        };

                        const currentProducts = [...(prev.productsList || [])];
                        // Skip adding product if same product name already exists
                        const productAlreadyExists = currentProducts.some(p =>
                            (p.productName || '').toLowerCase().trim() === (ip.productName || '').toLowerCase().trim()
                        );
                        if (productAlreadyExists) {
                            // Don't add duplicate product row; keep existing list
                            updated.productsList = currentProducts;
                        } else if (currentProducts.length === 1 && !currentProducts[0].productName) {
                            // Replace empty placeholder row
                            updated.productsList = [newProduct];
                        } else {
                            updated.productsList = [...currentProducts, newProduct];
                        }

                        // Auto-fill party info and port info from the first selected IP
                        if (currentIpNumbers.length === 1) {
                            updated.partyName = ip.ipParty || '';
                            const importer = importers.find(i => i.name === ip.ipParty);
                            if (importer) {
                                updated.partyAddress = importer.address || '';
                                updated.partyContact = importer.phone || '';
                            }
                            if (ip.port) {
                                updated.portOfDischarge = ip.port;
                                updated.port = ip.port;
                                if (updated.termsDeliveryPayment) {
                                    updated.termsDeliveryPayment = updated.termsDeliveryPayment.replace(/CPT\s+([^,]+),/i, `CPT ${ip.port.toUpperCase()},`);
                                }
                                const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === ip.port.toLowerCase().trim());
                                if (matchedPort) {
                                    updated.placeOfReceipt = matchedPort.placeOfReceipt || '';
                                    if (matchedPort.portOfLoading) {
                                        updated.portOfLoading = matchedPort.portOfLoading;
                                    }
                                }
                            }
                            if (ip.portOfLoading) {
                                updated.portOfLoading = ip.portOfLoading;
                            }
                        } else if (!updated.portOfLoading) {
                            if (ip.portOfLoading) {
                                updated.portOfLoading = ip.portOfLoading;
                            } else if (ip.port) {
                                const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === ip.port.toLowerCase().trim());
                                if (matchedPort && matchedPort.portOfLoading) {
                                    updated.portOfLoading = matchedPort.portOfLoading;
                                }
                            }
                        }
                    }

                    // Update ipNumber as comma-separated for backward compat
                    updated.ipNumber = updated.ipNumbers.join(', ');

                    // Sum all selected IPs' quantities
                    let totalIpQty = 0;
                    updated.ipNumbers.forEach(ipNum => {
                        const rec = ipRecords.find(i => i.ipNumber === ipNum);
                        if (rec) totalIpQty += parseFloat(rec.quantity) || 0;
                    });
                    updated.ipQuantity = totalIpQty > 0 ? totalIpQty.toString() : '';

                    // Use latest closing date
                    let latestDate = '';
                    updated.ipNumbers.forEach(ipNum => {
                        const rec = ipRecords.find(i => i.ipNumber === ipNum);
                        if (rec && rec.closeDate && rec.closeDate > latestDate) {
                            latestDate = rec.closeDate;
                        }
                    });
                    updated.ipDate = latestDate;

                    // Sync root-level fields from first product
                    const firstProd = (updated.productsList || [])[0];
                    if (firstProd) {
                        updated.productName = firstProd.productName || '';
                        updated.hsCode = firstProd.hsCode || '';
                    }
                }
                setIpSearch('');
            }

            if (field === 'exporterName') {
                const exporter = exporters.find(e => e.name === value);
                if (exporter) {
                    updated.exporterAddress = exporter.address || '';
                    updated.exporterContact = exporter.phone || '';
                    updated.exporterEmail = exporter.email || '';
                }
            }

            if (field === 'partyName') {
                const importer = importers.find(i => i.name === value);
                if (importer) {
                    updated.partyAddress = importer.address || '';
                    updated.partyContact = importer.phone || '';
                }
            }

            if (field === 'productName') {
                const product = products.find(p => (p.ipName || p.name) === value);
                if (product) {
                    updated.hsCode = product.hsCode || '';
                }
            }

            if (field === 'invoiceStyle') {
                if (value === 'Style 2 AAS') {
                    updated.descriptionGoods = "TRANSHIPMENT: ALLOWED\nPARTIAL SHIPMENT: ALLOWED";
                    updated.declaration = STYLE2_DECLARATION;
                } else {
                    updated.descriptionGoods = DEFAULT_DESC_GOODS;
                    updated.declaration = DEFAULT_DECLARATION;
                }
            }

            if (field === 'portOfDischarge') {
                updated.port = value;
                if (updated.termsDeliveryPayment) {
                    updated.termsDeliveryPayment = updated.termsDeliveryPayment.replace(/CPT\s+([^,]+),/i, `CPT ${value.toUpperCase()},`);
                }
                const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === value.toLowerCase().trim());
                if (matchedPort) {
                    updated.placeOfReceipt = matchedPort.placeOfReceipt || '';
                    if (matchedPort.portOfLoading) {
                        updated.portOfLoading = matchedPort.portOfLoading;
                    }
                }
            }

            if (field === 'countryFinalDest') {
                updated.finalDestination = value;
                if (updated.termsDeliveryPayment) {
                    updated.termsDeliveryPayment = updated.termsDeliveryPayment.replace(/(CPT\s+[^,]+,\s*)([^,]+)(,)/i, `$1${value.toUpperCase()}$3`);
                }
            }

            if (!editingId && (field === 'exporterName' || field === 'partyName' || field === 'ipNumber')) {
                const lastPi = getLastUsedPi(updated.exporterName, updated.partyName);
                if (lastPi) {
                    updated.piNumber = lastPi;
                }
            }

            return updated;
        });
        if (field !== 'certification' && field !== 'packingType') {
            setActiveDropdown(null);
            setHighlightedIndex(-1);
        }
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
                const value = (selected && selected.branch !== undefined) ? selected : (selected.ipName || selected.name || selected.value || selected.bankName || selected.ipNumber || selected);

                if (dropdownId.startsWith('product_')) {
                    const idx = parseInt(dropdownId.split('_')[1]);
                    handleProductFieldChange(idx, 'productName', value);
                    handleProductFieldChange(idx, 'hsCode', selected.hsCode || '');
                    handleProductFieldChange(idx, 'hsCodeInd', selected.hsCodeInd || '');
                    setActiveDropdown(null);
                    setHighlightedIndex(-1);
                } else if (dropdownId === 'reviseIpNumber') {
                    handleReviseIpSelectToggle(value);
                } else {
                    handleDropdownSelect(field || dropdownId, value);
                }
            }
        } else if (e.key === 'Escape') {
            setActiveDropdown(null);
        }
    };

    const getSortedPackingTypes = (searchTerm = '') => {
        const defaultPacks = [
            { _id: 'default-ppbags', value: 'Export Standard P.P Bags', isDefault: true },
            { _id: 'default-gunnybags', value: 'Gunny Bags', isDefault: true },
            { _id: 'default-jutebags', value: 'Jute Bags', isDefault: true }
        ];
        const merged = [...defaultPacks];
        packingTypes.forEach(pack => {
            if (!merged.some(d => d.value.toLowerCase() === pack.value.toLowerCase())) {
                merged.push(pack);
            }
        });
        return merged
            .filter(v => !searchTerm || v.value.toLowerCase().includes(searchTerm.toLowerCase()))
            .sort((a, b) => (a.value || '').localeCompare(b.value || '', undefined, { sensitivity: 'base', numeric: true }));
    };

    const getSortedCertifications = (searchTerm = '') => {
        const defaultCerts = [
            { _id: 'default-packing', value: 'Packing', isDefault: true },
            { _id: 'default-valqty', value: 'Value & Quantity', isDefault: true },
            { _id: 'default-coo', value: 'Country of Origin', isDefault: true },
            { _id: 'default-safta', value: 'SAFTA', isDefault: true }
        ];
        const merged = [...defaultCerts];
        certifications.forEach(cert => {
            if (!merged.some(d => d.value.toLowerCase() === cert.value.toLowerCase())) {
                merged.push(cert);
            }
        });
        return merged
            .filter(v => !searchTerm || v.value.toLowerCase().includes(searchTerm.toLowerCase()))
            .sort((a, b) => (a.value || '').localeCompare(b.value || '', undefined, { sensitivity: 'base', numeric: true }));
    };

    const getEmptyFieldsForPi = (data) => {
        const empty = [];
        const check = (val, label) => {
            if (val === undefined || val === null || String(val).trim() === '') {
                empty.push(label);
            }
        };

        // Basic & Identification
        check(data.date, 'Date');
        check(data.validityDate, 'Validity Date');
        check(data.piNumber, 'PI Number');
        if ((!data.ipNumbers || data.ipNumbers.length === 0) && (!data.ipNumber || String(data.ipNumber).trim() === '')) {
            empty.push('IP Search & Selection');
        }

        // Exporter Details
        check(data.exporterName, 'Exporter Name');
        check(data.exporterAddress, 'Exporter Address');
        check(data.exporterContact, 'Exporter Contact');

        // Importer / Party Details
        check(data.partyName, 'Importer / Party Name');
        check(data.partyAddress, 'Importer Address');
        check(data.partyContact, 'Importer Contact');

        // Shipping & Transport Details
        check(data.preCarriageBy, 'Pre-Carriage By');
        check(data.placeOfReceipt, 'Place of Receipt');
        check(data.vesselFlightNo, 'Vessel / Flight No');
        check(data.portOfLoading, 'Port of Loading');
        check(data.portOfDischarge, 'Port of Discharge');
        check(data.finalDestination, 'Final Destination / Port');
        check(data.countryOrigin, 'Country of Origin');
        check(data.countryFinalDest, 'Country of Final Destination');
        check(data.indianBank, 'Advising Bank (Indian Bank)');

        // Products List
        const products = data.productsList || [];
        if (products.length === 0) {
            empty.push('Products (At least one product required)');
        } else {
            products.forEach((p, idx) => {
                const prefix = products.length > 1 ? `Product #${idx + 1} ` : 'Product ';
                if (!p.productName || String(p.productName).trim() === '') {
                    empty.push(`${prefix}Name`);
                }
                if (!p.quantity || String(p.quantity).trim() === '' || parseFloat(p.quantity) <= 0) {
                    empty.push(`${prefix}Quantity`);
                }
                if (!p.rate || String(p.rate).trim() === '' || parseFloat(p.rate) <= 0) {
                    empty.push(`${prefix}Rate`);
                }
            });
        }

        // Additional Settings & Styles
        check(data.certification, 'Certification');
        const certList = (data.certification || '').split(',').map(s => s.trim().toLowerCase());
        if (!certList.includes('safta')) {
            empty.push('SAFTA');
        }
        check(data.packingType, 'Packing Type');
        check(data.invoiceStyle, 'Invoice Style');

        // Bank Details
        check(data.bankName, 'Issuing Bank');
        check(data.bankBranch, 'Branch');
        check(data.bankAccount, 'Account Number');
        check(data.bankMargin, 'Margin');

        // Description, Terms & Declaration
        check(data.descriptionGoods, 'Description of Goods');
        check(data.termsDeliveryPayment, 'Terms of Delivery and Payment');
        check(data.declaration, 'Declaration');
        check(data.status, 'Status');

        return empty;
    };

    const executeSubmit = async (finalPiNumbers) => {
        setIsSubmitting(true);
        setSubmitStatus(null);

        const marginNumForMtdr = parseFloat(formData.bankMargin);
        const mtdrCalculated = !isNaN(marginNumForMtdr) ? Math.max(0, +(100 - marginNumForMtdr).toFixed(2)) : 100;

        const normalizedProductsList = (formData.productsList || []).map(p => {
            const pNameNorm = String(p?.productName || '').trim().toLowerCase();
            let hsCodeInd = p?.hsCodeInd || '';
            if (!hsCodeInd && pNameNorm && Array.isArray(products) && products.length > 0) {
                const matchedMaster = products.find(mp =>
                    String(mp?.ipName || '').trim().toLowerCase() === pNameNorm ||
                    String(mp?.name || '').trim().toLowerCase() === pNameNorm
                );
                if (matchedMaster?.hsCodeInd) hsCodeInd = matchedMaster.hsCodeInd;
            }
            return {
                ...p,
                hsCodeInd,
                showIndHsCode: p?.showIndHsCode === true
            };
        });
        const anyIndHsEnabled = normalizedProductsList.some(p => p.showIndHsCode === true);
        const syncedRevisions = Array.isArray(formData.revisions) && formData.revisions.length > 0
            ? formData.revisions.map(rev => {
                if (!Array.isArray(rev?.productsList) || rev.productsList.length === 0) return rev;
                const syncedRevProducts = mergeRevisionIndHsCode(
                    rev.productsList,
                    { productsList: normalizedProductsList, showIndHsCode: anyIndHsEnabled },
                    products
                );
                return {
                    ...rev,
                    productsList: syncedRevProducts,
                    showIndHsCode: syncedRevProducts.some(p => p.showIndHsCode === true)
                };
            })
            : formData.revisions;

        const submissionData = {
            ...formData,
            productsList: normalizedProductsList,
            revisions: syncedRevisions,
            mtdrValue: formData.mtdr ? mtdrCalculated : '',
            piNumbers: finalPiNumbers,
            piNumber: finalPiNumbers.join(', '),
            showIndHsCode: anyIndHsEnabled,
            grandTotal: calculatedGrandTotal > 0 ? calculatedGrandTotal.toFixed(2) : '',
            grandTotalQuantity: calculatedGrandTotalQuantity > 0 ? calculatedGrandTotalQuantity.toFixed(2) : '',
            entryBy: editingId ? (formData.entryBy || currentUser?.username || currentUser?.id || currentUser?.employeeId || '') : (currentUser?.username || currentUser?.id || currentUser?.employeeId || ''),
            entryByName: editingId ? (formData.entryByName || currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || '') : (currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || ''),
            ...(editingId ? {
                editedBy: currentUser?.username || currentUser?.id || currentUser?.employeeId || '',
                editedByName: currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || '',
                lastEditedAt: new Date().toISOString()
            } : {})
        };

        // Capture IP Balance + LC REM snapshots at the moment of FIRST creation.
        // When editing, preserve existing snapshots and only add for newly added IPs.
        if (!editingId) {
            const ipSnapshots = {};
            (formData.ipNumbers || []).forEach(ipNum => {
                const bal = computeIpBalance[ipNum];
                const rem = computeLcBalance[ipNum];
                ipSnapshots[ipNum] = {
                    ipBalance: bal !== undefined ? bal : null,
                    lcRem: rem !== undefined ? rem : null
                };
            });
            submissionData.ipSnapshots = ipSnapshots;
        } else {
            // Preserve original snapshots; add entries for any newly added IPs
            const existingSnapshots = formData.ipSnapshots || {};
            const mergedSnapshots = { ...existingSnapshots };
            (formData.ipNumbers || []).forEach(ipNum => {
                if (!(ipNum in mergedSnapshots)) {
                    const bal = computeIpBalance[ipNum];
                    const rem = computeLcBalance[ipNum];
                    mergedSnapshots[ipNum] = {
                        ipBalance: bal !== undefined ? bal : null,
                        lcRem: rem !== undefined ? rem : null
                    };
                }
            });
            submissionData.ipSnapshots = mergedSnapshots;
        }

        try {
            const url = editingId
                ? `${API_BASE_URL}/api/pi/${editingId}`
                : `${API_BASE_URL}/api/pi`;

            if (editingId) {
                submissionData.isOriginalPi = true;
                submissionData.piTargetType = 'Original PI';
                submissionData.actionType = 'UPDATE_ORIGINAL';
                await axios.put(url, submissionData);

                // Add persistent notification for PI Update
                if (addNotification) {
                    addNotification(
                        'PI Record Updated',
                        `PI No: ${formData.piNumber} has been updated by ${currentUser?.name || currentUser?.username}.`,
                        ['Admin', 'Incharge', 'Border Manager', 'LC Manager', 'Data Entry']
                    );
                }
            } else {
                await axios.post(url, submissionData);

                // Add persistent notification for management roles
                if (addNotification) {
                    addNotification(
                        'New PI Created',
                        `A new Proforma Invoice (PI No: ${formData.piNumber}) has been created for ${formData.partyName || 'N/A'} by ${currentUser?.name || currentUser?.username}.`,
                        ['Admin', 'Incharge', 'Border Manager', 'LC Manager', 'Data Entry']
                    );
                }
            }
            setSubmitStatus('success');
            showToast(editingId ? 'PI updated successfully!' : 'PI created successfully!', 'success');

            // Automatically generate PI PDF and Bank Application Letter PDF
            try {
                const enrichedForPdf = { ...submissionData };
                if (!enrichedForPdf.exporterAddress || !enrichedForPdf.exporterEmail || !enrichedForPdf.exporterSignature) {
                    const exp = exporters?.find(e => e.name === enrichedForPdf.exporterName);
                    if (exp) {
                        enrichedForPdf.exporterAddress = enrichedForPdf.exporterAddress || exp.address;
                        enrichedForPdf.exporterContact = enrichedForPdf.exporterContact || exp.phone;
                        enrichedForPdf.exporterEmail = enrichedForPdf.exporterEmail || exp.email;
                        enrichedForPdf.exporterSignature = enrichedForPdf.exporterSignature || exp.signature;
                        enrichedForPdf.exporterSeal = enrichedForPdf.exporterSeal || exp.seal;
                    }
                }
                if (!enrichedForPdf.partyAddress || !enrichedForPdf.partyEmail || !enrichedForPdf.partySignature) {
                    const imp = importers?.find(i => i.name === enrichedForPdf.partyName);
                    if (imp) {
                        enrichedForPdf.partyAddress = enrichedForPdf.partyAddress || imp.address;
                        enrichedForPdf.partyContact = enrichedForPdf.partyContact || imp.phone;
                        enrichedForPdf.partyEmail = enrichedForPdf.partyEmail || imp.email;
                        enrichedForPdf.partySignature = enrichedForPdf.partySignature || imp.signature;
                    }
                }
                if (enrichedForPdf.invoiceStyle === 'Style 2 AAS' || enrichedForPdf.invoiceStyle === 'Style 3') {
                    generatePI2PDF(enrichedForPdf);
                } else {
                    generatePIPDF(enrichedForPdf);
                }
            } catch (pdfErr) {
                console.error('Error auto-generating PDF:', pdfErr);
            }

            queryClient.invalidateQueries({ queryKey: ['pi'] });
            setShowForm(false);
            resetForm();
            fetchRecords(false);
        } catch (error) {
            console.error('Error saving PI record:', error);
            setSubmitStatus('error');
            const errorMsg = error.response?.data?.message || 'Error saving PI record';
            showToast(errorMsg, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSubmit = async (e) => {
        if (e && e.preventDefault) e.preventDefault();

        // Check for duplicate PI Number
        const finalPiNumbers = (formData.piNumber || '').split(',').map(s => s.trim()).filter(Boolean);

        if (finalPiNumbers.length > 0) {
            const isDuplicate = records.some(r => {
                if (r._id === editingId) return false;
                const otherList = (r.piNumbers && r.piNumbers.length > 0)
                    ? r.piNumbers
                    : (r.piNumber ? r.piNumber.split(',').map(s => s.trim()).filter(Boolean) : []);
                const otherLower = otherList.map(s => s.toLowerCase());
                return finalPiNumbers.some(p => otherLower.includes(p.toLowerCase()));
            });

            if (isDuplicate) {
                showToast("Duplicate PI Number detected! Each PI must have a unique number.", "error");
                setIsSubmitting(false);
                return;
            }
        }

        // Validate product quantities against TOTAL LC REM (sum across all IPs with same product)
        const productsToValidate = formData.productsList || [];
        const ipNumbersToValidate = formData.ipNumbers || [];
        for (const item of productsToValidate) {
            if (!item.productName || !item.quantity) continue;
            const itemQty = parseFloat(item.quantity) || 0;
            if (itemQty <= 0) continue;

            // When EDITING: we only validate the increased quantity against LC REM
            let oldQty = 0;
            if (editingId) {
                const origRecord = records.find(r => r._id === editingId);
                if (origRecord) {
                    const origList = getPiProductsList(origRecord);
                    const origItem = origList.find(p =>
                        (p.productName || '').toLowerCase().trim() === (item.productName || '').toLowerCase().trim()
                    );
                    oldQty = parseFloat(origItem?.quantity) || 0;
                }
            }
            const increasedQty = Math.max(0, itemQty - oldQty);
            if (increasedQty <= 0) continue; // Not increased — skip LC REM check

            // Find ALL selected IPs that share the same product name
            const matchingIpNums = ipNumbersToValidate.filter(num => {
                const rec = ipRecords.find(r => r.ipNumber === num);
                return rec && (rec.productName || '').toLowerCase().trim() === (item.productName || '').toLowerCase().trim();
            });

            if (matchingIpNums.length > 0) {
                // Sum LC REM for all matching IPs
                const totalLcRem = matchingIpNums.reduce((sum, num) => {
                    const lcRem = computeLcBalance[num];
                    return sum + (lcRem !== undefined ? lcRem : 0);
                }, 0);

                if (increasedQty > totalLcRem) {
                    const ipList = matchingIpNums.join(', ');
                    showToast(
                        `⚠️ Warning: Product "${item.productName}" increased quantity (${increasedQty.toLocaleString()} Kg) exceeds combined LC REM (${totalLcRem.toLocaleString('en-US')} Kg) across IP(s): ${ipList}. Please reduce the quantity before saving.`,
                        'error'
                    );
                    return;
                }
            }
        }

        // Check for empty fields
        const emptyFields = getEmptyFieldsForPi(formData);

        if (emptyFields.length > 0) {
            setEmptyFieldsModal({
                isOpen: true,
                emptyFields,
                onConfirm: () => {
                    setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null });
                    executeSubmit(finalPiNumbers);
                }
            });
            return;
        }

        executeSubmit(finalPiNumbers);
    };

    const resetForm = () => {
        setFormData({
            date: '',
            validityDate: '',
            piNumbers: [],
            piNumber: '',
            partyName: '',
            partyAddress: '',
            partyContact: '',
            exporterName: '',
            exporterAddress: '',
            exporterContact: '',
            exporterEmail: '',
            productName: '',
            quantity: '',
            rate: '',
            amount: '',
            freight: '',
            totalFreight: '',
            grandTotal: '',
            grandTotalQuantity: '',
            showIndHsCode: false,
            productsList: [{ productName: '', hsCode: '', quantity: '', rate: '', amount: '', freight: '', totalFreight: '', showIndHsCode: false }],
            port: '',
            placeOfReceipt: '',
            portOfLoading: 'ANY PLACE OF INDIA',
            portOfDischarge: '',
            indianBank: 'ICICI BANK LTD. KOLKATA.',
            bankName: '',
            bankBranch: '',
            bankAccount: '',
            bankBin: '',
            bankMargin: '',
            mtdr: false,
            mtdrValue: '',
            lcBillEnabled: true,
            bankLcCommission: '',
            bankVatOnCommission: '',
            bankSwiftCharge: '',
            bankVatOnSwiftCharge: '',
            bankLcApplicationForm: '',
            bankMpCharge: '',
            bankStampCharge: '',
            buyerOrderNo: '',
            buyerOrderDate: '',
            otherReferences: '',
            buyerName: '',
            preCarriageBy: 'ROAD',
            placeOfReceiptByPreCarrier: '',
            vesselFlightNo: 'BY TRUCK',
            countryOrigin: 'INDIA',
            countryFinalDest: 'BANGLADESH',
            finalDestination: 'BANGLADESH',
            hsCode: '0806.10.90',
            ipNumbers: [],
            ipNumber: '',
            ipQuantity: '',
            ipDate: '',
            marksNo: '',
            noKindPackage: '',
            descriptionGoods: DEFAULT_DESC_GOODS,
            termsDeliveryPayment: 'CPT BHOMRA, BANGLADESH, BY ROAD, BY TRUCK AGAINST 100% Confirm Irrevocable at Sight Letter of Credit valid for 90 days & Negotiable within 21 days of Shipment.\nPacking: Export Standard.',
            declaration: DEFAULT_DECLARATION,
            status: 'Active',
            invoiceStyle: 'Style 1 SAA',
            certification: 'Value & Quantity, Country of Origin, Packing',
            packingType: '',
            revisions: [],
            piRevision: '',
            remarks: '',
            entryBy: '',
            entryByName: '',
            editedBy: '',
            editedByName: '',
            lastEditedAt: ''
        });
        setEditingId(null);
        setAutoFilledPair({ exp: '', imp: '' });
        setSubmitStatus(null);
        setCertSearch('');
        setIpSearch('');
        setEmptyFieldsModal({ isOpen: false, emptyFields: [], onConfirm: null });
    };

    const handleEdit = useCallback((record) => {
        if (!hasFetchedSupportingRef.current) {
            fetchSupportingData(true);
        }
        const loadedList = record.productsList && record.productsList.length > 0
            ? record.productsList.map(p => ({ ...p, showIndHsCode: p.showIndHsCode !== undefined ? p.showIndHsCode === true : false }))
            : [{
                productName: record.productName || '',
                hsCode: record.hsCode || '',
                hsCodeInd: record.hsCodeInd || '',
                quantity: record.quantity || '',
                rate: record.rate || '',
                amount: record.amount || '',
                freight: record.freight || '',
                totalFreight: record.totalFreight || '',
                showIndHsCode: record.showIndHsCode !== undefined ? record.showIndHsCode === true : false
            }];

        const parsedIpNumbers = record.ipNumbers || (record.ipNumber ? record.ipNumber.split(',').map(s => s.trim()).filter(Boolean) : []);
        const parsedPiNumbers = (record.piNumbers && Array.isArray(record.piNumbers) && record.piNumbers.length > 0)
            ? record.piNumbers
            : (record.piNumber ? record.piNumber.split(',').map(s => s.trim()).filter(Boolean) : []);

        setFormData({
            date: record.date || '',
            validityDate: record.validityDate || '',
            piNumbers: parsedPiNumbers,
            piNumber: record.piNumber || parsedPiNumbers.join(', '),
            partyName: record.partyName || '',
            partyAddress: record.partyAddress || '',
            partyContact: record.partyContact || '',
            exporterName: record.exporterName || '',
            exporterAddress: record.exporterAddress || '',
            exporterContact: record.exporterContact || '',
            exporterEmail: record.exporterEmail || '',
            productName: record.productName || '',
            quantity: record.quantity || '',
            rate: record.rate || '',
            amount: record.amount || '',
            freight: record.freight || '',
            totalFreight: record.totalFreight || '',
            grandTotal: record.grandTotal || '',
            grandTotalQuantity: record.grandTotalQuantity || '',
            showIndHsCode: loadedList.some(p => p.showIndHsCode === true),
            productsList: loadedList,
            port: record.port || '',
            placeOfReceipt: record.placeOfReceipt || '',
            portOfLoading: record.portOfLoading || '',
            portOfDischarge: record.portOfDischarge || '',
            indianBank: record.indianBank || '',
            bankName: record.bankName || '',
            bankBranch: record.bankBranch || '',
            bankAccount: record.bankAccount || record.accountNo || '',
            bankBin: record.bankBin || '',
            bankMargin: record.bankMargin || '',
            mtdr: record.mtdr || false,
            mtdrValue: record.mtdrValue !== undefined ? record.mtdrValue : '',
            lcBillEnabled: record.lcBillEnabled !== undefined ? record.lcBillEnabled : true,
            bankLcCommission: record.bankLcCommission || '',
            bankVatOnCommission: record.bankVatOnCommission || '',
            bankSwiftCharge: record.bankSwiftCharge || '',
            bankVatOnSwiftCharge: record.bankVatOnSwiftCharge || '',
            bankLcApplicationForm: record.bankLcApplicationForm || '',
            bankMpCharge: record.bankMpCharge || '',
            bankStampCharge: record.bankStampCharge || '',
            buyerOrderNo: record.buyerOrderNo || '',
            buyerOrderDate: record.buyerOrderDate || '',
            otherReferences: record.otherReferences || '',
            buyerName: record.buyerName || '',
            preCarriageBy: record.preCarriageBy || 'ROAD',
            placeOfReceiptByPreCarrier: record.placeOfReceiptByPreCarrier || '',
            vesselFlightNo: record.vesselFlightNo || 'BY TRUCK',
            countryOrigin: record.countryOrigin || 'INDIA',
            countryFinalDest: record.countryFinalDest || 'BANGLADESH',
            finalDestination: record.finalDestination || 'BANGLADESH',
            hsCode: record.hsCode || '0806.10.90',
            ipNumbers: parsedIpNumbers,
            ipNumber: record.ipNumber || '',
            ipQuantity: record.ipQuantity || '',
            ipDate: record.ipDate || '',
            marksNo: record.marksNo || '',
            noKindPackage: record.noKindPackage || '',
            descriptionGoods: record.descriptionGoods || '',
            termsDeliveryPayment: record.termsDeliveryPayment || 'CPT BHOMRA, BANGLADESH, BY ROAD, BY TRUCK AGAINST 100% Confirm Irrevocable at Sight Letter of Credit valid for 90 days & Negotiable within 21 days of Shipment.\nPacking: Export Standard.',
            declaration: record.declaration || DEFAULT_DECLARATION,
            status: record.status || 'Active',
            invoiceStyle: record.invoiceStyle || 'Style 1 SAA',
            certification: record.certification || '',
            packingType: record.packingType || '',
            ipSnapshots: record.ipSnapshots || {},
            revisions: record.revisions || [],
            piRevision: record.piRevision || '',
            remarks: record.remarks || '',
            entryBy: record.entryBy || record.createdBy || record.userId || '',
            entryByName: record.entryByName || record.createdByName || '',
            editedBy: record.editedBy || '',
            editedByName: record.editedByName || '',
            lastEditedAt: record.lastEditedAt || ''
        });
        setEditingId(record._id);
        setAutoFilledPair({
            exp: normalizeName(record.exporterName),
            imp: normalizeName(record.partyName)
        });
        setShowForm(true);
        setCertSearch('');
        setIpSearch('');
    }, [fetchSupportingData]);

    const handleDelete = useCallback((id) => {
        if (!canDelete) {
            alert('Forbidden: You do not have permission to delete PI records');
            return;
        }
        if (onDeleteConfirm) {
            // Reusing existing generalized delete modal if possible, otherwise trigger native confirm or basic logic
            onDeleteConfirm({ show: true, type: 'pi', id, isBulk: false });
        } else {
            if (window.confirm("Are you sure you want to delete this PI record?")) {
                queryClient.setQueryData(['pi'], (old = []) => old.filter(p => p._id !== id));
                axios.delete(`${API_BASE_URL}/api/pi/${id}`).then(() => {
                    queryClient.invalidateQueries({ queryKey: ['pi'] });
                    fetchRecords(false);
                });
            }
        }
    }, [canDelete, onDeleteConfirm]);

    const recalcReviseProducts = useCallback((list) => {
        let grandTotalVal = 0;
        let grandTotalQuantityVal = 0;
        const updatedList = (list || []).map(item => {
            const itemQ = parseFloat(item.quantity) || 0;
            const itemR = parseFloat(item.rate) || 0;
            const itemF = parseFloat(item.freight) || 0;
            const amount = itemQ * itemR;
            const totalFreight = itemQ * itemF;
            grandTotalVal += amount + totalFreight;
            grandTotalQuantityVal += itemQ;
            return {
                ...item,
                amount: amount > 0 ? amount.toFixed(2) : '',
                totalFreight: totalFreight > 0 ? totalFreight.toFixed(2) : ''
            };
        });
        return {
            list: updatedList,
            grandTotal: grandTotalVal > 0 ? grandTotalVal.toFixed(2) : '',
            grandTotalQuantity: grandTotalQuantityVal > 0 ? grandTotalQuantityVal.toFixed(2) : ''
        };
    }, []);

    function getPiProductsList(pi) {
        if (pi.productsList && pi.productsList.length > 0) {
            return pi.productsList.map(p => ({ ...p, showIndHsCode: p.showIndHsCode !== undefined ? p.showIndHsCode === true : false }));
        }
        return [{
            productName: pi.productName || '',
            hsCode: pi.hsCode || '',
            hsCodeInd: pi.hsCodeInd || '',
            quantity: pi.quantity || '',
            rate: pi.rate || '',
            amount: pi.amount || '',
            freight: pi.freight || '',
            totalFreight: pi.totalFreight || '',
            showIndHsCode: pi.showIndHsCode !== undefined ? pi.showIndHsCode === true : false
        }];
    }

    const existingPiNumbers = useMemo(() => {
        const exp = normalizeName(formData.exporterName);
        const imp = normalizeName(formData.partyName);

        // Sort records by date/createdAt descending to get the most recent (last used) first
        const sorted = [...(records || [])].sort((a, b) => {
            const dateA = new Date(a.date || 0);
            const dateB = new Date(b.date || 0);
            if (dateB.getTime() !== dateA.getTime()) {
                return dateB - dateA;
            }
            return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        });

        // Filter by selected Exporter and Importer
        let matching = sorted;
        if (exp && imp) {
            matching = sorted.filter(r =>
                normalizeName(r.exporterName) === exp &&
                normalizeName(r.partyName) === imp
            );
        } else if (exp) {
            matching = sorted.filter(r =>
                normalizeName(r.exporterName) === exp
            );
        } else if (imp) {
            matching = sorted.filter(r =>
                normalizeName(r.partyName) === imp
            );
        }

        const list = matching
            .map(r => r.piNumber)
            .filter(Boolean)
            .map(s => s.trim());

        return Array.from(new Set(list));
    }, [records, formData.exporterName, formData.partyName]);

    // Auto-fill last used PI number when both exporter and importer are selected (React state-during-render pattern)
    const currentSelectedExp = normalizeName(formData.exporterName);
    const currentSelectedImp = normalizeName(formData.partyName);
    if (!editingId && currentSelectedExp && currentSelectedImp && (autoFilledPair.exp !== currentSelectedExp || autoFilledPair.imp !== currentSelectedImp)) {
        setAutoFilledPair({ exp: currentSelectedExp, imp: currentSelectedImp });
        const lastPi = getLastUsedPi(formData.exporterName, formData.partyName);
        if (lastPi && (!formData.piNumbers || formData.piNumbers.length === 0) && !formData.piNumber) {
            setFormData(prev => ({ ...prev, piNumbers: [lastPi], piNumber: lastPi }));
        }
    }

    const filteredIpRecords = useMemo(() => {
        if (!Array.isArray(ipRecords)) return [];
        const q = (ipSearch || '').trim().toLowerCase();
        if (!q) return ipRecords;
        return ipRecords.filter(ip => {
            const num = (ip.ipNumber || '').toLowerCase();
            const party = (ip.ipParty || '').toLowerCase();
            const prod = (ip.productName || '').toLowerCase();
            return num.includes(q) || party.includes(q) || prod.includes(q);
        });
    }, [ipRecords, ipSearch]);

    const filteredReviseIpRecords = useMemo(() => {
        if (!Array.isArray(ipRecords)) return [];
        const q = (reviseIpSearch || '').trim().toLowerCase();
        if (!q) return ipRecords;
        return ipRecords.filter(ip => {
            const num = (ip.ipNumber || '').toLowerCase();
            const party = (ip.ipParty || '').toLowerCase();
            const prod = (ip.productName || '').toLowerCase();
            return num.includes(q) || party.includes(q) || prod.includes(q);
        });
    }, [ipRecords, reviseIpSearch]);

    const filteredPiSuggestions = useMemo(() => {
        const lastPart = (formData.piNumber || '').split(',').pop().trim().toLowerCase();
        if (!lastPart) return existingPiNumbers;
        return existingPiNumbers.filter(piNum =>
            piNum.toLowerCase().includes(lastPart)
        );
    }, [formData.piNumber, existingPiNumbers]);

    const uniqueBankOptions = useMemo(() => {
        const map = new Map();
        (banks || []).forEach(b => {
            const name = (typeof b === 'string' ? b : (b?.bankName || '')).trim();
            if (!name) return;
            const bin = (typeof b === 'object' ? (b?.binNo || b?.bin || b?.binNumber || '') : '').toString().trim();
            const upperName = name.toUpperCase();
            if (!map.has(upperName)) {
                map.set(upperName, { bankName: name, binNo: bin });
            } else if (bin && !map.get(upperName).binNo) {
                map.get(upperName).binNo = bin;
            }
        });
        return Array.from(map.values()).sort((a, b) => a.bankName.localeCompare(b.bankName));
    }, [banks]);

    const isDuplicatePiNumber = useMemo(() => {
        const currentList = (formData.piNumber || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
        if (currentList.length === 0) return false;
        return (records || []).some(r => {
            if (r._id === editingId) return false;
            const otherList = (r.piNumbers && r.piNumbers.length > 0)
                ? r.piNumbers
                : (r.piNumber ? r.piNumber.split(',').map(s => s.trim()).filter(Boolean) : []);
            const otherLower = otherList.map(s => s.toLowerCase());
            return currentList.some(p => otherLower.includes(p.toLowerCase()));
        });
    }, [formData.piNumber, records, editingId]);

    const filteredPiRecordsForRevise = useMemo(() => {
        const q = (reviseSearchQuery || '').trim().toLowerCase();
        if (!q) return records;
        return records.filter(pi =>
            (pi.piNumber || '').toLowerCase().includes(q) ||
            (pi.partyName || '').toLowerCase().includes(q)
        );
    }, [reviseSearchQuery, records]);

    const filteredPiRecordsForTenPercent = useMemo(() => {
        const q = (tenPercentSearchQuery || '').trim().toLowerCase();
        if (!q) return records;
        return records.filter(pi =>
            (pi.piNumber || '').toLowerCase().includes(q) ||
            (pi.partyName || '').toLowerCase().includes(q) ||
            (pi.exporterName || '').toLowerCase().includes(q)
        );
    }, [tenPercentSearchQuery, records]);

    const selectedPiForTenPercent = useMemo(() => {
        if (!selectedTenPercentPiId) return null;
        return records.find(r => r._id === selectedTenPercentPiId) || null;
    }, [selectedTenPercentPiId, records]);

    const selectedPiForRevise = useMemo(() => {
        if (!selectedRevisePiId) return null;
        return records.find(r => r._id === selectedRevisePiId) || null;
    }, [selectedRevisePiId, records]);

    const selectedPiReviseIpInfo = useMemo(() => {
        if (!selectedPiForRevise) return [];
        const ipNumbers = reviseFormData.ipNumbers || [];

        if (ipNumbers.length === 0) return [];

        return ipNumbers.map(ipNum => {
            const balance = computeIpBalance[ipNum];
            const lcBalance = computeLcBalance[ipNum];
            const ipRec = ipRecords.find(r => r.ipNumber === ipNum);
            const expiryDate = ipRec?.closeDate ? formatDate(ipRec.closeDate) : 'N/A';
            const balanceKg = balance !== undefined ? balance : null;
            const lcBalanceKg = lcBalance !== undefined ? lcBalance : null;
            return {
                ipNumber: ipNum,
                balance: balanceKg,
                balanceDisplay: balanceKg !== null ? `${balanceKg.toLocaleString('en-US')} kg` : 'N/A',
                lcBalance: lcBalanceKg,
                lcBalanceDisplay: lcBalanceKg !== null ? `${lcBalanceKg.toLocaleString('en-US')} kg` : 'N/A',
                expiryDisplay: expiryDate,
                isLowBalance: balanceKg !== null && balanceKg < 50000,
                isLowLcBalance: lcBalanceKg !== null && lcBalanceKg < 50000
            };
        });
    }, [selectedPiForRevise, reviseFormData.ipNumbers, computeIpBalance, computeLcBalance, ipRecords]);

    const resetReviseForm = () => {
        setShowReviseForm(false);
        setSelectedRevisePiId('');
        setEditingRevisionOriginalNo(null);
        setReviseSearchQuery('');
        setReviseIpSearch('');
        setReviseFormData({
            reviseNo: '',
            reviseDate: '',
            validityDate: '',
            placeOfReceipt: '',
            portOfLoading: '',
            portOfDischarge: '',
            port: '',
            certification: '',
            packingType: '',
            productsList: [],
            grandTotal: '',
            grandTotalQuantity: '',
            remarks: '',
            ipNumbers: [],
            amendmentType: '',
            extendedShipmentDate: '',
            extendedExpiryDate: '',
            increaseValue: '',
            increaseQuantity: ''
        });
    };

    const getHistoryTimeline = useCallback((record) => {
        if (!record) return [];
        const list = [];
        const revisions = record.revisions || [];
        const hasOriginal = revisions.some(r => r.reviseNo === 'Original PI');

        if (revisions.length === 0) {
            // Unrevised: just original PI using current fields
            list.push({
                reviseNo: 'Original PI',
                reviseDate: record.date,
                validityDate: record.validityDate,
                placeOfReceipt: record.placeOfReceipt || 'N/A',
                portOfLoading: record.portOfLoading || 'N/A',
                portOfDischarge: record.portOfDischarge || 'N/A',
                port: record.port || record.portOfDischarge || 'N/A',
                certification: record.certification || 'N/A',
                packingType: record.packingType || 'N/A',
                productsList: getPiProductsList(record),
                grandTotal: record.grandTotal,
                grandTotalQuantity: record.grandTotalQuantity,
                remarks: record.remarks || '',
                ipNumbers: record.ipNumbers || (record.ipNumber ? String(record.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : []),
                isOriginal: true
            });
        } else {
            // Revised:
            if (!hasOriginal) {
                // Synthesize the Original PI for old records if it was not stored
                list.push({
                    reviseNo: 'Original PI',
                    reviseDate: record.date,
                    validityDate: 'N/A (Historical)',
                    placeOfReceipt: 'N/A (Historical)',
                    portOfLoading: 'N/A (Historical)',
                    portOfDischarge: 'N/A (Historical)',
                    certification: 'N/A (Historical)',
                    packingType: 'N/A (Historical)',
                    productsList: [],
                    grandTotal: 'N/A',
                    grandTotalQuantity: 'N/A',
                    remarks: 'Historical original values were not captured prior to first revision.',
                    ipNumbers: [],
                    isOriginal: true,
                    isPlaceholder: true
                });
            }

            // Deduplicate revisions defensively by reviseNo, keeping the latest occurrence
            const seenNos = new Map();
            revisions.forEach(rev => {
                const key = (rev.reviseNo || '').trim().toLowerCase();
                if (key) seenNos.set(key, rev);
            });
            const processedKeys = new Set();
            revisions.forEach(rev => {
                const key = (rev.reviseNo || '').trim().toLowerCase();
                if (key && !processedKeys.has(key)) {
                    processedKeys.add(key);
                    const latestRev = seenNos.get(key);
                    list.push({
                        ...latestRev,
                        ipNumbers: latestRev.ipNumbers || (latestRev.ipNumber ? String(latestRev.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : (record.ipNumbers || (record.ipNumber ? String(record.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : []))),
                        isOriginal: latestRev.reviseNo === 'Original PI'
                    });
                }
            });
        }

        // Append 10% PI records if present
        const tenPercentRecs = record.tenPercentRecords || (record.tenPercentRecord ? [record.tenPercentRecord] : []);
        if (tenPercentRecs.length > 0) {
            tenPercentRecs.forEach(tRec => {
                list.push({
                    ...tRec,
                    reviseNo: tRec.reviseNo || '10% PI',
                    isTenPercent: true,
                    isOriginal: false,
                    reviseDate: tRec.reviseDate || tRec.savedAt || record.date,
                    productsList: tRec.productsList || [],
                    grandTotal: tRec.grandTotal,
                    grandTotalQuantity: tRec.grandTotalQuantity,
                    ipNumbers: tRec.ipNumbers || (tRec.ipNumber ? String(tRec.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : (record.ipNumbers || []))
                });
            });
        }

        return list;
    }, []);

    const [selectedVersionBaseInfo, setSelectedVersionBaseInfo] = useState({
        grandTotalQuantity: 0,
        grandTotal: 0
    });

    const resetTenPercentForm = () => {
        if (selectedTenPercentPiId && selectedPiForTenPercent) {
            try {
                trackUserAction(
                    `Closed 10% PI Form: ${selectedPiForTenPercent.piNumber}`,
                    'PI',
                    {
                        action: 'CARD CLOSE (NO SAVE)',
                        actionCategory: 'UI_INTERACTION',
                        piNumber: selectedPiForTenPercent.piNumber,
                        view: 'pi-section'
                    }
                );
            } catch (actErr) { }
        }
        setShowTenPercentForm(false);
        setSelectedTenPercentPiId('');
        setSelectedTenPercentRevisionNo('Original PI');
        setTenPercentSearchQuery('');
        setSelectedVersionBaseInfo({
            grandTotalQuantity: 0,
            grandTotal: 0
        });
        setTenPercentFormData({
            piNumber: '',
            piRevision: '',
            date: '',
            validityDate: '',
            partyName: '',
            partyAddress: '',
            partyContact: '',
            partyEmail: '',
            exporterName: '',
            exporterAddress: '',
            exporterContact: '',
            exporterEmail: '',
            placeOfReceipt: '',
            portOfLoading: 'ANY PLACE OF INDIA',
            portOfDischarge: '',
            certification: '',
            packingType: '',
            invoiceStyle: 'Style 1 SAA',
            indianBank: 'ICICI BANK LTD. KOLKATA.',
            bankName: '',
            bankBranch: '',
            bankAccount: '',
            bankBin: '',
            buyerOrderNo: '',
            buyerOrderDate: '',
            otherReferences: '',
            buyerName: '',
            preCarriageBy: 'ROAD',
            placeOfReceiptByPreCarrier: '',
            remarks: '',
            ipNumbers: [],
            ipNumber: '',
            productsList: [],
            grandTotal: '',
            grandTotalQuantity: ''
        });
    };

    const handleSelectPiForTenPercent = useCallback((pi, revisionNo = 'Original PI', forceReset = false) => {
        if (!pi) return;
        setSelectedTenPercentPiId(pi._id);
        setSelectedTenPercentRevisionNo(revisionNo);
        setTenPercentSearchQuery(pi.piNumber || '');
        setActiveDropdown(null);

        try {
            trackUserAction(
                `Opened 10% PI Form: ${pi.piNumber || ''} (${revisionNo})`,
                'PI',
                {
                    action: 'CARD OPEN',
                    actionCategory: 'UI_INTERACTION',
                    piNumber: pi.piNumber || '',
                    revisionNo: revisionNo,
                    partyName: pi.partyName || '',
                    view: 'pi-section'
                }
            );
        } catch (actErr) { }

        const timeline = getHistoryTimeline(pi).filter(t => !t.isTenPercent);
        const activeVersion = timeline.find(t => (t.reviseNo || '').trim().toLowerCase() === (revisionNo || '').trim().toLowerCase()) || timeline[0] || {};

        let sourceProducts = [];
        if (activeVersion.productsList && activeVersion.productsList.length > 0) {
            sourceProducts = mergeRevisionIndHsCode(activeVersion.productsList, pi, products);
        } else if (revisionNo === 'Original PI') {
            sourceProducts = getPiProductsList(pi);
        }

        const origBaseQty = parseFloat(activeVersion.grandTotalQuantity || 0) || (sourceProducts.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0));
        const origBaseTotal = parseFloat(activeVersion.grandTotal || 0) || (sourceProducts.reduce((sum, p) => sum + ((parseFloat(p.quantity) || 0) * (parseFloat(p.rate) || 0) + (parseFloat(p.quantity) || 0) * (parseFloat(p.freight) || 0)), 0));

        setSelectedVersionBaseInfo({
            grandTotalQuantity: origBaseQty,
            grandTotal: origBaseTotal
        });

        const ipNums = activeVersion.ipNumbers || (activeVersion.ipNumber ? activeVersion.ipNumber.split(',').map(s => s.trim()).filter(Boolean) : (pi.ipNumbers || (pi.ipNumber ? pi.ipNumber.split(',').map(s => s.trim()).filter(Boolean) : [])));

        const isRev = (activeVersion.reviseNo || revisionNo) !== 'Original PI';
        const formattedPiNo = isRev ? `${pi.piNumber} (REVISED)` : (pi.piNumber || '');

        const rawDate = activeVersion.reviseDate || pi.date || '';
        const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;

        const rawValDate = activeVersion.validityDate && activeVersion.validityDate !== 'N/A (Historical)' ? activeVersion.validityDate : (pi.validityDate || '');
        const valDateStr = typeof rawValDate === 'string' && rawValDate.includes('T') ? rawValDate.split('T')[0] : rawValDate;

        const placeOfReceipt = activeVersion.placeOfReceipt && !activeVersion.placeOfReceipt.includes('Historical') && activeVersion.placeOfReceipt !== 'N/A' ? activeVersion.placeOfReceipt : (pi.placeOfReceipt || '');
        const portOfLoading = activeVersion.portOfLoading && !activeVersion.portOfLoading.includes('Historical') && activeVersion.portOfLoading !== 'N/A' ? activeVersion.portOfLoading : (pi.portOfLoading || 'ANY PLACE OF INDIA');
        const portOfDischarge = activeVersion.portOfDischarge && !activeVersion.portOfDischarge.includes('Historical') && activeVersion.portOfDischarge !== 'N/A' ? activeVersion.portOfDischarge : (pi.portOfDischarge || '');
        const certification = activeVersion.certification && !activeVersion.certification.includes('Historical') && activeVersion.certification !== 'N/A' ? activeVersion.certification : (pi.certification || '');
        const packingType = activeVersion.packingType && !activeVersion.packingType.includes('Historical') && activeVersion.packingType !== 'N/A' ? activeVersion.packingType : (pi.packingType || '');
        const remarks = activeVersion.remarks && !activeVersion.remarks.includes('Historical original') ? activeVersion.remarks : (pi.remarks || '');

        // Check if there is a previously saved 10% record for this revision
        const existingTenPercentList = pi.tenPercentRecords || (pi.tenPercentRecord ? [pi.tenPercentRecord] : []);
        const targetRevKey = (revisionNo || 'Original PI').trim().toLowerCase();
        const saved10Percent = !forceReset && existingTenPercentList.find(r => ((r.sourceRevisionNo || 'Original PI').trim().toLowerCase() === targetRevKey));

        if (saved10Percent) {
            const savedProducts = (saved10Percent.productsList || []).map((p, idx) => {
                const baseP = sourceProducts[idx] || {};
                return {
                    ...p,
                    origQuantity: p.origQuantity || baseP.quantity || p.quantity || ''
                };
            });

            setTenPercentFormData({
                piNumber: saved10Percent.piNumber || formattedPiNo,
                piRevision: isRev ? `${activeVersion.reviseNo} DATE: ${formatDate(rawDate)}` : (pi.piRevision || ''),
                date: saved10Percent.reviseDate || dateStr,
                validityDate: saved10Percent.validityDate || valDateStr,
                partyName: saved10Percent.partyName || pi.partyName || '',
                partyAddress: saved10Percent.partyAddress || pi.partyAddress || '',
                partyContact: saved10Percent.partyContact || pi.partyContact || '',
                partyEmail: saved10Percent.partyEmail || pi.partyEmail || '',
                exporterName: saved10Percent.exporterName || pi.exporterName || '',
                exporterAddress: saved10Percent.exporterAddress || pi.exporterAddress || '',
                exporterContact: saved10Percent.exporterContact || pi.exporterContact || '',
                exporterEmail: saved10Percent.exporterEmail || pi.exporterEmail || '',
                placeOfReceipt: saved10Percent.placeOfReceipt || placeOfReceipt,
                portOfLoading: saved10Percent.portOfLoading || portOfLoading,
                portOfDischarge: saved10Percent.portOfDischarge || portOfDischarge,
                certification: saved10Percent.certification || certification,
                packingType: saved10Percent.packingType || packingType,
                invoiceStyle: saved10Percent.invoiceStyle || pi.invoiceStyle || 'Style 1 SAA',
                indianBank: saved10Percent.indianBank || pi.indianBank || 'ICICI BANK LTD. KOLKATA.',
                bankName: saved10Percent.bankName || pi.bankName || '',
                bankBranch: saved10Percent.bankBranch || pi.bankBranch || '',
                bankAccount: saved10Percent.bankAccount || pi.bankAccount || '',
                bankBin: saved10Percent.bankBin || pi.bankBin || '',
                buyerOrderNo: saved10Percent.buyerOrderNo || pi.buyerOrderNo || '',
                buyerOrderDate: saved10Percent.buyerOrderDate || (pi.buyerOrderDate ? (pi.buyerOrderDate.includes('T') ? pi.buyerOrderDate.split('T')[0] : pi.buyerOrderDate) : ''),
                otherReferences: saved10Percent.otherReferences || pi.otherReferences || '',
                buyerName: saved10Percent.buyerName || pi.buyerName || '',
                preCarriageBy: saved10Percent.preCarriageBy || pi.preCarriageBy || 'ROAD',
                placeOfReceiptByPreCarrier: saved10Percent.placeOfReceiptByPreCarrier || pi.placeOfReceiptByPreCarrier || '',
                remarks: saved10Percent.remarks !== undefined ? saved10Percent.remarks : remarks,
                ipNumbers: saved10Percent.ipNumbers || ipNums,
                ipNumber: saved10Percent.ipNumber || ipNums.join(', '),
                productsList: savedProducts,
                grandTotal: saved10Percent.grandTotal || '',
                grandTotalQuantity: saved10Percent.grandTotalQuantity || ''
            });
            return;
        }

        let calculatedGrandTotal = 0;
        let calculatedGrandTotalQty = 0;
        const modifiedProducts = (sourceProducts || []).map(p => {
            const origQty = parseFloat(p.quantity) || 0;
            const rate = parseFloat(p.rate) || 0;
            const freight = parseFloat(p.freight) || 0;
            const amount = (origQty && rate) ? parseFloat((origQty * rate).toFixed(2)) : (parseFloat(p.amount) || 0);
            const totalFreight = (origQty && freight) ? parseFloat((origQty * freight).toFixed(2)) : (parseFloat(p.totalFreight) || 0);

            calculatedGrandTotal += (amount + totalFreight);
            calculatedGrandTotalQty += origQty;

            return {
                ...p,
                origQuantity: p.quantity || '',
                quantity: p.quantity || '',
                rate: p.rate || '',
                amount: amount > 0 ? amount.toFixed(2) : (p.amount || ''),
                freight: p.freight || '',
                totalFreight: totalFreight > 0 ? totalFreight.toFixed(2) : (p.totalFreight || '')
            };
        });

        setTenPercentFormData({
            piNumber: formattedPiNo,
            piRevision: isRev ? `${activeVersion.reviseNo} DATE: ${formatDate(rawDate)}` : (pi.piRevision || ''),
            date: dateStr,
            validityDate: valDateStr,
            partyName: pi.partyName || '',
            partyAddress: pi.partyAddress || '',
            partyContact: pi.partyContact || '',
            partyEmail: pi.partyEmail || '',
            exporterName: pi.exporterName || '',
            exporterAddress: pi.exporterAddress || '',
            exporterContact: pi.exporterContact || '',
            exporterEmail: pi.exporterEmail || '',
            placeOfReceipt,
            portOfLoading,
            portOfDischarge,
            certification,
            packingType,
            invoiceStyle: pi.invoiceStyle || 'Style 1 SAA',
            indianBank: pi.indianBank || 'ICICI BANK LTD. KOLKATA.',
            bankName: pi.bankName || '',
            bankBranch: pi.bankBranch || '',
            bankAccount: pi.bankAccount || '',
            bankBin: pi.bankBin || '',
            buyerOrderNo: pi.buyerOrderNo || '',
            buyerOrderDate: pi.buyerOrderDate ? (pi.buyerOrderDate.includes('T') ? pi.buyerOrderDate.split('T')[0] : pi.buyerOrderDate) : '',
            otherReferences: pi.otherReferences || '',
            buyerName: pi.buyerName || '',
            preCarriageBy: pi.preCarriageBy || 'ROAD',
            placeOfReceiptByPreCarrier: pi.placeOfReceiptByPreCarrier || '',
            remarks,
            ipNumbers: ipNums,
            ipNumber: ipNums.join(', '),
            productsList: modifiedProducts,
            grandTotal: calculatedGrandTotal > 0 ? calculatedGrandTotal.toFixed(2) : '',
            grandTotalQuantity: calculatedGrandTotalQty > 0 ? calculatedGrandTotalQty.toFixed(2) : ''
        });
    }, [getHistoryTimeline, products]);

    const handleSwitchTenPercentRevision = (revNo) => {
        if (!selectedPiForTenPercent) return;
        try {
            trackUserAction(
                `Switched 10% PI Version: ${selectedPiForTenPercent.piNumber} to ${revNo}`,
                'PI',
                {
                    action: 'CLICK',
                    actionCategory: 'UI_CLICK',
                    piNumber: selectedPiForTenPercent.piNumber,
                    revisionNo: revNo,
                    view: 'pi-section'
                }
            );
        } catch (actErr) { }
        handleSelectPiForTenPercent(selectedPiForTenPercent, revNo);
    };

    const handleTenPercentProductChange = (idx, field, value) => {
        setTenPercentFormData(prev => {
            const list = [...(prev.productsList || [])];
            list[idx] = { ...list[idx], [field]: value };

            let grandTotalVal = 0;
            let grandTotalQtyVal = 0;
            const updatedList = list.map(item => {
                const itemQ = parseFloat(item.quantity) || 0;
                const itemR = parseFloat(item.rate) || 0;
                const itemF = parseFloat(item.freight) || 0;
                const amount = itemQ * itemR;
                const totalFreight = itemQ * itemF;
                grandTotalVal += amount + totalFreight;
                grandTotalQtyVal += itemQ;
                return {
                    ...item,
                    amount: amount > 0 ? amount.toFixed(2) : '',
                    totalFreight: totalFreight > 0 ? totalFreight.toFixed(2) : ''
                };
            });

            return {
                ...prev,
                productsList: updatedList,
                grandTotal: grandTotalVal > 0 ? grandTotalVal.toFixed(2) : '',
                grandTotalQuantity: grandTotalQtyVal > 0 ? grandTotalQtyVal.toFixed(2) : ''
            };
        });
    };

    const handleSaveTenPercentRecord = async () => {
        if (!selectedPiForTenPercent) {
            showToast('Please select a PI first.', 'error');
            return;
        }
        setIsTenPercentSaving(true);
        try {
            const revNo = selectedTenPercentRevisionNo || 'Original PI';
            const tenPercentRec = {
                reviseNo: revNo === 'Original PI' ? '10% PI' : `10% PI (${revNo})`,
                sourceRevisionNo: revNo,
                savedAt: new Date().toISOString(),
                reviseDate: tenPercentFormData.date || selectedPiForTenPercent.date || new Date().toISOString().split('T')[0],
                validityDate: tenPercentFormData.validityDate || selectedPiForTenPercent.validityDate || '',
                piNumber: tenPercentFormData.piNumber || selectedPiForTenPercent.piNumber,
                placeOfReceipt: tenPercentFormData.placeOfReceipt || '',
                portOfLoading: tenPercentFormData.portOfLoading || '',
                portOfDischarge: tenPercentFormData.portOfDischarge || '',
                certification: tenPercentFormData.certification || '',
                packingType: tenPercentFormData.packingType || '',
                invoiceStyle: tenPercentFormData.invoiceStyle || selectedPiForTenPercent.invoiceStyle || 'Style 1 SAA',
                remarks: tenPercentFormData.remarks || '',
                ipNumbers: tenPercentFormData.ipNumbers || [],
                ipNumber: tenPercentFormData.ipNumber || (tenPercentFormData.ipNumbers || []).join(', '),
                productsList: tenPercentFormData.productsList || [],
                grandTotal: tenPercentFormData.grandTotal || '',
                grandTotalQuantity: tenPercentFormData.grandTotalQuantity || '',
                isTenPercent: true,
                partyName: tenPercentFormData.partyName || selectedPiForTenPercent.partyName || '',
                partyAddress: tenPercentFormData.partyAddress || selectedPiForTenPercent.partyAddress || '',
                partyContact: tenPercentFormData.partyContact || selectedPiForTenPercent.partyContact || '',
                partyEmail: tenPercentFormData.partyEmail || selectedPiForTenPercent.partyEmail || '',
                exporterName: tenPercentFormData.exporterName || selectedPiForTenPercent.exporterName || '',
                exporterAddress: tenPercentFormData.exporterAddress || selectedPiForTenPercent.exporterAddress || '',
                exporterContact: tenPercentFormData.exporterContact || selectedPiForTenPercent.exporterContact || '',
                exporterEmail: tenPercentFormData.exporterEmail || selectedPiForTenPercent.exporterEmail || '',
                buyerOrderNo: tenPercentFormData.buyerOrderNo || '',
                buyerOrderDate: tenPercentFormData.buyerOrderDate || '',
                otherReferences: tenPercentFormData.otherReferences || '',
                buyerName: tenPercentFormData.buyerName || '',
                preCarriageBy: tenPercentFormData.preCarriageBy || 'ROAD',
                placeOfReceiptByPreCarrier: tenPercentFormData.placeOfReceiptByPreCarrier || '',
                indianBank: tenPercentFormData.indianBank || selectedPiForTenPercent.indianBank || '',
                bankName: tenPercentFormData.bankName || selectedPiForTenPercent.bankName || '',
                bankBranch: tenPercentFormData.bankBranch || selectedPiForTenPercent.bankBranch || '',
                bankAccount: tenPercentFormData.bankAccount || selectedPiForTenPercent.bankAccount || '',
                bankBin: tenPercentFormData.bankBin || selectedPiForTenPercent.bankBin || ''
            };

            const existingList = selectedPiForTenPercent.tenPercentRecords || (selectedPiForTenPercent.tenPercentRecord ? [selectedPiForTenPercent.tenPercentRecord] : []);
            const targetRevKey = revNo.trim().toLowerCase();
            const existingIdx = existingList.findIndex(r => ((r.sourceRevisionNo || 'Original PI').trim().toLowerCase() === targetRevKey));
            let updatedList;
            if (existingIdx >= 0) {
                updatedList = [...existingList];
                updatedList[existingIdx] = tenPercentRec;
            } else {
                updatedList = [...existingList, tenPercentRec];
            }

            const payload = {
                ...selectedPiForTenPercent,
                tenPercentRecord: tenPercentRec,
                tenPercentRecords: updatedList
            };

            const res = await axios.put(`${API_BASE_URL}/api/pi/${selectedPiForTenPercent._id}`, payload);
            const savedPi = res.data;

            setRecords(prev => prev.map(p => p._id === selectedPiForTenPercent._id ? savedPi : p));
            if (viewHistoryRecord && viewHistoryRecord._id === selectedPiForTenPercent._id) {
                setViewHistoryRecord(savedPi);
                const updatedTl = getHistoryTimeline(savedPi);
                const tenPercentIdx = updatedTl.findIndex(t => t.isTenPercent && (t.sourceRevisionNo || 'Original PI').trim().toLowerCase() === revNo.trim().toLowerCase());
                if (tenPercentIdx >= 0) {
                    setActiveHistoryIndex(tenPercentIdx);
                }
            }

            const totalQty = parseFloat(tenPercentFormData.grandTotalQuantity || 0).toLocaleString('en-US');
            const grandTotal = parseFloat(tenPercentFormData.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            try {
                trackUserAction(
                    `Saved 10% PI Record: ${selectedPiForTenPercent.piNumber} (${revNo}) • Total: $${grandTotal} • Qty: ${totalQty} kg`,
                    'PI',
                    {
                        action: 'SAVE_TEN_PERCENT_PI',
                        actionCategory: 'MUTATION',
                        piNumber: selectedPiForTenPercent.piNumber,
                        revisionNo: revNo,
                        partyName: selectedPiForTenPercent.partyName || '',
                        totalQuantity: String(totalQty),
                        totalAmount: String(grandTotal),
                        view: 'pi-section'
                    }
                );
            } catch (actErr) { }

            showToast('10% PI record saved successfully!', 'success');
            fetchRecords(false);
        } catch (err) {
            console.error('Error saving 10% PI record:', err);
            showToast(err.response?.data?.message || err.message || 'Failed to save 10% PI record', 'error');
        } finally {
            setIsTenPercentSaving(false);
        }
    };

    const handlePrintTenPercentPdf = () => {
        if (!selectedPiForTenPercent) {
            showToast('Please select a PI first.', 'error');
            return;
        }
        const rawProductsList = tenPercentFormData.productsList && tenPercentFormData.productsList.length > 0
            ? tenPercentFormData.productsList
            : (selectedPiForTenPercent.productsList || []);
        const mergedProductsList = mergeRevisionIndHsCode(rawProductsList, selectedPiForTenPercent, products);
        const enriched = {
            ...selectedPiForTenPercent,
            ...tenPercentFormData,
            productsList: mergedProductsList,
            showIndHsCode: mergedProductsList.some(p => p.showIndHsCode === true),
            piNumber: tenPercentFormData.piNumber || selectedPiForTenPercent.piNumber,
            isTenPercent: true
        };
        if (!enriched.exporterAddress || !enriched.exporterEmail || !enriched.exporterSignature) {
            const exp = exporters?.find(e => e.name === enriched.exporterName);
            if (exp) {
                enriched.exporterAddress = enriched.exporterAddress || exp.address;
                enriched.exporterContact = enriched.exporterContact || exp.phone;
                enriched.exporterEmail = enriched.exporterEmail || exp.email;
                enriched.exporterSignature = enriched.exporterSignature || exp.signature;
                enriched.exporterSeal = enriched.exporterSeal || exp.seal;
            }
        }
        if (!enriched.partyAddress || !enriched.partyEmail || !enriched.partySignature) {
            const imp = importers?.find(i => i.name === enriched.partyName);
            if (imp) {
                enriched.partyAddress = enriched.partyAddress || imp.address;
                enriched.partyContact = enriched.partyContact || imp.phone;
                enriched.partyEmail = enriched.partyEmail || imp.email;
                enriched.partySignature = enriched.partySignature || imp.signature;
            }
        }
        if (enriched.invoiceStyle === 'Style 2 AAS' || enriched.invoiceStyle === 'Style 3') {
            generatePI2PDF(enriched);
        } else {
            generatePIPDF(enriched);
        }

        const piNum = tenPercentFormData.piNumber || selectedPiForTenPercent.piNumber || '';
        const partyName = selectedPiForTenPercent.partyName || '';
        const totalQty = parseFloat(tenPercentFormData.grandTotalQuantity || 0).toLocaleString('en-US');
        const grandTotal = parseFloat(tenPercentFormData.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const rev = selectedTenPercentRevisionNo || 'Original PI';

        try {
            trackUserAction(
                `Printed 10% PI PDF: ${piNum} ("${partyName}") • Total: $${grandTotal} • Qty: ${totalQty} kg (${rev})`,
                'PI',
                {
                    action: 'PRINT',
                    actionCategory: 'MUTATION',
                    piNumber: piNum,
                    revisionNo: rev,
                    partyName: partyName,
                    totalQuantity: String(totalQty),
                    totalAmount: String(grandTotal),
                    view: 'pi-section'
                }
            );
        } catch (actErr) { }

        showToast('10% PI PDF generated successfully!', 'success');
    };

    const handleReviseDropdownSelect = (field, value) => {
        setReviseFormData(prev => {
            const updated = { ...prev, [field]: value };

            if (field === 'portOfDischarge') {
                const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === value.toLowerCase().trim());
                if (matchedPort) {
                    if (matchedPort.placeOfReceipt) updated.placeOfReceipt = matchedPort.placeOfReceipt;
                    if (matchedPort.portOfLoading) updated.portOfLoading = matchedPort.portOfLoading;
                }
                updated.port = value;
            }

            if (field === 'certification') {
                setCertSearch('');
                const currentCert = prev.certification || '';
                const parts = currentCert.split(',').map(s => s.trim()).filter(Boolean);
                const valueLower = value.toLowerCase();
                const matchedIndex = parts.findIndex(p => p.toLowerCase() === valueLower);
                if (matchedIndex > -1) {
                    // Remove if already selected
                    parts.splice(matchedIndex, 1);
                    updated.certification = parts.join(', ');
                } else {
                    // Add if not selected
                    parts.push(value);
                    updated.certification = parts.join(', ');
                }
            }

            if (field === 'packingType') {
                setPackSearch('');
                const currentPack = prev.packingType || '';
                const parts = currentPack.split(',').map(s => s.trim()).filter(Boolean);
                const valueLower = value.toLowerCase();
                const matchedIndex = parts.findIndex(p => p.toLowerCase() === valueLower);
                if (matchedIndex > -1) {
                    // Remove if already selected
                    parts.splice(matchedIndex, 1);
                    updated.packingType = parts.join(', ');
                } else {
                    // Add if not selected
                    parts.push(value);
                    updated.packingType = parts.join(', ');
                }
            }
            return updated;
        });
        setActiveDropdown(null);
    };

    const handleRevisePiSelect = (pi) => {
        setSelectedRevisePiId(pi._id);
        setEditingRevisionOriginalNo(null);
        const nextNo = (pi.revisions || []).filter(r => r.reviseNo !== 'Original PI').length + 1;
        const ipNumbers = pi.ipNumbers?.length
            ? pi.ipNumbers
            : (pi.ipNumber
                ? pi.ipNumber.split(',').map(s => s.trim()).filter(Boolean)
                : []);

        const productsList = getPiProductsList(pi);
        const mappedProducts = productsList.map(prod => {
            if (prod._fromIp) return prod;
            const matchingIp = ipNumbers.find(ipNum => {
                const ipRec = ipRecords.find(r => r.ipNumber === ipNum);
                return ipRec && ipRec.productName === prod.productName;
            });
            if (matchingIp) {
                return { ...prod, _fromIp: matchingIp };
            }
            return prod;
        });

        const { list, grandTotal, grandTotalQuantity } = recalcReviseProducts(mappedProducts);
        setReviseFormData({
            reviseNo: `REVISE NO-${String(nextNo).padStart(2, '0')}`,
            reviseDate: new Date().toISOString().split('T')[0],
            validityDate: pi.validityDate ? pi.validityDate.split('T')[0] : '',
            placeOfReceipt: pi.placeOfReceipt || '',
            portOfLoading: pi.portOfLoading || '',
            portOfDischarge: pi.portOfDischarge || '',
            port: pi.port || pi.portOfDischarge || '',
            certification: pi.certification || '',
            packingType: pi.packingType || '',
            productsList: list,
            showIndHsCode: pi.showIndHsCode === true || list.some(p => p.showIndHsCode === true),
            grandTotal,
            grandTotalQuantity,
            remarks: '',
            ipNumbers,
            amendmentType: '',
            extendedShipmentDate: '',
            extendedExpiryDate: '',
            increaseValue: '',
            increaseQuantity: ''
        });
        setReviseSearchQuery(pi.piNumber || '');
        setReviseIpSearch('');
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleReviseIpSelectToggle = (value) => {
        const ip = ipRecords.find(i => i.ipNumber === value);
        if (!ip) return;

        setReviseFormData(prev => {
            const currentIpNumbers = [...(prev.ipNumbers || [])];
            const alreadySelected = currentIpNumbers.includes(value);

            let updatedIpNumbers = [];
            let updatedProductsList = [...(prev.productsList || [])];

            if (alreadySelected) {
                // Remove IP
                updatedIpNumbers = currentIpNumbers.filter(num => num !== value);

                // Remove corresponding product from productsList
                let prodIdx = updatedProductsList.findIndex(p => p._fromIp === value);
                if (prodIdx === -1) {
                    prodIdx = updatedProductsList.findIndex(p => p.productName === ip.productName);
                }
                if (prodIdx > -1) {
                    updatedProductsList.splice(prodIdx, 1);
                }
                if (updatedProductsList.length === 0) {
                    updatedProductsList.push({ productName: '', hsCode: '', quantity: '', rate: '', amount: '', freight: '', totalFreight: '' });
                }
            } else {
                // Add IP
                updatedIpNumbers = [...currentIpNumbers, value];

                // Check if product is already in productsList to avoid duplicate products for the same IP
                const productExists = updatedProductsList.some(p =>
                    p._fromIp === value ||
                    (p.productName === ip.productName)
                );

                if (!productExists) {
                    const targetIpProd = String(ip.productName || '').trim().toLowerCase();
                    const product = products.find(p =>
                        String(p.ipName || '').trim().toLowerCase() === targetIpProd ||
                        String(p.name || '').trim().toLowerCase() === targetIpProd
                    );
                    const hCode = product ? (product.hsCode || '') : '';
                    const hCodeInd = product ? (product.hsCodeInd || '') : '';

                    const newProduct = {
                        productName: ip.productName || '',
                        hsCode: hCode,
                        hsCodeInd: hCodeInd,
                        quantity: '',
                        rate: '',
                        amount: '',
                        freight: '',
                        totalFreight: '',
                        showIndHsCode: prev.showIndHsCode === true || updatedProductsList.some(p => p.showIndHsCode === true),
                        _fromIp: value
                    };

                    if (updatedProductsList.length === 1 && !updatedProductsList[0].productName) {
                        updatedProductsList = [newProduct];
                    } else {
                        updatedProductsList = [...updatedProductsList, newProduct];
                    }
                }
            }

            const { list: recalculatedList, grandTotal, grandTotalQuantity } = recalcReviseProducts(updatedProductsList);

            let extraFields = {};
            if (!alreadySelected) {
                if (ip.port) {
                    extraFields.portOfDischarge = ip.port;
                    extraFields.port = ip.port;
                    const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === ip.port.toLowerCase().trim());
                    if (matchedPort) {
                        if (matchedPort.placeOfReceipt) {
                            extraFields.placeOfReceipt = matchedPort.placeOfReceipt;
                        }
                        if (matchedPort.portOfLoading) {
                            extraFields.portOfLoading = matchedPort.portOfLoading;
                        }
                    }
                }
                if (ip.portOfLoading) {
                    extraFields.portOfLoading = ip.portOfLoading;
                }
            }

            return {
                ...prev,
                ...extraFields,
                ipNumbers: updatedIpNumbers,
                productsList: recalculatedList,
                grandTotal,
                grandTotalQuantity
            };
        });
        setReviseIpSearch('');
    };

    const handleReviseProductChange = (idx, field, value) => {
        setReviseFormData(prev => {
            const list = [...(prev.productsList || [])];
            list[idx] = { ...list[idx], [field]: value };
            const { list: updatedList, grandTotal, grandTotalQuantity } = recalcReviseProducts(list);
            return { ...prev, productsList: updatedList, grandTotal, grandTotalQuantity };
        });
    };

    const handlePrintReviseBankApplication = async () => {
        if (!selectedPiForRevise) {
            showToast('Please select a PI Number first.', 'error');
            return;
        }

        const cleanPiNum = String(selectedPiForRevise.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
        const linkedLc = (lcRecords || []).find(lc => {
            const lcPi = String(lc.piNo || lc.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
            return lcPi === cleanPiNum;
        });

        const origRev = (selectedPiForRevise.revisions && Array.isArray(selectedPiForRevise.revisions))
            ? (selectedPiForRevise.revisions.find(r => r.isOriginal || r.reviseNo === 'Original PI') || selectedPiForRevise.revisions[0])
            : null;

        const enriched = {
            ...selectedPiForRevise,
            ...reviseFormData,
            piNumber: `${selectedPiForRevise.piNumber} (REVISED)`,
            originalPiNumber: selectedPiForRevise.piNumber,
            originalGrandTotal: origRev?.grandTotal || selectedPiForRevise.originalGrandTotal || selectedPiForRevise.grandTotal,
            originalGrandTotalQuantity: origRev?.grandTotalQuantity || selectedPiForRevise.originalGrandTotalQuantity || selectedPiForRevise.grandTotalQuantity,
            originalProductsList: origRev?.productsList || (origRev?.productName ? [{ productName: origRev.productName, quantity: origRev.grandTotalQuantity }] : (selectedPiForRevise.productsList || [])),
            originalIpNumbers: origRev?.ipNumbers || (origRev?.ipNumber ? String(origRev.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : (selectedPiForRevise.ipNumbers || [])),
            originalPort: origRev?.port || origRev?.portOfDischarge || selectedPiForRevise.port || selectedPiForRevise.portOfDischarge || '',
            originalPortOfDischarge: origRev?.portOfDischarge || origRev?.port || selectedPiForRevise.portOfDischarge || selectedPiForRevise.port || '',
            previousGrandTotal: selectedPiForRevise.grandTotal,
            previousGrandTotalQuantity: selectedPiForRevise.grandTotalQuantity,
            increaseValue: reviseFormData.increaseValue,
            increaseQuantity: reviseFormData.increaseQuantity,
            linkedLc,
            lcNo: linkedLc?.lcNo || selectedPiForRevise.lcNo || selectedPiForRevise.lcNumber || '',
            lcDate: linkedLc?.openingDate || linkedLc?.lcDate || selectedPiForRevise.lcDate || '',
            amendmentType: reviseFormData.amendmentType || 'Increase of L/C Value and Quantity',
            extendedShipmentDate: reviseFormData.extendedShipmentDate || '',
            extendedExpiryDate: reviseFormData.extendedExpiryDate || '',
            ipRecords: ipRecords || []
        };

        if (!enriched.exporterAddress || !enriched.exporterEmail || !enriched.exporterSignature) {
            const exp = exporters?.find(e => e.name === enriched.exporterName);
            if (exp) {
                enriched.exporterAddress = enriched.exporterAddress || exp.address;
                enriched.exporterContact = enriched.exporterContact || exp.phone;
                enriched.exporterEmail = enriched.exporterEmail || exp.email;
                enriched.exporterSignature = enriched.exporterSignature || exp.signature;
                enriched.exporterSeal = enriched.exporterSeal || exp.seal;
            }
        }
        if (!enriched.partyAddress || !enriched.partyEmail || !enriched.partySignature) {
            const imp = importers?.find(i => i.name === enriched.partyName);
            if (imp) {
                enriched.partyAddress = enriched.partyAddress || imp.address;
                enriched.partyContact = enriched.partyContact || imp.phone;
                enriched.partyEmail = enriched.partyEmail || imp.email;
                enriched.partySignature = enriched.partySignature || imp.signature;
            }
        }

        try {
            await generateBankApplicationDocx(enriched);
        } catch (err) {
            console.error('Error generating Bank Application DOCX:', err);
        }
    };

    const getEnrichedPiForPdf = useCallback((record) => {
        if (!record) return null;

        const revisions = record.revisions || [];
        const actualRevs = revisions.filter(r => !r.isOriginal && r.reviseNo !== 'Original PI' && !r.isTenPercent);
        const isRevised = actualRevs.length > 0;

        const cleanPiNum = String(record.piNumber || '').replace(/\s*\(revised\)/gi, '').trim();
        const cleanPiNumLower = cleanPiNum.toLowerCase();

        const linkedLc = (lcRecords || []).find(lc => {
            const lcPi = String(lc.piNo || lc.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
            return lcPi === cleanPiNumLower;
        });

        let enriched;

        if (isRevised) {
            const latestRev = actualRevs[actualRevs.length - 1];
            const origRev = revisions.find(r => r.isOriginal || r.reviseNo === 'Original PI') || revisions[0] || record;
            const prevRev = actualRevs.length > 1 ? actualRevs[actualRevs.length - 2] : origRev;
            const rawRevProducts = latestRev.productsList && latestRev.productsList.length > 0
                ? latestRev.productsList
                : (record.productsList || []);
            const mergedRevProducts = mergeRevisionIndHsCode(rawRevProducts, record, products);

            enriched = {
                ...record,
                ...latestRev,
                piNumber: `${cleanPiNum} (REVISED)`,
                originalPiNumber: record.originalPiNumber || cleanPiNum,
                date: latestRev.reviseDate || record.date,
                reviseDate: latestRev.reviseDate || record.date,
                originalGrandTotal: latestRev.originalGrandTotal || origRev?.grandTotal || record.originalGrandTotal || record.grandTotal,
                originalGrandTotalQuantity: latestRev.originalGrandTotalQuantity || origRev?.grandTotalQuantity || record.originalGrandTotalQuantity || record.grandTotalQuantity,
                originalProductsList: origRev?.productsList || (origRev?.productName ? [{ productName: origRev.productName }] : (record.productsList || [])),
                originalIpNumbers: origRev?.ipNumbers || (origRev?.ipNumber ? String(origRev.ipNumber).split(',').map(s => s.trim()).filter(Boolean) : (record.ipNumbers || [])),
                originalPort: origRev?.port || origRev?.portOfDischarge || record.port || record.portOfDischarge || '',
                originalPortOfDischarge: origRev?.portOfDischarge || origRev?.port || record.portOfDischarge || record.port || '',
                previousGrandTotal: prevRev?.grandTotal || origRev?.grandTotal || record.grandTotal,
                previousGrandTotalQuantity: prevRev?.grandTotalQuantity || origRev?.grandTotalQuantity || record.grandTotalQuantity,
                linkedLc,
                lcNo: latestRev.lcNo || linkedLc?.lcNo || record.lcNo || record.lcNumber || '',
                lcDate: latestRev.lcDate || linkedLc?.openingDate || linkedLc?.lcDate || record.lcDate || '',
                amendmentType: latestRev.amendmentType || record.amendmentType || 'Increase of L/C Value and Quantity',
                extendedShipmentDate: latestRev.extendedShipmentDate || record.extendedShipmentDate || '',
                extendedExpiryDate: latestRev.extendedExpiryDate || record.extendedExpiryDate || '',
                productsList: mergedRevProducts,
                showIndHsCode: mergedRevProducts.some(p => p.showIndHsCode === true),
                ipNumbers: latestRev.ipNumbers || record.ipNumbers || [],
                grandTotal: latestRev.grandTotal !== undefined && latestRev.grandTotal !== '' ? latestRev.grandTotal : record.grandTotal,
                grandTotalQuantity: latestRev.grandTotalQuantity !== undefined && latestRev.grandTotalQuantity !== '' ? latestRev.grandTotalQuantity : record.grandTotalQuantity,
                increaseValue: latestRev.increaseValue !== undefined ? latestRev.increaseValue : record.increaseValue,
                increaseQuantity: latestRev.increaseQuantity !== undefined ? latestRev.increaseQuantity : record.increaseQuantity,
                ipRecords: ipRecords || record.ipRecords || []
            };
        } else {
            const mergedMainProducts = Array.isArray(record.productsList) && record.productsList.length > 0
                ? mergeRevisionIndHsCode(record.productsList, record, products)
                : record.productsList;
            enriched = {
                ...record,
                ...(Array.isArray(mergedMainProducts) ? {
                    productsList: mergedMainProducts,
                    showIndHsCode: mergedMainProducts.some(p => p.showIndHsCode === true)
                } : {}),
                piNumber: record.piNumber,
                originalPiNumber: record.piNumber,
                linkedLc,
                lcNo: linkedLc?.lcNo || record.lcNo || record.lcNumber || '',
                lcDate: linkedLc?.openingDate || linkedLc?.lcDate || record.lcDate || '',
                ipRecords: ipRecords || record.ipRecords || []
            };
        }

        if (!enriched.exporterAddress || !enriched.exporterEmail || !enriched.exporterSignature || !enriched.exporterSeal) {
            const exp = exporters?.find(e => e.name === enriched.exporterName);
            if (exp) {
                enriched.exporterAddress = enriched.exporterAddress || exp.address;
                enriched.exporterContact = enriched.exporterContact || exp.phone;
                enriched.exporterEmail = enriched.exporterEmail || exp.email;
                enriched.exporterSignature = enriched.exporterSignature || exp.signature;
                enriched.exporterSeal = enriched.exporterSeal || exp.seal;
            }
        }
        if (!enriched.partyAddress || !enriched.partyEmail || !enriched.partySignature) {
            const imp = importers?.find(i => i.name === enriched.partyName);
            if (imp) {
                enriched.partyAddress = enriched.partyAddress || imp.address;
                enriched.partyContact = enriched.partyContact || imp.phone;
                enriched.partyEmail = enriched.partyEmail || imp.email;
                enriched.partySignature = enriched.partySignature || imp.signature;
            }
        }
        if (!enriched.bankBranch && banks?.length > 0) {
            const b = banks.find(bk => bk.name === enriched.bankName);
            if (b) enriched.bankBranch = b.branch;
        }

        return enriched;
    }, [lcRecords, exporters, importers, banks, ipRecords, products]);

    const handleReviseSubmit = async (e) => {
        e.preventDefault();
        if (!selectedRevisePiId) {
            showToast('Please select a PI Number first.', 'error');
            return;
        }
        if (!reviseFormData.reviseNo || !reviseFormData.reviseDate) {
            showToast('Revise Number and Date are required.', 'error');
            return;
        }

        // Validate revision product quantities against TOTAL LC REM (sum across all IPs with same product)
        const reviseProductsToValidate = reviseFormData.productsList || [];
        const reviseIpNumbers = reviseFormData.ipNumbers || [];
        for (const item of reviseProductsToValidate) {
            if (!item.productName || !item.quantity) continue;
            const itemQty = parseFloat(item.quantity) || 0;
            if (itemQty <= 0) continue;

            // Find original quantity in the selected PI for revision
            let oldQty = 0;
            if (selectedPiForRevise) {
                let sourceList = getPiProductsList(selectedPiForRevise);
                if (editingRevisionOriginalNo && Array.isArray(selectedPiForRevise.revisions)) {
                    const revBeingEdited = selectedPiForRevise.revisions.find(
                        r => r.reviseNo && r.reviseNo.trim().toLowerCase() === editingRevisionOriginalNo.trim().toLowerCase()
                    );
                    if (revBeingEdited && revBeingEdited.productsList) {
                        sourceList = revBeingEdited.productsList;
                    }
                }
                const origItem = sourceList.find(p =>
                    (p.productName || '').toLowerCase().trim() === (item.productName || '').toLowerCase().trim()
                );
                oldQty = parseFloat(origItem?.quantity) || 0;
            }
            const increasedQty = Math.max(0, itemQty - oldQty);
            if (increasedQty <= 0) continue; // Not increased — skip LC REM check

            // Find ALL selected IPs that share the same product name
            const matchingIpNums = reviseIpNumbers.filter(num => {
                const rec = ipRecords.find(r => r.ipNumber === num);
                return rec && (rec.productName || '').toLowerCase().trim() === (item.productName || '').toLowerCase().trim();
            });

            if (matchingIpNums.length > 0) {
                // Sum LC REM for all matching IPs
                const totalLcRem = matchingIpNums.reduce((sum, num) => {
                    const lcRem = computeLcBalance[num];
                    return sum + (lcRem !== undefined ? lcRem : 0);
                }, 0);

                if (increasedQty > totalLcRem) {
                    const ipList = matchingIpNums.join(', ');
                    showToast(
                        `⚠️ Warning: Product "${item.productName}" increased quantity (${increasedQty.toLocaleString()} Kg) exceeds combined LC REM (${totalLcRem.toLocaleString('en-US')} Kg) across IP(s): ${ipList}. Please reduce the quantity before saving.`,
                        'error'
                    );
                    return;
                }
            }
        }

        setIsReviseSaving(true);
        try {
            const pi = selectedPiForRevise;
            if (!pi) throw new Error('Selected PI not found');

            const updatedIpNumbers = reviseFormData.ipNumbers || [];
            const updatedIpNumberStr = updatedIpNumbers.join(', ');

            let totalIpQty = 0;
            updatedIpNumbers.forEach(ipNum => {
                const rec = ipRecords.find(i => i.ipNumber === ipNum);
                if (rec) totalIpQty += parseFloat(rec.quantity) || 0;
            });
            const updatedIpQuantity = totalIpQty > 0 ? totalIpQty.toString() : '';

            let latestDate = '';
            updatedIpNumbers.forEach(ipNum => {
                const rec = ipRecords.find(i => i.ipNumber === ipNum);
                if (rec && rec.closeDate && rec.closeDate > latestDate) {
                    latestDate = rec.closeDate;
                }
            });

            const currentRevisions = [...(pi.revisions || [])];
            if (currentRevisions.length === 0) {
                const originalRevision = {
                    reviseNo: 'Original PI',
                    reviseDate: pi.date,
                    validityDate: pi.validityDate,
                    placeOfReceipt: pi.placeOfReceipt,
                    portOfLoading: pi.portOfLoading,
                    portOfDischarge: pi.portOfDischarge,
                    port: pi.port || pi.portOfDischarge || '',
                    certification: pi.certification,
                    packingType: pi.packingType || '',
                    productsList: getPiProductsList(pi),
                    grandTotal: pi.grandTotal,
                    grandTotalQuantity: pi.grandTotalQuantity,
                    remarks: pi.remarks || '',
                    ipNumbers: pi.ipNumbers || (pi.ipNumber ? pi.ipNumber.split(',').map(s => s.trim()).filter(Boolean) : []),
                    revisedBy: pi.entryBy || pi.createdBy || '',
                    revisedByName: pi.entryByName || pi.createdByName || '',
                    createdAt: pi.createdAt || pi.date || new Date().toISOString()
                };
                currentRevisions.push(originalRevision);
            }

            // Check if we are updating an existing revision or adding a new one
            let targetRevIndex = -1;
            if (editingRevisionOriginalNo) {
                targetRevIndex = currentRevisions.findIndex(
                    r => r.reviseNo && r.reviseNo.trim().toLowerCase() === editingRevisionOriginalNo.trim().toLowerCase()
                );
            }

            const existingRevIndex = currentRevisions.findIndex(
                r => r.reviseNo && r.reviseNo.trim().toLowerCase() === reviseFormData.reviseNo.trim().toLowerCase()
            );

            if (editingRevisionOriginalNo) {
                if (existingRevIndex !== -1 && existingRevIndex !== targetRevIndex) {
                    showToast(`Revision number "${reviseFormData.reviseNo}" already exists for this PI.`, 'error');
                    setIsReviseSaving(false);
                    return;
                }
            } else {
                if (existingRevIndex !== -1) {
                    showToast(`Revision number "${reviseFormData.reviseNo}" already exists for this PI. Please use a new revision number.`, 'error');
                    setIsReviseSaving(false);
                    return;
                }
            }

            const cleanPiNum = String(pi.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
            const matchedLc = (lcRecords || []).find(lc => {
                const lcPi = String(lc.piNo || lc.piNumber || '').replace(/\s*\(revised\)/gi, '').trim().toLowerCase();
                return lcPi === cleanPiNum;
            });

            const origRevObj = currentRevisions.find(r => r.reviseNo === 'Original PI') || currentRevisions[0];
            const trueOriginalGrandTotal = origRevObj?.grandTotal || pi.originalGrandTotal || pi.grandTotal || '';
            const trueOriginalGrandTotalQuantity = origRevObj?.grandTotalQuantity || pi.originalGrandTotalQuantity || pi.grandTotalQuantity || '';

            const tempRecordForCalc = {
                ...pi,
                ...reviseFormData,
                revisions: currentRevisions,
                originalGrandTotal: trueOriginalGrandTotal,
                originalGrandTotalQuantity: trueOriginalGrandTotalQuantity
            };
            const calcIncreases = calculateAmendmentIncreaseValues(tempRecordForCalc);
            const finalIncreaseValue = (reviseFormData.increaseValue !== undefined && reviseFormData.increaseValue !== null && reviseFormData.increaseValue !== '' && !isNaN(parseFloat(reviseFormData.increaseValue)))
                ? String(parseFloat(reviseFormData.increaseValue).toFixed(2))
                : String(calcIncreases.increaseVal.toFixed(2));
            const finalIncreaseQuantity = (reviseFormData.increaseQuantity !== undefined && reviseFormData.increaseQuantity !== null && reviseFormData.increaseQuantity !== '' && !isNaN(parseFloat(reviseFormData.increaseQuantity)))
                ? String(parseFloat(reviseFormData.increaseQuantity).toFixed(2))
                : String(calcIncreases.increaseQty.toFixed(2));

            const revShowIndHsCode = (reviseFormData.productsList || []).some(p => p.showIndHsCode === true);
            const newRevision = {
                reviseNo: reviseFormData.reviseNo,
                reviseDate: reviseFormData.reviseDate,
                validityDate: reviseFormData.validityDate,
                placeOfReceipt: reviseFormData.placeOfReceipt,
                portOfLoading: reviseFormData.portOfLoading,
                portOfDischarge: reviseFormData.portOfDischarge,
                port: reviseFormData.port || reviseFormData.portOfDischarge || '',
                certification: reviseFormData.certification,
                packingType: reviseFormData.packingType || '',
                productsList: reviseFormData.productsList,
                showIndHsCode: revShowIndHsCode,
                grandTotal: reviseFormData.grandTotal,
                grandTotalQuantity: reviseFormData.grandTotalQuantity,
                remarks: reviseFormData.remarks,
                ipNumbers: updatedIpNumbers,
                amendmentType: reviseFormData.amendmentType || 'Increase of L/C Value and Quantity',
                extendedShipmentDate: reviseFormData.extendedShipmentDate || '',
                extendedExpiryDate: reviseFormData.extendedExpiryDate || '',
                originalGrandTotal: trueOriginalGrandTotal,
                originalGrandTotalQuantity: trueOriginalGrandTotalQuantity,
                increaseValue: finalIncreaseValue,
                increaseQuantity: finalIncreaseQuantity,
                lcNo: matchedLc?.lcNo || pi.lcNo || pi.lcNumber || '',
                lcDate: matchedLc?.openingDate || matchedLc?.lcDate || pi.lcDate || '',
                revisedBy: currentUser?.username || currentUser?.id || currentUser?.employeeId || '',
                revisedByName: currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || '',
                createdAt: (targetRevIndex !== -1 && currentRevisions[targetRevIndex]?.createdAt) ? currentRevisions[targetRevIndex].createdAt : new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };

            let updatedRevisions = [];
            if (targetRevIndex !== -1) {
                // Update in place and deduplicate any duplicate entries with this revision number
                currentRevisions.forEach((r, idx) => {
                    if (idx === targetRevIndex) {
                        updatedRevisions.push(newRevision);
                    } else {
                        const rNo = (r.reviseNo || '').trim().toLowerCase();
                        if (rNo === editingRevisionOriginalNo.trim().toLowerCase() || rNo === newRevision.reviseNo.trim().toLowerCase()) {
                            return; // skip legacy duplicates
                        }
                        updatedRevisions.push(r);
                    }
                });
            } else {
                // Brand new revision: append to list, filtering out any existing duplicates defensively
                updatedRevisions = [
                    ...currentRevisions.filter(r => (r.reviseNo || '').trim().toLowerCase() !== newRevision.reviseNo.trim().toLowerCase()),
                    newRevision
                ];
            }

            // Find the latest actual revision to set top-level PI properties
            const actualRevisions = updatedRevisions.filter(r => r.reviseNo !== 'Original PI');
            const latestRev = actualRevisions.length > 0 ? actualRevisions[actualRevisions.length - 1] : newRevision;
            const isLatest = (targetRevIndex === -1) || (targetRevIndex === currentRevisions.length - 1) || (latestRev.reviseNo === newRevision.reviseNo);

            const updatedPiData = {
                ...pi,
                revisions: updatedRevisions,
                ...(isLatest ? {
                    ipNumbers: updatedIpNumbers,
                    ipNumber: updatedIpNumberStr,
                    ipQuantity: updatedIpQuantity,
                    ipDate: latestDate,
                    validityDate: reviseFormData.validityDate,
                    placeOfReceipt: reviseFormData.placeOfReceipt,
                    portOfLoading: reviseFormData.portOfLoading,
                    portOfDischarge: reviseFormData.portOfDischarge,
                    port: reviseFormData.port || reviseFormData.portOfDischarge || '',
                    certification: reviseFormData.certification,
                    packingType: reviseFormData.packingType || '',
                    productsList: reviseFormData.productsList,
                    showIndHsCode: revShowIndHsCode,
                    grandTotal: reviseFormData.grandTotal,
                    grandTotalQuantity: reviseFormData.grandTotalQuantity,
                    remarks: reviseFormData.remarks,
                    amendmentType: reviseFormData.amendmentType || 'Increase of L/C Value and Quantity',
                    extendedShipmentDate: reviseFormData.extendedShipmentDate || '',
                    extendedExpiryDate: reviseFormData.extendedExpiryDate || '',
                    originalGrandTotal: trueOriginalGrandTotal,
                    originalGrandTotalQuantity: trueOriginalGrandTotalQuantity,
                    increaseValue: finalIncreaseValue,
                    increaseQuantity: finalIncreaseQuantity,
                    lcNo: matchedLc?.lcNo || pi.lcNo || pi.lcNumber || '',
                    lcDate: matchedLc?.openingDate || matchedLc?.lcDate || pi.lcDate || '',
                    piRevision: `${newRevision.reviseNo} DATE: ${formatDate(newRevision.reviseDate)}`,
                    revisedBy: currentUser?.username || currentUser?.id || currentUser?.employeeId || '',
                    revisedByName: currentUser?.name || currentUser?.nameEn || currentUser?.employeeName || currentUser?.fullName || '',
                    lastRevisedAt: new Date().toISOString()
                } : {}),
                isRevision: true,
                currentReviseNo: newRevision.reviseNo,
                reviseNo: newRevision.reviseNo,
                actionType: editingRevisionOriginalNo ? 'UPDATE_REVISION' : 'REVISE',
                editingRevisionNo: editingRevisionOriginalNo || undefined
            };

            await axios.put(`${API_BASE_URL}/api/pi/${selectedRevisePiId}`, updatedPiData);

            if (addNotification) {
                const actionText = editingRevisionOriginalNo ? 'updated' : 'revised';
                addNotification(
                    editingRevisionOriginalNo ? 'PI Revision Updated' : 'PI Revised',
                    `PI No: ${pi.piNumber} revision (${reviseFormData.reviseNo}) has been ${actionText} by ${currentUser?.name || currentUser?.username}.`,
                    ['Admin', 'Incharge', 'Border Manager', 'LC Manager', 'Data Entry']
                );
            }
            showToast(editingRevisionOriginalNo ? 'PI revision updated successfully!' : 'PI revision saved successfully!', 'success');
            resetReviseForm();
            fetchRecords(false);
        } catch (error) {
            console.error('Error saving PI revision:', error);
            showToast('Failed to save PI revision', 'error');
        } finally {
            setIsReviseSaving(false);
        }
    };

    const handleDeleteRevision = useCallback(async (record, revision) => {
        if (!canDeleteRevision) {
            showToast('Forbidden: You do not have permission to delete PI revisions', 'error');
            return false;
        }
        if (!record || !revision) return false;

        try {
            const currentRevisions = Array.isArray(record.revisions) ? [...record.revisions] : [];
            const updatedRevisions = currentRevisions.filter(r => String(r.reviseNo) !== String(revision.reviseNo));

            const remainingActualRevisions = updatedRevisions.filter(r => r.reviseNo !== 'Original PI');
            const originalRevision = currentRevisions.find(r => r.reviseNo === 'Original PI');

            let updatedPiData;

            if (remainingActualRevisions.length > 0) {
                const latestRev = remainingActualRevisions[remainingActualRevisions.length - 1];
                const latestIps = latestRev.ipNumbers || [];

                updatedPiData = {
                    ...record,
                    ipNumbers: latestIps,
                    ipNumber: latestIps.join(', '),
                    validityDate: latestRev.validityDate,
                    placeOfReceipt: latestRev.placeOfReceipt,
                    portOfLoading: latestRev.portOfLoading,
                    portOfDischarge: latestRev.portOfDischarge,
                    port: latestRev.port || latestRev.portOfDischarge || '',
                    certification: latestRev.certification,
                    packingType: latestRev.packingType || '',
                    productsList: latestRev.productsList || [],
                    grandTotal: latestRev.grandTotal,
                    grandTotalQuantity: latestRev.grandTotalQuantity,
                    remarks: latestRev.remarks || '',
                    piRevision: `${latestRev.reviseNo} DATE: ${formatDate(latestRev.reviseDate)}`,
                    lastRevisedAt: latestRev.createdAt || new Date().toISOString(),
                    revisions: updatedRevisions
                };
            } else {
                if (originalRevision) {
                    const origIps = originalRevision.ipNumbers || [];
                    updatedPiData = {
                        ...record,
                        ipNumbers: origIps,
                        ipNumber: origIps.join(', '),
                        validityDate: originalRevision.validityDate && originalRevision.validityDate !== 'N/A (Historical)' ? originalRevision.validityDate : record.validityDate,
                        placeOfReceipt: originalRevision.placeOfReceipt && originalRevision.placeOfReceipt !== 'N/A (Historical)' ? originalRevision.placeOfReceipt : record.placeOfReceipt,
                        portOfLoading: originalRevision.portOfLoading && originalRevision.portOfLoading !== 'N/A (Historical)' ? originalRevision.portOfLoading : record.portOfLoading,
                        portOfDischarge: originalRevision.portOfDischarge && originalRevision.portOfDischarge !== 'N/A (Historical)' ? originalRevision.portOfDischarge : record.portOfDischarge,
                        port: originalRevision.port && originalRevision.port !== 'N/A (Historical)' ? originalRevision.port : (originalRevision.portOfDischarge && originalRevision.portOfDischarge !== 'N/A (Historical)' ? originalRevision.portOfDischarge : (record.port || record.portOfDischarge || '')),
                        certification: originalRevision.certification && originalRevision.certification !== 'N/A (Historical)' ? originalRevision.certification : record.certification,
                        packingType: originalRevision.packingType && originalRevision.packingType !== 'N/A (Historical)' ? originalRevision.packingType : (record.packingType || ''),
                        productsList: originalRevision.productsList || getPiProductsList(record),
                        grandTotal: originalRevision.grandTotal !== 'N/A' ? originalRevision.grandTotal : record.grandTotal,
                        grandTotalQuantity: originalRevision.grandTotalQuantity !== 'N/A' ? originalRevision.grandTotalQuantity : record.grandTotalQuantity,
                        remarks: originalRevision.remarks && originalRevision.remarks !== 'Historical original values were not captured prior to first revision.' ? originalRevision.remarks : (record.remarks || ''),
                        piRevision: '',
                        revisions: []
                    };
                } else {
                    updatedPiData = {
                        ...record,
                        piRevision: '',
                        revisions: []
                    };
                }
            }

            updatedPiData.isRevisionDelete = true;
            updatedPiData.actionType = 'DELETE_REVISION';
            updatedPiData.deletedRevisionNo = revision.reviseNo;

            await axios.put(`${API_BASE_URL}/api/pi/${record._id}`, updatedPiData);

            setRecords(prev => prev.map(r => r._id === record._id ? updatedPiData : r));
            if (viewHistoryRecord && viewHistoryRecord._id === record._id) {
                setViewHistoryRecord(updatedPiData);
            }

            if (addNotification) {
                addNotification(
                    'PI Revision Deleted',
                    `Revision ${revision.reviseNo} for PI No: ${record.piNumber} was deleted by ${currentUser?.name || currentUser?.username}.`,
                    ['Admin', 'Incharge', 'Border Manager', 'LC Manager']
                );
            }
            showToast('PI Revision deleted successfully!', 'success');
            return true;
        } catch (error) {
            console.error('Error deleting PI revision:', error);
            showToast(`Failed to delete PI revision: ${error.response?.data?.message || error.message}`, 'error');
            return false;
        }
    }, [canDeleteRevision, currentUser, addNotification, viewHistoryRecord]);

    const handleDeleteTenPercentRecord = useCallback(async (record, revision) => {
        if (!canDeleteRevision) {
            showToast('Forbidden: You do not have permission to delete PI records', 'error');
            return false;
        }
        if (!record || !revision) return false;

        try {
            const targetRevKey = (revision.sourceRevisionNo || 'Original PI').trim().toLowerCase();
            const existingList = Array.isArray(record.tenPercentRecords)
                ? record.tenPercentRecords
                : (record.tenPercentRecord ? [record.tenPercentRecord] : []);

            const updatedList = existingList.filter(r => (r.sourceRevisionNo || 'Original PI').trim().toLowerCase() !== targetRevKey);

            const updatedPiData = {
                ...record,
                tenPercentRecord: updatedList.length > 0 ? updatedList[updatedList.length - 1] : null,
                tenPercentRecords: updatedList
            };

            const res = await axios.put(`${API_BASE_URL}/api/pi/${record._id}`, updatedPiData);
            const savedPi = res.data || updatedPiData;

            setRecords(prev => prev.map(r => r._id === record._id ? savedPi : r));
            if (viewHistoryRecord && viewHistoryRecord._id === record._id) {
                setViewHistoryRecord(savedPi);
            }

            if (addNotification) {
                addNotification(
                    '10% PI Record Deleted',
                    `10% PI record for ${revision.sourceRevisionNo || 'Original PI'} (PI: ${record.piNumber}) was deleted by ${currentUser?.name || currentUser?.username}.`,
                    ['Admin', 'Incharge', 'Border Manager', 'LC Manager']
                );
            }
            showToast('10% PI record deleted successfully!', 'success');
            return true;
        } catch (error) {
            console.error('Error deleting 10% PI record:', error);
            showToast(error.response?.data?.message || 'Failed to delete 10% PI record', 'error');
            return false;
        }
    }, [canDeleteRevision, currentUser, addNotification, viewHistoryRecord]);

    // High-performance product name lookup map (O(1))
    const productNameMap = useMemo(() => {
        const map = new Map();
        if (!Array.isArray(products) || products.length === 0) return map;
        for (let i = 0; i < products.length; i++) {
            const p = products[i];
            const pIpName = (p.ipName || '').trim().toLowerCase();
            const pName = (p.name || '').trim().toLowerCase();
            if (pIpName) map.set(pIpName, p.name);
            if (pName) map.set(pName, p.name);
        }
        return map;
    }, [products]);

    // Helper: Map raw / IP product name to standard ERP product name for table display
    const getStandardProductName = useCallback((rawName) => {
        if (!rawName) return '';
        const clean = String(rawName).trim().toLowerCase();
        if (!clean) return '';
        return productNameMap.get(clean) || rawName;
    }, [productNameMap]);

    const filteredRecords = useMemo(() => {
        return records.filter(record => {
            const isSearching = Boolean(searchQuery && searchQuery.trim());

            // Intelligent Multi-term Flexible Search
            if (isSearching) {
                const searchTokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
                const entryByName = getEntryByName(record.entryBy || record.createdBy || record.userId, record.entryByName || record.createdByName);
                const isLcDone = checkIsLcDone(record);
                const computedStatus = isLcDone ? 'lc done' : ((!record.ipNumber && (!record.ipNumbers || record.ipNumbers.length === 0)) ? 'ip missing' : (record.status || '').toLowerCase());
                
                const rawPi = String(record.piNumber || '').toLowerCase();
                const cleanPi = rawPi.replace(/[^a-z0-9]/g, '');
                const rawIp = String(record.ipNumber || '').toLowerCase();
                const cleanIp = rawIp.replace(/[^a-z0-9]/g, '');
                
                const productListNames = (record.productsList || []).map(p => `${p.productName || ''} ${getStandardProductName(p.productName) || ''}`).join(' ');
                const piNumbersList = (record.piNumbers || []).join(' ');
                const ipNumbersList = (record.ipNumbers || []).join(' ');
                const revPortStr = (record.revisions || []).map(r => `${r.port || ''} ${r.portOfDischarge || ''} ${r.portOfLoading || ''}`).join(' ');
                const portStr = `${record.port || ''} ${record.portOfLoading || ''} ${record.portOfDischarge || ''} ${revPortStr}`;
                const datesStr = `${record.date || ''} ${formatDate(record.date)} ${formatDate(record.createdAt)}`;

                const combinedBlob = [
                    rawPi,
                    cleanPi,
                    piNumbersList,
                    rawIp,
                    cleanIp,
                    ipNumbersList,
                    String(record.partyName || ''),
                    String(record.exporterName || ''),
                    String(record.productName || ''),
                    getStandardProductName(record.productName),
                    productListNames,
                    portStr,
                    datesStr,
                    computedStatus,
                    String(record.entryBy || ''),
                    String(entryByName || '')
                ].join(' ').toLowerCase();

                const cleanBlob = combinedBlob.replace(/[^a-z0-9]/g, '');

                const matchesSearch = searchTokens.every(token => {
                    const cleanToken = token.replace(/[^a-z0-9]/g, '');
                    if (combinedBlob.includes(token)) return true;
                    if (cleanToken && cleanBlob.includes(cleanToken)) return true;
                    return false;
                });

                if (!matchesSearch) return false;
            }

            // Advanced Filters (Date range is bypassed when searching)
            if (!isSearching) {
                if (piFilters.startDate && record.date && record.date < piFilters.startDate) return false;
                if (piFilters.endDate && record.date && record.date > piFilters.endDate) return false;

                // Quick range filtering
                if (piFilters.quickRange && piFilters.quickRange !== 'all' && piFilters.quickRange !== 'custom') {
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

                    const latestRevDate = record.revisions && record.revisions.length > 0
                        ? record.revisions[record.revisions.length - 1].reviseDate
                        : null;

                    const targetDate = parseLocalDate(latestRevDate) || parseLocalDate(record.date) || parseLocalDate(record.piDate) || parseLocalDate(record.createdAt);
                    if (!targetDate) return false;

                    const now = new Date();
                    if (piFilters.quickRange === 'weekly') {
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
                    } else if (piFilters.quickRange === 'monthly') {
                        const month = parseInt(piFilters.selectedMonth || (now.getMonth() + 1));
                        const year = parseInt(piFilters.selectedYear || now.getFullYear());
                        if (targetDate.getMonth() + 1 !== month || targetDate.getFullYear() !== year) {
                            return false;
                        }
                    } else if (piFilters.quickRange === 'yearly') {
                        const year = parseInt(piFilters.selectedYear || now.getFullYear());
                        if (targetDate.getFullYear() !== year) {
                            return false;
                        }
                    }
                }
            }

            if (piFilters.port) {
                const filterPort = piFilters.port.trim().toLowerCase();
                const actualRevs = (record.revisions || []).filter(r => r.reviseNo !== 'Original PI');
                const latestRev = actualRevs.length > 0 ? actualRevs[actualRevs.length - 1] : null;
                const recordPort = (latestRev?.port || record.port || '').trim().toLowerCase();
                const recordDischarge = (latestRev?.portOfDischarge || record.portOfDischarge || '').trim().toLowerCase();
                const recordLoading = (latestRev?.portOfLoading || record.portOfLoading || '').trim().toLowerCase();
                if (recordPort !== filterPort && recordDischarge !== filterPort && recordLoading !== filterPort) return false;
            }

            if (piFilters.importerName && (record.partyName || '').trim().toLowerCase() !== piFilters.importerName.toLowerCase()) return false;
            if (piFilters.exporterName && (record.exporterName || '').trim().toLowerCase() !== piFilters.exporterName.toLowerCase()) return false;

            if (piFilters.productName) {
                const matchesFilterProduct = (record.productName || '').trim().toLowerCase() === piFilters.productName.toLowerCase() ||
                    (record.productsList && record.productsList.some(p => (p.productName || '').trim().toLowerCase() === piFilters.productName.toLowerCase()));
                if (!matchesFilterProduct) return false;
            }

            return true;
        });
    }, [records, searchQuery, piFilters, checkIsLcDone, getStandardProductName, getEntryByName]);

    // Date and Column Sorting (default: create date descending)
    const [sortConfig, setSortConfig] = useState({ key: 'createdAt', direction: 'desc' });

    const requestSort = (key) => {
        setSortConfig(prev => {
            if (prev.key === key) {
                return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
            }
            return { key, direction: (key === 'date' || key === 'createdAt') ? 'desc' : 'asc' };
        });
    };

    const getRecordEffectiveCreateDate = useCallback((record) => {
        if (!record) return '';
        const revisions = record.revisions || [];
        const actualRevisions = revisions.filter(r => r.reviseNo !== 'Original PI');
        if (actualRevisions.length > 0) {
            const lastRev = actualRevisions[actualRevisions.length - 1];
            return lastRev.createdAt || record.lastRevisedAt || lastRev.reviseDate || record.createdAt || '';
        }
        if (revisions.length > 0) {
            const lastRev = revisions[revisions.length - 1];
            if (lastRev.reviseNo !== 'Original PI') {
                return lastRev.createdAt || record.lastRevisedAt || lastRev.reviseDate || record.createdAt || '';
            }
        }
        return record.createdAt || record.date || '';
    }, []);

    const getRecordCreateDateTime = (record) => {
        const dVal = getRecordEffectiveCreateDate(record);
        if (!dVal) return 0;
        if (dVal instanceof Date) return isNaN(dVal.getTime()) ? 0 : dVal.getTime();
        const str = String(dVal).trim();
        if (str.includes('T')) {
            const t = new Date(str).getTime();
            if (!isNaN(t)) return t;
        }
        if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
            const [y, m, d] = str.split('T')[0].split('-').map(Number);
            return new Date(y, m - 1, d).getTime();
        }
        if (/^\d{2}[-/]\d{2}[-/]\d{4}/.test(str)) {
            const [d, m, y] = str.split(/[-/]/).map(Number);
            return new Date(y, m - 1, d).getTime();
        }
        const t = new Date(str).getTime();
        return isNaN(t) ? 0 : t;
    };

    const getRecordEffectiveDate = (record) => {
        if (!record) return '';
        if (record.revisions && record.revisions.length > 0) {
            const lastRev = record.revisions[record.revisions.length - 1];
            if (lastRev && lastRev.reviseDate) return lastRev.reviseDate;
        }
        return record.date || record.piDate || record.createdAt || '';
    };

    const getRecordDateTime = (record) => {
        const dVal = getRecordEffectiveDate(record);
        if (!dVal) return 0;
        if (dVal instanceof Date) return isNaN(dVal.getTime()) ? 0 : dVal.getTime();
        const str = String(dVal).trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
            const [y, m, d] = str.split('T')[0].split('-').map(Number);
            return new Date(y, m - 1, d).getTime();
        }
        if (/^\d{2}[-/]\d{2}[-/]\d{4}/.test(str)) {
            const [d, m, y] = str.split(/[-/]/).map(Number);
            return new Date(y, m - 1, d).getTime();
        }
        const t = new Date(str).getTime();
        return isNaN(t) ? 0 : t;
    };

    const sortedRecords = useMemo(() => {
        const list = [...filteredRecords];
        if (!sortConfig.key) return list;

        return list.sort((a, b) => {
            let res = 0;
            if (sortConfig.key === 'createdAt') {
                const timeA = getRecordCreateDateTime(a);
                const timeB = getRecordCreateDateTime(b);
                res = timeA - timeB;
            } else if (sortConfig.key === 'date') {
                const timeA = getRecordDateTime(a);
                const timeB = getRecordDateTime(b);
                res = timeA - timeB;
            } else if (sortConfig.key === 'piNumber') {
                res = (a.piNumber || '').localeCompare(b.piNumber || '', undefined, { numeric: true, sensitivity: 'base' });
            } else if (sortConfig.key === 'partyName') {
                res = (a.partyName || '').localeCompare(b.partyName || '', undefined, { sensitivity: 'base' });
            } else if (sortConfig.key === 'exporterName') {
                res = (a.exporterName || '').localeCompare(b.exporterName || '', undefined, { sensitivity: 'base' });
            } else if (sortConfig.key === 'port') {
                const portA = a.port || a.portOfLoading || a.portOfDischarge || '';
                const portB = b.port || b.portOfLoading || b.portOfDischarge || '';
                res = portA.localeCompare(portB, undefined, { sensitivity: 'base' });
            } else if (sortConfig.key === 'product') {
                const prodA = a.productsList?.[0]?.productName || a.productName || '';
                const prodB = b.productsList?.[0]?.productName || b.productName || '';
                res = prodA.localeCompare(prodB, undefined, { sensitivity: 'base' });
            } else if (sortConfig.key === 'quantity') {
                const qtyA = a.productsList && a.productsList.length > 0
                    ? a.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
                    : (parseFloat(a.grandTotalQuantity || a.quantity) || 0);
                const qtyB = b.productsList && b.productsList.length > 0
                    ? b.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
                    : (parseFloat(b.grandTotalQuantity || b.quantity) || 0);
                res = qtyA - qtyB;
            } else if (sortConfig.key === 'grandTotal') {
                const gtA = parseFloat(a.grandTotal) || 0;
                const gtB = parseFloat(b.grandTotal) || 0;
                res = gtA - gtB;
            } else if (sortConfig.key === 'status') {
                const isLcDoneA = checkIsLcDone(a);
                const statusA = isLcDoneA ? 'lc done' : (a.status || '');
                const isLcDoneB = checkIsLcDone(b);
                const statusB = isLcDoneB ? 'lc done' : (b.status || '');
                res = statusA.localeCompare(statusB, undefined, { sensitivity: 'base' });
            }

            if (res === 0) {
                const createdA = new Date(a.createdAt || 0).getTime();
                const createdB = new Date(b.createdAt || 0).getTime();
                if (createdA !== createdB) {
                    res = createdA - createdB;
                } else {
                    res = String(a.piNumber || '').localeCompare(String(b.piNumber || ''));
                }
            }

            return sortConfig.direction === 'asc' ? res : -res;
        });
    }, [filteredRecords, sortConfig, checkIsLcDone]);

    const totalPages = Math.max(1, Math.ceil(sortedRecords.length / pageSize));

    useEffect(() => {
        if (currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [totalPages, currentPage]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, piFilters]);

    const paginatedRecords = useMemo(() => {
        if (pageSize >= sortedRecords.length) return sortedRecords;
        const start = (currentPage - 1) * pageSize;
        return sortedRecords.slice(start, start + pageSize);
    }, [sortedRecords, currentPage, pageSize]);

    useEffect(() => {
        if (!highlightId) return;
        const cleanH = String(highlightId).toLowerCase().trim();
        const matcher = (r) =>
            String(r._id) === cleanH ||
            (r.piNumber && String(r.piNumber).toLowerCase().trim() === cleanH) ||
            (r.piNumber && String(r.piNumber).toLowerCase().split(/[,&]+/).some(p => p.trim() === cleanH));

        const targetPage = computePageForMatch(sortedRecords, matcher, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) setCurrentPage(targetPage);
        } else if ((records || []).some(matcher)) {
            if (searchQuery) setSearchQuery('');
            setPiFilters(prev => {
                const hasActive =
                    (prev.quickRange && prev.quickRange !== 'all') ||
                    prev.startDate || prev.endDate ||
                    prev.port || prev.exporterName || prev.importerName ||
                    prev.productName || prev.bankName;
                if (!hasActive) return prev;
                return {
                    ...initialPiFilterState,
                    quickRange: 'all',
                    startDate: '',
                    endDate: ''
                };
            });
        }
        return watchAndScrollToHighlight(rowRefs, highlightId);
    }, [highlightId, sortedRecords, records, pageSize]);

    const handleToggleCardExpand = useCallback((id) => {
        setExpandedCardId(prev => (prev === id ? null : id));
    }, []);

    const handleViewRecord = useCallback((record) => {
        setViewHistoryRecord(record);
    }, []);

    const handlePdfRecord = useCallback((record) => {
        const enriched = getEnrichedPiForPdf(record);
        if (!enriched) return;
        if (enriched.invoiceStyle === 'Style 2 AAS' || enriched.invoiceStyle === 'Style 3') {
            generatePI2PDF(enriched);
        } else {
            generatePIPDF(enriched);
        }
    }, [getEnrichedPiForPdf]);

    const handleDownloadBankAppDocx = useCallback(async (record) => {
        const enriched = getEnrichedPiForPdf(record);
        if (!enriched) return;
        try {
            await generateBankApplicationDocx(enriched);
            showToast('Bank Application (DOCX) generated successfully!', 'success');
        } catch (err) {
            console.error('Error generating Bank Application DOCX:', err);
            showToast('Failed to generate Bank Application DOCX', 'error');
        }
    }, [getEnrichedPiForPdf]);

    const handleEditRecord = useCallback((record) => {
        handleEdit(record);
    }, [handleEdit]);

    const handleDeleteRecord = useCallback((id) => {
        handleDelete(id);
    }, [handleDelete]);

    return (
        <div className="pi-management space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                {!showForm && !showReviseForm && !showTenPercentForm ? (
                    <>
                        <div className="w-full md:w-1/4 text-center md:text-left">
                            <h2 className="text-2xl font-bold text-gray-800" style={{ margin: 0 }}>Proforma Invoice (PI)</h2>
                        </div>

                        <div className="w-full md:flex-1 md:max-w-md md:mx-auto relative group px-2 md:px-0">
                            <div className="absolute inset-y-0 left-0 pl-5 md:pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search PI No, Importer, or Product..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="block w-full pl-12 md:pl-10 pr-4 py-2.5 md:py-2 bg-white/50 border border-gray-200 rounded-xl text-[13px] text-center md:text-left placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none shadow-sm focus:bg-white"
                            />
                        </div>
                    </>
                ) : (
                    <div className="hidden md:block md:flex-1"></div>
                )}

                {!showForm && !showReviseForm && !showTenPercentForm && (
                    <div className="w-full md:w-auto flex flex-row justify-end gap-2 sm:gap-3 z-[60]">
                        {/* Filter Button & Panel */}
                        <div className="relative">
                            <button
                                ref={piFilterButtonRef}
                                onClick={() => setShowPiFilterPanel(!showPiFilterPanel)}
                                className={`w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-xl transition-all border h-[40px] ${showPiFilterPanel || Object.entries(piFilters).some(([k, v]) => k === 'quickRange' ? (v !== 'all' && v !== '') : (k === 'selectedMonth' || k === 'selectedYear' ? false : v !== '')) ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                            >
                                <FunnelIcon className={`w-4 h-4 ${(showPiFilterPanel || (piFilters && Object.entries(piFilters).some(([k, v]) => k === 'quickRange' ? (v !== 'all' && v !== '') : (k === 'selectedMonth' || k === 'selectedYear' ? false : v !== '')))) ? 'text-white' : 'text-gray-400'}`} />
                                <span className="text-sm font-medium">Filter</span>
                            </button>

                            {/* Floating Filter Panel */}
                            {showPiFilterPanel && piFilters && (
                                <div ref={piFilterPanelRef} className="fixed inset-x-4 top-24 md:absolute md:inset-auto md:right-0 md:mt-3 w-auto md:w-[450px] bg-white/95 backdrop-blur-2xl border border-gray-100 rounded-2xl shadow-2xl z-[60] p-4 md:p-6 animate-in fade-in zoom-in duration-200 text-left">
                                    <div className="flex items-center justify-between mb-6 pb-2 border-b border-gray-50">
                                        <h4 className="font-extrabold text-gray-900 text-lg">Advance Filter</h4>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                localStorage.setItem('pi_quick_range_default', 'all');
                                                setPiFilters({ ...initialPiFilterState, quickRange: 'all' });
                                                setFilterSearchInputs({
                                                    portSearch: '',
                                                    exporterSearch: '',
                                                    importerSearch: '',
                                                    productSearch: ''
                                                });
                                                setFilterDropdownOpen(initialFilterDropdownState);
                                                setShowPiFilterPanel(false);
                                            }}
                                            className="text-[11px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-widest"
                                        >
                                            RESET ALL
                                        </button>
                                    </div>

                                    <div className="space-y-5">
                                        {/* Quick Range */}
                                        <div className="space-y-2 text-center">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">FILTER BY RANGE</label>
                                            <div className="flex flex-wrap justify-center gap-2">
                                                {['all', 'weekly', 'monthly', 'yearly'].map(range => (
                                                    <button
                                                        key={range}
                                                        type="button"
                                                        onClick={() => {
                                                            localStorage.setItem('pi_quick_range_default', range);
                                                            setPiFilters(prev => ({ ...prev, quickRange: range, startDate: '', endDate: '' }));
                                                        }}
                                                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${piFilters.quickRange === range ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                                                    >
                                                        {range.charAt(0).toUpperCase() + range.slice(1)}
                                                    </button>
                                                ))}
                                            </div>
                                            {/* Month dropdown for monthly */}
                                            {piFilters.quickRange === 'monthly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={piFilters.selectedMonth || new Date().getMonth() + 1}
                                                        onChange={(e) => setPiFilters(prev => ({ ...prev, selectedMonth: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => (
                                                            <option key={i + 1} value={i + 1}>{m}</option>
                                                        ))}
                                                    </select>
                                                    <select
                                                        value={piFilters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setPiFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                            <option key={y} value={y}>{y}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                            {/* Year dropdown for yearly */}
                                            {piFilters.quickRange === 'yearly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={piFilters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setPiFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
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
                                                value={piFilters.startDate}
                                                onChange={(e) => setPiFilters(prev => ({ ...prev, startDate: e.target.value, quickRange: 'custom' }))}
                                                compact={true}
                                            />
                                            <CustomDatePicker
                                                label="To Date"
                                                value={piFilters.endDate}
                                                onChange={(e) => setPiFilters(prev => ({ ...prev, endDate: e.target.value, quickRange: 'custom' }))}
                                                compact={true}
                                                rightAlign={true}
                                            />
                                        </div>

                                        {/* Port & Product Row */}
                                        <div className="grid grid-cols-2 gap-4">
                                            {/* Port Filter */}
                                            <div className="space-y-1.5 relative" ref={portFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Port</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filterSearchInputs.portSearch}
                                                        onChange={(e) => {
                                                            setFilterSearchInputs({ ...filterSearchInputs, portSearch: e.target.value });
                                                            setFilterDropdownOpen({ ...initialFilterDropdownState, port: true });
                                                        }}
                                                        onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, port: true })}
                                                        placeholder={piFilters.port || "Search Port..."}
                                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10 ${piFilters.port ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {piFilters.port && (
                                                            <button type="button" onClick={() => { setPiFilters({ ...piFilters, port: '' }); setFilterSearchInputs({ ...filterSearchInputs, portSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {filterDropdownOpen.port && (() => {
                                                    const filtered = getFilteredOptions('piFilterPort') || [];
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(opt => (
                                                                <button key={opt} type="button" onClick={() => { setPiFilters({ ...piFilters, port: opt }); setFilterSearchInputs({ ...filterSearchInputs, portSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{opt}</button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>

                                            {/* Product Filter */}
                                            <div className="space-y-1.5 relative" ref={productFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Product</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filterSearchInputs.productSearch}
                                                        onChange={(e) => {
                                                            setFilterSearchInputs({ ...filterSearchInputs, productSearch: e.target.value });
                                                            setFilterDropdownOpen({ ...initialFilterDropdownState, product: true });
                                                        }}
                                                        onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, product: true })}
                                                        placeholder={piFilters.productName || "Search Product..."}
                                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10 ${piFilters.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {piFilters.productName && (
                                                            <button type="button" onClick={() => { setPiFilters({ ...piFilters, productName: '' }); setFilterSearchInputs({ ...filterSearchInputs, productSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {filterDropdownOpen.product && (() => {
                                                    const filtered = getFilteredOptions('piFilterProduct') || [];
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(opt => (
                                                                <button key={opt} type="button" onClick={() => { setPiFilters({ ...piFilters, productName: opt }); setFilterSearchInputs({ ...filterSearchInputs, productSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{opt}</button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>
                                        </div>

                                        {/* Importer Filter */}
                                        <div className="space-y-1.5 relative" ref={importerFilterRef}>
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Importer</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={filterSearchInputs.importerSearch}
                                                    onChange={(e) => {
                                                        setFilterSearchInputs({ ...filterSearchInputs, importerSearch: e.target.value });
                                                        setFilterDropdownOpen({ ...initialFilterDropdownState, importer: true });
                                                    }}
                                                    onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, importer: true })}
                                                    placeholder={piFilters.importerName || "Search Importer..."}
                                                    className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10 ${piFilters.importerName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                />
                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                    {piFilters.importerName && (
                                                        <button type="button" onClick={() => { setPiFilters({ ...piFilters, importerName: '' }); setFilterSearchInputs({ ...filterSearchInputs, importerSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                </div>
                                            </div>
                                            {filterDropdownOpen.importer && (() => {
                                                const filtered = getFilteredOptions('piFilterImporter') || [];
                                                return filtered.length > 0 ? (
                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                        {filtered.map(opt => (
                                                            <button key={opt} type="button" onClick={() => { setPiFilters({ ...piFilters, importerName: opt }); setFilterSearchInputs({ ...filterSearchInputs, importerSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{opt}</button>
                                                        ))}
                                                    </div>
                                                ) : null;
                                            })()}
                                        </div>

                                        {/* Exporter Filter */}
                                        <div className="space-y-1.5 relative" ref={exporterFilterRef}>
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Exporter</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={filterSearchInputs.exporterSearch}
                                                    onChange={(e) => {
                                                        setFilterSearchInputs({ ...filterSearchInputs, exporterSearch: e.target.value });
                                                        setFilterDropdownOpen({ ...initialFilterDropdownState, exporter: true });
                                                    }}
                                                    onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, exporter: true })}
                                                    placeholder={piFilters.exporterName || "Search Exporter..."}
                                                    className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-10 ${piFilters.exporterName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                />
                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                    {piFilters.exporterName && (
                                                        <button type="button" onClick={() => { setPiFilters({ ...piFilters, exporterName: '' }); setFilterSearchInputs({ ...filterSearchInputs, exporterSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                </div>
                                            </div>
                                            {filterDropdownOpen.exporter && (() => {
                                                const filtered = getFilteredOptions('piFilterExporter') || [];
                                                return filtered.length > 0 ? (
                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                        {filtered.map(opt => (
                                                            <button key={opt} type="button" onClick={() => { setPiFilters({ ...piFilters, exporterName: opt }); setFilterSearchInputs({ ...filterSearchInputs, exporterSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{opt}</button>
                                                        ))}
                                                    </div>
                                                ) : null;
                                            })()}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {canManage && (
                            <>
                                <button
                                    onClick={() => {
                                        setShowForm(false);
                                        setShowTenPercentForm(false);
                                        setShowReviseForm(true);
                                    }}
                                    className="flex-1 md:flex-none px-4 py-2 border border-blue-200 bg-blue-50/10 hover:bg-blue-50/50 text-blue-600 font-bold rounded-xl transition-all transform active:scale-95 md:hover:scale-105 flex items-center justify-center whitespace-nowrap text-sm h-[40px]"
                                >
                                    <FileTextIcon className="w-4 h-4 mr-1.5 text-blue-500" />
                                    <span>PI Revise</span>
                                </button>
                                <button
                                    onClick={() => {
                                        resetForm();
                                        setShowReviseForm(false);
                                        setShowTenPercentForm(false);
                                        setShowForm(true);
                                    }}
                                    className="flex-1 md:flex-none px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl shadow-lg shadow-blue-500/30 transition-all transform hover:scale-105 flex items-center justify-center whitespace-nowrap h-[40px]"
                                >
                                    <span className="mr-1.5 font-bold text-lg leading-none">+</span> Add New
                                </button>
                            </>
                        )}
                    </div>
                ) || (
                        <div className="hidden md:block md:flex-1"></div>
                    )}
            </div>

            {showForm && (
                <div className="pi-form relative rounded-2xl bg-white/95 md:bg-white/70 backdrop-blur-md md:backdrop-blur-xl border border-white/50 shadow-2xl p-4 sm:p-6 md:p-8 transition-all duration-300 w-full min-w-0 max-w-full">

                    <div className="flex items-center justify-between mb-4 md:mb-6 border-b border-gray-200/50 pb-3 md:pb-4 relative z-10">
                        <h3 className="text-lg md:text-xl font-semibold text-gray-800">{editingId ? 'Edit PI Record' : 'New PI Creation'}</h3>
                        <button 
                            type="button"
                            onClick={() => { setShowForm(false); resetForm(); }} 
                            className="p-1.5 md:p-2 rounded-xl text-gray-400 hover:text-red-500 hover:bg-red-50 active:scale-95 transition-all"
                            title="Close Form"
                        >
                            <XIcon className="w-5 h-5 md:w-6 md:h-6" />
                        </button>
                    </div>

                    <form
                        onSubmit={handleSubmit}
                        noValidate
                        className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6 relative z-10"
                    >
                        {/* --- IP Section --- */}
                        <div className="col-span-full space-y-4">
                            {/* IP Search Input */}
                            <div className="space-y-2 relative dropdown-container max-w-md" ref={ipNumberRef}>
                                <label className="text-sm font-medium text-gray-700">IP Search & Selection</label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        name="ipSearch"
                                        value={ipSearch}
                                        onChange={(e) => { setIpSearch(e.target.value); setActiveDropdown('ipNumber'); setHighlightedIndex(-1); }}
                                        onFocus={() => {
                                            setActiveDropdown('ipNumber');
                                            setHighlightedIndex(-1);
                                            if (!ipRecords || ipRecords.length === 0) ensureIpRecordsLoaded();
                                        }}
                                        onKeyDown={(e) => handleDropdownKeyDown(e, 'ipNumber', filteredIpRecords, 'ipNumber')}
                                        placeholder="Search & Select IP Numbers..."
                                        autoComplete="off"
                                        className="w-full px-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                    />
                                    {activeDropdown === 'ipNumber' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-gray-50">
                                            {isLoadingIpRecords || !ipRecords || ipRecords.length === 0 ? (
                                                <div className="px-4 py-4 text-center text-xs text-gray-500 flex items-center justify-center space-x-2">
                                                    <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                                                    <span>Loading IP Numbers...</span>
                                                </div>
                                            ) : filteredIpRecords.length === 0 ? (
                                                <div className="px-4 py-4 text-center text-xs text-gray-400">
                                                    No matching IP records found
                                                </div>
                                            ) : (
                                                filteredIpRecords.slice(0, 100).map((ip, idx) => {
                                                    const isSelected = formData.ipNumbers && formData.ipNumbers.includes(ip.ipNumber);
                                                    return (
                                                        <button
                                                            key={ip._id || ip.ipNumber || idx}
                                                            type="button"
                                                            onMouseDown={() => handleDropdownSelect('ipNumber', ip.ipNumber)}
                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                            className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between transition-colors ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                        >
                                                            <div className="flex flex-col pr-2 min-w-0">
                                                                <span className="font-bold truncate">{ip.ipNumber}</span>
                                                                <span className="text-[10px] text-gray-500 truncate">{ip.ipParty} • {ip.productName}</span>
                                                            </div>
                                                            {isSelected && (
                                                                <span className="text-blue-600 font-bold text-sm ml-2 flex-shrink-0">✓</span>
                                                            )}
                                                        </button>
                                                    );
                                                })
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Selected IPs Rows */}
                            {formData.ipNumbers && formData.ipNumbers.length > 0 && (
                                <div className="space-y-3 bg-gray-50/50 p-4 rounded-xl border border-gray-200/40">
                                    <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Selected Import Permits (IP)</h4>
                                    <div className="space-y-2">
                                        {formData.ipNumbers.map((ipNum) => {
                                            const ipRec = ipRecords.find(i => i.ipNumber === ipNum);
                                            const qty = ipRec?.quantity || '';
                                            const closeDate = ipRec?.closeDate ? formatDate(ipRec.closeDate) : '';
                                            return (
                                                <div key={ipNum} className="flex flex-col md:flex-row items-start md:items-center gap-4 bg-white p-3 rounded-lg border border-gray-200 shadow-sm">
                                                    <div className="flex-1 min-w-[150px]">
                                                        <label className="block text-[10px] font-bold text-gray-400 uppercase">IP Number</label>
                                                        <span className="text-sm font-semibold text-gray-800">{ipNum}</span>
                                                    </div>
                                                    <div className="flex-1 min-w-[120px]">
                                                        <label className="block text-[10px] font-bold text-gray-400 uppercase">IP Quantity</label>
                                                        <span className="text-sm font-medium text-gray-700">{qty}</span>
                                                    </div>
                                                    <div className="flex-1 min-w-[120px]">
                                                        <label className="block text-[10px] font-bold text-gray-400 uppercase">IP Balance</label>
                                                        {(() => {
                                                            const snapshot = formData.ipSnapshots?.[ipNum];
                                                            const balance = (snapshot && snapshot.ipBalance !== null && snapshot.ipBalance !== undefined)
                                                                ? snapshot.ipBalance
                                                                : computeIpBalance[ipNum];
                                                            const hasBalance = balance !== undefined;
                                                            const isLow = hasBalance && balance < 50000;
                                                            return (
                                                                <span className={`text-sm font-bold ${!hasBalance ? 'text-gray-400' :
                                                                    isLow ? 'text-red-600' : 'text-emerald-600'
                                                                    }`}>
                                                                    {hasBalance ? balance.toLocaleString('en-US') + ' Kg' : '—'}
                                                                </span>
                                                            );
                                                        })()}
                                                    </div>
                                                    <div className="flex-1 min-w-[120px]">
                                                        <label className="block text-[10px] font-bold text-gray-400 uppercase">LC REM</label>
                                                        {(() => {
                                                            const snapshot = formData.ipSnapshots?.[ipNum];
                                                            const lcBalance = (snapshot && snapshot.lcRem !== null && snapshot.lcRem !== undefined)
                                                                ? snapshot.lcRem
                                                                : computeLcBalance[ipNum];
                                                            const hasLcBalance = lcBalance !== undefined;
                                                            const isLow = hasLcBalance && lcBalance < 50000;
                                                            return (
                                                                <span className={`text-sm font-bold ${!hasLcBalance ? 'text-gray-400' :
                                                                    isLow ? 'text-red-600' : 'text-emerald-600'
                                                                    }`}>
                                                                    {hasLcBalance ? lcBalance.toLocaleString('en-US') + ' Kg' : '—'}
                                                                </span>
                                                            );
                                                        })()}
                                                    </div>
                                                    <div className="flex-1 min-w-[120px]">
                                                        <label className="block text-[10px] font-bold text-gray-400 uppercase">IP Closing Date</label>
                                                        <span className="text-sm font-medium text-gray-700">{closeDate || 'N/A'}</span>
                                                    </div>
                                                    <div className="flex-shrink-0">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDropdownSelect('ipNumber', ipNum)}
                                                            className="text-red-500 hover:text-red-700 p-1.5 rounded-lg hover:bg-red-50 transition-all duration-200"
                                                            title="Remove IP"
                                                        >
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* --- PI Info --- */}
                        <CustomDatePicker
                            label="Date"
                            name="date"
                            value={formData.date}
                            onChange={handleInputChange}
                            required
                            compact={true}
                        />

                        <CustomDatePicker
                            label="Validity Date"
                            name="validityDate"
                            value={formData.validityDate}
                            onChange={handleInputChange}
                            required
                            compact={true}
                        />

                        {/* --- PI Number Section with Multi-Select Auto-Suggest --- */}
                        <div className="space-y-2 relative dropdown-container" ref={piNumberRef}>
                            <div className="flex items-center justify-between">
                                <label className="text-sm font-medium text-gray-700">PI Number</label>
                                {isDuplicatePiNumber && (
                                    <span className="text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full flex items-center gap-1 animate-pulse">
                                        ⚠️ Duplicate PI No
                                    </span>
                                )}
                            </div>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="piNumber"
                                    value={formData.piNumber || ''}
                                    onChange={(e) => {
                                        handleInputChange(e);
                                        setActiveDropdown('piNumber');
                                        setHighlightedIndex(-1);
                                    }}
                                    onFocus={() => { setActiveDropdown('piNumber'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'piNumber', filteredPiSuggestions, 'piNumber')}
                                    autoComplete="off"
                                    placeholder="Enter or select PI Number(s)..."
                                    className={`w-full px-4 py-2 bg-white/50 border rounded-lg focus:ring-2 outline-none transition-all ${isDuplicatePiNumber ? 'border-red-500 bg-red-50/30 text-red-900 focus:ring-red-500 focus:border-red-500' : 'border-gray-200/60 focus:ring-blue-500'}`}
                                />
                                {activeDropdown === 'piNumber' && filteredPiSuggestions.length > 0 && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto custom-scrollbar p-1">
                                        {filteredPiSuggestions.map((piNum, idx) => {
                                            const currentParts = (formData.piNumber || '').split(',').map(p => p.trim()).filter(Boolean);
                                            const isSelected = currentParts.some(p => p.toLowerCase() === piNum.toLowerCase());
                                            return (
                                                <button
                                                    key={piNum || idx}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('piNumber', piNum)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-3.5 py-2.5 rounded-lg text-left text-sm flex items-center justify-between transition-colors ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700 hover:bg-gray-50'}`}
                                                >
                                                    <span className="font-mono text-sm">{piNum}</span>
                                                    <div className="flex items-center gap-2">
                                                        {idx === 0 && (
                                                            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200">
                                                                Last Used
                                                            </span>
                                                        )}
                                                        {isSelected && (
                                                            <span className="text-blue-600 font-bold text-sm">✓</span>
                                                        )}
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                            {isDuplicatePiNumber && (
                                <p className="text-xs text-red-600 font-semibold flex items-center gap-1 mt-1 animate-in fade-in duration-200">
                                    <svg className="w-3.5 h-3.5 shrink-0 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                    </svg>
                                    <span>Duplicate PI Number detected! This PI Number already exists and cannot be saved.</span>
                                </p>
                            )}
                        </div>

                        {/* --- Exporter Section --- */}
                        <div className="space-y-2 relative dropdown-container" ref={exporterRef}>
                            <label className="text-sm font-medium text-gray-700">Exporter</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="exporterName"
                                    value={formData.exporterName}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('exporter'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('exporter'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'exporter', exporters.filter(exp => !formData.exporterName || exp.name.toLowerCase().includes(formData.exporterName.toLowerCase())), 'exporterName')}
                                    placeholder="Search Exporter..."
                                    required
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                {activeDropdown === 'exporter' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {exporters.filter(exp => !formData.exporterName || exp.name.toLowerCase().includes(formData.exporterName.toLowerCase())).map((exp, idx) => (
                                            <button
                                                key={exp._id}
                                                type="button"
                                                onMouseDown={() => handleDropdownSelect('exporterName', exp.name)}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.exporterName === exp.name ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {exp.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Exporter Address</label>
                            <input
                                type="text"
                                name="exporterAddress"
                                value={formData.exporterAddress}
                                onChange={handleInputChange}
                                placeholder="Address"
                                autoComplete="off"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                            />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Exporter Contact</label>
                            <input
                                type="text"
                                name="exporterContact"
                                value={formData.exporterContact}
                                onChange={handleInputChange}
                                placeholder="Phone / Email"
                                autoComplete="off"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                            />
                        </div>

                        {/* --- Importer Section --- */}
                        <div className="space-y-2 relative dropdown-container" ref={partyRef}>
                            <label className="text-sm font-medium text-gray-700">Importer</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="partyName"
                                    value={formData.partyName}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('party'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('party'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'party', importers.filter(imp => !formData.partyName || imp.name.toLowerCase().includes(formData.partyName.toLowerCase())), 'partyName')}
                                    placeholder="Search Importer..."
                                    required
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                {activeDropdown === 'party' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {importers.filter(imp => !formData.partyName || imp.name.toLowerCase().includes(formData.partyName.toLowerCase())).map((imp, idx) => (
                                            <button
                                                key={imp._id}
                                                type="button"
                                                onMouseDown={() => handleDropdownSelect('partyName', imp.name)}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.partyName === imp.name ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {imp.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Party Address</label>
                            <input
                                type="text"
                                name="partyAddress"
                                value={formData.partyAddress}
                                onChange={handleInputChange}
                                placeholder="Address"
                                autoComplete="off"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                            />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Party Contact</label>
                            <input
                                type="text"
                                name="partyContact"
                                value={formData.partyContact}
                                onChange={handleInputChange}
                                placeholder="Contact Details"
                                autoComplete="off"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                            />
                        </div>

                        {/* --- Shipping Info --- */}
                        <div className="space-y-2 relative dropdown-container" ref={preCarriageRef}>
                            <label className="text-sm font-medium text-gray-700">Pre-Carriage By</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="preCarriageBy"
                                    value={formData.preCarriageBy}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('preCarriage'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('preCarriage'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'preCarriage', preCarriages.filter(v => !formData.preCarriageBy || v.value.toLowerCase().includes(formData.preCarriageBy.toLowerCase())), 'preCarriageBy')}
                                    placeholder="e.g. ROAD"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                    autoComplete="off"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickMetaData('preCarriage', formData.preCarriageBy)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new pre-carriage mode"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'preCarriage' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {preCarriages.filter(v => !formData.preCarriageBy || v.value.toLowerCase().includes(formData.preCarriageBy.toLowerCase())).map((v, idx) => (
                                            <div key={v._id} className="flex items-center group">
                                                <button
                                                    key={v._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('preCarriageBy', v.value)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.preCarriageBy === v.value ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {v.value}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('preCarriage', v._id, v.value); }}
                                                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                    title="Delete this option"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={receiptPlaceRef}>
                            <label className="text-sm font-medium text-gray-700">Place of Receipt (Pre-Carrier)</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="placeOfReceipt"
                                    value={formData.placeOfReceipt}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('receiptPlace'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('receiptPlace'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'receiptPlace', receiptPlaces.filter(v => !formData.placeOfReceipt || v.value.toLowerCase().includes(formData.placeOfReceipt.toLowerCase())), 'placeOfReceipt')}
                                    placeholder="e.g. GHOJADANGA"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                    autoComplete="off"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickMetaData('receiptPlace', formData.placeOfReceipt)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new place of receipt"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'receiptPlace' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {receiptPlaces.filter(v => !formData.placeOfReceipt || v.value.toLowerCase().includes(formData.placeOfReceipt.toLowerCase())).map((v, idx) => (
                                            <div key={v._id} className="flex items-center group">
                                                <button
                                                    key={v._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('placeOfReceipt', v.value)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.placeOfReceipt === v.value ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {v.value}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('receiptPlace', v._id, v.value); }}
                                                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                    title="Delete this option"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={vesselRef}>
                            <label className="text-sm font-medium text-gray-700">Vessel / Flight No</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="vesselFlightNo"
                                    value={formData.vesselFlightNo}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('vessel'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('vessel'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'vessel', vessels.filter(v => !formData.vesselFlightNo || v.value.toLowerCase().includes(formData.vesselFlightNo.toLowerCase())), 'vesselFlightNo')}
                                    placeholder="e.g. BY TRUCK"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                    autoComplete="off"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickMetaData('vessel', formData.vesselFlightNo)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new vessel/flight"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'vessel' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {vessels.filter(v => !formData.vesselFlightNo || v.value.toLowerCase().includes(formData.vesselFlightNo.toLowerCase())).map((v, idx) => (
                                            <div key={v._id} className="flex items-center group">
                                                <button
                                                    key={v._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('vesselFlightNo', v.value)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.vesselFlightNo === v.value ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {v.value}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('vessel', v._id, v.value); }}
                                                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                    title="Delete this option"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={portLoadingRef}>
                            <label className="text-sm font-medium text-gray-700">Port of Loading</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="portOfLoading"
                                    value={formData.portOfLoading}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('portLoading'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('portLoading'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'portLoading', ports.filter(p => p.isLoadingPort && (!formData.portOfLoading || p.name.toLowerCase().includes(formData.portOfLoading.toLowerCase()))), 'portOfLoading')}
                                    placeholder="Search Port of Loading..."
                                    required
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickPort(formData.portOfLoading)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new loading port"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'portLoading' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {ports.filter(p => p.isLoadingPort && (!formData.portOfLoading || p.name.toLowerCase().includes(formData.portOfLoading.toLowerCase()))).map((p, idx) => (
                                            <div key={p._id} className="flex items-center group">
                                                <button
                                                    key={p._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('portOfLoading', p.name)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.portOfLoading === p.name ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {p.name}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickPort(p._id); }}
                                                    className="p-2 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                                                    title="Delete this port"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={portDischargeRef}>
                            <label className="text-sm font-medium text-gray-700">Port of Discharge</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="portOfDischarge"
                                    value={formData.portOfDischarge}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('portDischarge'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('portDischarge'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'portDischarge', ports.filter(p => !p.isLoadingPort && (!formData.portOfDischarge || p.name.toLowerCase().includes(formData.portOfDischarge.toLowerCase()))), 'portOfDischarge')}
                                    placeholder="Search Port of Discharge..."
                                    required
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                {activeDropdown === 'portDischarge' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {ports.filter(p => !p.isLoadingPort && (!formData.portOfDischarge || p.name.toLowerCase().includes(formData.portOfDischarge.toLowerCase()))).map((p, idx) => (
                                            <button
                                                key={p._id}
                                                type="button"
                                                onMouseDown={() => handleDropdownSelect('portOfDischarge', p.name)}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.portOfDischarge === p.name ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {p.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700">Port (Final Port)</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="port"
                                    value={formData.port}
                                    onChange={handleInputChange}
                                    placeholder="e.g. BHOMRA, BANGLADESH"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                />
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={countryOriginRef}>
                            <label className="text-sm font-medium text-gray-700">Country of Origin</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="countryOrigin"
                                    value={formData.countryOrigin}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('countryOrigin'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('countryOrigin'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'country', countries.filter(v => !formData.countryOrigin || v.value.toLowerCase().includes(formData.countryOrigin.toLowerCase())), 'countryOrigin')}
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickMetaData('country', formData.countryOrigin)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new country"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'countryOrigin' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {countries.filter(v => !formData.countryOrigin || v.value.toLowerCase().includes(formData.countryOrigin.toLowerCase())).map((v, idx) => (
                                            <div key={v._id} className="flex items-center group">
                                                <button
                                                    key={v._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('countryOrigin', v.value)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.countryOrigin === v.value ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {v.value}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('country', v._id, v.value); }}
                                                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                    title="Delete this country"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={countryFinalDestRef}>
                            <label className="text-sm font-medium text-gray-700">Country of Final Destination</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="countryFinalDest"
                                    value={formData.countryFinalDest}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('countryFinalDest'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('countryFinalDest'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'country', countries.filter(v => !formData.countryFinalDest || v.value.toLowerCase().includes(formData.countryFinalDest.toLowerCase())), 'countryFinalDest')}
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickMetaData('country', formData.countryFinalDest)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new country"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'countryFinalDest' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {countries.filter(v => !formData.countryFinalDest || v.value.toLowerCase().includes(formData.countryFinalDest.toLowerCase())).map((v, idx) => (
                                            <div key={v._id} className="flex items-center group">
                                                <button
                                                    key={v._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('countryFinalDest', v.value)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.countryFinalDest === v.value ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {v.value}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('country', v._id, v.value); }}
                                                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                    title="Delete this country"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={bankRef}>
                            <label className="text-sm font-medium text-gray-700">Advising Bank (Indian Bank)</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="indianBank"
                                    value={formData.indianBank}
                                    onChange={(e) => { handleInputChange(e); setActiveDropdown('bank'); setHighlightedIndex(-1); }}
                                    onFocus={() => { setActiveDropdown('bank'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'bank', banks.filter(bank => bank.isIndian && (!formData.indianBank || bank.bankName.toLowerCase().includes(formData.indianBank.toLowerCase()))), 'indianBank')}
                                    placeholder="Search Indian Bank..."
                                    autoComplete="off"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleAddQuickBank(formData.indianBank)}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new bank"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'bank' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {banks.filter(bank => bank.isIndian && (!formData.indianBank || bank.bankName.toLowerCase().includes(formData.indianBank.toLowerCase()))).map((bank, idx) => (
                                            <div key={bank._id} className="flex items-center group">
                                                <button
                                                    key={bank._id}
                                                    type="button"
                                                    onMouseDown={() => handleDropdownSelect('indianBank', bank.bankName)}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`flex-1 px-4 py-2 text-left text-sm ${highlightedIndex === idx || formData.indianBank === bank.bankName ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {bank.bankName}
                                                </button>
                                                <button
                                                    type="button"
                                                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickBank(bank._id); }}
                                                    className="p-2 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                                                    title="Delete this bank"
                                                >
                                                    <TrashIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* --- Reference Info --- */}
                        {editingId && (
                            <>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Buyer Order No & Date</label>
                                    <input
                                        type="text"
                                        name="buyerOrderNo"
                                        value={formData.buyerOrderNo}
                                        onChange={handleInputChange}
                                        placeholder="Order details"
                                        autoComplete="off"
                                        className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                    />
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Other References</label>
                                    <input
                                        type="text"
                                        name="otherReferences"
                                        value={formData.otherReferences}
                                        onChange={handleInputChange}
                                        autoComplete="off"
                                        className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                    />
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Buyer (if other than Consignee)</label>
                                    <input
                                        type="text"
                                        name="buyerName"
                                        value={formData.buyerName}
                                        onChange={handleInputChange}
                                        placeholder="Optional"
                                        autoComplete="off"
                                        className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                    />
                                </div>
                            </>
                        )}                        {/* --- Products List Section --- */}
                        <div className="md:col-span-3 col-span-1 space-y-4">
                            <div className="flex items-center justify-between border-b border-gray-200 pb-2">
                                <h3 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                                    Product Details
                                </h3>
                                <button
                                    type="button"
                                    onClick={handleAddProduct}
                                    className="flex items-center justify-center w-8 h-8 rounded-full bg-blue-600 hover:bg-blue-700 text-white shadow-md hover:scale-105 transition-all duration-200"
                                    title="Add Product"
                                >
                                    <PlusIcon className="w-5 h-5" />
                                </button>
                            </div>

                            <div className="space-y-4">
                                {(formData.productsList || [{ productName: '', hsCode: '', quantity: '', rate: '', amount: '', freight: '', totalFreight: '' }]).map((item, idx) => (
                                    <div key={idx} className="p-5 bg-gray-50/50 border border-gray-200/60 rounded-2xl relative space-y-4 transition-all duration-200">
                                        <div className="flex items-center justify-between border-b border-gray-200/50 pb-2">
                                            <span className="text-sm font-bold text-gray-700">Product #{idx + 1}</span>
                                            {formData.productsList && formData.productsList.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveProduct(idx)}
                                                    className="text-red-500 hover:text-red-700 p-1.5 rounded-lg hover:bg-red-50 transition-all duration-200"
                                                    title="Remove Product"
                                                >
                                                    <TrashIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                            {/* Product Name */}
                                            <div className="space-y-2 relative dropdown-container">
                                                <label className="text-sm font-medium text-gray-700">Product Name</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={item.productName}
                                                        onChange={(e) => {
                                                            handleProductFieldChange(idx, 'productName', e.target.value);
                                                            setActiveDropdown(`product_${idx}`);
                                                            setHighlightedIndex(-1);
                                                        }}
                                                        onFocus={() => {
                                                            setActiveDropdown(`product_${idx}`);
                                                            setHighlightedIndex(-1);
                                                        }}
                                                        onKeyDown={(e) => handleDropdownKeyDown(e, `product_${idx}`, products.filter(p => !item.productName || p.name.toLowerCase().includes(item.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(item.productName.toLowerCase())), 'productName')}
                                                        placeholder="Search Product..."
                                                        required
                                                        autoComplete="off"
                                                        className="w-full px-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                                    />
                                                    {activeDropdown === `product_${idx}` && (
                                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                            {products.filter(p => !item.productName || p.name.toLowerCase().includes(item.productName.toLowerCase()) || (p.ipName || '').toLowerCase().includes(item.productName.toLowerCase())).map((p, pIdx) => (
                                                                <button
                                                                    key={p._id}
                                                                    type="button"
                                                                    onMouseDown={() => {
                                                                        handleProductFieldChange(idx, 'productName', p.ipName || p.name);
                                                                        handleProductFieldChange(idx, 'hsCode', p.hsCode || '');
                                                                        handleProductFieldChange(idx, 'hsCodeInd', p.hsCodeInd || '');
                                                                        setActiveDropdown(null);
                                                                    }}
                                                                    onMouseEnter={() => setHighlightedIndex(pIdx)}
                                                                    className={`w-full px-4 py-2 text-left text-sm ${highlightedIndex === pIdx || item.productName === (p.ipName || p.name) ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                >
                                                                    {p.ipName || p.name}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* HS Code */}
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium text-gray-700">HS Code</label>
                                                <input
                                                    type="text"
                                                    value={item.hsCode}
                                                    onChange={(e) => handleProductFieldChange(idx, 'hsCode', e.target.value)}
                                                    maxLength="10"
                                                    placeholder="10-digit HS Code"
                                                    className="w-full px-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                                />
                                            </div>

                                            {/* Quantity (KG) */}
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium text-gray-700">Quantity (KG)</label>
                                                <input
                                                    type="number"
                                                    value={item.quantity}
                                                    onChange={(e) => handleProductFieldChange(idx, 'quantity', e.target.value)}
                                                    required
                                                    placeholder="0.00"
                                                    className="w-full px-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                                />
                                            </div>

                                            {/* Rate Per KG */}
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium text-gray-700">Rate Per KG (US $)</label>
                                                <div className="relative">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                                                    <input
                                                        type="number"
                                                        value={item.rate}
                                                        onChange={(e) => handleProductFieldChange(idx, 'rate', e.target.value)}
                                                        required
                                                        step="0.001"
                                                        placeholder="0.00"
                                                        className="w-full pl-8 pr-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                                    />
                                                </div>
                                            </div>

                                            {/* Freight Per KG */}
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium text-gray-700">Freight Per KG (US $)</label>
                                                <div className="relative">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                                                    <input
                                                        type="number"
                                                        value={item.freight}
                                                        onChange={(e) => handleProductFieldChange(idx, 'freight', e.target.value)}
                                                        step="0.001"
                                                        placeholder="0.00"
                                                        className="w-full pl-8 pr-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                                    />
                                                </div>
                                            </div>

                                            {/* Total Freight */}
                                            <div className="space-y-2">
                                                <label className="text-sm font-medium text-gray-700">Total Freight (US $)</label>
                                                <div className="relative">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                                                    <input
                                                        type="number"
                                                        value={item.totalFreight}
                                                        readOnly
                                                        placeholder="0.00"
                                                        className="w-full pl-8 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg outline-none cursor-not-allowed font-medium text-gray-600"
                                                    />
                                                </div>
                                            </div>

                                            {/* Total Amount */}
                                            <div className="space-y-2 md:col-span-2">
                                                <label className="text-sm font-medium text-gray-700">Total Amount (US $)</label>
                                                <div className="relative">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
                                                    <input
                                                        type="number"
                                                        value={((parseFloat(item.amount) || 0) + (parseFloat(item.totalFreight) || 0)).toFixed(2)}
                                                        readOnly
                                                        placeholder="0.00"
                                                        className="w-full pl-8 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg outline-none cursor-not-allowed font-bold text-gray-700"
                                                    />
                                                </div>
                                            </div>

                                            {/* IND HS CODE Radio Controls */}
                                            <div className="space-y-2 md:col-span-1">
                                                <label className="text-sm font-medium text-gray-700 block">IND HS CODE (PDF)</label>
                                                <div className="flex items-center gap-6 px-4 py-2 bg-white border border-gray-200 rounded-lg h-[42px]">
                                                    <label className="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-gray-700">
                                                        <input
                                                            type="radio"
                                                            name={`showIndHsCode_${idx}`}
                                                            checked={item.showIndHsCode === true}
                                                            onChange={() => handleProductFieldChange(idx, 'showIndHsCode', true)}
                                                            className="w-4 h-4 text-blue-600 border-gray-300 focus:ring-blue-500 cursor-pointer"
                                                        />
                                                        <span>Enable</span>
                                                    </label>
                                                    <label className="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-gray-700">
                                                        <input
                                                            type="radio"
                                                            name={`showIndHsCode_${idx}`}
                                                            checked={item.showIndHsCode !== true}
                                                            onChange={() => handleProductFieldChange(idx, 'showIndHsCode', false)}
                                                            className="w-4 h-4 text-blue-600 border-gray-300 focus:ring-blue-500 cursor-pointer"
                                                        />
                                                        <span>Disable</span>
                                                    </label>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>



                        <div className="space-y-2">
                            <label className="text-sm font-medium text-blue-700 font-bold">Grand Total Quantity</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="grandTotalQuantity"
                                    value={calculatedGrandTotalQuantity ? calculatedGrandTotalQuantity.toLocaleString('en-US') + ' KG' : '0 KG'}
                                    readOnly
                                    className="w-full px-4 py-2 bg-blue-50/50 border border-blue-200/60 rounded-lg outline-none font-bold text-blue-700 transition-all cursor-not-allowed"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-700 font-bold text-blue-700">Grand Total (US $)</label>
                            <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-blue-600 font-bold">$</span>
                                <input
                                    type="text"
                                    name="grandTotal"
                                    value={calculatedGrandTotal > 0 ? '$ ' + parseFloat(calculatedGrandTotal.toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '$ 0.00'}
                                    readOnly
                                    placeholder="0.00"
                                    className="w-full pl-8 pr-4 py-2 bg-blue-50/50 border border-blue-200/60 rounded-lg outline-none font-bold text-blue-700 transition-all cursor-not-allowed"
                                />
                            </div>
                        </div>

                        <div className="space-y-2 relative dropdown-container" ref={certificationRef}>
                            <label className="text-sm font-medium text-gray-700 font-bold text-blue-700">Certification</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    name="certification"
                                    value={formData.certification}
                                    onChange={(e) => {
                                        handleInputChange(e);
                                        setActiveDropdown('certification');
                                        setHighlightedIndex(-1);
                                        const val = e.target.value;
                                        const lastPart = val.split(',').pop().trim();
                                        setCertSearch(lastPart);
                                    }}
                                    onFocus={() => { setActiveDropdown('certification'); setHighlightedIndex(-1); }}
                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'certification', getSortedCertifications(certSearch), 'certification')}
                                    autoComplete="off"
                                    placeholder="e.g. ISO 9001:2015"
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        const toAdd = (certSearch || '').trim() || (formData.certification || '').split(',').map(s => s.trim()).filter(Boolean).pop();
                                        if (toAdd) {
                                            handleAddQuickMetaData('certification', toAdd);
                                            setCertSearch('');
                                        }
                                    }}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                    title="Add new certification"
                                >
                                    <PlusIcon className="w-4 h-4" />
                                </button>
                                {activeDropdown === 'certification' && (() => {
                                    const filtered = getSortedCertifications(certSearch);
                                    return (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                            {filtered.map((v, idx) => {
                                                const selectedParts = (formData.certification || '').split(',').map(p => p.trim()).filter(Boolean);
                                                const isSelected = selectedParts.some(p => p.toLowerCase() === v.value.toLowerCase());
                                                return (
                                                    <div key={v._id} className="flex items-center group">
                                                        <button
                                                            key={v._id}
                                                            type="button"
                                                            onMouseDown={() => handleDropdownSelect('certification', v.value)}
                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                            className={`flex-1 px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                        >
                                                            <span>{v.value}</span>
                                                            {isSelected && <span className="text-blue-600 font-bold">✓</span>}
                                                        </button>
                                                        {!v.isDefault && (
                                                            <button
                                                                type="button"
                                                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                                onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('certification', v._id, v.value); }}
                                                                className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                                title="Delete this certification"
                                                            >
                                                                <TrashIcon className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>

                        {/* Conditional Packing Type Field */}
                        {(() => {
                            const isPackingSelected = (formData.certification || '').split(',').map(s => s.trim().toLowerCase()).includes('packing');
                            if (!isPackingSelected) return null;
                            return (
                                <div className="space-y-2 relative dropdown-container" ref={packingTypeRef}>
                                    <label className="text-sm font-medium text-gray-700 font-bold text-blue-700">Packing Type</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="packingType"
                                            value={formData.packingType || ''}
                                            onChange={(e) => {
                                                handleInputChange(e);
                                                setActiveDropdown('packingType');
                                                setHighlightedIndex(-1);
                                                const val = e.target.value;
                                                const lastPart = val.split(',').pop().trim();
                                                setPackSearch(lastPart);
                                            }}
                                            onFocus={() => { setActiveDropdown('packingType'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'packingType', getSortedPackingTypes(packSearch), 'packingType')}
                                            autoComplete="off"
                                            placeholder="e.g. Export Standard P.P Bags"
                                            className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-10"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const toAdd = (packSearch || '').trim() || (formData.packingType || '').split(',').map(s => s.trim()).filter(Boolean).pop();
                                                if (toAdd) {
                                                    handleAddQuickMetaData('packingType', toAdd);
                                                    setPackSearch('');
                                                }
                                            }}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 text-blue-500 hover:text-blue-700 p-1"
                                            title="Add new packing type"
                                        >
                                            <PlusIcon className="w-4 h-4" />
                                        </button>
                                        {activeDropdown === 'packingType' && (() => {
                                            const filtered = getSortedPackingTypes(packSearch);
                                            return (
                                                <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                    {filtered.map((v, idx) => {
                                                        const selectedParts = (formData.packingType || '').split(',').map(p => p.trim()).filter(Boolean);
                                                        const isSelected = selectedParts.some(p => p.toLowerCase() === v.value.toLowerCase());
                                                        return (
                                                            <div key={v._id} className="flex items-center group">
                                                                <button
                                                                    key={v._id}
                                                                    type="button"
                                                                    onMouseDown={() => handleDropdownSelect('packingType', v.value)}
                                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                                    className={`flex-1 px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                >
                                                                    <span>{v.value}</span>
                                                                    {isSelected && <span className="text-blue-600 font-bold">✓</span>}
                                                                </button>
                                                                {!v.isDefault && (
                                                                    <button
                                                                        type="button"
                                                                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDeleteQuickMetaData('packingType', v._id, v.value); }}
                                                                        className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-all opacity-0 group-hover:opacity-100"
                                                                        title="Delete this packing type"
                                                                    >
                                                                        <TrashIcon className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>
                            );
                        })()}

                        <div className="space-y-2 relative dropdown-container" ref={invoiceStyleRef}>
                            <label className="text-sm font-medium text-gray-700 font-bold text-blue-700">Invoice Style</label>
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => { setActiveDropdown(activeDropdown === 'invoiceStyle' ? null : 'invoiceStyle'); setHighlightedIndex(-1); }}
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg text-left focus:ring-2 focus:ring-blue-500 outline-none transition-all flex items-center justify-between"
                                >
                                    <span className="text-gray-900 font-medium">{formData.invoiceStyle || 'Style 1 SAA'}</span>
                                    <ChevronDownIcon className="w-4 h-4 text-gray-400" />
                                </button>
                                {activeDropdown === 'invoiceStyle' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl py-1">
                                        {['Style 1 SAA', 'Style 2 AAS', 'Style 3'].map((styleName, idx) => (
                                            <button
                                                key={styleName}
                                                type="button"
                                                onMouseDown={() => handleDropdownSelect('invoiceStyle', styleName)}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm ${formData.invoiceStyle === styleName ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {styleName}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* --- Bank Details Section --- */}
                        <div className="col-span-1 md:col-span-3 mb-2 mt-4 bg-blue-50/30 border-l-4 border-blue-500 px-4 py-2 rounded-r-xl">
                            <h3 className="text-[11px] font-bold text-blue-600 uppercase tracking-wider">Bank Details</h3>
                        </div>

                        <div className="col-span-1 md:col-span-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-6">
                            {/* Issuing Bank Dropdown Input */}
                            <div className="space-y-1.5 text-left relative dropdown-container" ref={issuingBankRef}>
                                <label className="text-sm font-semibold text-gray-600 ml-1">Issuing Bank</label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        name="bankName"
                                        value={formData.bankName || ''}
                                        onChange={handleInputChange}
                                        onFocus={() => { setActiveDropdown('bankName'); setHighlightedIndex(-1); }}
                                        onKeyDown={(e) => {
                                            const searchVal = (typeof formData.bankName === 'string' ? formData.bankName : (formData.bankName?.bankName || '')).trim().toLowerCase();
                                            const options = uniqueBankOptions.filter(b => !searchVal || b.bankName.toLowerCase().includes(searchVal) || (b.binNo && b.binNo.toLowerCase().includes(searchVal)));
                                            handleDropdownKeyDown(e, 'bankName', options, 'bankName');
                                        }}
                                        placeholder="Select Bank"
                                        autoComplete="off"
                                        className="w-full px-4 py-2.5 bg-white/50 border border-gray-200/60 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium pr-10"
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                        {formData.bankName && (
                                            <button type="button" onClick={() => handleDropdownSelect('bankName', '')} className="text-gray-400 hover:text-gray-600">
                                                <XIcon className="w-4 h-4" />
                                            </button>
                                        )}
                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                    </div>
                                </div>
                                {activeDropdown === 'bankName' && (() => {
                                    const searchVal = (typeof formData.bankName === 'string' ? formData.bankName : (formData.bankName?.bankName || '')).trim().toLowerCase();
                                    const filteredBanks = uniqueBankOptions.filter(b => !searchVal || b.bankName.toLowerCase().includes(searchVal) || (b.binNo && b.binNo.toLowerCase().includes(searchVal)));
                                    return (
                                        <div className="absolute z-[60] w-full min-w-[280px] mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto py-1">
                                            {filteredBanks.length > 0 ? (
                                                filteredBanks.map((item, idx) => {
                                                    const isSelected = searchVal === item.bankName.toLowerCase();
                                                    return (
                                                        <button
                                                            key={idx}
                                                            type="button"
                                                            onMouseDown={(e) => { e.preventDefault(); handleDropdownSelect('bankName', item.bankName); }}
                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                            className={`w-full px-4 py-2.5 text-left text-sm transition-colors border-b border-gray-50 last:border-0 ${isSelected || highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                        >
                                                            <div className="flex items-center justify-between gap-2">
                                                                <span className="font-medium truncate">{item.bankName}</span>
                                                                {item.binNo && (
                                                                    <span className="text-[11px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-100/80 font-mono shrink-0">
                                                                        BIN: {item.binNo}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </button>
                                                    );
                                                })
                                            ) : (
                                                <div className="px-4 py-3 text-xs text-gray-400 text-center font-medium">
                                                    No banks found
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>

                            {/* Branch Dropdown Input */}
                            <div className="space-y-1.5 text-left relative dropdown-container" ref={branchRef}>
                                <label className="text-sm font-semibold text-gray-600 ml-1">Branch</label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        name="bankBranch"
                                        value={formData.bankBranch || ''}
                                        onChange={handleInputChange}
                                        onFocus={() => { setActiveDropdown('bankBranch'); setHighlightedIndex(-1); }}
                                        onKeyDown={(e) => {
                                            const selectedBankName = (formData.bankName || '').trim().toUpperCase();
                                            const matchedBanks = banks.filter(b => (b.bankName || '').trim().toUpperCase() === selectedBankName);
                                            const branchesList = matchedBanks.flatMap(b => {
                                                if (Array.isArray(b.branches) && b.branches.length > 0) return b.branches;
                                                if (b.branch) return [{ branch: b.branch, accountName: b.accountName, accountNo: b.accountNo }];
                                                return [];
                                            });
                                            const searchVal = (formData.bankBranch || '').trim().toLowerCase();
                                            const options = branchesList.filter(br => !searchVal || (br.branch || '').toLowerCase().includes(searchVal) || (br.accountName && br.accountName.toLowerCase().includes(searchVal)) || (br.accountNo && br.accountNo.toLowerCase().includes(searchVal)));
                                            handleDropdownKeyDown(e, 'bankBranch', options, 'bankBranch');
                                        }}
                                        placeholder="Select Branch"
                                        autoComplete="off"
                                        className="w-full px-4 py-2.5 bg-white/50 border border-gray-200/60 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium pr-10"
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                        {formData.bankBranch && (
                                            <button type="button" onClick={() => handleDropdownSelect('bankBranch', '')} className="text-gray-400 hover:text-gray-600">
                                                <XIcon className="w-4 h-4" />
                                            </button>
                                        )}
                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                    </div>
                                </div>
                                {activeDropdown === 'bankBranch' && (() => {
                                    const selectedBankName = (formData.bankName || '').trim().toUpperCase();
                                    const matchedBanks = banks.filter(b => (b.bankName || '').trim().toUpperCase() === selectedBankName);
                                    const branchesList = matchedBanks.flatMap(b => {
                                        if (Array.isArray(b.branches) && b.branches.length > 0) return b.branches;
                                        if (b.branch) return [{ branch: b.branch, accountName: b.accountName, accountNo: b.accountNo, lcCommission: b.lcCommission, vatOnCommission: b.vatOnCommission, swiftCharge: b.swiftCharge, vatOnSwiftCharge: b.vatOnSwiftCharge, lcApplicationForm: b.lcApplicationForm, mpCharge: b.mpCharge, stampCharge: b.stampCharge }];
                                        return [];
                                    });
                                    const searchVal = (formData.bankBranch || '').trim().toLowerCase();
                                    const filteredBranches = branchesList.filter(br => {
                                        if (!searchVal) return true;
                                        return (br.branch || '').toLowerCase().includes(searchVal) ||
                                            (br.accountName && br.accountName.toLowerCase().includes(searchVal)) ||
                                            (br.accountNo && br.accountNo.toLowerCase().includes(searchVal));
                                    });
                                    return (
                                        <div className="absolute z-[60] w-full min-w-[320px] mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto py-1">
                                            {filteredBranches.length > 0 ? (
                                                filteredBranches.map((br, idx) => {
                                                    const isSelected = formData.bankBranch === br.branch && (!formData.bankAccount || formData.bankAccount === br.accountNo);
                                                    return (
                                                        <button
                                                            key={idx}
                                                            type="button"
                                                            onMouseDown={(e) => { e.preventDefault(); handleDropdownSelect('bankBranch', br); }}
                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                            className={`w-full px-4 py-2.5 text-left text-sm transition-colors border-b border-gray-50 last:border-0 ${isSelected ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                        >
                                                            <div className="flex flex-col gap-0.5">
                                                                <div className="font-bold text-gray-800 text-[13px] flex items-center justify-between gap-2">
                                                                    <span className="truncate">{br.branch}</span>
                                                                    {br.accountNo && (
                                                                        <span className="text-[11px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-100/80 font-mono shrink-0">
                                                                            A/C: {br.accountNo}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {br.accountName && (
                                                                    <div className="text-[11px] text-gray-500 font-medium truncate">
                                                                        {br.accountName}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </button>
                                                    );
                                                })
                                            ) : (
                                                <div className="px-4 py-3 text-xs text-gray-400 text-center font-medium">
                                                    {formData.bankName ? `No branches found for "${formData.bankName}"` : 'Please select a bank first'}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>

                            {/* Account Input */}
                            <div className="space-y-1.5 text-left">
                                <label className="text-sm font-semibold text-gray-600 ml-1">Account</label>
                                <input
                                    type="text"
                                    name="bankAccount"
                                    value={formData.bankAccount || ''}
                                    onChange={handleInputChange}
                                    placeholder="Account Number"
                                    className="w-full px-4 py-2.5 bg-white/50 border border-gray-200/60 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium"
                                />
                            </div>

                            {/* Margin (%) */}
                            <div className="space-y-1.5 text-left">
                                <label className="text-sm font-semibold text-gray-600 ml-1">Margin</label>
                                <div className="relative">
                                    <input
                                        type="number"
                                        name="bankMargin"
                                        value={formData.bankMargin || ''}
                                        onChange={handleInputChange}
                                        placeholder="0"
                                        className="w-full px-4 py-2.5 pr-8 bg-white/50 border border-gray-200/60 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium"
                                    />
                                    <span className="absolute right-4 top-1/2 -translate-y-1/2 font-bold text-gray-400">%</span>
                                </div>
                            </div>

                            {/* MTDR Radio */}
                            <div className="space-y-1.5 text-left">
                                <label className="text-sm font-semibold text-gray-600 ml-1">MTDR</label>
                                <div className="flex items-center justify-between h-[46px] px-4 bg-white/50 border border-gray-200/60 rounded-xl hover:border-blue-400 transition-colors">
                                    <label className="inline-flex items-center gap-2.5 cursor-pointer select-none h-full flex-1">
                                        <input
                                            type="radio"
                                            name="mtdr"
                                            checked={Boolean(formData.mtdr)}
                                            onClick={() => setFormData(prev => ({ ...prev, mtdr: !prev.mtdr }))}
                                            onChange={() => { }}
                                            className="w-4 h-4 text-blue-600 border-gray-300 focus:ring-blue-500 cursor-pointer"
                                        />
                                        <span className="text-sm font-semibold text-gray-700">MTDR</span>
                                    </label>
                                    {Boolean(formData.mtdr) && (() => {
                                        const marginNum = parseFloat(formData.bankMargin);
                                        const mtdrCalculated = !isNaN(marginNum) ? Math.max(0, +(100 - marginNum).toFixed(2)) : 100;
                                        return (
                                            <div className="flex items-center gap-1 font-bold text-blue-600 bg-blue-50/80 px-2.5 py-1 rounded-lg border border-blue-200/70 text-xs tracking-wide shrink-0 animate-in fade-in duration-200">
                                                <span>{mtdrCalculated}</span>
                                                <span className="text-[11px] text-blue-500 font-semibold">%</span>
                                            </div>
                                        );
                                    })()}
                                </div>
                            </div>
                        </div>

                        {/* --- Advanced/Detailed Sections --- */}
                        <div className="md:col-span-3 space-y-2">
                            <label className="text-sm font-medium text-gray-700">Description of Goods</label>
                            <textarea
                                name="descriptionGoods"
                                value={formData.descriptionGoods}
                                onChange={handleInputChange}
                                rows="3"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all resize-none"
                            ></textarea>
                        </div>

                        <div className="md:col-span-3 space-y-2">
                            <label className="text-sm font-medium text-gray-700">Terms of Delivery and Payment</label>
                            <textarea
                                name="termsDeliveryPayment"
                                value={formData.termsDeliveryPayment}
                                onChange={handleInputChange}
                                rows="3"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all resize-none text-[13px]"
                            ></textarea>
                        </div>

                        <div className="md:col-span-3 space-y-2">
                            <label className="text-sm font-medium text-gray-700">Declaration</label>
                            <textarea
                                name="declaration"
                                value={formData.declaration}
                                onChange={handleInputChange}
                                rows="2"
                                className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all resize-none text-[13px]"
                            ></textarea>
                        </div>




                        <div className="space-y-2 relative dropdown-container" ref={statusRef}>
                            <label className="text-sm font-medium text-gray-700">Status</label>
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => { setActiveDropdown(activeDropdown === 'status' ? null : 'status'); setHighlightedIndex(-1); }}
                                    className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg text-left focus:ring-2 focus:ring-blue-500 outline-none transition-all flex items-center justify-between"
                                >
                                    <span className={formData.status ? 'text-gray-900 font-medium' : 'text-gray-400'}>{formData.status || 'Select Status'}</span>
                                    <ChevronDownIcon className="w-4 h-4 text-gray-400" />
                                </button>
                                {activeDropdown === 'status' && (
                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl py-1">
                                        {['Active', 'Pending', 'Closed'].map((s, idx) => (
                                            <button
                                                key={s}
                                                type="button"
                                                onMouseDown={() => handleDropdownSelect('status', s)}
                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                className={`w-full px-4 py-2 text-left text-sm ${formData.status === s ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                            >
                                                {s}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="col-span-1 md:col-span-3 flex justify-end gap-3 mt-4 border-t border-gray-100 pt-6">
                            {submitStatus === 'success' && <span className="text-green-600 font-medium flex items-center">Saved!</span>}
                            {submitStatus === 'error' && <span className="text-red-600 font-medium flex items-center">Error saving</span>}
                            <button
                                type="submit"
                                disabled={isSubmitting || isDuplicatePiNumber}
                                className={`px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black rounded-xl shadow-lg shadow-blue-500/20 transition-all text-sm ${(isSubmitting || isDuplicatePiNumber) ? 'opacity-50 cursor-not-allowed grayscale' : ''}`}
                            >
                                {isSubmitting ? 'Saving...' : editingId ? 'Update PI' : 'Save PI'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {showReviseForm && (
                <div className="pi-form relative rounded-2xl bg-white/95 md:bg-white/60 backdrop-blur-md md:backdrop-blur-xl border border-white/50 shadow-2xl p-3 sm:p-6 md:p-8 transition-all duration-300 w-full min-w-0 max-w-full">

                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 md:mb-8 relative z-30 border-b border-gray-200/40 pb-4">
                        <div className="flex items-center justify-between gap-3 w-full md:w-auto">
                            <div className="flex items-center gap-2 shrink-0">
                                <FileTextIcon className="w-5 h-5 text-blue-500" />
                                <span className="text-base font-bold text-gray-800">
                                    {editingRevisionOriginalNo ? `Edit PI Revision (${editingRevisionOriginalNo})` : 'PI Revise Registration'}
                                </span>
                            </div>
                            {/* Close button on mobile (top-right) */}
                            <button
                                type="button"
                                onClick={resetReviseForm}
                                className="md:hidden p-1.5 hover:bg-gray-100 rounded-xl transition-all group active:scale-95 shrink-0 text-gray-400 hover:text-rose-500"
                                title="Close Form"
                            >
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 max-w-md w-full relative dropdown-container" ref={revisePiRef}>
                            <div className="relative w-full">
                                <input
                                    type="text"
                                    placeholder={editingRevisionOriginalNo ? "PI locked while editing revision" : "Search or select PI number..."}
                                    value={reviseSearchQuery}
                                    disabled={Boolean(editingRevisionOriginalNo)}
                                    onChange={(e) => {
                                        setReviseSearchQuery(e.target.value);
                                        setActiveDropdown('revisePi');
                                        setHighlightedIndex(-1);
                                    }}
                                    onFocus={() => {
                                        if (!editingRevisionOriginalNo) {
                                            setActiveDropdown('revisePi');
                                            setHighlightedIndex(-1);
                                        }
                                    }}
                                    className={`w-full px-4 py-2 bg-white/70 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-center text-sm shadow-sm h-[38px] ${editingRevisionOriginalNo ? 'opacity-70 cursor-not-allowed bg-gray-100 font-bold text-blue-700' : ''}`}
                                />
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
                                    <ChevronDownIcon className="w-4 h-4" />
                                </div>
                            </div>
                            {activeDropdown === 'revisePi' && filteredPiRecordsForRevise.length > 0 && (
                                <div className="absolute z-[100] w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                    {filteredPiRecordsForRevise.map((pi) => (
                                        <button
                                            key={pi._id}
                                            type="button"
                                            onClick={() => handleRevisePiSelect(pi)}
                                            className="w-full px-4 py-2 text-center text-sm flex justify-between items-center hover:bg-blue-50 text-gray-700 font-semibold"
                                        >
                                            <span className="flex-1 text-center">{pi.piNumber}</span>
                                            <span className="text-xs text-gray-400 font-normal pr-4">{pi.partyName || '-'}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Close button on desktop */}
                        <button
                            type="button"
                            onClick={resetReviseForm}
                            className="hidden md:flex p-2 hover:bg-gray-100 rounded-xl transition-all group active:scale-95 shrink-0 text-gray-400 hover:text-rose-500"
                            title="Close Form"
                        >
                            <XIcon className="w-5 h-5" />
                        </button>
                    </div>

                    <form onSubmit={handleReviseSubmit} className="space-y-6 sm:space-y-8 relative z-10 w-full min-w-0 max-w-full">
                        {selectedRevisePiId && selectedPiForRevise && (
                            <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 lg:gap-8 animate-in fade-in slide-in-from-bottom-2 duration-300 w-full min-w-0 max-w-full text-left">
                                <div className="lg:col-span-1 min-w-0 max-w-full space-y-4 bg-gray-50/60 border border-gray-100 rounded-2xl p-3.5 sm:p-5">
                                    <div>
                                        <h4 className="text-xs font-black text-blue-600 uppercase tracking-widest mb-3">Current PI Details</h4>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">PI Number</span>
                                                <p className="text-xs sm:text-sm font-bold text-gray-900 font-mono break-all">{selectedPiForRevise.piNumber}</p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Importer</span>
                                                <p className="text-xs sm:text-sm font-bold text-gray-800 break-words">{selectedPiForRevise.partyName || '-'}</p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Exporter</span>
                                                <p className="text-xs sm:text-sm font-bold text-gray-800 break-words">{selectedPiForRevise.exporterName || '-'}</p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">PI Date</span>
                                                <p className="text-xs sm:text-sm font-bold text-gray-800 font-mono">{formatDate(selectedPiForRevise.date)}</p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Current Validity</span>
                                                <p className="text-xs sm:text-sm font-bold text-rose-500 font-mono">{formatDate(selectedPiForRevise.validityDate)}</p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Total Qty</span>
                                                <p className="text-xs sm:text-sm font-bold text-gray-800">
                                                    {parseFloat(selectedPiForRevise.grandTotalQuantity || 0).toLocaleString('en-US')} kg
                                                </p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 sm:col-span-2 lg:col-span-1 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Grand Total</span>
                                                <p className="text-xs sm:text-sm font-bold text-blue-600">${parseFloat(selectedPiForRevise.grandTotal || 0).toLocaleString()}</p>
                                            </div>
                                            <div className="bg-white/80 p-2.5 rounded-xl border border-gray-100 sm:col-span-2 lg:col-span-1 min-w-0">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Port (Final Port)</span>
                                                <p className="text-xs sm:text-sm font-bold text-gray-800 break-words">{selectedPiForRevise.port || selectedPiForRevise.portOfDischarge || '-'}</p>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="lg:col-span-2 min-w-0 max-w-full space-y-5 sm:space-y-6 bg-white border border-gray-100 rounded-2xl p-3.5 sm:p-6 shadow-sm">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                                        <h4 className="text-xs font-black text-blue-600 uppercase tracking-widest">Revise Details</h4>
                                        <div className="relative dropdown-container">
                                            {(() => {
                                                const amendmentOptionsList = [
                                                    'Increase of L/C Value and Quantity',
                                                    'Amendment of Commodity Description and Value',
                                                    'Extension of Shipment and Expiry Dates'
                                                ];
                                                const selectedAmendments = (reviseFormData.amendmentType || '')
                                                    .split(',')
                                                    .map(s => s.trim())
                                                    .filter(Boolean);

                                                const isOptionSelected = (opt) => selectedAmendments.some(s => s.toLowerCase() === opt.toLowerCase());

                                                const handleToggleAmendment = (option) => {
                                                    let updated;
                                                    if (isOptionSelected(option)) {
                                                        updated = selectedAmendments.filter(s => s.toLowerCase() !== option.toLowerCase());
                                                    } else {
                                                        const set = new Set([...selectedAmendments, option]);
                                                        updated = amendmentOptionsList.filter(o => {
                                                            return Array.from(set).some(s => s.toLowerCase() === o.toLowerCase());
                                                        });
                                                    }
                                                    setReviseFormData(prev => ({
                                                        ...prev,
                                                        amendmentType: updated.join(', ')
                                                    }));
                                                };

                                                const displayText = selectedAmendments.length === 0
                                                    ? ''
                                                    : selectedAmendments.length === 1
                                                        ? selectedAmendments[0]
                                                        : `${selectedAmendments.length} Options Selected`;

                                                return (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={() => setActiveDropdown(activeDropdown === 'reviseAmendment' ? null : 'reviseAmendment')}
                                                            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all shadow-sm ${
                                                                selectedAmendments.length > 0
                                                                    ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                                                                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50 hover:border-gray-300'
                                                            }`}
                                                        >
                                                            <span>Amendment</span>
                                                            {displayText && (
                                                                <span className="px-2 py-0.5 text-[10px] font-bold bg-blue-100 text-blue-700 rounded-md truncate max-w-[170px] sm:max-w-none inline-block align-middle" title={selectedAmendments.join(', ')}>
                                                                    : {displayText}
                                                                </span>
                                                            )}
                                                            <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${activeDropdown === 'reviseAmendment' ? 'rotate-180 text-blue-600' : ''}`} />
                                                        </button>

                                                        {activeDropdown === 'reviseAmendment' && (
                                                            <div className="absolute left-0 sm:left-1/2 sm:-translate-x-1/2 mt-1.5 w-[calc(100vw-3rem)] sm:w-auto sm:min-w-[420px] max-w-[420px] bg-white border border-gray-100 rounded-xl shadow-xl z-[70] py-1.5 overflow-hidden animate-in fade-in duration-150">
                                                                <div className="px-3.5 py-2 text-[10px] font-black text-gray-400 uppercase tracking-wider border-b border-gray-50 flex items-center justify-between">
                                                                    <span>Amendment Options</span>
                                                                    {selectedAmendments.length > 0 && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setReviseFormData(prev => ({ ...prev, amendmentType: '' }));
                                                                            }}
                                                                            className="text-[10px] font-semibold text-rose-500 hover:text-rose-700 hover:underline"
                                                                        >
                                                                            Reset
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                {amendmentOptionsList.map((option, idx) => {
                                                                    const selected = isOptionSelected(option);
                                                                    return (
                                                                        <button
                                                                            key={idx}
                                                                            type="button"
                                                                            onClick={() => handleToggleAmendment(option)}
                                                                            className={`w-full px-3.5 py-2.5 text-left text-xs font-semibold transition-colors flex items-center justify-between ${
                                                                                selected
                                                                                    ? 'bg-blue-50 text-blue-700 font-bold'
                                                                                    : 'text-gray-700 hover:bg-blue-50/60 hover:text-blue-600'
                                                                            }`}
                                                                        >
                                                                            <div className="flex items-center gap-2 min-w-0 pr-3">
                                                                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 transition-colors ${
                                                                                    selected ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'
                                                                                }`}>
                                                                                    {idx + 1}
                                                                                </span>
                                                                                <span className="whitespace-normal sm:whitespace-nowrap leading-snug">{option}</span>
                                                                            </div>
                                                                            {selected && (
                                                                                <CheckIcon className="w-4 h-4 text-blue-600 shrink-0 ml-2" />
                                                                            )}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                    </>
                                                );
                                            })()}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 min-w-0">
                                        <div className="space-y-1.5 min-w-0">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Revise Number *</label>
                                            <input
                                                type="text"
                                                value={reviseFormData.reviseNo}
                                                onChange={(e) => setReviseFormData(prev => ({ ...prev, reviseNo: e.target.value }))}
                                                placeholder="e.g. REVISE NO-01"
                                                className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm"
                                                required
                                            />
                                        </div>
                                        <div className="space-y-1.5 min-w-0">
                                            <CustomDatePicker
                                                label="Revise Date *"
                                                value={reviseFormData.reviseDate}
                                                onChange={(e) => setReviseFormData(prev => ({ ...prev, reviseDate: e.target.value }))}
                                                required
                                                compact={true}
                                            />
                                        </div>
                                        <div className="space-y-1.5 min-w-0">
                                            <CustomDatePicker
                                                label="New Validity Date"
                                                value={reviseFormData.validityDate}
                                                onChange={(e) => setReviseFormData(prev => ({ ...prev, validityDate: e.target.value }))}
                                                compact={true}
                                            />
                                        </div>
                                    </div>

                                    {(reviseFormData.amendmentType === 'Extension of Shipment and Expiry Dates' || (reviseFormData.amendmentType || '').toLowerCase().includes('extension')) && (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 p-3.5 sm:p-4 bg-blue-50/60 border border-blue-200/80 rounded-2xl animate-in fade-in duration-200 min-w-0">
                                            <div className="space-y-1.5 min-w-0">
                                                <CustomDatePicker
                                                    label="New Latest Shipment Date *"
                                                    value={reviseFormData.extendedShipmentDate}
                                                    onChange={(e) => setReviseFormData(prev => ({ ...prev, extendedShipmentDate: e.target.value }))}
                                                    compact={true}
                                                />
                                            </div>
                                            <div className="space-y-1.5 min-w-0">
                                                <CustomDatePicker
                                                    label="New Expiry Date *"
                                                    value={reviseFormData.extendedExpiryDate}
                                                    onChange={(e) => setReviseFormData(prev => ({
                                                        ...prev,
                                                        extendedExpiryDate: e.target.value,
                                                        validityDate: prev.validityDate || e.target.value
                                                    }))}
                                                    compact={true}
                                                />
                                            </div>
                                        </div>
                                    )}

                                    {((reviseFormData.amendmentType || '').toLowerCase().includes('increase') || !reviseFormData.amendmentType) && (() => {
                                        const origRevObj = (selectedPiForRevise?.revisions && Array.isArray(selectedPiForRevise.revisions))
                                            ? (selectedPiForRevise.revisions.find(r => r.isOriginal || r.reviseNo === 'Original PI') || selectedPiForRevise.revisions[0])
                                            : null;
                                        const trueOrigGt = origRevObj?.grandTotal || selectedPiForRevise?.originalGrandTotal || selectedPiForRevise?.grandTotal || 0;
                                        const trueOrigQty = origRevObj?.grandTotalQuantity || selectedPiForRevise?.originalGrandTotalQuantity || selectedPiForRevise?.grandTotalQuantity || 0;

                                        const calc = calculateAmendmentIncreaseValues({
                                            ...selectedPiForRevise,
                                            ...reviseFormData,
                                            originalGrandTotal: trueOrigGt,
                                            originalGrandTotalQuantity: trueOrigQty,
                                            originalProductsList: origRevObj?.productsList || (origRevObj?.productName ? [{ productName: origRevObj.productName, quantity: trueOrigQty }] : (selectedPiForRevise?.productsList || []))
                                        });

                                        const displayVal = (reviseFormData.increaseValue !== undefined && reviseFormData.increaseValue !== null && reviseFormData.increaseValue !== '')
                                            ? reviseFormData.increaseValue
                                            : (calc.increaseVal > 0 ? String(calc.increaseVal) : '');
                                        const displayQty = (reviseFormData.increaseQuantity !== undefined && reviseFormData.increaseQuantity !== null && reviseFormData.increaseQuantity !== '')
                                            ? reviseFormData.increaseQuantity
                                            : (calc.increaseQty > 0 ? String(calc.increaseQty) : '');

                                        return (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 p-3.5 sm:p-4 bg-emerald-50/60 border border-emerald-200/80 rounded-2xl animate-in fade-in duration-200 min-w-0">
                                                <div className="space-y-1.5 min-w-0">
                                                    <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider flex items-center justify-between">
                                                        <span>Increase in L/C Value (USD) *</span>
                                                        <span className="text-[10px] text-emerald-600 font-semibold lowercase">auto-calculated / editable</span>
                                                    </label>
                                                    <input
                                                        type="number"
                                                        step="0.01"
                                                        value={displayVal}
                                                        onChange={(e) => setReviseFormData(prev => ({ ...prev, increaseValue: e.target.value }))}
                                                        placeholder="0.00"
                                                        className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-transparent outline-none transition-all font-mono font-bold text-sm text-emerald-700"
                                                    />
                                                </div>
                                                <div className="space-y-1.5 min-w-0">
                                                    <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider flex items-center justify-between">
                                                        <span>Increase in Quantity (KGS) *</span>
                                                        <span className="text-[10px] text-emerald-600 font-semibold lowercase">auto-calculated / editable</span>
                                                    </label>
                                                    <input
                                                        type="number"
                                                        step="0.01"
                                                        value={displayQty}
                                                        onChange={(e) => setReviseFormData(prev => ({ ...prev, increaseQuantity: e.target.value }))}
                                                        placeholder="0"
                                                        className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-transparent outline-none transition-all font-mono font-bold text-sm text-emerald-700"
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {/* Line 1: IP Search & Selection, Certification */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 min-w-0">
                                        {/* IP Search & Selection */}
                                        <div className="space-y-1.5 relative dropdown-container min-w-0">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP Search & Selection</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={reviseIpSearch}
                                                    onChange={(e) => {
                                                        setReviseIpSearch(e.target.value);
                                                        setActiveDropdown('reviseIpNumber');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    onFocus={() => {
                                                        setActiveDropdown('reviseIpNumber');
                                                        setHighlightedIndex(-1);
                                                        if (!ipRecords || ipRecords.length === 0) ensureIpRecordsLoaded();
                                                    }}
                                                    onKeyDown={(e) => handleDropdownKeyDown(e, 'reviseIpNumber', filteredReviseIpRecords, 'reviseIpNumber')}
                                                    placeholder="Search & Select IP Numbers to Add..."
                                                    autoComplete="off"
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium text-sm"
                                                />
                                                {activeDropdown === 'reviseIpNumber' && (
                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-gray-50">
                                                        {isLoadingIpRecords || !ipRecords || ipRecords.length === 0 ? (
                                                             <div className="px-4 py-4 text-center text-xs text-gray-500 flex items-center justify-center space-x-2">
                                                                <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                                                                <span>Loading IP Numbers...</span>
                                                            </div>
                                                        ) : filteredReviseIpRecords.length === 0 ? (
                                                            <div className="px-4 py-4 text-center text-xs text-gray-400">
                                                                No matching IP records found
                                                            </div>
                                                        ) : (
                                                            filteredReviseIpRecords.slice(0, 100).map((ip, idx) => {
                                                                const isSelected = reviseFormData.ipNumbers && reviseFormData.ipNumbers.includes(ip.ipNumber);
                                                                return (
                                                                    <button
                                                                        key={ip._id || ip.ipNumber || idx}
                                                                        type="button"
                                                                        onMouseDown={() => handleReviseIpSelectToggle(ip.ipNumber)}
                                                                        onMouseEnter={() => setHighlightedIndex(idx)}
                                                                        className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between transition-colors ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                    >
                                                                        <div className="flex flex-col text-left pr-2 min-w-0">
                                                                            <span className="font-bold truncate">{ip.ipNumber}</span>
                                                                            <span className="text-[10px] text-gray-500 truncate">{ip.ipParty} • {ip.productName}</span>
                                                                        </div>
                                                                        {isSelected && (
                                                                            <span className="text-blue-600 font-bold text-sm ml-2 flex-shrink-0">✓</span>
                                                                        )}
                                                                    </button>
                                                                );
                                                            })
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Certification */}
                                        <div className="space-y-1.5 relative dropdown-container">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Certification</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={reviseFormData.certification || ''}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        setReviseFormData(prev => ({ ...prev, certification: val }));
                                                        setActiveDropdown('reviseCertification');
                                                        setHighlightedIndex(-1);
                                                        const lastPart = val.split(',').pop().trim();
                                                        setCertSearch(lastPart);
                                                    }}
                                                    onFocus={() => {
                                                        setActiveDropdown('reviseCertification');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    placeholder="e.g. Packing, Value & Quantity"
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm pr-10"
                                                    autoComplete="off"
                                                />
                                                {activeDropdown === 'reviseCertification' && (() => {
                                                    const filtered = getSortedCertifications(certSearch);
                                                    return (
                                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                            {filtered.map((v, idx) => {
                                                                const selectedParts = (reviseFormData.certification || '').split(',').map(p => p.trim()).filter(Boolean);
                                                                const isSelected = selectedParts.some(p => p.toLowerCase() === v.value.toLowerCase());
                                                                return (
                                                                    <button
                                                                        key={v._id}
                                                                        type="button"
                                                                        onMouseDown={() => handleReviseDropdownSelect('certification', v.value)}
                                                                        onMouseEnter={() => setHighlightedIndex(idx)}
                                                                        className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                    >
                                                                        <span>{v.value}</span>
                                                                        {isSelected && <span className="text-blue-600 font-bold">✓</span>}
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Conditional Packing Type Field for Revise Form */}
                                    {(() => {
                                        const isPackingSelected = (reviseFormData.certification || '').split(',').map(s => s.trim().toLowerCase()).includes('packing');
                                        if (!isPackingSelected) return null;
                                        return (
                                            <div className="mt-4 space-y-1.5 relative dropdown-container">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Packing Type</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={reviseFormData.packingType || ''}
                                                        onChange={(e) => {
                                                            const val = e.target.value;
                                                            setReviseFormData(prev => ({ ...prev, packingType: val }));
                                                            setActiveDropdown('revisePackingType');
                                                            setHighlightedIndex(-1);
                                                            const lastPart = val.split(',').pop().trim();
                                                            setPackSearch(lastPart);
                                                        }}
                                                        onFocus={() => {
                                                            setActiveDropdown('revisePackingType');
                                                            setHighlightedIndex(-1);
                                                        }}
                                                        placeholder="e.g. Export Standard P.P Bags"
                                                        className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm pr-10"
                                                        autoComplete="off"
                                                    />
                                                    {activeDropdown === 'revisePackingType' && (() => {
                                                        const filtered = getSortedPackingTypes(packSearch);
                                                        return (
                                                            <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                                {filtered.map((v, idx) => {
                                                                    const selectedParts = (reviseFormData.packingType || '').split(',').map(p => p.trim()).filter(Boolean);
                                                                    const isSelected = selectedParts.some(p => p.toLowerCase() === v.value.toLowerCase());
                                                                    return (
                                                                        <button
                                                                            key={v._id}
                                                                            type="button"
                                                                            onMouseDown={() => handleReviseDropdownSelect('packingType', v.value)}
                                                                            onMouseEnter={() => setHighlightedIndex(idx)}
                                                                            className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                        >
                                                                            <span>{v.value}</span>
                                                                            {isSelected && <span className="text-blue-600 font-bold">✓</span>}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        );
                                                    })()}
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {/* Line 2: Place of Receipt, Port of Loading, Port of Discharge, Port (Final Port) */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 min-w-0">
                                        {/* Place of Receipt */}
                                        <div className="space-y-1.5 relative dropdown-container min-w-0">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Place of Receipt</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={reviseFormData.placeOfReceipt || ''}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        setReviseFormData(prev => ({ ...prev, placeOfReceipt: val }));
                                                        setActiveDropdown('reviseReceiptPlace');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    onFocus={() => {
                                                        setActiveDropdown('reviseReceiptPlace');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    placeholder="e.g. GHOJADANGA"
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm"
                                                    autoComplete="off"
                                                />
                                                {activeDropdown === 'reviseReceiptPlace' && (
                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                        {receiptPlaces.filter(v => !reviseFormData.placeOfReceipt || v.value.toLowerCase().includes(reviseFormData.placeOfReceipt.toLowerCase())).map((v, idx) => (
                                                            <button
                                                                key={v._id}
                                                                type="button"
                                                                onMouseDown={() => handleReviseDropdownSelect('placeOfReceipt', v.value)}
                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || reviseFormData.placeOfReceipt === v.value ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                            >
                                                                {v.value}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Port of Loading */}
                                        <div className="space-y-1.5 relative dropdown-container min-w-0">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Port of Loading</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={reviseFormData.portOfLoading || ''}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        setReviseFormData(prev => ({ ...prev, portOfLoading: val }));
                                                        setActiveDropdown('revisePortLoading');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    onFocus={() => {
                                                        setActiveDropdown('revisePortLoading');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    placeholder="Search Port of Loading..."
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm"
                                                    autoComplete="off"
                                                />
                                                {activeDropdown === 'revisePortLoading' && (
                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                        {ports.filter(p => p.isLoadingPort && (!reviseFormData.portOfLoading || p.name.toLowerCase().includes(reviseFormData.portOfLoading.toLowerCase()))).map((p, idx) => (
                                                            <button
                                                                key={p._id}
                                                                type="button"
                                                                onMouseDown={() => handleReviseDropdownSelect('portOfLoading', p.name)}
                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || reviseFormData.portOfLoading === p.name ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                            >
                                                                {p.name}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Port of Discharge */}
                                        <div className="space-y-1.5 relative dropdown-container min-w-0">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Port of Discharge</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={reviseFormData.portOfDischarge || ''}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        setReviseFormData(prev => {
                                                            const updated = { ...prev, portOfDischarge: val, port: val };
                                                            const matchedPort = ports.find(p => (p.name || '').toLowerCase().trim() === val.toLowerCase().trim());
                                                            if (matchedPort) {
                                                                if (matchedPort.placeOfReceipt !== undefined) updated.placeOfReceipt = matchedPort.placeOfReceipt;
                                                                if (matchedPort.portOfLoading) updated.portOfLoading = matchedPort.portOfLoading;
                                                            }
                                                            return updated;
                                                        });
                                                        setActiveDropdown('revisePortDischarge');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    onFocus={() => {
                                                        setActiveDropdown('revisePortDischarge');
                                                        setHighlightedIndex(-1);
                                                    }}
                                                    placeholder="Search Port of Discharge..."
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm"
                                                    autoComplete="off"
                                                />
                                                {activeDropdown === 'revisePortDischarge' && (
                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                                        {ports.filter(p => !p.isLoadingPort && (!reviseFormData.portOfDischarge || p.name.toLowerCase().includes(reviseFormData.portOfDischarge.toLowerCase()))).map((p, idx) => (
                                                            <button
                                                                key={p._id}
                                                                type="button"
                                                                onMouseDown={() => handleReviseDropdownSelect('portOfDischarge', p.name)}
                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                className={`w-full px-4 py-2 text-left text-sm flex items-center justify-between ${highlightedIndex === idx || reviseFormData.portOfDischarge === p.name ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-blue-50'}`}
                                                            >
                                                                {p.name}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Port (Final Port) */}
                                        <div className="space-y-1.5 min-w-0">
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Port (Final Port)</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={reviseFormData.port || ''}
                                                    onChange={(e) => setReviseFormData(prev => ({ ...prev, port: e.target.value }))}
                                                    placeholder="e.g. BHOMRA, BANGLADESH"
                                                    className="w-full px-4 py-2.5 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-sm"
                                                    autoComplete="off"
                                                />
                                            </div>
                                        </div>
                                    </div>

                                    {/* IP rows - one per IP number */}
                                    {selectedPiReviseIpInfo.length > 0 ? (
                                        <div className="space-y-3">
                                            {/* Desktop / Tablet Header */}
                                            <div className="hidden sm:grid grid-cols-[1.2fr_1fr_1fr_1fr_auto] gap-3 items-center">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP Number</label>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP Balance</label>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">LC REM</label>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP Expiry Date</label>
                                                <div className="w-8"></div>
                                            </div>

                                            {/* IP rows: Mobile Cards (sm:hidden) vs Desktop Grid (hidden sm:grid) */}
                                            {selectedPiReviseIpInfo.map((ipInfo, idx) => (
                                                <div key={idx}>
                                                    {/* Mobile Card (< sm) */}
                                                    <div className="sm:hidden bg-gray-50 border border-gray-200/80 rounded-xl p-3 space-y-2">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span className="font-mono font-bold text-xs text-gray-900 break-all">{ipInfo.ipNumber}</span>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleReviseIpSelectToggle(ipInfo.ipNumber)}
                                                                className="text-red-500 hover:text-red-700 p-1 rounded-lg hover:bg-red-50 shrink-0"
                                                                title="Remove IP"
                                                            >
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        </div>
                                                        <div className="grid grid-cols-3 gap-2 pt-1 border-t border-gray-200/50 text-[11px]">
                                                            <div>
                                                                <span className="text-[9px] font-bold text-gray-400 uppercase block">IP Bal</span>
                                                                <span className={`font-bold ${ipInfo.isLowBalance ? 'text-red-600' : 'text-emerald-600'}`}>
                                                                    {ipInfo.balanceDisplay}
                                                                </span>
                                                            </div>
                                                            <div>
                                                                <span className="text-[9px] font-bold text-gray-400 uppercase block">LC REM</span>
                                                                <span className={`font-bold ${ipInfo.isLowLcBalance ? 'text-red-600' : 'text-emerald-600'}`}>
                                                                    {ipInfo.lcBalanceDisplay}
                                                                </span>
                                                            </div>
                                                            <div>
                                                                <span className="text-[9px] font-bold text-gray-400 uppercase block">Expiry</span>
                                                                <span className="font-bold text-red-600 font-mono">
                                                                    {ipInfo.expiryDisplay}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Desktop Grid Row (>= sm) */}
                                                    <div className="hidden sm:grid grid-cols-[1.2fr_1fr_1fr_1fr_auto] gap-3 items-center">
                                                        <div>
                                                            <input
                                                                type="text"
                                                                readOnly
                                                                value={ipInfo.ipNumber}
                                                                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none text-gray-800 font-semibold text-xs sm:text-sm font-mono truncate"
                                                            />
                                                        </div>
                                                        <div>
                                                            <input
                                                                type="text"
                                                                readOnly
                                                                value={ipInfo.balanceDisplay}
                                                                className={`w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none font-bold text-xs sm:text-sm ${ipInfo.isLowBalance ? 'text-red-600' : 'text-emerald-600'
                                                                    }`}
                                                            />
                                                        </div>
                                                        <div>
                                                            <input
                                                                type="text"
                                                                readOnly
                                                                value={ipInfo.lcBalanceDisplay}
                                                                className={`w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none font-bold text-xs sm:text-sm ${ipInfo.isLowLcBalance ? 'text-red-600' : 'text-emerald-600'
                                                                    }`}
                                                            />
                                                        </div>
                                                        <div>
                                                            <input
                                                                type="text"
                                                                readOnly
                                                                value={ipInfo.expiryDisplay}
                                                                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none text-red-600 font-bold text-xs sm:text-sm font-mono"
                                                            />
                                                        </div>
                                                        <div className="flex-shrink-0 flex items-center justify-center">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleReviseIpSelectToggle(ipInfo.ipNumber)}
                                                                className="text-red-500 hover:text-red-700 p-1.5 rounded-lg hover:bg-red-50 transition-all duration-200"
                                                                title="Remove IP"
                                                            >
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-6 min-w-0">
                                            <div className="space-y-1.5 min-w-0">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP</label>
                                                <input type="text" readOnly value="N/A" className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none text-gray-400 text-sm" />
                                            </div>
                                            <div className="space-y-1.5 min-w-0">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP Balance</label>
                                                <input type="text" readOnly value="N/A" className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none text-gray-400 text-sm" />
                                            </div>
                                            <div className="space-y-1.5 min-w-0">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">LC REM</label>
                                                <input type="text" readOnly value="N/A" className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none text-gray-400 text-sm" />
                                            </div>
                                            <div className="space-y-1.5 min-w-0">
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IP Expiry Date</label>
                                                <input type="text" readOnly value="N/A" className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl outline-none text-gray-400 text-sm" />
                                            </div>
                                        </div>
                                    )}

                                    <div className="space-y-3 min-w-0 max-w-full">
                                        <h5 className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Product Updates</h5>

                                        {/* Mobile Card Layout (< sm) */}
                                        <div className="sm:hidden space-y-3">
                                            {(reviseFormData.productsList || []).map((prod, idx) => (
                                                <div key={idx} className="bg-gray-50/80 border border-gray-200/80 rounded-xl p-3 space-y-2.5">
                                                    <div className="flex items-center justify-between gap-2 border-b border-gray-200/60 pb-2">
                                                        <span className="font-bold text-xs text-gray-800 break-words flex-1">{prod.productName || '-'}</span>
                                                        <span className="font-bold text-blue-600 text-xs font-mono shrink-0">
                                                            ${(parseFloat(prod.amount || 0) + parseFloat(prod.totalFreight || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                    <div className="grid grid-cols-3 gap-2">
                                                        <div>
                                                            <label className="text-[9px] font-bold text-gray-400 uppercase block mb-1">Qty (kg)</label>
                                                            <input
                                                                type="number"
                                                                value={prod.quantity}
                                                                onChange={(e) => handleReviseProductChange(idx, 'quantity', e.target.value)}
                                                                className="w-full px-2 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold focus:ring-1 focus:ring-blue-500 outline-none"
                                                            />
                                                        </div>
                                                        <div>
                                                            <label className="text-[9px] font-bold text-gray-400 uppercase block mb-1">Rate ($)</label>
                                                            <input
                                                                type="number"
                                                                step="0.001"
                                                                value={prod.rate}
                                                                onChange={(e) => handleReviseProductChange(idx, 'rate', e.target.value)}
                                                                className="w-full px-2 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold focus:ring-1 focus:ring-blue-500 outline-none"
                                                            />
                                                        </div>
                                                        <div>
                                                            <label className="text-[9px] font-bold text-gray-400 uppercase block mb-1">Freight</label>
                                                            <input
                                                                type="number"
                                                                step="0.001"
                                                                value={prod.freight}
                                                                onChange={(e) => handleReviseProductChange(idx, 'freight', e.target.value)}
                                                                className="w-full px-2 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold focus:ring-1 focus:ring-blue-500 outline-none"
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>

                                        {/* Desktop / Tablet Table (>= sm) */}
                                        <div className="hidden sm:block overflow-x-auto rounded-xl border border-gray-100 w-full min-w-0 max-w-full">
                                            <table className="w-full text-left text-sm min-w-[500px]">
                                                <thead>
                                                    <tr className="bg-gray-50 text-[10px] font-black text-gray-400 uppercase tracking-wider">
                                                        <th className="px-3 py-2.5">Product</th>
                                                        <th className="px-3 py-2.5 w-[110px]">Qty (kg)</th>
                                                        <th className="px-3 py-2.5 w-[100px]">Rate ($)</th>
                                                        <th className="px-3 py-2.5 w-[100px]">Freight</th>
                                                        <th className="px-3 py-2.5 w-[110px] text-right">Amount</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-gray-50">
                                                    {(reviseFormData.productsList || []).map((prod, idx) => (
                                                        <tr key={idx}>
                                                            <td className="px-3 py-2 font-semibold text-gray-700 text-xs sm:text-sm">{prod.productName || '-'}</td>
                                                            <td className="px-3 py-2">
                                                                <input
                                                                    type="number"
                                                                    value={prod.quantity}
                                                                    onChange={(e) => handleReviseProductChange(idx, 'quantity', e.target.value)}
                                                                    className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-blue-500 outline-none"
                                                                />
                                                            </td>
                                                            <td className="px-3 py-2">
                                                                <input
                                                                    type="number"
                                                                    step="0.001"
                                                                    value={prod.rate}
                                                                    onChange={(e) => handleReviseProductChange(idx, 'rate', e.target.value)}
                                                                    className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-blue-500 outline-none"
                                                                />
                                                            </td>
                                                            <td className="px-3 py-2">
                                                                <input
                                                                    type="number"
                                                                    step="0.001"
                                                                    value={prod.freight}
                                                                    onChange={(e) => handleReviseProductChange(idx, 'freight', e.target.value)}
                                                                    className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-blue-500 outline-none"
                                                                />
                                                            </td>
                                                            <td className="px-3 py-2 font-bold text-blue-600 text-xs sm:text-sm text-right whitespace-nowrap">
                                                                ${(parseFloat(prod.amount || 0) + parseFloat(prod.totalFreight || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                        <div className="flex flex-col sm:flex-row items-end sm:justify-end gap-1.5 sm:gap-6 text-xs sm:text-sm font-bold pt-1">
                                            <span className="text-gray-500">Total Qty: {parseFloat(reviseFormData.grandTotalQuantity || 0).toLocaleString('en-US')} kg</span>
                                            <span className="text-blue-600">Grand Total: ${parseFloat(reviseFormData.grandTotal || 0).toLocaleString()}</span>
                                        </div>
                                    </div>

                                    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-gray-100">
                                        <button
                                            type="button"
                                            onClick={resetReviseForm}
                                            className="w-full sm:w-auto px-6 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold rounded-xl transition-all active:scale-95 text-center text-sm"
                                        >
                                            Cancel
                                        </button>
                                        {reviseFormData.amendmentType && (
                                            <button
                                                type="button"
                                                onClick={handlePrintReviseBankApplication}
                                                className="w-full sm:w-auto px-5 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 active:scale-95 text-center"
                                                title="Download Amendment Bank Application (DOCX)"
                                            >
                                                <DocxIcon className="w-4 h-4 text-white shrink-0" />
                                                <span>Bank Application (DOCX)</span>
                                            </button>
                                        )}
                                        <button
                                            type="submit"
                                            disabled={isReviseSaving}
                                            className="w-full sm:w-auto px-8 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm rounded-xl shadow-lg shadow-blue-500/20 transition-all active:scale-95 disabled:opacity-50 text-center"
                                        >
                                            {isReviseSaving ? 'Saving...' : editingRevisionOriginalNo ? 'Update Revision' : 'Save PI Revise'}
                                        </button>
                                    </div>
                                </div>

                                <div className="lg:col-span-1 min-w-0 max-w-full space-y-6 bg-gray-50/50 border border-gray-100 rounded-2xl p-3.5 sm:p-5">
                                    <div>
                                        <h4 className="text-xs font-black text-blue-600 uppercase tracking-widest mb-4">Current Products</h4>
                                        <div className="space-y-3">
                                            {getPiProductsList(selectedPiForRevise).map((prod, pIdx) => (
                                                <div key={pIdx} className="bg-white/80 p-2.5 rounded-xl border border-gray-100">
                                                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block">
                                                        Item {getPiProductsList(selectedPiForRevise).length > 1 ? pIdx + 1 : ''}
                                                    </span>
                                                    <p className="text-xs font-bold text-gray-800 break-words" title={prod.productName}>{prod.productName || '-'}</p>
                                                    <div className="grid grid-cols-2 gap-2 mt-1">
                                                        <div>
                                                            <span className="text-[8px] font-semibold text-gray-400 uppercase">Qty</span>
                                                            <p className="text-[11px] font-bold text-gray-700">{parseFloat(prod.quantity || 0).toLocaleString('en-US')} kg</p>
                                                        </div>
                                                        <div>
                                                            <span className="text-[8px] font-semibold text-gray-400 uppercase">Rate</span>
                                                            <p className="text-[11px] font-bold text-gray-700">${parseFloat(prod.rate || 0).toLocaleString('en-IN')}</p>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                        {(selectedPiForRevise.revisions || []).length > 0 && (
                                            <div className="mt-6 pt-4 border-t border-gray-200/50">
                                                <h5 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Revision History</h5>
                                                <div className="space-y-2 max-h-40 overflow-y-auto">
                                                    {(selectedPiForRevise.revisions || []).slice().reverse().map((rev, rIdx) => (
                                                        <div key={rIdx} className="text-[11px] bg-white rounded-lg p-2 border border-gray-100">
                                                            <p className="font-bold text-blue-600">{rev.reviseNo}</p>
                                                            <p className="text-gray-500">{formatDate(rev.reviseDate)}</p>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </form>
                </div>
            )}

            {showTenPercentForm && typeof document !== 'undefined' && document.body && createPortal(
                <div className="fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200">
                    <div className="bg-white w-full max-w-[95vw] 2xl:max-w-[1550px] xl:max-w-[1450px] max-h-[92vh] rounded-3xl shadow-2xl flex flex-col overflow-y-auto border border-gray-100 animate-in zoom-in-95 duration-200 p-5 md:p-8 my-auto text-left relative">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 md:mb-8 relative z-30 border-b border-gray-200/40 pb-4">
                            <div className="flex items-center gap-3 shrink-0">
                                <div className="w-9 h-9 rounded-xl bg-blue-500/10 flex items-center justify-center border border-blue-500/20">
                                    <FileTextIcon className="w-5 h-5 text-blue-600" />
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-base font-black text-gray-800">10% Value Added PI</span>
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-100 text-blue-800 border border-blue-200">
                                            QTY +10%
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-500 font-medium">Edit, Save & Print 10% Record • Original PI stays untouched</p>
                                </div>
                            </div>

                            {/* Dropdown to select PI */}
                            <div className="flex-1 max-w-md w-full relative dropdown-container" ref={tenPercentPiRef}>
                                <div className="relative w-full">
                                    <input
                                        type="text"
                                        placeholder="Search or select PI number..."
                                        value={tenPercentSearchQuery}
                                        onChange={(e) => {
                                            setTenPercentSearchQuery(e.target.value);
                                            setActiveDropdown('tenPercentPi');
                                            setHighlightedIndex(-1);
                                        }}
                                        onFocus={() => {
                                            setActiveDropdown('tenPercentPi');
                                            setHighlightedIndex(-1);
                                        }}
                                        className="w-full px-4 py-2 bg-white/70 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all font-medium text-center text-sm shadow-sm h-[38px]"
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
                                        <ChevronDownIcon className="w-4 h-4" />
                                    </div>
                                </div>
                                {activeDropdown === 'tenPercentPi' && filteredPiRecordsForTenPercent.length > 0 && (
                                    <div className="absolute z-[100] w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                                        {filteredPiRecordsForTenPercent.map((pi) => (
                                            <button
                                                key={pi._id}
                                                type="button"
                                                onClick={() => handleSelectPiForTenPercent(pi, 'Original PI')}
                                                className="w-full px-4 py-2 text-center text-sm flex justify-between items-center hover:bg-blue-50 text-gray-700 font-semibold"
                                            >
                                                <span className="flex-1 text-center font-bold text-gray-800">{pi.piNumber}</span>
                                                <span className="text-xs text-gray-400 font-normal pr-4">{pi.partyName || '-'}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <button
                                type="button"
                                onClick={resetTenPercentForm}
                                className="p-2 hover:bg-gray-100 rounded-xl transition-all group active:scale-95 shrink-0"
                                title="Close Form"
                            >
                                <XIcon className="w-5 h-5 text-gray-400 group-hover:text-rose-500" />
                            </button>
                        </div>

                        {selectedTenPercentPiId && selectedPiForTenPercent ? (
                            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300 w-full text-left">
                                {/* Revision Selector if PI has revisions */}
                                {(() => {
                                    const baseTimeline = getHistoryTimeline(selectedPiForTenPercent).filter(t => !t.isTenPercent);
                                    if (baseTimeline.length <= 1) return null;
                                    return (
                                        <div className="flex flex-wrap items-center gap-2 bg-blue-50/50 p-3 rounded-xl border border-blue-200/50">
                                            <span className="text-xs font-black text-blue-900 uppercase tracking-wider mr-2">Select Version / Revision:</span>
                                            {baseTimeline.map((item, idx) => {
                                                const isSelected = selectedTenPercentRevisionNo.trim().toLowerCase() === (item.reviseNo || '').trim().toLowerCase();
                                                const hasSaved = (selectedPiForTenPercent.tenPercentRecords || (selectedPiForTenPercent.tenPercentRecord ? [selectedPiForTenPercent.tenPercentRecord] : [])).some(r => ((r.sourceRevisionNo || 'Original PI').trim().toLowerCase() === (item.reviseNo || '').trim().toLowerCase()));
                                                return (
                                                    <button
                                                        key={idx}
                                                        type="button"
                                                        onClick={() => handleSwitchTenPercentRevision(item.reviseNo)}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${isSelected ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-gray-700 hover:bg-blue-100 border border-blue-200'}`}
                                                    >
                                                        <span>{item.reviseNo}</span>
                                                        {hasSaved && (
                                                            <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-extrabold ${isSelected ? 'bg-white/20 text-white' : 'bg-purple-100 text-purple-700 border border-purple-200'}`}>
                                                                Saved
                                                            </span>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    );
                                })()}

                                <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                                    {/* Left Column: Reference Details */}
                                    <div className="lg:col-span-1 space-y-4 bg-gray-50/50 border border-gray-100 rounded-2xl p-5">
                                        <h4 className="text-xs font-black text-gray-500 uppercase tracking-widest">Selected PI Info</h4>
                                        <div className="space-y-3 text-xs">
                                            <div className="border-b border-gray-200/50 pb-2">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase">PI Number</span>
                                                <p className="font-bold text-gray-800">{selectedPiForTenPercent.piNumber}</p>
                                            </div>
                                            <div className="border-b border-gray-200/50 pb-2">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase">Version</span>
                                                <p className="font-bold text-blue-700">{selectedTenPercentRevisionNo}</p>
                                            </div>
                                            <div className="border-b border-gray-200/50 pb-2">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase">Importer</span>
                                                <p className="font-semibold text-gray-700">{selectedPiForTenPercent.partyName || 'N/A'}</p>
                                            </div>
                                            <div className="border-b border-gray-200/50 pb-2">
                                                <span className="text-[10px] font-bold text-gray-400 uppercase">Exporter</span>
                                                <p className="font-semibold text-gray-700">{selectedPiForTenPercent.exporterName || 'N/A'}</p>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2 border-b border-gray-200/50 pb-2">
                                                <div>
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase">PI Date</span>
                                                    <p className="font-medium text-gray-700">{formatDate(tenPercentFormData.date)}</p>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] font-bold text-gray-400 uppercase">Validity</span>
                                                    <p className="font-medium text-gray-700">{formatDate(tenPercentFormData.validityDate)}</p>
                                                </div>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-bold text-gray-400 uppercase">IP Number(s)</span>
                                                <p className="font-medium text-gray-700 break-words">{tenPercentFormData.ipNumber || 'N/A'}</p>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Middle & Right Columns: Editable 10% PI Details */}
                                    <div className="lg:col-span-3 space-y-6 bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
                                        {/* 10% Value Stat Card */}
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-xl bg-gradient-to-r from-blue-50/70 via-indigo-50/40 to-blue-50/50 border border-blue-100">
                                            <div>
                                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Original Qty</span>
                                                <p className="text-base font-bold text-gray-600">
                                                    {parseFloat(selectedVersionBaseInfo.grandTotalQuantity || 0).toLocaleString('en-US')} kg
                                                </p>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider">Total Qty</span>
                                                <p className="text-base font-black text-blue-600">
                                                    {parseFloat(tenPercentFormData.grandTotalQuantity || 0).toLocaleString('en-US')} kg
                                                </p>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Original Total</span>
                                                <p className="text-base font-bold text-gray-600">
                                                    ${parseFloat(selectedVersionBaseInfo.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </p>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Grand Total</span>
                                                <p className="text-lg font-black text-emerald-600">
                                                    ${parseFloat(tenPercentFormData.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </p>
                                            </div>
                                        </div>

                                        {/* Top Form Fields */}
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">PI Number (PDF)</label>
                                                <input
                                                    type="text"
                                                    value={tenPercentFormData.piNumber}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, piNumber: e.target.value }))}
                                                    className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none text-sm font-bold text-gray-800"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <CustomDatePicker
                                                    label="PI Date"
                                                    value={tenPercentFormData.date}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, date: e.target.value }))}
                                                    compact={true}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <CustomDatePicker
                                                    label="Validity Date"
                                                    value={tenPercentFormData.validityDate}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, validityDate: e.target.value }))}
                                                    compact={true}
                                                />
                                            </div>
                                        </div>

                                        {/* Products Table with Qty + 10% */}
                                        <div className="space-y-2">
                                            <div className="flex items-center justify-between">
                                                <h5 className="text-[11px] font-black text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
                                                    <span>Products & Pricing</span>
                                                    <span className="text-[10px] font-normal text-blue-600">(Editable for Print)</span>
                                                </h5>
                                                <button
                                                    type="button"
                                                    onClick={() => handleSelectPiForTenPercent(selectedPiForTenPercent, selectedTenPercentRevisionNo, true)}
                                                    className="text-xs font-bold text-blue-700 hover:text-blue-800 underline flex items-center gap-1"
                                                >
                                                    ↻ Reset to Original
                                                </button>
                                            </div>

                                            <div className="overflow-x-auto rounded-xl border border-gray-200">
                                                <table className="w-full text-left text-xs">
                                                    <thead>
                                                        <tr className="bg-gray-50 text-[10px] font-black text-gray-500 uppercase tracking-wider">
                                                            <th className="px-3 py-2.5">Product Name</th>
                                                            <th className="px-3 py-2.5">HS Code</th>
                                                            <th className="px-3 py-2.5">Orig Qty (kg)</th>
                                                            <th className="px-3 py-2.5 text-blue-700 bg-blue-50/50">Qty (kg) *</th>
                                                            <th className="px-3 py-2.5">Rate ($)</th>
                                                            <th className="px-3 py-2.5">Freight ($)</th>
                                                            <th className="px-3 py-2.5">Total Freight ($)</th>
                                                            <th className="px-3 py-2.5 font-black text-right">Amount ($)</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-gray-100">
                                                        {(tenPercentFormData.productsList || []).map((prod, idx) => (
                                                            <tr key={idx} className="hover:bg-gray-50/50 transition-colors">
                                                                <td className="px-3 py-2 font-bold text-gray-800">{prod.productName || '-'}</td>
                                                                <td className="px-3 py-2">
                                                                    <input
                                                                        type="text"
                                                                        value={prod.hsCode || ''}
                                                                        onChange={(e) => handleTenPercentProductChange(idx, 'hsCode', e.target.value)}
                                                                        className="w-24 px-2 py-1 border border-gray-200 rounded-lg text-xs"
                                                                    />
                                                                </td>
                                                                <td className="px-3 py-2 font-medium text-gray-400">
                                                                    {parseFloat(prod.origQuantity || 0).toLocaleString('en-US')} kg
                                                                </td>
                                                                <td className="px-3 py-2 bg-blue-50/30">
                                                                    <input
                                                                        type="number"
                                                                        value={prod.quantity || ''}
                                                                        onChange={(e) => handleTenPercentProductChange(idx, 'quantity', e.target.value)}
                                                                        className="w-28 px-2 py-1 border border-blue-300 bg-white font-bold text-blue-800 rounded-lg text-xs focus:ring-1 focus:ring-blue-500"
                                                                    />
                                                                </td>
                                                                <td className="px-3 py-2">
                                                                    <input
                                                                        type="number"
                                                                        step="0.0001"
                                                                        value={prod.rate || ''}
                                                                        onChange={(e) => handleTenPercentProductChange(idx, 'rate', e.target.value)}
                                                                        className="w-24 px-2 py-1 border border-gray-200 rounded-lg text-xs font-semibold"
                                                                    />
                                                                </td>
                                                                <td className="px-3 py-2">
                                                                    <input
                                                                        type="number"
                                                                        step="0.0001"
                                                                        value={prod.freight || ''}
                                                                        onChange={(e) => handleTenPercentProductChange(idx, 'freight', e.target.value)}
                                                                        className="w-20 px-2 py-1 border border-gray-200 rounded-lg text-xs"
                                                                    />
                                                                </td>
                                                                <td className="px-3 py-2 font-medium text-gray-600">
                                                                    ${parseFloat(prod.totalFreight || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                                </td>
                                                                <td className="px-3 py-2 font-extrabold text-blue-700 text-right">
                                                                    ${(parseFloat(prod.amount || 0) + parseFloat(prod.totalFreight || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>

                                        {/* Additional Logistics / Options */}
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Place of Receipt</label>
                                                <input
                                                    type="text"
                                                    value={tenPercentFormData.placeOfReceipt || ''}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, placeOfReceipt: e.target.value }))}
                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-medium"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Port of Loading</label>
                                                <input
                                                    type="text"
                                                    value={tenPercentFormData.portOfLoading || ''}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, portOfLoading: e.target.value }))}
                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-medium"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Port of Discharge</label>
                                                <input
                                                    type="text"
                                                    value={tenPercentFormData.portOfDischarge || ''}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, portOfDischarge: e.target.value }))}
                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-medium"
                                                />
                                            </div>
                                        </div>

                                        {/* Invoice Style & Remarks */}
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Invoice Style</label>
                                                <select
                                                    value={tenPercentFormData.invoiceStyle || 'Style 1 SAA'}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, invoiceStyle: e.target.value }))}
                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-bold bg-white"
                                                >
                                                    <option value="Style 1 SAA">Style 1 SAA</option>
                                                    <option value="Style 2 AAS">Style 2 AAS</option>
                                                    <option value="Style 3">Style 3</option>
                                                </select>
                                            </div>
                                            <div className="sm:col-span-2 space-y-1">
                                                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Remarks / Special Conditions</label>
                                                <input
                                                    type="text"
                                                    value={tenPercentFormData.remarks || ''}
                                                    onChange={(e) => setTenPercentFormData(prev => ({ ...prev, remarks: e.target.value }))}
                                                    placeholder="e.g. VALUE & QUANTITY ± 10% ACCEPTABLE."
                                                    className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-medium"
                                                />
                                            </div>
                                        </div>

                                        {/* Bottom Actions */}
                                        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-gray-100">
                                            <span className="text-xs text-blue-700 font-bold flex items-center gap-1.5">
                                                <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse"></span>
                                                Save or Print 10% copy • Original data stays untouched
                                            </span>
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={resetTenPercentForm}
                                                    className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold text-xs rounded-xl transition-all active:scale-95"
                                                >
                                                    Close
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleSaveTenPercentRecord}
                                                    disabled={isTenPercentSaving}
                                                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-lg shadow-emerald-500/20 transition-all transform hover:scale-105 active:scale-95 flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {isTenPercentSaving ? (
                                                        <>
                                                            <svg className="animate-spin -ml-1 mr-1.5 h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                            </svg>
                                                            <span>Saving...</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <SaveIcon className="w-4 h-4 text-white" />
                                                            <span>Save 10% PI</span>
                                                        </>
                                                    )}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handlePrintTenPercentPdf}
                                                    className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs rounded-xl shadow-lg shadow-blue-500/20 transition-all transform hover:scale-105 active:scale-95 flex items-center gap-1.5"
                                                >
                                                    <PDFIcon className="w-4 h-4 text-white" />
                                                    <span>Print 10% PI PDF</span>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="py-16 text-center text-gray-400">
                                <FileTextIcon className="w-12 h-12 mx-auto mb-3 text-blue-400/60" />
                                <p className="text-sm font-bold text-gray-600">Select a PI from the dropdown above to load and edit its 10% Value Added copy</p>
                                <p className="text-xs text-gray-400 mt-1">Both Original PI and Revisions can be selected and modified with +10% rate</p>
                            </div>
                        )}
                    </div>
                </div>,
                document.body
            )}

            {!showForm && !showReviseForm && (
                <div className="bg-transparent md:bg-white md:rounded-2xl md:border md:border-gray-100 md:shadow-sm md:overflow-hidden">
                    {/* Desktop Table View */}
                    <div className="hidden md:block">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-gray-50/80">
                                        <th className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap text-center">SL NO</th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('createdAt')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Create Date</span>
                                                <SortIcon config={sortConfig} columnKey="createdAt" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('date')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Date</span>
                                                <SortIcon config={sortConfig} columnKey="date" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('piNumber')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>PI Number</span>
                                                <SortIcon config={sortConfig} columnKey="piNumber" />
                                            </div>
                                        </th>
                                        <th className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap">IP Number</th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('partyName')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Importer</span>
                                                <SortIcon config={sortConfig} columnKey="partyName" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('exporterName')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Exporter</span>
                                                <SortIcon config={sortConfig} columnKey="exporterName" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('port')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Port</span>
                                                <SortIcon config={sortConfig} columnKey="port" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('product')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Product</span>
                                                <SortIcon config={sortConfig} columnKey="product" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('quantity')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Qty</span>
                                                <SortIcon config={sortConfig} columnKey="quantity" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 text-blue-600 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('grandTotal')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Grand T.</span>
                                                <SortIcon config={sortConfig} columnKey="grandTotal" />
                                            </div>
                                        </th>
                                        <th
                                            className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap cursor-pointer hover:bg-gray-100/70 transition-colors select-none"
                                            onClick={() => requestSort('status')}
                                        >
                                            <div className="flex items-center gap-1">
                                                <span>Status</span>
                                                <SortIcon config={sortConfig} columnKey="status" />
                                            </div>
                                        </th>
                                        {canShowEntryBy && (
                                            <th className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 whitespace-nowrap text-center">Entry By</th>
                                        )}
                                        <th className="px-2 py-3.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100 text-center whitespace-nowrap">Action</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-50">
                                    {isLoading ? (
                                        Array(3).fill(0).map((_, i) => (
                                            <tr key={i} className="animate-pulse">
                                                <td colSpan={13 + (canShowEntryBy ? 1 : 0)} className="px-2 py-3.5"><div className="h-4 bg-gray-100 rounded w-full"></div></td>
                                            </tr>
                                        ))
                                    ) : sortedRecords.length > 0 ? (
                                        paginatedRecords.map((record, index) => {
                                            const sl = (currentPage - 1) * pageSize + index + 1;
                                            const displayProducts = record.productsList && record.productsList.length > 0
                                                ? record.productsList.map(p => getStandardProductName(p.productName)).filter(Boolean).join(', ')
                                                : (getStandardProductName(record.productName) || 'N/A');

                                            const totalQty = record.productsList && record.productsList.length > 0
                                                ? record.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
                                                : (parseFloat(record.grandTotalQuantity || record.quantity) || 0);

                                            const actualRevs = (record.revisions || []).filter(r => r.reviseNo !== 'Original PI');
                                            const latestRev = actualRevs.length > 0 ? actualRevs[actualRevs.length - 1] : null;
                                            const displayPort = latestRev?.port || latestRev?.portOfDischarge || record.port || record.portOfDischarge || record.portOfLoading || 'N/A';
                                            const hasMultipleProducts = record.productsList && record.productsList.length > 1;
                                            const entryInfo = canShowEntryBy ? getPiEntryDetails(record) : null;
                                            const isLcDone = checkIsLcDone(record);
                                            const ipList = (() => {
                                                const rawIps = (record.revisions && record.revisions.length > 0 && record.revisions[record.revisions.length - 1].ipNumbers && record.revisions[record.revisions.length - 1].ipNumbers.length > 0)
                                                    ? record.revisions[record.revisions.length - 1].ipNumbers
                                                    : (record.ipNumbers && record.ipNumbers.length > 0 ? record.ipNumbers : (record.ipNumber ? record.ipNumber.split(',').map(s => s.trim()).filter(Boolean) : []));
                                                return (rawIps || []).map(s => String(s).trim()).filter(Boolean);
                                            })();
                                            const piList = (() => {
                                                if (record.piNumbers && Array.isArray(record.piNumbers) && record.piNumbers.length > 0) {
                                                    return record.piNumbers.map(s => String(s).trim()).filter(Boolean);
                                                }
                                                if (record.piNumber && typeof record.piNumber === 'string') {
                                                    return record.piNumber.split(',').map(s => s.trim()).filter(Boolean);
                                                }
                                                return [];
                                            })();

                                            return (
                                                <tr key={record._id} className={`hover:bg-gray-50/50 transition-colors ${highlightId && (String(record._id) === String(highlightId) || (record.piNumber && String(record.piNumber).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? "notif-row-highlight" : ""}`} ref={el => {
                                                    if (record.piNumber) rowRefs.current[record.piNumber] = el;
                                                    piList.forEach(p => { rowRefs.current[p] = el; });
                                                }}
                                                    style={highlightId && (String(record._id) === String(highlightId) || (record.piNumber && String(record.piNumber).toLowerCase().trim() === String(highlightId).toLowerCase().trim())) ? { borderLeft: '5px solid #f59e0b' } : undefined}>
                                                    <td className="px-2 py-3.5 text-sm text-gray-500 font-semibold whitespace-nowrap text-center">{sl}</td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-600 font-medium whitespace-nowrap">{formatDate(getRecordEffectiveCreateDate(record))}</td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-600 font-medium whitespace-nowrap">{formatDate(record.revisions && record.revisions.length > 0 ? (record.revisions[record.revisions.length - 1].reviseDate || record.date) : record.date)}</td>
                                                    <td className="px-2 py-3.5 text-sm font-bold text-blue-600 whitespace-nowrap">
                                                        <div className="flex flex-col gap-0.5 font-mono items-start">
                                                            {piList.length > 1 ? (
                                                                piList.map((pNum, idx) => (
                                                                    <div key={idx} className="whitespace-nowrap">
                                                                        {pNum}
                                                                    </div>
                                                                ))
                                                            ) : (
                                                                <div className="whitespace-nowrap">
                                                                    {record.piNumber || '—'}
                                                                </div>
                                                            )}
                                                            {record.revisions && record.revisions.length > 0 && (
                                                                <span className="text-[10px] text-amber-600 font-bold tracking-wider leading-tight">(REVISED)</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-2 py-3.5 text-sm font-semibold text-gray-700 whitespace-nowrap">
                                                        {ipList.length > 0 ? (
                                                            <div className="flex flex-col gap-1 items-start">
                                                                {ipList.map((ip, idx) => (
                                                                    <button
                                                                        key={idx}
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleOpenIpDetails(ip, record);
                                                                        }}
                                                                        className="inline-flex items-center justify-center px-2 py-0.5 text-[11px] font-bold text-blue-700 bg-blue-50/90 hover:bg-blue-600 hover:text-white border border-blue-200/90 hover:border-blue-600 rounded-md shadow-2xs transition-all active:scale-95 cursor-pointer font-mono select-none"
                                                                        title={`View IP Details (${ip})`}
                                                                    >
                                                                        {ip}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        ) : (
                                                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border bg-red-50 text-red-700 border-red-200">
                                                                IP MISSING
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-700 font-semibold whitespace-nowrap">{record.partyName}</td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-700 font-semibold whitespace-nowrap">{record.exporterName}</td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-600 font-medium max-w-[140px] truncate whitespace-nowrap" title={displayPort}>{displayPort}</td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-600">
                                                        {hasMultipleProducts ? (
                                                            <div className="flex flex-col gap-1">
                                                                {record.productsList.map((p, idx) => {
                                                                    const stdName = getStandardProductName(p.productName);
                                                                    return (
                                                                        <div key={idx} className="whitespace-nowrap font-medium text-gray-800 flex items-center gap-1.5" title={stdName}>
                                                                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"></span>
                                                                            <span>{stdName}</span>
                                                                        </div>
                                                                    );
                                                                })}
                                                                <div className="whitespace-nowrap font-extrabold text-blue-700 text-xs border-t border-gray-200/80 pt-0.5 mt-0.5">
                                                                    Total:
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div className="whitespace-nowrap max-w-[180px] truncate" title={displayProducts}>{displayProducts}</div>
                                                        )}
                                                    </td>
                                                    <td className="px-2 py-3.5 text-sm text-gray-600 font-bold whitespace-nowrap">
                                                        {hasMultipleProducts ? (
                                                            <div className="flex flex-col gap-1">
                                                                {record.productsList.map((p, idx) => {
                                                                    const itemQty = parseFloat(p.quantity) || 0;
                                                                    return (
                                                                        <div key={idx} className="whitespace-nowrap font-medium text-gray-700">
                                                                            {itemQty > 0 ? `${itemQty.toLocaleString('en-US')} kg` : '—'}
                                                                        </div>
                                                                    );
                                                                })}
                                                                <div className="whitespace-nowrap font-extrabold text-blue-700 text-xs border-t border-gray-200/80 pt-0.5 mt-0.5">
                                                                    {totalQty.toLocaleString('en-US')} kg
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <span>{totalQty.toLocaleString('en-US')} kg</span>
                                                        )}
                                                    </td>
                                                    <td className="px-2 py-3.5 text-sm text-blue-700 font-bold whitespace-nowrap">${parseFloat(record.grandTotal || 0).toLocaleString()}</td>
                                                    <td className="px-2 py-3.5 whitespace-nowrap">
                                                        <div className="flex flex-col items-start gap-1">
                                                            {isLcDone && (
                                                                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-blue-50 text-blue-700 border-blue-200">
                                                                    LC Done
                                                                </span>
                                                            )}
                                                            {ipList.length === 0 && (
                                                                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-red-50 text-red-700 border-red-200">
                                                                    IP MISSING
                                                                </span>
                                                            )}
                                                            {!isLcDone && ipList.length > 0 && (
                                                                <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border ${record.status === 'Active' ? 'bg-green-50 text-green-700 border-green-100' :
                                                                    record.status === 'Closed' ? 'bg-gray-100 text-gray-600 border border-gray-200' :
                                                                        'bg-amber-50 text-amber-600 border-amber-100'
                                                                    }`}>
                                                                    {record.status}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    {canShowEntryBy && (
                                                        <td className="px-2 py-3.5 whitespace-nowrap text-center">
                                                            <div className="flex flex-col items-center gap-0.5">
                                                                <span className="text-xs font-semibold text-gray-800">
                                                                    {entryInfo.creator}
                                                                </span>
                                                                {entryInfo.reviser && (
                                                                    <span className="text-[10px] text-purple-600 font-semibold" title="Revised By">
                                                                        ⟳ {entryInfo.reviser}
                                                                    </span>
                                                                )}
                                                                {entryInfo.editor && (
                                                                    <span className="text-[10px] text-amber-600 font-semibold" title="Edited By">
                                                                        ✎ {entryInfo.editor}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                    )}
                                                    <td className="px-2 py-3.5 whitespace-nowrap">
                                                        <div className="flex items-center justify-center gap-1.5">
                                                            <button
                                                                onClick={() => handleViewRecord(record)}
                                                                className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all active:scale-90"
                                                                title="View History"
                                                            >
                                                                <EyeIcon className="w-5 h-5" />
                                                            </button>
                                                            <button
                                                                onClick={() => setExportModalState({ isOpen: true, record })}
                                                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all active:scale-90"
                                                                title="Export Options (PDF / DOCX)"
                                                            >
                                                                <PDFIcon className="w-5 h-5" />
                                                            </button>
                                                            {canEdit && (
                                                                <button
                                                                    onClick={() => handleEdit(record)}
                                                                    className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all active:scale-90"
                                                                    title="Edit Original PI"
                                                                    data-action="Edit Original PI"
                                                                    aria-label="Edit Original PI"
                                                                >
                                                                    <EditIcon className="w-5 h-5" />
                                                                </button>
                                                            )}
                                                            {canDelete && (
                                                                <button
                                                                    onClick={() => handleDelete(record._id)}
                                                                    className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all active:scale-90"
                                                                    title="Delete Record"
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
                                            <td colSpan={13 + (canShowEntryBy ? 1 : 0)} className="px-2 py-12 text-center text-gray-400 font-bold">No PI records found.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Mobile Card View */}
                    <div className="block md:hidden space-y-4 px-2 pb-4">
                        {isLoading ? (
                            Array(3).fill(0).map((_, i) => (
                                <div key={i} className="bg-white p-6 rounded-2xl border border-gray-100 animate-pulse space-y-4">
                                    <div className="h-4 bg-gray-100 rounded w-1/3"></div>
                                    <div className="h-4 bg-gray-100 rounded w-full"></div>
                                    <div className="h-4 bg-gray-100 rounded w-2/3"></div>
                                </div>
                            ))
                        ) : sortedRecords.length > 0 ? (
                            paginatedRecords.map((record, index) => {
                                const sl = (currentPage - 1) * pageSize + index + 1;
                                const isExpanded = expandedCardId === record._id;
                                const isLcDone = checkIsLcDone(record);
                                return (
                                    <PiMobileCard
                                        key={record._id}
                                        record={record}
                                        sl={sl}
                                        isExpanded={isExpanded}
                                        onToggleExpand={handleToggleCardExpand}
                                        onView={handleViewRecord}
                                        onExportOptions={(rec) => setExportModalState({ isOpen: true, record: rec })}
                                        onEdit={handleEditRecord}
                                        onDelete={handleDeleteRecord}
                                        onOpenIpDetails={handleOpenIpDetails}
                                        canEdit={canEdit}
                                        canDelete={canDelete}
                                        canShowEntryBy={canShowEntryBy}
                                        isLcDone={isLcDone}
                                        getStandardProductName={getStandardProductName}
                                        getRecordEffectiveCreateDate={getRecordEffectiveCreateDate}
                                        getPiEntryDetails={getPiEntryDetails}
                                    />
                                );
                            })
                        ) : (
                            <div className="p-12 text-center bg-gray-50 rounded-3xl border-2 border-dashed border-gray-200">
                                <p className="text-gray-400 font-bold uppercase tracking-widest text-xs">No PI records found</p>
                            </div>
                        )}
                    </div>

                    {/* Pagination Footer */}
                    <PaginationBar
                        currentPage={currentPage}
                        pageSize={pageSize}
                        totalItems={sortedRecords.length}
                        totalUnfiltered={records.length}
                        onPageChange={setCurrentPage}
                        onPageSizeChange={(newSize) => {
                            setPageSize(newSize);
                            setCurrentPage(1);
                            try {
                                localStorage.setItem('pi_page_size', String(newSize));
                            } catch (_) {}
                        }}
                        itemName="invoices"
                    />
                </div>
            )}

            {/* Premium Toast Notification */}
            {toast && (
                <div
                    className="fixed top-8 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 px-6 py-4 rounded-2xl shadow-2xl animate-in slide-in-from-top-10 duration-300 min-w-[300px] max-w-[90vw]"
                    style={{
                        background: toast.type === 'success' ? '#f0fdf4' : '#fef2f2',
                        border: `1px solid ${toast.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
                        boxShadow: '0 25px 30px -5px rgb(0 0 0 / 0.15), 0 10px 15px -6px rgb(0 0 0 / 0.15)'
                    }}
                >
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${toast.type === 'success' ? 'bg-emerald-100 text-emerald-600' : 'bg-red-100 text-red-600'}`}>
                        <span className="text-xl">{toast.type === 'success' ? '✅' : '❌'}</span>
                    </div>
                    <div className="flex-1">
                        <p className="font-bold text-gray-900 text-sm m-0" style={{ lineHeight: 1.2 }}>{toast.type === 'success' ? 'Success' : 'Error'}</p>
                        <p className="text-gray-600 text-[13px] mt-1 m-0" style={{
                            color: toast.type === 'success' ? '#166534' : '#991b1b'
                        }}>{toast.message}</p>
                    </div>
                    <button
                        onClick={() => setToast(null)}
                        className="p-1 rounded-lg hover:bg-black/5 transition-colors shrink-0"
                    >
                        <XIcon className="w-4 h-4 text-gray-400" />
                    </button>
                </div>
            )}

            {/* History Explorer Modal */}
            {viewHistoryRecord && (
                <PiHistoryExplorerModal
                    viewHistoryRecord={viewHistoryRecord}
                    onClose={() => setViewHistoryRecord(null)}
                    lcRecords={lcRecords}
                    ipRecords={ipRecords}
                    exporters={exporters}
                    importers={importers}
                    products={products}
                    canManage={canManage}
                    canDeleteRevision={canDeleteRevision}
                    handleEdit={handleEdit}
                    handleSelectPiForTenPercent={handleSelectPiForTenPercent}
                    setShowReviseForm={setShowReviseForm}
                    setShowTenPercentForm={setShowTenPercentForm}
                    setShowForm={setShowForm}
                    setReviseFormData={setReviseFormData}
                    setSelectedRevisePiId={setSelectedRevisePiId}
                    setEditingRevisionOriginalNo={setEditingRevisionOriginalNo}
                    setReviseSearchQuery={setReviseSearchQuery}
                    setReviseIpSearch={setReviseIpSearch}
                    setActiveDropdown={setActiveDropdown}
                    setHighlightedIndex={setHighlightedIndex}
                    recalcReviseProducts={recalcReviseProducts}
                    handleDeleteRevision={handleDeleteRevision}
                    handleDeleteTenPercentRecord={handleDeleteTenPercentRecord}
                    handleOpenIpDetails={handleOpenIpDetails}
                    getHistoryTimeline={getHistoryTimeline}
                    getPiProductsList={getPiProductsList}
                />
            )}

            {/* IP Details Card Modal */}
            {selectedIpForDetails && (
                <IPDetailsModal
                    ipRecord={selectedIpForDetails}
                    lcRecords={lcRecords}
                    ipRecords={ipRecords}
                    allStockRecords={allStockRecords}
                    allSalesRecords={allSalesRecords}
                    piRecords={records}
                    employeesMap={employeesMap}
                    employeesFullNameMap={employeesFullNameMap}
                    currentPi={selectedIpForDetails?.currentPi || null}
                    currentUser={currentUser}
                    onClose={() => setSelectedIpForDetails(null)}
                />
            )}

            {/* Empty Fields Alert Modal */}
            {emptyFieldsModal.isOpen && createPortal(
                <div
                    className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-black/60 animate-in fade-in duration-200"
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

            {exportModalState.isOpen && exportModalState.record && (
                <DocumentExportModal
                    isOpen={exportModalState.isOpen}
                    onClose={() => setExportModalState({ isOpen: false, record: null })}
                    title={`Proforma Invoice (${exportModalState.record.piNumber || ''})`}
                    subtitle="Select your preferred format to print or export PI documents"
                    badgeText="EXPORT OPTIONS"
                    pdfTitle="PI PDF"
                    pdfBadge="Print / Preview"
                    pdfDescription="Open printable PI PDF in a new tab"
                    docxTitle="Application DOCX"
                    docxBadge=".docx File"
                    docxDescription="Download editable Bank Application letter in Word format"
                    bothTitle="PI PDF + Application DOCX"
                    bothBadge="DUAL"
                    bothDescription="Open PI PDF in new tab and download Application DOCX"
                    onExportPdf={() => handlePdfRecord(exportModalState.record)}
                    onExportDocx={() => handleDownloadBankAppDocx(exportModalState.record)}
                    onExportBoth={() => {
                        handlePdfRecord(exportModalState.record);
                        setTimeout(() => {
                            handleDownloadBankAppDocx(exportModalState.record);
                        }, 300);
                    }}
                />
            )}
        </div>
    );
}

export default PI;
