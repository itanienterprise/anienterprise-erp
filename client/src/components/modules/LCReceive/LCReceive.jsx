import React, { useState, useMemo, useRef, useEffect, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import axios from '../../../utils/api';
import { queryClient } from '../../../utils/queryClient';
import {
    SearchIcon, FunnelIcon, XIcon, BarChartIcon, EditIcon, TrashIcon, BoxIcon, ChevronDownIcon, ChevronUpIcon, PlusIcon, EyeIcon, CheckIcon
} from '../../Icons';
import { formatDate, API_BASE_URL } from '../../../utils/helpers';
import { hasPermission } from '../../../utils/permissionHelper';
import { encryptData, decryptData } from '../../../utils/encryption';
import { formatFirstName } from '../IPManagement/IPManagement';
import CustomDatePicker from '../../shared/CustomDatePicker';
import { generateLCReceiveReportExcel } from '../../../utils/excelGenerator';
import ReportFormatModal from '../../shared/ReportFormatModal';
import PaginationBar from '../../shared/PaginationBar';
import { getSocket } from '../../../utils/socket';
import { watchAndScrollToHighlight, computePageForMatch } from '../../../utils/notifNavigation';
import './LCReceive.css';

const formatRequestedBy = (requestedBy, requestedByUsername, employeesMap = {}) => {
    const rawReq = (requestedBy || '').trim();
    const username = (requestedByUsername || '').trim();
    const empName = employeesMap[username] || employeesMap[rawReq] || '';

    let name = rawReq;
    if (empName) {
        name = empName;
    }

    if (!name && !username) return '-';
    if (name && username && name !== username && !name.toLowerCase().includes(username.toLowerCase())) {
        return `${name} (${username})`;
    }
    return name || username || '-';
};

const normalizeLcKey = (val) => String(val || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
const isSameLc = (a, b) => {
    const na = normalizeLcKey(a);
    const nb = normalizeLcKey(b);
    return Boolean(na && nb && na === nb);
};

export const getLCReceiveGroupKey = (item) => {
    if (!item) return '';
    const date = (item.date || '').split('T')[0];
    const lc = (item.lcNo || '').trim();
    const wh = (item.warehouse || item.whName || '').trim();
    const port = (item.port || '').trim();
    const imp = (item.importer || '').trim();
    const exp = (item.exporter || '').trim();
    const boe = (item.billOfEntry || '').trim();
    const indCnF = (item.indianCnF || '').trim();
    const bdCnF = (item.bdCnF || '').trim();
    return `${date}__${lc}__${wh}__${port}__${imp}__${exp}__${boe}__${indCnF}__${bdCnF}`;
};

const getCogCostingDetails = (matchedCog) => {
    if (!matchedCog) return { price: '', qty: '' };
    const billSum = matchedCog.totalBill !== undefined ? matchedCog.totalBill : ((parseFloat(matchedCog.amount) || 0) + (parseFloat(matchedCog.indTruckFare) || 0) + (parseFloat(matchedCog.slofCf) || 0));
    const rebatePct = matchedCog.rebate !== undefined ? matchedCog.rebate : (matchedCog.redate !== undefined ? matchedCog.redate : '2.9');
    const rebateVal = matchedCog.rebateAmount !== undefined ? matchedCog.rebateAmount : (matchedCog.redateAmount !== undefined ? matchedCog.redateAmount : ((billSum * (parseFloat(rebatePct) || 0)) / 100));
    const netBillVal = matchedCog.netBill !== undefined ? matchedCog.netBill : (billSum - rebateVal);
    const qtyVal = parseFloat(matchedCog.quantity) || 0;
    const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
    const dollarRateVal = parseFloat(matchedCog.rsToDollar) || 0;
    const rateKgUsdVal = dollarRateVal ? (rateKgVal / dollarRateVal) : 0;
    const bdtRateVal = parseFloat(matchedCog.dollarRateBdt) || 0;
    const rateKgBdtVal = rateKgUsdVal * bdtRateVal;
    const cfExpVal = parseFloat(matchedCog.cfOtherExpense !== undefined ? matchedCog.cfOtherExpense : '9') || 0;
    const costingKgVal = rateKgBdtVal + cfExpVal;

    const finalPrice = matchedCog.costingKg || costingKgVal || 0;
    return {
        price: Number(finalPrice).toFixed(2),
        qty: qtyVal
    };
};

const ViewDetailsModal = ({ data, costOfGoods = [], employeesMap = {}, onClose }) => {
    if (!data) return null;

    const statusText = (data.status || data.entries?.[0]?.status || '').toLowerCase();
    const isAcceptedOrInStock = statusText.includes('stock') || statusText.includes('accept');

    const requestedUser = data.requestedBy || data.entries?.[0]?.requestedBy;
    const requestedUsername = data.requestedByUsername || data.entries?.[0]?.requestedByUsername;

    const approvedUser = data.approvedBy || data.acceptedBy || data.entries?.[0]?.approvedBy || data.entries?.[0]?.acceptedBy || (isAcceptedOrInStock ? 'Administrator' : '');
    const approvedUsername = data.approvedByUsername || data.acceptedByUsername || data.entries?.[0]?.approvedByUsername || data.entries?.[0]?.acceptedByUsername || (isAcceptedOrInStock ? 'admin' : '');

    const uniqueEntriesMap = data.entries.reduce((acc, item) => {
        const key = `${item.productName}-${item.brand}-${item.truckNo}-${item.unit}-${item.invoiceNo || ''}`;
        if (!acc[key]) {
            const itemLc = item.lcNo || data.lcNo || '';
            const itemCogId = String(item.matchedCogId || '').trim();
            const itemInv = String(item.invoiceNo || '').trim().toLowerCase();
            const matchedCog = (itemCogId && (costOfGoods || []).find(cog =>
                String(cog._id) === itemCogId && (!itemLc || !cog.lcNo || isSameLc(cog.lcNo, itemLc))
            )) || (itemInv && itemLc ? (costOfGoods || []).find(cog => {
                const lcMatch = isSameLc(cog.lcNo, itemLc);
                const invoiceMatch = String(cog.invoiceNo || '').trim().toLowerCase() === itemInv;
                const productMatch = !item.productName || !cog.product || String(cog.product).trim().toLowerCase() === String(item.productName).trim().toLowerCase();
                const brandMatch = !item.brand || !cog.brand || String(cog.brand).trim().toLowerCase() === String(item.brand).trim().toLowerCase();
                return lcMatch && invoiceMatch && productMatch && brandMatch;
            }) : null) || (itemInv && itemLc ? (costOfGoods || []).find(cog => {
                const lcMatch = isSameLc(cog.lcNo, itemLc);
                const invoiceMatch = String(cog.invoiceNo || '').trim().toLowerCase() === itemInv;
                return lcMatch && invoiceMatch;
            }) : null);
            const invQty = item.invoiceQty !== undefined && item.invoiceQty !== null && item.invoiceQty !== '' ? (parseFloat(item.invoiceQty) || 0) : (matchedCog ? (parseFloat(matchedCog.quantity) || 0) : 0);
            const costing = matchedCog ? getCogCostingDetails(matchedCog) : null;
            const currentPrice = costing?.price ? parseFloat(costing.price) : (parseFloat(item.purchasedPrice) || 0);
            acc[key] = { ...item, quantity: 0, sweepedQuantity: 0, inHouseQuantity: 0, packet: 0, invoiceQty: invQty, purchasedPrice: currentPrice };
        }
        const arrQty = parseFloat(item.quantity) || 0;
        const swpQty = parseFloat(item.sweepedQuantity) || 0;
        acc[key].quantity += arrQty;
        acc[key].sweepedQuantity += swpQty;
        acc[key].inHouseQuantity += (arrQty - swpQty);
        acc[key].packet += (parseFloat(item.packet) || 0);
        return acc;
    }, {});
    const uniqueEntries = Object.values(uniqueEntriesMap).sort((a, b) => {
        const pComp = (a.productName || '').localeCompare(b.productName || '');
        if (pComp !== 0) return pComp;
        return (a.truckNo || '').localeCompare(b.truckNo || '');
    });

    const uniqueInvoicesMap = {};
    uniqueEntries.forEach(item => {
        if (item.invoiceNo) {
            const invKey = `${item.invoiceNo}__${item.productName || ''}__${item.brand || ''}`;
            uniqueInvoicesMap[invKey] = item.invoiceQty || 0;
        }
    });
    const totalInvoiceQty = Object.values(uniqueInvoicesMap).reduce((s, q) => s + q, 0);

    const truckNumbers = Array.from(new Set(
        data.entries
            .map(e => e.truckNo)
            .filter(t => t && t !== '0' && t !== 0)
    )).join(', ');

    return createPortal(
        <div className="fixed inset-0 z-[5000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in" onClick={onClose}>
            <div className="relative bg-white border border-gray-100 rounded-2xl shadow-2xl w-full max-w-6xl overflow-hidden animate-in zoom-in duration-300 flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex-shrink-0">
                    <div>
                        <h3 className="text-lg font-bold text-gray-900">LC Receive Details</h3>
                        <p className="text-xs text-gray-500 font-medium">Grouped Record • {formatDate(data.date)}</p>
                    </div>
                    <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-white transition-all">
                        <XIcon className="w-5 h-5" />
                    </button>
                </div>

                <div className="overflow-y-auto flex-1 p-6 space-y-6">
                    {/* ── MOBILE: key details list (vertical key:value) ── */}
                    <div className="grid grid-cols-[100px_8px_1fr] gap-y-2.5 p-4 bg-gray-50/80 rounded-xl border border-gray-100 text-xs items-baseline md:hidden">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">LC No</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-bold text-gray-900">{data.lcNo || 'N/A'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Port</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-bold text-blue-600">{data.port || 'N/A'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Importer</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-semibold text-gray-700">{data.importer || 'N/A'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Exporter</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-semibold text-gray-700">{data.exporter || 'N/A'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">IND C&F</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-semibold text-gray-700">{data.indianCnF || '-'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">IND C&F Value</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-bold text-gray-900">{!isNaN(parseFloat(data.indCnFCost)) ? `৳${parseFloat(data.indCnFCost).toLocaleString('en-IN')}` : '-'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BD C&F</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-semibold text-gray-700">{data.bdCnF || '-'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BD C&F Value</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-bold text-gray-900">{!isNaN(parseFloat(data.bdCnFCost)) ? `৳${parseFloat(data.bdCnFCost).toLocaleString('en-IN')}` : '-'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Invoice No</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <div className="font-semibold text-gray-700 flex flex-col gap-1">
                            {(() => {
                                const invoiceNos = [...new Set((data.entries ? data.entries.map(e => e.invoiceNo) : [data.invoiceNo]).filter(Boolean))];
                                return invoiceNos.length > 0
                                    ? invoiceNos.map((inv, idx) => (
                                        <div key={idx} className="leading-tight break-words">{inv}</div>
                                    ))
                                    : <span>—</span>;
                            })()}
                        </div>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Bill Of Entry</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-semibold text-gray-700">{data.billOfEntry || '-'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Total Trucks</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-bold text-amber-600">{data.totalLcTruck}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Truck Number</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="font-bold text-blue-600">{truckNumbers || '—'}</span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Status</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-blue-50 text-blue-700 rounded-md border border-blue-100 text-[11px] font-bold uppercase tracking-wider w-fit">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                            {data.entries[0]?.status || data.status || 'In Stock'}
                        </span>

                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Warehouse</span>
                        <span className="text-gray-400 font-bold">:</span>
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-gray-50 text-gray-700 rounded-md border border-gray-100 text-[11px] font-bold uppercase tracking-wider w-fit">
                            <span className="w-1.5 h-1.5 rounded-full bg-gray-400"></span>
                            {data.entries[0]?.warehouse || data.warehouse || 'N/A'}
                        </span>

                        {(requestedUser || requestedUsername) && (
                            <>
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Requested By</span>
                                <span className="text-gray-400 font-bold">:</span>
                                <span className="font-semibold text-gray-700 text-[13px]">{formatRequestedBy(requestedUser, requestedUsername, employeesMap)}</span>
                            </>
                        )}
                        {(approvedUser || approvedUsername) && (
                            <>
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Accepted By</span>
                                <span className="text-gray-400 font-bold">:</span>
                                <span className="font-semibold text-emerald-600 text-[13px]">{formatRequestedBy(approvedUser, approvedUsername, employeesMap)}</span>
                            </>
                        )}
                        {data.entries[0]?.rejectedBy && (
                            <>
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Rejected By</span>
                                <span className="text-gray-400 font-bold">:</span>
                                <span className="font-semibold text-red-500 text-[13px]">{data.entries[0].rejectedBy}</span>
                            </>
                        )}
                    </div>

                    {/* ── DESKTOP: card grid ── */}
                    <div className="hidden md:grid md:grid-cols-3 gap-3">
                        {[
                            { label: 'LC No', value: data.lcNo || 'N/A', bold: true, color: 'text-gray-900' },
                            { label: 'Port', value: data.port || 'N/A', bold: true, color: 'text-blue-600' },
                            { label: 'Importer', value: data.importer || 'N/A', color: 'text-gray-700' },
                            { label: 'Exporter', value: data.exporter || 'N/A', color: 'text-gray-700' },
                            { label: 'IND C&F', value: data.indianCnF || '-', color: 'text-gray-700' },
                            { label: 'IND C&F Value', value: !isNaN(parseFloat(data.indCnFCost)) ? `৳${parseFloat(data.indCnFCost).toLocaleString('en-IN')}` : '-', bold: true, color: 'text-gray-900' },
                            { label: 'BD C&F', value: data.bdCnF || '-', color: 'text-gray-700' },
                            { label: 'BD C&F Value', value: !isNaN(parseFloat(data.bdCnFCost)) ? `৳${parseFloat(data.bdCnFCost).toLocaleString('en-IN')}` : '-', bold: true, color: 'text-gray-900' },
                            {
                                label: 'Invoice No',
                                value: (() => {
                                    const invoiceNos = [...new Set((data.entries ? data.entries.map(e => e.invoiceNo) : [data.invoiceNo]).filter(Boolean))];
                                    return invoiceNos.length > 0 ? (
                                        <div className="flex flex-col gap-0.5">
                                            {invoiceNos.map((inv, idx) => (
                                                <div key={idx} className="leading-tight">{inv}</div>
                                            ))}
                                        </div>
                                    ) : '—';
                                })(),
                                color: 'text-gray-700'
                            },
                            { label: 'Bill Of Entry', value: data.billOfEntry || '-', color: 'text-gray-700' },
                            { label: 'Total Trucks', value: data.totalLcTruck, bold: true, color: 'text-amber-600' },
                            { label: 'Truck Number', value: truckNumbers || '—', bold: true, color: 'text-blue-600' },
                            { label: 'Status', value: data.entries[0]?.status || data.status || 'In Stock', isBadge: true, badgeBg: 'bg-blue-50 text-blue-700 border-blue-100', dotBg: 'bg-blue-500' },
                            { label: 'Warehouse', value: data.entries[0]?.warehouse || data.warehouse || 'N/A', isBadge: true, badgeBg: 'bg-gray-100 text-gray-700 border-gray-200', dotBg: 'bg-gray-400' },
                            ...((requestedUser || requestedUsername) ? [{ label: 'Requested By', value: formatRequestedBy(requestedUser, requestedUsername, employeesMap), color: 'text-gray-700' }] : []),
                            ...((approvedUser || approvedUsername) ? [{ label: 'Accepted By', value: formatRequestedBy(approvedUser, approvedUsername, employeesMap), color: 'text-emerald-600' }] : []),
                            ...(data.entries[0]?.rejectedBy ? [{ label: 'Rejected By', value: data.entries[0].rejectedBy, color: 'text-red-500' }] : []),
                        ].map(({ label, value, bold, color, isBadge, badgeBg, dotBg }, i) => (
                            <div key={i} className="bg-gray-50/80 rounded-xl px-4 py-3 border border-gray-100 flex flex-col justify-center">
                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">{label}</p>
                                {isBadge ? (
                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-bold uppercase tracking-wider w-fit ${badgeBg}`}>
                                        <span className={`w-1.5 h-1.5 rounded-full ${dotBg}`}></span>
                                        {value}
                                    </span>
                                ) : (
                                    <p className={`text-[13px] ${bold ? 'font-bold' : 'font-semibold'} ${color || 'text-gray-800'} break-words`} title={value}>{value}</p>
                                )}
                            </div>
                        ))}
                    </div>

                    {/* Product Table */}
                    <div className="space-y-3 pt-4 border-t border-gray-50">
                        <h4 className="text-xs font-black text-gray-400 uppercase tracking-widest flex items-center gap-2">
                            <BoxIcon className="w-3.5 h-3.5" />
                            Product Summary
                        </h4>

                        {/* Desktop table — hidden on mobile */}
                        <div className="hidden sm:block bg-gray-50 rounded-xl border border-gray-100 overflow-hidden">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-gray-100/50">
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter">Product</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter">Invoice No</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter">Brand</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-center">Truck</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-right">Invoice Qty</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-right">Cost/kg</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-center">Bag</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-right">Arrival Qty</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-right text-red-500">Short</th>
                                        <th className="px-4 py-3 text-[11px] font-black text-gray-500 uppercase tracking-tighter text-right text-blue-600">In Qty</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {(() => {
                                        // Build rowspan rows: product span + truck span within each product group
                                        const rows = [];
                                        let i = 0;
                                        while (i < uniqueEntries.length) {
                                            const product = uniqueEntries[i].productName;
                                            // Count how many consecutive rows share this product
                                            let productSpan = 1;
                                            while (i + productSpan < uniqueEntries.length && uniqueEntries[i + productSpan].productName === product) productSpan++;

                                            // Within the product group, sub-group by truckNo
                                            let j = 0;
                                            while (j < productSpan) {
                                                const truck = uniqueEntries[i + j].truckNo;
                                                let truckSpan = 1;
                                                while (j + truckSpan < productSpan && uniqueEntries[i + j + truckSpan].truckNo === truck) truckSpan++;
                                                for (let k = 0; k < truckSpan; k++) {
                                                    rows.push({
                                                        item: uniqueEntries[i + j + k],
                                                        isProductFirst: j === 0 && k === 0,
                                                        productSpan,
                                                        isTruckFirst: k === 0,
                                                        truckSpan,
                                                    });
                                                }
                                                j += truckSpan;
                                            }
                                            i += productSpan;
                                        }
                                        return rows.map(({ item, isProductFirst, productSpan, isTruckFirst, truckSpan }, idx) => (
                                            <tr key={idx} className="hover:bg-white transition-colors">
                                                {isProductFirst && (
                                                    <td rowSpan={productSpan} className="px-4 py-3 text-sm font-bold text-gray-800 align-middle border-r border-gray-100">
                                                        {item.productName}
                                                    </td>
                                                )}
                                                <td className="px-4 py-3 text-sm text-gray-700 font-semibold">{item.invoiceNo || '-'}</td>
                                                <td className="px-4 py-3 text-sm text-purple-700 font-semibold">{item.brand || '-'}</td>
                                                {isTruckFirst && (
                                                    <td rowSpan={truckSpan} className="px-4 py-3 text-sm text-gray-600 text-center font-medium align-middle border-l border-gray-100">
                                                        {item.truckNo}
                                                    </td>
                                                )}
                                                <td className="px-4 py-3 text-sm text-gray-700 text-right font-bold">
                                                    {item.invoiceQty ? `${Math.round(item.invoiceQty).toLocaleString('en-US')} ${item.unit || 'kg'}` : '-'}
                                                </td>
                                                <td className="px-4 py-3 text-sm text-gray-900 text-right font-bold">
                                                    ৳{(parseFloat(item.purchasedPrice) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-4 py-3 text-sm text-gray-800 text-center font-bold">{Math.round(item.packet).toLocaleString('en-US')}</td>
                                                <td className="px-4 py-3 text-sm text-gray-900 text-right font-bold">{Math.round(item.quantity).toLocaleString('en-US')} kg</td>
                                                <td className="px-4 py-3 text-sm text-red-500 text-right font-bold">{Math.round(item.sweepedQuantity).toLocaleString('en-US')} kg</td>
                                                <td className="px-4 py-3 text-sm text-blue-600 text-right font-black">{Math.round(item.inHouseQuantity).toLocaleString('en-US')} kg</td>
                                            </tr>
                                        ));
                                    })()}
                                </tbody>
                                <tfoot>
                                    <tr className="bg-white/80 border-t border-gray-200">
                                        <td colSpan="4" className="px-4 py-3 text-xs font-black text-gray-400 uppercase text-right">Grand Totals</td>
                                        <td className="px-4 py-3 text-sm text-gray-900 text-right font-black">
                                            {Math.round(totalInvoiceQty).toLocaleString('en-US')} kg
                                        </td>
                                        <td className="px-4 py-3 text-sm text-gray-900 text-right font-black"></td>
                                        <td className="px-4 py-3 text-sm text-gray-900 text-center font-black">{Math.round(data.entries.reduce((sum, e) => sum + (parseFloat(e.packet) || 0), 0)).toLocaleString('en-US')}</td>
                                        <td className="px-4 py-3 text-sm text-gray-900 text-right font-black">{Math.round(data.totalQuantity).toLocaleString('en-US')} kg</td>
                                        <td className="px-4 py-3 text-sm text-red-600 text-right font-black">{Math.round(data.entries.reduce((sum, e) => sum + (parseFloat(e.sweepedQuantity) || 0), 0)).toLocaleString('en-US')} kg</td>
                                        <td className="px-4 py-3 text-sm text-blue-700 text-right font-black">{Math.round(data.entries.reduce((sum, e) => sum + ((parseFloat(e.quantity) || 0) - (parseFloat(e.sweepedQuantity) || 0)), 0)).toLocaleString('en-US')} kg</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>

                        {/* Mobile card layout — hidden on desktop */}
                        <div className="block sm:hidden space-y-3">
                            {(() => {
                                // Group by product, then sub-group by truckNo within each product
                                const groups = [];
                                let i = 0;
                                while (i < uniqueEntries.length) {
                                    const product = uniqueEntries[i].productName;
                                    const truckGroups = [];
                                    while (i < uniqueEntries.length && uniqueEntries[i].productName === product) {
                                        const truck = uniqueEntries[i].truckNo;
                                        const brands = [];
                                        while (i < uniqueEntries.length && uniqueEntries[i].productName === product && uniqueEntries[i].truckNo === truck) {
                                            brands.push(uniqueEntries[i]);
                                            i++;
                                        }
                                        truckGroups.push({ truck, brands });
                                    }
                                    groups.push({ product, truckGroups });
                                }
                                const multipleTrucks = (group) => group.truckGroups.length > 1;
                                return groups.map((group, gIdx) => (
                                    <div key={gIdx} className="bg-gray-50 rounded-xl border border-gray-100 overflow-hidden">
                                        {/* Product name header */}
                                        <div className="px-3 py-2 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between">
                                            <p className="text-xs font-black text-gray-800">{group.product}</p>
                                            {/* Show single truck badge in header if only one truck */}
                                            {!multipleTrucks(group) && group.truckGroups[0]?.truck && (
                                                <span className="text-[10px] font-bold text-gray-500 bg-gray-200 rounded-md px-2 py-0.5">Truck {group.truckGroups[0].truck}</span>
                                            )}
                                        </div>
                                        {/* Truck sub-groups */}
                                        <div className="divide-y divide-gray-200">
                                            {group.truckGroups.map((tg, tIdx) => (
                                                <div key={tIdx}>
                                                    {/* Sub-truck header only if multiple trucks */}
                                                    {multipleTrucks(group) && tg.truck && (
                                                        <div className="px-3 py-1.5 bg-gray-50 border-b border-gray-100 flex items-center gap-2">
                                                            <span className="text-[10px] font-bold text-gray-500 bg-gray-200 rounded-md px-2 py-0.5">Truck {tg.truck}</span>
                                                        </div>
                                                    )}
                                                    {/* Brand rows */}
                                                    <div className="divide-y divide-gray-100">
                                                        {tg.brands.map((item, idx) => (
                                                            <div key={idx} className="p-3 space-y-2">
                                                                {item.invoiceNo && <p className="text-[11px] text-gray-500 font-semibold mb-0.5">Invoice: {item.invoiceNo}</p>}
                                                                {item.brand && <p className="text-xs text-purple-700 font-semibold">{item.brand}</p>}
                                                                <div className="grid grid-cols-[100px_8px_1fr] gap-y-2 pt-1.5 border-t border-gray-100 text-xs items-baseline text-left">
                                                                    {item.invoiceQty > 0 && (
                                                                        <>
                                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Invoice Qty</span>
                                                                            <span className="text-gray-400 font-bold">:</span>
                                                                            <span className="font-bold text-purple-700">{Math.round(item.invoiceQty).toLocaleString('en-US')} {item.unit || 'kg'}</span>
                                                                        </>
                                                                    )}

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Cost/kg</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-bold text-gray-850">৳{(parseFloat(item.purchasedPrice) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Bag</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-bold text-gray-800">{Math.round(item.packet).toLocaleString('en-US')}</span>

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Arrival</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-bold text-gray-800">{Math.round(item.quantity).toLocaleString('en-US')} kg</span>

                                                                    <span className="text-[10px] font-bold text-red-400 uppercase tracking-wider">Short</span>
                                                                    <span className="text-red-300 font-bold">:</span>
                                                                    <span className="font-bold text-red-500">{Math.round(item.sweepedQuantity).toLocaleString('en-US')} kg</span>

                                                                    <span className="text-[10px] font-bold text-blue-500 uppercase tracking-wider">In Qty</span>
                                                                    <span className="text-blue-300 font-bold">:</span>
                                                                    <span className="font-black text-blue-600">{Math.round(item.inHouseQuantity).toLocaleString('en-US')} kg</span>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ));
                            })()}
                            {/* Mobile Grand Totals */}
                            <div className="bg-white rounded-xl border border-gray-200 p-3">
                                <p className="text-[9px] font-black text-gray-400 uppercase tracking-wider mb-2">Grand Totals</p>
                                <div className="grid grid-cols-[100px_8px_1fr] gap-y-2 text-xs items-baseline text-left">
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Bag</span>
                                    <span className="text-gray-400 font-bold">:</span>
                                    <span className="font-bold text-gray-900">{Math.round(data.entries.reduce((sum, e) => sum + (parseFloat(e.packet) || 0), 0)).toLocaleString('en-US')}</span>

                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Arrival</span>
                                    <span className="text-gray-400 font-bold">:</span>
                                    <span className="font-bold text-gray-900">{Math.round(data.totalQuantity).toLocaleString('en-US')} kg</span>

                                    <span className="text-[10px] font-bold text-red-400 uppercase tracking-wider">Short</span>
                                    <span className="text-red-300 font-bold">:</span>
                                    <span className="font-bold text-red-600">{Math.round(data.entries.reduce((sum, e) => sum + (parseFloat(e.sweepedQuantity) || 0), 0)).toLocaleString('en-US')} kg</span>

                                    <span className="text-[10px] font-bold text-blue-500 uppercase tracking-wider">In Qty</span>
                                    <span className="text-blue-300 font-bold">:</span>
                                    <span className="font-black text-blue-700">{Math.round(data.entries.reduce((sum, e) => sum + ((parseFloat(e.quantity) || 0) - (parseFloat(e.sweepedQuantity) || 0)), 0)).toLocaleString('en-US')} kg</span>
                                </div>
                            </div>
                        </div>
                    </div>


                </div>

                <div className="p-4 border-t border-gray-50 bg-gray-50/30 flex justify-end flex-shrink-0">
                    <button
                        onClick={onClose}
                        className="px-6 py-2 bg-gray-900 text-white text-sm font-bold rounded-xl shadow-lg hover:bg-black transition-all active:scale-95"
                    >
                        Done
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

function LCReceive({
    currentUser,
    stockRecords,
    setAllStockRecords,
    fetchStockRecords,
    importers,
    exporters = [],
    ports,
    products,
    brands,
    isSelectionMode,
    setIsSelectionMode,
    selectedItems,
    setSelectedItems,
    startLongPress,
    endLongPress,
    isLongPressTriggered,
    toggleSelection,
    onDelete,
    setShowLcReport,
    lcSearchQuery,
    setLcSearchQuery,
    lcFilters,
    setLcFilters,
    stockFormData,
    setStockFormData,
    showStockForm,
    setShowStockForm,
    editingId,
    setEditingId,
    isSubmitting,
    setIsSubmitting,
    submitStatus,
    setSubmitStatus,
    lcReceiveRecords,
    lcReceiveSummary,
    fetchProducts,
    salesRecords = [],
    addNotification,
    refreshPendingIndicators,
    highlightId, isRequestedNotif
}) {
    
    const isPurchaseReceiveItem = (item) => {
        if (!item) return false;
        if (item.purchaseReceiveId) return true;
        if (item.requestedBy === 'PurchaseReceive' || item.requestedByUsername === 'PurchaseReceive') return true;
        if (item.isPurchase) return true;
        const lc = (item.lcNo || '').trim().toUpperCase();
        if (lc.startsWith('PUR-') || lc === 'PURCHASE') return true;
        return false;
    };

    const isAccountManager = (currentUser?.role || '').toLowerCase() === 'accounts manager' || (currentUser?.role || '').toLowerCase() === 'account manager';
    const [cnfs, setCnfs] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [showReportFormatModal, setShowReportFormatModal] = useState(false);
    const [activeDropdown, setActiveDropdown] = useState(null);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);
    const [isRequestedOnly, setIsRequestedOnly] = useState(false);
    const [pageSize, setPageSize] = useState(() => {
        const saved = localStorage.getItem('lc_receive_page_size');
        return saved ? Number(saved) : 15;
    });
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        localStorage.setItem('lc_receive_page_size', pageSize);
    }, [pageSize]);

    useEffect(() => {
        setCurrentPage(1);
    }, [lcSearchQuery, lcFilters, isRequestedOnly]);

    const recentStatusUpdatesRef = useRef(new Map());

    const [localStockRecords, setLocalStockRecords] = useState(() => {
        const cached = queryClient.getQueryData(['stock']);
        if (Array.isArray(cached) && cached.length > 0) return cached;
        if (Array.isArray(stockRecords) && stockRecords.length > 0) return stockRecords;
        return [];
    });

    useEffect(() => {
        if (Array.isArray(stockRecords) && stockRecords.length > 0) {
            setLocalStockRecords(stockRecords);
        }
    }, [stockRecords]);

    const fetchDirectStockRecords = async (silent = false) => {
        const cached = queryClient.getQueryData(['stock']);
        if ((!cached || cached.length === 0) && (!localStockRecords || localStockRecords.length === 0) && !silent) {
            setIsLoading(true);
        }
        try {
            const cacheBuster = `_t=${Date.now()}`;
            const res = await axios.get(`${API_BASE_URL}/api/stock?${cacheBuster}`);
            const rawStock = Array.isArray(res?.data) ? res.data : [];
            queryClient.setQueryData(['stock'], rawStock);
            if (typeof setAllStockRecords === 'function') {
                setAllStockRecords(rawStock);
            }
            setLocalStockRecords(rawStock);
        } catch (err) {
            console.error('Error fetching stock directly in LCReceive:', err);
        } finally {
            if (!silent) setIsLoading(false);
        }
    };

    const effectiveStockRecords = useMemo(() => {
        const list = (localStockRecords && localStockRecords.length > 0)
            ? localStockRecords
            : (stockRecords || []);
        const now = Date.now();

        return list.map(item => {
            const itemId = String(item._id || item.id || '').trim();
            const recent = itemId ? recentStatusUpdatesRef.current.get(itemId) : null;
            if (recent && (now - recent.time < 30000)) {
                return {
                    ...item,
                    status: recent.status !== undefined ? recent.status : item.status,
                    isEdited: recent.isEdited !== undefined ? recent.isEdited : item.isEdited,
                    ...(recent.acceptedBy ? { acceptedBy: recent.acceptedBy, approvedBy: recent.approvedBy, approvedByUsername: recent.approvedByUsername } : {}),
                    ...(recent.rejectedBy ? { rejectedBy: recent.rejectedBy } : {})
                };
            }
            return item;
        });
    }, [localStockRecords, stockRecords]);

    const deferredLcSearch = useDeferredValue(lcSearchQuery);

    const productNameMap = useMemo(() => {
        const map = new Map();
        const knownAliases = {
            'wheat bran': 'BRAN',
            'wheat bran (feed grade)': 'BRAN',
            'bran': 'BRAN',
            'red whole lentils': 'MOSUR DAL',
            'red whole lentils (masur)': 'MOSUR DAL',
            'mosur dal': 'MOSUR DAL',
            'masur dal': 'MOSUR DAL',
            'grass pea': 'KHESHARI DAL',
            'grass pea (khesari dal)': 'KHESHARI DAL',
            'kheshari dal': 'KHESHARI DAL',
            'khesari dal': 'KHESHARI DAL',
            'groundnut (in shell)': 'GROUND NUT',
            'ground nut': 'GROUND NUT',
            'non basmati boiled rice': 'RICE',
            'fresh tomato': 'TOMATO',
            'fresh valencia oranges (malta)': 'MALTA',
            'malta': 'MALTA',
            'fresh orange': 'ORANGE',
            'orange': 'ORANGE',
            'fresh anar (pomegranate)': 'ANAR (POMEGRANATE)',
            'anar': 'ANAR (POMEGRANATE)',
            'drum stick (sozna data)': 'DRUM STICK',
            'fresh ginger (non-seed)': 'GINGER',
            'grapes grade b': 'FRESH GRAPES'
        };
        Object.entries(knownAliases).forEach(([k, v]) => {
            map.set(k.trim().toLowerCase(), v);
        });

        (products || []).forEach(p => {
            if (p.name) {
                const n = p.name.trim().toLowerCase();
                map.set(n, p.name);
                if (n.endsWith('s')) map.set(n.slice(0, -1), p.name);
            }
            if (p.ipName) {
                const ip = p.ipName.trim().toLowerCase();
                map.set(ip, p.name);
                if (ip.endsWith('s')) map.set(ip.slice(0, -1), p.name);
                const stripped = ip.replace(/\(.*?\)/g, '').trim();
                if (stripped) {
                    map.set(stripped, p.name);
                    if (stripped.endsWith('s')) map.set(stripped.slice(0, -1), p.name);
                }
            }
        });
        return map;
    }, [products]);

    const effectiveLcReceiveRecords = useMemo(() => {
        if (!effectiveStockRecords || effectiveStockRecords.length === 0) {
            return lcReceiveRecords || [];
        }

        const searchLower = (deferredLcSearch || '').toLowerCase().trim();

        const resolveProductName = (name) => {
            if (!name) return '';
            const key = name.trim().toLowerCase();
            const direct = productNameMap.get(key);
            if (direct) return direct;
            if (key.endsWith('s')) {
                const sing = productNameMap.get(key.slice(0, -1));
                if (sing) return sing;
            }
            return name;
        };

        const lcStock = effectiveStockRecords.filter(item => !isPurchaseReceiveItem(item));

        const filtered = lcStock.filter(item => {
            const isSearching = Boolean(searchLower);

            // Apply Advanced Filters (date range bypassed when searching)
            if (!isSearching) {
                if (lcFilters?.startDate && item.date < lcFilters.startDate) return false;
                if (lcFilters?.endDate && item.date > lcFilters.endDate) return false;

                // Quick range filtering
                if (lcFilters?.quickRange && lcFilters.quickRange !== 'all' && lcFilters.quickRange !== 'custom') {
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

                    const targetDate = parseLocalDate(item.date) || parseLocalDate(item.createdAt);
                    if (!targetDate) return false;

                    const now = new Date();
                    if (lcFilters.quickRange === 'weekly') {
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
                    } else if (lcFilters.quickRange === 'monthly') {
                        const month = parseInt(lcFilters.selectedMonth || (now.getMonth() + 1));
                        const year = parseInt(lcFilters.selectedYear || now.getFullYear());
                        if (targetDate.getMonth() + 1 !== month || targetDate.getFullYear() !== year) {
                            return false;
                        }
                    } else if (lcFilters.quickRange === 'yearly') {
                        const year = parseInt(lcFilters.selectedYear || now.getFullYear());
                        if (targetDate.getFullYear() !== year) {
                            return false;
                        }
                    }
                }
            }

            if (lcFilters?.warehouse && (item.warehouse || '').trim().toLowerCase() !== lcFilters.warehouse.toLowerCase()) return false;
            if (lcFilters?.indCnf && (item.indianCnF || '').trim().toLowerCase() !== lcFilters.indCnf.toLowerCase()) return false;
            if (lcFilters?.bdCnf && (item.bdCnF || '').trim().toLowerCase() !== lcFilters.bdCnf.toLowerCase()) return false;
            if (lcFilters?.billOfEntry && (item.billOfEntry || '').trim().toLowerCase() !== lcFilters.billOfEntry.toLowerCase()) return false;
            if (lcFilters?.productName && (item.productName || '').trim().toLowerCase() !== lcFilters.productName.toLowerCase()) return false;
            if (lcFilters?.brand) {
                const brandList = item.brand ? [item.brand] : (item.brandEntries || []).map(e => e.brand);
                if (!brandList.some(b => (b || '').trim().toLowerCase() === lcFilters.brand.toLowerCase())) return false;
            }

            if (!isSearching) return true;

            const searchTokens = searchLower.split(/\s+/).filter(Boolean);
            if (searchTokens.length === 0) return true;

            const brandList = item.brand ? [item.brand] : (item.brandEntries || []).map(e => e.brand);
            const searchableText = [
                item.lcNo,
                item.port,
                item.warehouse,
                item.importer,
                item.exporter,
                item.billOfEntry,
                item.truckNo,
                item.productName,
                ...brandList,
                item.indianCnF,
                item.bdCnF,
                item.entryByName,
                item.entryBy,
                item.requestedBy,
                item.requestedByUsername
            ].filter(Boolean).join(' ').toLowerCase();

            return searchTokens.every(token => searchableText.includes(token));
        }).sort((a, b) => new Date(a.date) - new Date(b.date));

        return filtered.map(item => {
            if (item.entries && Array.isArray(item.entries)) {
                return {
                    ...item,
                    productName: resolveProductName(item.productName),
                    entries: item.entries.map(e => ({
                        ...e,
                        productName: resolveProductName(e.productName)
                    }))
                };
            }
            return {
                ...item,
                productName: resolveProductName(item.productName)
            };
        });
    }, [effectiveStockRecords, lcReceiveRecords, deferredLcSearch, lcFilters, productNameMap]);

    const [localHighlightId, setLocalHighlightId] = useState(null);
    const activeHighlightId = highlightId || localHighlightId;
    const rowRefs = useRef({});

    const isHighlighted = (entry) => {
        if (!activeHighlightId || !entry) return false;
        const target = String(activeHighlightId).trim().toLowerCase();
        const targetDigits = target.replace(/\D/g, '');

        if (entry._id && String(entry._id).trim().toLowerCase() === target) return true;
        if (entry.allIds && entry.allIds.some(id => String(id).trim().toLowerCase() === target)) return true;

        if (entry.lcNo) {
            const lcStr = String(entry.lcNo).trim().toLowerCase();
            const lcDigits = lcStr.replace(/\D/g, '');
            if (lcStr === target) return true;
            if (targetDigits && lcDigits && lcDigits === targetDigits) return true;
            if (target.length >= 4 && lcStr.length >= 4 && (lcStr.includes(target) || target.includes(lcStr))) return true;
        }

        if (entry.entries && entry.entries.some(e => {
            const eId = String(e._id || '').trim().toLowerCase();
            const eLc = String(e.lcNo || '').trim().toLowerCase();
            const eDigits = eLc.replace(/\D/g, '');
            return (
                eId === target ||
                eLc === target ||
                (targetDigits && eDigits && eDigits === targetDigits) ||
                (target.length >= 4 && eLc.length >= 4 && (eLc.includes(target) || target.includes(eLc)))
            );
        })) {
            return true;
        }

        if (entry.groupedKey && String(entry.groupedKey).toLowerCase().includes(target)) return true;

        return false;
    };

    useEffect(() => {
        if (!activeHighlightId) return;

        // Auto-close open form or report so highlighted record is visible
        setShowStockForm(false);
        if (setShowLcReport) setShowLcReport(false);
        if (setLcSearchQuery) setLcSearchQuery('');

        const target = String(activeHighlightId).trim().toLowerCase();
        const targetDigits = target.replace(/\D/g, '');

        // Find the matching grouped record — check top-level lcNo AND entry-level lcNo
        const targetItem = (effectiveLcReceiveRecords || lcReceiveRecords).find(item => {
            const lcStr = String(item.lcNo || '').toLowerCase().trim();
            const lcDigits = lcStr.replace(/\D/g, '');
            const idStr = String(item._id || '').toLowerCase().trim();
            const hasEntryMatch = item.entries && item.entries.some(e => {
                const eLc = String(e.lcNo || '').toLowerCase().trim();
                const eDigits = eLc.replace(/\D/g, '');
                const eId = String(e._id || '').toLowerCase().trim();
                return (
                    eId === target ||
                    eLc === target ||
                    (targetDigits && eDigits && eDigits === targetDigits) ||
                    (target.length >= 4 && eLc.length >= 4 && (eLc.includes(target) || target.includes(eLc)))
                );
            });
            const hasIdMatch = item.allIds && item.allIds.some(id => String(id) === String(activeHighlightId));
            return (
                idStr === target ||
                lcStr === target ||
                (targetDigits && lcDigits && lcDigits === targetDigits) ||
                (target.length >= 4 && lcStr.length >= 4 && (lcStr.includes(target) || target.includes(lcStr))) ||
                hasEntryMatch ||
                hasIdMatch
            );
        });

        if (targetItem) {
            // Use the ACTUAL record status — not the notification flag
            const st = (targetItem.status || targetItem.entries?.[0]?.status || '').toLowerCase();
            const isReq = st.includes('requested') && !st.includes('stock') && !st.includes('accept');
            setIsRequestedOnly(isReq);
        } else if (isRequestedNotif) {
            setIsRequestedOnly(true);
        } else {
            setIsRequestedOnly(false);
        }
    }, [activeHighlightId, effectiveLcReceiveRecords, isRequestedNotif]);

    const [searchQuery, setSearchQuery] = useState('');
    const [lcRecords, setLcRecords] = useState([]);
    const [costOfGoods, setCostOfGoods] = useState([]);
    const [confirmModalConfig, setConfirmModalConfig] = useState(null);

    const fetchCnFs = async () => {
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['cnfs'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/cnfs`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setCnfs(data);
        } catch (error) {
            console.error('Error fetching cnfs:', error);
        }
    };

    const fetchCostOfGoods = async (force = false) => {
        try {
            if (force) {
                queryClient.invalidateQueries({ queryKey: ['cost-of-goods'] });
            }
            const data = await queryClient.fetchQuery({
                queryKey: ['cost-of-goods'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/cost-of-goods?_t=${Date.now()}`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setCostOfGoods(data);
        } catch (error) {
            console.error('Error fetching cost of goods:', error);
        }
    };

    useEffect(() => {
        fetchCnFs();
        fetchLCRecords();
        fetchCostOfGoods();
    }, []);

    const fetchLCRecords = async () => {
        try {
            const data = await queryClient.fetchQuery({
                queryKey: ['lc-management'],
                queryFn: () => axios.get(`${API_BASE_URL}/api/lc-management`).then(r => Array.isArray(r.data) ? r.data : [])
            });
            setLcRecords(data);
        } catch (error) {
            console.error('Error fetching LC records:', error);
        }
    };

    const [warehouses, setWarehouses] = useState([]);
    const [allWhRecords, setAllWhRecords] = useState([]);
    const [whSearchQuery, setWhSearchQuery] = useState('');
    const [validationErrors, setValidationErrors] = useState([]);
    const [showWhSelectDropdown, setShowWhSelectDropdown] = useState(false);
    const [expandedCard, setExpandedCard] = useState(null);
    const [highlightedWhSelectIndex, setHighlightedWhSelectIndex] = useState(-1);

    const handleWhSelectKeyDown = (e) => {
        const filtered = warehouses.filter(wh => !whSearchQuery || wh.whName.toLowerCase().includes(whSearchQuery.toLowerCase()));
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedWhSelectIndex(prev => Math.min(prev + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedWhSelectIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const indexToSelect = highlightedWhSelectIndex >= 0 ? highlightedWhSelectIndex : 0;
            if (filtered && filtered[indexToSelect]) {
                const wh = filtered[indexToSelect];
                setStockFormData(prev => ({ ...prev, warehouse: wh.whName }));
                setWhSearchQuery('');
                setShowWhSelectDropdown(false);
                setHighlightedWhSelectIndex(-1);
            } else {
                setShowWhSelectDropdown(false);
            }
        } else if (e.key === 'Escape') {
            setShowWhSelectDropdown(false);
        }
    };
    const [viewData, setViewData] = useState(null);
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });
    const [employeesMap, setEmployeesMap] = useState({});

    useEffect(() => {
        const fetchEmployeesMap = async () => {
            try {
                const res = await queryClient.fetchQuery({
                    queryKey: ['employees'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/employees`).then(r => r)
                });
                if (Array.isArray(res.data)) {
                    const map = {};
                    res.data.forEach(emp => {
                        let d = emp;
                        if (emp && emp.data) {
                            if (typeof emp.data === 'string') {
                                try { d = { ...decryptData(emp.data), _id: emp._id }; } catch (e) { }
                            } else if (typeof emp.data === 'object') {
                                d = { ...emp.data, _id: emp._id };
                            }
                        }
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
                    const adminEmp = (Array.isArray(res.data) ? res.data : res).find(e => {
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
                }
            } catch (err) {
                console.error('Error fetching employees in LCReceive:', err);
            }
        };
        fetchEmployeesMap();
    }, []);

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

    const getEntryByFirstName = (entry) => {
        if (!entry) return '—';
        const candidate = entry.entryByName || entry.entryBy || entry.requestedBy || entry.requestedByUsername || entry.createdBy || entry.createdByName ||
            entry.entries?.[0]?.entryByName || entry.entries?.[0]?.entryBy || entry.entries?.[0]?.requestedBy || entry.entries?.[0]?.requestedByUsername ||
            entry.entries?.[0]?.createdBy || entry.entries?.[0]?.createdByName;
        if (!candidate || candidate === '-' || candidate === '—') return '—';
        return getFirstNameFromIdentifier(candidate) || candidate;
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

    const productRefs = useRef([]);
    const brandRefs = useRef({});
    const portRef = useRef(null);
    const importerRef = useRef(null);
    const canApprove = hasPermission(currentUser, 'lcReceive', 'special');

    const canAdd = useMemo(() => hasPermission(currentUser, 'lcReceive', 'add'), [currentUser]);
    const canEdit = useMemo(() => hasPermission(currentUser, 'lcReceive', 'edit'), [currentUser]);
    const canDelete = useMemo(() => hasPermission(currentUser, 'lcReceive', 'delete'), [currentUser]);
    const canShowEntryBy = useMemo(() => hasPermission(currentUser, 'lcReceive', 'showEntryBy'), [currentUser]);

    const canEditRequestedStock = (entry) => {
        if (!currentUser) return false;
        if (canEdit) return true;
        const ownerUsername = entry?.entries?.[0]?.requestedByUsername || entry?.requestedByUsername;
        const ownerName = entry?.entries?.[0]?.requestedBy || entry?.requestedBy;
        const curUser = (currentUser.username || '').trim().toLowerCase();
        const curName = (currentUser.name || '').trim().toLowerCase();

        if (ownerUsername && ownerUsername.trim().toLowerCase() === curUser) return true;
        if (ownerName && (ownerName.trim().toLowerCase() === curUser || (curName && ownerName.trim().toLowerCase() === curName))) return true;

        return false;
    };
    const exporterRef = useRef(null);
    const indCnfRef = useRef(null);
    const bdCnfRef = useRef(null);
    const whSelectRef = useRef(null);
    const lcRef = useRef(null);

    const fetchWarehouses = async () => {
        try {
            // Fetch from both sources
            const [whData, stockData] = await Promise.all([
                queryClient.fetchQuery({
                    queryKey: ['warehouses'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/warehouses`).then(r => Array.isArray(r.data) ? r.data : [])
                }),
                queryClient.fetchQuery({
                    queryKey: ['stock'],
                    queryFn: () => axios.get(`${API_BASE_URL}/api/stock`).then(r => Array.isArray(r.data) ? r.data : [])
                })
            ]);

            // 1. Calculate Global InHouse Totals from ALL Stock Data
            // Stock records still have an encrypted .data field
            const globalInHouseMap = {};
            stockData.forEach(item => {
                try {
                    const d = item.data ? decryptData(item.data) : item;
                    const status = (d.status || '').toLowerCase();
                    if (status.includes('requested') || status.includes('rejected')) return;

                    const key = `${(d.productName || d.product || '').trim()}_${(d.brand || '').trim()}`;
                    if (!globalInHouseMap[key]) globalInHouseMap[key] = true;
                } catch { }
            });

            // 2. Warehouse records are now server-decrypted plain objects
            const allDecryptedWh = whData.map(item => {
                // item is already plain data; no need to decrypt
                const key = `${(item.product || item.productName || '').trim()}_${(item.brand || '').trim()}`;
                return {
                    ...item,
                    productName: item.product,
                    packetSize: item.packetSize || (item.whQty && item.whPkt ? (parseFloat(item.whQty) / parseFloat(item.whPkt)).toFixed(0) : 0),
                    hasLCRecord: globalInHouseMap[key] !== undefined
                };
            }).filter(Boolean);

            // Get unique warehouse names for the dropdown (from ALL warehouse records)
            const seen = new Set();
            const uniqueWarehouses = allDecryptedWh.filter(item => {
                if (item.whName && !seen.has(item.whName)) {
                    seen.add(item.whName);
                    return true;
                }
                return false;
            });

            // Filter for stock display (exclude metadata entries and orphaned records)
            const whStockOnly = allDecryptedWh.filter(d => d.product !== '-' && d.hasLCRecord).map(d => ({
                ...d,
                productName: d.product,
                whPkt: d.whPkt,
                whQty: d.whQty
            }));

            // Decrypt and normalize Stock records (stock still has encrypted .data)
            const decryptedStock = stockData.map(item => {
                try {
                    const d = item.data ? decryptData(item.data) : item;
                    const status = (d.status || '').toLowerCase();
                    if (status.includes('requested') || status.includes('rejected')) return null;

                    const rawWh = (d.warehouse || '').trim();
                    if (!rawWh) return null;
                    return {
                        ...d,
                        whName: rawWh,
                        whPkt: (d.whPkt !== undefined && d.whPkt !== null) ? parseFloat(d.whPkt) : (parseFloat(d.inHousePacket) || 0),
                        whQty: (d.whQty !== undefined && d.whQty !== null) ? parseFloat(d.whQty) : (parseFloat(d.inHouseQuantity) || 0),
                        productName: d.productName || d.product,
                        packetSize: d.packetSize || d.size || 0,
                        hasLCRecord: true,
                        _id: item._id
                    };
                } catch {
                    return null;
                }
            }).filter(Boolean);

            // Combine for comprehensive view
            const allRecords = [...whStockOnly, ...decryptedStock];

            setWarehouses(uniqueWarehouses);
            setAllWhRecords(allRecords);
        } catch (err) {
            console.error('Failed to fetch warehouse data:', err);
        }
    };

    const toggleCard = (key) => {
        setExpandedCard(prev => prev === key ? null : key);
    };

    // Fetch warehouses and direct stock with real-time sync
    useEffect(() => {
        fetchWarehouses();
        fetchDirectStockRecords(true);

        const socket = getSocket();
        let debounceTimer = null;
        const debouncedFetch = () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                fetchDirectStockRecords(true);
            }, 80);
        };

        const handleRealtimeUpdate = (data) => {
            const mod = (data?.module || '').toLowerCase().trim();
            if (!mod || ['stock', 'lcreceive', 'lc-receive', 'warehouses', 'warehouse', 'cost-of-goods', 'costofgoods', 'cog', 'deal-receives', 'deal-receive', 'dealreceive', 'lc-purchases', 'lc-purchase', 'all'].includes(mod)) {
                fetchCostOfGoods(true);
                debouncedFetch();
            }
        };

        if (socket) {
            socket.on('data_updated', handleRealtimeUpdate);
        }
        const onCustomEvent = (e) => handleRealtimeUpdate(e?.detail);
        window.addEventListener('erp_data_updated', onCustomEvent);

        const pollTimer = setInterval(() => {
            fetchDirectStockRecords(true);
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

    // Close all dropdowns on outside click
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (whSelectRef.current && !whSelectRef.current.contains(e.target)) {
                setShowWhSelectDropdown(false);
            }
            if (activeDropdown) {
                const isCnf = activeDropdown === 'lcr-indcnf' && indCnfRef.current && indCnfRef.current.contains(e.target);
                const isBdCnf = activeDropdown === 'lcr-bdcnf' && bdCnfRef.current && bdCnfRef.current.contains(e.target);
                const isPort = activeDropdown === 'lcr-port' && portRef.current && portRef.current.contains(e.target);
                const isImporter = activeDropdown === 'lcr-importer' && importerRef.current && importerRef.current.contains(e.target);
                const isExporter = activeDropdown === 'lcr-exporter' && exporterRef.current && exporterRef.current.contains(e.target);
                const isLc = activeDropdown === 'lcr-lcno' && lcRef.current && lcRef.current.contains(e.target);

                // For dynamic product/brand refs
                const isProduct = activeDropdown.startsWith('lcr-product-') && productRefs.current.some(ref => ref && ref.contains(e.target));
                const isBrand = activeDropdown.startsWith('lcr-brand-') && Object.values(brandRefs.current).some(ref => ref && ref.contains(e.target));

                if (!isCnf && !isBdCnf && !isPort && !isImporter && !isExporter && !isLc && !isProduct && !isBrand) {
                    setActiveDropdown(null);
                    setHighlightedIndex(-1);
                }
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown]);

    const selectedWhStock = useMemo(() => {
        const selectedWh = (stockFormData.warehouse || '').trim();
        if (!selectedWh || !allWhRecords.length) return null;

        // Filter by warehouse and ensure it has an LC source
        const filtered = allWhRecords.filter(r =>
            (r.whName || '').trim() === selectedWh &&
            r.hasLCRecord
        );

        // Calculate sales for this warehouse
        const whSalesMap = {};
        salesRecords.forEach(sale => {
            if (sale && sale.items && Array.isArray(sale.items)) {
                sale.items.forEach(saleItem => {
                    if (saleItem.brandEntries) {
                        saleItem.brandEntries.forEach(entry => {
                            if ((entry.warehouseName || '').trim() === selectedWh) {
                                const prodName = (saleItem.productName || '').trim();
                                const brandName = (entry.brand || '').trim();
                                const key = `${prodName}_${brandName}`;
                                if (!whSalesMap[key]) whSalesMap[key] = { qty: 0, pkt: 0 };
                                whSalesMap[key].qty += parseFloat(entry.quantity) || 0;
                                // We might need to estimate pkt if not present, but SaleManagement brandEntries usually only has quantity
                                // For now we focus on Qty as requested, or estimate pkt if size available
                            }
                        });
                    }
                });
            }
        });

        const groups = {};
        filtered.forEach(item => {
            const prodName = item.productName || 'Unnamed Product';
            const brandName = item.brand || 'No Brand';
            const key = `${prodName}_${brandName}`;

            if (!groups[prodName]) {
                groups[prodName] = {
                    productName: prodName,
                    brands: {}
                };
            }

            if (!groups[prodName].brands[brandName]) {
                groups[prodName].brands[brandName] = {
                    ...item,
                    whPkt: 0,
                    whQty: 0
                };
            }

            groups[prodName].brands[brandName].whPkt += parseFloat(item.whPkt) || 0;
            groups[prodName].brands[brandName].whQty += parseFloat(item.whQty) || 0;
        });

        // Subtract sales and convert brands map to array
        const finalResults = Object.values(groups).map(prodGroup => {
            const brandList = Object.values(prodGroup.brands).map(brand => {
                const key = `${prodGroup.productName}_${brand.brand}`;
                const saleData = whSalesMap[key] || { qty: 0, pkt: 0 };

                // If we have size, calculate sale packets to be accurate
                let salePkt = 0;
                const size = parseFloat(brand.packetSize) || 0;
                if (size > 0) {
                    salePkt = saleData.qty / size;
                }

                return {
                    ...brand,
                    whQty: Math.max(0, brand.whQty - saleData.qty),
                    whPkt: Math.max(0, brand.whPkt - salePkt)
                };
            }).filter(b => b.whQty > 0 || b.whPkt > 0);

            return {
                ...prodGroup,
                brands: brandList
            };
        }).filter(p => p.brands.length > 0);

        return finalResults.length > 0 ? finalResults : null;
    }, [stockFormData.warehouse, allWhRecords, salesRecords]);

    // --- Handlers ---
    const resetStockForm = () => {
        setStockFormData({
            date: '',
            lcNo: '',
            port: '',
            importer: '',
            exporter: '',
            indianCnF: '',
            indCnFCost: '',
            bdCnF: '',
            bdCnFCost: '',
            billOfEntry: '',
            totalLcTruck: 0,
            totalLcQuantity: '',
            status: 'Requested',
            warehouse: '',
            productEntries: [{
                isMultiBrand: true,
                productName: '',
                truckNo: '',
                brandEntries: [{ invoiceNo: '', brand: '', purchasedPrice: '', packet: '', packetSize: '', quantity: '', unit: 'kg', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '' }]
            }]
        });
        setEditingId(null);
        setWhSearchQuery('');
    };

    const recalculateEntry = (entry, isQuantityDriven = false) => {
        const pkt = parseFloat(entry.packet) || 0;
        const qty = parseFloat(entry.quantity) || 0;
        const size = parseFloat(entry.packetSize) || 0;
        const swpPkt = parseFloat(entry.sweepedPacket) || 0;
        const swpQty = parseFloat(entry.sweepedQuantity) || 0;

        if (size > 0) {
            if (isQuantityDriven) {
                // Arrival Qty + Size -> Packet
                entry.packet = (qty / size).toFixed(2);
                entry.sweepedPacket = (swpQty / size).toFixed(2);
            } else {
                // Packet + Size -> Arrival Qty (Legacy compatibility)
                entry.quantity = (pkt * size).toFixed(2);
                entry.sweepedQuantity = (swpPkt * size).toFixed(2);
            }
            // inHouse is always arrived - sweeped
            const currentQty = parseFloat(entry.quantity) || 0;
            const currentSwpQty = parseFloat(entry.sweepedQuantity) || 0;
            const currentPkt = parseFloat(entry.packet) || 0;
            const currentSwpPkt = parseFloat(entry.sweepedPacket) || 0;

            entry.inHouseQuantity = (currentQty - currentSwpQty).toFixed(2);
            entry.inHousePacket = (currentPkt - currentSwpPkt).toFixed(2);
        } else {
            // No size -> arrival qty is primary
            const aQty = parseFloat(entry.quantity) || 0;
            const sQty = parseFloat(entry.sweepedQuantity) || 0;
            entry.inHouseQuantity = (aQty - sQty).toFixed(2);
            entry.inHousePacket = (parseFloat(entry.packet) || 0) - (parseFloat(entry.sweepedPacket) || 0);
        }
        return entry;
    };

    const calculateSummaries = (productEntries, currentData = null) => {
        let totalLcTruck = 0;
        let totalLcQuantity = 0;

        productEntries.forEach(prod => {
            // Sum the truck value if it is a number, otherwise fallback to 1 if there's any text or quantity attached
            const hasQty = prod.brandEntries.some(be => parseFloat(be.quantity) > 0);
            const parsedTruck = parseFloat(prod.truckNo);

            if (!isNaN(parsedTruck) && parsedTruck > 0) {
                totalLcTruck += parsedTruck;
            } else if (prod.truckNo || hasQty) {
                totalLcTruck += 1;
            }

            // Sum quantities from all brand entries
            prod.brandEntries.forEach(brandEntry => {
                totalLcQuantity += parseFloat(brandEntry.quantity) || 0;
            });
        });

        const summaries = {
            totalLcTruck,
            totalLcQuantity: totalLcQuantity.toFixed(2)
        };

        // Auto-calculate C&F costs if agents are selected
        const dataForCost = currentData || stockFormData;

        const calculateAgentCost = (agentName, totalQty, totalTruck) => {
            if (!agentName) return '';
            const agent = cnfs.find(c => c.name === agentName);
            if (!agent) return '';

            const commission = parseFloat(agent.commission) || 0;
            const uom = agent.uom || agent.commissionType;

            if (uom === 'QTY') {
                return (totalQty * commission).toFixed(2);
            } else {
                return (totalTruck * commission).toFixed(2);
            }
        };

        summaries.indCnFCost = calculateAgentCost(dataForCost.indianCnF, totalLcQuantity, totalLcTruck);
        summaries.bdCnFCost = calculateAgentCost(dataForCost.bdCnF, totalLcQuantity, totalLcTruck);

        return summaries;
    };

    const handleStockInputChange = (e, pIndex = null) => {
        const { name, value } = e.target;
        if (pIndex !== null) {
            setStockFormData(prev => {
                const updatedProducts = [...prev.productEntries];
                updatedProducts[pIndex] = { ...updatedProducts[pIndex], [name]: value };

                const summaries = calculateSummaries(updatedProducts, prev);
                return {
                    ...prev,
                    productEntries: updatedProducts,
                    ...summaries
                };
            });
        } else {
            setStockFormData(prev => {
                const newData = { ...prev, [name]: value };
                // If C&F agents change, recalculate costs
                if (name === 'indianCnF' || name === 'bdCnF') {
                    const summaries = calculateSummaries(prev.productEntries, newData);
                    return { ...newData, ...summaries };
                }
                return newData;
            });
        }
    };

    const handleProductModeToggle = (pIndex, isMulti) => {
        setStockFormData(prev => {
            const updatedProducts = [...prev.productEntries];
            const product = { ...updatedProducts[pIndex], isMultiBrand: isMulti };

            if (!isMulti && product.brandEntries.length > 1) {
                product.brandEntries = [product.brandEntries[0]];
            }

            updatedProducts[pIndex] = product;
            const summaries = calculateSummaries(updatedProducts, prev);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
    };

    const handleBrandEntryChange = (pIndex, bIndex, field, value, selectedInvoiceObj = null) => {
        setStockFormData(prev => {
            const updatedProducts = [...prev.productEntries];
            const product = { ...updatedProducts[pIndex] };
            const brandEntries = [...product.brandEntries];
            const entry = { ...brandEntries[bIndex] };

            entry[field] = value;

            if (field === 'invoiceNo') {
                if (!value) {
                    entry.brand = '';
                    entry.purchasedPrice = '';
                    entry.invoiceQty = '';
                    entry.matchedCogId = '';
                } else {
                    let matchedCog = (selectedInvoiceObj?.cog && (!prev.lcNo || !selectedInvoiceObj.cog.lcNo || isSameLc(selectedInvoiceObj.cog.lcNo, prev.lcNo)))
                        ? selectedInvoiceObj.cog
                        : null;
                    if (!matchedCog) {
                        const targetInv = String(value).trim().toLowerCase();
                        const targetLc = String(prev.lcNo || '').trim();
                        const targetProd = resolveProductName(product.productName || '').trim().toLowerCase();
                        const targetBrand = String(entry.brand || '').trim().toLowerCase();
                        const invCogs = costOfGoods.filter(cog => String(cog.invoiceNo || '').trim().toLowerCase() === targetInv);
                        const distinctLcs = new Set(invCogs.map(c => normalizeLcKey(c.lcNo)).filter(Boolean));
                        const canMatchCog = (cog) => targetLc ? isSameLc(cog.lcNo, targetLc) : distinctLcs.size <= 1;

                        // 1. Match LC + Invoice + Product + Brand
                        matchedCog = invCogs.find(cog => {
                            if (!canMatchCog(cog)) return false;
                            const cogProd = resolveProductName(cog.product || '').trim().toLowerCase();
                            const prodMatch = !targetProd || !cogProd || cogProd === targetProd;
                            const brandMatch = !targetBrand || !cog.brand || String(cog.brand).trim().toLowerCase() === targetBrand;
                            return prodMatch && brandMatch;
                        });

                        // 2. Match LC + Invoice + Product
                        if (!matchedCog) {
                            matchedCog = invCogs.find(cog => {
                                if (!canMatchCog(cog)) return false;
                                const cogProd = resolveProductName(cog.product || '').trim().toLowerCase();
                                const prodMatch = !targetProd || !cogProd || cogProd === targetProd;
                                return prodMatch;
                            });
                        }

                        // 3. Match LC + Invoice + Brand
                        if (!matchedCog && targetBrand) {
                            matchedCog = invCogs.find(cog => {
                                if (!canMatchCog(cog)) return false;
                                const brandMatch = String(cog.brand || '').trim().toLowerCase() === targetBrand;
                                return brandMatch;
                            });
                        }

                        // 4. Match unassigned COG for this LC + Invoice
                        if (!matchedCog) {
                            const usedCogIds = new Set();
                            prev.productEntries.forEach((otherP) => {
                                (otherP.brandEntries || []).forEach((otherE) => {
                                    if (otherE !== entry && otherE.invoiceNo === value && otherE.matchedCogId) {
                                        usedCogIds.add(otherE.matchedCogId);
                                    }
                                });
                            });
                            matchedCog = invCogs.find(cog => {
                                return canMatchCog(cog) && !usedCogIds.has(cog._id);
                            }) || invCogs.find(cog => canMatchCog(cog));
                        }
                    }

                    if (matchedCog) {
                        entry.matchedCogId = matchedCog._id;
                        if (matchedCog.brand && (!entry.brand || selectedInvoiceObj)) {
                            entry.brand = matchedCog.brand;
                        }
                        const currentBrand = entry.brand || matchedCog.brand;
                        const productDef = products.find(p => p.name === product.productName);
                        if (productDef && productDef.brands && currentBrand) {
                            const brandData = productDef.brands.find(b => b.brand === currentBrand);
                            if (brandData) {
                                entry.packetSize = brandData.packetSize || entry.packetSize;
                            }
                        }

                        const costing = getCogCostingDetails(matchedCog);
                        entry.purchasedPrice = costing.price;
                        entry.invoiceQty = costing.qty;
                    } else {
                        entry.purchasedPrice = '';
                        entry.invoiceQty = '';
                    }
                }
            }

            if (field === 'brand') {
                const productDef = products.find(p => p.name === product.productName);
                if (productDef && productDef.brands) {
                    const brandData = productDef.brands.find(b => b.brand === value);
                    if (brandData) {
                        entry.packetSize = brandData.packetSize || entry.packetSize;
                        if (brandData.purchasedPrice) {
                            entry.purchasedPrice = brandData.purchasedPrice;
                        }
                    }
                }

                // If this entry has an invoiceNo, lookup the exact COG record matching this brand for the invoice!
                if (entry.invoiceNo) {
                    const targetInv = String(entry.invoiceNo).trim().toLowerCase();
                    const targetLc = String(prev.lcNo || '').trim();
                    const targetBrand = String(value || '').trim().toLowerCase();
                    const targetProd = resolveProductName(product.productName || '').trim().toLowerCase();
                    const invCogs = costOfGoods.filter(cog => String(cog.invoiceNo || '').trim().toLowerCase() === targetInv);
                    const distinctLcs = new Set(invCogs.map(c => normalizeLcKey(c.lcNo)).filter(Boolean));
                    const canMatchCog = (cog) => targetLc ? isSameLc(cog.lcNo, targetLc) : distinctLcs.size <= 1;

                    const matchedCog = invCogs.find(cog => {
                        if (!canMatchCog(cog)) return false;
                        const brandMatch = String(cog.brand || '').trim().toLowerCase() === targetBrand;
                        const cogProd = resolveProductName(cog.product || '').trim().toLowerCase();
                        const prodMatch = !targetProd || !cogProd || cogProd === targetProd;
                        return brandMatch && prodMatch;
                    }) || invCogs.find(cog => {
                        if (!canMatchCog(cog)) return false;
                        const brandMatch = String(cog.brand || '').trim().toLowerCase() === targetBrand;
                        return brandMatch;
                    });

                    if (matchedCog) {
                        entry.matchedCogId = matchedCog._id;
                        const costing = getCogCostingDetails(matchedCog);
                        entry.purchasedPrice = costing.price || entry.purchasedPrice;
                        entry.invoiceQty = costing.qty;
                    }
                }
                recalculateEntry(entry);
            }

            // Always recalculate if quantity, packets or size changes
            if (['quantity', 'packet', 'packetSize', 'sweepedQuantity', 'sweepedPacket'].includes(field)) {
                recalculateEntry(entry, (field === 'quantity' || field === 'sweepedQuantity'));
            }

            brandEntries[bIndex] = entry;
            product.brandEntries = brandEntries;
            updatedProducts[pIndex] = product;

            const summaries = calculateSummaries(updatedProducts, prev);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
    };


    const addProductEntry = () => {
        setStockFormData(prev => {
            const updatedProducts = [
                ...prev.productEntries,
                {
                    isMultiBrand: true,
                    productName: '',
                    truckNo: '',
                    brandEntries: [{ invoiceNo: '', brand: '', purchasedPrice: '', packet: '', packetSize: '', quantity: '', unit: 'kg', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '' }]
                }
            ];
            const summaries = calculateSummaries(updatedProducts, prev);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
    };

    const removeProductEntry = (index) => {
        setStockFormData(prev => {
            const updatedProducts = prev.productEntries.filter((_, i) => i !== index);
            const summaries = calculateSummaries(updatedProducts, prev);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
    };

    const addBrandEntry = (pIndex) => {
        setStockFormData(prev => {
            const updatedProducts = [...prev.productEntries];
            const product = { ...updatedProducts[pIndex] };
            product.brandEntries = [
                ...product.brandEntries,
                { invoiceNo: '', brand: '', purchasedPrice: '', packet: '', packetSize: '', quantity: '', unit: 'kg', sweepedPacket: '', sweepedQuantity: '', inHousePacket: '', inHouseQuantity: '', invoiceQty: '' }
            ];
            updatedProducts[pIndex] = product;
            const summaries = calculateSummaries(updatedProducts, prev);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
    };

    const removeBrandEntry = (pIndex, bIndex) => {
        setStockFormData(prev => {
            const updatedProducts = [...prev.productEntries];
            const product = { ...updatedProducts[pIndex] };
            product.brandEntries = product.brandEntries.filter((_, i) => i !== bIndex);
            updatedProducts[pIndex] = product;
            const summaries = calculateSummaries(updatedProducts, prev);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
    };

    const handleAddBrand = async (pIndex, bIndex, newBrandName) => {
        if (!newBrandName) return;
        const productName = stockFormData.productEntries[pIndex].productName;
        if (!productName) return;

        const product = products.find(p => p.name === productName);
        if (!product) return;

        try {
            const currentBrands = product.brands || [];
            if (currentBrands.some(b => b.brand.toLowerCase() === newBrandName.toLowerCase())) {
                handleBrandEntryChange(pIndex, bIndex, 'brand', newBrandName);
                return;
            }

            const updatedBrands = [...currentBrands, { brand: newBrandName, purchasedPrice: '', packetSize: '' }];
            const updatedProductData = { ...product, brands: updatedBrands };

            await axios.put(`${API_BASE_URL}/api/products/${product._id}`, updatedProductData);

            if (fetchProducts) await fetchProducts();

            handleBrandEntryChange(pIndex, bIndex, 'brand', newBrandName);
            setActiveDropdown(null);
        } catch (error) {
            console.error('Error adding brand:', error);
            alert('Failed to add new brand. Please try again.');
        }
    };

    const resolveProductName = (name) => {
        if (!name) return '';
        const lowerName = name.trim().toLowerCase();
        if (productNameMap && productNameMap.has(lowerName)) {
            return productNameMap.get(lowerName);
        }
        if (productNameMap && lowerName.endsWith('s') && productNameMap.has(lowerName.slice(0, -1))) {
            return productNameMap.get(lowerName.slice(0, -1));
        }
        if (!products || !Array.isArray(products)) return name;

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
        let found = products.find(p => 
            (p.name || '').trim().toLowerCase() === lowerName || 
            (p.ipName || '').trim().toLowerCase() === lowerName ||
            (p.ipName || '').replace(/\(.*?\)/g, '').trim().toLowerCase() === lowerName
        );

        if (found) return found.name;

        // Try normalized match (ignoring plural 's')
        found = products.find(p => 
            normalize(p.name) === target || 
            normalize(p.ipName) === target ||
            normalize((p.ipName || '').replace(/\(.*?\)/g, '')) === target
        );

        return found ? found.name : name;
    };

    // Automatically resolve IP product names to actual product names in the form when products list updates
    useEffect(() => {
        if (products && products.length > 0 && stockFormData?.productEntries) {
            let changed = false;
            const updatedProducts = stockFormData.productEntries.map(p => {
                if (p.productName) {
                    const resolved = resolveProductName(p.productName);
                    if (resolved !== p.productName) {
                        changed = true;
                        return { ...p, productName: resolved };
                    }
                }
                return p;
            });
            if (changed) {
                setStockFormData(prev => ({
                    ...prev,
                    productEntries: updatedProducts
                }));
            }
        }
    }, [products, stockFormData?.productEntries, setStockFormData]);

    const isGeneralProduct = (prodOrName) => {
        if (!prodOrName) return false;
        if (typeof prodOrName === 'object') {
            const cat = (prodOrName.category || '').toUpperCase().trim();
            if (cat === 'GENERAL') return true;
            if (cat === 'BORDER') return false;
            return isGeneralProduct(prodOrName.name || prodOrName.ipName || '');
        }
        const lower = String(prodOrName).trim().toLowerCase();

        const knownBorderPatterns = [
            'tomato', 'orange', 'kinnow', 'malta', 'apple', 'anar', 'pomegranate', 'grape', 'dates', 'chili', 'chilli', 'drum stick', 'ginger'
        ];
        if (knownBorderPatterns.some(pat => lower.includes(pat))) {
            return false;
        }

        const knownGeneralPatterns = [
            'dal', 'lentil', 'bran', 'wheat', 'rice', 'garlic', 'chick pea', 'chickpea', 'chana', 'maize', 'matpe', 'ground nut', 'groundnut', 'pea'
        ];
        if (knownGeneralPatterns.some(pat => lower.includes(pat))) {
            return true;
        }

        if (Array.isArray(products) && products.length > 0) {
            const p = products.find(prod => {
                const pName = (prod.name || '').trim().toLowerCase();
                const pIp = (prod.ipName || '').trim().toLowerCase();
                return pName === lower || pIp === lower || (pName && lower.includes(pName)) || (pIp && lower.includes(pIp));
            });
            if (p) {
                const cat = (p.category || '').toUpperCase().trim();
                if (cat === 'GENERAL') return true;
                if (cat === 'BORDER') return false;
            }
        }

        return false;
    };

    const isLcActive = (r) => {
        if (!r) return false;
        if (r.status === 'Cancelled') return false;
        const st = (r.lcStatus || '').trim().toLowerCase();
        if (st === 'completed') return false;
        return true;
    };

    const getLcProductNames = (lc) => {
        if (!lc) return [];
        const names = [];
        const seen = new Set();
        const addName = (val) => {
            const trimmed = String(val || '').trim();
            if (!trimmed) return;
            const key = trimmed.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                names.push(trimmed);
            }
        };
        if (Array.isArray(lc.productsList) && lc.productsList.length > 0) {
            lc.productsList.forEach(p => addName(typeof p === 'string' ? p : (p?.productName || p?.product || p?.name)));
        }
        if (names.length === 0) {
            addName(lc.productName || lc.product);
        }
        return names;
    };

    const getFilteredLCs = (input) => {
        const base = (lcRecords || []).filter(r => {
            if (stockFormData.lcNo && r.lcNo === stockFormData.lcNo) return true;
            return isLcActive(r) && getLcProductNames(r).some(p => isGeneralProduct(p));
        });

        const selectedProd = resolveProductName(stockFormData.productEntries?.[0]?.productName || '');
        let pool = base;
        if (selectedProd) {
            const prodMatches = base.filter(r =>
                getLcProductNames(r).some(name => {
                    const rProd = resolveProductName(name);
                    return rProd.toLowerCase() === selectedProd.toLowerCase() ||
                        name.toLowerCase().includes(selectedProd.toLowerCase());
                })
            );
            if (prodMatches.length > 0) {
                pool = prodMatches;
            }
        }

        if (!input) return pool;
        const lowInput = input.toLowerCase();
        return pool.filter(r =>
            (r.lcNo || '').toLowerCase().includes(lowInput) ||
            (r.importerName || '').toLowerCase().includes(lowInput) ||
            getLcProductNames(r).some(name => name.toLowerCase().includes(lowInput))
        );
    };

    const getFilteredCnFs = (input, type) => {
        const typedCnfs = cnfs.filter(c => c.type === type && c.status === 'Active');
        if (!input) return typedCnfs;
        return typedCnfs.filter(c =>
            (c.name || '').toLowerCase().includes(input.toLowerCase()) ||
            (c.cnfId || '').toLowerCase().includes(input.toLowerCase())
        );
    };

    const handleStockDropdownSelect = (field, value) => {
        setStockFormData(prev => {
            const newData = { ...prev, [field]: value };

            if (field === 'lcNo') {
                if (!value) {
                    newData.port = '';
                    newData.importer = '';
                    newData.exporter = '';
                    if (!editingId) {
                        newData.productEntries = [{
                            isMultiBrand: true,
                            productName: '',
                            truckNo: '',
                            brandEntries: [{
                                invoiceNo: '',
                                brand: '',
                                purchasedPrice: '',
                                packet: '',
                                packetSize: '',
                                quantity: '',
                                unit: 'kg',
                                sweepedPacket: '',
                                sweepedQuantity: '',
                                inHousePacket: '',
                                inHouseQuantity: ''
                            }]
                        }];
                    }
                } else {
                    const selectedLc = lcRecords.find(lc => lc.lcNo === value);
                    if (selectedLc) {
                        newData.port = selectedLc.port || '';
                        newData.importer = selectedLc.importerName || '';
                        newData.exporter = selectedLc.exporterName || '';
 
                        if (!editingId) {
                            const resolvedName = resolveProductName(selectedLc.productName);
                            newData.productEntries = [{
                                isMultiBrand: true,
                                productName: resolvedName,
                                truckNo: '',
                                brandEntries: [{
                                    invoiceNo: '',
                                    brand: '',
                                    purchasedPrice: '',
                                    packet: '',
                                    packetSize: '',
                                    quantity: '',
                                    unit: 'kg',
                                    sweepedPacket: '',
                                    sweepedQuantity: '',
                                    inHousePacket: '',
                                    inHouseQuantity: ''
                                }]
                            }];
                        } else if (!isSameLc(prev.lcNo, value)) {
                            newData.productEntries = (newData.productEntries || []).map(p => ({
                                ...p,
                                brandEntries: (p.brandEntries || []).map(be => ({ ...be, matchedCogId: '' }))
                            }));
                        }
                    }
                }
            }

            // Re-calculate costs using the central logic
            if (field === 'indianCnF' || field === 'bdCnF' || field === 'port' || field === 'importer' || field === 'exporter' || field === 'lcNo') {
                const summaries = calculateSummaries(newData.productEntries, newData);
                return { ...newData, ...summaries };
            }

            return newData;
        });
        setActiveDropdown(null);
        setHighlightedIndex(-1);
    };

    const handleProductSelect = (pIndex, productName) => {
        setStockFormData(prev => {
            const updatedProducts = [...prev.productEntries];
            updatedProducts[pIndex] = { ...updatedProducts[pIndex], productName };

            // In Single mode, auto-fill the brand to match the product
            if (!updatedProducts[pIndex].isMultiBrand && updatedProducts[pIndex].brandEntries[0]) {
                const brandEntry = { ...updatedProducts[pIndex].brandEntries[0], brand: productName };
                updatedProducts[pIndex].brandEntries = [brandEntry];
            }

            const summaries = calculateSummaries(updatedProducts);
            return {
                ...prev,
                productEntries: updatedProducts,
                ...summaries
            };
        });
        setActiveDropdown(null);
    };

    const handleDropdownKeyDown = (e, dropdownId, onSelect, fieldOrValue, options = []) => {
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
                const value = typeof selected === 'object' ? (selected.invoiceNo || selected.lcNo || selected.name || selected.whName || selected.port || selected.brand || selected.value || selected.bankName || selected.ipNumber || selected) : selected;
                onSelect(fieldOrValue, value, selected);
                setHighlightedIndex(-1);
            } else {
                setActiveDropdown(null);
            }
        } else if (e.key === 'Escape') {
            setActiveDropdown(null);
        }
    };

    const handleStockSubmit = async (e) => {
        e.preventDefault();
        const isEditing = !!editingId;
        const isRequested = (stockFormData.status || '').toLowerCase().includes('requested');
        const curUser = (currentUser?.username || '').trim().toLowerCase();
        const curName = (currentUser?.name || '').trim().toLowerCase();
        const reqUser = (stockFormData.requestedByUsername || '').trim().toLowerCase();
        const reqName = (stockFormData.requestedBy || '').trim().toLowerCase();
        const isOwner = isRequested && (
            (reqUser && (reqUser === curUser || (curName && reqUser === curName))) ||
            (reqName && (reqName === curUser || (curName && reqName === curName)))
        );
        const hasAccess = isEditing ? (canEdit || isOwner) : canAdd;
        if (!hasAccess) {
            alert(`Forbidden: You do not have permission to ${isEditing ? 'edit' : 'add'} LC Receive records`);
            return;
        }
        setValidationErrors([]);

        // Detailed manual validation
        const errors = [];
        if (!stockFormData.lcNo) errors.push("LC Number is required");
        if (!stockFormData.port) errors.push("Port is required");
        if (!stockFormData.importer) errors.push("Importer is required");
        if (!stockFormData.warehouse) errors.push("Warehouse is required");

        stockFormData.productEntries.forEach((p, pIdx) => {
            const prodLabel = p.productName || `Product #${pIdx + 1}`;
            if (!p.productName) errors.push(`Product Name is required for entry #${pIdx + 1}`);

            p.brandEntries.forEach((b, bIdx) => {
                const brandLabel = b.brand || `Brand #${bIdx + 1}`;

                // For Single mode, auto-fallback brand if empty
                if (!p.isMultiBrand && !b.brand) b.brand = p.productName;

                // if (!b.brand) errors.push(`${prodLabel}: Brand is required for entry #${bIdx + 1}`);

                // Packet Size is only required in Multi mode
                if (p.isMultiBrand && !b.packetSize) {
                    errors.push(`${prodLabel} (${brandLabel}): Size is required`);
                }

                if (b.packet === '' || isNaN(parseFloat(b.packet))) {
                    // Only require packet if it's multi mode or if weight isn't primary
                    if (p.isMultiBrand) {
                        errors.push(`${prodLabel} (${brandLabel}): Packet count is required`);
                    }
                }
            });
        });

        if (errors.length > 0) {
            setValidationErrors(errors);
            setSubmitStatus('error');
            setTimeout(() => setSubmitStatus(null), 5000);
            return;
        }

        setIsSubmitting(true);
        setSubmitStatus(null);

        try {
            if (editingId) {
                const originalIds = stockFormData.originalIds || [editingId];
                const validIds = new Set();
                const promises = [];

                for (let i = 0; i < stockFormData.productEntries.length; i++) {
                    const product = stockFormData.productEntries[i];
                    for (let j = 0; j < product.brandEntries.length; j++) {
                        const brandEntry = product.brandEntries[j];

                        const recordData = {
                            date: stockFormData.date,
                            lcNo: stockFormData.lcNo,
                            port: stockFormData.port,
                            importer: stockFormData.importer,
                            exporter: stockFormData.exporter,
                            indianCnF: stockFormData.indianCnF,
                            indCnFCost: stockFormData.indCnFCost,
                            bdCnF: stockFormData.bdCnF,
                            bdCnFCost: stockFormData.bdCnFCost,
                            billOfEntry: stockFormData.billOfEntry,
                            totalLcTruck: stockFormData.totalLcTruck,
                            totalLcQuantity: stockFormData.totalLcQuantity,
                            status: stockFormData.status,
                            warehouse: stockFormData.warehouse,
                            entryBy: stockFormData.entryBy || (currentUser ? (currentUser.employeeId || currentUser.username || currentUser.id || '') : ''),
                            entryByName: stockFormData.entryByName || (currentUser ? (currentUser.name || currentUser.nameEn || currentUser.username || '') : ''),
                            requestedBy: stockFormData.requestedBy || (currentUser ? (currentUser.name || currentUser.username || '') : ''),
                            requestedByUsername: stockFormData.requestedByUsername || (currentUser ? currentUser.username : ''),
                            productName: product.productName,
                            truckNo: product.truckNo,
                            invoiceNo: brandEntry.invoiceNo || '',
                            brand: brandEntry.brand,
                            purchasedPrice: brandEntry.purchasedPrice,
                            packet: brandEntry.packet,
                            packetSize: brandEntry.packetSize,
                            quantity: brandEntry.quantity,
                            unit: brandEntry.unit,
                            sweepedPacket: brandEntry.sweepedPacket,
                            sweepedQuantity: brandEntry.sweepedQuantity,
                            inHousePacket: brandEntry.inHousePacket,
                            inHouseQuantity: brandEntry.inHouseQuantity,
                            totalInHousePacket: brandEntry.inHousePacket,
                            totalInHouseQuantity: brandEntry.inHouseQuantity,
                            invoiceQty: brandEntry.invoiceQty !== undefined ? brandEntry.invoiceQty : '',
                            matchedCogId: brandEntry.matchedCogId || ''
                        };

                        if (brandEntry._id) {
                            validIds.add(brandEntry._id);
                            promises.push(axios.put(`${API_BASE_URL}/api/stock/${brandEntry._id}`, recordData));
                        } else {
                            promises.push(axios.post(`${API_BASE_URL}/api/stock`, recordData));
                        }
                    }
                }

                const idsToDelete = originalIds.filter(id => !validIds.has(id));
                idsToDelete.forEach(id => {
                    promises.push(axios.delete(`${API_BASE_URL}/api/stock/${id}`));
                });

                await Promise.all(promises);

            } else {
                const newRecords = [];
                stockFormData.productEntries.forEach(product => {
                    product.brandEntries.forEach(brandEntry => {
                        newRecords.push({
                            date: stockFormData.date,
                            lcNo: stockFormData.lcNo,
                            port: stockFormData.port,
                            importer: stockFormData.importer,
                            exporter: stockFormData.exporter,
                            indianCnF: stockFormData.indianCnF,
                            indCnFCost: stockFormData.indCnFCost,
                            bdCnF: stockFormData.bdCnF,
                            bdCnFCost: stockFormData.bdCnFCost,
                            billOfEntry: stockFormData.billOfEntry,
                            totalLcTruck: stockFormData.totalLcTruck,
                            totalLcQuantity: stockFormData.totalLcQuantity,
                            status: stockFormData.status,
                            warehouse: stockFormData.warehouse,
                            entryBy: stockFormData.entryBy || (currentUser ? (currentUser.employeeId || currentUser.username || currentUser.id || '') : ''),
                            entryByName: stockFormData.entryByName || (currentUser ? (currentUser.name || currentUser.nameEn || currentUser.username || '') : ''),
                            requestedBy: stockFormData.requestedBy || (currentUser ? (currentUser.name || currentUser.username || '') : ''),
                            requestedByUsername: stockFormData.requestedByUsername || (currentUser ? currentUser.username : ''),
                            productName: product.productName,
                            truckNo: product.truckNo,
                            invoiceNo: brandEntry.invoiceNo || '',
                            brand: brandEntry.brand,
                            purchasedPrice: brandEntry.purchasedPrice,
                            packet: brandEntry.packet,
                            packetSize: brandEntry.packetSize,
                            quantity: brandEntry.quantity,
                            unit: brandEntry.unit,
                            sweepedPacket: brandEntry.sweepedPacket,
                            sweepedQuantity: brandEntry.sweepedQuantity,
                            inHousePacket: brandEntry.inHousePacket,
                            inHouseQuantity: brandEntry.inHouseQuantity,
                            totalInHousePacket: brandEntry.inHousePacket,
                            totalInHouseQuantity: brandEntry.inHouseQuantity,
                            invoiceQty: brandEntry.invoiceQty !== undefined ? brandEntry.invoiceQty : '',
                            matchedCogId: brandEntry.matchedCogId || ''
                        });
                    });
                });

                const createPromises = newRecords.map(record =>
                    axios.post(`${API_BASE_URL}/api/stock`, { data: encryptData(record) })
                );

                await Promise.all(createPromises);
            }

            const savedLcNo = stockFormData.lcNo;
            const savedId = editingId;
            const isEditing = !!editingId;
            const currentStockFormData = { ...stockFormData };

            resetStockForm();
            setShowStockForm(false);
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            if (fetchStockRecords) fetchStockRecords();
            fetchDirectStockRecords(true);
            fetchWarehouses();
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'stock', action: isEditing ? 'update' : 'create' } }));
            if (savedLcNo || savedId) {
                setLocalHighlightId(savedLcNo || savedId);
                setTimeout(() => setLocalHighlightId(null), 6000);
            }

            (async () => {
                try {
                    if (addNotification && !isEditing) {
                        const now = new Date();
                        const day = String(now.getDate()).padStart(2, '0');
                        const month = String(now.getMonth() + 1).padStart(2, '0');
                        const year = now.getFullYear();
                        const dateStr = `${day}/${month}/${year}`;
                        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const employeeName = currentUser?.name || currentUser?.username || 'An employee';

                        await addNotification(
                            'New LC Received',
                            `${dateStr} | ${timeStr} | ${employeeName} has requested new lc receive entry (${currentStockFormData.lcNo})`,
                            ['admin', 'incharge', 'sales manager'],
                            [],
                            false,
                            'lc-entry-section'
                        );
                    } else if (addNotification && isEditing && (currentStockFormData.status || '').toLowerCase().includes('requested')) {
                        const now = new Date();
                        const day = String(now.getDate()).padStart(2, '0');
                        const month = String(now.getMonth() + 1).padStart(2, '0');
                        const year = now.getFullYear();
                        const dateStr = `${day}/${month}/${year}`;
                        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const employeeName = currentUser?.name || currentUser?.username || 'An employee';

                        // Identify what changed
                        const originalRecord = (effectiveLcReceiveRecords || lcReceiveRecords).find(r => r._id === savedId || (r.allIds && r.allIds.includes(savedId)));
                        const changes = [];
                        if (originalRecord) {
                            if (originalRecord.date !== currentStockFormData.date) changes.push('Date');
                            if (originalRecord.lcNo !== currentStockFormData.lcNo) changes.push('LC No');
                            if (originalRecord.port !== currentStockFormData.port) changes.push('Port');
                            if (originalRecord.importer !== currentStockFormData.importer) changes.push('Importer');
                            if (originalRecord.exporter !== currentStockFormData.exporter) changes.push('Exporter');
                            if (originalRecord.warehouse !== currentStockFormData.warehouse) changes.push('Warehouse');
                            if (originalRecord.status !== currentStockFormData.status) changes.push('Status');

                            // Check for product/brand related changes (Price, Packet, Qty)
                            const originalEntries = originalRecord.entries || [originalRecord];
                            const currentEntries = [];
                            currentStockFormData.productEntries.forEach(p => {
                                p.brandEntries.forEach(b => {
                                    currentEntries.push({ ...p, ...b });
                                });
                            });

                            let priceChanged = false;
                            let packetChanged = false;
                            let quantityChanged = false;
                            let productStructureChanged = false;

                            if (originalEntries.length !== currentEntries.length) {
                                productStructureChanged = true;
                            } else {
                                for (let i = 0; i < currentEntries.length; i++) {
                                    const cur = currentEntries[i];
                                    const orig = originalEntries[i];
                                    if (parseFloat(cur.purchasedPrice) !== parseFloat(orig.purchasedPrice)) priceChanged = true;
                                    if (parseFloat(cur.packet) !== parseFloat(orig.packet)) packetChanged = true;
                                    if (parseFloat(cur.quantity) !== parseFloat(orig.quantity)) quantityChanged = true;
                                    if (cur.productName !== orig.productName || cur.brand !== orig.brand) productStructureChanged = true;
                                }
                            }

                            if (priceChanged) changes.push('Price');
                            if (packetChanged) changes.push('Packet');
                            if (quantityChanged) changes.push('Quantity');
                            if (productStructureChanged) changes.push('Products/Brands');
                        }

                        const changeText = changes.length > 0 ? ` (Changes: ${changes.join(', ')})` : '';

                        // Recipients: Admins, Managers, and the Original Requester
                        const targetRoles = ['admin', 'incharge', 'sales manager'];
                        const targetUsers = [];
                        if (currentStockFormData.requestedByUsername) targetUsers.push(currentStockFormData.requestedByUsername);
                        if (!targetUsers.includes('admin')) targetUsers.push('admin');

                        await addNotification(
                            'LC Receive Entry Updated',
                            `${dateStr} | ${timeStr} | ${employeeName} has edited the requested LC receive entry (${currentStockFormData.lcNo})${changeText}`,
                            targetRoles,
                            targetUsers,
                            false,
                            'lc-entry-section'
                        );
                    }
                } catch (notifErr) {
                    console.error('Error sending LC receive notification:', notifErr);
                }
            })();

        } catch (error) {
            console.error("Error submitting stock:", error);
            setSubmitStatus('error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleEditInternal = (type, record) => {
        // Use either _id (single) or the first id from the group (grouped) to mark as editing
        const editId = record._id || (record.allIds && record.allIds[0]);
        setEditingId(editId);

        const isGrouped = record.entries && Array.isArray(record.entries);

        if (isGrouped) {
            // Group the entries by productName AND truckNo to correctly restore multi-product LC receives
            // If they have different truck numbers, they should be distinct product blocks (Single Mode)
            // If they share the same truck number, they are likely brands under the same product block (Multi Mode)
            const entriesByProduct = record.entries.reduce((acc, e) => {
                const pName = e.productName || '';
                const tNo = e.truckNo || '';
                const key = `${pName}|${tNo}`;
                if (!acc[key]) acc[key] = [];
                acc[key].push(e);
                return acc;
            }, {});

            const formProductEntries = Object.keys(entriesByProduct).map(key => {
                const prodEntries = entriesByProduct[key];
                const pName = prodEntries[0]?.productName || '';

                // It is multi-brand if there are multiple entries.
                // If there's only 1 entry, it is SINGLE mode if the brand is empty, a hyphen, OR exactly matches the product name.
                let isMulti = false;
                if (prodEntries.length > 1) {
                    isMulti = true;
                } else if (prodEntries.length === 1) {
                    const b = (prodEntries[0].brand || '').trim().toLowerCase();
                    const p = pName.trim().toLowerCase();
                    if (b !== '-' && b !== '' && b !== p) {
                        isMulti = true;
                    }
                }

                return {
                    isMultiBrand: isMulti,
                    productName: resolveProductName(pName),
                    truckNo: prodEntries[0]?.truckNo || '',
                    brandEntries: prodEntries.map(e => {
                        const entryLc = e.lcNo || record.lcNo || '';
                        const eCogId = String(e.matchedCogId || '').trim();
                        const eInv = String(e.invoiceNo || '').trim().toLowerCase();
                        const recProd = resolveProductName(pName || '').trim().toLowerCase();
                        const matchedCog = (eCogId && (costOfGoods || []).find(cog =>
                            String(cog._id) === eCogId && (!entryLc || !cog.lcNo || isSameLc(cog.lcNo, entryLc))
                        )) || (eInv && entryLc ? (costOfGoods || []).find(cog => {
                            const lcMatch = isSameLc(cog.lcNo, entryLc);
                            const invoiceMatch = String(cog.invoiceNo || '').trim().toLowerCase() === eInv;
                            const cogProd = resolveProductName(cog.product || '').trim().toLowerCase();
                            const prodMatch = !recProd || !cogProd || cogProd === recProd;
                            const brandMatch = !e.brand || !cog.brand || String(cog.brand).trim().toLowerCase() === String(e.brand).trim().toLowerCase();
                            return lcMatch && invoiceMatch && prodMatch && brandMatch;
                        }) : null) || (eInv && entryLc ? (costOfGoods || []).find(cog => {
                            const lcMatch = isSameLc(cog.lcNo, entryLc);
                            const invoiceMatch = String(cog.invoiceNo || '').trim().toLowerCase() === eInv;
                            return lcMatch && invoiceMatch;
                        }) : null);
                        const invQty = e.invoiceQty !== undefined && e.invoiceQty !== '' ? e.invoiceQty : (matchedCog ? (parseFloat(matchedCog.quantity) || '') : '');
                        const costing = matchedCog ? getCogCostingDetails(matchedCog) : null;
                        const priceVal = costing?.price ? costing.price : (e.purchasedPrice || '');

                        return {
                            _id: e._id,
                            invoiceNo: e.invoiceNo || '',
                            brand: e.brand,
                            purchasedPrice: priceVal,
                            packet: e.packet,
                            packetSize: e.packetSize,
                            quantity: e.quantity,
                            unit: e.unit,
                            sweepedPacket: e.sweepedPacket,
                            sweepedQuantity: e.sweepedQuantity,
                            inHousePacket: e.inHousePacket,
                            inHouseQuantity: e.inHouseQuantity,
                            invoiceQty: invQty,
                            matchedCogId: matchedCog?._id || ''
                        };
                    })
                };
            });

            setStockFormData({
                date: record.date || new Date().toISOString().split('T')[0],
                lcNo: record.lcNo,
                port: record.port,
                importer: record.importer,
                exporter: record.exporter,
                indianCnF: record.indianCnF,
                indCnFCost: record.indCnFCost,
                bdCnF: record.bdCnF,
                bdCnFCost: record.bdCnFCost,
                billOfEntry: record.billOfEntry,
                totalLcTruck: record.totalLcTruck,
                totalLcQuantity: record.totalLcQuantity,
                status: record.status,
                warehouse: record.warehouse || record.entries?.[0]?.warehouse || '',
                requestedBy: record.entries?.[0]?.requestedBy || '',
                requestedByUsername: record.entries?.[0]?.requestedByUsername || '',
                productEntries: formProductEntries,
                originalIds: record.allIds
            });

            // Set the search query for the warehouse search box so it's not visually empty
            if (record.warehouse || record.entries?.[0]?.warehouse) {
                setWhSearchQuery(record.warehouse || record.entries?.[0]?.warehouse);
            } else {
                setWhSearchQuery('');
            }

        } else {
            setStockFormData({
                date: record.date || new Date().toISOString().split('T')[0],
                lcNo: record.lcNo,
                port: record.port,
                importer: record.importer,
                exporter: record.exporter,
                indianCnF: record.indianCnF,
                indCnFCost: record.indCnFCost,
                bdCnF: record.bdCnF,
                bdCnFCost: record.bdCnFCost,
                billOfEntry: record.billOfEntry,
                totalLcTruck: record.totalLcTruck,
                totalLcQuantity: record.totalLcQuantity,
                status: record.status,
                warehouse: record.warehouse || '',
                requestedBy: record.requestedBy || '',
                requestedByUsername: record.requestedByUsername || '',
                originalIds: record.allIds || [record._id],
                productEntries: [{
                    isMultiBrand: false,
                    productName: resolveProductName(record.productName),
                    truckNo: record.truckNo,
                    brandEntries: [(() => {
                        const recLc = record.lcNo || '';
                        const recCogId = String(record.matchedCogId || '').trim();
                        const recInv = String(record.invoiceNo || '').trim().toLowerCase();
                        const recProd = resolveProductName(record.productName || '').trim().toLowerCase();
                        const matchedCog = (recCogId && (costOfGoods || []).find(cog =>
                            String(cog._id) === recCogId && (!recLc || !cog.lcNo || isSameLc(cog.lcNo, recLc))
                        )) || (recInv && recLc ? (costOfGoods || []).find(cog => {
                            const lcMatch = isSameLc(cog.lcNo, recLc);
                            const invoiceMatch = String(cog.invoiceNo || '').trim().toLowerCase() === recInv;
                            const cogProd = resolveProductName(cog.product || '').trim().toLowerCase();
                            const prodMatch = !recProd || !cogProd || cogProd === recProd;
                            const brandMatch = !record.brand || !cog.brand || String(cog.brand).trim().toLowerCase() === String(record.brand).trim().toLowerCase();
                            return lcMatch && invoiceMatch && prodMatch && brandMatch;
                        }) : null) || (recInv && recLc ? (costOfGoods || []).find(cog => {
                            const lcMatch = isSameLc(cog.lcNo, recLc);
                            const invoiceMatch = String(cog.invoiceNo || '').trim().toLowerCase() === recInv;
                            return lcMatch && invoiceMatch;
                        }) : null);
                        const costing = matchedCog ? getCogCostingDetails(matchedCog) : null;
                        const priceVal = costing?.price ? costing.price : (record.purchasedPrice || '');
                        const invQty = record.invoiceQty !== undefined && record.invoiceQty !== '' ? record.invoiceQty : (matchedCog ? (parseFloat(matchedCog.quantity) || '') : '');

                        return {
                            _id: record._id,
                            invoiceNo: record.invoiceNo || '',
                            brand: record.brand,
                            purchasedPrice: priceVal,
                            packet: record.packet,
                            packetSize: record.packetSize,
                            quantity: record.quantity,
                            unit: record.unit,
                            sweepedPacket: record.sweepedPacket,
                            sweepedQuantity: record.sweepedQuantity,
                            inHousePacket: record.inHousePacket,
                            inHouseQuantity: record.inHouseQuantity,
                            invoiceQty: invQty,
                            matchedCogId: matchedCog?._id || ''
                        };
                    })()]
                }]
            });
            // Set the search query for the warehouse search box
            setWhSearchQuery(record.warehouse || '');
        }
        setShowStockForm(true);
    };

    const handleStatusUpdate = async (record, newStatus) => {
        try {
            const ids = record.allIds || record.ids || (record._id ? [record._id] : []);
            const idSet = new Set(ids);
            const actionBy = currentUser ? (currentUser.name || currentUser.username || '') : '';

            // Record status update in anti-rollback ref
            ids.forEach(id => {
                recentStatusUpdatesRef.current.set(String(id).trim(), {
                    status: newStatus,
                    acceptedBy: newStatus === 'In Stock' ? actionBy : undefined,
                    approvedBy: newStatus === 'In Stock' ? actionBy : undefined,
                    approvedByUsername: newStatus === 'In Stock' ? (currentUser?.username || '') : undefined,
                    rejectedBy: newStatus === 'Rejected' ? actionBy : undefined,
                    time: Date.now()
                });
            });

            // Instant optimistic update (0ms UI response)
            setLocalStockRecords(prev => (prev || []).map(r => idSet.has(r._id) ? {
                ...r,
                status: newStatus,
                ...(newStatus === 'In Stock' ? { acceptedBy: actionBy, approvedBy: actionBy, approvedByUsername: currentUser?.username || '' } : {}),
                ...(newStatus === 'Rejected' ? { rejectedBy: actionBy } : {})
            } : r));

            if (typeof setAllStockRecords === 'function') {
                setAllStockRecords(prev => (prev || []).map(r => idSet.has(r._id) ? {
                    ...r,
                    status: newStatus,
                    ...(newStatus === 'In Stock' ? { acceptedBy: actionBy, approvedBy: actionBy, approvedByUsername: currentUser?.username || '' } : {}),
                    ...(newStatus === 'Rejected' ? { rejectedBy: actionBy } : {})
                } : r));
            }
            queryClient.setQueryData(['stock'], (old = []) =>
                Array.isArray(old) ? old.map(r => idSet.has(r._id) ? {
                    ...r,
                    status: newStatus,
                    ...(newStatus === 'In Stock' ? { acceptedBy: actionBy, approvedBy: actionBy, approvedByUsername: currentUser?.username || '' } : {}),
                    ...(newStatus === 'Rejected' ? { rejectedBy: actionBy } : {})
                } : r) : []
            );
            if (refreshPendingIndicators) refreshPendingIndicators();

            const promises = ids.map(id => {
                const originalRecord = (effectiveStockRecords || stockRecords).find(r => r._id === id);
                if (!originalRecord) return null;

                const { _id, createdAt, __v, ...rest } = originalRecord;
                const updatedData = {
                    ...rest,
                    status: newStatus,
                    ...(newStatus === 'In Stock' ? { acceptedBy: actionBy, approvedBy: actionBy, approvedByUsername: currentUser?.username || '' } : {}),
                    ...(newStatus === 'Rejected' ? { rejectedBy: actionBy } : {})
                };
                return axios.put(`${API_BASE_URL}/api/stock/${id}`, { data: encryptData(updatedData) });
            }).filter(Boolean);

            await Promise.all(promises);
            fetchDirectStockRecords(true);
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'stock', action: 'status_update' } }));

            (async () => {
                try {
                    // Send notification to the original requester
                    if (addNotification && record.entries && record.entries[0]) {
                        const firstEntry = record.entries[0];
                        const requesterUsername = firstEntry.requestedByUsername;

                        if (requesterUsername) {
                            const now = new Date();
                            const day = String(now.getDate()).padStart(2, '0');
                            const month = String(now.getMonth() + 1).padStart(2, '0');
                            const year = now.getFullYear();
                            const dateStr = `${day}/${month}/${year}`;
                            const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                            const adminName = currentUser?.name || currentUser?.username || 'Admin';

                            const statusLabel = newStatus === 'In Stock' ? 'Accepted' : newStatus;
                            const actionLabel = newStatus === 'In Stock' ? 'accepted' : 'rejected';
                            const requesterName = firstEntry.requestedBy || firstEntry.requestedByUsername || 'an employee';

                            // Notify Admins, Managers, and the Original Requester
                            const targetRoles = ['admin', 'incharge', 'sales manager'];
                            const targetUsers = [requesterUsername];
                            if (!targetUsers.includes('admin')) targetUsers.push('admin');

                            await addNotification(
                                `LC Receive ${statusLabel}`,
                                `${dateStr} | ${timeStr} | ${adminName} has ${actionLabel} the LC receive entry (${firstEntry.lcNo}) requested by ${requesterName}`,
                                targetRoles,
                                targetUsers,
                                false,
                                'lc-entry-section'
                            );
                        }
                    }

                    queryClient.invalidateQueries({ queryKey: ['stock'] });
                    queryClient.invalidateQueries({ queryKey: ['warehouses'] });
                    if (refreshPendingIndicators) refreshPendingIndicators();
                } catch (bgErr) {
                    console.error('Error in background LCReceive post-status-update:', bgErr);
                }
            })();
        } catch (error) {
            console.error(`Error updating status to ${newStatus}:`, error);
            alert(`Failed to update status to ${newStatus}`);
        }
    };

    const handleToggleItem = (e, groupedKey) => {
        if (e && e.stopPropagation) e.stopPropagation();
        if (!groupedKey) return;

        if (toggleSelection) {
            toggleSelection(groupedKey);
        } else {
            const newSet = new Set(selectedItems);
            if (newSet.has(groupedKey)) {
                newSet.delete(groupedKey);
            } else {
                newSet.add(groupedKey);
            }
            setSelectedItems(newSet);
            if (setIsSelectionMode) {
                setIsSelectionMode(newSet.size > 0);
            }
        }
    };

    const executeBulkAccept = async (recordsToAccept) => {
        try {
            setIsSubmitting(true);
            setConfirmModalConfig(null);

            const actionBy = currentUser ? (currentUser.name || currentUser.username || '') : '';
            const actionUsername = currentUser?.username || '';

            const allTargetIds = new Set();
            recordsToAccept.forEach(r => (r.allIds || r.ids || (r._id ? [r._id] : [])).forEach(id => allTargetIds.add(id)));

            // Record status update in anti-rollback ref
            allTargetIds.forEach(id => {
                recentStatusUpdatesRef.current.set(String(id).trim(), {
                    status: 'In Stock',
                    acceptedBy: actionBy,
                    approvedBy: actionBy,
                    approvedByUsername: actionUsername,
                    time: Date.now()
                });
            });

            // Instant optimistic update
            setLocalStockRecords(prev => (prev || []).map(r => allTargetIds.has(r._id) ? {
                ...r,
                status: 'In Stock',
                acceptedBy: actionBy,
                approvedBy: actionBy,
                approvedByUsername: actionUsername
            } : r));

            if (typeof setAllStockRecords === 'function') {
                setAllStockRecords(prev => (prev || []).map(r => allTargetIds.has(r._id) ? {
                    ...r,
                    status: 'In Stock',
                    acceptedBy: actionBy,
                    approvedBy: actionBy,
                    approvedByUsername: actionUsername
                } : r));
            }
            queryClient.setQueryData(['stock'], (old = []) =>
                Array.isArray(old) ? old.map(r => allTargetIds.has(r._id) ? {
                    ...r,
                    status: 'In Stock',
                    acceptedBy: actionBy,
                    approvedBy: actionBy,
                    approvedByUsername: actionUsername
                } : r) : []
            );
            if (refreshPendingIndicators) refreshPendingIndicators();

            const promises = [];
            const notifPromises = [];
            for (const record of recordsToAccept) {
                const ids = record.allIds || record.ids || [];
                for (const id of ids) {
                    const originalRecord = (effectiveStockRecords || stockRecords).find(r => r._id === id);
                    if (!originalRecord) continue;

                    const { _id, createdAt, __v, ...rest } = originalRecord;
                    const updatedData = {
                        ...rest,
                        status: 'In Stock',
                        acceptedBy: actionBy,
                        approvedBy: actionBy,
                        approvedByUsername: actionUsername
                    };
                    promises.push(axios.put(`${API_BASE_URL}/api/stock/${id}`, { data: encryptData(updatedData) }));
                }

                if (addNotification && record.entries && record.entries[0]) {
                    const firstEntry = record.entries[0];
                    const requesterUsername = firstEntry.requestedByUsername;

                    if (requesterUsername) {
                        const now = new Date();
                        const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
                        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const adminName = currentUser?.name || currentUser?.username || 'Admin';
                        const requesterName = firstEntry.requestedBy || firstEntry.requestedByUsername || 'an employee';

                        const targetRoles = ['admin', 'incharge', 'sales manager'];
                        const targetUsers = [requesterUsername];
                        if (!targetUsers.includes('admin')) targetUsers.push('admin');

                        notifPromises.push(
                            addNotification(
                                `LC Receive Accepted`,
                                `${dateStr} | ${timeStr} | ${adminName} has accepted the LC receive entry (${firstEntry.lcNo || ''}) requested by ${requesterName}`,
                                targetRoles,
                                targetUsers,
                                false,
                                'lc-entry-section'
                            )
                        );
                    }
                }
            }

            await Promise.all(promises);
            Promise.all(notifPromises).catch(e => console.error('Bulk accept notification error:', e));

            setSelectedItems(new Set());
            if (setIsSelectionMode) setIsSelectionMode(false);
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            if (fetchStockRecords) fetchStockRecords();
            fetchDirectStockRecords(true);
            fetchWarehouses();
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'stock', action: 'bulk_accept' } }));
            if (refreshPendingIndicators) refreshPendingIndicators();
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

        // Search across all records (including requested ones) for selected items in 'Requested' status
        const requestedSelectedRecords = (effectiveLcReceiveRecords || lcReceiveRecords).filter(item => {
            const groupedKey = getLCReceiveGroupKey(item);
            const isSelected = selectedItems.has(groupedKey) || selectedItems.has(item._id);
            const isReq = (item.status || '').toLowerCase().includes('requested') && (item.status || '').toLowerCase() !== 'rejected';
            return isSelected && isReq;
        });

        const recordsToAcceptMap = requestedSelectedRecords.reduce((acc, item) => {
            const groupedKey = getLCReceiveGroupKey(item);
            if (!acc[groupedKey]) {
                acc[groupedKey] = {
                    groupedKey,
                    date: item.date,
                    lcNo: item.lcNo,
                    entries: [],
                    allIds: []
                };
            }
            acc[groupedKey].entries.push(item);
            acc[groupedKey].allIds.push(item._id);
            return acc;
        }, {});
        const recordsToAccept = Object.values(recordsToAcceptMap);

        if (recordsToAccept.length === 0) {
            setConfirmModalConfig({
                title: 'No Pending Requests Selected',
                message: requestedCount > 0 
                    ? `The selected items are already In Stock. You have ${requestedCount} pending request(s) waiting for approval.`
                    : 'The selected items are already In Stock and there are no pending requests.',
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
            message: `Are you sure you want to accept ${recordsToAccept.length} selected LC Receive request(s)?`,
            type: 'success',
            confirmText: 'Accept Selected',
            cancelText: 'Cancel',
            onConfirm: () => executeBulkAccept(recordsToAccept),
            onClose: () => setConfirmModalConfig(null)
        });
    };

    const executeBulkReject = async (recordsToReject) => {
        try {
            setIsSubmitting(true);
            setConfirmModalConfig(null);

            const actionBy = currentUser ? (currentUser.name || currentUser.username || '') : '';

            const allTargetIds = new Set();
            recordsToReject.forEach(r => (r.allIds || r.ids || (r._id ? [r._id] : [])).forEach(id => allTargetIds.add(id)));

            // Record status update in anti-rollback ref
            allTargetIds.forEach(id => {
                recentStatusUpdatesRef.current.set(String(id).trim(), {
                    status: 'Rejected',
                    rejectedBy: actionBy,
                    time: Date.now()
                });
            });

            // Instant optimistic update
            setLocalStockRecords(prev => (prev || []).map(r => allTargetIds.has(r._id) ? {
                ...r,
                status: 'Rejected',
                rejectedBy: actionBy
            } : r));

            if (typeof setAllStockRecords === 'function') {
                setAllStockRecords(prev => (prev || []).map(r => allTargetIds.has(r._id) ? {
                    ...r,
                    status: 'Rejected',
                    rejectedBy: actionBy
                } : r));
            }
            queryClient.setQueryData(['stock'], (old = []) =>
                Array.isArray(old) ? old.map(r => allTargetIds.has(r._id) ? {
                    ...r,
                    status: 'Rejected',
                    rejectedBy: actionBy
                } : r) : []
            );
            if (refreshPendingIndicators) refreshPendingIndicators();

            const promises = [];
            const notifPromises = [];
            for (const record of recordsToReject) {
                const ids = record.allIds || record.ids || [];
                for (const id of ids) {
                    const originalRecord = (effectiveStockRecords || stockRecords).find(r => r._id === id);
                    if (!originalRecord) continue;

                    const { _id, createdAt, __v, ...rest } = originalRecord;
                    const updatedData = {
                        ...rest,
                        status: 'Rejected',
                        rejectedBy: actionBy
                    };
                    promises.push(axios.put(`${API_BASE_URL}/api/stock/${id}`, { data: encryptData(updatedData) }));
                }

                if (addNotification && record.entries && record.entries[0]) {
                    const firstEntry = record.entries[0];
                    const requesterUsername = firstEntry.requestedByUsername;

                    if (requesterUsername) {
                        const now = new Date();
                        const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
                        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const adminName = currentUser?.name || currentUser?.username || 'Admin';
                        const requesterName = firstEntry.requestedBy || firstEntry.requestedByUsername || 'an employee';

                        const targetRoles = ['admin', 'incharge', 'sales manager'];
                        const targetUsers = [requesterUsername];
                        if (!targetUsers.includes('admin')) targetUsers.push('admin');

                        notifPromises.push(
                            addNotification(
                                `LC Receive Rejected`,
                                `${dateStr} | ${timeStr} | ${adminName} has rejected the LC receive entry (${firstEntry.lcNo || ''}) requested by ${requesterName}`,
                                targetRoles,
                                targetUsers,
                                false,
                                'lc-entry-section'
                            )
                        );
                    }
                }
            }

            await Promise.all(promises);
            Promise.all(notifPromises).catch(e => console.error('Bulk reject notification error:', e));

            setSelectedItems(new Set());
            if (setIsSelectionMode) setIsSelectionMode(false);
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            if (fetchStockRecords) fetchStockRecords();
            fetchDirectStockRecords(true);
            fetchWarehouses();
            window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { module: 'stock', action: 'bulk_reject' } }));
            if (refreshPendingIndicators) refreshPendingIndicators();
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

        const requestedSelectedRecords = (effectiveLcReceiveRecords || lcReceiveRecords).filter(item => {
            const groupedKey = getLCReceiveGroupKey(item);
            const isSelected = selectedItems.has(groupedKey) || selectedItems.has(item._id);
            const isReq = (item.status || '').toLowerCase().includes('requested') && (item.status || '').toLowerCase() !== 'rejected';
            return isSelected && isReq;
        });

        const recordsToRejectMap = requestedSelectedRecords.reduce((acc, item) => {
            const groupedKey = getLCReceiveGroupKey(item);
            if (!acc[groupedKey]) {
                acc[groupedKey] = {
                    groupedKey,
                    date: item.date,
                    lcNo: item.lcNo,
                    entries: [],
                    allIds: []
                };
            }
            acc[groupedKey].entries.push(item);
            acc[groupedKey].allIds.push(item._id);
            return acc;
        }, {});
        const recordsToReject = Object.values(recordsToRejectMap);

        if (recordsToReject.length === 0) {
            setConfirmModalConfig({
                title: 'No Pending Requests Selected',
                message: requestedCount > 0 
                    ? `The selected items are already In Stock. You have ${requestedCount} pending request(s) waiting for approval.`
                    : 'The selected items are already In Stock and there are no pending requests.',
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
            message: `Are you sure you want to reject ${recordsToReject.length} selected LC Receive request(s)?`,
            type: 'danger',
            confirmText: 'Reject Selected',
            cancelText: 'Cancel',
            onConfirm: () => executeBulkReject(recordsToReject),
            onClose: () => setConfirmModalConfig(null)
        });
    };

    const getFilteredProducts = (input) => {
        const generalProducts = (products || []).filter(p => isGeneralProduct(p));
        let pool = generalProducts;

        if (stockFormData.lcNo) {
            const selectedLc = (lcRecords || []).find(lc => isSameLc(lc.lcNo, stockFormData.lcNo));
            const lcProdNames = getLcProductNames(selectedLc);
            if (lcProdNames.length > 0) {
                const lcProducts = [];
                const seen = new Set();
                lcProdNames.forEach(rawName => {
                    const resolved = resolveProductName(rawName);
                    const lowRaw = rawName.trim().toLowerCase();
                    const lowRes = String(resolved || '').trim().toLowerCase();
                    const matched =
                        (products || []).find(p =>
                            (p.name || '').trim().toLowerCase() === lowRes ||
                            (p.name || '').trim().toLowerCase() === lowRaw ||
                            (p.ipName || '').trim().toLowerCase() === lowRaw
                        );
                    const entry = matched || { _id: `lc-prod-${lowRaw}`, name: resolved || rawName, ipName: rawName };
                    const key = (entry.name || '').trim().toLowerCase();
                    if (key && !seen.has(key)) {
                        seen.add(key);
                        lcProducts.push(entry);
                    }
                });
                if (lcProducts.length > 0) {
                    pool = lcProducts;
                }
            }
        }

        const trimmedInput = String(input || '').trim().toLowerCase();
        const isExactMatch = trimmedInput && pool.some(p => (p.name || '').trim().toLowerCase() === trimmedInput);
        if (!trimmedInput || isExactMatch) {
            return [...pool].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        }
        return pool
            .filter(p =>
                (p.name || '').toLowerCase().includes(trimmedInput) ||
                (p.ipName || '').toLowerCase().includes(trimmedInput)
            )
            .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    };

    const getFilteredBrands = (input, productName) => {
        // No product selected → no brands to show
        if (!productName) return [];

        const allBrands = new Set();

        // Only get brands currently defined in the product definition
        // (Deleted brands are removed from product.brands, so they won't appear)
        if (products) {
            const product = products.find(p => p.name === productName);
            if (product && product.brands) {
                product.brands.forEach(b => {
                    if (b.brand) allBrands.add(b.brand);
                });
            } else if (product && product.brand) {
                allBrands.add(product.brand);
            }
        }

        const brandsArr = Array.from(allBrands).sort();
        if (!input) return brandsArr;
        return brandsArr.filter(b => b.toLowerCase().includes(input.toLowerCase()));
    };

    const getFilteredInvoices = (input, currentProductName = '', currentEntryInvoice = '') => {
        if (!stockFormData.lcNo) return [];
        const matched = costOfGoods.filter(cog => isSameLc(cog.lcNo, stockFormData.lcNo));

        // Collect all invoices that have already been received for THIS LC only
        const editingIds = new Set(
            (stockFormData.originalIds || [editingId])
                .filter(Boolean)
                .map(id => String(id))
        );

        const receivedInvoices = new Set();
        const allStocks = (effectiveStockRecords && effectiveStockRecords.length > 0)
            ? effectiveStockRecords
            : (stockRecords || []);

        allStocks.forEach(st => {
            if (isPurchaseReceiveItem(st)) return;
            const stId = String(st._id || st.id || '');
            if (editingIds.has(stId)) return;
            if ((st.status || '').toLowerCase() === 'rejected') return;

            const stLc = String(st.lcNo || '').trim();
            if (stLc && isSameLc(stLc, stockFormData.lcNo) && st.invoiceNo) {
                receivedInvoices.add(String(st.invoiceNo).trim().toLowerCase());
            }
            if (Array.isArray(st.entries)) {
                st.entries.forEach(e => {
                    const eId = String(e._id || e.id || '');
                    if (editingIds.has(eId)) return;
                    if ((e.status || '').toLowerCase() === 'rejected') return;
                    const eLc = String(e.lcNo || st.lcNo || '').trim();
                    if (eLc && isSameLc(eLc, stockFormData.lcNo) && e.invoiceNo) {
                        receivedInvoices.add(String(e.invoiceNo).trim().toLowerCase());
                    }
                });
            }
        });

        // Also exclude invoices selected in other brand entries within the current form
        const currentCleanEntryInv = String(currentEntryInvoice || '').trim().toLowerCase();
        (stockFormData.productEntries || []).forEach(prod => {
            (prod.brandEntries || []).forEach(bEntry => {
                const bInv = String(bEntry.invoiceNo || '').trim().toLowerCase();
                if (bInv && bInv !== currentCleanEntryInv) {
                    receivedInvoices.add(bInv);
                }
            });
        });

        const list = [];
        const seenKeys = new Set();

        matched.forEach(cog => {
            if (cog.invoiceNo) {
                const inv = String(cog.invoiceNo).trim();
                const invLower = inv.toLowerCase();

                // Skip invoices that are already received in LC Receive (unless it's the current entry's selected invoice)
                if (receivedInvoices.has(invLower) && invLower !== currentCleanEntryInv) {
                    return;
                }

                const brand = (cog.brand || '').trim();
                const prod = (cog.product || '').trim();
                const qty = parseFloat(cog.quantity) || 0;
                const price = parseFloat(cog.costingKg) || 0;
                const uniqueKey = `${invLower}__${prod.toLowerCase()}__${brand.toLowerCase()}__${qty}`;
                if (!seenKeys.has(uniqueKey)) {
                    seenKeys.add(uniqueKey);
                    list.push({
                        invoiceNo: inv,
                        brand,
                        product: prod,
                        quantity: qty,
                        price,
                        cog
                    });
                }
            }
        });

        if (!input) return list;
        const q = String(input).toLowerCase().trim();
        return list.filter(item => 
            item.invoiceNo.toLowerCase().includes(q) || 
            item.brand.toLowerCase().includes(q) ||
            item.product.toLowerCase().includes(q)
        );
    };

    const [showLcFilterPanel, setShowLcFilterPanel] = useState(false);

    const initialLcFilterState = {
        quickRange: localStorage.getItem('lcreceive_quick_range_default') || 'all',
        selectedMonth: new Date().getMonth() + 1,
        selectedYear: new Date().getFullYear(),
        startDate: '',
        endDate: '',
        warehouse: '',
        indCnf: '',
        bdCnf: '',
        billOfEntry: '',
        productName: '',
        brand: ''
    };

    const [filterSearchInputs, setFilterSearchInputs] = useState({
        warehouseSearch: '',
        brandSearch: '',
        productSearch: '',
        indCnfSearch: '',
        bdCnfSearch: '',
        billOfEntrySearch: ''
    });

    const initialFilterDropdownState = {
        warehouse: false,
        brand: false,
        product: false,
        indCnf: false,
        bdCnf: false,
        billOfEntry: false
    };

    const [filterDropdownOpen, setFilterDropdownOpen] = useState(initialFilterDropdownState);

    // Refs for filters - using Refs to manage focus/click outside if needed, 
    // though for now simple state might suffice. Kept for consistency.
    // Refs for filters
    const lcFilterPanelRef = useRef(null);
    const lcFilterButtonRef = useRef(null);

    const warehouseFilterRef = useRef(null);
    const indCnfFilterRef = useRef(null);
    const bdCnfFilterRef = useRef(null);
    const billOfEntryFilterRef = useRef(null);
    const productFilterRef = useRef(null);
    const brandFilterRef = useRef(null);

    // Click-outside detection for LC filter panel
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (
                showLcFilterPanel &&
                lcFilterPanelRef.current &&
                !lcFilterPanelRef.current.contains(event.target) &&
                lcFilterButtonRef.current &&
                !lcFilterButtonRef.current.contains(event.target)
            ) {
                setShowLcFilterPanel(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showLcFilterPanel]);

    // Click-outside detection for filter dropdowns
    useEffect(() => {
        const handleClickOutside = (event) => {
            // Find which filter is currently open
            const openKey = Object.keys(filterDropdownOpen).find(key => filterDropdownOpen[key]);
            if (!openKey) return;

            // Map open keys to their corresponding DOM containers (refs)
            let refsToCheck = [];
            if (openKey === 'lcNo') {
                refsToCheck = [lcNoFilterRef];
            } else if (openKey === 'port') {
                refsToCheck = [portFilterRef];
            } else if (openKey === 'brand') {
                refsToCheck = [brandFilterRef];
            } else if (openKey === 'product') {
                refsToCheck = [productFilterRef];
            } else if (openKey === 'indCnf') {
                refsToCheck = [indCnfFilterRef];
            } else if (openKey === 'bdCnf') {
                refsToCheck = [bdCnfFilterRef];
            } else if (openKey === 'billOfEntry') {
                refsToCheck = [billOfEntryFilterRef];
            }

            // If click is outside all associated refs for the open dropdown, close it
            const isOutside = refsToCheck.every(ref => !ref.current || !ref.current.contains(event.target));
            if (isOutside) {
                setFilterDropdownOpen(initialFilterDropdownState);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [filterDropdownOpen, showLcFilterPanel]);

    // Click-outside detection for form's activeDropdown
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (!activeDropdown) return;

            // Define refs for all possible searchable dropdowns in the form
            const refs = [
                portRef,
                importerRef,
                exporterRef,
                ...Object.values(productRefs.current).map(r => ({ current: r })),
                ...Object.values(brandRefs.current).map(r => ({ current: r }))
            ];

            const isOutside = refs.every(ref => !ref.current || !ref.current.contains(event.target));
            if (isOutside) {
                setActiveDropdown(null);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeDropdown]);

    const cleanStockRecords = useMemo(() => {
        return (effectiveStockRecords || []).filter(r => !isPurchaseReceiveItem(r));
    }, [effectiveStockRecords]);

    // Handlers for dropdown filtering
    const getFilteredOptions = (type) => {
        let options = [];
        let search = '';

        switch (type) {
            case 'lcFilterLcNo':
                options = [...new Set(cleanStockRecords.map(r => (r.lcNo || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.lcNoSearch;
                break;
            case 'lcFilterPort':
                options = [...new Set(cleanStockRecords.map(r => (r.port || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.portSearch;
                break;
            case 'lcFilterIndCnf':
                options = [...new Set(cleanStockRecords.map(r => (r.indianCnF || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.indCnfSearch;
                break;
            case 'lcFilterBdCnf':
                options = [...new Set(cleanStockRecords.map(r => (r.bdCnF || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.bdCnfSearch;
                break;
            case 'lcFilterBillOfEntry':
                options = [...new Set(cleanStockRecords.map(r => (r.billOfEntry || '').trim()).filter(Boolean))].sort();
                search = filterSearchInputs.billOfEntrySearch;
                break;
            default:
                return [];
        }

        return options.filter(opt => opt.toLowerCase().includes(search.toLowerCase()));
    };


    const filteredRecords = useMemo(() => {
        let records = [];
        const baseList = (effectiveLcReceiveRecords || []).filter(item => !isPurchaseReceiveItem(item));
        if (isRequestedOnly) {
            records = baseList.filter(item => (item.status || '').toLowerCase().includes('requested') && (item.status || '').toLowerCase() !== 'rejected');
        } else {
            records = baseList.filter(item => !(item.status || '').toLowerCase().includes('requested') && (item.status || '').toLowerCase() !== 'rejected');
        }

        // Apply interactive sorting
        return [...records].sort((a, b) => {
            const key = sortConfig.key;
            let valA = a[key] || '';
            let valB = b[key] || '';

            // Handle specific keys if needed (e.g. numeric or date)
            if (key === 'entryBy') {
                valA = getEntryByFirstName(a);
                valB = getEntryByFirstName(b);
            } else if (key === 'date') {
                valA = new Date(valA);
                valB = new Date(valB);
            } else if (['purchasedPrice', 'packet', 'packetSize', 'quantity', 'sweepedPacket', 'sweepedQuantity', 'inHousePacket', 'inHouseQuantity', 'indCnFCost', 'bdCnFCost', 'totalLcTruck', 'totalLcQuantity'].includes(key)) {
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
    }, [effectiveLcReceiveRecords, isRequestedOnly, sortConfig]);

    const requestedCount = useMemo(() => {
        const requested = (effectiveLcReceiveRecords || []).filter(item => !isPurchaseReceiveItem(item) && (item.status || '').toLowerCase().includes('requested'));
        return new Set(requested.map(item => `${item.date || ''}-${item.warehouse || ''}-${item.indianCnF || ''}-${item.bdCnF || ''}`)).size;
    }, [effectiveLcReceiveRecords]);

    const memoizedSummary = useMemo(() => {
        const totalPackets = filteredRecords.reduce((sum, item) => sum + (parseFloat(item.packet) || 0), 0);
        const totalQuantity = filteredRecords.reduce((sum, item) => sum + (parseFloat(item.quantity) || 0), 0);

        const uniqueTrucksMap = filteredRecords.reduce((acc, item) => {
            const key = `${item.date}-${item.warehouse}-${item.productName}-${item.truckNo}`;
            if (!acc[key]) {
                acc[key] = parseFloat(item.truckNo) || 0;
            }
            return acc;
        }, {});
        const totalTrucks = Object.values(uniqueTrucksMap).reduce((sum, val) => sum + val, 0);

        const unit = filteredRecords[0]?.unit || 'kg';

        return { totalPackets, totalQuantity, totalTrucks, unit };
    }, [filteredRecords]);

    const groupedRecordsList = useMemo(() => {
        const groups = Object.values(filteredRecords.reduce((acc, item) => {
            const groupedKey = getLCReceiveGroupKey(item);

            if (!acc[groupedKey]) {
                acc[groupedKey] = {
                    groupedKey,
                    date: item.date,
                    lcNo: item.lcNo,
                    port: item.port,
                    status: item.status,
                    warehouse: item.warehouse || '',
                    indianCnF: item.indianCnF,
                    indCnFCost: item.indCnFCost,
                    bdCnF: item.bdCnF,
                    bdCnFCost: item.bdCnFCost,
                    importer: item.importer,
                    exporter: item.exporter,
                    billOfEntry: item.billOfEntry,
                    requestedBy: item.requestedBy || item.requestedByUsername || '',
                    totalLcTruck: 0,
                    totalLcQuantity: 0,
                    totalQuantity: 0,
                    totalShort: 0,
                    totalInQty: 0,
                    truckEntries: new Set(),
                    products: new Set(),
                    ids: [],
                    allIds: [],
                    entries: []
                };
            }

            const itemQty = parseFloat(item.quantity) || 0;
            const swpQty = parseFloat(item.sweepedQuantity) || 0;
            const inHouse = parseFloat(item.inHouseQuantity) || (itemQty - swpQty);
            acc[groupedKey].totalQuantity += itemQty;
            acc[groupedKey].totalLcQuantity += itemQty;
            acc[groupedKey].totalShort += swpQty;
            acc[groupedKey].totalInQty += inHouse;

            const truckEntryKey = `${item.date}-${item.productName}-${item.truckNo}`;
            if (!acc[groupedKey].truckEntries.has(truckEntryKey)) {
                acc[groupedKey].truckEntries.add(truckEntryKey);
                acc[groupedKey].totalLcTruck += (parseFloat(item.truckNo) || 0);
            }

            if (item.productName) acc[groupedKey].products.add(item.productName);
            acc[groupedKey].ids.push(item._id);
            acc[groupedKey].allIds.push(item._id);
            acc[groupedKey].entries.push(item);
            return acc;
        }, {}));

        // Precompute productGroups once in memo to avoid heavy iterations during table JSX rendering
        groups.forEach(entry => {
            const resolveItemTruckNo = (item) => {
                const raw = String(item.truckNo || '').trim();
                if (raw.length >= 4 && !/^\d{1,3}$/.test(raw)) return raw;
                if (Array.isArray(costOfGoods) && costOfGoods.length > 0) {
                    const itemCogId = String(item.matchedCogId || '').trim();
                    const itemInv = String(item.invoiceNo || '').trim().toLowerCase();
                    const entryLc = String(entry.lcNo || item.lcNo || '').trim();
                    const itemProd = resolveProductName(item.productName || '').trim().toLowerCase();
                    const itemBrand = String(item.brand || '').trim().toLowerCase();

                    const matchedCog =
                        (itemCogId && costOfGoods.find(c =>
                            String(c._id) === itemCogId && (!entryLc || !c.lcNo || isSameLc(c.lcNo, entryLc))
                        )) ||
                        (itemInv && entryLc ? costOfGoods.find(c =>
                            isSameLc(c.lcNo, entryLc) &&
                            String(c.invoiceNo || '').trim().toLowerCase() === itemInv &&
                            (!itemProd || !c.product || resolveProductName(c.product).trim().toLowerCase() === itemProd) &&
                            (!itemBrand || !c.brand || String(c.brand).trim().toLowerCase() === itemBrand)
                        ) : null) ||
                        (itemInv && entryLc ? costOfGoods.find(c =>
                            isSameLc(c.lcNo, entryLc) &&
                            String(c.invoiceNo || '').trim().toLowerCase() === itemInv
                        ) : null);
                    const cogTruck = String(matchedCog?.truckNo || '').trim();
                    if (cogTruck.length >= 4 && !/^\d{1,3}$/.test(cogTruck)) return cogTruck;
                }
                return raw;
            };

            const uniqueEntriesMap = (entry.entries || []).reduce((acc, item) => {
                const displayTruckNo = resolveItemTruckNo(item);
                const key = `${item.productName}-${item.brand || ''}-${displayTruckNo}-${item.unit}`;
                if (!acc[key]) {
                    acc[key] = { ...item, truckNo: displayTruckNo, quantity: 0, sweepedQuantity: 0, inHouseQuantity: 0 };
                }
                const itemQty = parseFloat(item.quantity) || 0;
                const swpQty = parseFloat(item.sweepedQuantity) || 0;
                const inHouse = itemQty > 0 ? (itemQty - swpQty) : (parseFloat(item.inHouseQuantity) || 0);
                acc[key].quantity += itemQty;
                acc[key].sweepedQuantity += swpQty;
                acc[key].inHouseQuantity += inHouse;
                return acc;
            }, {});
            const uniqueEntries = Object.values(uniqueEntriesMap);

            const productGroups = [];
            uniqueEntries.forEach(item => {
                const key = `${item.productName || ''}|${item.truckNo || ''}`;
                let grp = productGroups.find(g => g.key === key);
                if (!grp) {
                    grp = {
                        key,
                        productName: item.productName,
                        truckNo: item.truckNo,
                        items: []
                    };
                    productGroups.push(grp);
                }
                grp.items.push(item);
            });
            entry.productGroups = productGroups;
        });

        return groups;
    }, [filteredRecords, costOfGoods]);

    const paginatedRecordsList = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return groupedRecordsList.slice(start, start + pageSize);
    }, [groupedRecordsList, currentPage, pageSize]);

    // Jump to exact page & scroll visible highlighted LC receive entry into view
    useEffect(() => {
        if (!activeHighlightId) return;
        const targetPage = computePageForMatch(groupedRecordsList, isHighlighted, pageSize);
        if (targetPage !== null) {
            if (currentPage !== targetPage) {
                setCurrentPage(targetPage);
            }
        } else if (setLcFilters && lcFilters) {
            const hasFilter =
                (lcFilters.quickRange && lcFilters.quickRange !== 'all') ||
                lcFilters.startDate || lcFilters.endDate ||
                lcFilters.lcNo || lcFilters.warehouse || lcFilters.product || lcFilters.brand || lcFilters.port || lcFilters.cnf;
            if (hasFilter) {
                setLcFilters(prev => ({
                    ...prev,
                    quickRange: 'all',
                    startDate: '',
                    endDate: '',
                    lcNo: '',
                    warehouse: '',
                    product: '',
                    brand: '',
                    port: '',
                    cnf: ''
                }));
            }
        }
        return watchAndScrollToHighlight(rowRefs, activeHighlightId);
    }, [activeHighlightId, groupedRecordsList, pageSize]);

    return (
        <div className="space-y-6">
            {!showStockForm && (
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="w-full md:w-auto md:shrink-0">
                        <h2 className="text-xl md:text-2xl font-bold text-gray-800 text-center md:text-left">LC Receive Management</h2>
                    </div>

                    {/* Center Aligned Search Bar */}
                    <div className="flex-1 w-full max-w-none md:max-w-md mx-auto flex flex-col items-center gap-2">
                        <div className="w-full relative group">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search by LC NO , PORT..."
                                value={lcSearchQuery}
                                onChange={(e) => setLcSearchQuery(e.target.value)}
                                className="block w-full pl-10 pr-4 py-2 bg-white/50 border border-gray-200 rounded-xl text-[13px] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition-all outline-none"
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

                    <div className="w-full md:w-auto md:shrink-0 flex items-center gap-2">
                        <div className="relative flex-1 md:flex-none">
                            <button
                                ref={lcFilterButtonRef}
                                onClick={() => setShowLcFilterPanel(!showLcFilterPanel)}
                                className={`w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-xl transition-all border ${showLcFilterPanel || (lcFilters && ((lcFilters.quickRange && lcFilters.quickRange !== 'all') || lcFilters.startDate || lcFilters.endDate || lcFilters.warehouse || lcFilters.indCnf || lcFilters.bdCnf || lcFilters.billOfEntry || lcFilters.productName || lcFilters.brand)) ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                            >
                                <FunnelIcon className={`w-4 h-4 ${(showLcFilterPanel || (lcFilters && ((lcFilters.quickRange && lcFilters.quickRange !== 'all') || lcFilters.startDate || lcFilters.endDate || lcFilters.warehouse || lcFilters.indCnf || lcFilters.bdCnf || lcFilters.billOfEntry || lcFilters.productName || lcFilters.brand))) ? 'text-white' : 'text-gray-400'}`} />
                                <span className="text-sm font-medium">Filter</span>
                            </button>

                            {/* Floating Filter Panel */}
                            {showLcFilterPanel && lcFilters && (
                                <div ref={lcFilterPanelRef} className="fixed inset-x-4 top-24 md:absolute md:inset-auto md:right-0 md:mt-3 w-auto md:w-[450px] bg-white/95 backdrop-blur-2xl border border-gray-100 rounded-2xl shadow-2xl z-[60] p-4 md:p-6 animate-in fade-in zoom-in duration-200">
                                    <div className="flex items-center justify-between mb-6 pb-2 border-b border-gray-50">
                                        <h4 className="font-extrabold text-gray-900 text-lg">Advance Filter</h4>
                                        <button
                                            onClick={() => {
                                                localStorage.setItem('lcreceive_quick_range_default', 'all');
                                                if (setLcFilters) setLcFilters({ ...initialLcFilterState, quickRange: 'all', startDate: '', endDate: '' });
                                                setFilterSearchInputs({
                                                    warehouseSearch: '',
                                                    brandSearch: '',
                                                    productSearch: '',
                                                    indCnfSearch: '',
                                                    bdCnfSearch: '',
                                                    billOfEntrySearch: ''
                                                });
                                                if (setLcSearchQuery) setLcSearchQuery('');
                                                setFilterDropdownOpen(initialFilterDropdownState);
                                                setShowLcFilterPanel(false);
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
                                                            localStorage.setItem('lcreceive_quick_range_default', range);
                                                            if (setLcFilters) setLcFilters(prev => ({ ...prev, quickRange: range, startDate: '', endDate: '' }));
                                                        }}
                                                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${lcFilters.quickRange === range ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                                                    >
                                                        {range.charAt(0).toUpperCase() + range.slice(1)}
                                                    </button>
                                                ))}
                                            </div>
                                            {/* Month dropdown for monthly */}
                                            {lcFilters.quickRange === 'monthly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={lcFilters.selectedMonth || new Date().getMonth() + 1}
                                                        onChange={(e) => setLcFilters && setLcFilters(prev => ({ ...prev, selectedMonth: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => (
                                                            <option key={i + 1} value={i + 1}>{m}</option>
                                                        ))}
                                                    </select>
                                                    <select
                                                        value={lcFilters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setLcFilters && setLcFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
                                                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm"
                                                    >
                                                        {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                            <option key={y} value={y}>{y}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                            {/* Year dropdown for yearly */}
                                            {lcFilters.quickRange === 'yearly' && (
                                                <div className="flex items-center justify-center gap-2 mt-1">
                                                    <select
                                                        value={lcFilters.selectedYear || new Date().getFullYear()}
                                                        onChange={(e) => setLcFilters && setLcFilters(prev => ({ ...prev, selectedYear: parseInt(e.target.value) }))}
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
                                                value={lcFilters.startDate}
                                                onChange={(e) => setLcFilters && setLcFilters(prev => ({ ...prev, startDate: e.target.value, quickRange: 'custom' }))}
                                                compact={true}
                                            />
                                            <CustomDatePicker
                                                label="To Date"
                                                value={lcFilters.endDate}
                                                onChange={(e) => setLcFilters && setLcFilters(prev => ({ ...prev, endDate: e.target.value, quickRange: 'custom' }))}
                                                compact={true}
                                                rightAlign={true}
                                            />
                                        </div>

                                        {/* Warehouse Row */}
                                        <div className="space-y-1.5 relative" ref={warehouseFilterRef}>
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">WAREHOUSE</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={filterSearchInputs.warehouseSearch}
                                                    onChange={(e) => {
                                                        setFilterSearchInputs({ ...filterSearchInputs, warehouseSearch: e.target.value });
                                                        setFilterDropdownOpen({ ...initialFilterDropdownState, warehouse: true });
                                                    }}
                                                    onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, warehouse: true })}
                                                    placeholder={lcFilters.warehouse || "Search Warehouse..."}
                                                    className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${lcFilters.warehouse ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                />
                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                    {lcFilters.warehouse && (
                                                        <button onClick={() => { setLcFilters({ ...lcFilters, warehouse: '' }); setFilterSearchInputs({ ...filterSearchInputs, warehouseSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                </div>
                                            </div>
                                            {filterDropdownOpen.warehouse && (() => {
                                                const filtered = getFilteredOptions('lcFilterWarehouse') || [];
                                                return filtered.length > 0 ? (
                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                        {filtered.map(opt => (
                                                            <button key={opt} type="button" onClick={() => { setLcFilters({ ...lcFilters, warehouse: opt }); setFilterSearchInputs({ ...filterSearchInputs, warehouseSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{opt}</button>
                                                        ))}
                                                    </div>
                                                ) : null;
                                            })()}
                                        </div>

                                        {/* Product and Brand Row */}
                                        <div className="grid grid-cols-2 gap-4">
                                            {/* Product Filter */}
                                            <div className="space-y-1.5 relative" ref={productFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">PRODUCT</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filterSearchInputs.productSearch}
                                                        onChange={(e) => {
                                                            setFilterSearchInputs({ ...filterSearchInputs, productSearch: e.target.value });
                                                            setFilterDropdownOpen({ ...initialFilterDropdownState, product: true });
                                                        }}
                                                        onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, product: true })}
                                                        placeholder={lcFilters.productName || "Search Product..."}
                                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${lcFilters.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {lcFilters.productName && (
                                                            <button onClick={() => { setLcFilters({ ...lcFilters, productName: '' }); setFilterSearchInputs({ ...filterSearchInputs, productSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {filterDropdownOpen.product && (() => {
                                                    const options = cleanStockRecords ? [...new Set(cleanStockRecords.map(item => (item.productName || '').trim()).filter(Boolean))].sort() : [];
                                                    const filtered = options.filter(o => o.toLowerCase().includes((filterSearchInputs.productSearch || '').toLowerCase()));
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(o => (
                                                                <button key={o} type="button" onClick={() => { setLcFilters({ ...lcFilters, productName: o }); setFilterSearchInputs({ ...filterSearchInputs, productSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{o}</button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>

                                            {/* Brand Filter */}
                                            <div className="space-y-1.5 relative" ref={brandFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">BRAND</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filterSearchInputs.brandSearch}
                                                        onChange={(e) => {
                                                            setFilterSearchInputs({ ...filterSearchInputs, brandSearch: e.target.value });
                                                            setFilterDropdownOpen({ ...initialFilterDropdownState, brand: true });
                                                        }}
                                                        onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, brand: true })}
                                                        placeholder={lcFilters.brand || "Search Brand..."}
                                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${lcFilters.brand ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {lcFilters.brand && (
                                                            <button onClick={() => { setLcFilters({ ...lcFilters, brand: '' }); setFilterSearchInputs({ ...filterSearchInputs, brandSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {filterDropdownOpen.brand && (() => {
                                                    if (!cleanStockRecords) return null;
                                                    const productFilteredRecords = lcFilters.productName
                                                        ? cleanStockRecords.filter(item => (item.productName || '').trim().toLowerCase() === lcFilters.productName.toLowerCase())
                                                        : cleanStockRecords;
                                                    const options = [...new Set(productFilteredRecords.flatMap(item => {
                                                        if (item.brand) return [(item.brand || '').trim()];
                                                        return (item.brandEntries || []).map(e => (e.brand || '').trim());
                                                    }).filter(Boolean))].sort();
                                                    const filtered = options.filter(o => o.toLowerCase().includes((filterSearchInputs.brandSearch || '').toLowerCase()));
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(o => (
                                                                <button key={o} type="button" onClick={() => { setLcFilters({ ...lcFilters, brand: o }); setFilterSearchInputs({ ...filterSearchInputs, brandSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors uppercase font-medium">{o}</button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>
                                        </div>

                                        {/* C&F Row */}
                                        <div className="grid grid-cols-2 gap-4">
                                            {/* IND C&F Filter */}
                                            <div className="space-y-1.5 relative" ref={indCnfFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">IND C&F</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filterSearchInputs.indCnfSearch}
                                                        onChange={(e) => {
                                                            setFilterSearchInputs({ ...filterSearchInputs, indCnfSearch: e.target.value });
                                                            setFilterDropdownOpen({ ...initialFilterDropdownState, indCnf: true });
                                                        }}
                                                        onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, indCnf: true })}
                                                        placeholder={lcFilters.indCnf || "Search..."}
                                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${lcFilters.indCnf ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {lcFilters.indCnf && (
                                                            <button onClick={() => { setLcFilters({ ...lcFilters, indCnf: '' }); setFilterSearchInputs({ ...filterSearchInputs, indCnfSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-400 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {filterDropdownOpen.indCnf && (() => {
                                                    const filtered = getFilteredOptions('lcFilterIndCnf');
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(opt => (
                                                                <button key={opt} onClick={() => { setLcFilters({ ...lcFilters, indCnf: opt }); setFilterSearchInputs({ ...filterSearchInputs, indCnfSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors">{opt}</button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>

                                            {/* BD C&F Filter */}
                                            <div className="space-y-1.5 relative" ref={bdCnfFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">BD C&F</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={filterSearchInputs.bdCnfSearch}
                                                        onChange={(e) => {
                                                            setFilterSearchInputs({ ...filterSearchInputs, bdCnfSearch: e.target.value });
                                                            setFilterDropdownOpen({ ...initialFilterDropdownState, bdCnf: true });
                                                        }}
                                                        onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, bdCnf: true })}
                                                        placeholder={lcFilters.bdCnf || "Search..."}
                                                        className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${lcFilters.bdCnf ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                    />
                                                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                        {lcFilters.bdCnf && (
                                                            <button onClick={() => { setLcFilters({ ...lcFilters, bdCnf: '' }); setFilterSearchInputs({ ...filterSearchInputs, bdCnfSearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                                <XIcon className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                        <SearchIcon className="w-4 h-4 text-gray-400 pointer-events-none" />
                                                    </div>
                                                </div>
                                                {filterDropdownOpen.bdCnf && (() => {
                                                    const filtered = getFilteredOptions('lcFilterBdCnf');
                                                    return filtered.length > 0 ? (
                                                        <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            {filtered.map(opt => (
                                                                <button key={opt} onClick={() => { setLcFilters({ ...lcFilters, bdCnf: opt }); setFilterSearchInputs({ ...filterSearchInputs, bdCnfSearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors">{opt}</button>
                                                            ))}
                                                        </div>
                                                    ) : null;
                                                })()}
                                            </div>
                                        </div>

                                        {/* Bill Of Entry Full Row */}
                                        <div className="space-y-1.5 relative" ref={billOfEntryFilterRef}>
                                            <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">BILL OF ENTRY</label>
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    value={filterSearchInputs.billOfEntrySearch}
                                                    onChange={(e) => {
                                                        setFilterSearchInputs({ ...filterSearchInputs, billOfEntrySearch: e.target.value });
                                                        setFilterDropdownOpen({ ...initialFilterDropdownState, billOfEntry: true });
                                                    }}
                                                    onFocus={() => setFilterDropdownOpen({ ...initialFilterDropdownState, billOfEntry: true })}
                                                    placeholder={lcFilters.billOfEntry || "Search Bill Of Entry..."}
                                                    className={`w-full px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm hover:border-gray-200 pr-14 ${lcFilters.billOfEntry ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-300'}`}
                                                />
                                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                    {lcFilters.billOfEntry && (
                                                        <button onClick={() => { setLcFilters({ ...lcFilters, billOfEntry: '' }); setFilterSearchInputs({ ...filterSearchInputs, billOfEntrySearch: '' }); }} className="text-gray-400 hover:text-gray-600">
                                                            <XIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <SearchIcon className="w-4 h-4 text-gray-400 pointer-events-none" />
                                                </div>
                                            </div>
                                            {filterDropdownOpen.billOfEntry && (() => {
                                                const filtered = getFilteredOptions('lcFilterBillOfEntry');
                                                return filtered.length > 0 ? (
                                                    <div className="absolute z-[120] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                        {filtered.map(opt => (
                                                            <button key={opt} onClick={() => { setLcFilters({ ...lcFilters, billOfEntry: opt }); setFilterSearchInputs({ ...filterSearchInputs, billOfEntrySearch: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors">{opt}</button>
                                                        ))}
                                                    </div>
                                                ) : null;
                                            })()}
                                        </div>

                                        <button
                                            onClick={() => setShowLcFilterPanel(false)}
                                            className="w-full py-3 bg-[#0f172a] text-white rounded-xl text-sm font-bold shadow-xl shadow-gray-200/50 hover:bg-[#1e293b] active:scale-[0.98] transition-all mt-4"
                                        >
                                            Apply Filters
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex-1 md:flex-none">
                            <button
                                onClick={() => setShowReportFormatModal(true)}
                                className="w-full h-11 md:h-auto flex items-center justify-center gap-2 px-4 py-2 bg-white border border-gray-200 text-gray-600 rounded-xl hover:bg-gray-50 hover:border-gray-300 transition-all shadow-sm active:scale-95 text-sm font-medium"
                            >
                                <BarChartIcon className="w-4 h-4 text-gray-400" />
                                <span>Report</span>
                            </button>
                        </div>
                        {canAdd && (
                            <div className="flex-1 md:flex-none">
                                <button
                                    onClick={() => setShowStockForm(!showStockForm)}
                                    className="w-full h-11 md:h-auto justify-center px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-medium rounded-xl shadow-lg shadow-blue-500/30 transition-all transform active:scale-95 flex items-center gap-2 text-sm"
                                >
                                    <span className="text-lg font-light">+</span> <span>Add New</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div >
            )
            }

            {/* Summary Cards */}
            {
                !showStockForm && (
                    <div className="flex flex-wrap md:flex-nowrap gap-2 md:gap-4">
                        <div className="order-1 flex-1 min-w-[calc(50%-4px)] md:min-w-0 bg-white border border-gray-100 p-2.5 md:p-4 rounded-xl shadow-sm transition-all hover:shadow-md">
                            <div className="text-[9px] md:text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-0.5 md:mb-1">Total BAG</div>
                            <div className="text-base md:text-xl font-bold text-gray-900">{(parseFloat(memoizedSummary.totalPackets) || 0).toFixed(2)}</div>
                        </div>
                        <div className="order-2 flex-1 min-w-[calc(50%-4px)] md:min-w-0 bg-emerald-50/50 border border-emerald-100 p-2.5 md:p-4 rounded-xl shadow-sm transition-all hover:shadow-md">
                            <div className="text-[9px] md:text-[11px] font-bold text-emerald-600 uppercase tracking-wider mb-0.5 md:mb-1">Total Qty</div>
                            <div className="text-base md:text-xl font-bold text-emerald-700 truncate">{Math.round(memoizedSummary.totalQuantity)} {memoizedSummary.unit}</div>
                        </div>
                        <div className="order-3 w-full md:w-auto md:flex-1 bg-blue-50/50 border border-blue-100 p-2.5 md:p-4 rounded-xl shadow-sm transition-all hover:shadow-md">
                            <div className="text-[9px] md:text-[11px] font-bold text-blue-600 uppercase tracking-wider mb-0.5 md:mb-1">Truck</div>
                            <div className="text-base md:text-xl font-bold text-blue-700">
                                {memoizedSummary.totalTrucks}
                            </div>
                        </div>
                    </div>
                )
            }

            {/* Form Section */}
            {
                showStockForm && (
                    <div className="relative overflow-hidden rounded-2xl bg-white/60 backdrop-blur-xl border border-white/50 shadow-2xl p-4 md:p-8 transition-all duration-300">

                        <div className="flex items-center justify-between mb-6 border-b border-gray-200/50 pb-4 relative z-10">
                            <h3 className="text-xl font-semibold text-gray-800">{editingId ? 'Edit LC Receive' : 'New LC Receive'}</h3>
                            <button onClick={() => { setShowStockForm(false); resetStockForm(); }} className="text-gray-400 hover:text-red-500 transition-colors">
                                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                            </button>
                        </div>

                        <form
                            onSubmit={handleStockSubmit}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                                    e.preventDefault();
                                }
                            }}
                            autoComplete="off"
                            className="grid grid-cols-1 md:grid-cols-2 gap-6 relative z-10"
                        >
                            {/* Form Fields - Reusing logic by passing handlers */}
                            <div className="col-span-1 md:col-span-2 grid grid-cols-1 md:grid-cols-5 gap-6">
                                <CustomDatePicker
                                    label="Date"
                                    name="date"
                                    value={stockFormData.date}
                                    onChange={handleStockInputChange}
                                    required
                                    compact={true}
                                />
                                <div className="space-y-2 relative" ref={lcRef}>
                                    <label className="text-sm font-medium text-gray-700">LC No</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="lcNo"
                                            value={stockFormData.lcNo}
                                            onChange={(e) => { handleStockInputChange(e); setActiveDropdown('lcr-lcno'); setHighlightedIndex(-1); }}
                                            onFocus={() => { setActiveDropdown('lcr-lcno'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'lcr-lcno', handleStockDropdownSelect, 'lcNo', getFilteredLCs(stockFormData.lcNo))}
                                            placeholder="Search LC..."
                                            autoComplete="off"
                                            required
                                            className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.lcNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {stockFormData.lcNo && (
                                                <button type="button" onClick={() => handleStockDropdownSelect('lcNo', '')} className="text-gray-400 hover:text-gray-600">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcr-lcno' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredLCs(stockFormData.lcNo).map((lc, idx) => (
                                                <button
                                                    key={lc._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleStockDropdownSelect('lcNo', lc.lcNo);
                                                    }}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.lcNo === lc.lcNo ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    <div className="flex flex-col">
                                                        <span className="font-bold">{lc.lcNo}</span>
                                                        <span className="text-[10px] text-gray-500">{lc.importerName} • {getLcProductNames(lc).join(', ')}</span>
                                                    </div>
                                                </button>
                                            ))}
                                            {getFilteredLCs(stockFormData.lcNo).length === 0 && (
                                                <div className="px-4 py-3 text-sm text-gray-500 italic">No LCs found</div>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="space-y-2 relative" ref={portRef}>
                                    <label className="text-sm font-medium text-gray-700">Port</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="port"
                                            value={stockFormData.port}
                                            onChange={(e) => { handleStockInputChange(e); setActiveDropdown('lcr-port'); setHighlightedIndex(-1); }}
                                            onFocus={() => { setActiveDropdown('lcr-port'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'lcr-port', handleStockDropdownSelect, 'port', ports.filter(p => p.status === 'Active' && (!stockFormData.port || ports.some(x => x.name === stockFormData.port) || p.name.toLowerCase().includes(stockFormData.port.toLowerCase()))))}
                                            placeholder="Search port..."
                                            autoComplete="off"
                                            className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.port ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {stockFormData.port && (
                                                <button type="button" onClick={() => handleStockDropdownSelect('port', '')} className="text-gray-400 hover:text-gray-600">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcr-port' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {ports.filter(p => p.status === 'Active' && (!stockFormData.port || ports.some(x => x.name === stockFormData.port) || p.name.toLowerCase().includes(stockFormData.port.toLowerCase()))).map((port, idx) => (
                                                <button
                                                    key={port._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleStockDropdownSelect('port', port.name);
                                                    }}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.port === port.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {port.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div className="space-y-2 relative" ref={importerRef}>
                                    <label className="text-sm font-medium text-gray-700">Importer</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="importer"
                                            value={stockFormData.importer}
                                            onChange={(e) => { handleStockInputChange(e); setActiveDropdown('lcr-importer'); setHighlightedIndex(-1); }}
                                            onFocus={() => { setActiveDropdown('lcr-importer'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'lcr-importer', handleStockDropdownSelect, 'importer', importers.filter(imp => imp.status === 'Active' && (!stockFormData.importer || importers.some(x => x.name === stockFormData.importer) || imp.name.toLowerCase().includes(stockFormData.importer.toLowerCase()))))}
                                            placeholder="Search importer..."
                                            autoComplete="off"
                                            className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.importer ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {stockFormData.importer && (
                                                <button type="button" onClick={() => handleStockDropdownSelect('importer', '')} className="text-gray-400 hover:text-gray-600">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcr-importer' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {importers.filter(imp => imp.status === 'Active' && (!stockFormData.importer || importers.some(x => x.name === stockFormData.importer) || imp.name.toLowerCase().includes(stockFormData.importer.toLowerCase()))).map((imp, idx) => (
                                                <button
                                                    key={imp._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleStockDropdownSelect('importer', imp.name);
                                                    }}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.importer === imp.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {imp.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div className="space-y-2 relative" ref={exporterRef}>
                                    <label className="text-sm font-medium text-gray-700">Exporter</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="exporter"
                                            value={stockFormData.exporter}
                                            onChange={(e) => { handleStockInputChange(e); setActiveDropdown('lcr-exporter'); setHighlightedIndex(-1); }}
                                            onFocus={() => { setActiveDropdown('lcr-exporter'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'lcr-exporter', handleStockDropdownSelect, 'exporter', exporters.filter(exp => exp.status === 'Active' && (!stockFormData.exporter || exporters.some(x => x.name === stockFormData.exporter) || exp.name.toLowerCase().includes(stockFormData.exporter.toLowerCase()))))}
                                            placeholder="Search exporter..."
                                            autoComplete="off"
                                            className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.exporter ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {stockFormData.exporter && (
                                                <button type="button" onClick={() => handleStockDropdownSelect('exporter', '')} className="text-gray-400 hover:text-gray-600">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcr-exporter' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {exporters.filter(exp => exp.status === 'Active' && (!stockFormData.exporter || exporters.some(x => x.name === stockFormData.exporter) || exp.name.toLowerCase().includes(stockFormData.exporter.toLowerCase()))).map((exp, idx) => (
                                                <button
                                                    key={exp._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleStockDropdownSelect('exporter', exp.name);
                                                    }}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.exporter === exp.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    {exp.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="col-span-1 md:col-span-2 grid grid-cols-1 md:grid-cols-5 gap-6">
                                <div className="space-y-2 relative" ref={indCnfRef}>
                                    <label className="text-sm font-medium text-gray-700">IND C&F</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="indianCnF"
                                            value={stockFormData.indianCnF}
                                            onChange={(e) => { handleStockInputChange(e); setActiveDropdown('lcr-indcnf'); setHighlightedIndex(-1); }}
                                            onFocus={() => { setActiveDropdown('lcr-indcnf'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'lcr-indcnf', handleStockDropdownSelect, 'indianCnF', getFilteredCnFs(stockFormData.indianCnF, 'Indian'))}
                                            placeholder="Search IND C&F..."
                                            autoComplete="off"
                                            className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.indianCnF ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {stockFormData.indianCnF && (
                                                <button type="button" onClick={() => handleStockDropdownSelect('indianCnF', '')} className="text-gray-400 hover:text-gray-600">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcr-indcnf' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredCnFs(stockFormData.indianCnF, 'Indian').map((cnf, idx) => (
                                                <button
                                                    key={cnf._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleStockDropdownSelect('indianCnF', cnf.name);
                                                    }}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.indianCnF === cnf.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    <div className="flex flex-col">
                                                        <span className="font-bold">{cnf.name}</span>
                                                        <span className="text-[10px] text-gray-500">{cnf.cnfId}</span>
                                                    </div>
                                                </button>
                                            ))}
                                            {getFilteredCnFs(stockFormData.indianCnF, 'Indian').length === 0 && (
                                                <div className="px-4 py-3 text-sm text-gray-500 italic">No agents found</div>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Value</label>
                                    <input
                                        type="number" name="indCnFCost" value={stockFormData.indCnFCost} onChange={handleStockInputChange}
                                        placeholder="0.00" autoComplete="off" className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                </div>
                                <div className="space-y-2 relative" ref={bdCnfRef}>
                                    <label className="text-sm font-medium text-gray-700">BD C&F</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            name="bdCnF"
                                            value={stockFormData.bdCnF}
                                            onChange={(e) => { handleStockInputChange(e); setActiveDropdown('lcr-bdcnf'); setHighlightedIndex(-1); }}
                                            onFocus={() => { setActiveDropdown('lcr-bdcnf'); setHighlightedIndex(-1); }}
                                            onKeyDown={(e) => handleDropdownKeyDown(e, 'lcr-bdcnf', handleStockDropdownSelect, 'bdCnF', getFilteredCnFs(stockFormData.bdCnF, 'BD'))}
                                            placeholder="Search BD C&F..."
                                            autoComplete="off"
                                            className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.bdCnF ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                            {stockFormData.bdCnF && (
                                                <button type="button" onClick={() => handleStockDropdownSelect('bdCnF', '')} className="text-gray-400 hover:text-gray-600">
                                                    <XIcon className="w-4 h-4" />
                                                </button>
                                            )}
                                            <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                        </div>
                                    </div>
                                    {activeDropdown === 'lcr-bdcnf' && (
                                        <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                            {getFilteredCnFs(stockFormData.bdCnF, 'BD').map((cnf, idx) => (
                                                <button
                                                    key={cnf._id}
                                                    type="button"
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleStockDropdownSelect('bdCnF', cnf.name);
                                                    }}
                                                    onMouseEnter={() => setHighlightedIndex(idx)}
                                                    className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.bdCnF === cnf.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                >
                                                    <div className="flex flex-col">
                                                        <span className="font-bold">{cnf.name}</span>
                                                        <span className="text-[10px] text-gray-500">{cnf.cnfId}</span>
                                                    </div>
                                                </button>
                                            ))}
                                            {getFilteredCnFs(stockFormData.bdCnF, 'BD').length === 0 && (
                                                <div className="px-4 py-3 text-sm text-gray-500 italic">No agents found</div>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Value</label>
                                    <input
                                        type="number" name="bdCnFCost" value={stockFormData.bdCnFCost} onChange={handleStockInputChange}
                                        placeholder="0.00" autoComplete="off" className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Bill Of Entry</label>
                                    <input
                                        type="text" name="billOfEntry" value={stockFormData.billOfEntry} onChange={handleStockInputChange}
                                        placeholder="Bill Of Entry" autoComplete="off" className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm"
                                    />
                                </div>
                            </div>

                            {/* Total LC Truck/Quantity Row */}
                            <div className="col-span-1 md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-6 pb-4">
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Total LC Truck</label>
                                    <input
                                        type="text"
                                        name="totalLcTruck"
                                        value={stockFormData.totalLcTruck || '0'}
                                        readOnly
                                        placeholder="Total LC Truck"
                                        autoComplete="off"
                                        className="w-full px-4 py-2 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-semibold outline-none cursor-default backdrop-blur-sm"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Total LC Receive Quantity</label>
                                    <input
                                        type="text"
                                        name="totalLcQuantity"
                                        value={stockFormData.totalLcQuantity && parseFloat(stockFormData.totalLcQuantity) !== 0 ? stockFormData.totalLcQuantity : ''}
                                        readOnly
                                        placeholder="Total LC Receive Quantity"
                                        autoComplete="off"
                                        className="w-full px-4 py-2 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-semibold outline-none cursor-default backdrop-blur-sm"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium text-gray-700">Total LC Price</label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            value={(() => {
                                                let total = 0;
                                                stockFormData.productEntries.forEach(prod => {
                                                    prod.brandEntries.forEach(entry => {
                                                        const price = parseFloat(entry.purchasedPrice) || 0;
                                                        const qty = parseFloat(entry.quantity) || 0;
                                                        total += price * qty;
                                                    });
                                                });
                                                return total > 0 ? total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00';
                                            })()}
                                            readOnly
                                            placeholder="Total LC Price"
                                            autoComplete="off"
                                            className="w-full px-4 py-2 pr-12 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-semibold outline-none cursor-default backdrop-blur-sm"
                                        />
                                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-gray-400">
                                            TK
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* Product Entries Section */}
                            <div className="col-span-1 md:col-span-2 space-y-8 animate-in fade-in duration-500">
                                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                                    <h4 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                                        <div className="w-1.5 h-6 bg-blue-500 rounded-full"></div>
                                        Product Details
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={addProductEntry}
                                        className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-600 rounded-xl hover:bg-blue-600 hover:text-white transition-all duration-300 font-semibold text-sm shadow-sm active:scale-95 group"
                                    >
                                        <PlusIcon className="w-4 h-4 group-hover:rotate-90 transition-transform duration-300" />
                                        Add Product
                                    </button>
                                </div>

                                <div className="space-y-12">
                                    {stockFormData.productEntries.map((product, pIndex) => (
                                        <div key={pIndex} className="relative p-6 rounded-2xl bg-gray-50/30 border border-gray-100 group/product hover:border-blue-200 hover:bg-white/80 transition-all duration-500">
                                            {/* Remove Product Button */}
                                            {stockFormData.productEntries.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeProductEntry(pIndex)}
                                                    className="absolute -top-3 -right-3 p-2 bg-white text-gray-500 hover:text-red-500 rounded-xl shadow-lg border border-gray-100 opacity-100 md:opacity-0 md:group-hover/product:opacity-100 transition-all duration-300 hover:scale-110 active:scale-90 z-20"
                                                >
                                                    <TrashIcon className="w-5 h-5 md:w-4 md:h-4" />
                                                </button>
                                            )}

                                            <div className="space-y-6">
                                                {/* Product Info - Single Brand Mode */}
                                                {!product.isMultiBrand && (
                                                    <div className="w-full grid grid-cols-2 md:grid-cols-12 gap-4 items-end animate-in fade-in duration-300">
                                                        <div className="col-span-2 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700 text-center block w-full">Mode</label>
                                                            <div className="h-[42px] flex items-center gap-1 p-1 bg-gray-100/50 rounded-lg w-full">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleProductModeToggle(pIndex, false)}
                                                                    className={`flex-1 h-full text-[10px] font-bold rounded flex items-center justify-center transition-all ${!product.isMultiBrand ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                                                                >
                                                                    SINGLE
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleProductModeToggle(pIndex, true)}
                                                                    className={`flex-1 h-full text-[10px] font-bold rounded flex items-center justify-center transition-all ${product.isMultiBrand ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                                                                >
                                                                    MULTI
                                                                </button>
                                                            </div>
                                                        </div>
                                                        <div className="col-span-2 md:col-span-4 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700">Product Name</label>
                                                            <div className="relative w-full" ref={el => productRefs.current[pIndex] = el}>
                                                                <input
                                                                    type="text"
                                                                    name="productName"
                                                                    value={product.productName}
                                                                    onChange={(e) => {
                                                                        handleStockInputChange(e, pIndex);
                                                                        setActiveDropdown(`lcr-product-${pIndex}`);
                                                                        setHighlightedIndex(-1);
                                                                    }}
                                                                    onFocus={() => {
                                                                        setActiveDropdown(`lcr-product-${pIndex}`);
                                                                        setHighlightedIndex(-1);
                                                                    }}
                                                                    onKeyDown={(e) => handleDropdownKeyDown(e, `lcr-product-${pIndex}`, (field, val) => handleProductSelect(pIndex, val), 'name', getFilteredProducts(product.productName))}
                                                                    placeholder="Search product..."
                                                                    autoComplete="off"
                                                                    className={`w-full h-[42px] px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm pr-14 ${product.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                                />
                                                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                    {product.productName && (
                                                                        <button type="button" onClick={() => handleProductSelect(pIndex, '')} className="text-gray-400 hover:text-gray-600">
                                                                            <XIcon className="w-4 h-4" />
                                                                        </button>
                                                                    )}
                                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                </div>
                                                                {activeDropdown === `lcr-product-${pIndex}` && (
                                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                        {getFilteredProducts(product.productName).map((p, idx) => (
                                                                            <button
                                                                                key={p._id}
                                                                                type="button"
                                                                                onClick={() => handleProductSelect(pIndex, p.name)}
                                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                                className={`w-full text-left px-4 py-2 text-sm transition-colors font-medium ${product.productName === p.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                            >
                                                                                {p.name}
                                                                            </button>
                                                                        ))}
                                                                        {getFilteredProducts(product.productName).length === 0 && (
                                                                            <div className="px-4 py-3 text-sm text-gray-500 italic">No products found</div>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <div className="col-span-2 md:col-span-3 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700">Truck</label>
                                                            <input
                                                                type="text" name="truckNo" value={product.truckNo} onChange={(e) => handleStockInputChange(e, pIndex)}
                                                                placeholder="Truck" autoComplete="off" className="w-full h-[42px] px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm"
                                                            />
                                                        </div>
                                                        <div className="col-span-2 md:col-span-3 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700 text-center block w-full">Arrival Qty</label>
                                                            <div className="relative h-[42px]">
                                                                <input
                                                                    type="text"
                                                                    value={product.brandEntries[0].quantity && parseFloat(product.brandEntries[0].quantity) !== 0 ? product.brandEntries[0].quantity : ''}
                                                                    onChange={(e) => handleBrandEntryChange(pIndex, 0, 'quantity', e.target.value)}
                                                                    placeholder="Qty"
                                                                    className="w-full h-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all text-sm text-center font-bold"
                                                                />
                                                            </div>
                                                        </div>

                                                        {/* Row 2 */}
                                                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700 text-center block w-full">Size</label>
                                                            <input
                                                                type="text"
                                                                value={product.brandEntries[0].packetSize}
                                                                onChange={(e) => handleBrandEntryChange(pIndex, 0, 'packetSize', e.target.value)}
                                                                placeholder="Size" autoComplete="off" className="w-full h-[42px] px-2 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm text-center"
                                                            />
                                                        </div>
                                                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700 text-center block w-full">BAG</label>
                                                            <input
                                                                type="text"
                                                                value={product.brandEntries[0].packet && parseFloat(product.brandEntries[0].packet) !== 0 ? product.brandEntries[0].packet : ''}
                                                                onChange={(e) => handleBrandEntryChange(pIndex, 0, 'packet', e.target.value)}
                                                                placeholder="Qty" autoComplete="off" className="w-full h-[42px] px-2 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm text-center"
                                                            />
                                                        </div>
                                                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700">Swp. Pkt</label>
                                                            <input
                                                                type="text"
                                                                value={product.brandEntries[0].sweepedPacket && parseFloat(product.brandEntries[0].sweepedPacket) !== 0 ? product.brandEntries[0].sweepedPacket : ''}
                                                                onChange={(e) => handleBrandEntryChange(pIndex, 0, 'sweepedPacket', e.target.value)}
                                                                placeholder="Qty" autoComplete="off" className="w-full h-[42px] px-2 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm"
                                                            />
                                                        </div>
                                                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700">SwpQty</label>
                                                            <input
                                                                type="text"
                                                                value={product.brandEntries[0].sweepedQuantity && parseFloat(product.brandEntries[0].sweepedQuantity) !== 0 ? product.brandEntries[0].sweepedQuantity : ''}
                                                                onChange={(e) => handleBrandEntryChange(pIndex, 0, 'sweepedQuantity', e.target.value)}
                                                                placeholder="Qty" className="w-full h-[42px] px-2 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm"
                                                            />
                                                        </div>
                                                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700">InHouse Pkt</label>
                                                            <input
                                                                type="text"
                                                                value={product.brandEntries[0].inHousePacket}
                                                                readOnly
                                                                placeholder="Qty" autoComplete="off" className="w-full h-[42px] px-4 py-2 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-medium outline-none cursor-default backdrop-blur-sm text-sm"
                                                            />
                                                        </div>
                                                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                                                            <label className="text-sm font-medium text-gray-700">InHouse Qty</label>
                                                            <input
                                                                type="text"
                                                                value={product.brandEntries[0].inHouseQuantity}
                                                                readOnly
                                                                placeholder="Qty" className="w-full h-[42px] px-4 py-2 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-medium outline-none cursor-default backdrop-blur-sm text-sm"
                                                            />
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Product Info - Multi Brand Mode */}
                                                {product.isMultiBrand && (
                                                    <div className="grid grid-cols-1 md:grid-cols-5 gap-4 animate-in fade-in duration-300">
                                                        <div className="space-y-2">
                                                            <label className="text-sm font-medium text-gray-700">Entry Mode</label>
                                                            <div className="h-[42px] flex items-center gap-1 p-1 bg-gray-100/50 rounded-lg w-full">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleProductModeToggle(pIndex, false)}
                                                                    className={`flex-1 h-full text-xs font-semibold rounded-md transition-all ${!product.isMultiBrand ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                                                                >
                                                                    Single
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleProductModeToggle(pIndex, true)}
                                                                    className={`flex-1 h-full text-xs font-semibold rounded-md transition-all ${product.isMultiBrand ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                                                                >
                                                                    Multi
                                                                </button>
                                                            </div>
                                                        </div>
                                                        <div className="space-y-2">
                                                            <label className="text-sm font-medium text-gray-700">Product Name</label>
                                                            <div className="relative w-full" ref={el => productRefs.current[pIndex] = el}>
                                                                <input
                                                                    type="text"
                                                                    name="productName"
                                                                    value={product.productName}
                                                                    onChange={(e) => {
                                                                        handleStockInputChange(e, pIndex);
                                                                        setActiveDropdown(`lcr-product-${pIndex}`);
                                                                        setHighlightedIndex(-1);
                                                                    }}
                                                                    onFocus={() => {
                                                                        setActiveDropdown(`lcr-product-${pIndex}`);
                                                                        setHighlightedIndex(-1);
                                                                    }}
                                                                    onKeyDown={(e) => handleDropdownKeyDown(e, `lcr-product-${pIndex}`, (field, val) => handleProductSelect(pIndex, val), 'name', getFilteredProducts(product.productName))}
                                                                    placeholder="Search product..."
                                                                    autoComplete="off"
                                                                    className={`w-full h-[42px] px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm text-sm pr-14 ${product.productName ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                                />
                                                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                                    {product.productName && (
                                                                        <button type="button" onClick={() => handleProductSelect(pIndex, '')} className="text-gray-400 hover:text-gray-600">
                                                                            <XIcon className="w-4 h-4" />
                                                                        </button>
                                                                    )}
                                                                    <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                                                </div>
                                                                {activeDropdown === `lcr-product-${pIndex}` && (
                                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                                        {getFilteredProducts(product.productName).map((p, idx) => (
                                                                            <button
                                                                                key={p._id}
                                                                                type="button"
                                                                                onClick={() => handleProductSelect(pIndex, p.name)}
                                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                                className={`w-full text-left px-4 py-2 text-sm transition-colors font-medium ${product.productName === p.name ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                            >
                                                                                {p.name}
                                                                            </button>
                                                                        ))}
                                                                        {getFilteredProducts(product.productName).length === 0 && (
                                                                            <div className="px-4 py-3 text-sm text-gray-500 italic">No products found</div>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <div className="space-y-2">
                                                            <label className="text-sm font-medium text-gray-700">Truck</label>
                                                            <input
                                                                type="text" name="truckNo" value={product.truckNo} onChange={(e) => handleStockInputChange(e, pIndex)}
                                                                placeholder="Truck" autoComplete="off" className="w-full h-[42px] px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm"
                                                            />
                                                        </div>
                                                        <div className="space-y-2">
                                                            <label className="text-sm font-medium text-gray-700">Total Arrival</label>
                                                            <div className="relative h-[42px]">
                                                                <input
                                                                    type="text"
                                                                    value={(() => {
                                                                        const total = product.brandEntries.reduce((sum, entry) => sum + (parseFloat(entry.quantity) || 0), 0);
                                                                        return total > 0 ? total.toFixed(2) : '';
                                                                    })()}
                                                                    readOnly
                                                                    className="w-full h-full px-4 py-2 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-semibold outline-none cursor-default"
                                                                />
                                                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-gray-400">
                                                                    {product.brandEntries[0]?.unit || 'kg'}
                                                                </span>
                                                            </div>
                                                        </div>
                                                        <div className="space-y-2">
                                                            <label className="text-sm font-medium text-gray-700">Total Price</label>
                                                            <div className="relative h-[42px]">
                                                                <input
                                                                    type="text"
                                                                    value={(() => {
                                                                        const total = product.brandEntries.reduce((sum, entry) => {
                                                                            const price = parseFloat(entry.purchasedPrice) || 0;
                                                                            const qty = parseFloat(entry.quantity) || 0;
                                                                            return sum + (price * qty);
                                                                        }, 0);
                                                                        return total > 0 ? total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
                                                                    })()}
                                                                    readOnly
                                                                    className="w-full h-full px-4 py-2 bg-gray-50/80 border border-gray-200/60 rounded-lg text-gray-600 font-semibold outline-none cursor-default"
                                                                />
                                                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-gray-400">
                                                                    TK
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Brand Entries Section (Multi-Brand Only) */}
                                                {product.isMultiBrand && (
                                                    <div className="mt-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-300 bg-gray-50/50 p-2 md:p-4 rounded-xl border border-gray-100 mx-[-4px] md:mx-0">
                                                        <div className="hidden md:flex items-center gap-2 mb-1 px-3">
                                                            <div className="flex-1 grid grid-cols-6 gap-2">
                                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">INVOICE NO</div>
                                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BRAND</div>
                                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">INVOICE QTY</div>
                                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">PRICE</div>
                                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BAG</div>
                                                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">SIZE</div>
                                                            </div>
                                                            <div className="w-10"></div>
                                                        </div>
                                                        <div className="space-y-4">
                                                            {product.brandEntries.map((entry, bIndex) => (
                                                                <div key={bIndex} className="p-2 md:p-3 bg-white/40 border border-gray-200/50 rounded-lg space-y-4 group/brand">
                                                                    <div className="flex items-center gap-2">
                                                                        <div className="flex-1 grid grid-cols-1 md:grid-cols-6 lg:grid-cols-6 gap-2">
                                                                            <div className="relative w-full col-span-1">
                                                                                <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase mb-1">Invoice No</label>
                                                                                <div className="relative flex-1">
                                                                                    <input
                                                                                        type="text"
                                                                                        value={entry.invoiceNo || ''}
                                                                                        placeholder="Search invoice..."
                                                                                        onChange={(e) => { handleBrandEntryChange(pIndex, bIndex, 'invoiceNo', e.target.value); setActiveDropdown(`lcr-invoice-${pIndex}-${bIndex}`); setHighlightedIndex(-1); }}
                                                                                        onFocus={() => {
                                                                                            setActiveDropdown(`lcr-invoice-${pIndex}-${bIndex}`);
                                                                                            setHighlightedIndex(-1);
                                                                                        }}
                                                                                        onKeyDown={(e) => handleDropdownKeyDown(e, `lcr-invoice-${pIndex}-${bIndex}`, (field, val, selectedItem) => { handleBrandEntryChange(pIndex, bIndex, 'invoiceNo', val, selectedItem); setActiveDropdown(null); }, 'invoiceNo', getFilteredInvoices(entry.invoiceNo || '', product.productName, entry.invoiceNo))}
                                                                                        className={`w-full h-9 px-2 text-sm bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-12 ${entry.invoiceNo ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                                                    />
                                                                                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                                                                        {entry.invoiceNo && (
                                                                                            <button type="button" onClick={() => { handleBrandEntryChange(pIndex, bIndex, 'invoiceNo', ''); setActiveDropdown(null); }} className="text-gray-400 hover:text-gray-600">
                                                                                                <XIcon className="w-3.5 h-3.5" />
                                                                                            </button>
                                                                                        )}
                                                                                        <SearchIcon className="w-3.5 h-3.5 text-gray-300 pointer-events-none" />
                                                                                    </div>
                                                                                </div>
                                                                                {activeDropdown === `lcr-invoice-${pIndex}-${bIndex}` && (
                                                                                    <div className="absolute z-[60] w-full min-w-[220px] mt-1 bg-white border border-gray-100 rounded-xl shadow-xl max-h-56 overflow-y-auto py-1 divide-y divide-gray-50">
                                                                                        {getFilteredInvoices(entry.invoiceNo || '', product.productName, entry.invoiceNo).map((inv, idx) => (
                                                                                            <button
                                                                                                key={idx}
                                                                                                type="button"
                                                                                                onMouseDown={(e) => {
                                                                                                    e.preventDefault();
                                                                                                    e.stopPropagation();
                                                                                                    handleBrandEntryChange(pIndex, bIndex, 'invoiceNo', inv.invoiceNo, inv);
                                                                                                    setActiveDropdown(null);
                                                                                                }}
                                                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                                                className={`w-full text-left px-3 py-2 text-sm transition-colors font-medium ${entry.invoiceNo === inv.invoiceNo && entry.brand === inv.brand ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                                            >
                                                                                                <div className="flex items-center justify-between">
                                                                                                    <span className="font-semibold text-gray-900">{inv.invoiceNo}</span>
                                                                                                    <span className="text-xs text-blue-600 font-bold">{inv.brand || ''}</span>
                                                                                                </div>
                                                                                                {(inv.quantity > 0 || inv.product) && (
                                                                                                    <div className="text-[11px] text-gray-500 mt-0.5 flex items-center justify-between">
                                                                                                        <span>{inv.product ? `Product: ${inv.product}` : ''}</span>
                                                                                                        <span>{inv.quantity ? `Qty: ${Number(inv.quantity).toLocaleString()} kg` : ''}</span>
                                                                                                    </div>
                                                                                                )}
                                                                                            </button>
                                                                                        ))}
                                                                                        {getFilteredInvoices(entry.invoiceNo || '', product.productName, entry.invoiceNo).length === 0 && (
                                                                                            <div className="px-3 py-2 text-sm text-gray-500 italic">No invoices found</div>
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                            <div className="relative w-full col-span-1" ref={el => brandRefs.current[`${pIndex}-${bIndex}`] = el}>
                                                                                <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase mb-1">Brand</label>
                                                                                <div className="flex items-center gap-1">
                                                                                    <div className="relative flex-1">
                                                                                        <input
                                                                                            type="text"
                                                                                            value={entry.brand}
                                                                                            placeholder="Search brand..."
                                                                                            onChange={(e) => { handleBrandEntryChange(pIndex, bIndex, 'brand', e.target.value); setActiveDropdown(`lcr-brand-${pIndex}-${bIndex}`); setHighlightedIndex(-1); }}
                                                                                            onFocus={() => {
                                                                                                setActiveDropdown(`lcr-brand-${pIndex}-${bIndex}`);
                                                                                                setHighlightedIndex(-1);
                                                                                            }}
                                                                                            onKeyDown={(e) => handleDropdownKeyDown(e, `lcr-brand-${pIndex}-${bIndex}`, (field, val) => { handleBrandEntryChange(pIndex, bIndex, 'brand', val); setActiveDropdown(null); }, 'brand', getFilteredBrands(entry.brand, product.productName))}
                                                                                            className={`w-full h-9 px-2 text-sm bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all pr-12 ${entry.brand ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                                                                        />
                                                                                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                                                                            {entry.brand && (
                                                                                                <button type="button" onClick={() => { handleBrandEntryChange(pIndex, bIndex, 'brand', ''); setActiveDropdown(null); }} className="text-gray-400 hover:text-gray-600">
                                                                                                    <XIcon className="w-3.5 h-3.5" />
                                                                                                </button>
                                                                                            )}
                                                                                            <SearchIcon className="w-3.5 h-3.5 text-gray-300 pointer-events-none" />
                                                                                        </div>
                                                                                    </div>
                                                                                    <div className="md:hidden flex items-center gap-0.5">
                                                                                        <button
                                                                                            type="button" onClick={() => addBrandEntry(pIndex)}
                                                                                            className="p-1.5 text-blue-500 hover:bg-blue-100 rounded-lg transition-all"
                                                                                        >
                                                                                            <PlusIcon className="w-5 h-5 shadow-sm" />
                                                                                        </button>
                                                                                        {product.brandEntries.length > 1 && (
                                                                                            <button
                                                                                                type="button" onClick={() => removeBrandEntry(pIndex, bIndex)}
                                                                                                className="p-1.5 text-red-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                                                                                            >
                                                                                                <TrashIcon className="w-4 h-4" />
                                                                                            </button>
                                                                                        )}
                                                                                    </div>
                                                                                </div>
                                                                                {activeDropdown === `lcr-brand-${pIndex}-${bIndex}` && (
                                                                                    <div className="absolute z-[60] w-full mt-1 bg-white border border-gray-100 rounded-xl shadow-lg max-h-48 overflow-y-auto py-1">
                                                                                        {getFilteredBrands(entry.brand, product.productName).map((brand, idx) => (
                                                                                            <button
                                                                                                key={idx}
                                                                                                type="button"
                                                                                                onMouseDown={(e) => {
                                                                                                    e.preventDefault();
                                                                                                    e.stopPropagation();
                                                                                                    handleBrandEntryChange(pIndex, bIndex, 'brand', brand);
                                                                                                    setActiveDropdown(null);
                                                                                                }}
                                                                                                onMouseEnter={() => setHighlightedIndex(idx)}
                                                                                                className={`w-full text-left px-3 py-2 text-sm transition-colors font-medium ${entry.brand === brand ? 'bg-blue-50 text-blue-700' : highlightedIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                                                            >
                                                                                                {brand}
                                                                                            </button>
                                                                                        ))}
                                                                                        {getFilteredBrands(entry.brand, product.productName).length === 0 && (
                                                                                            <div className="px-3 py-2 text-sm text-gray-500 italic">
                                                                                                {!product.productName ? 'Please select a product first' : (
                                                                                                    <div className="flex flex-col gap-2">
                                                                                                        <span>No brands found</span>
                                                                                                        {entry.brand && (
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                onClick={() => handleAddBrand(pIndex, bIndex, entry.brand)}
                                                                                                                className="w-full px-3 py-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-600 hover:text-white transition-all font-semibold text-xs border border-blue-100"
                                                                                                            >
                                                                                                                + Add "{entry.brand}"
                                                                                                            </button>
                                                                                                        )}
                                                                                                    </div>
                                                                                                )}
                                                                                            </div>
                                                                                        )}
                                                                                        {entry.brand && getFilteredBrands(entry.brand, product.productName).length > 0 && !getFilteredBrands(entry.brand, product.productName).some(b => b.toLowerCase() === entry.brand.toLowerCase()) && (
                                                                                            <div className="px-1 py-1 border-t border-gray-50">
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={() => handleAddBrand(pIndex, bIndex, entry.brand)}
                                                                                                    className="w-full px-3 py-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-600 hover:text-white transition-all font-semibold text-xs text-left flex items-center gap-2"
                                                                                                >
                                                                                                    <PlusIcon className="w-3 h-3" /> Add "{entry.brand}"
                                                                                                </button>
                                                                                            </div>
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                            <div className="space-y-1 md:space-y-0 col-span-1">
                                                                                <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase mb-1">Invoice Qty</label>
                                                                                <input
                                                                                    type="text" value={entry.invoiceQty !== undefined ? entry.invoiceQty : ''} readOnly placeholder="Invoice Qty"
                                                                                    className="w-full h-9 px-2 text-sm bg-gray-50/80 border border-gray-200 rounded-lg text-gray-600 font-medium outline-none cursor-default"
                                                                                />
                                                                            </div>
                                                                            <div className="space-y-1 md:space-y-0 col-span-1">
                                                                                <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase mb-1">Price</label>
                                                                                <input
                                                                                    type="number" value={entry.purchasedPrice} placeholder="Price" onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'purchasedPrice', e.target.value)}
                                                                                    className="w-full h-9 px-2 text-sm bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                                />
                                                                            </div>
                                                                            <div className="space-y-1 md:space-y-0 relative col-span-1">
                                                                                <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase mb-1">BAG</label>
                                                                                <input
                                                                                    type="number" value={entry.packet && parseFloat(entry.packet) !== 0 ? entry.packet : ''} placeholder="BAG" onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'packet', e.target.value)}
                                                                                    className="w-full h-9 px-2 text-sm bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                                />
                                                                            </div>
                                                                            <div className="space-y-1 md:space-y-0 col-span-1">
                                                                                <label className="md:hidden text-[10px] font-bold text-gray-400 uppercase mb-1">Size</label>
                                                                                <input
                                                                                    type="number" value={entry.packetSize} placeholder="Size" onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'packetSize', e.target.value)}
                                                                                    className="w-full h-9 px-2 text-sm bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                                />
                                                                            </div>

                                                                        </div>
                                                                        <div className="hidden md:flex items-center md:flex-col gap-1">
                                                                            <button
                                                                                type="button" onClick={() => addBrandEntry(pIndex)}
                                                                                className="p-1.5 text-blue-500 hover:bg-blue-100 rounded-lg transition-all"
                                                                            >
                                                                                <PlusIcon className="w-5 h-5 shadow-sm" />
                                                                            </button>
                                                                            {product.brandEntries.length > 1 && (
                                                                                <button
                                                                                    type="button" onClick={() => removeBrandEntry(pIndex, bIndex)}
                                                                                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                                                                                >
                                                                                    <TrashIcon className="w-4 h-4" />
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    </div>

                                                                    {/* Combined line for Qty, Sweeped, InHouse and Unit fields */}
                                                                    <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-6 md:gap-3">
                                                                        <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
                                                                            <label className="text-[10px] font-bold text-gray-400 uppercase md:min-w-[60px]">QTY</label>
                                                                            <input
                                                                                type="number"
                                                                                value={entry.quantity && parseFloat(entry.quantity) !== 0 ? entry.quantity : ''}
                                                                                onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'quantity', e.target.value)}
                                                                                placeholder="Qty"
                                                                                className="w-full h-9 md:h-8 px-2 text-xs bg-white border border-gray-200 rounded-md focus:ring-2 focus:ring-blue-500 outline-none transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                            />
                                                                        </div>
                                                                        <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
                                                                            <label className="text-[10px] font-bold text-gray-400 uppercase md:min-w-[60px]">SWP. BAG</label>
                                                                            <input
                                                                                type="number" value={entry.sweepedPacket && parseFloat(entry.sweepedPacket) !== 0 ? entry.sweepedPacket : ''} placeholder="BAG" onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'sweepedPacket', e.target.value)}
                                                                                className="w-full h-9 md:h-8 px-2 text-xs bg-white/70 border border-gray-200 rounded-md focus:ring-2 focus:ring-blue-500 outline-none transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                            />
                                                                        </div>
                                                                        <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
                                                                            <label className="text-[10px] font-bold text-gray-400 uppercase md:min-w-[60px]">SWPQTY</label>
                                                                            <input
                                                                                type="number" value={entry.sweepedQuantity && parseFloat(entry.sweepedQuantity) !== 0 ? entry.sweepedQuantity : ''}
                                                                                onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'sweepedQuantity', e.target.value)}
                                                                                placeholder="Qty"
                                                                                className="w-full h-9 md:h-8 px-2 text-xs bg-white border border-gray-200 rounded-md focus:ring-2 focus:ring-blue-500 outline-none transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                            />
                                                                        </div>
                                                                        <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
                                                                            <label className="text-[10px] font-bold text-gray-400 uppercase md:min-w-[60px]">INHOUSE BAG</label>
                                                                            <input
                                                                                type="text" value={entry.inHousePacket} readOnly placeholder="BAG"
                                                                                className="w-full h-9 md:h-8 px-2 text-xs bg-gray-50/80 border border-gray-200 rounded-md text-gray-600 font-medium outline-none cursor-default"
                                                                            />
                                                                        </div>
                                                                        <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
                                                                            <label className="text-[10px] font-bold text-gray-400 uppercase md:min-w-[60px]">INHOUSE QTY</label>
                                                                            <input
                                                                                type="text" value={entry.inHouseQuantity} readOnly placeholder="Qty"
                                                                                className="w-full h-9 md:h-8 px-2 text-xs bg-gray-50/80 border border-gray-200 rounded-md text-gray-600 font-medium outline-none cursor-default"
                                                                            />
                                                                        </div>
                                                                        <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
                                                                            <label className="text-[10px] font-bold text-gray-400 uppercase md:min-w-[60px]">UNIT</label>
                                                                            <select
                                                                                value={entry.unit} onChange={(e) => handleBrandEntryChange(pIndex, bIndex, 'unit', e.target.value)}
                                                                                className="w-full h-9 md:h-8 px-2 text-xs bg-white border border-gray-200 rounded-md focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                                                            >
                                                                                <option>kg</option><option>pcs</option><option>boxes</option><option>liters</option>
                                                                            </select>
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Status */}
                            < div className="col-span-1 md:col-span-2 pt-4 border-t border-gray-100" >
                                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                                    <div className="w-full sm:w-64 space-y-2">
                                        <label className="text-sm font-medium text-gray-700">Status</label>
                                        <select
                                            name="status" value={stockFormData.status} onChange={handleStockInputChange}
                                            className="w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm"
                                        >
                                            <option>In Stock</option>
                                            <option>Sale From Panama</option>
                                        </select>
                                    </div>

                                    {/* Warehouse Selection */}
                                    <div className="w-full sm:w-64 space-y-2 relative" ref={whSelectRef}>
                                        <label className="text-sm font-medium text-gray-700">Warehouse</label>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                value={whSearchQuery}
                                                onChange={(e) => {
                                                    setWhSearchQuery(e.target.value);
                                                    setShowWhSelectDropdown(true);
                                                    setHighlightedWhSelectIndex(-1);
                                                }}
                                                onFocus={() => {
                                                    setShowWhSelectDropdown(true);
                                                    setHighlightedWhSelectIndex(-1);
                                                }}
                                                onKeyDown={handleWhSelectKeyDown}
                                                placeholder={stockFormData.warehouse || "Search warehouse..."}
                                                autoComplete="off"
                                                className={`w-full px-4 py-2 bg-white/50 border border-gray-200/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all backdrop-blur-sm pr-14 ${stockFormData.warehouse ? 'placeholder:text-gray-900 placeholder:font-semibold' : 'placeholder:text-gray-400'}`}
                                            />
                                            <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                                {stockFormData.warehouse && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setStockFormData(prev => ({ ...prev, warehouse: '' }));
                                                            setWhSearchQuery('');
                                                            setShowWhSelectDropdown(false);
                                                            setHighlightedWhSelectIndex(-1);
                                                        }}
                                                        className="text-gray-400 hover:text-gray-600"
                                                    >
                                                        <XIcon className="w-4 h-4" />
                                                    </button>
                                                )}
                                                <SearchIcon className="w-4 h-4 text-gray-300 pointer-events-none" />
                                            </div>
                                        </div>
                                        {showWhSelectDropdown && (
                                            <div className="absolute z-[200] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                {warehouses
                                                    .filter(wh => !whSearchQuery || wh.whName.toLowerCase().includes(whSearchQuery.toLowerCase()))
                                                    .map((wh, idx) => (
                                                        <button
                                                            key={idx}
                                                            type="button"
                                                            onClick={() => {
                                                                setStockFormData(prev => ({ ...prev, warehouse: wh.whName }));
                                                                setWhSearchQuery('');
                                                                setShowWhSelectDropdown(false);
                                                                setHighlightedWhSelectIndex(-1);
                                                            }}
                                                            onMouseEnter={() => setHighlightedWhSelectIndex(idx)}
                                                            className={`w-full px-4 py-2 text-left text-sm transition-colors font-medium ${stockFormData.warehouse === wh.whName ? 'bg-blue-50 text-blue-700' : highlightedWhSelectIndex === idx ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-blue-50'}`}
                                                        >
                                                            {wh.whName}
                                                        </button>
                                                    ))}
                                                {warehouses.filter(wh => !whSearchQuery || wh.whName.toLowerCase().includes(whSearchQuery.toLowerCase())).length === 0 && (
                                                    <div className="px-4 py-3 text-xs text-gray-400 italic">No warehouses found</div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {selectedWhStock && (
                                    <div className="col-span-1 md:col-span-2 mt-4 animate-in fade-in slide-in-from-top-4 duration-500">
                                        <div className="bg-blue-50/50 backdrop-blur-sm border border-blue-100 rounded-2xl overflow-hidden shadow-sm">
                                            <div className="px-6 py-4 border-b border-blue-100 flex items-center justify-between bg-blue-50/80">
                                                <h4 className="text-sm font-bold text-blue-800 flex items-center gap-2">
                                                    <BoxIcon className="w-4 h-4" />
                                                    What's in {stockFormData.warehouse}
                                                </h4>
                                                <span className="text-[10px] font-bold text-blue-400 uppercase tracking-widest">Current Inventory</span>
                                            </div>
                                            <div className="max-h-64 overflow-y-auto">
                                                <table className="w-full text-left border-collapse">
                                                    <thead className="bg-white/50 sticky top-0 z-10">
                                                        <tr>
                                                            <th className="px-6 py-3 text-[10px] font-bold text-blue-400 uppercase tracking-wider">Product</th>
                                                            <th className="px-6 py-3 text-[10px] font-bold text-blue-400 uppercase tracking-wider">Brand</th>
                                                            <th className="px-6 py-3 text-[10px] font-bold text-blue-400 uppercase tracking-wider text-right">WAREHOUSE BAG</th>
                                                            <th className="px-6 py-3 text-[10px] font-bold text-blue-400 uppercase tracking-wider text-right">WAREHOUSE QUANTITY</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-blue-50">
                                                        {selectedWhStock.length === 0 ? (
                                                            <tr>
                                                                <td colSpan="4" className="px-6 py-8 text-center text-blue-300 italic text-sm">
                                                                    This warehouse is currently empty
                                                                </td>
                                                            </tr>
                                                        ) : (
                                                            selectedWhStock.map((prod, pIdx) => (
                                                                <React.Fragment key={pIdx}>
                                                                    {prod.brands.map((brand, bIdx) => (
                                                                        <tr key={`${pIdx}-${bIdx}`} className="hover:bg-blue-50/80 transition-colors group">
                                                                            <td className="px-6 py-3">
                                                                                {bIdx === 0 && (
                                                                                    <span className="text-sm font-bold text-gray-800">{prod.productName}</span>
                                                                                )}
                                                                            </td>
                                                                            <td className="px-6 py-3">
                                                                                <span className="text-sm text-gray-600 font-medium">{brand.brand}</span>
                                                                            </td>
                                                                            <td className="px-6 py-3 text-right font-bold text-gray-900 text-sm">
                                                                                {(() => {
                                                                                    const pkt = brand.whPkt || 0;
                                                                                    const size = brand.packetSize || 0;
                                                                                    const whole = Math.floor(pkt);
                                                                                    const remainder = Math.round((pkt % 1) * size);
                                                                                    return remainder > 0 ? `${whole.toLocaleString('en-US')} - ${remainder.toLocaleString('en-US')} kg` : whole.toLocaleString('en-US');
                                                                                })()}
                                                                            </td>
                                                                            <td className="px-6 py-3 text-right font-bold text-gray-900 text-sm">
                                                                                {parseFloat(brand.whQty || 0).toLocaleString('en-US')} kg
                                                                            </td>
                                                                        </tr>
                                                                    ))}
                                                                </React.Fragment>
                                                            ))
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="col-span-1 md:col-span-2 pt-4 flex flex-col md:flex-row items-center justify-center md:justify-between gap-4">
                                {validationErrors.length > 0 && (
                                    <div className="w-full mb-4 bg-red-50 border border-red-100 rounded-xl p-4 animate-in fade-in slide-in-from-top-2">
                                        <h5 className="text-xs font-bold text-red-600 uppercase tracking-wider mb-2 flex items-center justify-center md:justify-start gap-2">
                                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
                                            Please correct the following:
                                        </h5>
                                        <ul className="list-disc list-inside space-y-1 text-center md:text-left">
                                            {validationErrors.map((err, i) => (
                                                <li key={i} className="text-xs text-red-500 font-medium">{err}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                <div className="flex flex-col md:flex-row items-center gap-4 w-full md:w-auto md:ml-auto">
                                    {submitStatus === 'success' && (
                                        <p className="text-green-600 font-medium flex items-center justify-center md:justify-start animate-bounce">
                                            <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>
                                            Stock saved successfully!
                                        </p>
                                    )}
                                    {submitStatus === 'error' && validationErrors.length === 0 && (
                                        <p className="text-red-600 font-medium flex items-center justify-center md:justify-start">
                                            <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                                            Failed to save LC receive.
                                        </p>
                                    )}
                                    <button
                                        type="submit" disabled={isSubmitting}
                                        className="w-full md:w-auto px-10 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/30 transition-all transform hover:scale-105 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed text-sm uppercase tracking-wider"
                                    >
                                        {isSubmitting ? 'Saving...' : editingId ? 'Update LC Receive' : 'Add LC Receive'}
                                    </button>
                                </div>
                            </div>
                        </form >
                    </div >
                )
            }

            {/* Table Section */}
            {
                !showStockForm && (
                    <div className="space-y-4">
                        {/* Bulk Action Bar */}
                        {selectedItems.size > 0 && (
                            <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200/80 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-4 animate-in fade-in duration-200">
                                <div className="flex items-center gap-3">
                                    <span className="inline-flex items-center justify-center bg-blue-600 text-white font-extrabold text-xs px-3 py-1 rounded-full shadow-sm">
                                        {selectedItems.size} Selected
                                    </span>
                                    <span className="text-xs font-semibold text-gray-700">
                                        LC Receive entries selected
                                    </span>
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                    {isRequestedOnly && canApprove && (
                                        <button
                                            onClick={handleBulkAccept}
                                            disabled={isSubmitting}
                                            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md shadow-emerald-600/20 transition-all disabled:opacity-50 cursor-pointer"
                                            title="Accept all selected LC receive requests"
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
                                            title="Reject all selected LC receive requests"
                                        >
                                            <XIcon className="w-4 h-4" />
                                            <span>Bulk Reject ({selectedItems.size})</span>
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

                        <div className="bg-white/60 backdrop-blur-xl border border-white/50 rounded-2xl shadow-sm overflow-hidden">
                            <div className="overflow-x-auto hidden md:block">
                                <table className="w-full">
                                    <thead className="bg-gray-50/50 border-b border-gray-100">
                                        <tr>
                                            {(isSelectionMode || selectedItems.size > 0) && (
                                                <th className="px-6 py-4 w-12 text-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={groupedRecordsList.length > 0 && selectedItems.size === groupedRecordsList.length}
                                                        onChange={(e) => {
                                                            if (e.target.checked) {
                                                                const allKeys = groupedRecordsList.map(g => g.groupedKey);
                                                                setSelectedItems(new Set(allKeys));
                                                                if (setIsSelectionMode) setIsSelectionMode(true);
                                                            } else {
                                                                setSelectedItems(new Set());
                                                                if (setIsSelectionMode) setIsSelectionMode(false);
                                                            }
                                                        }}
                                                        className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer w-4 h-4"
                                                    />
                                                </th>
                                            )}
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('date')}
                                            >
                                                <div className="flex items-center">
                                                    Date
                                                    {renderSortIcon('date')}
                                                </div>
                                            </th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('lcNo')}
                                            >
                                                <div className="flex items-center">
                                                    LC No
                                                    {renderSortIcon('lcNo')}
                                                </div>
                                            </th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">Invoice No</th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('port')}
                                            >
                                                <div className="flex items-center">
                                                    Port
                                                    {renderSortIcon('port')}
                                                </div>
                                            </th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('importer')}
                                            >
                                                <div className="flex items-center">
                                                    Importer
                                                    {renderSortIcon('importer')}
                                                </div>
                                            </th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('exporter')}
                                            >
                                                <div className="flex items-center">
                                                    Exporter
                                                    {renderSortIcon('exporter')}
                                                </div>
                                            </th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('indianCnF')}
                                            >
                                                <div className="flex items-center">
                                                    IND C&F
                                                    {renderSortIcon('indianCnF')}
                                                </div>
                                            </th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('bdCnF')}
                                            >
                                                <div className="flex items-center">
                                                    BD C&F
                                                    {renderSortIcon('bdCnF')}
                                                </div>
                                            </th>
                                            <th
                                                className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors"
                                                onClick={() => handleSort('billOfEntry')}
                                            >
                                                <div className="flex items-center">
                                                    Bill Entry
                                                    {renderSortIcon('billOfEntry')}
                                                </div>
                                            </th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Truck</th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Product</th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Brand</th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Quantity</th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-red-500 uppercase tracking-wider">Short</th>
                                            <th className="px-6 py-4 text-left text-xs font-bold text-blue-700 uppercase tracking-wider">Inhouse Qty</th>
                                            {canShowEntryBy && (
                                                <th
                                                    className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors whitespace-nowrap"
                                                    onClick={() => handleSort('entryBy')}
                                                >
                                                    <div className="flex items-center">
                                                        Entry By
                                                        {renderSortIcon('entryBy')}
                                                    </div>
                                                </th>
                                            )}
                                            {!canShowEntryBy && isRequestedOnly && (
                                                <th
                                                    className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer group hover:bg-gray-100/50 transition-colors whitespace-nowrap"
                                                    onClick={() => handleSort('requestedBy')}
                                                >
                                                    <div className="flex items-center">
                                                        Requested By
                                                        {renderSortIcon('requestedBy')}
                                                    </div>
                                                </th>
                                            )}
                                            <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {filteredRecords.length === 0 ? (
                                            <tr>
                                                <td colSpan={(isSelectionMode || selectedItems.size > 0 ? 17 : 16) + (canShowEntryBy || isRequestedOnly ? 1 : 0)} className="px-6 py-12 text-center text-gray-400 bg-white/50">
                                                    <BoxIcon className="w-12 h-12 mx-auto mb-3 opacity-20" />
                                                    <p>No LC receive records found</p>
                                                </td>
                                            </tr>
                                        ) : (
                                            paginatedRecordsList.map((entry) => {
                                                const productGroups = entry.productGroups || [];

                                                return (
                                                    <tr
    key={entry.groupedKey}
    className={`transition-colors duration-200 cursor-pointer select-none ${selectedItems.has(entry.groupedKey) ? 'bg-blue-50/30' : 'hover:bg-gray-50'} ${
        isHighlighted(entry) ? 'notif-row-highlight' : ''
    }`}
    ref={el => {
        if (el) {
            if (entry.lcNo) {
                rowRefs.current[entry.lcNo] = el;
                const digits = String(entry.lcNo).replace(/\D/g, '');
                if (digits) rowRefs.current[digits] = el;
            }
            if (entry.groupedKey) rowRefs.current[entry.groupedKey] = el;
            if (entry.entries) {
                entry.entries.forEach(e => {
                    if (e.lcNo) {
                        rowRefs.current[e.lcNo] = el;
                        const digits = String(e.lcNo).replace(/\D/g, '');
                        if (digits) rowRefs.current[digits] = el;
                    }
                    if (e._id) rowRefs.current[e._id] = el;
                });
            }
        }
    }}
    style={
        isHighlighted(entry) ? { borderLeft: '5px solid #f59e0b' } : undefined
    }
    onMouseDown={() => startLongPress && startLongPress(entry.groupedKey)}
    onMouseUp={endLongPress}
                                                        onMouseLeave={endLongPress}
                                                        onTouchStart={() => startLongPress && startLongPress(entry.groupedKey)}
                                                        onTouchEnd={endLongPress}
                                                        onClick={(e) => {
                                                            if (isLongPressTriggered && isLongPressTriggered.current) return;
                                                            if (e.target.closest('button') || e.target.closest('a')) return;
                                                            if (isSelectionMode || selectedItems.size > 0) {
                                                                handleToggleItem(e, entry.groupedKey);
                                                            }
                                                        }}
                                                    >
                                                        {(isSelectionMode || selectedItems.size > 0) && (
                                                            <td className="px-6 py-4">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={selectedItems.has(entry.groupedKey)}
                                                                    onChange={(e) => handleToggleItem(e, entry.groupedKey)}
                                                                    className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer w-4 h-4"
                                                                />
                                                            </td>
                                                        )}
                                                        <td className="px-6 py-4 text-sm font-medium text-gray-900 align-middle">{formatDate(entry.date)}</td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle">{entry.lcNo || '-'}</td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle whitespace-nowrap">
                                                            {(() => {
                                                                const invoiceNos = [...new Set((entry.entries || []).map(e => e.invoiceNo).filter(Boolean))];
                                                                return invoiceNos.length > 0
                                                                    ? invoiceNos.map((inv, idx) => (
                                                                        <div key={idx} className="leading-6 py-1 border-b border-gray-100 last:border-0">{inv}</div>
                                                                    ))
                                                                    : <span>-</span>;
                                                            })()}
                                                        </td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle">{entry.port || '-'}</td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle min-w-[130px] max-w-[170px]">
                                                            {(() => {
                                                                const importers = [...new Set((entry.entries || []).map(e => e.importer).filter(Boolean))];
                                                                const displayImporters = importers.length > 0 ? importers : (entry.importer ? [entry.importer] : []);
                                                                return displayImporters.length > 0
                                                                    ? displayImporters.map((imp, idx) => (
                                                                        <div key={idx} className="leading-tight py-0.5 border-b border-gray-100 last:border-0 line-clamp-2" title={imp}>{imp}</div>
                                                                    ))
                                                                    : <span>-</span>;
                                                            })()}
                                                        </td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle min-w-[130px] max-w-[170px]">
                                                            {(() => {
                                                                const exporters = [...new Set((entry.entries || []).map(e => e.exporter).filter(Boolean))];
                                                                const displayExporters = exporters.length > 0 ? exporters : (entry.exporter ? [entry.exporter] : []);
                                                                return displayExporters.length > 0
                                                                    ? displayExporters.map((exp, idx) => (
                                                                        <div key={idx} className="leading-tight py-0.5 border-b border-gray-100 last:border-0 line-clamp-2" title={exp}>{exp}</div>
                                                                    ))
                                                                    : <span>-</span>;
                                                            })()}
                                                        </td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle">{entry.indianCnF || '-'}</td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle">{entry.bdCnF || '-'}</td>
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle">{entry.billOfEntry || '-'}</td>
                                                    <td className="px-6 py-4 text-sm text-gray-600 align-middle">
                                                        {productGroups.map((grp, gIdx) => (
                                                            <div
                                                                key={gIdx}
                                                                className={`flex items-center font-medium ${gIdx > 0 ? 'border-t border-gray-200' : ''}`}
                                                                style={{ minHeight: `${grp.items.length * 32 + Math.max(0, grp.items.length - 1)}px` }}
                                                            >
                                                                {grp.truckNo || '0'}
                                                            </div>
                                                        ))}
                                                    </td>
                                                    <td className="px-6 py-4 text-sm text-gray-600 align-middle">
                                                        {productGroups.map((grp, gIdx) => (
                                                            <div
                                                                key={gIdx}
                                                                className={`flex items-center font-medium ${gIdx > 0 ? 'border-t border-gray-200' : ''}`}
                                                                style={{ minHeight: `${grp.items.length * 32 + Math.max(0, grp.items.length - 1)}px` }}
                                                            >
                                                                <span className="truncate max-w-xs">{grp.productName || '-'}</span>
                                                            </div>
                                                        ))}
                                                    </td>
                                                    <td className="px-6 py-4 text-sm text-gray-600 align-middle">
                                                        {productGroups.map((grp, gIdx) => (
                                                            <div key={gIdx} className={gIdx > 0 ? 'border-t border-gray-200' : ''}>
                                                                {grp.items.map((item, idx) => (
                                                                    <div key={idx} className="leading-6 py-1 border-b border-gray-100 last:border-0 truncate max-w-xs">{item.brand || '-'}</div>
                                                                ))}
                                                            </div>
                                                        ))}
                                                    </td>
                                                    <td className="px-6 py-4 text-sm font-medium text-gray-900 align-middle">
                                                        {productGroups.map((grp, gIdx) => (
                                                            <div key={gIdx} className={gIdx > 0 ? 'border-t border-gray-200' : ''}>
                                                                {grp.items.map((item, idx) => (
                                                                    <div key={idx} className="leading-6 py-1 border-b border-gray-100 last:border-0">{Math.round(item.quantity).toLocaleString('en-US')}</div>
                                                                ))}
                                                            </div>
                                                        ))}
                                                    </td>
                                                    <td className="px-6 py-4 text-sm font-semibold text-red-500 align-middle">
                                                        {productGroups.map((grp, gIdx) => (
                                                            <div key={gIdx} className={gIdx > 0 ? 'border-t border-gray-200' : ''}>
                                                                {grp.items.map((item, idx) => (
                                                                    <div key={idx} className="leading-6 py-1 border-b border-gray-100 last:border-0">
                                                                        {parseFloat(item.sweepedQuantity) > 0 ? Math.round(item.sweepedQuantity).toLocaleString('en-US') : '-'}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        ))}
                                                    </td>
                                                    <td className="px-6 py-4 text-sm font-bold text-blue-700 align-middle">
                                                        {productGroups.map((grp, gIdx) => (
                                                            <div key={gIdx} className={gIdx > 0 ? 'border-t border-gray-200' : ''}>
                                                                {grp.items.map((item, idx) => {
                                                                    const inHouse = parseFloat(item.inHouseQuantity) || ((parseFloat(item.quantity) || 0) - (parseFloat(item.sweepedQuantity) || 0));
                                                                    return (
                                                                        <div key={idx} className="leading-6 py-1 border-b border-gray-100 last:border-0">
                                                                            {Math.round(inHouse).toLocaleString('en-US')}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        ))}
                                                    </td>
                                                    {canShowEntryBy && (
                                                        <td className="px-6 py-4 text-sm font-semibold text-gray-700 align-middle whitespace-nowrap">
                                                            {getEntryByFirstName(entry)}
                                                        </td>
                                                    )}
                                                    {!canShowEntryBy && isRequestedOnly && (
                                                        <td className="px-6 py-4 text-sm text-gray-600 align-middle whitespace-nowrap">
                                                            <span className="font-semibold text-gray-800">{formatRequestedBy(entry.requestedBy || entry.entries[0]?.requestedBy, entry.requestedByUsername || entry.entries[0]?.requestedByUsername)}</span>
                                                        </td>
                                                    )}
                                                    <td className="px-6 py-4 text-right align-middle">
                                                        <div className="flex items-center justify-end space-x-3">
                                                            <button onClick={(e) => { e.stopPropagation(); setViewData(entry); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="View Details">
                                                                <EyeIcon className="w-5 h-5" />
                                                            </button>

                                                            {(entry.entries?.[0]?.status || entry.status || '').toLowerCase() === 'requested' ? (
                                                                <>
                                                                    {canEditRequestedStock(entry) && (
                                                                         <button onClick={(e) => { e.stopPropagation(); handleEditInternal('stock', entry); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="Edit">
                                                                        <EditIcon className="w-5 h-5" />
                                                                    </button>
                                                                     )}
                                                                    {canApprove && (
                                                                        <>
                                                                            <button
                                                                                onClick={(e) => { e.stopPropagation(); handleStatusUpdate(entry, 'In Stock'); }}
                                                                                className="text-gray-400 hover:text-emerald-600 transition-colors"
                                                                                title="Accept"
                                                                            >
                                                                                <CheckIcon className="w-5 h-5" />
                                                                            </button>
                                                                            <button
                                                                                onClick={(e) => { e.stopPropagation(); handleStatusUpdate(entry, 'Rejected'); }}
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
                                                                    {canEdit && (
                                                                        <button onClick={(e) => { e.stopPropagation(); handleEditInternal('stock', entry); }} className="text-gray-400 hover:text-blue-600 transition-colors" title="Edit">
                                                                            <EditIcon className="w-5 h-5" />
                                                                        </button>
                                                                    )}
                                                                    {canDelete && (
                                                                        <button onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            const ids = entry.allIds || entry.ids;
                                                                            setSelectedItems(new Set(ids));
                                                                            onDelete('stock', null, true, entry);
                                                                        }} className="text-gray-400 hover:text-red-600 transition-colors" title="Delete">
                                                                            <TrashIcon className="w-5 h-5" />
                                                                        </button>
                                                                    )}
                                                                </>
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

                        {/* Mobile List View */}
                        <div className="md:hidden divide-y divide-gray-100">
                            {filteredRecords.length === 0 ? (
                                <div className="px-6 py-12 text-center text-gray-400 bg-white/50">
                                    <BoxIcon className="w-12 h-12 mx-auto mb-3 opacity-20" />
                                    <p>No LC receive records found</p>
                                </div>
                            ) : (
                                paginatedRecordsList.map((entry) => {
                                    const isExpanded = expandedCard === entry.groupedKey;
                                    const uniqueEntriesMap = (entry.entries || []).reduce((acc, item) => {
                                        const brandName = (item.brand || '').trim();
                                        const key = `${item.productName}-${brandName}-${item.truckNo || ''}-${item.unit || ''}`;
                                        if (!acc[key]) {
                                            acc[key] = {
                                                ...item,
                                                brand: brandName,
                                                quantity: 0,
                                                sweepedQuantity: 0,
                                                inHouseQuantity: 0,
                                                packet: 0
                                            };
                                        }
                                        const itemQty = parseFloat(item.quantity) || 0;
                                        const swpQty = parseFloat(item.sweepedQuantity) || 0;
                                        const inHouse = itemQty > 0 ? (itemQty - swpQty) : (parseFloat(item.inHouseQuantity) || 0);
                                        acc[key].quantity += itemQty;
                                        acc[key].sweepedQuantity += swpQty;
                                        acc[key].inHouseQuantity += inHouse;
                                        acc[key].packet += (parseFloat(item.packet) || 0);
                                        return acc;
                                    }, {});
                                    const uniqueEntries = Object.values(uniqueEntriesMap);

                                    // Group by product name for brand & breakdown display
                                    const productGroups = [];
                                    uniqueEntries.forEach(item => {
                                        let grp = productGroups.find(g => g.productName === item.productName);
                                        if (!grp) {
                                            grp = {
                                                productName: item.productName,
                                                totalQty: 0,
                                                totalShort: 0,
                                                totalInQty: 0,
                                                items: []
                                            };
                                            productGroups.push(grp);
                                        }
                                        grp.totalQty += (parseFloat(item.quantity) || 0);
                                        grp.totalShort += (parseFloat(item.sweepedQuantity) || 0);
                                        grp.totalInQty += (parseFloat(item.inHouseQuantity) || 0);
                                        grp.items.push(item);
                                    });

                                    return (
                                        <div
                                            key={entry.groupedKey}
                                            ref={el => {
                                                if (el) {
                                                    if (entry.lcNo) {
                                                        rowRefs.current[entry.lcNo] = el;
                                                        const digits = String(entry.lcNo).replace(/\D/g, '');
                                                        if (digits) rowRefs.current[digits] = el;
                                                    }
                                                    if (entry.groupedKey) rowRefs.current[entry.groupedKey] = el;
                                                    if (entry.entries) {
                                                        entry.entries.forEach(e => {
                                                            if (e.lcNo) {
                                                                rowRefs.current[e.lcNo] = el;
                                                                const digits = String(e.lcNo).replace(/\D/g, '');
                                                                if (digits) rowRefs.current[digits] = el;
                                                            }
                                                            if (e._id) rowRefs.current[e._id] = el;
                                                        });
                                                    }
                                                }
                                            }}
                                            className={`p-4 bg-white hover:bg-gray-50 transition-all cursor-pointer ${isHighlighted(entry) ? 'notif-row-highlight ring-2 ring-amber-500' : ''}`}
                                            style={isHighlighted(entry) ? { borderLeft: '5px solid #f59e0b' } : undefined}
                                            onClick={() => toggleCard(entry.groupedKey)}
                                        >
                                            <div className="text-left space-y-1">
                                                {/* Date */}
                                                <div className="text-xs text-gray-400 font-mono mb-0.5">
                                                    {formatDate(entry.date)}
                                                </div>

                                                {/* LC No + Chevron */}
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="text-sm font-black text-gray-900 font-sans tracking-tight">
                                                        {entry.lcNo || 'N/A'}
                                                    </div>
                                                    <ChevronDownIcon className={`w-4 h-4 text-gray-400 transition-transform duration-200 shrink-0 ${isExpanded ? 'rotate-180 text-blue-600' : ''}`} />
                                                </div>

                                                {/* Product Name(s) with Total Qty Product-Wise */}
                                                {productGroups.length > 0 && (
                                                    <div className="space-y-1 pt-1">
                                                        {productGroups.map((grp, pIdx) => (
                                                            <div key={pIdx} className="flex items-center justify-between gap-3 text-xs">
                                                                <span className="font-bold text-gray-700 truncate" title={grp.productName}>
                                                                    {grp.productName || '—'}
                                                                </span>
                                                                <span className="font-black text-gray-900 font-sans shrink-0">
                                                                    {Math.round(grp.totalQty).toLocaleString('en-US')} {grp.items[0]?.unit || 'kg'}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>

                                            {isExpanded && (
                                                <div className="mt-4 space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                                                    <div className="grid grid-cols-[100px_8px_1fr] gap-y-2.5 pt-3 border-t border-gray-50 text-xs items-baseline text-left">
                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Importer</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-semibold text-gray-700 truncate max-w-xs">{entry.importer || "-"}</span>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Exporter</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-semibold text-gray-700 truncate max-w-xs">{entry.exporter || "-"}</span>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">IND C&F</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-semibold text-gray-700 truncate">{entry.indianCnF || "-"}</span>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BD C&F</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-semibold text-gray-700 truncate">{entry.bdCnF || "-"}</span>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Invoice No</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <div className="font-semibold text-gray-700 flex flex-col gap-1">
                                                            {(() => {
                                                                const invoiceNos = [...new Set((entry.entries ? entry.entries.map(e => e.invoiceNo) : [entry.invoiceNo]).filter(Boolean))];
                                                                return invoiceNos.length > 0
                                                                    ? invoiceNos.map((inv, idx) => (
                                                                        <div key={idx} className="leading-tight break-words">{inv}</div>
                                                                    ))
                                                                    : <span>-</span>;
                                                            })()}
                                                        </div>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BOE</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-bold text-gray-700">{entry.billOfEntry || "-"}</span>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Port</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-bold text-blue-600 truncate">{entry.port || "-"}</span>

                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Truck</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-bold text-gray-900">{entry.totalLcTruck}</span>

                                                        {isRequestedOnly && (
                                                            <>
                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Requested By</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-semibold text-gray-700 truncate">{formatRequestedBy(entry.requestedBy || entry.entries[0]?.requestedBy, entry.requestedByUsername || entry.entries[0]?.requestedByUsername, employeesMap)}</span>
                                                            </>
                                                        )}
                                                    </div>

                                                    <div className="grid grid-cols-[100px_8px_1fr] gap-y-2 p-3 bg-gray-50/50 rounded-xl border border-gray-100 text-xs items-baseline text-left">
                                                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Total Qty</span>
                                                        <span className="text-gray-400 font-bold">:</span>
                                                        <span className="font-bold text-gray-900">{Math.round(entry.totalQuantity).toLocaleString('en-US')} kg</span>

                                                        <span className="text-[10px] font-bold text-red-400 uppercase tracking-wider">Short</span>
                                                        <span className="text-red-300 font-bold">:</span>
                                                        <span className="font-bold text-red-500">{Math.round(entry.totalShort).toLocaleString('en-US')} kg</span>

                                                        <span className="text-[10px] font-bold text-blue-500 uppercase tracking-wider">In Qty</span>
                                                        <span className="text-blue-300 font-bold">:</span>
                                                        <span className="font-black text-blue-600">{Math.round(entry.totalInQty).toLocaleString('en-US')} kg</span>

                                                        {canShowEntryBy && (
                                                             <>
                                                                 <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Entry By</span>
                                                                 <span className="text-gray-400 font-bold">:</span>
                                                                 <span className="font-semibold text-gray-700 text-[11px] truncate">{getEntryByFirstName(entry)}</span>
                                                             </>
                                                        )}
                                                    </div>

                                                    <div className="space-y-2.5">
                                                        {productGroups.map((group, gIdx) => (
                                                            <div key={gIdx} className="bg-gray-50/70 rounded-xl border border-gray-200/70 overflow-hidden shadow-xs">
                                                                {/* Product Header */}
                                                                <div className="px-3 py-2 bg-gray-100/70 border-b border-gray-200/80 flex items-center justify-between">
                                                                    <span className="font-black text-xs text-gray-900 uppercase tracking-tight">{group.productName || '—'}</span>
                                                                    <span className="text-[11px] font-black text-gray-800 font-sans">
                                                                        {Math.round(group.totalQty).toLocaleString('en-US')} kg
                                                                    </span>
                                                                </div>

                                                                {/* Brands & Breakdown */}
                                                                <div className="divide-y divide-gray-200/60">
                                                                    {group.items.map((item, idx) => (
                                                                        <div key={idx} className="p-3 space-y-2">
                                                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                                                <div className="flex items-center gap-1.5 min-w-0">
                                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Brand:</span>
                                                                                    <span className="text-xs font-bold text-purple-700 bg-purple-50 border border-purple-100 px-2 py-0.5 rounded-md truncate max-w-[160px]">
                                                                                        {item.brand || '—'}
                                                                                    </span>
                                                                                </div>
                                                                                <div className="flex items-center gap-1.5 shrink-0">
                                                                                    {item.truckNo && (
                                                                                        <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-md">
                                                                                            Truck: {item.truckNo}
                                                                                        </span>
                                                                                    )}
                                                                                    {parseFloat(item.packet) > 0 && (
                                                                                        <span className="text-[10px] font-bold text-gray-600 bg-gray-100 border border-gray-200 px-1.5 py-0.5 rounded-md">
                                                                                            {Math.round(item.packet).toLocaleString('en-US')} bags
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                            </div>

                                                                            {/* Breakdown 3-column stats */}
                                                                            <div className="grid grid-cols-3 gap-2 p-2 bg-white rounded-lg border border-gray-100 text-center">
                                                                                <div className="text-left pl-1">
                                                                                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block">Arrival</span>
                                                                                    <span className="text-xs font-black text-gray-900 font-sans">
                                                                                        {Math.round(item.quantity).toLocaleString('en-US')} <span className="text-[9px] font-normal text-gray-400">{item.unit || 'kg'}</span>
                                                                                    </span>
                                                                                </div>
                                                                                <div className="text-center">
                                                                                    <span className="text-[9px] font-bold text-red-400 uppercase tracking-wider block">Short</span>
                                                                                    <span className="text-xs font-bold text-red-500 font-sans">
                                                                                        {Math.round(item.sweepedQuantity).toLocaleString('en-US')} <span className="text-[9px] font-normal text-red-300">{item.unit || 'kg'}</span>
                                                                                    </span>
                                                                                </div>
                                                                                <div className="text-right pr-1">
                                                                                    <span className="text-[9px] font-bold text-blue-500 uppercase tracking-wider block">In Qty</span>
                                                                                    <span className="text-xs font-black text-blue-600 font-sans">
                                                                                        {Math.round(item.inHouseQuantity).toLocaleString('en-US')} <span className="text-[9px] font-normal text-blue-300">{item.unit || 'kg'}</span>
                                                                                    </span>
                                                                                </div>
                                                                            </div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>

                                                    {/* Card Actions - Bottom Round Shape Buttons */}
                                                    <div className="pt-3 border-t border-gray-100 flex items-start justify-around gap-1 mt-3">
                                                        {/* View Details */}
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); setViewData(entry); }}
                                                            className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                            title="View Details"
                                                        >
                                                            <div className="w-11 h-11 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-blue-600 shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-blue-50 group-hover:text-blue-700 group-hover:border-blue-200 group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                <EyeIcon className="w-5 h-5 transition-transform duration-150" />
                                                            </div>
                                                            <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-blue-700">
                                                                View
                                                            </span>
                                                        </button>

                                                        {(entry.entries?.[0]?.status || entry.status || '').toLowerCase() === 'requested' ? (
                                                            <>
                                                                {canEditRequestedStock(entry) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => { e.stopPropagation(); handleEditInternal('stock', entry); }}
                                                                        className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                        title="Edit"
                                                                    >
                                                                        <div className="w-11 h-11 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                            <EditIcon className="w-5 h-5 transition-transform duration-150" />
                                                                        </div>
                                                                        <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                                                            Edit
                                                                        </span>
                                                                    </button>
                                                                )}
                                                                {canApprove && (
                                                                    <>
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => { e.stopPropagation(); handleStatusUpdate(entry, 'In Stock'); }}
                                                                            className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                            title="Accept"
                                                                        >
                                                                            <div className="w-11 h-11 rounded-full flex items-center justify-center bg-emerald-50 border border-emerald-200 text-emerald-600 shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-emerald-600 group-hover:text-white group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                                <CheckIcon className="w-5 h-5 transition-transform duration-150" />
                                                                            </div>
                                                                            <span className="text-[11.5px] font-semibold text-emerald-700 text-center leading-[1.2] tracking-[-0.01em]">
                                                                                Accept
                                                                            </span>
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => { e.stopPropagation(); handleStatusUpdate(entry, 'Rejected'); }}
                                                                            className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                            title="Reject"
                                                                        >
                                                                            <div className="w-11 h-11 rounded-full flex items-center justify-center bg-rose-50 border border-rose-200 text-rose-600 shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-rose-600 group-hover:text-white group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                                <XIcon className="w-5 h-5 transition-transform duration-150" />
                                                                            </div>
                                                                            <span className="text-[11.5px] font-semibold text-rose-700 text-center leading-[1.2] tracking-[-0.01em]">
                                                                                Reject
                                                                            </span>
                                                                        </button>
                                                                    </>
                                                                )}
                                                            </>
                                                        ) : (
                                                            <>
                                                                {canEdit && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => { e.stopPropagation(); handleEditInternal('stock', entry); }}
                                                                        className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                        title="Edit"
                                                                    >
                                                                        <div className="w-11 h-11 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-[#f1f5f9] group-hover:text-[#1e293b] group-hover:border-[#cbd5e1] group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                            <EditIcon className="w-5 h-5 transition-transform duration-150" />
                                                                        </div>
                                                                        <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-[#1e293b]">
                                                                            Edit
                                                                        </span>
                                                                    </button>
                                                                )}
                                                                {canDelete && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            const ids = entry.allIds || entry.entries.map(e => e._id);
                                                                            setSelectedItems(new Set(ids));
                                                                            onDelete('stock', null, true, entry);
                                                                        }}
                                                                        className="group flex-1 flex flex-col items-center justify-center gap-1.5 py-1 px-1 min-w-0 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                                                                        title="Delete"
                                                                    >
                                                                        <div className="w-11 h-11 rounded-full flex items-center justify-center bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] transition-all duration-200 group-hover:bg-red-50 group-hover:text-red-600 group-hover:border-red-200 group-hover:scale-105 group-active:scale-95 shrink-0">
                                                                            <TrashIcon className="w-5 h-5 transition-transform duration-150" />
                                                                        </div>
                                                                        <span className="text-[11.5px] font-semibold text-[#475569] text-center leading-[1.2] tracking-[-0.01em] transition-colors group-hover:text-red-600">
                                                                            Delete
                                                                        </span>
                                                                    </button>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>

                        <PaginationBar
                            currentPage={currentPage}
                            pageSize={pageSize}
                            totalItems={groupedRecordsList.length}
                            totalUnfiltered={effectiveStockRecords ? effectiveStockRecords.filter(item => !isPurchaseReceiveItem(item)).length : 0}
                            onPageChange={setCurrentPage}
                            onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
                            pageSizeOptions={['all', 15, 30, 50, 100]}
                            itemName="LC Receives"
                        />
                    </div>
                </div>
            )
        }
            {viewData && <ViewDetailsModal data={viewData} costOfGoods={costOfGoods} employeesMap={employeesMap} onClose={() => setViewData(null)} />}
            {confirmModalConfig && (
                <ConfirmModal
                    isOpen={!!confirmModalConfig}
                    title={confirmModalConfig.title}
                    message={confirmModalConfig.message}
                    type={confirmModalConfig.type}
                    confirmText={confirmModalConfig.confirmText}
                    cancelText={confirmModalConfig.cancelText}
                    isSubmitting={isSubmitting}
                    onConfirm={confirmModalConfig.onConfirm}
                    onClose={confirmModalConfig.onClose || (() => setConfirmModalConfig(null))}
                />
            )}
            {/* LC Receive Report Export Format Selection Modal */}
            <ReportFormatModal
                isOpen={showReportFormatModal}
                onClose={() => setShowReportFormatModal(false)}
                title="LC Receive Report"
                subtitle="Select your preferred format to export or preview LC receive records"
                onExportPdf={() => {
                    setShowLcReport(true);
                }}
                onExportExcel={() => {
                    generateLCReceiveReportExcel(effectiveLcReceiveRecords || lcReceiveRecords, lcFilters, memoizedSummary || lcReceiveSummary);
                }}
            />
        </div>
    );
}

const ConfirmModal = ({ isOpen, onClose, onConfirm, title, message, type = 'danger', confirmText = 'Confirm', cancelText = 'Cancel', isSubmitting = false }) => {
    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div className="bg-white border border-gray-100 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center transform transition-all animate-in zoom-in-95 duration-200">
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
                            className="w-full px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-xl transition-all disabled:opacity-50 cursor-pointer"
                        >
                            {cancelText}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onConfirm || onClose}
                        disabled={isSubmitting}
                        className={`w-full px-4 py-2.5 text-white text-xs font-bold rounded-xl shadow-lg transition-all transform active:scale-95 disabled:opacity-50 cursor-pointer ${
                            type === 'danger'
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
        </div>
    );
};

export default LCReceive;
