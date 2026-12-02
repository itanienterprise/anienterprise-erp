/**
 * Shared helpers for calculating C&F agent earnings, explicit LC Expense
 * payments, payment allocation status, and net balance.
 */

export const toYYYYMMDD = (dateVal) => {
    if (!dateVal) return '';
    if (typeof dateVal === 'string') {
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) return dateVal;
        if (dateVal.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(dateVal)) {
            return dateVal.slice(0, 10);
        }
    }
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

export const normalizeLcNo = (lc) => String(lc || '').replace(/\s+/g, '').toLowerCase().trim();

const isCnFNameMatch = (cnfType, targetName, indName, bdName) => {
    const ind = (indName || '').toLowerCase().trim();
    const bd = (bdName || '').toLowerCase().trim();
    if (cnfType === 'Indian') return ind === targetName;
    if (cnfType === 'BD') return bd === targetName;
    return ind === targetName || bd === targetName;
};

const computeStockCommission = (record, cnf, targetName) => {
    const recordIndCnF = (record.indianCnF || '').toLowerCase().trim();
    const isIndian = recordIndCnF === targetName;

    if (isIndian && record.indCnFCost !== undefined && record.indCnFCost !== null && record.indCnFCost !== '') {
        return parseFloat(record.indCnFCost) || 0;
    }
    if (!isIndian && record.bdCnFCost !== undefined && record.bdCnFCost !== null && record.bdCnFCost !== '') {
        return parseFloat(record.bdCnFCost) || 0;
    }

    let commission = parseFloat(cnf.commission) || 0;
    if (isIndian && record.indCnFComm !== undefined && record.indCnFComm !== null && record.indCnFComm !== '') {
        commission = parseFloat(record.indCnFComm);
    } else if (!isIndian && record.bdCnFComm !== undefined && record.bdCnFComm !== null && record.bdCnFComm !== '') {
        commission = parseFloat(record.bdCnFComm);
    }

    const rawUom = isIndian
        ? (record.indCnFUom || record.uom || cnf.uom || cnf.commissionType || 'QTY')
        : (record.bdCnFUom || record.uom || cnf.uom || cnf.commissionType || 'QTY');
    const uom = typeof rawUom === 'string' ? rawUom.toUpperCase() : 'QTY';

    if (uom === 'QTY') {
        const qty = !isNaN(parseFloat(record.totalLcQuantity))
            ? parseFloat(record.totalLcQuantity)
            : (!isNaN(parseFloat(record.quantity)) ? parseFloat(record.quantity) : (parseFloat(record.inHouseQuantity) || 0));
        return qty * commission;
    }
    if (uom === 'BAG') {
        const bag = !isNaN(parseFloat(record.totalLcPacket))
            ? parseFloat(record.totalLcPacket)
            : (!isNaN(parseFloat(record.packet)) ? parseFloat(record.packet) : (parseFloat(record.inHousePacket) || 0));
        return bag * commission;
    }
    if (uom === 'TRUCK') {
        const truckCount = !isNaN(parseFloat(record.totalLcTruck))
            ? parseFloat(record.totalLcTruck)
            : (parseFloat(record.truckNo) || 1);
        return truckCount * commission;
    }
    return commission;
};

const computeBorderSaleCommission = (sale, cnf, targetName) => {
    const saleIndCnF = (sale.indianCnF || '').toLowerCase().trim();
    const isIndian = cnf.type === 'Indian' || saleIndCnF === targetName;

    if (isIndian && sale.indCommissionTotal) {
        return parseFloat(sale.indCommissionTotal) || 0;
    }
    if (!isIndian && sale.bdCommissionTotal) {
        return parseFloat(sale.bdCommissionTotal) || 0;
    }

    const commissionFactor = parseFloat(cnf.commission) || 0;
    const uom = (typeof cnf.uom === 'string' ? cnf.uom : (cnf.commissionType || 'QTY')).toUpperCase();
    let totalSaleComm = 0;

    (sale.items || []).forEach(item => {
        (item.brandEntries || []).forEach(entry => {
            if (uom === 'QTY') {
                totalSaleComm += (parseFloat(entry.quantity) || 0) * commissionFactor;
            } else if (uom === 'TRUCK') {
                totalSaleComm += (parseFloat(entry.truck) || 1) * commissionFactor;
            } else {
                totalSaleComm += commissionFactor;
            }
        });
    });

    return totalSaleComm;
};

/**
 * Allocates an agent's payments across earning records (stock/border sales)
 * and LC Expense bills. LC Expense bills are only marked paid via explicit
 * date-range or LC reference matches, never via general FIFO spillover.
 */
export const allocateAgentPayments = (earningRecords = [], expenseRecords = [], paymentRecords = []) => {
    const earningRecs = earningRecords.map(row => {
        const amt = parseFloat(row.totalCommission) || 0;
        return {
            ...row,
            originalAmount: amt,
            remainingDue: amt
        };
    }).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));

    const expenseRecs = expenseRecords.map(row => {
        const amt = parseFloat(row.amount) || 0;
        return {
            ...row,
            originalAmount: amt,
            remainingDue: amt
        };
    }).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));

    const payments = paymentRecords.map(p => ({
        ...p,
        remainingAmount: (parseFloat(p.amount) || 0) + (parseFloat(p.discount) || 0)
    })).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));

    const allRecsChronological = [...earningRecs, ...expenseRecs].sort(
        (a, b) => new Date(a.date || 0) - new Date(b.date || 0)
    );

    // 0. Direct Date Range matching (clamped to available payment remainingAmount)
    payments.forEach(p => {
        if (p.billFrom && p.billTo) {
            const fromDateStr = toYYYYMMDD(p.billFrom);
            const toDateStr = toYYYYMMDD(p.billTo);

            allRecsChronological.forEach(r => {
                const rDateStr = toYYYYMMDD(r.date);
                if (rDateStr && rDateStr >= fromDateStr && rDateStr <= toDateStr && r.remainingDue > 0 && p.remainingAmount > 0) {
                    const allocated = Math.min(r.remainingDue, p.remainingAmount);
                    r.remainingDue -= allocated;
                    p.remainingAmount -= allocated;
                }
            });
        }
    });

    // 1. Direct LC reference matching
    payments.forEach(p => {
        const refNorm = normalizeLcNo(p.reference);
        if (refNorm) {
            const matches = allRecsChronological.filter(r => normalizeLcNo(r.lcNo) === refNorm);
            for (const r of matches) {
                if (r.remainingDue > 0 && p.remainingAmount > 0) {
                    const allocated = Math.min(r.remainingDue, p.remainingAmount);
                    r.remainingDue -= allocated;
                    p.remainingAmount -= allocated;
                }
            }
        }
    });

    // 2. FIFO matching for leftover payment amounts across all chronological bills
    payments.forEach(p => {
        if (p.remainingAmount > 0) {
            for (const r of allRecsChronological) {
                if (r.remainingDue > 0) {
                    const allocated = Math.min(r.remainingDue, p.remainingAmount);
                    r.remainingDue -= allocated;
                    p.remainingAmount -= allocated;
                    if (p.remainingAmount <= 0) break;
                }
            }
        }
    });

    return {
        earningsWithStatus: earningRecs.map(r => ({
            ...r,
            remainingDue: r.remainingDue,
            paidAmount: Math.max(0, r.originalAmount - r.remainingDue),
            paymentStatus: r.remainingDue <= 0.01 ? 'Paid' : 'Due'
        })),
        expensesWithStatus: expenseRecs.map(r => {
            const paidAmount = Math.max(0, r.originalAmount - r.remainingDue);
            let paymentStatus = 'Due';
            if (r.remainingDue <= 0.01) paymentStatus = 'Paid';
            else if (paidAmount > 0.01) paymentStatus = 'Partial Paid';
            return {
                ...r,
                remainingDue: r.remainingDue,
                paidAmount,
                paymentStatus
            };
        })
    };
};

/**
 * Computes an agent's totalBalance = stockEarned + salesEarned + expenseEarned - paid.
 */
export const computeAgentCnfBalance = ({ cnf, allStock = [], allSales = [], allPayments = [], allExpenses = [] }) => {
    const targetName = (cnf.name || '').toLowerCase().trim();
    let stockAndSalesEarned = 0;

    allStock.forEach(record => {
        if (!isCnFNameMatch(cnf.type, targetName, record.indianCnF, record.bdCnF)) return;
        const status = (record.status || '').toLowerCase();
        if (status.includes('requested') || status.includes('rejected')) return;

        stockAndSalesEarned += computeStockCommission(record, cnf, targetName);
    });

    allSales.forEach(sale => {
        const sTypeLow = (sale.saleType || '').toLowerCase().trim();
        const isBorder = sTypeLow === 'border' || sTypeLow === 'border sale' || (sale.invoiceNo || '').startsWith('BS');
        if (!isBorder) return;
        if (sale.status && sale.status.toLowerCase().includes('rejected')) return;
        if (!isCnFNameMatch(cnf.type, targetName, sale.indianCnF, sale.bdCnf)) return;

        stockAndSalesEarned += computeBorderSaleCommission(sale, cnf, targetName);
    });

    const expenseEarned = allExpenses.reduce((sum, exp) => {
        const expCnF = (exp.cnfAgent || '').toLowerCase().trim();
        if (expCnF === targetName && exp.type === 'bill') {
            return sum + (parseFloat(exp.amount) || 0);
        }
        return sum;
    }, 0);

    const paid = allPayments.reduce((sum, payment) => {
        const pStatus = (payment.status || '').toLowerCase();
        if (pStatus === 'requested' || pStatus === 'rejected') return sum;
        if (payment.cnfId === cnf._id) {
            return sum + (parseFloat(payment.amount) || 0) + (parseFloat(payment.discount) || 0);
        }
        return sum;
    }, 0);

    return stockAndSalesEarned + expenseEarned - paid;
};
