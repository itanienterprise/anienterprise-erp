import * as XLSX from 'xlsx';
import { formatDate, computeCustomerBalance, getLocalDateString, getIsoDateString, calculatePurchaseRemainingQty } from './helpers';
import { calculateStockData } from './stockHelpers';
import { getLcMilestoneFinances, getLcOpenCostMap, getLcOpenCost } from './lcValueUtils';

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Exporter Profile Transaction Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Object} exporter - Exporter details
 * @param {Array} records - List of filtered transaction records
 * @param {Object} filters - Active filter settings
 */
export const generateExporterProfileReportExcel = (exporter, records = [], filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['EXPORTER TRANSACTION REPORT']);
        rows.push([]);

        // 2. Report & Exporter Metadata
        const startStr = formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate);
        const endStr = formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate);
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);

        rows.push([
            'Exporter:',
            exporter?.name || '-',
            '',
            '',
            'Date Range:',
            `${startStr} to ${endStr}`,
            '',
            '',
            'Printed On:',
            dateStr
        ]);

        rows.push([
            'Contact Person:',
            exporter?.contactPerson || '-',
            '',
            '',
            'Phone:',
            exporter?.phone || '-',
            '',
            '',
            'BIN | TIN | IRC:',
            `${exporter?.bin || '-'} | ${exporter?.tin || '-'} | ${exporter?.irc || '-'}`
        ]);

        if (exporter?.address) {
            rows.push(['Office Address:', exporter.address]);
        }

        // Active filters row
        const filterBadges = [];
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.supplier) filterBadges.push(`Supplier: ${filters.supplier}`);
        if (filters?.product) filterBadges.push(`Product: ${filters.product}`);
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);
        if (filters?.port) filterBadges.push(`Port: ${filters.port}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        rows.push([]); // Blank separator

        // 3. Table Headers
        const tableHeaders = [
            'Date',
            'Invoice No',
            'LC No',
            'Supplier',
            'Port',
            'Product',
            'Brand',
            'Total Bill',
            'Truck',
            'Bag',
            'Qty (KG)',
            'Rate (TK)',
            'Total (TK)',
            'Balance (TK)'
        ];
        rows.push(tableHeaders);

        // 4. Data Rows & Totals Calculation
        let totalBillSum = 0;
        let totalBagSum = 0;
        let totalQtySum = 0;
        let totalAmountSum = 0;
        let runningBalance = 0;

        (records || []).forEach((r) => {
            const rowTotal = (parseFloat(r.rate) || 0) * (parseFloat(r.qty) || 0);
            runningBalance += rowTotal;

            const bill = parseFloat(r.totalBill) || 0;
            const bag = parseFloat(r.bag) || 0;
            const qty = parseFloat(r.qty) || 0;
            const rate = parseFloat(r.rate) || 0;

            totalBillSum += bill;
            totalBagSum += bag;
            totalQtySum += qty;
            totalAmountSum += rowTotal;

            rows.push([
                formatDate(r.date),
                r.invoiceNo || '-',
                r.lcNo || '-',
                r.supplier || '-',
                r.port || '-',
                r.product || '-',
                r.brand || '-',
                bill > 0 ? (r.currency ? `${bill.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${r.currency}` : bill) : '-',
                r.truck || '-',
                bag > 0 ? Math.round(bag) : 0,
                qty > 0 ? Math.round(qty) : 0,
                rate > 0 ? rate : 0,
                rowTotal > 0 ? rowTotal : 0,
                (r.source !== 'sale' && runningBalance > 0) ? runningBalance : 0
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            totalBillSum > 0 ? totalBillSum : '—',
            '—',
            totalBagSum > 0 ? Math.round(totalBagSum) : '—',
            totalQtySum > 0 ? Math.round(totalQtySum) : '—',
            '—',
            totalAmountSum > 0 ? totalAmountSum : '—',
            totalAmountSum > 0 ? totalAmountSum : '—'
        ]);

        // 6. Build Workbook & Worksheet
        const ws = XLSX.utils.aoa_to_sheet(rows);

        // Auto column widths
        ws['!cols'] = [
            { wch: 14 }, // Date
            { wch: 22 }, // Invoice No
            { wch: 20 }, // LC No
            { wch: 22 }, // Supplier
            { wch: 14 }, // Port
            { wch: 18 }, // Product
            { wch: 18 }, // Brand
            { wch: 18 }, // Total Bill
            { wch: 10 }, // Truck
            { wch: 12 }, // Bag
            { wch: 14 }, // Qty (KG)
            { wch: 14 }, // Rate (TK)
            { wch: 18 }, // Total (TK)
            { wch: 18 }  // Balance (TK)
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Exporter Report');

        // 7. Trigger Browser Download via Blob
        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const safeName = (exporter?.name || 'Exporter')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .substring(0, 30);
        const fileName = `${safeName}_Transaction_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Excel report:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Supplier Profile Transaction Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Object} supplier - Supplier details
 * @param {Array} records - List of filtered transaction records
 * @param {Object} filters - Active filter settings
 */
export const generateSupplierProfileReportExcel = (supplier, records = [], filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['SUPPLIER TRANSACTION REPORT']);
        rows.push([]);

        // 2. Metadata
        const startStr = formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate);
        const endStr = formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate);
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);

        const expList = Array.isArray(supplier?.exporters) && supplier.exporters.length > 0
            ? supplier.exporters.join(', ')
            : (supplier?.exporter || '-');

        rows.push([
            'Supplier:',
            supplier?.name || '-',
            '',
            '',
            'Date Range:',
            `${startStr} to ${endStr}`,
            '',
            '',
            'Printed On:',
            dateStr
        ]);

        rows.push([
            'Contact Person:',
            supplier?.contactPerson || '-',
            '',
            '',
            'Phone:',
            supplier?.phone || '-',
            '',
            '',
            'Associated Exporters:',
            expList
        ]);

        if (supplier?.address) {
            rows.push(['Office Address:', supplier.address]);
        }

        if (supplier?.email) {
            rows.push(['Email:', supplier.email]);
        }

        const filterBadges = [];
        if (filters?.product) filterBadges.push(`Product: ${filters.product}`);
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        rows.push([]);

        // 3. Table Headers
        const tableHeaders = [
            'Date',
            'Invoice No',
            'LC No',
            'Product',
            'Brand',
            'Invoice Qty (KG)',
            'Receive Qty (KG)',
            'Total Bill'
        ];
        rows.push(tableHeaders);

        // 4. Data Rows & Totals Calculation
        let totalInv = 0;
        let totalRec = 0;
        let totalBill = 0;

        (records || []).forEach((r) => {
            const invQty = parseFloat(r.invoiceQty) || 0;
            const recQty = parseFloat(r.receiveQty) || 0;
            const bill = parseFloat(r.totalBill) || 0;

            totalInv += invQty;
            totalRec += recQty;
            totalBill += bill;

            rows.push([
                formatDate(r.date),
                r.invoiceNo || '-',
                r.lcNo || '-',
                r.product || '-',
                r.brand || '-',
                invQty > 0 ? Math.round(invQty) : 0,
                recQty > 0 ? Math.round(recQty) : 0,
                bill > 0 ? (r.currency ? `${bill.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${r.currency}` : bill) : '-'
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            totalInv > 0 ? Math.round(totalInv) : '—',
            totalRec > 0 ? Math.round(totalRec) : '—',
            totalBill > 0 ? totalBill : '—'
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 14 }, // Date
            { wch: 22 }, // Invoice No
            { wch: 20 }, // LC No
            { wch: 22 }, // Product
            { wch: 20 }, // Brand
            { wch: 18 }, // Invoice Qty
            { wch: 18 }, // Receive Qty
            { wch: 20 }  // Total Bill
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Supplier Report');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const safeName = (supplier?.name || 'Supplier')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .substring(0, 30);
        const fileName = `${safeName}_Transaction_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Supplier Excel report:', err);
        alert(`Failed to generate Supplier Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Bank LC Bill History Report.
 * Matches all data, calculations, summary cards, and layout of the PDF and UI reports.
 * 
 * @param {Array} reportData - Filtered LC bill history records
 * @param {string} bankName - Name of the bank
 * @param {Object} filters - Active filter settings
 */
export const generateLcBillHistoryReportExcel = (reportData = [], bankName = '', filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['LC BILL HISTORY REPORT']);
        rows.push([]);

        // 2. Report & Bank Metadata
        let dateRangeStr = '';
        if (filters.quickRange && filters.quickRange !== 'all') {
            if (filters.quickRange === 'weekly') {
                dateRangeStr = 'Weekly (Current Week)';
            } else if (filters.quickRange === 'monthly') {
                const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                const monthName = months[(filters.selectedMonth || new Date().getMonth() + 1) - 1];
                const year = filters.selectedYear || new Date().getFullYear();
                dateRangeStr = `${monthName} ${year}`;
            } else if (filters.quickRange === 'yearly') {
                const year = filters.selectedYear || new Date().getFullYear();
                dateRangeStr = `Year: ${year}`;
            } else if (filters.quickRange === 'custom') {
                const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
                const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
                dateRangeStr = `${start} to ${end}`;
            }
        } else if (filters.startDate || filters.endDate) {
            const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
            const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
            dateRangeStr = `${start} to ${end}`;
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);

        rows.push([
            'Bank Name:',
            bankName || '-',
            '',
            'Date Range:',
            dateRangeStr || 'All Records',
            '',
            'Printed On:',
            dateStr
        ]);

        const filterBadges = [];
        if (filters.billType) filterBadges.push(`Bill Type: ${filters.billType}`);
        if (filters.importer) filterBadges.push(`Importer: ${filters.importer}`);
        if (filters.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        // 3. Financial Summary Card
        const totalMarginPaid = reportData.reduce((s, r) => s + (parseFloat(r.marginPaid) || 0), 0);
        const totalMarginReturn = reportData.reduce((s, r) => s + (parseFloat(r.marginReturn) || 0), 0);
        const totalBankPaid = reportData.reduce((s, r) => s + (parseFloat(r.bankPaid) || 0), 0);

        rows.push([]);
        rows.push(['FINANCIAL SUMMARY']);
        rows.push(['Total Margin Paid (TK):', totalMarginPaid]);
        rows.push(['Total Margin Return (TK):', totalMarginReturn]);
        rows.push(['Total Bank Charge (TK):', totalBankPaid]);
        rows.push([]);

        // 4. Table Headers
        const tableHeaders = [
            'SL',
            'Date',
            'LC No',
            'Importer',
            'Bill Type',
            'Margin Paid (TK)',
            'Margin Return (TK)',
            'Bank Charge (TK)'
        ];
        rows.push(tableHeaders);

        // 5. Data Rows
        (reportData || []).forEach((row, idx) => {
            const mPaid = parseFloat(row.marginPaid) || 0;
            const mRet = parseFloat(row.marginReturn) || 0;
            const bPaid = parseFloat(row.bankPaid) || 0;

            rows.push([
                idx + 1,
                formatDate(row.date),
                row.lcNo && row.lcNo.length > 6 ? row.lcNo.slice(-6) : (row.lcNo || '-'),
                row.importer || '-',
                row.billType || '-',
                mPaid > 0 ? mPaid : 0,
                mRet > 0 ? mRet : 0,
                bPaid > 0 ? bPaid : 0
            ]);
        });

        // 6. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            totalMarginPaid > 0 ? totalMarginPaid : '—',
            totalMarginReturn > 0 ? totalMarginReturn : '—',
            totalBankPaid > 0 ? totalBankPaid : '—'
        ]);

        // 7. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // LC No
            { wch: 28 }, // Importer
            { wch: 20 }, // Bill Type
            { wch: 22 }, // Margin Paid
            { wch: 22 }, // Margin Return
            { wch: 22 }  // Bank Charge
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'LC Bill History');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const safeName = (bankName || 'Bank')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .substring(0, 30);
        const fileName = `${safeName}_LC_Bill_History_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Bank LC Bill Excel report:', err);
        alert(`Failed to generate Bank Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the C&F Agent List Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} agents - Filtered C&F agents list
 * @param {string} moduleType - Module type ('Indian' or 'BD' or '')
 */
export const generateCnFAgentListReportExcel = (agents = [], moduleType = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push([`${moduleType ? moduleType + ' ' : ''}C&F AGENT REPORT`]);
        rows.push([]);

        // 2. Metadata
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        rows.push([
            'Total Agents:',
            agents.length,
            '',
            '',
            'Printed On:',
            dateStr
        ]);
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = ['SL', 'ID', 'Name', 'Contact Person', 'Phone', 'Total Balance (TK)'];
        rows.push(tableHeaders);

        // 4. Data Rows & Total Calculation
        let grandTotal = 0;
        agents.forEach((agent, index) => {
            const balance = parseFloat(agent.totalBalance) || 0;
            grandTotal += balance;
            rows.push([
                index + 1,
                agent.cnfId || '-',
                agent.name || '-',
                agent.contactPerson || '-',
                agent.phone || '-',
                balance > 0 ? balance : 0
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            grandTotal > 0 ? grandTotal : 0
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 16 }, // ID
            { wch: 30 }, // Name
            { wch: 24 }, // Contact Person
            { wch: 22 }, // Phone
            { wch: 24 }  // Total Balance
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'C&F Agent Report');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const prefix = (moduleType || 'CnF').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileName = `${prefix}_Agent_List_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting C&F Agent Excel report:', err);
        alert(`Failed to generate C&F Agent Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for C&F Agent History.
 * Supports all 4 view modes: 'earnings', 'expense', 'payments', and 'all'.
 * 
 * @param {string} mode - 'earnings' | 'expense' | 'payments' | 'all'
 * @param {Array} reportData - Records to export
 * @param {Object} agentInfo - { name, cnfId, phone }
 * @param {Object} filters - Active filter criteria
 */
export const generateCnFHistoryExcel = (mode = 'earnings', reportData = [], agentInfo = {}, filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);

        const modeTitles = {
            earnings: 'C&F EARNINGS REPORT',
            expense: 'C&F LC EXPENSE REPORT',
            payments: 'C&F PAYMENT HISTORY REPORT',
            all: 'C&F ALL TRANSACTIONS REPORT'
        };
        rows.push([modeTitles[mode] || 'C&F HISTORY REPORT']);
        rows.push([]);

        // 2. Agent Metadata
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        rows.push([
            'Agent ID:',
            agentInfo.cnfId || '-',
            '',
            'Agent Name:',
            agentInfo.name || '-',
            '',
            'Printed On:',
            dateStr
        ]);

        rows.push([
            'Contact No:',
            agentInfo.phone || '-'
        ]);

        const filterBadges = [];
        if (filters?.port) filterBadges.push(`Port: ${filters.port}`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.productName) filterBadges.push(`Product: ${filters.productName}`);
        if (filters?.startDate || filters?.endDate) {
            const start = formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate);
            const end = formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate);
            filterBadges.push(`Date: ${start} to ${end}`);
        }

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]);

        let cols = [];

        // 3. Table Rows based on mode
        if (mode === 'earnings') {
            rows.push(['Date', 'LC No', 'Importer', 'Exporter', 'Product', 'Port', 'Truck', 'BOE No', 'Qty', 'Commission', 'Total']);
            let totalTrucks = 0;
            let totalQty = 0;
            let totalCommission = 0;

            const sorted = [...reportData].sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
            sorted.forEach(row => {
                const truck = parseFloat(row.truck) || 0;
                const qty = parseFloat(row.qty) || 0;
                const totComm = parseFloat(row.totalCommission) || 0;
                totalTrucks += truck;
                totalQty += qty;
                totalCommission += totComm;

                rows.push([
                    formatDate(row.date),
                    row.lcNo ? (row.lcNo.toString().length > 5 ? row.lcNo.toString().slice(-5) : row.lcNo.toString()) : '-',
                    row.importer || '-',
                    row.exporter || '-',
                    row.product || '-',
                    row.port || '-',
                    truck > 0 ? truck : 0,
                    row.billOfEntry || '-',
                    qty > 0 ? qty : 0,
                    (row.uom || '').toUpperCase() === 'BOE' ? '-' : (parseFloat(row.commission) || 0),
                    totComm > 0 ? totComm : 0
                ]);
            });

            rows.push([
                'GRAND TOTAL', '', '', '', '', '',
                totalTrucks > 0 ? totalTrucks : '—',
                '',
                totalQty > 0 ? totalQty : '—',
                '',
                totalCommission > 0 ? totalCommission : '—'
            ]);

            cols = [
                { wch: 14 }, { wch: 14 }, { wch: 24 }, { wch: 24 }, { wch: 18 },
                { wch: 16 }, { wch: 10 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 18 }
            ];
        } else if (mode === 'expense') {
            rows.push(['Billing Date', 'LC No', 'Importer', 'Product', 'Port', 'Amount']);
            let totalAmount = 0;

            reportData.forEach(row => {
                const amt = parseFloat(row.amount) || 0;
                totalAmount += amt;
                rows.push([
                    formatDate(row.date),
                    row.lcNo ? (row.lcNo.toString().length > 5 ? row.lcNo.toString().slice(-5) : row.lcNo.toString()) : '-',
                    row.importer || '-',
                    row.product || '-',
                    row.port || '-',
                    amt > 0 ? amt : 0
                ]);
            });

            rows.push(['GRAND TOTAL', '', '', '', '', totalAmount > 0 ? totalAmount : '—']);

            cols = [{ wch: 14 }, { wch: 14 }, { wch: 26 }, { wch: 20 }, { wch: 16 }, { wch: 20 }];
        } else if (mode === 'payments') {
            rows.push(['Date', 'Payment Method', 'Bank Name / Reference', 'Amount Paid', 'Discount']);
            let totalAmount = 0;
            let totalDiscount = 0;

            reportData.forEach(row => {
                const amt = parseFloat(row.amount) || 0;
                const disc = parseFloat(row.discount) || 0;
                totalAmount += amt;
                totalDiscount += disc;

                rows.push([
                    formatDate(row.date),
                    row.method || '-',
                    row.bankName ? (row.reference ? `${row.reference} / ${row.bankName}` : row.bankName) : (row.reference || '-'),
                    amt > 0 ? amt : 0,
                    disc > 0 ? disc : 0
                ]);
            });

            rows.push(['GRAND TOTAL', '', '', totalAmount > 0 ? totalAmount : '—', totalDiscount > 0 ? totalDiscount : '—']);

            cols = [{ wch: 14 }, { wch: 20 }, { wch: 30 }, { wch: 18 }, { wch: 18 }];
        } else {
            // 'all'
            rows.push(['Date', 'LC No', 'Importer', 'Product', 'Port', 'Qty (KG)', 'Truck', 'Billing Amount', 'Method', 'Bank / Reference', 'Paid', 'Discount', 'Balance']);
            let totalBilling = 0;
            let totalPaid = 0;
            let totalDiscount = 0;
            let totalQty = 0;
            let totalTrucks = 0;

            reportData.forEach(row => {
                const billing = parseFloat(row.billingAmount) || 0;
                const paid = parseFloat(row.amount) || 0;
                const disc = parseFloat(row.discount) || 0;
                const qtyVal = parseFloat(row.qty) || 0;
                const rawTruck = (row.truckCount !== undefined && row.truckCount !== null && row.truckCount !== '' && row.truckCount !== '-' && row.truckCount !== 0 && row.truckCount !== '0')
                    ? row.truckCount
                    : (row.truck && row.truck !== '-' ? row.truck : '-');
                const truckVal = rawTruck !== '-' ? rawTruck : '-';

                totalBilling += billing;
                totalPaid += paid;
                totalDiscount += disc;
                totalQty += qtyVal;
                const truckNum = parseFloat(truckVal);
                if (!isNaN(truckNum)) totalTrucks += truckNum;

                rows.push([
                    formatDate(row.date),
                    row.lcNo ? (row.lcNo.toString().length > 5 ? row.lcNo.toString().slice(-5) : row.lcNo.toString()) : '-',
                    row.importer || '-',
                    row.product || '-',
                    row.port || '-',
                    qtyVal > 0 ? `${qtyVal} kg` : (row.qty && row.qty !== '-' ? row.qty : '-'),
                    truckVal,
                    billing > 0 ? billing : 0,
                    row.method || '-',
                    row.bankName ? (row.reference ? `${row.reference} / ${row.bankName}` : row.bankName) : (row.reference || '-'),
                    paid > 0 ? paid : 0,
                    disc > 0 ? disc : 0,
                    row.runningBalance !== undefined ? row.runningBalance : 0
                ]);
            });

            rows.push([
                'GRAND TOTAL', '', '', '', '',
                totalQty > 0 ? totalQty : '—',
                totalTrucks > 0 ? totalTrucks : '—',
                totalBilling > 0 ? totalBilling : '—',
                '', '',
                totalPaid > 0 ? totalPaid : '—',
                totalDiscount > 0 ? totalDiscount : '—',
                ''
            ]);

            cols = [
                { wch: 14 }, { wch: 14 }, { wch: 24 }, { wch: 20 }, { wch: 16 },
                { wch: 14 }, { wch: 10 }, { wch: 18 }, { wch: 16 }, { wch: 26 },
                { wch: 16 }, { wch: 16 }, { wch: 18 }
            ];
        }

        // 4. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = cols;

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Agent History');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const safeAgent = (agentInfo.name || 'Agent').replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 20);
        const fileName = `${safeAgent}_${mode}_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting C&F History Excel report:', err);
        alert(`Failed to generate C&F History Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for C&F Payment Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} payments - Filtered payments list
 * @param {Object} filters - Active filter settings
 */
export const generateCnFPaymentsListReportExcel = (payments = [], filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['C&F PAYMENT REPORT']);
        rows.push([]);

        // 2. Metadata
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        rows.push([
            'Total Records:',
            payments.length,
            '',
            '',
            'Printed On:',
            dateStr
        ]);

        const filterBadges = [];
        if (filters?.cnfName) filterBadges.push(`C&F Agent: ${filters.cnfName}`);
        if (filters?.type || filters?.cnfType) filterBadges.push(`Type: ${filters.type || filters.cnfType}`);
        if (filters?.startDate || filters?.endDate) {
            const start = formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate);
            const end = formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate);
            filterBadges.push(`Date: ${start} to ${end}`);
        }

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = ['SL', 'Date', 'C&F Agent', 'Type', 'Method', 'Reference / Bank', 'Amount (TK)', 'Discount (TK)'];
        rows.push(tableHeaders);

        // 4. Data Rows & Total Calculation
        let totalAmount = 0;
        let totalDiscount = 0;

        payments.forEach((p, index) => {
            const amt = parseFloat(p.amount) || 0;
            const disc = parseFloat(p.discount) || 0;
            totalAmount += amt;
            totalDiscount += disc;

            let bankDetails = p.bankName || '';
            if (bankDetails) {
                if (p.branch) bankDetails += ` (${p.branch})`;
                if (p.accountNo) bankDetails += ` [A/C: ${p.accountNo}]`;
            }
            const refBank = bankDetails
                ? (p.reference ? `${bankDetails} - Ref: ${p.reference}` : bankDetails)
                : (p.reference || '-');
            const billRange = (p.billFrom && p.billTo) ? ` (${formatDate(p.billFrom)} - ${formatDate(p.billTo)})` : '';

            rows.push([
                index + 1,
                formatDate(p.date),
                p.cnfName || '-',
                p.cnfType || '-',
                p.method || '-',
                refBank + billRange,
                amt > 0 ? amt : 0,
                disc > 0 ? disc : 0
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            totalAmount > 0 ? totalAmount : 0,
            totalDiscount > 0 ? totalDiscount : 0
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 24 }, // C&F Agent
            { wch: 14 }, // Type
            { wch: 16 }, // Method
            { wch: 32 }, // Reference / Bank
            { wch: 18 }, // Amount
            { wch: 18 }  // Discount
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'C&F Payments');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `CnF_Payment_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting C&F Payment Excel report:', err);
        alert(`Failed to generate C&F Payment Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for IP Management Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} reportData - Filtered IP records
 * @param {Object} totals - Precalculated totals (quantity, remainingQuantity, ipBalance, totalLcCount)
 * @param {string} searchQuery - Current search filter text
 * @param {Object} filters - Active filter settings (startDate, endDate, importer, port, productName)
 */
export const generateIPManagementReportExcel = (reportData = [], totals = {}, searchQuery = '', filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['IP MANAGEMENT REPORT']);
        rows.push([]);

        // 2. Metadata
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            currentDateStr
        ]);

        const filterBadges = [];
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        if (filters.importer) filterBadges.push(`Importer: ${filters.importer}`);
        if (filters.port) filterBadges.push(`Port: ${filters.port}`);
        if (filters.productName) filterBadges.push(`Product: ${filters.productName}`);
        const statusList = Array.isArray(filters?.status)
            ? filters.status
            : (filters?.status ? [filters.status] : []);
        if (statusList.length > 0 && !statusList.includes('all')) {
            const statusLabel = (statusList.length === 1 && statusList[0] === 'except_expired')
                ? 'All (Except Expired)'
                : statusList.join(', ');
            filterBadges.push(`Status: ${statusLabel}`);
        }

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = [
            'SL',
            'Date',
            'Close Date',
            'IP Number',
            'Reference No',
            'Importer',
            'Port',
            'Product Name',
            'Quantity (KG)',
            'LC Rem (KG)',
            'IP Balance (KG)',
            'Total LC',
            'Status'
        ];
        rows.push(tableHeaders);

        // 4. Data Rows
        reportData.forEach((record, index) => {
            rows.push([
                index + 1,
                formatDate(record.openingDate),
                formatDate(record.closeDate),
                String(record.ipNumber || '-').trim(),
                String(record.referenceNo || '-').trim(),
                String(record.ipParty || '-').trim(),
                String(record.port || '-').trim(),
                String(record.productName || '-').trim(),
                parseFloat(record.quantity) || 0,
                parseFloat(record.remainingQuantity) || 0,
                parseFloat(record.ipBalance) || 0,
                parseInt(record.totalLcCount) || 0,
                String(record.computedStatus || record.status || 'Active')
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totals.totalQuantity || 0,
            totals.totalRemainingQuantity || 0,
            totals.totalIpBalance || 0,
            totals.totalLcCount || 0,
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 14 }, // Close Date
            { wch: 20 }, // IP Number
            { wch: 16 }, // Ref No
            { wch: 28 }, // Importer
            { wch: 18 }, // Port
            { wch: 26 }, // Product Name
            { wch: 18 }, // Quantity
            { wch: 18 }, // LC Rem
            { wch: 18 }, // IP Balance
            { wch: 12 }, // Total LC
            { wch: 14 }  // Status
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'IP Management');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `IP_Management_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting IP Management Excel report:', err);
        alert(`Failed to generate IP Management Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for Insurance Payment Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} payments - Filtered insurance payments
 * @param {Object} filters - Active filter settings (startDate, endDate, companyName)
 * @param {Array} lcs - LC records list for gross premium and expected return mapping
 */
export const generateInsurancePaymentReportExcel = (payments = [], filters = {}, lcs = []) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['INSURANCE PAYMENT REPORT']);
        rows.push([]);

        // 2. Metadata
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const dateRangeStr = (filters?.startDate || filters?.endDate)
            ? `${filters.startDate ? formatDate(filters.startDate) : 'Start'} to ${filters.endDate ? formatDate(filters.endDate) : 'Present'}`
            : 'All Time';

        rows.push([
            'Date Range:',
            dateRangeStr,
            '',
            '',
            'Printed On:',
            currentDateStr
        ]);

        const filterBadges = [];
        if (filters?.companyName) filterBadges.push(`Company: ${filters.companyName}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        rows.push(['Total Records:', payments.length]);
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = [
            'SL',
            'Date',
            'Insurance Company',
            'LC No',
            'Method',
            'Reference',
            'Gross Premium (TK)',
            'Return Amount (TK)',
            'Paid (TK)',
            'Adjusted (TK)',
            'Status'
        ];
        rows.push(tableHeaders);

        // 4. Data Rows & Total Calculation
        let totalPaid = 0;
        let totalAdjusted = 0;

        const sortedPayments = [...payments].sort((a, b) => new Date(b.date) - new Date(a.date));
        sortedPayments.forEach((p, idx) => {
            const lc = (lcs || []).find(l => l.lcNo === p.lcNo);
            const paidVal = p.type === 'Return Collection' ? 0 : (parseFloat(p.amount) || 0);
            const adjVal = parseFloat(p.adjustedAmount) || 0;

            const { grossPrem, expReturn } = getLcMilestoneFinances(lc, p.amendmentNo);
            const returnAmt = (p.isAdjustReturn || p.type === 'Return Collection') ? expReturn : 0;

            totalPaid += paidVal;
            totalAdjusted += adjVal;

            const lcDisplay = p.lcNo
                ? (p.amendmentNo ? `${p.lcNo} (${p.amendmentNo})` : p.lcNo)
                : '-';

            let bankDetails = p.bankName || '';
            if (bankDetails) {
                if (p.branch) bankDetails += ` (${p.branch})`;
                if (p.accountNo) bankDetails += ` [A/C: ${p.accountNo}]`;
            }
            const refDisplay = bankDetails
                ? (p.reference ? `${bankDetails} - Ref: ${p.reference}` : bankDetails)
                : ((p.reference || '').trim() || '-');

            rows.push([
                idx + 1,
                formatDate(p.date),
                p.companyName || '-',
                lcDisplay,
                p.method || '-',
                refDisplay,
                grossPrem > 0 ? grossPrem : '-',
                returnAmt > 0 ? returnAmt : 0,
                paidVal > 0 ? paidVal : 0,
                adjVal > 0 ? adjVal : '-',
                p.status || 'Adjusted'
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totalPaid > 0 ? totalPaid : 0,
            totalAdjusted > 0 ? totalAdjusted : 0,
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 28 }, // Insurance Company
            { wch: 18 }, // LC No
            { wch: 14 }, // Method
            { wch: 26 }, // Reference
            { wch: 20 }, // Gross Premium
            { wch: 20 }, // Return Amount
            { wch: 18 }, // Paid
            { wch: 18 }, // Adjusted
            { wch: 14 }  // Status
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Insurance Payments');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `Insurance_Payment_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Insurance Payment Excel report:', err);
        alert(`Failed to generate Insurance Payment Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for LC Management (General Report).
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} reportData - Formatted LC records
 * @param {Object} totals - Calculated grand totals
 * @param {string} searchQuery - Current search filter text
 * @param {Object} filters - Active filter criteria
 */
export const generateLCManagementReportExcel = (reportData = [], totals = {}, searchQuery = '', filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['LC MANAGEMENT REPORT (GENERAL)']);
        rows.push([]);

        // 2. Metadata
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            currentDateStr
        ]);

        const formatFilterVal = (val) => {
            if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean).join(', ');
            return val ? String(val).trim() : '';
        };
        const filterBadges = [];
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        const importerFilterText = formatFilterVal(filters?.importerName);
        const exporterFilterText = formatFilterVal(filters?.exporterName);
        const portFilterText = formatFilterVal(filters?.port);
        const productFilterText = formatFilterVal(filters?.productName);
        const bankFilterText = formatFilterVal(filters?.bankName);
        if (importerFilterText) filterBadges.push(`Importer: ${importerFilterText}`);
        if (exporterFilterText) filterBadges.push(`Exporter: ${exporterFilterText}`);
        if (portFilterText) filterBadges.push(`Port: ${portFilterText}`);
        if (productFilterText) filterBadges.push(`Product: ${productFilterText}`);
        if (bankFilterText) filterBadges.push(`Bank: ${bankFilterText}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = [
            'SL',
            'Date',
            'L.S. Date',
            'LC No',
            'Importer',
            'Exporter',
            'Bank',
            'Port',
            'Product',
            'Quantity (KG)',
            'LC Receive (KG)',
            'LC Balance (KG)',
            'Total Value (TK)',
            'Expense (TK)',
            'Status'
        ];
        rows.push(tableHeaders);

        // 4. Data Rows
        reportData.forEach((record, index) => {
            rows.push([
                index + 1,
                formatDate(record.openingDate),
                formatDate(record.latestShipmentDate),
                String(record.lcNo || '-').trim(),
                String(record.importerName || '-').trim(),
                String(record.exporterName || '-').trim(),
                String(record.bankName || '-').trim(),
                String(record.port || '-').trim(),
                String(record.product || '-').trim(),
                parseFloat(record.qty) || 0,
                parseFloat(record.received) || 0,
                parseFloat(record.bal) || 0,
                parseFloat(record.val) || 0,
                record.exp > 0 ? parseFloat(record.exp) : 0,
                String(record.status || 'Opened')
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totals.totalQty || 0,
            totals.totalReceived || 0,
            totals.totalBal || 0,
            totals.totalVal || 0,
            totals.totalExp || 0,
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 14 }, // L.S. Date
            { wch: 18 }, // LC No
            { wch: 26 }, // Importer
            { wch: 26 }, // Exporter
            { wch: 16 }, // Bank
            { wch: 16 }, // Port
            { wch: 24 }, // Product
            { wch: 16 }, // Qty
            { wch: 16 }, // Received
            { wch: 16 }, // Balance
            { wch: 18 }, // Total Value
            { wch: 16 }, // Expense
            { wch: 14 }  // Status
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'General Report');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `LC_General_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting LC Management General Excel report:', err);
        alert(`Failed to generate LC General Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for LC Bill Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} reportData - Formatted LC bill records
 * @param {Object} totals - Calculated grand totals
 * @param {string} searchQuery - Current search filter text
 * @param {Object} filters - Active filter criteria
 */
export const generateLCBillReportExcel = (reportData = [], totals = {}, searchQuery = '', filters = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['LC BILL REPORT']);
        rows.push([]);

        // 2. Metadata
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            currentDateStr
        ]);

        const formatFilterVal = (val) => {
            if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean).join(', ');
            return val ? String(val).trim() : '';
        };
        const filterBadges = [];
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        const importerFilterText = formatFilterVal(filters?.importerName);
        const exporterFilterText = formatFilterVal(filters?.exporterName);
        const portFilterText = formatFilterVal(filters?.port);
        const productFilterText = formatFilterVal(filters?.productName);
        const bankFilterText = formatFilterVal(filters?.bankName);
        if (importerFilterText) filterBadges.push(`Importer: ${importerFilterText}`);
        if (exporterFilterText) filterBadges.push(`Exporter: ${exporterFilterText}`);
        if (portFilterText) filterBadges.push(`Port: ${portFilterText}`);
        if (productFilterText) filterBadges.push(`Product: ${productFilterText}`);
        if (bankFilterText) filterBadges.push(`Bank: ${bankFilterText}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = [
            'SL',
            'Date',
            'LC No',
            'Importer',
            'Exporter',
            'Bank',
            'Product',
            'Bank Bill (TK)',
            'Margin Bill (TK)',
            'C&F Bill (TK)',
            'Insu. Bill (TK)',
            'Other (TK)',
            'Total Bill (TK)',
            'Paid Bill (TK)',
            'Remarks'
        ];
        rows.push(tableHeaders);

        // 4. Data Rows
        const sortedReportData = [...reportData].sort((a, b) => new Date(a.date || a.openingDate || 0) - new Date(b.date || b.openingDate || 0));

        sortedReportData.forEach((record, index) => {
            rows.push([
                index + 1,
                formatDate(record.date),
                String(record.lcNo || '-').trim(),
                String(record.importer || '-').trim(),
                String(record.exporter || '-').trim(),
                String(record.bank || '-').trim(),
                String(record.product || '-').trim(),
                record.bankCharges > 0 ? record.bankCharges : 0,
                record.marginBill > 0 ? record.marginBill : 0,
                record.cnfBill > 0 ? record.cnfBill : 0,
                record.insuranceBill > 0 ? record.insuranceBill : 0,
                record.other > 0 ? record.other : 0,
                record.totalBill > 0 ? record.totalBill : 0,
                record.paidBill > 0 ? record.paidBill : 0,
                record.remarks || '-'
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            totals.totalBankCharges || 0,
            totals.totalMarginBill || 0,
            totals.totalCnfBill || 0,
            totals.totalInsuranceBill || 0,
            totals.totalOther || 0,
            totals.totalBill || 0,
            totals.totalPaidBill || 0,
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // LC No
            { wch: 26 }, // Importer
            { wch: 26 }, // Exporter
            { wch: 16 }, // Bank
            { wch: 22 }, // Product
            { wch: 16 }, // Bank Bill
            { wch: 16 }, // Margin Bill
            { wch: 16 }, // C&F Bill
            { wch: 16 }, // Insu. Bill
            { wch: 14 }, // Other
            { wch: 18 }, // Total Bill
            { wch: 18 }, // Paid Bill
            { wch: 24 }  // Remarks
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Bill Report');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `LC_Bill_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting LC Bill Excel report:', err);
        alert(`Failed to generate LC Bill Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for LC Expense Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} expenses - Filtered and enriched LC expenses
 * @param {Object} filters - Active filter settings
 * @param {string} searchQuery - Search query string
 */
export const generateLCExpenseReportExcel = (expenses = [], filters = {}, searchQuery = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['LC EXPENSE REPORT']);
        rows.push([]);

        // 2. Metadata
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        const filterBadges = [];
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        if (filters?.expenseHead) filterBadges.push(`Expense Head: ${filters.expenseHead}`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.bankName) filterBadges.push(`Bank: ${filters.bankName}`);
        if (filters?.cnfAgent) filterBadges.push(`C&F Agent: ${filters.cnfAgent}`);
        if (filters?.insuranceCompany) filterBadges.push(`Insurance Co: ${filters.insuranceCompany}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        rows.push(['Total Records:', expenses.length]);
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = ['SL', 'Date', 'LC No', 'Expense Head', 'Name', 'Remarks', 'Amount (TK)'];
        rows.push(tableHeaders);

        // 4. Data Rows & Total Calculation
        const sortedExpenses = [...expenses].sort((a, b) => new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0));
        let grandTotal = 0;

        sortedExpenses.forEach((exp, idx) => {
            const amt = parseFloat(exp.amount) || 0;
            grandTotal += amt;

            rows.push([
                idx + 1,
                formatDate(exp.date),
                String(exp.lcNo || '-').trim(),
                String(exp.expenseHead || '-').trim(),
                String(exp.displayName || exp.name || exp.bankName || exp.cnfAgent || '-').trim(),
                String(exp.remarks || exp.description || '-').trim(),
                amt > 0 ? amt : 0
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            grandTotal > 0 ? grandTotal : 0
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // LC No
            { wch: 24 }, // Expense Head
            { wch: 24 }, // Name
            { wch: 28 }, // Remarks
            { wch: 18 }  // Amount
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'LC Expenses');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `LC_Expense_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting LC Expense Excel report:', err);
        alert(`Failed to generate LC Expense Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for Margin Return Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} records - Filtered margin return records
 * @param {Object} filters - Active filter settings
 * @param {Object} totals - Precalculated totals
 * @param {Object} lcMarginMap - Map of lcId to LC details
 * @param {string} searchQuery - Search query string
 */
export const generateMarginReturnReportExcel = (records = [], filters = {}, totals = {}, lcMarginMap = {}, searchQuery = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['MARGIN RETURN REPORT']);
        rows.push([]);

        // 2. Metadata
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        const filterBadges = [];
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.importerName) filterBadges.push(`Importer: ${filters.importerName}`);
        if (filters?.productName) filterBadges.push(`Product: ${filters.productName}`);
        if (filters?.bankName) filterBadges.push(`Bank: ${filters.bankName}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        if (totals?.totalMarginPaid !== undefined) {
            rows.push([
                'Total Margin Paid (TK):', totals.totalMarginPaid || 0,
                '',
                'Total Returned (TK):', totals.totalReturned || 0,
                '',
                'Pending Margin (TK):', totals.totalPending || 0
            ]);
        }

        rows.push(['Total Records:', records.length]);
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = ['SL', 'Date', 'LC No', 'Importer', 'Product', 'Bank', 'Branch', 'A/C No', 'Return Amount (TK)', 'Remarks'];
        rows.push(tableHeaders);

        // 4. Data Rows & Total Calculation
        const sortedRecords = [...records].sort((a, b) => new Date(a.returnDate || a.createdAt || 0) - new Date(b.returnDate || b.createdAt || 0));
        let grandTotal = 0;

        sortedRecords.forEach((r, idx) => {
            const lcDetails = lcMarginMap[r.lcId] || {};
            const amt = parseFloat(r.returnAmount) || 0;
            grandTotal += amt;

            rows.push([
                idx + 1,
                formatDate(r.returnDate),
                String(r.lcNo || '-').trim(),
                String(r.importerName || lcDetails.importerName || '-').trim(),
                String(lcDetails.productName || r.productName || '-').trim(),
                String(r.bankName || lcDetails.bankName || '-').trim(),
                String(lcDetails.bankBranch || r.bankBranch || '-').trim(),
                String(lcDetails.accountNo || r.accountNo || '-').trim(),
                amt > 0 ? amt : 0,
                String(r.remarks || '-').trim()
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            grandTotal > 0 ? grandTotal : 0,
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // LC No
            { wch: 26 }, // Importer
            { wch: 24 }, // Product
            { wch: 18 }, // Bank
            { wch: 18 }, // Branch
            { wch: 20 }, // A/C No
            { wch: 20 }, // Return Amount
            { wch: 26 }  // Remarks
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Margin Returns');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `Margin_Return_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Margin Return Excel report:', err);
        alert(`Failed to generate Margin Return Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for LC Receive Management Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} reportData - Filtered LC receive records
 * @param {Object} filters - Active filter settings
 * @param {Object} summary - Summary metrics (totalQuantity, totalPackets, totalTrucks, unit)
 */
export const generateLCReceiveReportExcel = (reportData = [], filters = {}, summary = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['LC RECEIVE REPORT']);
        rows.push([]);

        // 2. Metadata
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        const filterBadges = [];
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.port) filterBadges.push(`Port: ${filters.port}`);
        if (filters?.importer) filterBadges.push(`Importer: ${filters.importer}`);
        if (filters?.indCnf) filterBadges.push(`Indian C&F: ${filters.indCnf}`);
        if (filters?.bdCnf) filterBadges.push(`BD C&F: ${filters.bdCnf}`);
        if (filters?.billOfEntry) filterBadges.push(`BOE: ${filters.billOfEntry}`);
        if (filters?.productName || filters?.product) filterBadges.push(`Product: ${filters.productName || filters.product}`);
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        // Summary Cards
        if (summary) {
            rows.push([
                'TOTAL TRUCKS:', summary.totalTrucks || 0,
                '',
                `TOTAL QUANTITY (${summary.unit || 'Kg'}):`, summary.totalQuantity || 0,
                '',
                'TOTAL BAGS:', summary.totalPackets || 0
            ]);
        }

        rows.push(['Total Records:', reportData.length]);
        rows.push([]);

        // 3. Table Headers
        const tableHeaders = [
            'SL',
            'Date',
            'LC No',
            'Invoice No',
            'Port',
            'Importer',
            'Exporter',
            'Indian C&F',
            'BD C&F',
            'BOE No',
            'Truck',
            'Product',
            'Brand',
            'Bag',
            `Quantity (${summary?.unit || 'Kg'})`,
            `Shortage (${summary?.unit || 'Kg'})`,
            `Stock QTY (${summary?.unit || 'Kg'})`,
            'Stock Bag'
        ];
        rows.push(tableHeaders);

        // Helper calculations matching PDF logic
        const getIHPkt = (item) => {
            if (item.inHousePacket !== undefined && item.inHousePacket !== '') return parseFloat(item.inHousePacket) || 0;
            return (parseFloat(item.packet) || 0) - (parseFloat(item.sweepedPacket) || 0);
        };

        const getIHQty = (item) => {
            if (item.inHouseQuantity !== undefined && item.inHouseQuantity !== '') return parseFloat(item.inHouseQuantity) || 0;
            const ihPkt = getIHPkt(item);
            const size = parseFloat(item.packetSize) || 0;
            if (size > 0) return ihPkt * size;
            return (parseFloat(item.quantity) || 0) - (parseFloat(item.sweepedQuantity) || 0);
        };

        // 4. Data Rows & Total Calculation
        const sortedRecords = [...reportData].sort((a, b) => new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0));
        let totalBag = 0;
        let totalQty = 0;
        let totalShortage = 0;
        let totalStockQty = 0;
        let totalStockBag = 0;

        sortedRecords.forEach((item, idx) => {
            const bag = parseFloat(item.packet) || 0;
            const qty = parseFloat(item.quantity) || 0;
            const shortage = parseFloat(item.sweepedQuantity) || 0;
            const ihQty = getIHQty(item);
            const ihPkt = getIHPkt(item);

            totalBag += bag;
            totalQty += qty;
            totalShortage += shortage;
            totalStockQty += ihQty;
            totalStockBag += ihPkt;

            rows.push([
                idx + 1,
                formatDate(item.date),
                String(item.lcNo || '-').trim(),
                String(item.invoiceNo || '-').trim(),
                String(item.port || '-').trim(),
                String(item.importer || '-').trim(),
                String(item.exporter || '-').trim(),
                String(item.indianCnF || item.indCnF || '-').trim(),
                String(item.bdCnF || '-').trim(),
                String(item.billOfEntry || '-').trim(),
                String(item.truckNo || '-').trim(),
                String(item.productName || item.product || '-').trim(),
                String(item.brand || '-').trim(),
                bag,
                qty,
                shortage,
                ihQty,
                Math.round(ihPkt)
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totalBag,
            totalQty,
            totalShortage,
            totalStockQty,
            Math.round(totalStockBag)
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // LC No
            { wch: 18 }, // Invoice No
            { wch: 14 }, // Port
            { wch: 24 }, // Importer
            { wch: 24 }, // Exporter
            { wch: 18 }, // Indian C&F
            { wch: 18 }, // BD C&F
            { wch: 16 }, // BOE No
            { wch: 12 }, // Truck
            { wch: 20 }, // Product
            { wch: 18 }, // Brand
            { wch: 14 }, // Bag
            { wch: 16 }, // Quantity
            { wch: 16 }, // Shortage
            { wch: 16 }, // Stock QTY
            { wch: 14 }  // Stock Bag
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'LC Receive');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `LC_Receive_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting LC Receive Excel report:', err);
        alert(`Failed to generate LC Receive Excel report: ${err.message}`);
    }
};

/**
 * Generates an Excel spreadsheet for Stock Management records based on reportType ('short', 'detailed', or 'price').
 * Matches the layout, multi-warehouse grouping, and report type columns of the Stock Report card.
 * 
 * @param {Object} stockData - Stock management calculation object (contains displayRecords, totals, etc.)
 * @param {Object} filters - Active filter settings
 * @param {string} searchQuery - Search query string
 * @param {string} reportType - 'short' | 'detailed' | 'price'
 * @param {Array} stockRecords - Raw stock records
 * @param {Array} warehouseData - Warehouse records
 * @param {Array} salesRecords - Sales records
 * @param {Array} products - Products list
 * @param {Array} damages - Damage records
 * @param {Object} activeBaseline - Active baseline snapshot
 */
export const generateStockReportExcel = (
    stockData = {},
    filters = {},
    searchQuery = '',
    reportType = 'short',
    stockRecords = null,
    warehouseData = [],
    salesRecords = [],
    products = [],
    damages = [],
    activeBaseline = null,
    lcRecords = []
) => {
    try {
        const rows = [];
        const lcCostMap = getLcOpenCostMap(lcRecords);
        const normalizedReportType = ['short', 'detailed', 'price', 'lc_price', 'group'].includes(reportType) ? reportType : 'short';
        const typeLabel = normalizedReportType === 'detailed' ? 'DETAILS REPORT' : (normalizedReportType === 'price' ? 'PRICE REPORT' : (normalizedReportType === 'lc_price' ? 'LC PRICE REPORT' : (normalizedReportType === 'group' ? 'GROUP REPORT' : 'SHORT REPORT')));

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push([`STOCK MANAGEMENT REPORT - ${typeLabel}`]);
        rows.push([]);

        // 2. Metadata
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        const filterBadges = [];
        filterBadges.push(`Report Type: ${typeLabel}`);
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        if (filters?.warehouse) filterBadges.push(`Warehouse: ${filters.warehouse}`);
        if (filters?.productName) {
            const pStr = Array.isArray(filters.productName) ? filters.productName.join(', ') : filters.productName;
            if (pStr) filterBadges.push(`Product: ${pStr}`);
        }
        if (filters?.brand) {
            const bStr = Array.isArray(filters.brand) ? filters.brand.join(', ') : filters.brand;
            if (bStr) filterBadges.push(`Brand: ${bStr}`);
        }

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        // Helper for packet remainder
        const calculatePktRem = (qty, size) => {
            const numQty = parseFloat(qty) || 0;
            const numSize = parseFloat(size) || 30;
            if (numSize <= 0) return { whole: 0, remainder: numQty };
            const isNegative = numQty < 0;
            const absQty = Math.abs(numQty);
            const whole = Math.floor(absQty / numSize + 1e-9);
            const remainder = Math.round(absQty - (whole * numSize));
            return {
                whole: isNegative ? -whole : whole,
                remainder: isNegative ? -remainder : remainder
            };
        };

        const formatPktStr = (qty, size) => {
            const { whole, remainder } = calculatePktRem(qty, size);
            return `${whole}${remainder !== 0 ? ` - ${Math.abs(remainder)} kg` : ''}`;
        };

        const sumPktRemainder = (items, qtyExtractor, sizeExtractor) => {
            let totalWhole = 0;
            let totalRem = 0;
            let sampleSize = 30;
            items.forEach(ent => {
                const size = sizeExtractor ? sizeExtractor(ent) : (ent.packetSize || 30);
                if (size > 0) sampleSize = size;
                const qty = qtyExtractor(ent);
                const { whole, remainder } = calculatePktRem(qty, size);
                totalWhole += whole;
                totalRem += remainder;
            });
            if (sampleSize > 0 && Math.abs(totalRem) >= sampleSize) {
                const extra = Math.floor(Math.abs(totalRem) / sampleSize);
                totalWhole += totalRem >= 0 ? extra : -extra;
                totalRem = totalRem % sampleSize;
            }
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(Math.round(totalRem))} kg` : ''}`;
        };

        // Resolve warehouses to render
        const warehousesToRender = (filters?.warehouse === 'All Warehouses' && stockRecords)
            ? (() => {
                const fromStock = stockRecords.map(item => (item.warehouse || item.whName || '').trim()).filter(Boolean);
                const fromWh = warehouseData ? warehouseData.map(item => (item.whName || item.warehouse || '').trim()).filter(Boolean) : [];
                const fromBaseline = (activeBaseline && Array.isArray(activeBaseline.snapshotRecords)) ? activeBaseline.snapshotRecords.map(s => (s.warehouse || s.whName || '').trim()).filter(Boolean) : [];
                const options = [...new Set([...fromStock, ...fromWh, ...fromBaseline])].sort();

                const hili = options.filter(o => o.toUpperCase().includes('HILI'));
                const bogura = options.filter(o => o.toUpperCase().includes('BOGURA'));
                const others = options.filter(o => !o.toUpperCase().includes('HILI') && !o.toUpperCase().includes('BOGURA'));
                const sortedOptions = [...hili, ...bogura, ...others];

                return sortedOptions.map(wh => ({
                    name: wh,
                    data: calculateStockData(stockRecords, { ...filters, warehouse: wh, reportType: normalizedReportType }, searchQuery, warehouseData, salesRecords, products, damages, activeBaseline)
                })).filter(w => w.data.displayRecords.length > 0);
            })()
            : [{
                name: (filters?.warehouse && filters.warehouse !== 'All Warehouses') ? filters.warehouse : '',
                data: (stockRecords ? calculateStockData(stockRecords, { ...filters, reportType: normalizedReportType }, searchQuery, warehouseData, salesRecords, products, damages, activeBaseline) : stockData)
            }];

        // Filter valid brands per product for each warehouse dataset
        const filterRecordsForReportType = (rawRecords) => {
            return (rawRecords || []).map(item => {
                const validBrands = (item.brandList || []).filter(b => {
                    if (normalizedReportType === 'short') {
                        return Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001;
                    }
                    if (normalizedReportType === 'price' || normalizedReportType === 'lc_price' || normalizedReportType === 'group') {
                        return Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || Math.abs(b.saleableQuantity || 0) > 0.001;
                    }
                    return Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || (b.openingQuantity || 0) > 0.001 || (b.saleQuantity || 0) > 0.001;
                });
                if (validBrands.length === 0) return null;
                return {
                    ...item,
                    brandList: validBrands
                };
            }).filter(Boolean);
        };

        // Pre-filter records for each warehouse
        warehousesToRender.forEach(w => {
            w.records = filterRecordsForReportType(w.data?.displayRecords || []);
        });

        // Global KPI Cards aggregated across all rendered warehouses
        const allRenderedBrands = warehousesToRender.flatMap(w => w.records.flatMap(r => r.brandList || []));
        const totalOpeningBagStr = sumPktRemainder(allRenderedBrands, b => Math.max(0, parseFloat(b.totalInHouseQuantity) || 0), b => b.packetSize);
        const totalSaleBagStr = (() => {
            const totalWhole = allRenderedBrands.reduce((sum, b) => sum + Math.floor(parseFloat(b.salePacket) || 0), 0);
            const totalRem = Math.round(allRenderedBrands.reduce((sum, b) => sum + (parseFloat(b.saleQuantity) || 0) - (Math.floor(parseFloat(b.salePacket) || 0) * (parseFloat(b.packetSize) || 30)), 0));
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
        })();
        const inHouseBagStr = sumPktRemainder(allRenderedBrands, b => Math.max(0, parseFloat(b.inHouseQuantity) || 0), b => b.packetSize);
        const orderBagStr = sumPktRemainder(allRenderedBrands, b => Math.max(0, parseFloat(b.orderQuantity) || 0), b => b.packetSize);
        const saleableBagStr = sumPktRemainder(allRenderedBrands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize);

        const totalInHouseQty = allRenderedBrands.reduce((sum, b) => sum + Math.max(0, parseFloat(b.inHouseQuantity) || 0), 0);
        const totalOpeningQty = allRenderedBrands.reduce((sum, b) => sum + Math.max(0, parseFloat(b.totalInHouseQuantity) || 0), 0);
        const totalSaleQty = allRenderedBrands.reduce((sum, b) => sum + (parseFloat(b.saleQuantity) || 0), 0);
        const totalOrderQty = allRenderedBrands.reduce((sum, b) => sum + (parseFloat(b.orderQuantity) || 0), 0);
        const totalSaleableQty = allRenderedBrands.reduce((sum, b) => sum + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0);

        if (normalizedReportType === 'detailed') {
            rows.push([
                'TOTAL OPENING BAG:', totalOpeningBagStr,
                '',
                'TOTAL OPENING QTY (KG):', Math.round(totalOpeningQty),
                '',
                'TOTAL SALE BAG:', totalSaleBagStr,
                '',
                'TOTAL SALE QTY (KG):', Math.round(totalSaleQty)
            ]);
            rows.push([
                'CURRENT INHOUSE BAG:', inHouseBagStr,
                '',
                'CURRENT INHOUSE QTY (KG):', Math.round(totalInHouseQty),
                '',
                'SHORTAGE (KG):', Math.round(stockData?.totalShortage || 0),
                '',
                'DAMAGE (KG):', Math.round(stockData?.totalDamage || stockData?.totalDamageQty || 0)
            ]);
        } else if (normalizedReportType === 'short') {
            rows.push([
                'CURRENT INHOUSE BAG:', inHouseBagStr,
                '',
                'CURRENT INHOUSE QTY (KG):', Math.round(totalInHouseQty),
                '',
                'TOTAL ORDER BAG:', orderBagStr,
                '',
                'TOTAL ORDER QTY (KG):', Math.round(totalOrderQty)
            ]);
            rows.push([
                'SALEABLE BAG:', saleableBagStr,
                '',
                'SALEABLE QTY (KG):', Math.round(totalSaleableQty),
                '',
                'SHORTAGE (KG):', Math.round(stockData?.totalShortage || 0),
                '',
                'DAMAGE (KG):', Math.round(stockData?.totalDamage || stockData?.totalDamageQty || 0)
            ]);
        } else {
            rows.push([
                'CURRENT INHOUSE BAG:', inHouseBagStr,
                '',
                'CURRENT INHOUSE QTY (KG):', Math.round(totalInHouseQty),
                '',
                'SHORTAGE (KG):', Math.round(stockData?.totalShortage || 0),
                '',
                'DAMAGE (KG):', Math.round(stockData?.totalDamage || stockData?.totalDamageQty || 0)
            ]);
        }

        const totalProductCount = new Set(warehousesToRender.flatMap(w => w.records.map(r => r.productName))).size;
        rows.push(['Total Products:', totalProductCount]);
        rows.push([]);

        // 4. Table Headers & Column Widths
        let tableHeaders = [];
        let colWidths = [];

        if (normalizedReportType === 'short') {
            tableHeaders = [
                'SL',
                'Product & Quality',
                'Brand',
                'Closing Bag',
                'Closing Qty (KG)',
                'Order Bag',
                'Order Qty (KG)',
                'Saleable Bag',
                'Saleable Qty (KG)'
            ];
            colWidths = [
                { wch: 6 },
                { wch: 22 },
                { wch: 20 },
                { wch: 22 },
                { wch: 17 },
                { wch: 22 },
                { wch: 17 },
                { wch: 22 },
                { wch: 17 }
            ];
        } else if (normalizedReportType === 'detailed') {
            tableHeaders = [
                'SL',
                'Product & Quality',
                'Brand',
                'Opening Bag',
                'Opening Qty (KG)',
                'Sale Bag',
                'Sale Qty (KG)',
                'Closing Bag',
                'Closing Qty (KG)'
            ];
            colWidths = [
                { wch: 6 },
                { wch: 28 },
                { wch: 20 },
                { wch: 18 },
                { wch: 18 },
                { wch: 16 },
                { wch: 18 },
                { wch: 18 },
                { wch: 18 }
            ];
        } else if (normalizedReportType === 'group') {
            tableHeaders = [
                'SL',
                'Product & Quality',
                'Brand',
                'LC No',
                'Saleable Bag',
                'Saleable Qty (KG)'
            ];
            colWidths = [
                { wch: 6 },
                { wch: 28 },
                { wch: 20 },
                { wch: 20 },
                { wch: 18 },
                { wch: 18 }
            ];
        } else if (normalizedReportType === 'lc_price') {
            tableHeaders = [
                'SL',
                'Product & Quality',
                'Brand',
                'LC No',
                'Lc Rate $',
                'Saleable Bag',
                'Saleable Qty (TON)'
            ];
            colWidths = [
                { wch: 6 },
                { wch: 28 },
                { wch: 20 },
                { wch: 20 },
                { wch: 22 },
                { wch: 18 },
                { wch: 18 }
            ];
        } else {
            tableHeaders = [
                'SL',
                'Product & Quality',
                'Brand',
                'LC No',
                'Costing / Rate (TK)',
                'Saleable Bag',
                'Saleable Qty (KG)'
            ];
            colWidths = [
                { wch: 6 },
                { wch: 28 },
                { wch: 20 },
                { wch: 20 },
                { wch: 20 },
                { wch: 18 },
                { wch: 18 }
            ];
        }

        // 5. Render Warehouses
        const isMultiWarehouse = warehousesToRender.length > 1;

        warehousesToRender.forEach((whItem) => {
            if (isMultiWarehouse || (whItem.name && whItem.name.trim() !== '')) {
                rows.push([]);
                rows.push([`WAREHOUSE: ${whItem.name.toUpperCase()}`]);
            }

            rows.push(tableHeaders);

            const records = whItem.records || [];

            records.forEach((item, index) => {
                const brands = item.brandList || [];
                const prodName = String(item.productName || '-').toUpperCase();

                const brandCounts = {};
                brands.forEach(b => {
                    const bKey = (b.brand || 'No Brand').trim().toUpperCase();
                    brandCounts[bKey] = (brandCounts[bKey] || 0) + 1;
                });

                brands.forEach((b, bIdx) => {
                    const qualityStr = (b.quality && b.quality !== '-' && b.quality !== 'NO QUALITY') ? ` (${b.quality.trim()})` : '';
                    const prodAndQ = bIdx === 0 ? `${prodName}${qualityStr}` : (qualityStr ? qualityStr.trim() : '');
                    const brandStr = String(b.brand || 'No Brand').trim();

                    if (normalizedReportType === 'short') {
                        rows.push([
                            bIdx === 0 ? index + 1 : '',
                            prodAndQ,
                            brandStr,
                            formatPktStr(b.inHouseQuantity, b.packetSize || 30),
                            Math.round(b.inHouseQuantity || 0),
                            formatPktStr(b.orderQuantity, b.packetSize || 30),
                            Math.round(b.orderQuantity || 0),
                            formatPktStr(b.saleableQuantity, b.packetSize || 30),
                            Math.round(b.saleableQuantity || 0)
                        ]);
                    } else if (normalizedReportType === 'detailed') {
                        const sPkt = parseFloat(b.salePacket) || 0;
                        const sPktStr = Number.isInteger(sPkt) ? String(sPkt) : sPkt.toFixed(2);
                        rows.push([
                            bIdx === 0 ? index + 1 : '',
                            prodAndQ,
                            brandStr,
                            formatPktStr(b.totalInHouseQuantity, b.packetSize || 30),
                            Math.round(b.totalInHouseQuantity || 0),
                            sPktStr,
                            Math.round(b.saleQuantity || 0),
                            formatPktStr(b.inHouseQuantity, b.packetSize || 30),
                            Math.round(b.inHouseQuantity || 0)
                        ]);
                    } else if (normalizedReportType === 'group') {
                        // Group Report row (no costing) - shows Saleable Stock
                        const lcStr = (b.lcNos && b.lcNos.length > 0) ? b.lcNos.join(', ') : (b.lcNo || '—');
                        rows.push([
                            bIdx === 0 ? index + 1 : '',
                            prodAndQ,
                            brandStr,
                            lcStr,
                            formatPktStr(b.saleableQuantity, b.packetSize || 30),
                            Math.round(b.saleableQuantity || 0)
                        ]);

                        const isLastOfBrand = (bIdx === brands.length - 1) || ((brands[bIdx + 1]?.brand || '').trim().toUpperCase() !== brandStr.toUpperCase());
                        if (brandCounts[brandStr.toUpperCase()] > 1 && isLastOfBrand) {
                            const matchingBrandRows = brands.filter(x => (x.brand || '').trim().toUpperCase() === brandStr.toUpperCase());
                            const bTotalQty = matchingBrandRows.reduce((s, x) => s + Math.max(0, parseFloat(x.saleableQuantity) || 0), 0);
                            const bTotalBagStr = sumPktRemainder(matchingBrandRows, x => Math.max(0, parseFloat(x.saleableQuantity) || 0), x => x.packetSize);
                            rows.push([
                                '',
                                `${brandStr.toUpperCase()} TOTAL`,
                                '',
                                '',
                                bTotalBagStr,
                                Math.round(bTotalQty)
                            ]);
                        }
                    } else {
                        // Price Report & LC Price Report row - shows Saleable Stock
                        const lcStr = (b.lcNos && b.lcNos.length > 0) ? b.lcNos.join(', ') : (b.lcNo || '—');
                        const isLcPrice = normalizedReportType === 'lc_price';
                        const rateVal = isLcPrice
                            ? getLcOpenCost(b.lcNo, item.productName, lcCostMap)
                            : (b.purchasedPrice || b.rate);
                        const rateStr = (rateVal && parseFloat(rateVal) > 0)
                            ? (isLcPrice ? `$${(parseFloat(rateVal) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : (parseFloat(rateVal) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
                            : '—';
                        const qtyVal = isLcPrice
                            ? parseFloat(((parseFloat(b.saleableQuantity || 0) / 1000).toFixed(3)))
                            : Math.round(b.saleableQuantity || 0);
                        rows.push([
                            bIdx === 0 ? index + 1 : '',
                            prodAndQ,
                            brandStr,
                            lcStr,
                            rateStr,
                            formatPktStr(b.saleableQuantity, b.packetSize || 30),
                            qtyVal
                        ]);

                        const isLastOfBrand = (bIdx === brands.length - 1) || ((brands[bIdx + 1]?.brand || '').trim().toUpperCase() !== brandStr.toUpperCase());
                        if (brandCounts[brandStr.toUpperCase()] > 1 && isLastOfBrand) {
                            const matchingBrandRows = brands.filter(x => (x.brand || '').trim().toUpperCase() === brandStr.toUpperCase());
                            const rawTotal = matchingBrandRows.reduce((s, x) => s + Math.max(0, parseFloat(x.saleableQuantity) || 0), 0);
                            const bTotalQty = isLcPrice
                                ? parseFloat(((rawTotal / 1000).toFixed(3)))
                                : Math.round(rawTotal);
                            const bTotalBagStr = sumPktRemainder(matchingBrandRows, x => Math.max(0, parseFloat(x.saleableQuantity) || 0), x => x.packetSize);
                            rows.push([
                                '',
                                `${brandStr.toUpperCase()} TOTAL`,
                                '',
                                '',
                                '',
                                bTotalBagStr,
                                bTotalQty
                            ]);
                        }
                    }
                });

                // Product Subtotal Row
                if (normalizedReportType === 'short') {
                    rows.push([
                        '',
                        `${prodName} TOTAL`,
                        '',
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.inHouseQuantity) || 0), b => b.packetSize),
                        Math.round(brands.reduce((s, b) => s + Math.max(0, parseFloat(b.inHouseQuantity) || 0), 0)),
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.orderQuantity) || 0), b => b.packetSize),
                        Math.round(brands.reduce((s, b) => s + (parseFloat(b.orderQuantity) || 0), 0)),
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize),
                        Math.round(brands.reduce((s, b) => s + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0))
                    ]);
                } else if (normalizedReportType === 'detailed') {
                    const subSalePkt = brands.reduce((s, b) => s + (parseFloat(b.salePacket) || 0), 0);
                    const subSalePktStr = Number.isInteger(subSalePkt) ? String(subSalePkt) : subSalePkt.toFixed(2);
                    rows.push([
                        '',
                        `${prodName} TOTAL`,
                        '',
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.totalInHouseQuantity) || 0), b => b.packetSize),
                        Math.round(brands.reduce((s, b) => s + Math.max(0, parseFloat(b.totalInHouseQuantity) || 0), 0)),
                        subSalePktStr,
                        Math.round(brands.reduce((s, b) => s + (parseFloat(b.saleQuantity) || 0), 0)),
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.inHouseQuantity) || 0), b => b.packetSize),
                        Math.round(brands.reduce((s, b) => s + Math.max(0, parseFloat(b.inHouseQuantity) || 0), 0))
                    ]);
                } else if (normalizedReportType === 'group') {
                    rows.push([
                        '',
                        `${prodName} TOTAL`,
                        '',
                        '',
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize),
                        Math.round(brands.reduce((s, b) => s + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0))
                    ]);
                } else {
                    const rawSub = brands.reduce((s, b) => s + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0);
                    const subQty = normalizedReportType === 'lc_price'
                        ? parseFloat(((rawSub / 1000).toFixed(3)))
                        : Math.round(rawSub);
                    rows.push([
                        '',
                        `${prodName} TOTAL`,
                        '',
                        '',
                        '',
                        sumPktRemainder(brands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize),
                        subQty
                    ]);
                }
            });

            // If multi-warehouse, show warehouse total
            if (isMultiWarehouse) {
                const whBrands = records.flatMap(r => r.brandList || []);
                const whTotalInHouseQty = whBrands.reduce((s, b) => s + Math.max(0, parseFloat(b.inHouseQuantity) || 0), 0);
                const whInHouseBagStr = sumPktRemainder(whBrands, b => Math.max(0, parseFloat(b.inHouseQuantity) || 0), b => b.packetSize);

                if (normalizedReportType === 'short') {
                    const whOrderBagStr = sumPktRemainder(whBrands, b => Math.max(0, parseFloat(b.orderQuantity) || 0), b => b.packetSize);
                    const whSaleableBagStr = sumPktRemainder(whBrands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize);
                    rows.push([
                        `${whItem.name.toUpperCase()} TOTAL`,
                        '',
                        '',
                        whInHouseBagStr,
                        Math.round(whTotalInHouseQty),
                        whOrderBagStr,
                        Math.round(whBrands.reduce((s, b) => s + (parseFloat(b.orderQuantity) || 0), 0)),
                        whSaleableBagStr,
                        Math.round(whBrands.reduce((s, b) => s + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0))
                    ]);
                } else if (normalizedReportType === 'detailed') {
                    const whTotalOpeningQty = whBrands.reduce((s, b) => s + Math.max(0, parseFloat(b.totalInHouseQuantity) || 0), 0);
                    const whOpeningBagStr = sumPktRemainder(whBrands, b => Math.max(0, parseFloat(b.totalInHouseQuantity) || 0), b => b.packetSize);
                    const whSalePkt = whBrands.reduce((s, b) => s + (parseFloat(b.salePacket) || 0), 0);
                    const whSalePktStr = Number.isInteger(whSalePkt) ? String(whSalePkt) : whSalePkt.toFixed(2);
                    rows.push([
                        `${whItem.name.toUpperCase()} TOTAL`,
                        '',
                        '',
                        whOpeningBagStr,
                        Math.round(whTotalOpeningQty),
                        whSalePktStr,
                        Math.round(whBrands.reduce((s, b) => s + (parseFloat(b.saleQuantity) || 0), 0)),
                        whInHouseBagStr,
                        Math.round(whTotalInHouseQty)
                    ]);
                } else if (normalizedReportType === 'group') {
                    const whSaleableBagStr = sumPktRemainder(whBrands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize);
                    const whTotalSaleableQty = whBrands.reduce((s, b) => s + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0);
                    rows.push([
                        `${whItem.name.toUpperCase()} TOTAL`,
                        '',
                        '',
                        '',
                        whSaleableBagStr,
                        Math.round(whTotalSaleableQty)
                    ]);
                } else {
                    const whSaleableBagStr = sumPktRemainder(whBrands, b => Math.max(0, parseFloat(b.saleableQuantity) || 0), b => b.packetSize);
                    const whTotalSaleableQty = whBrands.reduce((s, b) => s + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0);
                    const whQty = normalizedReportType === 'lc_price'
                        ? parseFloat(((whTotalSaleableQty / 1000).toFixed(3)))
                        : Math.round(whTotalSaleableQty);
                    rows.push([
                        `${whItem.name.toUpperCase()} TOTAL`,
                        '',
                        '',
                        '',
                        '',
                        whSaleableBagStr,
                        whQty
                    ]);
                }
            }
        });

        // 6. Overall Grand Total Row
        if (normalizedReportType === 'short') {
            rows.push([
                'GRAND TOTAL',
                '',
                '',
                inHouseBagStr,
                Math.round(totalInHouseQty),
                orderBagStr,
                Math.round(totalOrderQty),
                saleableBagStr,
                Math.round(totalSaleableQty)
            ]);
        } else if (normalizedReportType === 'detailed') {
            const grandSalePkt = allRenderedBrands.reduce((s, b) => s + (parseFloat(b.salePacket) || 0), 0);
            const grandSalePktStr = Number.isInteger(grandSalePkt) ? String(grandSalePkt) : grandSalePkt.toFixed(2);
            rows.push([
                'GRAND TOTAL',
                '',
                '',
                totalOpeningBagStr,
                Math.round(totalOpeningQty),
                grandSalePktStr,
                Math.round(totalSaleQty),
                inHouseBagStr,
                Math.round(totalInHouseQty)
            ]);
        } else if (normalizedReportType === 'group') {
            rows.push([
                'GRAND TOTAL',
                '',
                '',
                '',
                saleableBagStr,
                Math.round(totalSaleableQty)
            ]);
        } else {
            const gQty = normalizedReportType === 'lc_price'
                ? parseFloat(((totalSaleableQty / 1000).toFixed(3)))
                : Math.round(totalSaleableQty);
            rows.push([
                'GRAND TOTAL',
                '',
                '',
                '',
                '',
                saleableBagStr,
                gQty
            ]);
        }

        // 7. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = colWidths;

        const repName = normalizedReportType === 'lc_price' ? 'LC_Price' : (normalizedReportType.charAt(0).toUpperCase() + normalizedReportType.slice(1));
        const sheetTitle = `Stock ${repName.replace('_', ' ')} Report`.slice(0, 31);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, sheetTitle);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `Stock_${repName}_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Stock Report Excel report:', err);
        alert(`Failed to generate Stock Report Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Customer Management Report.
 * Matches all balance computations, active filters, and schema of the PDF and UI report.
 */
export const generateCustomerReportExcel = (
    customers = [],
    typeFilter = 'All Customer',
    grandTotalDue = null,
    dateStr = '',
    purchasesList = [],
    salesRecords = [],
    purchaseReceivesList = [],
    asOfDate = null,
    stockList = [],
    returnsList = []
) => {
    try {
        const computeDue = (customer) => {
            return computeCustomerBalance(customer, { salesRecords, purchasesList, purchaseReceivesList, stockList, asOfDate, returnsList });
        };

        const targetCutoff = asOfDate ? getIsoDateString(asOfDate) : null;
        const getLastTransDay = (customer) => {
            const payments = (customer.paymentHistory || []).filter(p => {
                if ((p.status || '').toLowerCase() === 'requested') return false;
                if (targetCutoff) {
                    const pDate = getIsoDateString(p.date);
                    if (pDate && pDate >= targetCutoff) return false;
                }
                return true;
            });
            if (payments.length === 0) return '-';

            const latestPayment = payments.reduce((latest, current) => {
                return new Date(current.date) > new Date(latest.date) ? current : latest;
            }, payments[0]);

            if (!latestPayment || !latestPayment.date) return '-';

            const lastDate = new Date(latestPayment.date);
            const today = new Date();
            lastDate.setHours(0, 0, 0, 0);
            today.setHours(0, 0, 0, 0);

            const diffTime = Math.abs(today - lastDate);
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays === 0) return 'Today';
            if (diffDays === 1) return '1 day ago';
            return `${diffDays} days ago`;
        };

        // Filter out customers with zero balance, sorted in alphabetical ascending order
        const displayCustomers = (customers || []).filter(c => {
            const due = computeDue(c);
            return Math.abs(Math.round(due) || 0) > 0;
        }).sort((a, b) => {
            const nameA = (a.companyName || a.customerName || '').trim().toLowerCase();
            const nameB = (b.companyName || b.customerName || '').trim().toLowerCase();
            return nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
        });

        const rows = [];

        // 1. Company Header
        rows.push(['ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['CUSTOMER REPORT']);
        rows.push([]);

        // 2. Metadata
        const printDate = dateStr || formatDate(getLocalDateString(new Date()));
        rows.push([
            'Customer Type:',
            typeFilter || 'All Customer',
            '',
            '',
            'Balance As Of:',
            asOfDate ? formatDate(asOfDate) : 'Live Balances',
            '',
            '',
            'Printed On:',
            printDate
        ]);
        rows.push([
            'Total Records:',
            displayCustomers.length,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            ''
        ]);
        rows.push([]); // Blank separator

        // 3. Table Headers
        const headers = [
            'SL',
            'Customer ID',
            'Company Name',
            'Customer Name',
            'Location',
            'Phone',
            'Customer Type',
            'Last Trans. Day',
            'Total Balance (TK)',
            'Remark'
        ];
        rows.push(headers);

        // 4. Data Rows
        let calculatedGrandTotal = 0;
        displayCustomers.forEach((c, idx) => {
            const due = computeDue(c);
            const roundedDue = Math.round(due) || 0;
            calculatedGrandTotal += roundedDue;

            rows.push([
                idx + 1,
                c.customerId || '-',
                c.companyName || '-',
                c.customerName || '-',
                c.location || c.address || '-',
                c.phone || '-',
                c.customerType || 'General Customer',
                getLastTransDay(c),
                roundedDue,
                ''
            ]);
        });

        // 5. Grand Total Row
        const finalGrandTotal = grandTotalDue !== null && grandTotalDue !== undefined
            ? (Math.round(grandTotalDue) || 0)
            : calculatedGrandTotal;

        rows.push([
            'GRAND TOTAL BALANCE',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            finalGrandTotal,
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 15 }, // Customer ID
            { wch: 30 }, // Company Name
            { wch: 22 }, // Customer Name
            { wch: 24 }, // Location
            { wch: 20 }, // Phone
            { wch: 18 }, // Customer Type
            { wch: 18 }, // Last Trans. Day
            { wch: 22 }, // Total Balance (TK)
            { wch: 25 }  // Remark
        ];

        const wb = XLSX.utils.book_new();
        const sheetTitle = 'Customer Report'.slice(0, 31);
        XLSX.utils.book_append_sheet(wb, ws, sheetTitle);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const filterName = (typeFilter || 'All').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileName = `Customer_Report_${filterName}_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Customer Report Excel:', err);
        alert(`Failed to generate Customer Report Excel: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for Customer Profile History / Ledger.
 * Supports All Transactions, Sales, Purchases, and Payment history tabs.
 */
export const generateCustomerHistoryExcel = (customer, historyData = [], summary = {}, filters = {}, activeTab = 'all') => {
    try {
        const rows = [];
        const isPurchase = activeTab === 'purchase';
        const isSales = activeTab === 'sales';
        const isPayment = activeTab === 'payment';
        const isAll = activeTab === 'all';

        let reportTitle = "CUSTOMER ACCOUNT LEDGER";
        if (isPurchase) reportTitle = "CUSTOMER PURCHASE HISTORY";
        else if (isSales) reportTitle = "CUSTOMER SALES HISTORY";
        else if (isPayment) reportTitle = "CUSTOMER PAYMENT HISTORY";

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push([reportTitle]);
        rows.push([]);

        // 2. Customer Metadata
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Company Name:',
            customer?.companyName || '-',
            '',
            'Customer ID:',
            customer?.customerId || '-',
            '',
            'Printed On:',
            dateStr
        ]);

        rows.push([
            'Customer Name:',
            customer?.customerName || '-',
            '',
            'Phone:',
            customer?.phone || '-',
            '',
            'Date Range:',
            `${startStr} to ${endStr}`
        ]);

        if (customer?.location || customer?.address) {
            rows.push([
                'Address:',
                customer.location || customer.address || '-',
                '',
                'Customer Type:',
                customer?.customerType || 'General Customer'
            ]);
        }
        rows.push([]); // Blank separator

        const customerType = (customer?.customerType || '').toLowerCase();
        const isParty = customerType.includes('party');

        // Sort history chronologically
        const sortedHistory = [...historyData].sort((a, b) => new Date(a.date) - new Date(b.date));

        if (isAll) {
            // Customer Account Ledger
            const headers = isParty
                ? ['Date', 'Type', 'Ref / Inv No', 'Particulars', 'Port', 'Truck', 'Qty (KG)', 'Debit (TK)', 'Credit (TK)', 'Discount (TK)', 'Balance (TK)']
                : ['Date', 'Type', 'Ref / Inv No', 'Particulars', 'Qty (KG)', 'Debit (TK)', 'Credit (TK)', 'Discount (TK)', 'Balance (TK)'];
            rows.push(headers);

            if (summary?.isFiltered) {
                rows.push([
                    '-',
                    'OPENING',
                    '-',
                    'Opening Balance',
                    ...(isParty ? ['', ''] : []),
                    '',
                    '',
                    '',
                    '',
                    summary.openingBalance ? (Math.round(summary.openingBalance) || 0) : 0
                ]);
            }

            let totalQty = 0;
            let totalDebit = 0;
            let totalCredit = 0;
            let totalDiscount = 0;
            let totalTrucks = 0;

            // Merge same invoice if date is same for sales, purchases, and returns
            const mergedHistory = sortedHistory.reduce((acc, item) => {
                const formattedDate = item.date ? formatDate(item.date) : '-';
                const refNo = (item.invoiceNo || item.lcNo || item.purchaseNo || item.receiptNo || '').trim().toUpperCase();
                const canMerge = Boolean(refNo && refNo !== '-' && refNo !== '—' && (item.type === 'sale' || item.type === 'purchase' || item.type === 'return'));

                const existing = canMerge
                    ? acc.find(x => x.type === item.type && (x.date ? formatDate(x.date) : '-') === formattedDate && (x.refNo || '').toUpperCase() === refNo)
                    : null;

                if (existing) {
                    const itemProd = (item.product || '').trim().toLowerCase();
                    const itemBrand = (item.brand && item.brand !== '-' ? item.brand : '').trim().toLowerCase();
                    const itemRate = parseFloat(item.rate || 0);
                    const itemReason = (item.reason || '').trim().toLowerCase();
                    const matchingSub = existing.subItems.find(si => {
                        const siProd = (si.product || '').trim().toLowerCase();
                        const siBrand = (si.brand && si.brand !== '-' ? si.brand : '').trim().toLowerCase();
                        const siRate = parseFloat(si.rate || 0);
                        const siReason = (si.reason || '').trim().toLowerCase();
                        return siProd === itemProd && siBrand === itemBrand && Math.abs(siRate - itemRate) < 0.001 && siReason === itemReason;
                    });
                    if (matchingSub) {
                        const mergedQty = (parseFloat(matchingSub.quantity || matchingSub.qty) || 0) + (parseFloat(item.quantity || item.qty) || 0);
                        matchingSub.quantity = mergedQty;
                        matchingSub.qty = mergedQty;
                        matchingSub.amount = (parseFloat(matchingSub.amount) || 0) + (parseFloat(item.amount) || 0);
                        matchingSub.paid = (parseFloat(matchingSub.paid) || 0) + (parseFloat(item.paid) || 0);
                        matchingSub.discount = (parseFloat(matchingSub.discount) || 0) + (parseFloat(item.discount) || 0);
                        if (item.type === 'return') {
                            matchingSub.returnExpense = (parseFloat(matchingSub.returnExpense) || 0) + (parseFloat(item.returnExpense) || 0);
                        }
                        const prevTruck = parseFloat(matchingSub.truck !== undefined && matchingSub.truck !== null && matchingSub.truck !== '' ? matchingSub.truck : (matchingSub.truckNo || 0));
                        const addTruck = parseFloat(item.truck !== undefined && item.truck !== null && item.truck !== '' ? item.truck : (item.truckNo || 0));
                        if (!isNaN(prevTruck) && !isNaN(addTruck) && (prevTruck > 0 || addTruck > 0)) {
                            matchingSub.truck = prevTruck + addTruck;
                        }
                    } else {
                        existing.subItems.push({ ...item });
                    }
                    existing.totalAmount = (parseFloat(existing.totalAmount) || 0) + (parseFloat(item.amount) || 0);
                    existing.totalPaid = (parseFloat(existing.totalPaid) || 0) + (parseFloat(item.paid || item.truckFare) || 0);
                    existing.totalDiscount = (parseFloat(existing.totalDiscount) || 0) + (parseFloat(item.discount) || 0);
                    existing.totalQty = (parseFloat(existing.totalQty) || 0) + (parseFloat(item.quantity || item.qty) || 0);
                    if (item.type === 'return') {
                        existing.totalReturnExpense = (parseFloat(existing.totalReturnExpense) || 0) + (parseFloat(item.returnExpense) || 0);
                    }
                    existing.runningBalance = item.runningBalance;
                    return acc;
                }

                acc.push({
                    ...item,
                    refNo: refNo || (item.invoiceNo || item.lcNo || item.purchaseNo || item.receiptNo || '-'),
                    subItems: [{ ...item }],
                    totalAmount: parseFloat(item.amount || 0),
                    totalPaid: parseFloat(item.paid || item.truckFare || 0),
                    totalDiscount: parseFloat(item.discount || 0),
                    totalQty: parseFloat(item.quantity || item.qty || 0),
                    totalReturnExpense: parseFloat(item.returnExpense || 0),
                    runningBalance: item.runningBalance
                });
                return acc;
            }, []);

            mergedHistory.forEach(entry => {
                const typeLabel = entry.type === 'sale' ? 'SALE' : (entry.type === 'payment' ? 'COLLECTION' : (entry.type === 'payToCustomer' ? 'PAYOUT' : (entry.type === 'return' ? 'RETURN' : 'PURCHASE')));
                const refNo = entry.refNo || '-';

                let particulars = '';
                if (entry.subItems.length > 1) {
                    particulars = entry.subItems.map(si => {
                        const siBrand = si.brand && si.brand !== '-' ? ` (${si.brand})` : '';
                        return `${si.product || 'Item'}${siBrand}`;
                    }).join('\n');

                    if (entry.totalPaid > 0 && (entry.type === 'sale' || entry.type === 'purchase')) {
                        particulars += `\nTruck Fare: Tk. ${entry.totalPaid.toLocaleString('en-IN')}`;
                    }
                } else {
                    const item = entry.subItems[0];
                    particulars = item.product || '';
                    if (item.brand && item.brand !== '-') particulars += ` (${item.brand})`;
                    if (item.method) particulars += (particulars ? ' - ' : '') + item.method;
                    if (item.bankName) particulars += ` (${item.bankName})`;
                    if (item.reason) particulars += (particulars ? ' - ' : '') + item.reason;
                    if (item.type === 'return' && parseFloat(item.returnExpense || 0) > 0) {
                        particulars += (particulars ? ' - ' : '') + `Return Expense: Tk. ${parseFloat(item.returnExpense).toLocaleString('en-IN')}`;
                    }
                    if ((item.type === 'sale' || item.type === 'purchase') && parseFloat(item.paid || item.truckFare || 0) > 0) {
                        particulars += (particulars ? ' - ' : '') + `Truck Fare: Tk. ${parseFloat(item.paid || item.truckFare).toLocaleString('en-IN')}`;
                    }
                }

                const debitVal = (entry.type === 'sale' || entry.type === 'payToCustomer')
                    ? (parseFloat(entry.totalAmount || 0))
                    : (entry.type === 'return' ? parseFloat(entry.totalReturnExpense || 0) : 0);
                const creditVal = (entry.type === 'payment' || entry.type === 'purchase' || entry.type === 'return')
                    ? (parseFloat(entry.totalAmount || 0))
                    : (entry.type === 'sale' && parseFloat(entry.totalPaid || 0) > 0 ? parseFloat(entry.totalPaid || 0) : 0);
                const discVal = parseFloat(entry.totalDiscount || 0);
                const qtyVal = (entry.type === 'sale' || entry.type === 'purchase' || entry.type === 'return') ? parseFloat(entry.totalQty || 0) : 0;

                let qtyDisplay = '';
                if (entry.type === 'sale' || entry.type === 'purchase' || entry.type === 'return') {
                    if (entry.subItems.length > 1) {
                        qtyDisplay = entry.subItems.map(si => {
                            const q = parseFloat(si.quantity || si.qty || 0);
                            return q > 0 ? q.toLocaleString('en-US') : '-';
                        }).join('\n');
                    } else {
                        qtyDisplay = qtyVal > 0 ? qtyVal : '';
                    }
                }

                totalQty += qtyVal;
                totalDebit += debitVal;
                totalCredit += creditVal;
                totalDiscount += discVal;

                let portDisplay = '';
                let truckDisplay = '';
                let entryTrucks = 0;
                if (isParty) {
                    if (entry.type === 'sale' || entry.type === 'purchase') {
                        if (entry.subItems.length > 1) {
                            portDisplay = entry.subItems.map(si => si.port || entry.port || '-').join('\n');
                            truckDisplay = entry.subItems.map(si => {
                                const t = si.truck !== undefined && si.truck !== null && si.truck !== '' ? si.truck : (si.truckNo || '');
                                if (!t || t === 0 || t === '0') return '-';
                                const n = Number(t);
                                return !isNaN(n) && n > 0 ? String(n) : String(t);
                            }).join('\n');
                            entry.subItems.forEach(si => {
                                const rawT = si.truck !== undefined && si.truck !== null && si.truck !== '' ? si.truck : (si.truckNo || '');
                                const n = parseFloat(rawT);
                                if (!isNaN(n) && n > 0) entryTrucks += n;
                            });
                        } else {
                            const item = entry.subItems[0];
                            portDisplay = item.port || entry.port || '-';
                            const rawT = item.truck !== undefined && item.truck !== null && item.truck !== '' && item.truck !== 0 ? item.truck : (item.truckNo || '');
                            if (!rawT || rawT === '0') {
                                truckDisplay = '-';
                            } else {
                                const n = Number(rawT);
                                truckDisplay = !isNaN(n) && n > 0 ? String(n) : String(rawT);
                            }
                            const n = parseFloat(rawT);
                            if (!isNaN(n) && n > 0) entryTrucks += n;
                        }
                    }
                    totalTrucks += entryTrucks;
                }

                rows.push([
                    entry.date ? formatDate(entry.date) : '-',
                    typeLabel,
                    refNo,
                    particulars || '-',
                    ...(isParty ? [portDisplay || '-', truckDisplay || '-'] : []),
                    qtyDisplay,
                    debitVal > 0 ? Math.round(debitVal) : '',
                    creditVal > 0 ? Math.round(creditVal) : '',
                    discVal > 0 ? Math.round(discVal) : '',
                    entry.runningBalance !== undefined ? (Math.round(entry.runningBalance) || 0) : ''
                ]);
            });

            // Grand Total
            rows.push([
                'TOTAL',
                '',
                '',
                '',
                ...(isParty ? ['', totalTrucks > 0 ? Math.round(totalTrucks) : ''] : []),
                totalQty > 0 ? Math.round(totalQty) : '',
                Math.round(totalDebit),
                Math.round(totalCredit),
                totalDiscount > 0 ? Math.round(totalDiscount) : '',
                summary.totalBalance !== undefined ? (Math.round(summary.totalBalance) || 0) : ''
            ]);

            const ws = XLSX.utils.aoa_to_sheet(rows);
            ws['!cols'] = isParty ? [
                { wch: 14 }, // Date
                { wch: 14 }, // Type
                { wch: 18 }, // Ref / Inv No
                { wch: 32 }, // Particulars
                { wch: 16 }, // Port
                { wch: 12 }, // Truck
                { wch: 14 }, // Qty
                { wch: 16 }, // Debit
                { wch: 16 }, // Credit
                { wch: 16 }, // Discount
                { wch: 18 }  // Balance
            ] : [
                { wch: 14 }, // Date
                { wch: 14 }, // Type
                { wch: 18 }, // Ref / Inv No
                { wch: 32 }, // Particulars
                { wch: 14 }, // Qty
                { wch: 16 }, // Debit
                { wch: 16 }, // Credit
                { wch: 16 }, // Discount
                { wch: 18 }  // Balance
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Account Ledger');
            const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
            const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const cName = (customer?.companyName || customer?.customerName || 'Customer').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = `${cName}_Ledger_${new Date().toISOString().split('T')[0]}.xlsx`;

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);

        } else if (isSales) {
            const isParty = (customer?.customerType || '').toLowerCase().includes('party');
            const headers = isParty
                ? ['SL', 'Date', 'Invoice No', 'LC No', 'Product', 'Truck', 'Quantity (KG)', 'Rate', 'Total Amount', 'Paid', 'Due']
                : ['SL', 'Date', 'Invoice No', 'Product', 'Brand', 'Quantity (KG)', 'Rate', 'Total Amount', 'Paid', 'Due'];
            rows.push(headers);

            let sumQty = 0;
            let sumTotal = 0;
            let sumPaid = 0;
            let sumDue = 0;

            sortedHistory.forEach((item, idx) => {
                const qty = parseFloat(item.quantity || item.qty || 0);
                const rate = parseFloat(item.rate || 0);
                const total = parseFloat(item.amount || item.total || 0);
                const paid = parseFloat(item.paid || 0);
                const due = parseFloat(item.due !== undefined ? item.due : (total - paid));

                sumQty += qty;
                sumTotal += total;
                sumPaid += paid;
                sumDue += due;

                if (isParty) {
                    rows.push([
                        idx + 1,
                        item.date ? formatDate(item.date) : '-',
                        item.invoiceNo || '-',
                        item.lcNo || '-',
                        item.product || '-',
                        item.truck || '-',
                        qty,
                        rate > 0 ? rate : '-',
                        Math.round(total),
                        Math.round(paid),
                        Math.round(due)
                    ]);
                } else {
                    rows.push([
                        idx + 1,
                        item.date ? formatDate(item.date) : '-',
                        item.invoiceNo || '-',
                        item.product || '-',
                        item.brand || '-',
                        qty,
                        rate > 0 ? rate : '-',
                        Math.round(total),
                        Math.round(paid),
                        Math.round(due)
                    ]);
                }
            });

            if (isParty) {
                rows.push([
                    'TOTAL',
                    '',
                    '',
                    '',
                    '',
                    '',
                    sumQty,
                    '',
                    Math.round(sumTotal),
                    Math.round(sumPaid),
                    Math.round(sumDue)
                ]);
            } else {
                rows.push([
                    'TOTAL',
                    '',
                    '',
                    '',
                    '',
                    sumQty,
                    '',
                    Math.round(sumTotal),
                    Math.round(sumPaid),
                    Math.round(sumDue)
                ]);
            }

            const ws = XLSX.utils.aoa_to_sheet(rows);
            ws['!cols'] = isParty ? [
                { wch: 8 },  // SL
                { wch: 14 }, // Date
                { wch: 18 }, // Invoice No
                { wch: 16 }, // LC No
                { wch: 22 }, // Product
                { wch: 14 }, // Truck
                { wch: 16 }, // Quantity
                { wch: 12 }, // Rate
                { wch: 18 }, // Total Amount
                { wch: 16 }, // Paid
                { wch: 16 }  // Due
            ] : [
                { wch: 8 },  // SL
                { wch: 14 }, // Date
                { wch: 18 }, // Invoice No
                { wch: 22 }, // Product
                { wch: 18 }, // Brand
                { wch: 16 }, // Quantity
                { wch: 12 }, // Rate
                { wch: 18 }, // Total Amount
                { wch: 16 }, // Paid
                { wch: 16 }  // Due
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Sales History');
            const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
            const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const cName = (customer?.companyName || customer?.customerName || 'Customer').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = `${cName}_Sales_History_${new Date().toISOString().split('T')[0]}.xlsx`;

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);

        } else if (isPurchase) {
            const headers = ['SL', 'Date', 'Purchase No', 'Product', 'Brand', 'Qty', 'Rate', 'Amount', 'Discount', 'Paid Amount', 'Balance', 'Warehouse'];
            rows.push(headers);

            let sumQty = 0;
            let sumTotal = 0;
            let sumDiscount = 0;
            let sumPaid = 0;
            let sumBalance = 0;

            sortedHistory.forEach((item, idx) => {
                const qty = parseFloat(item.quantity || item.qty || 0);
                const rate = parseFloat(item.rate || 0);
                const total = parseFloat(item.amount || item.total || 0);
                const discount = parseFloat(item.discount || 0);
                const paid = parseFloat(item.paid || item.paidAmount || 0);
                const balance = item.balance !== undefined ? parseFloat(item.balance) : Math.max(0, total - discount - paid);

                sumQty += qty;
                sumTotal += total;
                sumDiscount += discount;
                sumPaid += paid;
                sumBalance += balance;

                rows.push([
                    idx + 1,
                    item.date ? formatDate(item.date) : '-',
                    item.purchaseNo || item.invoiceNo || item.lcNo || '-',
                    item.product || item.productName || '-',
                    item.brand || '-',
                    qty,
                    rate > 0 ? rate : '-',
                    Math.round(total),
                    discount > 0 ? Math.round(discount) : 0,
                    paid > 0 ? Math.round(paid) : 0,
                    Math.round(balance),
                    item.warehouse || '-'
                ]);
            });

            rows.push([
                'TOTAL',
                '',
                '',
                '',
                '',
                sumQty,
                '',
                Math.round(sumTotal),
                Math.round(sumDiscount),
                Math.round(sumPaid),
                Math.round(sumBalance),
                ''
            ]);

            const ws = XLSX.utils.aoa_to_sheet(rows);
            ws['!cols'] = [
                { wch: 8 },  // SL
                { wch: 14 }, // Date
                { wch: 20 }, // Purchase No
                { wch: 22 }, // Product
                { wch: 18 }, // Brand
                { wch: 16 }, // Qty
                { wch: 12 }, // Rate
                { wch: 18 }, // Amount
                { wch: 14 }, // Discount
                { wch: 16 }, // Paid Amount
                { wch: 18 }, // Balance
                { wch: 16 }  // Warehouse
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Purchase History');
            const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
            const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const cName = (customer?.companyName || customer?.customerName || 'Customer').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = `${cName}_Purchase_History_${new Date().toISOString().split('T')[0]}.xlsx`;

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);

        } else if (isPayment) {
            const headers = ['SL', 'Date', 'Type', 'Method', 'Bank / Account', 'Amount (TK)', 'Note'];
            rows.push(headers);

            let sumAmount = 0;

            sortedHistory.forEach((item, idx) => {
                const amt = parseFloat(item.amount || 0);
                sumAmount += amt;

                rows.push([
                    idx + 1,
                    item.date ? formatDate(item.date) : '-',
                    item.type === 'payToCustomer' ? 'Payout to Customer' : 'Customer Payment',
                    item.method || '-',
                    item.bankName || item.receiveBy || item.paidBy || '-',
                    Math.round(amt),
                    item.remarks || item.note || '-'
                ]);
            });

            rows.push([
                'TOTAL',
                '',
                '',
                '',
                '',
                Math.round(sumAmount),
                ''
            ]);

            const ws = XLSX.utils.aoa_to_sheet(rows);
            ws['!cols'] = [
                { wch: 8 },  // SL
                { wch: 14 }, // Date
                { wch: 22 }, // Type
                { wch: 16 }, // Method
                { wch: 24 }, // Bank / Account
                { wch: 18 }, // Amount (TK)
                { wch: 28 }  // Note
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Payment History');
            const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
            const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const cName = (customer?.companyName || customer?.customerName || 'Customer').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = `${cName}_Payment_History_${new Date().toISOString().split('T')[0]}.xlsx`;

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    } catch (err) {
        console.error('Error exporting Customer History Excel:', err);
        alert(`Failed to generate Customer History Excel: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Payment Collection Report.
 * Matches all data, active filters, calculations, and layout of the PDF and UI report.
 * 
 * @param {Array} payments - Filtered list of payment records
 * @param {Object} filters - Active filter settings
 * @param {string} dateStr - Formatted date string for printed date
 */
export const generatePaymentCollectionReportExcel = (payments = [], filters = {}, dateStr = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['PAYMENT COLLECTION REPORT']);
        rows.push([]);

        // 2. Metadata & Active Filters
        const printDate = dateStr || formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'All Time';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Total Records:',
            payments.length,
            '',
            '',
            'Date Range:',
            filters?.startDate || filters?.endDate ? `${startStr} to ${endStr}` : 'All Dates',
            '',
            '',
            'Printed On:',
            printDate
        ]);

        const filterBadges = [];
        if (filters?.customerType && filters.customerType !== 'All Customer') filterBadges.push(`Customer Type: ${filters.customerType}`);
        if (filters?.method) filterBadges.push(`Method: ${filters.method}`);
        if (filters?.customer) filterBadges.push(`Customer: ${filters.customer}`);
        if (filters?.bankName) filterBadges.push(`Bank: ${filters.bankName}`);
        if (filters?.branch) filterBadges.push(`Branch: ${filters.branch}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]); // Blank separator

        // 3. Table Headers
        const headers = [
            'SL',
            'Date',
            'Receipt No',
            'Party Name',
            'Customer Type',
            'Location',
            'Payment Method',
            'Bank / Receiver',
            'Branch',
            'Account No',
            'Amount (TK)',
            'Discount (TK)',
            'Total Amount (TK)',
            'Status',
            'Remark'
        ];
        const isSingleCustomerType = Boolean(filters?.customerType && filters.customerType !== 'All Customer');
        if (isSingleCustomerType) {
            rows.push(headers);
        }

        // 4. Data Rows & Calculations
        let sumRawAmount = 0;
        let sumDiscount = 0;
        let sumTotalAmount = 0;

        const getDateKey = (dateVal) => {
            if (!dateVal) return 'no-date';
            if (typeof dateVal === 'string') return dateVal.split('T')[0];
            try {
                const d = new Date(dateVal);
                return isNaN(d.getTime()) ? 'invalid-date' : d.toISOString().split('T')[0];
            } catch {
                return String(dateVal);
            }
        };

        const buildExcelSectionRows = (sectionPayments, sectionTitle, startSl = 1) => {
            const sectionRows = [];
            let secRaw = 0;
            let secDisc = 0;
            let secTotal = 0;

            const sorted = [...sectionPayments].sort((a, b) => {
                const dateA = getDateKey(a.date);
                const dateB = getDateKey(b.date);
                if (dateA !== dateB) return dateA.localeCompare(dateB);

                const partyA = (a.companyName || a.customerName || '').trim().toLowerCase();
                const partyB = (b.companyName || b.customerName || '').trim().toLowerCase();
                if (partyA !== partyB) return partyA.localeCompare(partyB);

                const timeA = new Date(a.createdAt || a.date || 0).getTime();
                const timeB = new Date(b.createdAt || b.date || 0).getTime();
                if (timeA !== timeB && timeA && timeB) return timeA - timeB;

                return String(a._id || '').localeCompare(String(b._id || ''));
            });

            const grouped = [];
            const groupMap = new Map();

            sorted.forEach((p, idx) => {
                const dateKey = getDateKey(p.date);
                const rawParty = p.companyName || p.customerName;
                const partyName = rawParty ? rawParty.trim() : '-';
                const partyKey = rawParty ? partyName.toLowerCase() : `__unknown_${p._id || idx}`;
                const key = `${dateKey}___${partyKey}`;

                if (!groupMap.has(key)) {
                    const group = {
                        date: p.date,
                        partyName,
                        payments: []
                    };
                    groupMap.set(key, group);
                    grouped.push(group);
                }
                groupMap.get(key).payments.push(p);
            });

            if (sectionTitle) {
                sectionRows.push([
                    `${sectionTitle.toUpperCase()} (${sectionPayments.length} ${sectionPayments.length === 1 ? 'Record' : 'Records'})`,
                    '', '', '', '', '', '', '', '', '', '', '', '', '', ''
                ]);
                sectionRows.push(headers);
            }

            let slCount = startSl;
            grouped.forEach((group) => {
                const sl = slCount++;
                const dateFormatted = group.date ? formatDate(group.date) : '-';

                group.payments.forEach((p, pIdx) => {
                    const rawAmount = parseFloat(p.amount) || 0;
                    const discount = parseFloat(p.discount) || 0;
                    const totalAmount = rawAmount + discount;

                    secRaw += rawAmount;
                    secDisc += discount;
                    secTotal += totalAmount;

                    let remark = (p.reference || p.remarks || p.note || '').trim();
                    if (discount > 0) {
                        const discountText = `Discount (${Math.round(discount).toLocaleString('en-IN')})`;
                        remark = remark ? `${remark}, ${discountText}` : discountText;
                    }

                    const bankOrReceiver = p.method === 'Cash'
                        ? (p.receiveBy || '-')
                        : (p.bankName || '-');
                    const branchOrPlace = p.method === 'Cash'
                        ? (p.place || '-')
                        : (p.branch || '-');

                    const isFirstRow = pIdx === 0;

                    sectionRows.push([
                        isFirstRow ? sl : '',
                        isFirstRow ? dateFormatted : '',
                        p.receiptNo || '-',
                        isFirstRow ? group.partyName : '',
                        p.customerType || '-',
                        p.place || p.customerAddress || '-',
                        p.method || '-',
                        bankOrReceiver,
                        branchOrPlace,
                        p.accountNo || '-',
                        Math.round(rawAmount),
                        Math.round(discount),
                        Math.round(totalAmount),
                        p.status || 'Accepted',
                        remark || '-'
                    ]);
                });
            });

            if (sectionTitle) {
                sectionRows.push([
                    `Subtotal (${sectionTitle})`,
                    '', '', '', '', '', '', '', '', '',
                    Math.round(secRaw),
                    Math.round(secDisc),
                    Math.round(secTotal),
                    '', ''
                ]);
                sectionRows.push([]); // blank row
            }

            return {
                rows: sectionRows,
                raw: secRaw,
                disc: secDisc,
                total: secTotal,
                nextSl: slCount
            };
        };

        if (isSingleCustomerType) {
            const singleRes = buildExcelSectionRows(payments, null, 1);
            rows.push(...singleRes.rows);
            sumRawAmount = singleRes.raw;
            sumDiscount = singleRes.disc;
            sumTotalAmount = singleRes.total;
        } else {
            const generalList = payments.filter(p => !p.customerType || p.customerType === 'General Customer');
            const partyList = payments.filter(p => p.customerType === 'Party Customer');

            let currentSl = 1;
            if (generalList.length > 0) {
                const genRes = buildExcelSectionRows(generalList, 'General Customer Collections', currentSl);
                rows.push(...genRes.rows);
                sumRawAmount += genRes.raw;
                sumDiscount += genRes.disc;
                sumTotalAmount += genRes.total;
                currentSl = genRes.nextSl;
            }

            if (partyList.length > 0) {
                const partyRes = buildExcelSectionRows(partyList, 'Party Customer Collections', currentSl);
                rows.push(...partyRes.rows);
                sumRawAmount += partyRes.raw;
                sumDiscount += partyRes.disc;
                sumTotalAmount += partyRes.total;
            }
        }

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            Math.round(sumRawAmount),
            Math.round(sumDiscount),
            Math.round(sumTotalAmount),
            '',
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 16 }, // Receipt No
            { wch: 28 }, // Party Name
            { wch: 18 }, // Customer Type
            { wch: 20 }, // Location
            { wch: 18 }, // Payment Method
            { wch: 26 }, // Bank / Receiver
            { wch: 18 }, // Branch
            { wch: 20 }, // Account No
            { wch: 16 }, // Amount (TK)
            { wch: 16 }, // Discount (TK)
            { wch: 18 }, // Total Amount (TK)
            { wch: 14 }, // Status
            { wch: 28 }  // Remark
        ];

        const wb = XLSX.utils.book_new();
        const sheetTitle = 'Payment Collection Report'.slice(0, 31);
        XLSX.utils.book_append_sheet(wb, ws, sheetTitle);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `Payment_Collection_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Payment Collection Excel report:', err);
        alert(`Failed to generate Payment Collection Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Pay To Customer Report.
 * Matches all data, active filters, calculations, and layout of the PDF and UI report.
 * 
 * @param {Array} payments - Filtered list of payout records
 * @param {Object} filters - Active filter settings
 * @param {string} dateStr - Formatted date string for printed date
 */
export const generatePayToCustomerReportExcel = (payments = [], filters = {}, dateStr = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['PAY TO CUSTOMER REPORT']);
        rows.push([]);

        // 2. Metadata & Active Filters
        const printDate = dateStr || formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'All Time';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Total Records:',
            payments.length,
            '',
            '',
            'Date Range:',
            filters?.startDate || filters?.endDate ? `${startStr} to ${endStr}` : 'All Dates',
            '',
            '',
            'Printed On:',
            printDate
        ]);

        const filterBadges = [];
        if (filters?.customerType && filters.customerType !== 'All Customer') filterBadges.push(`Customer Type: ${filters.customerType}`);
        if (filters?.method) filterBadges.push(`Method: ${filters.method}`);
        if (filters?.customer) filterBadges.push(`Customer: ${filters.customer}`);
        if (filters?.bankName) filterBadges.push(`Bank: ${filters.bankName}`);
        if (filters?.branch) filterBadges.push(`Branch: ${filters.branch}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]); // Blank separator

        // 3. Table Headers
        const headers = [
            'SL',
            'Date',
            'Receipt No',
            'Party Name',
            'Customer Type',
            'Location',
            'Payment Method',
            'Bank / Paid By',
            'Branch',
            'Account No',
            'Amount (TK)',
            'Status',
            'Remark'
        ];
        const isSingleCustomerType = Boolean(filters?.customerType && filters.customerType !== 'All Customer');
        if (isSingleCustomerType) {
            rows.push(headers);
        }

        // 4. Data Rows & Calculations
        let sumTotalAmount = 0;

        const getDateKey = (dateVal) => {
            if (!dateVal) return 'no-date';
            if (typeof dateVal === 'string') return dateVal.split('T')[0];
            try {
                const d = new Date(dateVal);
                return isNaN(d.getTime()) ? 'invalid-date' : d.toISOString().split('T')[0];
            } catch {
                return String(dateVal);
            }
        };

        const buildExcelSectionRows = (sectionPayments, sectionTitle, startSl = 1) => {
            const sectionRows = [];
            let secTotal = 0;

            const sorted = [...sectionPayments].sort((a, b) => {
                const dateA = getDateKey(a.date);
                const dateB = getDateKey(b.date);
                if (dateA !== dateB) return dateA.localeCompare(dateB);

                const partyA = (a.companyName || a.customerName || '').trim().toLowerCase();
                const partyB = (b.companyName || b.customerName || '').trim().toLowerCase();
                if (partyA !== partyB) return partyA.localeCompare(partyB);

                const timeA = new Date(a.createdAt || a.date || 0).getTime();
                const timeB = new Date(b.createdAt || b.date || 0).getTime();
                if (timeA !== timeB && timeA && timeB) return timeA - timeB;

                return String(a._id || a.id || '').localeCompare(String(b._id || b.id || ''));
            });

            const grouped = [];
            const groupMap = new Map();

            sorted.forEach((p, idx) => {
                const dateKey = getDateKey(p.date);
                const rawParty = p.companyName || p.customerName;
                const partyName = rawParty ? rawParty.trim() : '-';
                const partyKey = rawParty ? partyName.toLowerCase() : `__unknown_${p._id || p.id || idx}`;
                const key = `${dateKey}___${partyKey}`;

                if (!groupMap.has(key)) {
                    const group = {
                        date: p.date,
                        partyName,
                        payments: []
                    };
                    groupMap.set(key, group);
                    grouped.push(group);
                }
                groupMap.get(key).payments.push(p);
            });

            if (sectionTitle) {
                sectionRows.push([
                    `${sectionTitle.toUpperCase()} (${sectionPayments.length} ${sectionPayments.length === 1 ? 'Record' : 'Records'})`,
                    '', '', '', '', '', '', '', '', '', '', '', ''
                ]);
                sectionRows.push(headers);
            }

            let slCount = startSl;
            grouped.forEach((group) => {
                const sl = slCount++;
                const dateFormatted = group.date ? formatDate(group.date) : '-';

                group.payments.forEach((p, pIdx) => {
                    const amount = parseFloat(p.amount) || 0;
                    secTotal += amount;

                    const remark = (p.reference || p.remarks || p.note || '').trim();
                    const bankOrPaidBy = p.method === 'Cash'
                        ? (p.receiveBy || p.paidBy || '-')
                        : (p.bankName || '-');
                    const branchOrPlace = p.method === 'Cash'
                        ? (p.place || '-')
                        : (p.branch || '-');

                    const isFirstRow = pIdx === 0;

                    sectionRows.push([
                        isFirstRow ? sl : '',
                        isFirstRow ? dateFormatted : '',
                        p.receiptNo || '-',
                        isFirstRow ? group.partyName : '',
                        p.customerType || '-',
                        p.place || p.customerAddress || '-',
                        p.method || '-',
                        bankOrPaidBy,
                        branchOrPlace,
                        p.accountNo || '-',
                        Math.round(amount),
                        p.status || 'Accepted',
                        remark || '-'
                    ]);
                });
            });

            if (sectionTitle) {
                sectionRows.push([
                    `Subtotal (${sectionTitle})`,
                    '', '', '', '', '', '', '', '', '',
                    Math.round(secTotal),
                    '', ''
                ]);
                sectionRows.push([]); // blank row
            }

            return {
                rows: sectionRows,
                total: secTotal,
                nextSl: slCount
            };
        };

        if (isSingleCustomerType) {
            const singleRes = buildExcelSectionRows(payments, null, 1);
            rows.push(...singleRes.rows);
            sumTotalAmount = singleRes.total;
        } else {
            const generalList = payments.filter(p => !p.customerType || p.customerType === 'General Customer');
            const partyList = payments.filter(p => p.customerType === 'Party Customer');

            let currentSl = 1;
            if (generalList.length > 0) {
                const genRes = buildExcelSectionRows(generalList, 'General Customer Payouts', currentSl);
                rows.push(...genRes.rows);
                sumTotalAmount += genRes.total;
                currentSl = genRes.nextSl;
            }

            if (partyList.length > 0) {
                const partyRes = buildExcelSectionRows(partyList, 'Party Customer Payouts', currentSl);
                rows.push(...partyRes.rows);
                sumTotalAmount += partyRes.total;
            }
        }

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            Math.round(sumTotalAmount),
            '',
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 16 }, // Receipt No
            { wch: 28 }, // Party Name
            { wch: 18 }, // Customer Type
            { wch: 20 }, // Location
            { wch: 18 }, // Payment Method
            { wch: 26 }, // Bank / Paid By
            { wch: 18 }, // Branch
            { wch: 20 }, // Account No
            { wch: 18 }, // Amount (TK)
            { wch: 14 }, // Status
            { wch: 28 }  // Remark
        ];

        const wb = XLSX.utils.book_new();
        const sheetTitle = 'Pay To Customer Report'.slice(0, 31);
        XLSX.utils.book_append_sheet(wb, ws, sheetTitle);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `Pay_To_Customer_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Pay To Customer Excel report:', err);
        alert(`Failed to generate Pay To Customer Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for Sales / Order Reports.
 * Handles General view, Product Wise view, and LC Wise view for Order, General, and Border sale types.
 * 
 * @param {Array} reportData - Filtered sales/orders list with flatItems
 * @param {Object} filters - Active filter settings
 * @param {Object} summary - Totals summary
 * @param {string} saleType - 'Order', 'General', or 'Border'
 * @param {string} reportTab - 'general', 'product_wise', or 'lc_wise'
 * @param {Array} productWiseData - Pre-calculated product-wise entries
 * @param {Object} productWiseTotals - Totals for product-wise
 * @param {Array} lcWiseData - Pre-calculated LC-wise entries
 * @param {Object} lcWiseTotals - Totals for LC-wise
 */
export const generateSalesReportExcel = (
    reportData = [],
    filters = {},
    summary = {},
    saleType = 'General',
    reportTab = 'general',
    productWiseData = [],
    productWiseTotals = null,
    lcWiseData = [],
    lcWiseTotals = null
) => {
    try {
        void summary;
        const isOrderReport = (saleType || '').toUpperCase() === 'ORDER';
        const rows = [];

        // 1. Company Header
        rows.push(['ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);

        // Title
        let reportTitleText = 'SALES REPORT';
        if (reportTab === 'lc_wise') {
            reportTitleText = isOrderReport ? 'LC WISE ORDER REPORT' : 'LC WISE SALES REPORT';
        } else if (reportTab === 'product_wise') {
            reportTitleText = isOrderReport ? 'PRODUCT WISE ORDER REPORT' : 'PRODUCT WISE SALES REPORT';
        } else {
            reportTitleText = isOrderReport ? 'ORDER REPORT' : (saleType === 'Border' ? 'BORDER SALES REPORT' : 'SALES REPORT');
        }
        rows.push([reportTitleText]);
        rows.push([]);

        // 2. Metadata
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        let dateRangeStr = (filters.quickRange === 'all' || (!filters.startDate && !filters.endDate))
            ? 'All Time'
            : `${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`;

        if (filters.quickRange && filters.quickRange !== 'all') {
            if (filters.quickRange === 'weekly') {
                dateRangeStr = 'Weekly (Current Week)';
            } else if (filters.quickRange === 'monthly') {
                const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                const monthName = months[(filters.selectedMonth || new Date().getMonth() + 1) - 1];
                const year = filters.selectedYear || new Date().getFullYear();
                dateRangeStr = `${monthName} ${year}`;
            } else if (filters.quickRange === 'yearly') {
                const year = filters.selectedYear || new Date().getFullYear();
                dateRangeStr = `Year: ${year}`;
            } else if (filters.quickRange === 'custom') {
                const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
                const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
                dateRangeStr = `${start} to ${end}`;
            }
        }

        rows.push([
            'Date Range:',
            dateRangeStr,
            '',
            '',
            'Printed On:',
            dateStr
        ]);

        const filterBadges = [];
        if (filters?.companyName) filterBadges.push(`Customer: ${filters.companyName}`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.productName) filterBadges.push(`Product: ${filters.productName}`);
        if (filters?.brandName) filterBadges.push(`Brand: ${filters.brandName}`);
        if (filters?.warehouseName) filterBadges.push(`Warehouse: ${filters.warehouseName}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]); // Blank separator

        let colWidths = [];

        // --- Tab 1: LC Wise ---
        if (reportTab === 'lc_wise') {
            const lcHeaders = [
                'SL',
                'LC No',
                'Product',
                'Brand',
                'Purchase Bag',
                'Purchase Qty (KG)',
                'Sales Bag',
                'Sales Qty (KG)',
                'Remain Bag',
                'Remain Qty (KG)'
            ];
            rows.push(lcHeaders);

            const lcList = lcWiseData || [];
            lcList.forEach((item, idx) => {
                rows.push([
                    idx + 1,
                    item.lcNo || '-',
                    item.product || '-',
                    item.brand || '-',
                    item.pBag > 0 ? Number(item.pBag.toFixed(2)) : 0,
                    item.pQty > 0 ? Number(item.pQty.toFixed(2)) : 0,
                    item.sBag > 0 ? Number(item.sBag.toFixed(2)) : 0,
                    item.sQty > 0 ? Number(item.sQty.toFixed(2)) : 0,
                    Number((item.rBag || 0).toFixed(2)),
                    Number((item.rQty || 0).toFixed(2))
                ]);
            });

            const tPBag = lcWiseTotals?.pBag ?? lcList.reduce((s, i) => s + (parseFloat(i.pBag) || 0), 0);
            const tPQty = lcWiseTotals?.pQty ?? lcList.reduce((s, i) => s + (parseFloat(i.pQty) || 0), 0);
            const tSBag = lcWiseTotals?.sBag ?? lcList.reduce((s, i) => s + (parseFloat(i.sBag) || 0), 0);
            const tSQty = lcWiseTotals?.sQty ?? lcList.reduce((s, i) => s + (parseFloat(i.sQty) || 0), 0);
            const tRBag = lcWiseTotals?.rBag ?? lcList.reduce((s, i) => s + (parseFloat(i.rBag) || 0), 0);
            const tRQty = lcWiseTotals?.rQty ?? lcList.reduce((s, i) => s + (parseFloat(i.rQty) || 0), 0);

            rows.push([
                'GRAND TOTAL',
                '',
                '',
                '',
                Number(tPBag.toFixed(2)),
                Number(tPQty.toFixed(2)),
                Number(tSBag.toFixed(2)),
                Number(tSQty.toFixed(2)),
                Number(tRBag.toFixed(2)),
                Number(tRQty.toFixed(2))
            ]);

            colWidths = [
                { wch: 8 },  // SL
                { wch: 18 }, // LC No
                { wch: 24 }, // Product
                { wch: 20 }, // Brand
                { wch: 16 }, // Purchase Bag
                { wch: 20 }, // Purchase Qty
                { wch: 16 }, // Sales Bag
                { wch: 20 }, // Sales Qty
                { wch: 16 }, // Remain Bag
                { wch: 20 }  // Remain Qty
            ];

            // --- Tab 2: Product Wise ---
        } else if (reportTab === 'product_wise') {
            const pHeaders = [
                'SL',
                'Product',
                'Brand',
                'Bag',
                'Quantity (KG)',
                'Total Amount (TK)'
            ];
            rows.push(pHeaders);

            const pList = (productWiseData && productWiseData.length > 0) ? productWiseData : [];
            pList.forEach((item, idx) => {
                rows.push([
                    idx + 1,
                    item.productName || '-',
                    item.brand || '-',
                    item.bag > 0 ? parseFloat(item.bag) : 0,
                    parseFloat(item.quantity || 0),
                    Math.round(parseFloat(item.total || 0))
                ]);
            });

            const totalBags = productWiseTotals?.totalBags ?? pList.reduce((s, i) => s + (parseFloat(i.bag) || 0), 0);
            const totalQty = productWiseTotals?.totalQty ?? pList.reduce((s, i) => s + (parseFloat(i.quantity) || 0), 0);
            const totalAmount = productWiseTotals?.totalAmount ?? pList.reduce((s, i) => s + (parseFloat(i.total) || 0), 0);

            rows.push([
                'GRAND TOTAL',
                '',
                '',
                Number(totalBags.toFixed(2)),
                Number(totalQty.toFixed(2)),
                Math.round(totalAmount)
            ]);

            colWidths = [
                { wch: 8 },  // SL
                { wch: 30 }, // Product
                { wch: 24 }, // Brand
                { wch: 16 }, // Bag
                { wch: 20 }, // Quantity
                { wch: 22 }  // Total Amount
            ];

            // --- Tab 3: General / Order View ---
        } else {
            let grandQty = 0;
            let grandTotalAmount = 0;

            const sortedReportData = [...reportData].sort((a, b) => {
                const d1 = new Date(a.date || 0).getTime();
                const d2 = new Date(b.date || 0).getTime();
                if (d1 !== d2) return d1 - d2;
                const invA = String(a.invoiceNo || a.orderNo || '').toUpperCase();
                const invB = String(b.invoiceNo || b.orderNo || '').toUpperCase();
                if (invA && invB) {
                    return invA.localeCompare(invB, undefined, { numeric: true, sensitivity: 'base' });
                }
                return (a.createdAt || a._id || 0) > (b.createdAt || b._id || 0) ? 1 : -1;
            });

            if (isOrderReport) {
                const headers = [
                    'SL',
                    'Date',
                    'Order No',
                    'Company',
                    'Location',
                    'Warehouse',
                    'Product',
                    'Brand',
                    'Qty (KG)',
                    'Price',
                    'Total (TK)',
                    'Remark'
                ];
                rows.push(headers);

                let slNum = 1;
                sortedReportData.forEach(sale => {
                    const flatItems = sale.flatItems && sale.flatItems.length > 0 ? sale.flatItems : (sale.items || []);
                    flatItems.forEach(item => {
                        const qty = parseFloat(item.quantity || 0);
                        const price = parseFloat(item.price !== undefined && item.price !== null ? item.price : (item.rate || item.unitPrice || 0));
                        const total = parseFloat(item.total !== undefined && item.total !== null ? item.total : (item.amount || (qty * price) || 0));

                        grandQty += qty;
                        grandTotalAmount += total;

                        rows.push([
                            slNum++,
                            sale.date ? formatDate(sale.date) : '-',
                            sale.orderNo || sale.invoiceNo || '-',
                            sale.companyName || sale.customerName || '-',
                            sale.location || sale.address || sale.customerAddress || '-',
                            item.warehouseName || item.warehouse || sale.warehouse || '-',
                            item.productName || item.product || '-',
                            item.brand || item.brandName || '-',
                            qty,
                            price,
                            Math.round(total),
                            (sale.remark || sale.remarks || sale.notes || sale.note || item.remark || '-').trim() || '-'
                        ]);
                    });
                });

                rows.push([
                    'GRAND TOTAL',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    Number(grandQty.toFixed(2)),
                    '',
                    Math.round(grandTotalAmount),
                    ''
                ]);

                colWidths = [
                    { wch: 8 },  // SL
                    { wch: 14 }, // Date
                    { wch: 16 }, // Order No
                    { wch: 28 }, // Company
                    { wch: 24 }, // Location
                    { wch: 18 }, // Warehouse
                    { wch: 22 }, // Product
                    { wch: 18 }, // Brand
                    { wch: 16 }, // Qty
                    { wch: 14 }, // Price
                    { wch: 18 }, // Total
                    { wch: 26 }  // Remark
                ];

            } else if (saleType === 'Border') {
                const headers = [
                    'SL',
                    'Date',
                    'LC No',
                    'Importer',
                    'Port',
                    'Indian C&F',
                    'BD C&F',
                    'Company',
                    'Product',
                    'Quantity (KG)',
                    'Rate',
                    'Total (TK)',
                    'Remark'
                ];
                rows.push(headers);

                let slNum = 1;
                sortedReportData.forEach(sale => {
                    const flatItems = sale.flatItems && sale.flatItems.length > 0 ? sale.flatItems : (sale.items || []);
                    flatItems.forEach(item => {
                        const qty = parseFloat(item.quantity || 0);
                        const rate = parseFloat(item.price !== undefined && item.price !== null ? item.price : (item.rate || 0));
                        const total = parseFloat(item.total !== undefined && item.total !== null ? item.total : (item.amount || (qty * rate) || 0));

                        grandQty += qty;
                        grandTotalAmount += total;

                        rows.push([
                            slNum++,
                            sale.date ? formatDate(sale.date) : '-',
                            item.lcNo || sale.lcNo || '-',
                            sale.importer || '-',
                            sale.port || '-',
                            sale.indianCnF || '-',
                            sale.bdCnf || '-',
                            sale.companyName || sale.customerName || '-',
                            item.productName || item.product || '-',
                            qty,
                            rate,
                            Math.round(total),
                            (sale.remark || sale.remarks || sale.note || '-').trim() || '-'
                        ]);
                    });
                });

                rows.push([
                    'GRAND TOTAL',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    Number(grandQty.toFixed(2)),
                    '',
                    Math.round(grandTotalAmount),
                    ''
                ]);

                colWidths = [
                    { wch: 8 },  // SL
                    { wch: 14 }, // Date
                    { wch: 16 }, // LC No
                    { wch: 22 }, // Importer
                    { wch: 18 }, // Port
                    { wch: 22 }, // Indian C&F
                    { wch: 22 }, // BD C&F
                    { wch: 26 }, // Company
                    { wch: 22 }, // Product
                    { wch: 16 }, // Quantity
                    { wch: 14 }, // Rate
                    { wch: 18 }, // Total
                    { wch: 24 }  // Remark
                ];

            } else {
                // General Sale
                const headers = [
                    'SL',
                    'Date',
                    'LC No',
                    'Challan No',
                    'Truck No',
                    'Invoice No',
                    'Company',
                    'Product',
                    'Brand',
                    'Quantity (KG)',
                    'Rate',
                    'Total (TK)',
                    'Remark'
                ];
                rows.push(headers);

                let slNum = 1;
                sortedReportData.forEach(sale => {
                    const flatItems = sale.flatItems && sale.flatItems.length > 0 ? sale.flatItems : (sale.items || []);
                    flatItems.forEach(item => {
                        const qty = parseFloat(item.quantity || 0);
                        const rate = parseFloat(item.price !== undefined && item.price !== null ? item.price : (item.rate || 0));
                        const total = parseFloat(item.total !== undefined && item.total !== null ? item.total : (item.amount || (qty * rate) || 0));

                        grandQty += qty;
                        grandTotalAmount += total;

                        rows.push([
                            slNum++,
                            sale.date ? formatDate(sale.date) : '-',
                            item.lcNo || sale.lcNo || '-',
                            sale.challanNo || '-',
                            sale.truckNo || '-',
                            sale.invoiceNo || '-',
                            sale.companyName || sale.customerName || '-',
                            item.productName || item.product || '-',
                            item.brand || item.brandName || '-',
                            qty,
                            rate,
                            Math.round(total),
                            (sale.remark || sale.remarks || sale.note || '-').trim() || '-'
                        ]);
                    });
                });

                rows.push([
                    'GRAND TOTAL',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    Number(grandQty.toFixed(2)),
                    '',
                    Math.round(grandTotalAmount),
                    ''
                ]);

                colWidths = [
                    { wch: 8 },  // SL
                    { wch: 14 }, // Date
                    { wch: 16 }, // LC No
                    { wch: 16 }, // Challan No
                    { wch: 16 }, // Truck No
                    { wch: 16 }, // Invoice No
                    { wch: 26 }, // Company
                    { wch: 22 }, // Product
                    { wch: 18 }, // Brand
                    { wch: 16 }, // Quantity
                    { wch: 14 }, // Rate
                    { wch: 18 }, // Total
                    { wch: 24 }  // Remark
                ];
            }
        }

        // 3. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = colWidths;

        const sheetTitle = (reportTitleText || 'Report').slice(0, 31);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, sheetTitle);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const tabSuffix = reportTab === 'lc_wise' ? '_LC_Wise' : (reportTab === 'product_wise' ? '_Product_Wise' : '');
        const prefix = isOrderReport ? 'Order_Report' : `${saleType}_Sales_Report`;
        const fileName = `${prefix}${tabSuffix}_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Sales/Order Excel report:', err);
        alert(`Failed to generate Sales/Order Excel report: ${err.message}`);
    }
};

export const generateOrderReportExcel = generateSalesReportExcel;

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for Cost of Goods Report.
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Array} records - Filtered Cost of Goods records
 * @param {Object} filters - Active filter settings
 * @param {string} searchQuery - Optional search query
 */
export const generateCostOfGoodsReportExcel = (records = [], filters = {}, searchQuery = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['COST OF GOODS REPORT']);
        rows.push([]);

        // 2. Metadata & Filters
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        const filterBadges = [];
        if (searchQuery) filterBadges.push(`Search: "${searchQuery}"`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.supplier) {
            const recordWithExporter = records.find(r => r.supplier === filters.supplier && r.exporter);
            const exporterName = recordWithExporter ? recordWithExporter.exporter : '';
            if (exporterName) filterBadges.push(`Exporter: ${exporterName}`);
            filterBadges.push(`Supplier: ${filters.supplier}`);
        }
        if (filters?.product) filterBadges.push(`Product: ${filters.product}`);
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }

        rows.push(['Total Records:', records.length]);
        rows.push([]);

        // 3. Table Headers
        const hasChina = records.some(r => r.country === 'CHINA');
        const headers = [
            'SL',
            'Date',
            'LC No',
            'Supplier',
            'Invoice No',
            'Truck No',
            'Product',
            'Brand',
            'Quantity (KG)',
            hasChina ? 'Invoice Value ($)' : 'Invoice Value (₹)',
            hasChina ? 'Total Bill ($)' : 'Total Bill (₹)',
            'Rate / KG (BDT)',
            'C&F & Other (BDT)',
            'Net Costing/kg (BDT)'
        ];
        rows.push(headers);

        // 4. Data Rows & Total Calculation
        const totals = { quantity: 0, amount: 0, totalBill: 0 };

        records.forEach((record, idx) => {
            const isChina = record.country === 'CHINA';
            const qtyVal = parseFloat(record.quantity) || 0;
            const amountVal = parseFloat(record.amount) || 0;
            const billSum = isChina ? amountVal : (record.totalBill !== undefined ? record.totalBill : (amountVal + (parseFloat(record.indTruckFare) || 0) + (parseFloat(record.truckChangeFare) || 0) + (parseFloat(record.slofCf) || 0)));
            const rebatePct = isChina ? 0 : (record.rebate !== undefined ? record.rebate : (record.redate !== undefined ? record.redate : '2.9'));
            const rebateVal = isChina ? 0 : (record.rebateAmount !== undefined ? record.rebateAmount : (record.redateAmount !== undefined ? record.redateAmount : ((billSum * (parseFloat(rebatePct) || 0)) / 100)));
            const netBillVal = isChina ? amountVal : (record.netBill !== undefined ? record.netBill : (billSum - rebateVal));

            const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
            const dollarRateVal = parseFloat(record.rsToDollar) || 0;
            const rateKgUsdVal = isChina ? (qtyVal ? (amountVal / qtyVal) : 0) : (dollarRateVal ? (rateKgVal / dollarRateVal) : 0);
            const bdtRateVal = parseFloat(record.dollarRateBdt) || 0;
            const rateKgBdtVal = rateKgUsdVal * bdtRateVal;
            const cfExpVal = parseFloat(record.cfOtherExpense !== undefined ? record.cfOtherExpense : '9') || 0;
            const costingKgVal = rateKgBdtVal + cfExpVal;

            totals.quantity += qtyVal;
            totals.amount += amountVal;
            totals.totalBill += parseFloat(billSum) || 0;

            rows.push([
                idx + 1,
                record.date ? formatDate(record.date) : '-',
                record.lcNo || '-',
                record.supplier || '-',
                record.invoiceNo || '-',
                record.truckNo || '-',
                record.product || '-',
                record.brand || '-',
                qtyVal > 0 ? qtyVal : 0,
                amountVal > 0 ? Number(amountVal.toFixed(2)) : 0,
                billSum > 0 ? Number(billSum.toFixed(2)) : 0,
                rateKgBdtVal > 0 ? Number(rateKgBdtVal.toFixed(2)) : 0,
                cfExpVal > 0 ? Number(cfExpVal.toFixed(2)) : 0,
                costingKgVal > 0 ? Number(costingKgVal.toFixed(2)) : 0
            ]);
        });

        // 5. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            Number(totals.quantity.toFixed(2)),
            Number(totals.amount.toFixed(2)),
            Number(totals.totalBill.toFixed(2)),
            '',
            '',
            ''
        ]);

        // 6. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 8 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // LC No
            { wch: 28 }, // Supplier
            { wch: 20 }, // Invoice No
            { wch: 18 }, // Truck No
            { wch: 24 }, // Product
            { wch: 20 }, // Brand
            { wch: 18 }, // Quantity
            { wch: 22 }, // Invoice Value
            { wch: 20 }, // Total Bill
            { wch: 18 }, // Rate / KG (BDT)
            { wch: 18 }, // C&F & Other (BDT)
            { wch: 22 }  // Net Costing/kg (BDT)
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Cost of Goods');

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `Cost_Of_Goods_Report_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Cost of Goods Excel report:', err);
        alert(`Failed to generate Cost of Goods Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for Insurance History Report (Payment History or LC History).
 * Matches all data, calculations, and layout of the PDF and UI reports.
 * 
 * @param {Object} params - Parameters object
 */
export const generateInsuranceHistoryReportExcel = ({
    companyName = '',
    policyType = '',
    email = '',
    activeTab = 'payments',
    records = [],
    aggregates = {},
    filters = {},
    lcRecords = [],
    insurancePayments = [],
    getLcCoverNote = () => '-',
    getLcRevisedCoverNotes = () => [],
    getLcAmendmentDates = () => [],
    getLcInsuranceStatus = () => 'not paid'
} = {}) => {
    try {
        const rows = [];

        // 1. Company Branding Header
        rows.push(['ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        const reportTitle = activeTab === 'payments' ? 'INSURANCE PAYMENT HISTORY REPORT' : 'INSURANCE LC HISTORY REPORT';
        rows.push([reportTitle]);
        rows.push([]);

        // 2. Metadata & Profile Details
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';
        const dateRangeStr = (filters?.startDate || filters?.endDate) ? `${startStr} to ${endStr}` : 'All Time';

        rows.push([
            'Insurance Company:',
            companyName || '-',
            '',
            'Policy Type:',
            policyType || '-',
            '',
            'Email:',
            email || 'N/A'
        ]);

        rows.push([
            'Date Range:',
            dateRangeStr,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        if (filters?.lcNo) {
            rows.push(['Filtered LC No:', String(filters.lcNo)]);
        }

        rows.push(['Total Records:', records.length]);
        rows.push([]);

        // 3. Summary Cards (Premium & Return)
        rows.push(['PREMIUM SUMMARY', '', '', '', 'RETURN SUMMARY', '', '']);
        rows.push([
            'Total Premium (TK):',
            aggregates?.totalPremium ? Number(aggregates.totalPremium) : 0,
            '',
            '',
            'Return Amount (TK):',
            aggregates?.returnAmount ? Number(aggregates.returnAmount) : 0,
            ''
        ]);
        rows.push([
            'Paid Premium (TK):',
            aggregates?.paidPremium ? Number(aggregates.paidPremium) : 0,
            '',
            '',
            'Paid Return (TK):',
            aggregates?.paidReturn ? Number(aggregates.paidReturn) : 0,
            ''
        ]);
        rows.push([
            'Premium Balance (TK):',
            aggregates?.premiumBalance ? Number(aggregates.premiumBalance) : 0,
            '',
            '',
            'Return Balance (TK):',
            aggregates?.returnBalance ? Number(aggregates.returnBalance) : 0,
            ''
        ]);
        rows.push([]);

        let colWidths = [];

        // 4. Tables according to Active Tab
        if (activeTab === 'payments') {
            const headers = [
                'SL',
                'Date',
                'LC No',
                'Method',
                'Reference',
                'Gross Premium (TK)',
                'Return Amount (TK)',
                'Paid (TK)',
                'Adjusted (TK)',
                'Status'
            ];
            rows.push(headers);

            let sumGross = 0;
            let sumReturn = 0;
            let sumPaid = 0;
            let sumAdj = 0;

            records.forEach((p, idx) => {
                const lc = (lcRecords || []).find(l => l.lcNo === p.lcNo);
                const paidVal = p.type === 'Return Collection' ? 0 : (parseFloat(p.amount) || 0);
                const adjVal = parseFloat(p.adjustedAmount) || 0;
                const grossVal = lc ? (parseFloat(lc.grossPremium) || 0) : 0;
                const returnVal = (p.isAdjustReturn || p.type === 'Return Collection')
                    ? (lc ? (parseFloat(lc.expectedReturnAmount) || 0) : 0)
                    : 0;

                sumGross += grossVal;
                sumReturn += returnVal;
                sumPaid += paidVal;
                sumAdj += adjVal;

                rows.push([
                    idx + 1,
                    formatDate(p.date),
                    p.lcNo || '-',
                    p.method || '-',
                    (p.reference || '').trim() || '-',
                    grossVal > 0 ? Number(grossVal.toFixed(2)) : 0,
                    returnVal > 0 ? Number(returnVal.toFixed(2)) : 0,
                    paidVal > 0 ? Number(paidVal.toFixed(2)) : 0,
                    adjVal > 0 ? Number(adjVal.toFixed(2)) : 0,
                    p.status || 'Adjusted'
                ]);
            });

            // Grand Total Row
            rows.push([
                'TOTAL',
                '',
                '',
                '',
                '',
                Number(sumGross.toFixed(2)),
                Number(sumReturn.toFixed(2)),
                Number(sumPaid.toFixed(2)),
                Number(sumAdj.toFixed(2)),
                ''
            ]);

            colWidths = [
                { wch: 8 },  // SL
                { wch: 14 }, // Date
                { wch: 18 }, // LC No
                { wch: 14 }, // Method
                { wch: 22 }, // Reference
                { wch: 20 }, // Gross Premium
                { wch: 20 }, // Return Amount
                { wch: 18 }, // Paid
                { wch: 18 }, // Adjusted
                { wch: 16 }  // Status
            ];
        } else {
            // LC History Tab
            const headers = [
                'SL',
                'LC Date',
                'LC Number',
                'Cover Note No',
                'Beneficiary',
                'Gross Premium (TK)',
                'Net Premium (TK)',
                'Exp. Return (TK)',
                'Status'
            ];
            rows.push(headers);

            let sumGross = 0;
            let sumNet = 0;
            let sumExp = 0;

            records.forEach((lc, idx) => {
                const grossVal = parseFloat(lc.grossPremium) || 0;
                const netVal = parseFloat(lc.netPremium) || 0;
                const expVal = parseFloat(lc.expectedReturnAmount) || 0;

                sumGross += grossVal;
                sumNet += netVal;
                sumExp += expVal;

                const openD = formatDate(lc.openingDate);
                const amndDates = typeof getLcAmendmentDates === 'function' ? getLcAmendmentDates(lc) : [];
                const dateStr = [openD, ...(amndDates || [])].filter(Boolean).join(', ');

                const cn = typeof getLcCoverNote === 'function' ? getLcCoverNote(lc) : '-';
                const rcnList = typeof getLcRevisedCoverNotes === 'function' ? getLcRevisedCoverNotes(lc) : [];
                const cnStr = [cn, ...(rcnList || [])].filter(Boolean).join(', ');

                const status = typeof getLcInsuranceStatus === 'function' ? getLcInsuranceStatus(lc, insurancePayments) : 'NOT PAID';

                rows.push([
                    idx + 1,
                    dateStr || '-',
                    lc.lcNo || '-',
                    cnStr || '-',
                    lc.exporterName || '-',
                    grossVal > 0 ? Number(grossVal.toFixed(2)) : 0,
                    netVal > 0 ? Number(netVal.toFixed(2)) : 0,
                    expVal > 0 ? Number(expVal.toFixed(2)) : 0,
                    String(status).toUpperCase()
                ]);
            });

            // Grand Total Row
            rows.push([
                'TOTAL',
                '',
                '',
                '',
                '',
                Number(sumGross.toFixed(2)),
                Number(sumNet.toFixed(2)),
                Number(sumExp.toFixed(2)),
                ''
            ]);

            colWidths = [
                { wch: 8 },  // SL
                { wch: 18 }, // LC Date
                { wch: 18 }, // LC Number
                { wch: 26 }, // Cover Note No
                { wch: 28 }, // Beneficiary
                { wch: 20 }, // Gross Premium
                { wch: 20 }, // Net Premium
                { wch: 20 }, // Exp. Return
                { wch: 16 }  // Status
            ];
        }

        // 5. Build Worksheet & Workbook
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = colWidths;

        const sheetName = (activeTab === 'payments' ? 'Payment History' : 'LC History').slice(0, 31);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, sheetName);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const safeCompany = (companyName || 'Insurance').replace(/[^a-zA-Z0-9]/g, '_');
        const tabName = activeTab === 'payments' ? 'Payment_History' : 'LC_History';
        const fileName = `${safeCompany}_${tabName}_${new Date().toISOString().split('T')[0]}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Insurance History Excel report:', err);
        alert(`Failed to generate Insurance History Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Product History Report.
 * Includes Company Header, Metadata, Final Conclusion, Financial Summary, and complete table records.
 */
export const generateProductHistoryExcel = (
    productName,
    category,
    activeTab = 'total',
    purchaseData = [],
    saleData = [],
    summary = {},
    filters = {},
    damageData = [],
    transferData = [],
    unifiedHistory = [],
    canShowRate = true
) => {
    try {
        const rows = [];
        const tabUpper = (activeTab || 'total').toUpperCase();
        const safeProduct = (productName || 'Product').replace(/[^a-zA-Z0-9_-]/g, '_');

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push([`PRODUCT HISTORY REPORT - ${tabUpper} (${(productName || '').toUpperCase()})`]);
        rows.push([]);

        // 2. Metadata
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Product:',
            productName || '-',
            '',
            'Date Range:',
            `${start} to ${end}`,
            '',
            'Printed On:',
            printDateStr
        ]);

        const filterBadges = [];
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);
        if (filters?.party) filterBadges.push(`Party: ${filters.party}`);
        if (filters?.lcNo) filterBadges.push(`LC No: ${filters.lcNo}`);
        if (filters?.warehouse) filterBadges.push(`Warehouse: ${filters.warehouse}`);
        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]);

        // 3. Summary Section
        const totalPurchQty = Math.round(summary?.totalQty || 0);
        const totalPurchVal = Math.round(summary?.totalPurchaseValue || 0);
        const totalShortQty = Math.round(summary?.totalShortageQty || 0);
        const totalSaleQty = Math.round(summary?.totalSaleQty || 0);
        const totalSaleVal = Math.round(summary?.totalAmount || 0);
        const finalInHouse = Math.round(summary?.totalInHouseQty || 0);
        const inHouseStockVal = Math.round(summary?.inHouseStockValue || 0);
        const netProfitLoss = Math.round(summary?.netProfitLoss || 0);
        const isProfit = netProfitLoss >= 0;

        if (canShowRate) {
            rows.push(['--- FINAL CONCLUSION ---', '', '', '--- FINANCIAL SUMMARY ---']);
            rows.push(['Total Purchase (kg):', totalPurchQty, '', 'Total Purchase Value (Tk):', totalPurchVal]);
            rows.push(['Total Short (kg):', totalShortQty, '', 'Total Sales Value (Tk):', totalSaleVal]);
            if (activeTab === 'total') {
                rows.push(['Total Sale (kg):', totalSaleQty, '', inHouseStockVal > 0 ? 'InHouse Stock Value (Tk):' : '', inHouseStockVal > 0 ? inHouseStockVal : '']);
                rows.push(['INHOUSE (kg):', finalInHouse, '', isProfit ? 'PROFIT (Tk):' : 'LOSS (Tk):', isProfit ? `+${netProfitLoss}` : `-${Math.abs(netProfitLoss)}`]);
            } else {
                rows.push(['INHOUSE (kg):', finalInHouse, '', '', '']);
            }
        } else {
            rows.push(['--- FINAL CONCLUSION ---']);
            rows.push(['Total Purchase (kg):', totalPurchQty]);
            rows.push(['Total Short (kg):', totalShortQty]);
            if (activeTab === 'total') {
                rows.push(['Total Sale (kg):', totalSaleQty]);
            }
            rows.push(['INHOUSE (kg):', finalInHouse]);
        }
        rows.push([]);

        // 4. Table Structure based on activeTab
        let colWidths = [];

        if (activeTab === 'total') {
            const headers = [
                'Date', 'LC No', 'Exporter', 'Invoice', 'Party',
                'Purchase Qty (kg)'
            ];
            if (canShowRate) {
                headers.push('Purchase Rate (Tk)', 'Purchase Value (Tk)');
            }
            headers.push(
                'Sale Qty (kg)', 'Sale Rate (Tk)', 'Sale Value (Tk)',
                'InHouse (kg)', 'Short (kg)', 'Damage (kg)'
            );
            rows.push(headers);

            const list = Array.isArray(unifiedHistory) && unifiedHistory.length > 0 ? unifiedHistory : [];
            list.forEach(item => {
                const currentWh = (filters?.warehouse || '').trim().toLowerCase();
                const fromWhLower = (item.fromWh || '').trim().toLowerCase();
                const toWhLower = (item.toWh || '').trim().toLowerCase();
                const fromMatch = !!currentWh && !!fromWhLower && (fromWhLower === currentWh || fromWhLower.includes(currentWh) || currentWh.includes(fromWhLower));
                const toMatch = !!currentWh && !!toWhLower && (toWhLower === currentWh || toWhLower.includes(currentWh) || currentWh.includes(toWhLower));
                const isTransferOut = item.type === 'transfer' && fromMatch && !toMatch;
                const isTransferIn = item.type === 'transfer' && toMatch && !fromMatch;

                let partyText = item.type === 'purchase' ? '-' : (item.companyName || '-');
                if (item.type === 'baseline') {
                    partyText = 'Opening Stock Baseline';
                } else if (item.type === 'transfer') {
                    if (isTransferOut) partyText = `Transfer Out -> ${item.toWh || '-'}`;
                    else if (isTransferIn) partyText = `Transfer In <- ${item.fromWh || '-'}`;
                    else partyText = item.fromWh && item.toWh ? `Transfer (${item.fromWh} -> ${item.toWh})` : 'Transfer';
                }

                const pQty = (item.type === 'purchase' || item.type === 'baseline' || isTransferIn) ? Math.round(item.itemQty || 0) : '-';
                const pRate = item.type === 'purchase' && item.itemQty > 0 ? Math.round(((item.itemTotalValue / item.itemQty) || (item.itemPurchasedPrice || 0)) * 100) / 100 : '-';
                const pVal = item.type === 'purchase' && item.itemTotalValue ? Math.round(item.itemTotalValue) : '-';

                const sQty = (item.type === 'sale' || isTransferOut) ? Math.round(item.itemQty || 0) : '-';
                const sRate = item.type === 'sale' && item.itemQty > 0 ? Math.round(((item.itemTotalValue / item.itemQty) || (item.itemPrice || 0)) * 100) / 100 : '-';
                const sVal = item.type === 'sale' && item.itemTotalValue ? Math.round(item.itemTotalValue) : '-';

                const inHouseStr = item.runningInHouse !== undefined ? Math.round(item.runningInHouse) : '-';
                const shortStr = item.type === 'purchase' && item.itemShortageQty ? Math.round(item.itemShortageQty) : '-';
                const damageStr = item.type === 'damage' ? Math.round(item.itemQty || 0) : '-';

                const row = [
                    formatDate(item.date),
                    item.lcNo && item.lcNo !== '-' ? (item.lcNo.length > 4 ? item.lcNo.slice(-4) : item.lcNo) : '-',
                    item.itemExporter || '-',
                    item.invoiceNo || '-',
                    partyText,
                    pQty
                ];
                if (canShowRate) {
                    row.push(pRate, pVal);
                }
                row.push(
                    sQty,
                    sRate,
                    sVal,
                    inHouseStr,
                    shortStr,
                    damageStr
                );
                rows.push(row);
            });

            // Summary row
            const summaryRow = [
                'TOTAL HISTORY', '', '', '', '',
                totalPurchQty
            ];
            if (canShowRate) {
                summaryRow.push('-', totalPurchVal);
            }
            summaryRow.push(
                totalSaleQty, '-', totalSaleVal,
                finalInHouse, totalShortQty, Math.round(damageData?.reduce((s, d) => s + (parseFloat(d.itemQty || d.quantity) || 0), 0) || 0)
            );
            rows.push(summaryRow);

            colWidths = canShowRate ? [
                { wch: 12 }, { wch: 10 }, { wch: 22 }, { wch: 16 }, { wch: 24 },
                { wch: 18 }, { wch: 16 }, { wch: 20 },
                { wch: 16 }, { wch: 16 }, { wch: 18 },
                { wch: 14 }, { wch: 12 }, { wch: 12 }
            ] : [
                { wch: 12 }, { wch: 10 }, { wch: 22 }, { wch: 16 }, { wch: 24 },
                { wch: 18 },
                { wch: 16 }, { wch: 16 }, { wch: 18 },
                { wch: 14 }, { wch: 12 }, { wch: 12 }
            ];
        } else if (activeTab === 'purchase') {
            rows.push(
                canShowRate
                    ? ['Date', 'LC No', 'Exporter', 'Brand', 'Price (Tk)', 'Bag', 'LC Qty (kg)', 'InHouse (kg)', 'Short (kg)']
                    : ['Date', 'LC No', 'Exporter', 'Brand', 'Bag', 'LC Qty (kg)', 'InHouse (kg)', 'Short (kg)']
            );

            let totalPkt = 0;
            (purchaseData || []).forEach(item => {
                const pkt = parseInt(item.itemPacket) || 0;
                totalPkt += pkt;
                const row = [
                    formatDate(item.date),
                    item.lcNo && item.lcNo !== '-' ? (item.lcNo.length > 4 ? item.lcNo.slice(-4) : item.lcNo) : '-',
                    item.itemExporter || '-',
                    item.itemBrand || '-'
                ];
                if (canShowRate) {
                    row.push(parseFloat(item.itemPurchasedPrice || 0));
                }
                row.push(
                    pkt,
                    Math.round(parseFloat(item.itemQty || 0)),
                    Math.round(parseFloat(item.itemInHouseQty || 0)),
                    Math.round(parseFloat(item.itemShortageQty || 0))
                );
                rows.push(row);
            });

            const purchSummaryRow = ['TOTAL PURCHASE', '', '', ''];
            if (canShowRate) {
                purchSummaryRow.push('-');
            }
            purchSummaryRow.push(totalPkt, totalPurchQty, finalInHouse, totalShortQty);
            rows.push(purchSummaryRow);

            colWidths = canShowRate ? [
                { wch: 12 }, { wch: 12 }, { wch: 24 }, { wch: 20 }, { wch: 14 },
                { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 14 }
            ] : [
                { wch: 12 }, { wch: 12 }, { wch: 24 }, { wch: 20 },
                { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 14 }
            ];
        } else {
            // sale tab
            rows.push([
                'Date', 'LC No', 'Invoice', 'Company', 'Brand', 'Bag', 'Qty (kg)', 'Price (Tk)', 'Total Price (Tk)'
            ]);

            let totalPkt = 0;
            (saleData || []).forEach(sale => {
                const pkt = parseInt(sale.itemPacket) || 0;
                totalPkt += pkt;
                rows.push([
                    formatDate(sale.date),
                    sale.lcNo ? (sale.lcNo.length > 4 ? sale.lcNo.slice(-4) : sale.lcNo) : '-',
                    sale.invoiceNo || '-',
                    sale.companyName || '-',
                    sale.itemBrand || '-',
                    pkt,
                    Math.round(parseFloat(sale.itemQty || 0)),
                    parseFloat(sale.itemPrice || 0),
                    parseFloat(sale.itemTotal || 0)
                ]);
            });

            rows.push([
                'TOTAL SALE', '', '', '', '', totalPkt, totalSaleQty, '-', totalSaleVal
            ]);

            colWidths = [
                { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 24 }, { wch: 18 },
                { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 18 }
            ];
        }

        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = colWidths;

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, `${tabUpper} History`);

        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const blob = new Blob([wbout], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const fileName = `${safeProduct}_${tabUpper}_History_${new Date().toISOString().split('T')[0]}.xlsx`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('Error exporting Product History Excel report:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

export const generatePattyCashReportExcel = (records = [], filters = {}, summary = {}, reportMode = 'details') => {
    try {
        const isShort = reportMode === 'short';
        const rows = [];

        // 1. Company Header
        rows.push(['ANI ENTERPRISE']);
        rows.push(['Head Office: Dhaka, Bangladesh | Email: anienterprise051@gmail.com']);
        rows.push([isShort ? 'PETTY CASH SHORT REPORT' : 'PETTY CASH TRANSACTIONS REPORT']);
        rows.push([]);

        // 2. Metadata & Filters
        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        const start = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Date Range:',
            `${start} to ${end}`,
            '',
            '',
            'Printed On:',
            printDateStr
        ]);

        const openingBal = Number(summary?.openingBalance || 0);
        const totalIn = Number(summary?.totalIn || 0);
        const totalOut = Number(summary?.totalOut || 0);
        const closingBal = summary?.closingBalance !== undefined ? Number(summary.closingBalance) : (openingBal + totalIn - totalOut);

        rows.push([
            'Opening Balance:',
            openingBal,
            'Total Cash In:',
            totalIn,
            'Total Cash Out:',
            totalOut,
            'Closing Balance:',
            closingBal
        ]);
        rows.push([]);

        if (isShort) {
            const sortAsc = (list) => [...list].sort((a, b) => {
                const dateA = (a.date || '').split('T')[0];
                const dateB = (b.date || '').split('T')[0];
                if (dateA !== dateB) return dateA.localeCompare(dateB);
                const timeA = new Date(a.createdAt || 0).getTime();
                const timeB = new Date(b.createdAt || 0).getTime();
                if (timeA !== timeB && timeA && timeB) return timeA - timeB;
                return String(a._id || '').localeCompare(String(b._id || ''));
            });

            const inflowList = sortAsc(records.filter(r => r.type === 'inflow'));
            const expenseList = sortAsc(records.filter(r => r.type === 'expense'));
            const transferList = sortAsc(records.filter(r => r.type === 'transfer'));

            const sumIn = inflowList.reduce((s, r) => s + (Number(r.amount) || 0), 0);
            const sumOut = expenseList.reduce((s, r) => s + (Number(r.amount) || 0), 0);
            const sumTransfer = transferList.reduce((s, r) => s + (Number(r.amount) || 0), 0);

            const formatHead = (r) => {
                const party = String(r.partyName || '').trim();
                const cat = String(r.category || '').trim();
                const part = String(r.particulars || '').trim();
                return party || cat || part || '-';
            };

            const MERGE_MODULES = new Set(['paymentCollection', 'payToCustomer', 'insurancePayment']);
            const mergeShortRows = (list) => {
                const result = [];
                const mergeMap = new Map();
                list.forEach(r => {
                    const src = String(r.sourceModule || 'Patty Cash').trim();
                    const head = formatHead(r);
                    const amt = Number(r.amount) || 0;
                    const shouldMerge = MERGE_MODULES.has(r.moduleKey) ||
                        ['payment collection', 'pay to customer', 'insurance payment'].includes(src.toLowerCase());
                    if (shouldMerge) {
                        const key = `${src.toLowerCase()}||${head.toLowerCase()}`;
                        if (mergeMap.has(key)) {
                            mergeMap.get(key).amount += amt;
                        } else {
                            const row = { source: src, head, amount: amt };
                            mergeMap.set(key, row);
                            result.push(row);
                        }
                    } else {
                        result.push({ source: src, head, amount: amt });
                    }
                });
                return result;
            };

            const mergedDeposits = mergeShortRows(inflowList);
            const mergedExpenses = mergeShortRows(expenseList);

            // Section 1: Deposits / Cash In first (Banner -> Header -> Rows)
            rows.push(['DEPOSITS / CASH IN']);
            rows.push(['SL', 'Source', 'Head', 'Cash In (Tk)']);
            mergedDeposits.forEach((r, idx) => {
                rows.push([idx + 1, r.source, r.head, r.amount]);
            });
            rows.push(['', '', 'TOTAL DEPOSITS / CASH IN', sumIn]);
            rows.push([]);

            // Section 2: Expenses / Cash Out second (Banner -> Header -> Rows)
            rows.push(['EXPENSES / CASH OUT']);
            rows.push(['SL', 'Source', 'Head', 'Cash Out (Tk)']);
            mergedExpenses.forEach((r, idx) => {
                rows.push([idx + 1, r.source, r.head, r.amount]);
            });
            rows.push(['', '', 'TOTAL EXPENSES / CASH OUT', sumOut]);

            if (transferList.length > 0) {
                rows.push([]);
                rows.push(['FUND TRANSFERS (INTERNAL BANK-TO-BANK)']);
                rows.push(['SL', 'Source', 'Head', 'Transfer (Tk)']);
                transferList.forEach((r, idx) => {
                    rows.push([idx + 1, String(r.sourceModule || 'Fund Transfer').trim(), formatHead(r), Number(r.amount) || 0]);
                });
                rows.push(['', '', 'TOTAL FUND TRANSFERS (EXCLUDED FROM NET BALANCE)', sumTransfer]);
            }

            rows.push([]);
            rows.push(['', '', 'CLOSING BALANCE (OPENING + CASH IN - CASH OUT)', openingBal + sumIn - sumOut]);

            const wb = XLSX.utils.book_new();
            const ws = XLSX.utils.aoa_to_sheet(rows);
            ws['!cols'] = [
                { wch: 8 },
                { wch: 24 },
                { wch: 45 },
                { wch: 20 }
            ];
            XLSX.utils.book_append_sheet(wb, ws, 'Patty Cash Short Report');
            XLSX.writeFile(wb, `Patty_Cash_Short_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
            return;
        }

        // 3. Table Header
        rows.push([
            'SL',
            'Date',
            'Voucher No',
            'Type',
            'Category',
            'Paid To / Source',
            'Payment Method',
            'Bank',
            'Branch',
            'Account No',
            'Ref / Bill No',
            'Particulars',
            'Remarks',
            'Cash In (BDT)',
            'Cash Out (BDT)',
            'Balance (BDT)',
            'Entry By'
        ]);

        const sortedRecords = records.filter(r => r.type !== 'opening').sort((a, b) => {
            const dateA = (a.date || '').split('T')[0];
            const dateB = (b.date || '').split('T')[0];
            if (dateA !== dateB) {
                return dateA.localeCompare(dateB);
            }
            const timeA = new Date(a.createdAt || 0).getTime();
            const timeB = new Date(b.createdAt || 0).getTime();
            if (timeA !== timeB && timeA && timeB) {
                return timeA - timeB;
            }
            return String(a._id || '').localeCompare(String(b._id || ''));
        });

        let running = openingBal;
        const balMap = new Map();
        sortedRecords.forEach(r => {
            const amt = Number(r.amount) || 0;
            if (r.type === 'inflow') running += amt;
            else if (r.type === 'expense') running -= amt;
            balMap.set(r._id, running);
        });

        sortedRecords.forEach((r, idx) => {
            const amt = Number(r.amount) || 0;
            const bal = balMap.get(r._id) ?? 0;
            const typeLabel = r.type === 'inflow' ? 'Cash In' : r.type === 'transfer' ? 'Transfer' : 'Expense';
            rows.push([
                idx + 1,
                r.date ? formatDate(r.date) : '',
                r.voucherNo || '',
                typeLabel,
                r.sourceModule ? `${r.category || ''} (${r.sourceModule})` : (r.category || ''),
                r.partyName || '',
                r.paymentMode || '',
                r.bankName || '',
                r.branch || '',
                r.accountNo || '',
                r.refNo || '',
                r.particulars || '',
                r.remarks || '',
                r.type === 'inflow' ? amt : 0,
                r.type === 'expense' ? amt : 0,
                bal,
                r.entryBy || 'Admin'
            ]);
        });

        // Totals
        rows.push([]);
        rows.push([
            'TOTAL',
            '', '', '', '', '', '', '', '', '', '', '', '',
            totalIn,
            totalOut,
            closingBal,
            ''
        ]);

        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(rows);

        // Column widths
        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 12 }, // Date
            { wch: 18 }, // Voucher
            { wch: 12 }, // Type
            { wch: 25 }, // Category
            { wch: 20 }, // Party
            { wch: 14 }, // Method
            { wch: 20 }, // Bank
            { wch: 16 }, // Branch
            { wch: 18 }, // Account No
            { wch: 15 }, // Ref
            { wch: 30 }, // Particulars
            { wch: 20 }, // Remarks
            { wch: 15 }, // In
            { wch: 15 }, // Out
            { wch: 15 }, // Bal
            { wch: 14 }  // Entry By
        ];

        XLSX.utils.book_append_sheet(wb, ws, 'Patty Cash Report');
        XLSX.writeFile(wb, `Patty_Cash_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
    } catch (err) {
        console.error('Error generating Patty Cash Excel report:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the Bank Statement.
 * Includes company header, bank & account metadata, financial summary,
 * and the complete chronological transaction ledger with running balance.
 * 
 * @param {Array} statementData - List of transactions with runningBalance
 * @param {Object} meta - Account metadata (bankName, branch, accountNo, dates, openingBalance, closingBalance, etc.)
 */
export const generateBankStatementExcel = (statementData = [], meta = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['BANK ACCOUNT STATEMENT']);
        rows.push([]);

        // 2. Account & Report Metadata
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const periodStr = meta.dateRangeStr || (
            meta.startDate || meta.endDate
                ? `${meta.startDate ? formatDate(meta.startDate) : 'Start'} to ${meta.endDate ? formatDate(meta.endDate) : 'Present'}`
                : 'All Records'
        );

        rows.push(['Bank Name:', meta.bankName || 'All Banks / Consolidated', '', 'Statement Period:', periodStr]);
        rows.push(['Branch:', meta.branch || 'All Branches', '', 'Currency:', 'BDT (Taka)']);
        rows.push(['Account No:', meta.accountNo ? `${meta.accountNo}${meta.accountName ? ` (${meta.accountName})` : ''}` : 'All Accounts', '', 'Generated Date:', dateStr]);
        rows.push([]);

        // 3. Financial Summary Block
        rows.push(['FINANCIAL SUMMARY']);
        rows.push(['Opening Balance (TK):', Number(meta.openingBalance) || 0]);
        rows.push(['Total Deposits / Credits (TK):', Number(meta.totalDeposits) || 0]);
        rows.push(['Total Withdrawals / Debits (TK):', Number(meta.totalWithdrawals) || 0]);
        rows.push(['Net Movement (TK):', (Number(meta.totalDeposits) || 0) - (Number(meta.totalWithdrawals) || 0)]);
        rows.push(['Closing Balance (TK):', Number(meta.closingBalance) || 0]);
        rows.push([]);

        // 4. Ledger Table Header
        const headers = [
            'SL',
            'Date',
            'Source Module',
            'Transaction Type',
            'Method / Mode',
            'Bank Name',
            'Branch',
            'Account No',
            'Ref / Slip #',
            'Particulars / Beneficiary',
            'Deposit / Credit (+)',
            'Withdrawal / Debit (-)',
            'Running Balance (TK)',
            'Remarks / Notes'
        ];
        rows.push(headers);

        // 5. Baseline Opening Balance Row
        rows.push([
            '-',
            meta.startDate ? formatDate(meta.startDate) : '-',
            'Opening Balance',
            'Opening Balance',
            '-',
            meta.bankName || '-',
            meta.branch || '-',
            meta.accountNo || '-',
            '-',
            'OPENING BALANCE FORWARD',
            0,
            0,
            Number(meta.openingBalance) || 0,
            'Initial / Previous Balance'
        ]);

        // 6. Transaction Rows
        statementData.forEach((tx, idx) => {
            const isDeposit = tx.type === 'deposit';
            const depAmt = isDeposit ? (Number(tx.amount) || 0) : 0;
            const withAmt = !isDeposit ? (Number(tx.amount) || 0) : 0;

            rows.push([
                idx + 1,
                formatDate(tx.date),
                tx.sourceModule || (isDeposit ? 'Bank Deposit' : 'Bank Withdrawal'),
                isDeposit ? 'Deposit' : 'Withdrawal',
                tx.typeName || (isDeposit ? 'Deposit' : 'Withdrawal'),
                tx.bankName || '-',
                tx.branch || '-',
                tx.accountNo || '-',
                tx.referenceNo || '-',
                tx.partyOrPerson || '-',
                depAmt,
                withAmt,
                Number(tx.runningBalance) || 0,
                tx.remarks || '-'
            ]);
        });

        // 7. Grand Total Row
        rows.push([
            'TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            'CLOSING TOTALS',
            Number(meta.totalDeposits) || 0,
            Number(meta.totalWithdrawals) || 0,
            Number(meta.closingBalance) || 0,
            ''
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);

        // Column widths
        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 13 }, // Date
            { wch: 20 }, // Source Module
            { wch: 16 }, // Type
            { wch: 20 }, // Method
            { wch: 22 }, // Bank
            { wch: 18 }, // Branch
            { wch: 18 }, // Account No
            { wch: 16 }, // Ref No
            { wch: 28 }, // Particulars
            { wch: 20 }, // Deposit
            { wch: 20 }, // Withdrawal
            { wch: 22 }, // Running Balance
            { wch: 25 }  // Remarks
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Bank Statement');
        const fileName = `Bank_Statement_${(meta.bankName || 'Consolidated').replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating Bank Statement Excel:', err);
        alert(`Failed to generate Excel statement: ${err.message}`);
    }
};

export const generatePurchaseReportExcel = (purchases = [], filters = {}, dateStr = '', purchaseReceivesList = []) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['PURCHASE REPORT']);
        rows.push([]);

        // 2. Metadata & Active Filters
        const printDate = dateStr || formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Total Records:',
            purchases.length,
            '',
            'Date Range:',
            filters?.startDate || filters?.endDate ? `${startStr} to ${endStr}` : 'All Dates',
            '',
            'Printed On:',
            printDate
        ]);

        const filterBadges = [];
        if (filters?.warehouse && filters.warehouse !== 'All') filterBadges.push(`Warehouse: ${filters.warehouse}`);
        if (filters?.companyName) filterBadges.push(`Supplier: ${filters.companyName}`);
        if (filters?.productName) filterBadges.push(`Product: ${filters.productName}`);
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]); // Blank separator

        // 3. Table Headers
        const headers = [
            'SL',
            'Date',
            'Purchase No',
            'Supplier / Company',
            'Warehouse',
            'Product',
            'Brand',
            'Qty (KG)',
            'Remain Qty (KG)',
            'Price (৳)',
            'Total Amount (৳)'
        ];
        rows.push(headers);

        let grandTotalQty = 0;
        let grandTotalRemainQty = 0;
        let grandTotalAmount = 0;

        const sorted = [...purchases].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

        sorted.forEach((p, idx) => {
            const items = p.items || [];
            let pQty = 0;
            const prodList = [];
            const brandList = [];
            const rateLines = [];

            items.forEach(item => {
                const pName = item.productName || item.product || '';
                if (pName && !prodList.includes(pName)) {
                    prodList.push(pName);
                }
                const bEntries = (item.brandEntries && item.brandEntries.length > 0)
                    ? item.brandEntries
                    : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || 0 }];

                bEntries.forEach(be => {
                    const q = parseFloat(be.qty) || 0;
                    pQty += q;
                    if (be.brand && !brandList.includes(be.brand)) {
                        brandList.push(be.brand);
                    }
                    if (be.rate) {
                        const rFormatted = (parseFloat(be.rate) || 0).toLocaleString('en-IN');
                        if (!rateLines.includes(rFormatted)) {
                            rateLines.push(rFormatted);
                        }
                    }
                });
            });

            const rem = calculatePurchaseRemainingQty(p, purchaseReceivesList).remainingQty;
            const tot = parseFloat(p.totalAmount) || 0;

            grandTotalQty += pQty;
            grandTotalRemainQty += rem;
            grandTotalAmount += tot;

            rows.push([
                idx + 1,
                p.date ? formatDate(p.date) : '-',
                p.purchaseNo || '—',
                p.companyName || p.supplierName || '—',
                p.warehouse || 'HILI',
                prodList.join(', ') || '—',
                brandList.join(', ') || '—',
                pQty,
                rem,
                rateLines.join('; ') || '—',
                tot
            ]);
        });

        // 4. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            grandTotalQty,
            grandTotalRemainQty,
            '',
            grandTotalAmount
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 16 }, // Purchase No
            { wch: 28 }, // Supplier / Company
            { wch: 15 }, // Warehouse
            { wch: 25 }, // Product
            { wch: 20 }, // Brand
            { wch: 15 }, // Qty
            { wch: 16 }, // Remain Qty
            { wch: 15 }, // Price
            { wch: 20 }  // Total Amount
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Purchase Report');
        const fileName = `Purchase_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating Purchase Report Excel:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

export const generatePurchaseReceiveReportExcel = (purchaseReceives = [], filters = {}, dateStr = '') => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['PURCHASE RECEIVE REPORT']);
        rows.push([]);

        // 2. Metadata & Active Filters
        const printDate = dateStr || formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';

        rows.push([
            'Total Records:',
            purchaseReceives.length,
            '',
            'Date Range:',
            filters?.startDate || filters?.endDate ? `${startStr} to ${endStr}` : 'All Dates',
            '',
            'Printed On:',
            printDate
        ]);

        const filterBadges = [];
        if (filters?.warehouse && filters.warehouse !== 'All' && filters.warehouse !== 'All Warehouses') filterBadges.push(`Warehouse: ${filters.warehouse}`);
        if (filters?.companyName) filterBadges.push(`Supplier: ${filters.companyName}`);
        if (filters?.productName) filterBadges.push(`Product: ${filters.productName}`);
        if (filters?.brand) filterBadges.push(`Brand: ${filters.brand}`);

        if (filterBadges.length > 0) {
            rows.push(['Filters Applied:', filterBadges.join('  |  ')]);
        }
        rows.push([]); // Blank separator

        // 3. Table Headers
        const headers = [
            'SL',
            'Date',
            'Receipt No',
            'Supplier / Company',
            'Warehouse',
            'Product',
            'Brand',
            'Arrival Qty (KG)',
            'SWP Qty (KG)',
            'InHouse Qty (KG)',
            'Price (৳)',
            'Total Amount (৳)'
        ];
        rows.push(headers);

        let grandTotalArrivalQty = 0;
        let grandTotalSwpQty = 0;
        let grandTotalInHouseQty = 0;
        let grandTotalAmount = 0;

        const sorted = [...purchaseReceives].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

        sorted.forEach((p, idx) => {
            const items = p.items || [];
            let pArrivalQty = 0;
            let pSwpQty = 0;
            let pInHouseQty = 0;
            const prodList = [];
            const brandList = [];
            const rateLines = [];

            items.forEach(item => {
                const pName = item.productName || item.product || '';
                if (pName && !prodList.includes(pName)) {
                    prodList.push(pName);
                }
                const bEntries = (item.brandEntries && item.brandEntries.length > 0)
                    ? item.brandEntries
                    : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || 0, sweepedQuantity: item.sweepedQuantity || item.swpQty || 0, inHouseQuantity: item.inHouseQuantity }];

                bEntries.forEach(be => {
                    const arrQty = parseFloat(be.qty) || 0;
                    const swpQty = parseFloat(be.sweepedQuantity || be.swpQty) || 0;
                    const ihQty = be.inHouseQuantity !== undefined && be.inHouseQuantity !== '' ? parseFloat(be.inHouseQuantity) : Math.max(0, arrQty - swpQty);

                    pArrivalQty += arrQty;
                    pSwpQty += swpQty;
                    pInHouseQty += ihQty;

                    if (be.brand && !brandList.includes(be.brand)) {
                        brandList.push(be.brand);
                    }
                    if (be.rate) {
                        const rFormatted = (parseFloat(be.rate) || 0).toFixed(2);
                        if (!rateLines.includes(rFormatted)) {
                            rateLines.push(rFormatted);
                        }
                    }
                });
            });

            let calculatedTotal = 0;
            items.forEach(item => {
                const bEntries = (item.brandEntries && item.brandEntries.length > 0)
                    ? item.brandEntries
                    : [{ brand: item.brand || '', qty: item.qty || 0, rate: item.rate || 0, sweepedQuantity: item.sweepedQuantity || item.swpQty || 0, inHouseQuantity: item.inHouseQuantity, total: item.total }];
                bEntries.forEach(be => {
                    const arrQty = parseFloat(be.qty) || 0;
                    const swpQty = parseFloat(be.sweepedQuantity || be.swpQty) || 0;
                    const ihQty = be.inHouseQuantity !== undefined && be.inHouseQuantity !== '' ? parseFloat(be.inHouseQuantity) : Math.max(0, arrQty - swpQty);
                    const rate = parseFloat(be.rate) || 0;
                    calculatedTotal += (be.total !== undefined ? parseFloat(be.total) : (ihQty * rate));
                });
            });

            const tot = (p.totalAmount !== undefined && p.totalAmount !== null && parseFloat(p.totalAmount) > 0)
                ? parseFloat(p.totalAmount)
                : calculatedTotal;

            grandTotalArrivalQty += pArrivalQty;
            grandTotalSwpQty += pSwpQty;
            grandTotalInHouseQty += pInHouseQty;
            grandTotalAmount += tot;

            rows.push([
                idx + 1,
                p.date ? formatDate(p.date) : '—',
                p.purchaseReceiveNo || p.purchaseNo || '—',
                p.companyName || p.supplierName || '—',
                p.warehouse || 'HILI',
                prodList.length > 0 ? prodList.join(', ') : '—',
                brandList.length > 0 ? brandList.join(', ') : '—',
                pArrivalQty,
                pSwpQty,
                pInHouseQty,
                rateLines.length > 0 ? rateLines.join(', ') : '—',
                tot
            ]);
        });

        // 4. Grand Total Row
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            grandTotalArrivalQty,
            grandTotalSwpQty,
            grandTotalInHouseQty,
            '',
            grandTotalAmount
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);

        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 18 }, // Receipt No
            { wch: 28 }, // Supplier / Company
            { wch: 15 }, // Warehouse
            { wch: 25 }, // Product
            { wch: 20 }, // Brand
            { wch: 16 }, // Arrival Qty
            { wch: 15 }, // SWP Qty
            { wch: 16 }, // InHouse Qty
            { wch: 15 }, // Price
            { wch: 20 }  // Total Amount
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Purchase Receive Report');
        const fileName = `Purchase_Receive_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating Purchase Receive Report Excel:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

/**
 * Generates an Excel report for Bank to Bank Fund Transfers.
 * @param {Array} transfers - List of fund transfer records
 * @param {Object} meta - Optional filter/search metadata
 */
export const generateFundTransferExcel = (transfers = [], meta = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['BANK-TO-BANK FUND TRANSFER REPORT']);
        rows.push([]);

        // 2. Metadata / Filters
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = meta?.startDate ? formatDate(meta.startDate) : 'Start';
        const endStr = meta?.endDate ? formatDate(meta.endDate) : 'Present';
        const periodStr = meta?.startDate || meta?.endDate ? `${startStr} to ${endStr}` : 'All Records';

        rows.push(['Date Range:', periodStr, '', '', 'Generated Date:', dateStr]);
        rows.push([
            'Source Bank:', meta?.fromBankName || 'All Source Banks',
            '',
            '',
            'Destination Bank:', meta?.toBankName || 'All Destination Banks'
        ]);
        rows.push([
            'Transfer Mode:', meta?.transferType || 'All Modes',
            '',
            '',
            'Currency:', 'BDT (Taka)'
        ]);
        rows.push([]);

        // 3. Summary
        const totalAmount = transfers.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
        rows.push(['SUMMARY']);
        rows.push(['Total Transfers Count:', transfers.length]);
        rows.push(['Total Transferred Amount (TK):', totalAmount]);
        rows.push([]);

        // 4. Headers
        const headers = [
            'SL',
            'Date',
            'Source Bank (From)',
            'Source Branch',
            'Source Account No',
            'Source Account Name',
            'Destination Bank (To)',
            'Destination Branch',
            'Destination Account No',
            'Destination Account Name',
            'Transfer Mode',
            'Ref / Cheque #',
            'Amount (TK)',
            'Transferred By',
            'Recorded By',
            'Remarks / Purpose'
        ];
        rows.push(headers);

        // 5. Data rows
        transfers.forEach((t, idx) => {
            rows.push([
                idx + 1,
                formatDate(t.date || t.transferDate || t.createdAt),
                t.fromBankName || '-',
                t.fromBranch || '-',
                t.fromAccountNo || '-',
                t.fromAccountName || '-',
                t.toBankName || '-',
                t.toBranch || '-',
                t.toAccountNo || '-',
                t.toAccountName || '-',
                t.transferType || 'Online Banking',
                t.referenceNo || '-',
                Number(t.amount) || 0,
                t.transferredBy || '-',
                t.entryByName || t.entryBy || 'Administrator',
                t.remarks || t.note || '-'
            ]);
        });

        // 6. Total Row
        rows.push([]);
        rows.push([
            'TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totalAmount,
            '',
            '',
            ''
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 13 }, // Date
            { wch: 24 }, // From Bank
            { wch: 18 }, // From Branch
            { wch: 22 }, // From Account No
            { wch: 22 }, // From Account Name
            { wch: 24 }, // To Bank
            { wch: 18 }, // To Branch
            { wch: 22 }, // To Account No
            { wch: 22 }, // To Account Name
            { wch: 16 }, // Mode
            { wch: 18 }, // Ref #
            { wch: 18 }, // Amount
            { wch: 20 }, // Transferred By
            { wch: 18 }, // Recorded By
            { wch: 25 }  // Remarks
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Fund Transfers');
        const fileName = `Fund_Transfer_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating Fund Transfer Report Excel:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

/**
 * Generates and downloads an Excel spreadsheet (.xlsx) for the All Bank Accounts Balance Summary.
 * Includes company header, metadata, financial summary, and the table with all accounts:
 * Bank Name, Branch, Account Name, Account No, Opening Balance, Total Deposits, Total Withdrawals, Closing Balance, Remarks.
 * 
 * @param {Array} accountsData - List of account objects
 * @param {Object} meta - Report metadata
 */
export const generateAllBankAccountsSummaryExcel = (accountsData = [], meta = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['ALL BANK ACCOUNTS BALANCE REPORT']);
        rows.push([]);

        // 2. Metadata / Filters
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = meta?.startDate ? formatDate(meta.startDate) : 'Start';
        const endStr = meta?.endDate ? formatDate(meta.endDate) : 'Present';
        const periodStr = meta?.startDate || meta?.endDate ? `${startStr} to ${endStr}` : 'All Records (Consolidated)';

        rows.push(['Statement Period:', periodStr, '', 'Generated Date:', dateStr]);
        rows.push(['Total Accounts:', `${accountsData.length} Accounts`, '', 'Currency:', 'BDT (Taka)']);
        rows.push(['Scope:', 'All Bank Accounts / Multi-Branch', '', 'Report Format:', 'Account-wise Balance Summary']);
        rows.push([]);

        // 3. Financial Summary Block
        const totalOpening = Number(meta.totalOpeningBalance) || 0;
        const totalDeposits = Number(meta.totalDeposits) || 0;
        const totalWithdrawals = Number(meta.totalWithdrawals) || 0;
        const netMovement = Number(meta.netMovement) || 0;
        const totalClosing = Number(meta.totalClosingBalance) || 0;

        rows.push(['FINANCIAL SUMMARY']);
        rows.push(['Total Opening Balance (TK):', totalOpening]);
        rows.push(['Total Deposits / Inflows (+) (TK):', totalDeposits]);
        rows.push(['Total Withdrawals / Outflows (-) (TK):', totalWithdrawals]);
        rows.push(['Total Closing / Net Position (TK):', totalClosing]);
        rows.push([]);

        // 4. Headers
        const headers = [
            'SL',
            'Bank Name',
            'Branch',
            'Account Title',
            'Account Number',
            'Opening Balance (TK)',
            'Total Deposit (+) (TK)',
            'Total Withdraw (-) (TK)',
            'Closing Balance (TK)',
            'Remarks'
        ];
        rows.push(headers);

        // 5. Data rows
        accountsData.forEach((acc, idx) => {
            const cleanBankName = String(acc.bankName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanBranch = String(acc.branch || 'Main Branch').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountName = String(acc.accountName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountNo = String(acc.accountNo || 'N/A').replace(/[\r\n]+/g, ' ').trim();
            rows.push([
                idx + 1,
                cleanBankName,
                cleanBranch,
                cleanAccountName,
                cleanAccountNo,
                Number(acc.openingBalance) || 0,
                Number(acc.totalDeposits) || 0,
                Number(acc.totalWithdrawals) || 0,
                Number(acc.netBalance) || 0,
                ''
            ]);
        });

        // 6. Total Row
        rows.push([]);
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            totalOpening,
            totalDeposits,
            totalWithdrawals,
            totalClosing,
            ''
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 26 }, // Bank Name
            { wch: 16 }, // Branch (reduced)
            { wch: 26 }, // Account Title
            { wch: 22 }, // Account No
            { wch: 20 }, // Opening Balance
            { wch: 22 }, // Total Deposit (+)
            { wch: 22 }, // Total Withdraw (-)
            { wch: 22 }, // Closing Balance
            { wch: 30 }  // Remarks (increased)
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'All Bank Accounts');
        const fileName = `All_Bank_Accounts_Balance_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating All Bank Accounts Summary Excel:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

/**
 * Generates an Excel report for Bank Deposits.
 * Includes Company header, metadata, summary block, full transaction register, and grand totals.
 * 
 * @param {Array} deposits - List of deposit objects
 * @param {Object} meta - Active filters and metadata
 */
export const generateBankDepositReportExcel = (deposits = [], meta = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['BANK DEPOSIT REPORT']);
        rows.push([]);

        // 2. Metadata / Filters
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = meta?.startDate ? formatDate(meta.startDate) : 'Start';
        const endStr = meta?.endDate ? formatDate(meta.endDate) : 'Present';
        const periodStr = meta?.startDate || meta?.endDate ? `${startStr} to ${endStr}` : 'All Records (Consolidated)';

        let scopeStr = 'All Receiving Banks';
        if (meta?.bankName) {
            scopeStr = meta.bankName;
            if (meta.branch) scopeStr += ` (${meta.branch})`;
            if (meta.accountNo) scopeStr += ` - ${meta.accountNo}`;
        }

        rows.push(['Statement Period:', periodStr, '', 'Generated Date:', dateStr]);
        rows.push(['Total Entries:', `${deposits.length} Records`, '', 'Currency:', 'BDT (Taka)']);
        rows.push(['Scope / Bank:', scopeStr, '', 'Deposit Type:', meta?.depositType || 'All Types']);
        rows.push([]);

        // 3. Financial Summary Block
        const totalAmount = deposits.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
        const todayStr = new Date().toISOString().split('T')[0];
        const todayAmount = meta?.todayAmount !== undefined
            ? Number(meta.todayAmount) || 0
            : deposits.filter(d => (d.date ? String(d.date).split('T')[0] : '') === todayStr).reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const activeBanksCount = meta?.activeBanks !== undefined
            ? meta.activeBanks
            : new Set(deposits.map(d => d.bankName).filter(Boolean)).size;

        rows.push(['FINANCIAL SUMMARY']);
        rows.push(['Total Deposits (TK):', totalAmount]);
        rows.push(['Total Deposit Entries:', deposits.length]);
        rows.push(["Today's Deposit (TK):", todayAmount]);
        rows.push(['Active Receiving Banks:', activeBanksCount]);
        rows.push([]);

        // 4. Headers
        const headers = [
            'SL',
            'Date',
            'Bank Name',
            'Branch',
            'Account No',
            'Account Name',
            'Deposit Type',
            'Slip / Ref #',
            'Deposited By',
            'Amount (TK)',
            'Remarks'
        ];
        rows.push(headers);

        // 5. Data rows
        deposits.forEach((item, idx) => {
            const cleanBank = String(item.bankName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanBranch = String(item.branch ? (item.branch.toLowerCase().includes('branch') ? item.branch : `${item.branch} Branch`) : '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountNo = String(item.accountNo || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountName = String(item.accountName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanType = String(item.depositType || 'Deposit').replace(/[\r\n]+/g, ' ').trim();
            const cleanRef = String(item.referenceNo || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanDepositor = String(item.depositedBy || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanRemarks = item.remarks || item.note ? String(item.remarks || item.note).replace(/[\r\n]+/g, ' ').trim() : '';

            rows.push([
                idx + 1,
                formatDate(item.date),
                cleanBank,
                cleanBranch,
                cleanAccountNo,
                cleanAccountName,
                cleanType,
                cleanRef,
                cleanDepositor,
                Number(item.amount) || 0,
                cleanRemarks
            ]);
        });

        // 6. Total Row
        rows.push([]);
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totalAmount,
            ''
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 28 }, // Bank Name
            { wch: 22 }, // Branch
            { wch: 22 }, // Account No
            { wch: 28 }, // Account Name
            { wch: 18 }, // Deposit Type
            { wch: 18 }, // Slip / Ref #
            { wch: 22 }, // Deposited By
            { wch: 20 }, // Amount (TK)
            { wch: 30 }  // Remarks
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Deposits');
        const fileName = `Bank_Deposit_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating Bank Deposit Report Excel:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};

/**
 * Generates an Excel report for Bank Withdrawals.
 * Includes Company header, metadata, summary block, full transaction register, and grand totals.
 * 
 * @param {Array} withdrawals - List of withdrawal objects
 * @param {Object} meta - Active filters and metadata
 */
export const generateBankWithdrawalReportExcel = (withdrawals = [], meta = {}) => {
    try {
        const rows = [];

        // 1. Company Header
        rows.push(['M/S ANI ENTERPRISE']);
        rows.push(['766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh | Tel: +8802588813057 | Email: anienterprise051@gmail.com']);
        rows.push(['BANK WITHDRAWAL REPORT']);
        rows.push([]);

        // 2. Metadata / Filters
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = meta?.startDate ? formatDate(meta.startDate) : 'Start';
        const endStr = meta?.endDate ? formatDate(meta.endDate) : 'Present';
        const periodStr = meta?.startDate || meta?.endDate ? `${startStr} to ${endStr}` : 'All Records (Consolidated)';

        let scopeStr = 'All Active Banks';
        if (meta?.bankName) {
            scopeStr = meta.bankName;
            if (meta.branch) scopeStr += ` (${meta.branch})`;
            if (meta.accountNo) scopeStr += ` - ${meta.accountNo}`;
        }

        rows.push(['Statement Period:', periodStr, '', 'Generated Date:', dateStr]);
        rows.push(['Total Entries:', `${withdrawals.length} Records`, '', 'Currency:', 'BDT (Taka)']);
        rows.push(['Scope / Bank:', scopeStr, '', 'Withdrawal Type:', meta?.withdrawalType || 'All Types']);
        rows.push([]);

        // 3. Financial Summary Block
        const totalAmount = withdrawals.reduce((sum, w) => sum + (Number(w.amount) || 0), 0);
        const todayStr = new Date().toISOString().split('T')[0];
        const todayAmount = meta?.todayAmount !== undefined
            ? Number(meta.todayAmount) || 0
            : withdrawals.filter(w => (w.date ? String(w.date).split('T')[0] : '') === todayStr).reduce((s, w) => s + (Number(w.amount) || 0), 0);
        const activeBanksCount = meta?.activeBanks !== undefined
            ? meta.activeBanks
            : new Set(withdrawals.map(w => w.bankName).filter(Boolean)).size;

        rows.push(['FINANCIAL SUMMARY']);
        rows.push(['Total Withdrawals (TK):', totalAmount]);
        rows.push(['Total Withdrawal Entries:', withdrawals.length]);
        rows.push(["Today's Withdrawal (TK):", todayAmount]);
        rows.push(['Active Banks with Withdrawals:', activeBanksCount]);
        rows.push([]);

        // 4. Headers
        const headers = [
            'SL',
            'Date',
            'Bank Name',
            'Branch',
            'Account No',
            'Account Name',
            'Type',
            'Cheque / Ref #',
            'Withdrawn By',
            'Amount (TK)',
            'Remarks'
        ];
        rows.push(headers);

        // 5. Data rows
        withdrawals.forEach((item, idx) => {
            const cleanBank = String(item.bankName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanBranch = String(item.branch ? (item.branch.toLowerCase().includes('branch') ? item.branch : `${item.branch} Branch`) : '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountNo = String(item.accountNo || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountName = String(item.accountName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanType = String(item.withdrawalType || 'Withdrawal').replace(/[\r\n]+/g, ' ').trim();
            const cleanRef = String(item.referenceNo || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanRecipient = String(item.withdrawnBy || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanRemarks = item.remarks || item.note ? String(item.remarks || item.note).replace(/[\r\n]+/g, ' ').trim() : '';

            rows.push([
                idx + 1,
                formatDate(item.date),
                cleanBank,
                cleanBranch,
                cleanAccountNo,
                cleanAccountName,
                cleanType,
                cleanRef,
                cleanRecipient,
                Number(item.amount) || 0,
                cleanRemarks
            ]);
        });

        // 6. Total Row
        rows.push([]);
        rows.push([
            'GRAND TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            totalAmount,
            ''
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [
            { wch: 6 },  // SL
            { wch: 14 }, // Date
            { wch: 28 }, // Bank Name
            { wch: 22 }, // Branch
            { wch: 22 }, // Account No
            { wch: 28 }, // Account Name
            { wch: 18 }, // Type
            { wch: 18 }, // Cheque / Ref #
            { wch: 22 }, // Withdrawn By
            { wch: 20 }, // Amount (TK)
            { wch: 30 }  // Remarks
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Withdrawals');
        const fileName = `Bank_Withdrawal_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Error generating Bank Withdrawal Report Excel:', err);
        alert(`Failed to generate Excel report: ${err.message}`);
    }
};













