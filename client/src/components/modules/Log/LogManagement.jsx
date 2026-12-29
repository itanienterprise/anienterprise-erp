import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import axios from '../../../utils/api';
import { decryptData } from '../../../utils/encryption';
import {
    SearchIcon,
    RefreshIcon,
    DownloadIcon,
    TrashIcon,
    EyeIcon,
    ActivityLogIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    ChevronDownIcon,
    CalendarIcon,
    FunnelIcon,
    XIcon,
    CheckIcon,
    ShieldIcon,
    UserIcon,
    ClipboardIcon,
    FileTextIcon
} from '../../Icons';
import TableScrollNav from '../../shared/TableScrollNav';

const IGNORED_KEYS = new Set([
    '_id', '__v', 'id', 'password', 'confirmPassword', 'token', 'secret',
    'signature', 'createdAt', 'updatedAt', 'user', 'userId', 'createdBy',
    'updatedBy', 'payload', 'data', 'ciphertext', 'readbyusers', '_filledfields',
    'tag', 'view', 'targetid', 'targetname', 'targetroles', 'targetusers', 'isedited'
]);

const isEncryptedString = (val) => {
    if (typeof val !== 'string') return false;
    if (val.startsWith('U2FsdGVkX1')) return true;
    if (val.length > 50 && /^[A-Za-z0-9+/=]+$/.test(val) && !val.includes(' ')) return true;
    return false;
};

const FIELD_LABEL_MAP = {
    customerName: 'Customer Name',
    companyName: 'Company Name',
    productName: 'Product Name',
    employeeName: 'Employee Name',
    supplierName: 'Supplier Name',
    importerName: 'Importer Name',
    exporterName: 'Exporter Name',
    contactPerson: 'Contact Person',
    name: 'Name',
    phone: 'Phone',
    mobile: 'Mobile',
    email: 'Email',
    address: 'Address',
    location: 'Location',
    customerType: 'Customer Type',
    role: 'Role',
    designation: 'Designation',
    department: 'Department',
    salary: 'Salary',
    status: 'Status',
    rate: 'Rate',
    price: 'Price',
    unitPrice: 'Unit Price',
    totalPrice: 'Total Price',
    totalAmount: 'Total Amount',
    paidAmount: 'Paid Amount',
    dueAmount: 'Due Amount',
    balance: 'Balance',
    openingBalance: 'Opening Balance',
    quantity: 'Quantity',
    qty: 'Quantity',
    stock: 'Stock',
    warehouse: 'Warehouse',
    lcNo: 'LC No',
    lcNumber: 'LC No',
    piNo: 'PI No',
    piNumber: 'PI No',
    piNumbers: 'PI No',
    invoiceNo: 'Invoice No',
    invoiceNumber: 'Invoice No',
    orderNo: 'Order No',
    orderNumber: 'Order No',
    challanNo: 'Challan No',
    truckNo: 'Truck No',
    gatePassNo: 'Gate Pass No',
    importer: 'Importer',
    exporter: 'Exporter',
    supplier: 'Supplier',
    customer: 'Customer',
    bank: 'Bank',
    bankName: 'Bank Name',
    branch: 'Branch',
    accountNo: 'Account No',
    accountName: 'Account Name',
    accountType: 'Account Type',
    paymentMethod: 'Payment Method',
    paymentType: 'Payment Type',
    amount: 'Amount',
    remarks: 'Remarks',
    description: 'Description',
    note: 'Note',
    uom: 'UOM',
    category: 'Category',
    date: 'Date',
    title: 'Title',
    message: 'Message',
    approvedBy: 'Approved By',
    rejectedBy: 'Rejected By',
    closedBy: 'Closed By',
    productsList: 'Products',
    ipNumbers: 'IP Numbers',
    ipNumber: 'IP Number',
    referenceNo: 'Reference No',
    ipParty: 'IP Party / Importer',
    openingDate: 'Opening Date',
    closeDate: 'Expiry Date',
    remainingQuantity: 'Remaining Qty',
    isExtended: 'Extended',
    ipAttachmentName: 'Attachment',
    grandTotalQuantity: 'Total Quantity',
    grandTotal: 'Grand Total',
    piRevision: 'Revision',
    reviseNo: 'Revise No',
    reviseDate: 'Revise Date',
    revisions: 'Revisions',
    indCommissionRate: 'Indian Commission Rate',
    indCommissionUom: 'Indian Commission UOM',
    indCommissionTotal: 'Indian Commission Total',
    bdCommissionRate: 'BD Commission Rate',
    bdCommissionUom: 'BD Commission UOM',
    bdCommissionTotal: 'BD Commission Total',
    indCnFComm: 'Indian C&F Rate',
    indCnFCost: 'Indian C&F Total',
    indCnFUom: 'Indian C&F UOM',
    bdCnFComm: 'BD C&F Rate',
    bdCnFCost: 'BD C&F Total',
    bdCnFUom: 'BD C&F UOM'
};

const formatFieldLabel = (key) => {
    if (FIELD_LABEL_MAP[key]) return FIELD_LABEL_MAP[key];
    return key
        .replace(/([A-Z])/g, ' $1')
        .replace(/_/g, ' ')
        .replace(/^./, s => s.toUpperCase())
        .trim();
};

const formatFieldValue = (val) => {
    if (val === null || val === undefined) return '';
    if (isEncryptedString(val)) return '';
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    if (typeof val === 'number') return val.toLocaleString();
    if (typeof val === 'string') {
        if (/^[a-f0-9]{24}$/i.test(val)) return '';
        return val;
    }
    if (Array.isArray(val)) {
        if (val.length === 0) return '';
        if (typeof val[0] === 'object') {
            return `${val.length} item${val.length > 1 ? 's' : ''}`;
        }
        return val.join(', ');
    }
    if (typeof val === 'object') {
        const keys = Object.keys(val);
        if (keys.length === 0) return '';
        return JSON.stringify(val);
    }
    return String(val);
};

const getLogModule = (log) => {
    if (!log) return 'System';
    if (log.path?.includes('/notifications')) return 'Notification';
    if (log.path?.includes('/metadata')) return 'Settings / Metadata';
    
    let details = log.details || {};
    if (details.data && typeof details.data === 'object' && !Array.isArray(details.data)) {
        details = details.data;
    }

    if (
        details.isCnfCommissionUpdate === true ||
        Boolean(details.cnfName) ||
        log.module === 'C&F' ||
        (typeof log.description === 'string' && log.description.toLowerCase().includes('c&f commission'))
    ) {
        return 'C&F';
    }

    // Check if Border Sale
    const isBorder = (log.module === 'Border Sale') ||
        details.saleType === 'Border' ||
        details.isBorderSale === true ||
        (typeof details.invoiceNo === 'string' && details.invoiceNo.startsWith('BS')) ||
        (typeof log.description === 'string' && (log.description.includes('BS') || log.description.toLowerCase().includes('border sale')));
    
    if (isBorder) return 'Border Sale';

    // IP module normalization
    if (
        log.module === 'Ip' ||
        log.module === 'ip' ||
        log.module === 'IP' ||
        log.path?.includes('/ip-records') ||
        (typeof details.view === 'string' && details.view.includes('ip')) ||
        (typeof log.description === 'string' && /in ip\b/i.test(log.description))
    ) {
        return 'IP';
    }

    // LC Receive module normalization
    if (
        log.module === 'LC Receive' ||
        log.module === 'LC Entry' ||
        (typeof details.view === 'string' && (details.view.includes('lc-entry') || details.view.includes('lc-receive'))) ||
        (typeof log.description === 'string' && (/in lc receive\b/i.test(log.description) || /in lc entry\b/i.test(log.description)))
    ) {
        return 'LC Receive';
    }

    // Stock module preservation
    if (
        log.module === 'Stock' ||
        log.path?.includes('/api/stock') ||
        (typeof details.view === 'string' && details.view.includes('stock')) ||
        (typeof log.description === 'string' && /in stock\b/i.test(log.description))
    ) {
        return 'Stock';
    }

    return log.module || 'System';
};

const getLogAction = (log) => {
    if (!log) return 'UNKNOWN';
    let act = (log.action || '').toUpperCase().trim();
    if (act === 'CARD_OPEN') act = 'CARD OPEN';
    if (act === 'CARD_CLOSE') act = 'CARD CLOSE';

    let details = log.details || {};
    if (details.data && typeof details.data === 'object' && !Array.isArray(details.data)) {
        details = details.data;
    }

    // Explicit override for C&F commission edits
    if (
        details.isCnfCommissionUpdate === true ||
        (typeof log.description === 'string' && log.description.toLowerCase().includes('c&f commission'))
    ) {
        return 'UPDATE';
    }

    if (act === 'ACCEPT' || act === 'REJECT' || act === 'APPROVE' || act === 'CLOSE' || act === 'CARD OPEN' || act === 'CARD CLOSE') return act;
    const path = (log.path || '').toLowerCase();
    const desc = (log.description || '').toLowerCase();

    // Check Card Open / Close / Discard
    if (
        details.actionType === 'DISCARD_ENTRY' ||
        act === 'CARD CLOSE (NO SAVE)' ||
        details.wasCreated === false ||
        desc.includes('without creating') ||
        desc.includes('without save')
    ) {
        return 'CARD CLOSE (NO SAVE)';
    }
    if (
        details.actionType === 'OPEN_CREATE_FORM' ||
        desc.includes('opened new entry card')
    ) {
        return 'CARD OPEN';
    }
    if (
        details.actionType === 'CARD_OPEN' ||
        act === 'CARD OPEN' ||
        desc.includes('opened card') ||
        desc.includes('card open')
    ) {
        return 'CARD OPEN';
    }
    if (
        details.actionType === 'CARD_CLOSE' ||
        act === 'CARD CLOSE' ||
        desc.includes('closed card') ||
        desc.includes('card close')
    ) {
        return 'CARD CLOSE';
    }

    // Check revision delete
    if (
        act === 'DELETE_REVISION' ||
        details.isRevisionDelete === true ||
        details.actionType === 'DELETE_REVISION' ||
        desc.toLowerCase().includes('deleted revision')
    ) {
        return 'DELETE_REVISION';
    }

    // Check revision
    if (
        act === 'REVISE' ||
        act === 'REVISED' ||
        details.isRevision === true ||
        details.actionType === 'REVISE' ||
        details.actionType === 'UPDATE_REVISION' ||
        Boolean(details.piRevision) ||
        Boolean(details.reviseNo) ||
        Boolean(details.currentReviseNo) ||
        (details.lastRevisedAt && log?.method === 'PUT') ||
        (Array.isArray(details.revisions) && details.revisions.length > 0 && (path.includes('/pi') || details.piNumber || details.piNo)) ||
        desc.toLowerCase().startsWith('revised ') ||
        desc.toLowerCase().includes('revised pi')
    ) {
        return 'REVISED';
    }

    // Check Original PI Edit
    if (
        act === 'UPDATE_ORIGINAL' ||
        (details.isOriginalPi && act === 'UPDATE') ||
        (details.piTargetType === 'Original PI') ||
        (path.includes('/pi') && act === 'UPDATE' && !details.isRevision && !details.piRevision && (desc.toLowerCase().includes('original') || (!details.revisions || details.revisions.length <= 1)))
    ) {
        return 'UPDATE_ORIGINAL';
    }

    // Authoritative Mutation Actions: Never convert UPDATE, CREATE, or DELETE to approval/accept
    if (act === 'UPDATE' || desc.startsWith('updated ')) {
        return 'UPDATE';
    }
    if (act === 'CREATE' || desc.startsWith('created ')) {
        return 'CREATE';
    }
    if (act === 'DELETE' || desc.startsWith('deleted ')) {
        return 'DELETE';
    }

    // Check rejection (explicit action, path, or transition in updatedFields only)
    if (
        path.includes('/reject') ||
        details.actionType === 'REJECT' ||
        details.action === 'REJECT' ||
        desc.startsWith('rejected ') ||
        (Array.isArray(details._updatedFields) && details._updatedFields.some(f => f.field === 'status' && String(f.value).toLowerCase().includes('reject')))
    ) {
        return 'REJECT';
    }

    // Check accept (explicit action, path, or transition in updatedFields only)
    if (
        path.includes('/accept') ||
        details.actionType === 'ACCEPT' ||
        details.action === 'ACCEPT' ||
        desc.startsWith('accepted ') ||
        (Array.isArray(details._updatedFields) && details._updatedFields.some(f => f.field === 'acceptedBy' || (f.field === 'status' && String(f.value).toLowerCase().includes('accept'))))
    ) {
        return 'ACCEPT';
    }

    // Check approval (explicit action, path, or transition in updatedFields only)
    if (
        path.includes('/approve') ||
        path.includes('/1st-approve') ||
        path.includes('/2nd-approve') ||
        details.actionType === 'APPROVE' ||
        details.action === 'APPROVE' ||
        desc.startsWith('approved ') ||
        (Array.isArray(details._updatedFields) && details._updatedFields.some(f => f.field?.toLowerCase().includes('approv')))
    ) {
        return 'APPROVE';
    }

    // Check close
    if (
        path.includes('/close') ||
        details.actionType === 'CLOSE' ||
        details.action === 'CLOSE' ||
        desc.startsWith('closed ')
    ) {
        return 'CLOSE';
    }

    return act;
};

const formatLogDescription = (desc, log) => {
    if (!desc) return 'Performed action';
    let details = log?.details || {};
    if (typeof details.data === 'string' && isEncryptedString(details.data)) {
        try {
            const dec = decryptData(details.data);
            if (dec && typeof dec === 'object') details = dec;
        } catch (e) {}
    } else if (typeof details.payload === 'string' && isEncryptedString(details.payload)) {
        try {
            const dec = decryptData(details.payload);
            if (dec && typeof dec === 'object') details = dec;
        } catch (e) {}
    } else if (details.data && typeof details.data === 'object' && !Array.isArray(details.data)) {
        details = details.data;
    }

    const mod = getLogModule(log);
    const action = getLogAction(log);

    // Notifications route handling
    if (log?.path?.includes('/notifications')) {
        const idMatch = log.path.match(/([a-f0-9]{24}|\d+)/i);
        const idHint = idMatch ? `(#${idMatch[1].slice(-6)})` : '';
        if (log.method === 'DELETE' || log.path.includes('/clear')) {
            return 'Cleared all notifications';
        }
        if (log.method === 'POST') {
            return 'Created new notification';
        }
        return `Marked notification as read ${idHint}`.trim();
    }

    // Accept
    if (action === 'ACCEPT' || desc.startsWith('accepted ') || desc.startsWith('Accepted ')) {
        // If this record came from a UI click, render it as a button click
        if (log.method === 'CLICK' || log.actionCategory === 'UI_CLICK') {
            const raw = desc.replace(/^Accepted\s+[A-Za-z0-9\s/&]+:\s*/i, '').trim();
            const targetPart = raw ? ` "${raw}"` : (details.orderNo ? ` "Accept Sale Request (${details.orderNo})"` : ' "Accept Sale Request"');
            return `User clicked${targetPart} in ${mod}`.replace(/\s+/g, ' ').trim();
        }

        let ref = details.invoiceNo ? `Invoice #${details.invoiceNo}` : (details.orderNo ? `Order #${details.orderNo}` : '');
        if (!ref) {
            const invMatch = desc.match(/Invoice #?([A-Z0-9_-]+)/i) || desc.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i);
            if (invMatch) ref = `Invoice #${invMatch[1].trim()}`;
            else {
                const ordMatch = desc.match(/Order #?([A-Z0-9_-]+)/i);
                if (ordMatch) ref = `Order #${ordMatch[1].trim()}`;
            }
        }
        let name = details.customerName || details.companyName || details.name || '';
        if (!name) {
            const nameMatch = desc.match(/\("([^"]+)"\)/) || desc.match(/Updated\s+(?:Sales|Customer|PI):\s*"([^"]+)"/i) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';
        const by = details.acceptedByName || details.acceptedBy || log.displayName || log.username;
        const byPart = by ? ` by ${by}` : '';
        const colon = (ref || namePart) ? ': ' : ' ';
        return `Accepted ${mod}${colon}${ref} ${namePart}${byPart}`.replace(/\s+/g, ' ').trim();
    }

    // Approvals
    if (action === 'APPROVE') {
        let inv = details.invoiceNo;
        if (!inv) {
            const invMatch = desc.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i);
            if (invMatch) inv = invMatch[1].trim();
        }
        const invPart = inv ? `Invoice #${inv}` : '';
        let name = details.customerName || details.companyName || details.name || '';
        if (!name) {
            const nameMatch = desc.match(/Updated\s+(?:Sales|Customer|PI):\s*"([^"]+)"/i) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';
        const by = details.approvedByName || details.approvedBy || details.acceptedBy || log.displayName || log.username;
        const byPart = by ? ` by ${by}` : '';
        return `Approved ${mod}: ${invPart} ${namePart}${byPart}`.replace(/\s+/g, ' ').trim();
    }

    // Rejections
    if (action === 'REJECT') {
        let inv = details.invoiceNo;
        if (!inv) {
            const invMatch = desc.match(/Invoice #?([A-Z0-9_-]+)/i) || desc.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i);
            if (invMatch) inv = invMatch[1].trim();
        }
        const invPart = inv ? `Invoice #${inv}` : '';
        let name = details.customerName || details.companyName || details.name || '';
        if (!name) {
            const nameMatch = desc.match(/\("([^"]+)"\)/) || desc.match(/Updated\s+(?:Sales|Customer|PI):\s*"([^"]+)"/i) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';
        let reason = details.rejectionReason;
        if (!reason) {
            const reasonMatch = desc.match(/Reason:\s*"([^"]+)"/i);
            if (reasonMatch) reason = reasonMatch[1].trim();
        }
        const reasonPart = reason ? ` (Reason: "${reason}")` : '';
        return `Rejected ${mod}: ${invPart} ${namePart}${reasonPart}`.replace(/\s+/g, ' ').trim();
    }

    // Card Open
    if (action === 'CARD OPEN' || desc.includes('opened card') || desc.includes('card open')) {
        if (details.cardType === 'create' || details.actionType === 'OPEN_CREATE_FORM' || desc.includes('new entry card') || (!details.invoiceNo && !details.customerName && !details.name)) {
            return `Opened new entry card in ${mod}`;
        }
        let inv = details.invoiceNo;
        if (!inv) {
            const invMatch = desc.match(/Invoice #?([A-Z0-9_-]+)/i) || desc.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i);
            if (invMatch) inv = invMatch[1].trim();
        }
        const invPart = inv ? `Invoice #${inv}` : '';
        let name = details.customerName || details.companyName || details.name || '';
        if (!name) {
            const nameMatch = desc.match(/\("([^"]+)"\)/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';
        return `Opened card: ${invPart} ${namePart} in ${mod}`.replace(/\s+/g, ' ').trim();
    }

    // Card Close / Discard
    if (action === 'CARD CLOSE' || action === 'CARD CLOSE (NO SAVE)' || desc.includes('closed card') || desc.includes('card close')) {
        if (details.cardType === 'create' || details.actionType === 'DISCARD_ENTRY' || details.wasCreated === false || details.saved === false || desc.includes('without creating')) {
            return `Closed card without creating in ${mod}`;
        }
        let inv = details.invoiceNo;
        if (!inv) {
            const invMatch = desc.match(/Invoice #?([A-Z0-9_-]+)/i) || desc.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i);
            if (invMatch) inv = invMatch[1].trim();
        }
        const invPart = inv ? `Invoice #${inv}` : '';
        let name = details.customerName || details.companyName || details.name || '';
        if (!name) {
            const nameMatch = desc.match(/\("([^"]+)"\)/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';
        return `Closed card: ${invPart} ${namePart} in ${mod}`.replace(/\s+/g, ' ').trim();
    }

    // New Entry / Creation
    if (action === 'CREATE' || desc.startsWith('Created ')) {
        const ipVal = details.ipNumber || details.ipNo;
        const piVal = details.piNumber || details.piNo || details.piNumbers;
        const lcVal = details.lcNo || details.lcNumber;
        const invVal = details.invoiceNo || details.invoiceNumber;
        const ordVal = details.orderNo || details.orderNumber;
        const chVal = details.challanNo || details.challanNumber;

        let ref = '';
        if (ipVal) ref = `IP #${ipVal}`;
        else if (piVal) ref = `PI #${piVal}`;
        else if (lcVal) ref = `LC #${lcVal}`;
        else if (ordVal && invVal && ordVal !== invVal) ref = `Order #${ordVal} (Invoice #${invVal})`;
        else if (invVal) ref = `Invoice #${invVal}`;
        else if (ordVal) ref = `Order #${ordVal}`;
        else if (chVal) ref = `Challan #${chVal}`;
        else {
            const match = desc.match(/(?:IP|Invoice|Order|LC|PI|Challan)\s*#([A-Za-z0-9_-]+)/i) || desc.match(/(?:IP|Invoice|Order|LC|PI|Challan)\s*#?\s*["']?([^"',\]()]+)["']?/i);
            if (match) ref = match[0].trim();
        }

        const invPart = ref;
        let name = details.ipParty || details.customerName || details.companyName || details.name || details.productName || details.employeeName || details.supplierName || '';
        if (!name) {
            const nameMatch = desc.match(/\("([^"]+)"\)/) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';
        let base = invPart && namePart ? `Created new ${mod}: ${invPart} ${namePart}` :
            invPart ? `Created new ${mod}: ${invPart}` :
            namePart ? `Created new ${mod}: ${namePart}` : `Created new ${mod}`;
        const total = details.totalAmount || details.grandTotal || details.amount;
        if (total && !isNaN(Number(total))) {
            base += ` • Total: ৳${parseFloat(total).toLocaleString('en-IN')}`;
        }
        return base;
    }

    // Close
    if (action === 'CLOSE') {
        const inv = details.invoiceNo || details.orderNo || details.lcNo ? `#${details.invoiceNo || details.orderNo || details.lcNo}` : '';
        const name = details.customerName || details.name || details.companyName || '';
        const namePart = name ? `("${name}")` : '';
        return `Closed ${mod} ${inv} ${namePart}`.replace(/\s+/g, ' ').trim();
    }

    // Clicks
    if (action === 'CLICK' || log?.actionCategory === 'UI_CLICK') {
        if (desc.includes('clicked "Edit PI"') && mod === 'PI') {
            return `User clicked "Edit Original PI" in PI`;
        }
        if (/clicked "(Edit|Save|Update|Delete) Record"/i.test(desc) || /clicked "(Edit|Save|Update|Delete)" in/i.test(desc)) {
            const verbMatch = desc.match(/clicked "(Edit|Save|Update|Delete)(?:\s+Record)?"/i);
            const verb = verbMatch ? verbMatch[1] : 'Action';
            const isCnf = /cnf|c&f/i.test(mod) || (typeof details.view === 'string' && /cnf/i.test(details.view));
            if (isCnf) {
                return `User clicked "${verb} C&F Commission" in ${mod}`;
            }
            if (/^ip$/i.test(mod) || (typeof details.view === 'string' && /ip/i.test(details.view))) {
                return `User clicked "${verb} IP Record" in IP`;
            }
            return `User clicked "${verb} ${mod}" in ${mod}`;
        }
        if (/clicked "Save IP Record" in (Ip|IP)/i.test(desc)) {
            return `User clicked "Save IP Record" in IP`;
        }
        if (/clicked "Edit Record" in (Ip|IP)/i.test(desc)) {
            return `User clicked "Edit IP Record" in IP`;
        }
        if (desc.includes('clicked "+"') || desc.includes('clicked "+ Add"') || desc.includes('clicked "+ New"')) {
            return `User clicked "Create New ${mod}" in ${mod}`;
        }
        if (desc.endsWith(' in Ip')) {
            return desc.replace(/ in Ip$/, ' in IP');
        }
    }

    // Revision Delete
    if (action === 'DELETE_REVISION' || desc.toLowerCase().includes('deleted revision')) {
        let piVal = details.piNumber || details.piNo || details.piNumbers;
        let refPart = piVal ? `PI #${piVal}` : '';
        const revNo = details.deletedRevisionNo || 'Revision';
        return `Deleted ${revNo} of ${mod}${refPart ? `: ${refPart}` : ''}`.trim();
    }

    // Revision
    if (action === 'REVISED' || desc.startsWith('Revised ') || desc.startsWith('Updated Revised ')) {
        const piVal = details.piNumber || details.piNo || details.piNumbers;
        let refPart = '';
        if (piVal) refPart = `PI #${piVal}`;
        else {
            const match = desc.match(/(?:PI)\s*#?\s*["']?([^"',\]()]+)["']?/i);
            if (match) refPart = match[0].trim();
        }

        let name = details.customerName || details.companyName || details.name || details.productName || '';
        if (!name) {
            const nameMatch = desc.match(/\("([^"]+)"\)/) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';

        const revNo = details.currentReviseNo || details.reviseNo || (typeof details.piRevision === 'string' ? details.piRevision.split('DATE:')[0].trim() : '') || (Array.isArray(details.revisions) && details.revisions.length > 0 ? details.revisions[details.revisions.length - 1]?.reviseNo : '');
        const revPart = revNo && revNo !== 'Original PI' ? ` (${revNo.toLowerCase().startsWith('revise') ? revNo : `Revise: ${revNo}`})` : '';

        const isRevisionEdit = details.actionType === 'UPDATE_REVISION' || Boolean(details.editingRevisionNo) || desc.startsWith('Updated Revised');
        const revisePrefix = isRevisionEdit ? 'Updated Revised' : 'Revised';
        let baseDesc = refPart && namePart ? `${revisePrefix} ${mod}: ${refPart} ${namePart}${revPart}` :
            refPart ? `${revisePrefix} ${mod}: ${refPart}${revPart}` :
            namePart ? `${revisePrefix} ${mod}: ${namePart}${revPart}` : `${revisePrefix} ${mod}${revPart}`;

        // Append specific changed fields if recorded in details._updatedFields
        const upd = Array.isArray(details._updatedFields) && details._updatedFields.length > 0 ? details._updatedFields : [];
        if (upd.length > 0) {
            const meaningful = upd.filter(f => !['id', '_id', 'updatedat', 'revisions', 'lastrevisedat', 'pirevision', 'isrevision', 'currentreviseno', 'actiontype', 'editingrevisionno'].includes((f.field || '').toLowerCase()));
            if (meaningful.length === 1) {
                const f = meaningful[0];
                const lbl = FIELD_LABEL_MAP[f.field] || (f.label === 'Products List' ? 'Products' : f.label === 'Ip Numbers' ? 'IP Numbers' : f.label);
                return `${baseDesc} • Changed ${lbl}: ${f.oldValue ? `${f.oldValue} ➔ ` : ''}${f.value}`.trim();
            } else if (meaningful.length <= 3) {
                return `${baseDesc} • Changed: ${meaningful.map(f => {
                    const lbl = FIELD_LABEL_MAP[f.field] || (f.label === 'Products List' ? 'Products' : f.label === 'Ip Numbers' ? 'IP Numbers' : f.label);
                    return `${lbl} (${f.value})`;
                }).join(', ')}`.trim();
            } else {
                const firstTwo = meaningful.slice(0, 2).map(f => FIELD_LABEL_MAP[f.field] || (f.label === 'Products List' ? 'Products' : f.label === 'Ip Numbers' ? 'IP Numbers' : f.label)).join(', ');
                return `${baseDesc} • Changed ${firstTwo} and ${meaningful.length - 2} other fields`.trim();
            }
        }
        return baseDesc;
    }

    // Edits and Updates
    if (action === 'UPDATE' || action === 'UPDATE_ORIGINAL' || desc.startsWith('Updated ')) {
        const piVal = details.piNumber || details.piNo || details.piNumbers;
        const lcVal = details.lcNo || details.lcNumber;
        const invVal = details.invoiceNo || details.invoiceNumber;
        const ordVal = details.orderNo || details.orderNumber;
        const chVal = details.challanNo || details.challanNumber;

        let refPart = '';
        if (piVal) refPart = `PI #${piVal}`;
        else if (lcVal) refPart = `LC #${lcVal}`;
        else if (ordVal && invVal && ordVal !== invVal) refPart = `Order #${ordVal} (Invoice #${invVal})`;
        else if (invVal) refPart = `Invoice #${invVal}`;
        else if (ordVal) refPart = `Order #${ordVal}`;
        else if (chVal) refPart = `Challan #${chVal}`;
        else {
            const ordInvMatch = desc.match(/Order\s*#?([A-Za-z0-9_-]+)\s*\(\s*Invoice\s*#?([A-Za-z0-9_-]+)\s*\)/i);
            if (ordInvMatch) {
                refPart = `Order #${ordInvMatch[1].trim()} (Invoice #${ordInvMatch[2].trim()})`;
            } else {
                const match = desc.match(/(?:Invoice|Order|LC|PI|Challan)\s*#?\s*["']?([^"',\]()]+)["']?/i);
                if (match) refPart = match[0].trim();
            }
        }

        let name = details.customerName || details.companyName || details.name || details.productName || details.employeeName || details.supplierName || details.bankName || '';
        if (!name) {
            const nameMatch = desc.match(/Updated\s+[^:]+:\s*(?:[^#]+#\S+\s+)?\("([^"]+)"\)/i) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';

        let code = details.customerId ? `ID: ${details.customerId}` :
            details.employeeId ? `ID: ${details.employeeId}` :
            details.productId ? `Code: ${details.productId}` : null;

        if (!code) {
            const codeMatch = desc.match(/(?:Customer|Employee)\s*Id:?\s*["']?([^"',\]]+)["']?/i);
            if (codeMatch && !/^[a-f0-9]{24}$/i.test(codeMatch[1].trim())) {
                code = `ID: ${codeMatch[1].trim()}`;
            }
        }

        const isOrigPi = (mod === 'PI') && (action === 'UPDATE_ORIGINAL' || details.isOriginalPi || details.piTargetType === 'Original PI' || !details.isRevision);
        const isCnfComm = details.isCnfCommissionUpdate === true || mod === 'C&F' || (typeof desc === 'string' && desc.toLowerCase().includes('c&f commission')) || Boolean(details.cnfName);
        const updatePrefix = isOrigPi ? 'Updated Original' : 'Updated';
        let baseDesc = '';
        if (isCnfComm) {
            const cName = details.cnfName || details.indianCnF || details.bdCnf || name;
            const cPart = cName ? ` ("${cName}")` : '';
            baseDesc = `Updated C&F Commission${refPart ? `: ${refPart}` : ''}${cPart}`;
        } else if (refPart && namePart) {
            baseDesc = `${updatePrefix} ${mod}: ${refPart} ${namePart}`;
        } else if (refPart) {
            baseDesc = `${updatePrefix} ${mod}: ${refPart}`;
        } else if (namePart && code) {
            baseDesc = `${updatePrefix} ${mod}: ${namePart} (${code})`;
        } else if (namePart) {
            baseDesc = `${updatePrefix} ${mod}: ${namePart}`;
        } else {
            baseDesc = `${updatePrefix} ${mod}`;
        }

        // Append specific changed fields if recorded in details._updatedFields
        const ignoredDiffKeys = new Set(['id', '_id', 'updatedat', 'revisions', 'lastrevisedat', 'pirevision', 'isrevision', 'currentreviseno', 'actiontype', 'editingrevisionno', 'currenttotalqty', 'currenttotaltrucks', 'totaltrucks', 'totalqty']);
        const rawUpd = Array.isArray(details._updatedFields) && details._updatedFields.length > 0 ? details._updatedFields : [];
        const upd = rawUpd.filter(f => !ignoredDiffKeys.has((f.field || '').toLowerCase()));
        if (upd.length > 0) {
            if (upd.length === 1) {
                const f = upd[0];
                return `${baseDesc} • Changed ${f.label}: ${f.oldValue ? `${f.oldValue} ➔ ` : ''}${f.value}`.trim();
            } else if (upd.length <= 3) {
                return `${baseDesc} • Changed: ${upd.map(f => `${f.label} (${f.value})`).join(', ')}`.trim();
            } else {
                return `${baseDesc} • Changed ${upd.slice(0, 2).map(f => f.label).join(', ')} and ${upd.length - 2} other fields`.trim();
            }
        }
        return baseDesc;
    }

    // Deletes
    if (action === 'DELETE' || desc.startsWith('Deleted ')) {
        let inv = details.invoiceNo;
        if (!inv) {
            const invMatch = desc.match(/(?:Invoice|Order|LC|PI|Challan)\s*No:?\s*["']?([^"',\]]+)["']?/i);
            if (invMatch) inv = invMatch[1].trim();
        }
        const invPart = inv ? `Invoice #${inv}` : '';

        let name = details.customerName || details.companyName || details.name || details.productName || details.employeeName || details.supplierName || details.value || details.label || '';
        if (!name) {
            const nameMatch = desc.match(/Deleted\s+[^:]+:\s*(?:[^#]+#\S+\s+)?\("([^"]+)"\)/i) || desc.match(/"([^"]+)"/);
            if (nameMatch) name = nameMatch[1].trim();
        }
        const namePart = name ? `("${name}")` : '';

        let code = details.customerId ? `ID: ${details.customerId}` :
            details.employeeId ? `ID: ${details.employeeId}` :
            details.productId ? `Code: ${details.productId}` :
            details.category ? `Category: ${details.category}` : null;

        if (invPart && namePart) {
            return `Deleted ${mod}: ${invPart} (${namePart})`;
        } else if (invPart) {
            return `Deleted ${mod}: ${invPart}`;
        } else if (namePart && code) {
            return `Deleted ${mod}: "${name}" (${code})`;
        } else if (namePart) {
            return `Deleted ${mod}: "${name}"`;
        } else if (code) {
            return `Deleted ${mod} (${code})`;
        }
        return desc;
    }

    // Strip bracket dumps: [Updated: ...] or (Updated: ...) or (Filled: ...)
    let cleaned = desc
        .replace(/\s*\[Updated:\s*[^\]]*\]/gi, '')
        .replace(/\s*\(Updated:\s*[^)]*\)/gi, '')
        .replace(/\s*\(Filled:\s*[^)]*\)/gi, '')
        .replace(/\s*\((?:Filled|Updated):\s*Data:\s*"U2FsdGVkX1[^"]*"\)/gi, '')
        .replace(/"U2FsdGVkX1[^"]*"/gi, '');

    return cleaned.trim();
};

const getLogFilledFields = (log) => {
    if (!log) return [];
    const action = getLogAction(log);
    const details = log.details;
    let targetObj = (details && typeof details === 'object') ? details : {};

    // Check if payload is encrypted
    if (typeof targetObj.data === 'string' && isEncryptedString(targetObj.data)) {
        try {
            const dec = decryptData(targetObj.data);
            if (dec && typeof dec === 'object') targetObj = dec;
        } catch (e) {}
    } else if (typeof targetObj.payload === 'string' && isEncryptedString(targetObj.payload)) {
        try {
            const dec = decryptData(targetObj.payload);
            if (dec && typeof dec === 'object') targetObj = dec;
        } catch (e) {}
    } else if (targetObj.data && typeof targetObj.data === 'object' && !Array.isArray(targetObj.data)) {
        targetObj = targetObj.data;
    }

    // For UI Click actions, extract contextual references and metadata
    if (action === 'CLICK' || log.actionCategory === 'UI_CLICK') {
        const list = [];
        const desc = typeof log.description === 'string' ? log.description : '';

        // Receipt No
        let rc = targetObj.receiptNo || targetObj.receipt;
        if (!rc && desc) {
            const m = desc.match(/(RC-\d+)/i) || desc.match(/Receipt #?([A-Z0-9_-]+)/i);
            if (m) rc = m[1].trim();
        }
        if (rc) list.push({ field: 'receiptNo', label: 'Receipt No', value: String(rc) });

        // Order No
        let ord = targetObj.orderNo;
        if (!ord && desc) {
            const m = desc.match(/Order #?([A-Z0-9_-]+)/i) || desc.match(/\((ORD[0-9]+)\s*[-–]/i);
            if (m) ord = m[1].trim();
        }
        if (ord) list.push({ field: 'orderNo', label: 'Order No', value: String(ord) });

        // Invoice No
        let inv = targetObj.invoiceNo;
        if (!inv && desc) {
            const m = desc.match(/Invoice #?([A-Z0-9_-]+)/i) ||
                      desc.match(/[-–]\s*(GS[0-9]+|BS[0-9]+|INV[0-9]+)/i) ||
                      desc.match(/\((GS[0-9]+|BS[0-9]+|INV[0-9]+)\)/i);
            if (m) inv = m[1].trim();
        }
        if (inv) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(inv) });

        // Customer / Party Name
        let cust = targetObj.customerName || targetObj.companyName || targetObj.partyName || targetObj.name;
        if (!cust && desc) {
            const m = desc.match(/\("([^"]+)"\)/) || desc.match(/[-–]\s*([A-Z\s]{3,})\)/i);
            if (m && !/^(GS|BS|ORD|INV)/i.test(m[1].trim())) {
                cust = m[1].trim();
            } else {
                const clickMatch = desc.match(/User clicked "([^"]+)"/i);
                if (clickMatch && !/^(Save|Edit|Delete|View|Create|Accept|Reject|\+|Card)/i.test(clickMatch[1].trim()) && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(clickMatch[1].trim())) {
                    cust = clickMatch[1].trim();
                }
            }
        }
        if (cust) list.push({ field: 'customerName', label: 'Customer', value: String(cust) });

        // Total Amount
        let amt = targetObj.totalAmount || targetObj.amount;
        if (!amt && desc) {
            const m = desc.match(/[৳$]([\d,]+(?:\.\d{2})?)/) ||
                      desc.match(/(?:Total|Amount)[\s:]*([৳$]?[\d,]+(?:\.\d{2})?)/i);
            if (m) amt = m[1].replace(/,/g, '');
        }
        if (amt && !isNaN(Number(amt))) {
            list.push({ field: 'totalAmount', label: 'Total Amount', value: `৳${Number(amt).toLocaleString('en-IN')}` });
        } else if (amt) {
            list.push({ field: 'totalAmount', label: 'Total Amount', value: String(amt) });
        }

        // Date
        let dVal = targetObj.date;
        if (!dVal && desc) {
            const m = desc.match(/[\[\(](\d{1,2}[/-]\d{1,2}[/-]\d{2,4})[\]\)]/);
            if (m) dVal = m[1];
        }
        if (dVal) list.push({ field: 'date', label: 'Date', value: String(dVal) });

        // Sale Type
        const sType = targetObj.saleType || (desc.includes('Border Sale') ? 'Border' : desc.includes('General Sale') ? 'General' : null);
        if (sType) list.push({ field: 'saleType', label: 'Sale Type', value: `${sType} Sale` });

        // Status
        if (targetObj.status) list.push({ field: 'status', label: 'Status', value: String(targetObj.status) });

        // View / Section
        if (targetObj.view && typeof targetObj.view === 'string') {
            const formatted = targetObj.view.replace(/-section$/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
            list.push({ field: 'moduleSection', label: 'Section', value: formatted });
        }

        return list;
    }

    // For Accept actions
    if (action === 'ACCEPT') {
        const list = [];
        let inv = targetObj.invoiceNo;
        if (!inv && typeof log.description === 'string') {
            const m = log.description.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i) || log.description.match(/Invoice #?([A-Z0-9_-]+)/i);
            if (m) inv = m[1].trim();
        }
        if (inv) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(inv) });

        let ord = targetObj.orderNo;
        if (!ord && typeof log.description === 'string') {
            const m = log.description.match(/Order #?([A-Z0-9_-]+)/i);
            if (m) ord = m[1].trim();
        }
        if (ord) list.push({ field: 'orderNo', label: 'Order No', value: String(ord) });

        let cust = targetObj.customerName || targetObj.companyName || targetObj.name;
        if (!cust && typeof log.description === 'string') {
            const m = log.description.match(/Updated\s+(?:Sales|Customer|PI):\s*"([^"]+)"/i) || log.description.match(/\("([^"]+)"\)/);
            if (m) cust = m[1].trim();
        }
        if (cust) list.push({ field: 'customerName', label: 'Customer', value: String(cust) });

        list.push({ field: 'status', label: 'Status', value: targetObj.status || 'Accepted' });
        const by = targetObj.acceptedBy || targetObj.acceptedByName || log.displayName || log.username;
        if (by) list.push({ field: 'acceptedBy', label: 'Accepted By', value: String(by) });
        if (targetObj.totalAmount) list.push({ field: 'totalAmount', label: 'Total Amount', value: formatFieldValue(targetObj.totalAmount) });
        return list;
    }

    // For Approval actions, provide focused summary fields rather than dumping 35 database fields
    if (action === 'APPROVE') {
        const list = [];
        let inv = targetObj.invoiceNo;
        if (!inv && typeof log.description === 'string') {
            const m = log.description.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i) || log.description.match(/Invoice #?([A-Z0-9_-]+)/i);
            if (m) inv = m[1].trim();
        }
        if (inv) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(inv) });

        let cust = targetObj.customerName || targetObj.companyName || targetObj.name;
        if (!cust && typeof log.description === 'string') {
            const m = log.description.match(/Updated\s+(?:Sales|Customer|PI):\s*"([^"]+)"/i) || log.description.match(/"([^"]+)"/);
            if (m) cust = m[1].trim();
        }
        if (cust) list.push({ field: 'customerName', label: 'Customer', value: String(cust) });

        if (targetObj.status) list.push({ field: 'status', label: 'Status', value: String(targetObj.status) });
        const by = targetObj.approvedByName || targetObj.approvedBy || targetObj.acceptedBy || log.displayName || log.username;
        if (by) list.push({ field: 'approvedBy', label: 'Approved By', value: String(by) });
        if (targetObj.totalAmount) list.push({ field: 'totalAmount', label: 'Total Amount', value: formatFieldValue(targetObj.totalAmount) });
        return list;
    }

    // For Rejection actions
    if (action === 'REJECT') {
        const list = [];
        let inv = targetObj.invoiceNo;
        if (!inv && typeof log.description === 'string') {
            const m = log.description.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i) || log.description.match(/Invoice #?([A-Z0-9_-]+)/i);
            if (m) inv = m[1].trim();
        }
        if (inv) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(inv) });

        let cust = targetObj.customerName || targetObj.companyName || targetObj.name;
        if (!cust && typeof log.description === 'string') {
            const m = log.description.match(/\("([^"]+)"\)/) || log.description.match(/Updated\s+(?:Sales|Customer|PI):\s*"([^"]+)"/i);
            if (m) cust = m[1].trim();
        }
        if (cust) list.push({ field: 'customerName', label: 'Customer', value: String(cust) });

        list.push({ field: 'status', label: 'Status', value: 'Rejected' });
        const by = targetObj.rejectedBy || log.displayName || log.username;
        if (by) list.push({ field: 'rejectedBy', label: 'Rejected By', value: String(by) });
        let reason = targetObj.rejectionReason;
        if (!reason && typeof log.description === 'string') {
            const m = log.description.match(/Reason:\s*"([^"]+)"/i);
            if (m) reason = m[1].trim();
        }
        if (reason) list.push({ field: 'rejectionReason', label: 'Reason', value: String(reason) });
        return list;
    }

    // For Card Open, Close, and Discard actions
    if (action === 'CARD OPEN' || action === 'CARD CLOSE' || action === 'CARD CLOSE (NO SAVE)' || action === 'DISCARD') {
        const list = [];
        let inv = targetObj.invoiceNo;
        if (!inv && typeof log.description === 'string') {
            const m = log.description.match(/Invoice #?([A-Z0-9_-]+)/i) || log.description.match(/Invoice No:?\s*["']?([^"',\]]+)["']?/i);
            if (m) inv = m[1].trim();
        }
        if (inv) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(inv) });

        let cust = targetObj.customerName || targetObj.companyName || targetObj.name;
        if (!cust && typeof log.description === 'string') {
            const m = log.description.match(/\("([^"]+)"\)/);
            if (m) cust = m[1].trim();
        }
        if (cust) list.push({ field: 'customerName', label: 'Customer', value: String(cust) });

        if (action === 'CARD CLOSE (NO SAVE)' || targetObj.actionType === 'DISCARD_ENTRY' || targetObj.wasCreated === false || log.description?.includes('without creating')) {
            list.push({ field: 'cardState', label: 'Card State', value: 'Closed Without Save' });
            list.push({ field: 'result', label: 'Result', value: 'Discarded without creating' });
        } else if (targetObj.actionType === 'OPEN_CREATE_FORM' || targetObj.cardType === 'create' || log.description?.includes('new entry card')) {
            list.push({ field: 'cardState', label: 'Card State', value: 'Opened For New Entry' });
        } else {
            list.push({ field: 'cardState', label: 'Card State', value: action === 'CARD OPEN' ? 'Opened' : 'Closed' });
        }
        return list;
    }

    // For Create actions, extract clean summary fields
    if (action === 'CREATE') {
        const list = [];
        const ip = targetObj.ipNumber || targetObj.ipNo;
        if (ip) list.push({ field: 'ipNumber', label: 'IP Number', value: String(ip) });
        const refNo = targetObj.referenceNo;
        if (refNo) list.push({ field: 'referenceNo', label: 'Reference No', value: String(refNo) });
        const party = targetObj.ipParty || targetObj.importerName;
        if (party) list.push({ field: 'ipParty', label: 'IP Party / Importer', value: String(party) });
        const prod = targetObj.productName;
        if (prod) list.push({ field: 'productName', label: 'Product', value: String(prod) });
        const port = targetObj.port;
        if (port) list.push({ field: 'port', label: 'Port', value: String(port) });
        const qty = targetObj.quantity;
        if (qty) list.push({ field: 'quantity', label: 'Quantity', value: formatFieldValue(qty) });
        const openD = targetObj.openingDate;
        if (openD) list.push({ field: 'openingDate', label: 'Opening Date', value: String(openD) });
        const closeD = targetObj.closeDate;
        if (closeD) list.push({ field: 'closeDate', label: 'Expiry Date', value: String(closeD) });
        const pi = targetObj.piNumber || targetObj.piNo || targetObj.piNumbers;
        if (pi) list.push({ field: 'piNumber', label: 'PI No', value: String(pi) });
        const lc = targetObj.lcNo || targetObj.lcNumber;
        if (lc) list.push({ field: 'lcNo', label: 'LC No', value: String(lc) });
        const inv = targetObj.invoiceNo || targetObj.invoiceNumber;
        if (inv) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(inv) });
        const ord = targetObj.orderNo || targetObj.orderNumber;
        if (ord) list.push({ field: 'orderNo', label: 'Order No', value: String(ord) });
        const challan = targetObj.challanNo || targetObj.challanNumber;
        if (challan) list.push({ field: 'challanNo', label: 'Challan No', value: String(challan) });

        const name = targetObj.customerName || targetObj.companyName || targetObj.name || targetObj.supplierName || targetObj.importerName || targetObj.exporterName || targetObj.employeeName || targetObj.bankName || targetObj.warehouseName || targetObj.warehouse;
        if (name && !party && !prod) list.push({ field: 'name', label: 'Entity / Name', value: String(name) });
        if (targetObj.accountNumber || targetObj.accountNo) list.push({ field: 'accountNumber', label: 'Account No', value: String(targetObj.accountNumber || targetObj.accountNo) });
        if (targetObj.accountName) list.push({ field: 'accountName', label: 'Account Name', value: String(targetObj.accountName) });
        if (targetObj.branch) list.push({ field: 'branch', label: 'Branch', value: String(targetObj.branch) });
        if (targetObj.reason) list.push({ field: 'reason', label: 'Reason', value: String(targetObj.reason) });
        if (targetObj.damageNo) list.push({ field: 'damageNo', label: 'Damage No', value: String(targetObj.damageNo) });
        if (targetObj.warehouse && targetObj.warehouse !== name) list.push({ field: 'warehouse', label: 'Warehouse', value: String(targetObj.warehouse) });
        if (targetObj.totalAmount || targetObj.grandTotal || targetObj.amount) {
            list.push({ field: 'totalAmount', label: 'Total Amount', value: formatFieldValue(targetObj.totalAmount || targetObj.grandTotal || targetObj.amount) });
        }
        if (targetObj.paidAmount !== undefined && targetObj.paidAmount !== null && targetObj.paidAmount !== '') {
            list.push({ field: 'paidAmount', label: 'Paid Amount', value: formatFieldValue(targetObj.paidAmount) });
        }
        if (targetObj.status) list.push({ field: 'status', label: 'Status', value: String(targetObj.status) });

        // Fallback for IP creation if details were minimal
        if (list.length === 0 && (log.module === 'IP' || log.path?.includes('/ip-records'))) {
            const desc = log.description || '';
            const ipMatch = desc.match(/IP\s*#?([A-Za-z0-9_-]+)/i);
            if (ipMatch) list.push({ field: 'ipNumber', label: 'IP Number', value: ipMatch[1].trim() });
            const partyMatch = desc.match(/\("([^"]+)"\)/) || desc.match(/"([^"]+)"/);
            if (partyMatch) list.push({ field: 'ipParty', label: 'IP Party / Importer', value: partyMatch[1].trim() });
        }

        if (list.length > 0) return list;
    }

    // For Close actions
    if (action === 'CLOSE') {
        const list = [];
        if (targetObj.invoiceNo || targetObj.orderNo || targetObj.lcNo) {
            list.push({ field: 'referenceNo', label: 'Reference No', value: String(targetObj.invoiceNo || targetObj.orderNo || targetObj.lcNo) });
        }
        list.push({ field: 'status', label: 'Status', value: 'Closed' });
        const by = targetObj.closedBy || log.displayName || log.username;
        if (by) list.push({ field: 'closedBy', label: 'Closed By', value: String(by) });
        return list;
    }

    // For UPDATE and REVISE actions: STRICTLY return only actual modified / differential fields
    if (action === 'UPDATE' || action === 'UPDATE_ORIGINAL' || action === 'REVISE' || action === 'REVISED') {
        const mapFieldLabels = (fields) => {
            return (fields || [])
                .filter(f => !['revisions', 'pirevision', 'lastrevisedat', 'isrevision', 'currentreviseno', 'actiontype', 'id', '_id', 'updatedat', 'iscnfcommissionupdate', 'indcommissionedited', 'bdcommissionedited', 'indcnfedited', 'indcnfbulkedited', 'cnfname', 'currenttotalqty', 'currenttotaltrucks', 'totaltrucks', 'totalqty'].includes((f.field || '').toLowerCase()))
                .map(f => {
                    let label = f.label;
                    if (!label || label === f.field) {
                        label = FIELD_LABEL_MAP[f.field] || f.label;
                    } else if (label === 'Products List') {
                        label = 'Products';
                    } else if (label === 'Ip Numbers') {
                        label = 'IP Numbers';
                    }
                    return {
                        ...f,
                        label
                    };
                });
        };

        if (Array.isArray(log.details?._updatedFields) && log.details._updatedFields.length > 0) {
            return mapFieldLabels(log.details._updatedFields);
        }
        if (Array.isArray(log.details?._filledFields) && log.details._filledFields.length > 0) {
            const clean = log.details._filledFields.filter(
                f => !IGNORED_KEYS.has((f.field || '').toLowerCase()) && !['iscnfcommissionupdate', 'indcommissionedited', 'bdcommissionedited', 'indcnfedited', 'indcnfbulkedited', 'cnfname'].includes((f.field || '').toLowerCase()) && !isEncryptedString(f.value) && !/^[a-f0-9]{24}$/i.test(f.value)
            );
            // If it was a legacy full-payload dump with > 5 fields, don't show whole record
            if (clean.length > 5) {
                const operationalKeys = new Set(['truckno', 'challanno', 'rate', 'quantity', 'unitprice', 'totalamount', 'paidamount', 'dueamount', 'discount', 'paymentmethod', 'remarks', 'department', 'designation', 'salary', 'phone', 'email', 'grandtotal', 'grandtotalquantity', 'productslist', 'ipnumbers', 'accountno', 'accountname', 'branch', 'bankname', 'indcommissionrate', 'indcommissionuom', 'indcommissiontotal', 'bdcommissionrate', 'bdcommissionuom', 'bdcommissiontotal', 'indcnfcomm', 'indcnfcost', 'indcnfuom', 'bdcnfcomm', 'bdcnfcost', 'bdcnfuom']);
                return mapFieldLabels(clean.filter(f => operationalKeys.has((f.field || '').toLowerCase())));
            }
            return mapFieldLabels(clean);
        }
        return [];
    }

    // For DELETE actions: return identity fields of the deleted record
    if (action === 'DELETE') {
        if (Array.isArray(log.details?._filledFields) && log.details._filledFields.length > 0) {
            return log.details._filledFields;
        }
        const list = [];
        if (targetObj.invoiceNo) list.push({ field: 'invoiceNo', label: 'Invoice No', value: String(targetObj.invoiceNo) });
        if (targetObj.orderNo) list.push({ field: 'orderNo', label: 'Order No', value: String(targetObj.orderNo) });
        if (targetObj.lcNo) list.push({ field: 'lcNo', label: 'LC No', value: String(targetObj.lcNo) });
        if (targetObj.ipNumber || targetObj.ipNo) list.push({ field: 'ipNumber', label: 'IP Number', value: String(targetObj.ipNumber || targetObj.ipNo) });
        if (targetObj.employeeId) list.push({ field: 'employeeId', label: 'Employee ID', value: String(targetObj.employeeId) });
        if (targetObj.customerId) list.push({ field: 'customerId', label: 'Customer ID', value: String(targetObj.customerId) });
        if (targetObj.productId) list.push({ field: 'productId', label: 'Product Code', value: String(targetObj.productId) });
        if (targetObj.accountNumber || targetObj.accountNo) list.push({ field: 'accountNumber', label: 'Account No', value: String(targetObj.accountNumber || targetObj.accountNo) });
        if (targetObj.warehouse) list.push({ field: 'warehouse', label: 'Warehouse', value: String(targetObj.warehouse) });
        if (targetObj.damageNo) list.push({ field: 'damageNo', label: 'Damage No', value: String(targetObj.damageNo) });
        const nameVal = targetObj.name || targetObj.customerName || targetObj.supplierName || targetObj.importerName || targetObj.exporterName || targetObj.bankName || targetObj.employeeName || targetObj.companyName || targetObj.productName || targetObj.value || targetObj.label;
        if (nameVal) list.push({ field: 'name', label: targetObj.value ? 'Item / Value' : 'Name', value: String(nameVal) });
        if (targetObj.category) list.push({ field: 'category', label: 'Category', value: String(targetObj.category) });
        if (targetObj.designation) list.push({ field: 'designation', label: 'Designation', value: String(targetObj.designation) });
        if (targetObj.department) list.push({ field: 'department', label: 'Department', value: String(targetObj.department) });
        if (targetObj.role) list.push({ field: 'role', label: 'Role', value: String(targetObj.role) });
        return list;
    }

    // If pre-calculated updated fields exist (from differential logging), use them directly
    if (Array.isArray(log.details?._updatedFields) && log.details._updatedFields.length > 0) {
        return log.details._updatedFields;
    }

    // If pre-calculated filled fields exist
    if (Array.isArray(log.details?._filledFields) && log.details._filledFields.length > 0) {
        let clean = log.details._filledFields.filter(
            f => !IGNORED_KEYS.has((f.field || '').toLowerCase()) && !isEncryptedString(f.value) && !/^[a-f0-9]{24}$/i.test(f.value)
        );
        if (clean.length > 0) return clean;
    }

    const list = [];
    for (const [key, val] of Object.entries(targetObj)) {
        if (key.startsWith('_')) continue;
        if (IGNORED_KEYS.has(key.toLowerCase())) continue;
        if (val === null || val === undefined || val === '') continue;
        if (isEncryptedString(val)) continue;
        if (typeof val === 'string' && /^[a-f0-9]{24}$/i.test(val)) continue;

        const formattedVal = formatFieldValue(val);
        if (!formattedVal) continue;
        if (isEncryptedString(formattedVal)) continue;
        if (/^[a-f0-9]{24}$/i.test(formattedVal)) continue;

        list.push({
            field: key,
            label: formatFieldLabel(key),
            value: formattedVal
        });
    }
    return list;
};

const getCleanDetails = (details) => {
    if (!details || typeof details !== 'object') return {};
    let copy = { ...details };
    delete copy._filledFields;

    // If data or payload is encrypted, decrypt so user sees readable payload in modal
    if (typeof copy.data === 'string' && isEncryptedString(copy.data)) {
        try {
            const dec = decryptData(copy.data);
            if (dec && typeof dec === 'object') return dec;
        } catch (e) {}
    }
    if (typeof copy.payload === 'string' && isEncryptedString(copy.payload)) {
        try {
            const dec = decryptData(copy.payload);
            if (dec && typeof dec === 'object') return dec;
        } catch (e) {}
    }

    return copy;
};

const ALL_ACTION_TYPES = [
    'CREATE', 'UPDATE', 'DELETE', 'ACCEPT', 'REJECT', 'CLICK', 'LOGIN', 'REVISE', 'BACKUP', 'RESTORE', 'APPROVE', 'UPDATE_ORIGINAL', 'CLOSE'
];
const DEFAULT_NON_CLICK_ACTIONS = ['NO_CLICKS'];

const LogManagement = ({ currentUser: _currentUser, addNotification }) => {
    // Data states
    const [logs, setLogs] = useState([]);
    const [totalLogs, setTotalLogs] = useState(0);
    const [stats, setStats] = useState({
        totalLogs: 0,
        todayLogs: 0,
        todayActiveUsers: 0,
        todayActiveUsersList: [],
        storageSize: '0 B',
        dataSize: '0 B',
        categories: {},
        actions: {}
    });
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [lastRefreshedAt, setLastRefreshedAt] = useState(() => new Date());

    // Filters state
    const [activeCategory, setActiveCategory] = useState('ALL'); // ALL, MUTATION, APPROVAL, AUTH, UI_CLICK
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedUser, setSelectedUser] = useState('ALL');
    const [selectedModule, setSelectedModule] = useState('ALL');
    const [selectedActions, setSelectedActions] = useState([]); // Default: All actions including clicks and mutations
    const getTodayStr = () => {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    };

    const [datePreset, setDatePreset] = useState('TODAY'); // ALL, TODAY, YESTERDAY, 7DAYS, 30DAYS, CUSTOM
    const [startDate, setStartDate] = useState(getTodayStr());
    const [endDate, setEndDate] = useState(getTodayStr());

    // Pagination
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(50);
    const [totalPages, setTotalPages] = useState(1);

    // Auto-refresh interval (in seconds, 0 = off)
    const [autoRefreshInterval, setAutoRefreshInterval] = useState(10);
    const timerRef = useRef(null);
    const [syncError, setSyncError] = useState(null);

    // Modal states
    const [selectedLog, setSelectedLog] = useState(null);
    const [showClearModal, setShowClearModal] = useState(false);
    const [showActiveUsersModal, setShowActiveUsersModal] = useState(false);
    const [userHistoryModal, setUserHistoryModal] = useState({
        isOpen: false,
        username: '',
        displayName: '',
        userRole: '',
        selectedMonth: '',
        availableMonths: [],
        history: [],
        loading: false,
        error: null
    });
    const [clearOlderThan, setClearOlderThan] = useState('30');
    const [clearAllConfirm, setClearAllConfirm] = useState(false);
    const [isClearing, setIsClearing] = useState(false);

    // List of distinct users, modules, and actions for filter dropdowns
    const [userOptions, setUserOptions] = useState([]);
    const [userNamesMap, setUserNamesMap] = useState({});
    const [moduleOptions, setModuleOptions] = useState([]);
    const [actionOptions, setActionOptions] = useState([
        'CREATE', 'UPDATE', 'DELETE', 'ACCEPT', 'REJECT', 'CLICK', 'LOGIN', 'REVISE', 'BACKUP', 'RESTORE'
    ]);

    const getUserLabel = (uname) => {
        if (!uname || uname === 'ALL') return 'All Users';
        const name = userNamesMap[uname];
        if (name && name.toLowerCase() !== uname.toLowerCase()) {
            return `${uname} (${name})`;
        }
        return uname;
    };

    const openUserHistory = async (username, displayName, userRole, month = null) => {
        setShowActiveUsersModal(false);
        setUserHistoryModal(prev => ({
            ...prev,
            isOpen: true,
            username,
            displayName: displayName || username,
            userRole: userRole || 'User',
            loading: true,
            error: null
        }));

        try {
            const params = { username };
            if (month) params.month = month;
            params.tz = '+06:00';
            const res = await axios.get('/api/logs/user-history', { params });
            if (res.data && res.data.success) {
                setUserHistoryModal(prev => ({
                    ...prev,
                    username: res.data.username,
                    displayName: res.data.displayName || prev.displayName,
                    userRole: res.data.userRole || prev.userRole,
                    selectedMonth: res.data.selectedMonth,
                    availableMonths: res.data.availableMonths || [res.data.selectedMonth],
                    history: res.data.history || [],
                    loading: false
                }));
            } else {
                setUserHistoryModal(prev => ({ ...prev, loading: false, error: 'Could not load activity history' }));
            }
        } catch (err) {
            console.error('Failed to fetch user activity history:', err);
            setUserHistoryModal(prev => ({ ...prev, loading: false, error: 'Failed to load activity history' }));
        }
    };

    const handleMonthChange = (month) => {
        if (!userHistoryModal.username) return;
        openUserHistory(userHistoryModal.username, userHistoryModal.displayName, userHistoryModal.userRole, month);
    };

    const userHistoryModalRef = useRef(userHistoryModal);
    userHistoryModalRef.current = userHistoryModal;

    // Auto-refresh user history modal every 5s while open
    useEffect(() => {
        if (!userHistoryModal.isOpen || !userHistoryModal.username) return;

        const refreshHistory = async () => {
            try {
                const current = userHistoryModalRef.current;
                if (!current.isOpen || !current.username) return;
                const params = { username: current.username };
                if (current.selectedMonth) params.month = current.selectedMonth;
                params.tz = '+06:00';
                params._t = Date.now();
                const res = await axios.get('/api/logs/user-history', { params });
                if (res.data && res.data.success) {
                    setUserHistoryModal(prev => {
                        if (!prev.isOpen || prev.username !== res.data.username) return prev;
                        return {
                            ...prev,
                            displayName: res.data.displayName || prev.displayName,
                            userRole: res.data.userRole || prev.userRole,
                            selectedMonth: res.data.selectedMonth || prev.selectedMonth,
                            availableMonths: res.data.availableMonths || prev.availableMonths,
                            history: res.data.history || []
                        };
                    });
                }
            } catch (e) {}
        };

        const timer = setInterval(refreshHistory, 5000);
        return () => clearInterval(timer);
    }, [userHistoryModal.isOpen, userHistoryModal.username, userHistoryModal.selectedMonth]);

    // Custom popover dropdown states
    const [openDropdown, setOpenDropdown] = useState(null); // 'user', 'module', 'action', 'refresh', 'limit', null
    const userDropdownRef = useRef(null);
    const moduleDropdownRef = useRef(null);
    const actionDropdownRef = useRef(null);
    const autoRefreshRef = useRef(null);
    const limitRef = useRef(null);
    const [userSearchText, setUserSearchText] = useState('');
    const [moduleSearchText, setModuleSearchText] = useState('');
    const [actionSearchText, setActionSearchText] = useState('');

    // Toggle multi-select action
    const toggleAction = (act) => {
        setSelectedActions(prev => {
            let current = prev.length === 0
                ? [...actionOptions]
                : prev.includes('NO_CLICKS')
                ? actionOptions.filter(a => a !== 'CLICK')
                : [...prev];
            if (current.includes(act)) {
                return current.filter(a => a !== act);
            } else {
                return [...current, act];
            }
        });
        setPage(1);
    };

    // Close dropdowns on click outside
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (
                (userDropdownRef.current && userDropdownRef.current.contains(event.target)) ||
                (moduleDropdownRef.current && moduleDropdownRef.current.contains(event.target)) ||
                (actionDropdownRef.current && actionDropdownRef.current.contains(event.target)) ||
                (autoRefreshRef.current && autoRefreshRef.current.contains(event.target)) ||
                (limitRef.current && limitRef.current.contains(event.target))
            ) {
                return;
            }
            setOpenDropdown(null);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Calculate dates based on preset
    useEffect(() => {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        const todayStr = `${y}-${m}-${d}`;

        if (datePreset === 'TODAY') {
            setStartDate(todayStr);
            setEndDate(todayStr);
        } else if (datePreset === 'YESTERDAY') {
            const yest = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
            setStartDate(yestStr);
            setEndDate(yestStr);
        } else if (datePreset === '7DAYS') {
            const past7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
            const past7Str = `${past7.getFullYear()}-${String(past7.getMonth() + 1).padStart(2, '0')}-${String(past7.getDate()).padStart(2, '0')}`;
            setStartDate(past7Str);
            setEndDate(todayStr);
        } else if (datePreset === '30DAYS') {
            const past30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
            const past30Str = `${past30.getFullYear()}-${String(past30.getMonth() + 1).padStart(2, '0')}-${String(past30.getDate()).padStart(2, '0')}`;
            setStartDate(past30Str);
            setEndDate(todayStr);
        } else if (datePreset === 'ALL') {
            setStartDate('');
            setEndDate('');
        }
        setPage(1);
    }, [datePreset]);

    // Helper to derive active users list directly from loaded logs if backend stats aggregation is empty in production
    const deriveActiveUsersFromLogs = useCallback((logList, namesMap = {}) => {
        if (!Array.isArray(logList) || logList.length === 0) return [];
        
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayMs = today.getTime();

        const userGroups = {};
        logList.forEach(log => {
            if (!log || !log.username) return;
            const logTime = log.timestamp ? new Date(log.timestamp).getTime() : 0;
            // Prefer today's logs if any exist
            if (logTime < todayMs && logList.some(l => l.timestamp && new Date(l.timestamp).getTime() >= todayMs)) {
                return;
            }

            const uname = log.username;
            if (!userGroups[uname]) {
                userGroups[uname] = {
                    username: uname,
                    name: namesMap[uname] || log.displayName || (uname === 'admin' ? 'Administrator' : uname),
                    role: log.userRole || (uname === 'admin' ? 'Administrator' : 'User'),
                    firstActive: log.timestamp,
                    lastActive: log.timestamp,
                    actionCount: 0,
                    lastAction: log.action || 'OPERATION',
                    lastModule: log.module || 'System',
                    lastIp: log.ip ? String(log.ip).split(',')[0].trim().replace(/^::ffff:/i, '') : '—',
                    timestamps: []
                };
            }

            userGroups[uname].actionCount += 1;
            userGroups[uname].timestamps.push(log.timestamp);
            
            const currLast = new Date(userGroups[uname].lastActive).getTime();
            const currFirst = new Date(userGroups[uname].firstActive).getTime();
            if (logTime > currLast) {
                userGroups[uname].lastActive = log.timestamp;
                userGroups[uname].lastAction = log.action || userGroups[uname].lastAction;
                userGroups[uname].lastModule = log.module || userGroups[uname].lastModule;
                userGroups[uname].lastIp = log.ip || userGroups[uname].lastIp;
            }
            if (logTime < currFirst) {
                userGroups[uname].firstActive = log.timestamp;
            }
        });

        const now = Date.now();
        return Object.values(userGroups).map(u => {
            const lastMs = u.lastActive ? new Date(u.lastActive).getTime() : 0;
            const isLive = (now - lastMs <= 15 * 60 * 1000);
            const durationMs = Math.max(60000, lastMs - new Date(u.firstActive).getTime());
            return {
                ...u,
                isLive,
                activeMs: durationMs
            };
        }).sort((a, b) => new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime());
    }, []);

    // Fetch logs from backend
    const fetchLogs = async (showLoading = true, isManual = false) => {
        if (showLoading) setIsLoading(true);
        else setIsRefreshing(true);

        const startTime = Date.now();
        try {
            const queryParams = new URLSearchParams();
            queryParams.append('page', page);
            queryParams.append('limit', limit);
            if (searchTerm.trim()) queryParams.append('search', searchTerm.trim());
            if (selectedUser && selectedUser !== 'ALL') queryParams.append('user', selectedUser);
            if (selectedModule && selectedModule !== 'ALL') queryParams.append('module', selectedModule);
            if (selectedActions.includes('NO_CLICKS')) {
                queryParams.append('action', 'NO_CLICKS');
            } else if (selectedActions.length > 0) {
                queryParams.append('action', selectedActions.join(','));
            }
            if (activeCategory && activeCategory !== 'ALL') queryParams.append('category', activeCategory);
            if (startDate) queryParams.append('startDate', startDate);
            if (endDate) queryParams.append('endDate', endDate);
            // Cache-buster parameter to ensure completely fresh data
            queryParams.append('_t', Date.now());

            const url = `/api/logs?${queryParams.toString()}`;

            const [logsRes, statsRes] = await Promise.all([
                axios.get(url),
                axios.get(`/api/logs/stats?_t=${Date.now()}`)
            ]);

            if (logsRes.data?.success) {
                const fetchedLogs = (logsRes.data.logs || []).filter(l => 
                    l.module !== 'Notification' && 
                    !l.path?.includes('/notifications') &&
                    !l.description?.toLowerCase().includes('notification')
                );
                setLogs(fetchedLogs);
                setTotalLogs(logsRes.data.total || 0);
                setTotalPages(logsRes.data.totalPages || 1);

                // Collect distinct users, modules & actions from current batch as fallback
                setUserOptions(prev => {
                    const set = new Set(prev);
                    fetchedLogs.forEach(l => { if (l.username) set.add(l.username); });
                    return Array.from(set).sort();
                });

                setModuleOptions(prev => {
                    const set = new Set(prev);
                    fetchedLogs.forEach(l => { if (l.module && l.module !== 'Notification') set.add(l.module); });
                    return Array.from(set).filter(m => m !== 'Notification').sort();
                });

                setActionOptions(prev => {
                    const set = new Set(prev);
                    fetchedLogs.forEach(l => { if (l.action) set.add(l.action); });
                    return Array.from(set).sort();
                });
            }

            if (statsRes.data?.success) {
                let activeUsersList = Array.isArray(statsRes.data.todayActiveUsersList) ? statsRes.data.todayActiveUsersList : [];
                const fetchedList = logsRes.data?.logs || [];
                if (activeUsersList.length === 0 && (statsRes.data.todayActiveUsers > 0 || fetchedList.length > 0)) {
                    activeUsersList = deriveActiveUsersFromLogs(fetchedList, statsRes.data.userNamesMap || userNamesMap);
                }

                setStats({
                    totalLogs: statsRes.data.totalLogs || 0,
                    todayLogs: statsRes.data.todayLogs || 0,
                    todayActiveUsers: statsRes.data.todayActiveUsers || activeUsersList.length || 0,
                    todayActiveUsersList: activeUsersList,
                    storageSize: statsRes.data.storageSize || '0 B',
                    dataSize: statsRes.data.dataSize || '0 B',
                    categories: statsRes.data.categories || {},
                    actions: statsRes.data.actions || {}
                });

                // Set complete list of distinct users, modules, and actions across all logs
                if (statsRes.data?.userNamesMap && typeof statsRes.data.userNamesMap === 'object') {
                    setUserNamesMap(prev => ({ ...prev, ...statsRes.data.userNamesMap }));
                }
                if (Array.isArray(statsRes.data.distinctUsers) && statsRes.data.distinctUsers.length > 0) {
                    setUserOptions(statsRes.data.distinctUsers);
                }
                if (Array.isArray(statsRes.data.distinctModules) && statsRes.data.distinctModules.length > 0) {
                    setModuleOptions(statsRes.data.distinctModules.filter(m => m && m !== 'Notification'));
                }
                if (Array.isArray(statsRes.data.distinctActions) && statsRes.data.distinctActions.length > 0) {
                    setActionOptions(prev => {
                        const set = new Set([...prev, ...statsRes.data.distinctActions]);
                        return Array.from(set).sort();
                    });
                } else if (statsRes.data.actions && typeof statsRes.data.actions === 'object') {
                    const acts = Object.keys(statsRes.data.actions).filter(Boolean);
                    if (acts.length > 0) {
                        setActionOptions(prev => {
                            const set = new Set([...prev, ...acts]);
                            return Array.from(set).sort();
                        });
                    }
                }
            }

            setLastRefreshedAt(new Date());
            setSyncError(null);
        } catch (err) {
            console.error('Error fetching logs:', err);
            const status = err?.response?.status;
            if (status === 401 || status === 403) {
                setSyncError('Admin access required or session expired');
            } else if (err?.code === 'ERR_NETWORK') {
                setSyncError('Network connection lost');
            } else {
                setSyncError('Sync failed');
            }
        } finally {
            setIsLoading(false);
            if (isManual) {
                // Ensure at least 600ms spinner duration for clear visual confirmation
                const elapsed = Date.now() - startTime;
                const remaining = Math.max(0, 600 - elapsed);
                setTimeout(() => {
                    setIsRefreshing(false);
                }, remaining);
            } else {
                setIsRefreshing(false);
            }
        }
    };

    const fetchLogsRef = useRef(fetchLogs);
    fetchLogsRef.current = fetchLogs;

    // Trigger fetch on dependencies change
    useEffect(() => {
        fetchLogs(true);
    }, [page, limit, activeCategory, selectedUser, selectedModule, selectedActions, startDate, endDate]);

    // Debounced search
    useEffect(() => {
        const timer = setTimeout(() => {
            setPage(1);
            fetchLogs(false);
        }, 400);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // Auto-refresh interval (always uses fetchLogsRef to avoid stale closures)
    useEffect(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }

        if (autoRefreshInterval > 0) {
            timerRef.current = setInterval(() => {
                if (typeof document !== 'undefined' && document.hidden) return;
                if (fetchLogsRef.current) {
                    fetchLogsRef.current(false);
                }
            }, autoRefreshInterval * 1000);
        }

        return () => {
            if (timerRef.current) clearInterval(timerRef.current);
        };
    }, [autoRefreshInterval]);

    // Format relative time
    const formatTimeAgo = (isoDate) => {
        if (!isoDate) return 'Just now';
        const diff = Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000);
        if (diff < 60) return `${diff < 5 ? 'Just now' : diff + 's ago'}`;
        const mins = Math.floor(diff / 60);
        if (mins < 60) return `${mins}m ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs}h ago`;
        const days = Math.floor(hrs / 24);
        if (days < 30) return `${days}d ago`;
        return new Date(isoDate).toLocaleDateString();
    };

    // Action Badge styling
    const getActionBadge = (action) => {
        const act = (action || '').toUpperCase();
        if (act === 'CREATE') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    NEW ENTRY
                </span>
            );
        }
        if (act === 'UPDATE_ORIGINAL') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    EDIT ORIGINAL
                </span>
            );
        }
        if (act === 'UPDATE') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                    EDIT
                </span>
            );
        }
        if (act === 'REVISE' || act === 'REVISED') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-violet-100 text-violet-800 border border-violet-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-violet-600"></span>
                    REVISED
                </span>
            );
        }
        if (act === 'DELETE_REVISION') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                    DEL REVISION
                </span>
            );
        }
        if (act === 'DELETE') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                    DELETE
                </span>
            );
        }
        if (act === 'ACCEPT') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-100 text-teal-800 border border-teal-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-500"></span>
                    ACCEPT
                </span>
            );
        }
        if (act === 'APPROVE') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-800 border border-purple-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-purple-500"></span>
                    APPROVE
                </span>
            );
        }
        if (act === 'REJECT') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                    REJECT
                </span>
            );
        }
        if (act === 'CARD OPEN' || act === 'CARD_OPEN') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-800 border border-sky-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500"></span>
                    CARD OPEN
                </span>
            );
        }
        if (act === 'CARD CLOSE' || act === 'CARD_CLOSE') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-200 text-slate-700 border border-slate-300 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500"></span>
                    CARD CLOSE
                </span>
            );
        }
        if (act === 'CARD CLOSE (NO SAVE)' || act === 'DISCARD' || act === 'DISCARD_ENTRY') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    CLOSED (NO SAVE)
                </span>
            );
        }
        if (act === 'CLOSE') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    CLOSE
                </span>
            );
        }
        if (act === 'LOGIN' || act === 'LOGOUT') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800 border border-indigo-200 shadow-2xs">
                    {act}
                </span>
            );
        }
        if (act === 'CLICK') {
            return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200">CLICK</span>;
        }
        return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800 border border-indigo-200">{act}</span>;
    };

    // Module Badge styling
    const getModuleBadge = (mod) => {
        const colors = [
            'bg-sky-50 text-sky-700 border-sky-200',
            'bg-indigo-50 text-indigo-700 border-indigo-200',
            'bg-emerald-50 text-emerald-700 border-emerald-200',
            'bg-amber-50 text-amber-700 border-amber-200',
            'bg-purple-50 text-purple-700 border-purple-200',
            'bg-teal-50 text-teal-700 border-teal-200'
        ];
        let hash = 0;
        const str = mod || 'System';
        for (let i = 0; i < str.length; i++) hash += str.charCodeAt(i);
        const colorClass = colors[hash % colors.length];

        return (
            <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${colorClass}`}>
                {str}
            </span>
        );
    };

    // Export logs to CSV
    const handleExportCSV = () => {
        if (logs.length === 0) {
            if (addNotification) addNotification('No logs to export', 'warning');
            return;
        }

        const headers = ['Timestamp', 'Username', 'Role', 'Module', 'Action', 'Category', 'Description', 'IP', 'Status'];
        const rows = logs.map(l => [
            `"${new Date(l.timestamp).toISOString()}"`,
            `"${l.username || ''}"`,
            `"${l.userRole || ''}"`,
            `"${l.module || ''}"`,
            `"${l.action || ''}"`,
            `"${l.actionCategory || ''}"`,
            `"${(l.description || '').replace(/"/g, '""')}"`,
            `"${l.ip || ''}"`,
            `"${l.status || ''}"`
        ]);

        const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement('a');
        link.setAttribute('href', encodedUri);
        link.setAttribute('download', `system_logs_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        if (addNotification) addNotification('Exported logs to CSV successfully', 'success');
    };

    // Purge / Clear logs
    const handleClearLogs = async () => {
        setIsClearing(true);
        try {
            const body = clearAllConfirm ? { all: true } : { olderThanDays: parseInt(clearOlderThan) || 30 };
            const res = await axios.delete('/api/logs/clear', { data: body });

            if (res.data?.success) {
                if (addNotification) addNotification(res.data.message || 'Logs cleared successfully', 'success');
                setShowClearModal(false);
                setClearAllConfirm(false);
                fetchLogs(true);
            }
        } catch (err) {
            console.error('Error clearing logs:', err);
            if (addNotification) addNotification('Failed to clear logs: ' + (err.response?.data?.message || err.message), 'error');
        } finally {
            setIsClearing(false);
        }
    };

    return (
        <div className="w-full flex flex-col md:flex-1 md:h-full bg-slate-50 md:overflow-hidden">
            {/* Top Header Bar */}
            <div className="bg-white border-b border-slate-200 px-3.5 sm:px-6 py-3 sm:py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 sm:gap-4 flex-shrink-0 shadow-xs">
                <div className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-2.5 sm:gap-3 w-full md:w-auto">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20 shrink-0">
                        <ActivityLogIcon className="w-5 h-5" />
                    </div>
                    <div className="w-full sm:w-auto min-w-0 flex flex-col items-center sm:items-start text-center sm:text-left">
                        <div className="flex flex-col sm:flex-row items-center gap-1.5 sm:gap-2 flex-wrap justify-center sm:justify-start">
                            <h1 className="text-base sm:text-xl font-bold text-slate-800 tracking-tight text-center sm:text-left">System Operation & Audit Logs</h1>
                            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-center sm:justify-start">
                                {syncError ? (
                                    <span 
                                        title={syncError}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200"
                                    >
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                                        Sync Warning: {syncError}
                                    </span>
                                ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                                        Live Tracking
                                    </span>
                                )}
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                    Storage: {stats.storageSize || '0 B'}
                                </span>
                                {lastRefreshedAt && (
                                    <span 
                                        title={`Last synced: ${lastRefreshedAt.toLocaleTimeString()}`}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200"
                                    >
                                        Updated: {lastRefreshedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                    </span>
                                )}
                            </div>
                        </div>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-1 leading-snug text-center sm:text-left max-w-md mx-auto sm:mx-0">
                            Comprehensive record of all user operations, mutations, approvals, and interface interactions
                        </p>
                    </div>
                </div>

                {/* Header Actions */}
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 w-full md:w-auto">
                    {/* Auto refresh dropdown button */}
                    <div className="relative w-full sm:w-auto" ref={autoRefreshRef}>
                        <button
                            type="button"
                            onClick={() => setOpenDropdown(prev => prev === 'refresh' ? null : 'refresh')}
                            className={`w-full sm:w-auto inline-flex items-center justify-between sm:justify-start gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold rounded-lg sm:rounded-xl border transition-all shadow-2xs ${
                                openDropdown === 'refresh'
                                    ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/40 text-blue-700'
                                    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 hover:border-gray-300'
                            }`}
                        >
                            <span className="truncate">
                                {autoRefreshInterval === 0 ? 'Auto: Paused' : `Auto: ${autoRefreshInterval}s`}
                            </span>
                            <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 shrink-0 transition-transform duration-200 ${openDropdown === 'refresh' ? 'rotate-180 text-blue-600' : ''}`} />
                        </button>
                        {openDropdown === 'refresh' && (
                            <div className="absolute right-0 mt-1.5 w-48 bg-white border border-gray-100 rounded-xl shadow-xl py-1 z-50 animate-in fade-in zoom-in-95 duration-150">
                                {[
                                    { val: 0, label: 'Paused' },
                                    { val: 10, label: 'Every 10 seconds' },
                                    { val: 15, label: 'Every 15 seconds' },
                                    { val: 30, label: 'Every 30 seconds' },
                                    { val: 60, label: 'Every 60 seconds' }
                                ].map(opt => (
                                    <button
                                        key={opt.val}
                                        type="button"
                                        onClick={() => {
                                            setAutoRefreshInterval(opt.val);
                                            setOpenDropdown(null);
                                        }}
                                        className={`w-full px-3 py-1.5 sm:px-3.5 sm:py-2 text-left text-xs transition-colors flex items-center justify-between ${
                                            autoRefreshInterval === opt.val
                                                ? 'bg-blue-50 text-blue-700 font-bold'
                                                : 'text-gray-700 hover:bg-gray-50'
                                        }`}
                                    >
                                        <span>{opt.label}</span>
                                        {autoRefreshInterval === opt.val && (
                                            <CheckIcon className="w-3.5 h-3.5 text-blue-600" />
                                        )}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Manual Refresh Button */}
                    <button
                        type="button"
                        data-action="Refresh Logs"
                        onClick={() => fetchLogs(false, true)}
                        disabled={isRefreshing || isLoading}
                        title="Refresh activity logs and metrics now"
                        className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold rounded-lg sm:rounded-xl border transition-all duration-150 shadow-2xs ${
                            isRefreshing
                                ? 'bg-blue-50 text-blue-700 border-blue-300 ring-2 ring-blue-500/20 cursor-wait'
                                : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-50 hover:border-slate-300 active:scale-[0.98]'
                        } disabled:opacity-60`}
                    >
                        <RefreshIcon className={`w-3.5 h-3.5 transition-transform duration-300 ${isRefreshing ? 'animate-spin text-blue-600' : 'text-slate-600'}`} />
                        <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
                    </button>

                    {/* Export CSV Button */}
                    <button
                        onClick={handleExportCSV}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg sm:rounded-xl hover:bg-slate-50 hover:border-slate-300 transition-colors shadow-2xs"
                    >
                        <DownloadIcon className="w-3.5 h-3.5 text-slate-600" />
                        Export CSV
                    </button>

                    {/* Clear Logs Button (Admin only) */}
                    <button
                        onClick={() => setShowClearModal(true)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg sm:rounded-xl hover:bg-rose-100 hover:border-rose-300 transition-colors shadow-2xs"
                    >
                        <TrashIcon className="w-3.5 h-3.5 text-rose-600" />
                        Clear Logs
                    </button>
                </div>
            </div>

            {/* Content Container: natural page flow on mobile (no scroll traps), internal scroll on desktop */}
            <div className="w-full p-3 sm:p-6 pb-32 md:pb-6 space-y-4 sm:space-y-5 md:flex-1 md:overflow-y-auto">
                {/* KPI Metrics Summary Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                    {/* Total Operations */}
                    <div className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 shadow-2xs hover:shadow-xs transition-shadow">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider truncate">Total Operations</span>
                            <span className="p-1.5 sm:p-2 rounded-lg bg-blue-50 text-blue-600 shrink-0">
                                <ActivityLogIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                            </span>
                        </div>
                        <div className="mt-1.5 sm:mt-2 text-lg sm:text-2xl font-black text-slate-800 tracking-tight">
                            {stats.totalLogs.toLocaleString()}
                        </div>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-1 truncate">
                            All actions • {stats.storageSize || '0 B'}
                        </p>
                    </div>

                    {/* Operations Today */}
                    <div className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 shadow-2xs hover:shadow-xs transition-shadow">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider truncate">Today's Operations</span>
                            <span className="p-1.5 sm:p-2 rounded-lg bg-emerald-50 text-emerald-600 shrink-0">
                                <CalendarIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                            </span>
                        </div>
                        <div className="mt-1.5 sm:mt-2 text-lg sm:text-2xl font-black text-emerald-600 tracking-tight">
                            {stats.todayLogs.toLocaleString()}
                        </div>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-1 truncate">Activity since midnight</p>
                    </div>

                    {/* Active Users Today - Clickable Card */}
                    <div
                        onClick={() => setShowActiveUsersModal(true)}
                        title="Click to view list of active users and their activity times today"
                        className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 shadow-2xs hover:shadow-md hover:border-indigo-400 hover:ring-2 hover:ring-indigo-100 transition-all cursor-pointer group"
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider group-hover:text-indigo-600 transition-colors truncate">
                                Active Users
                            </span>
                            <span className="p-1.5 sm:p-2 rounded-lg bg-indigo-50 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-all shadow-2xs shrink-0">
                                <UserIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                            </span>
                        </div>
                        {(() => {
                            const activeList = (stats.todayActiveUsersList && stats.todayActiveUsersList.length > 0)
                                ? stats.todayActiveUsersList
                                : deriveActiveUsersFromLogs(logs, userNamesMap);
                            const liveCount = activeList.filter(u => {
                                if (u.isLive || u.isCurrent) return true;
                                if (!u.lastActive) return false;
                                return (Date.now() - new Date(u.lastActive).getTime()) <= 15 * 60 * 1000;
                            }).length;
                            const totalUsersCount = activeList.length || stats.todayActiveUsers || 0;

                            return (
                                <>
                                    <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between">
                                        <div className="flex items-baseline gap-1 sm:gap-2">
                                            <span className="text-lg sm:text-2xl font-black text-indigo-600 tracking-tight">
                                                {totalUsersCount}
                                            </span>
                                            {liveCount > 0 && (
                                                <span className="text-3xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 rounded-full flex items-center gap-1 shadow-2xs">
                                                    <span className="relative flex h-1.5 w-1.5">
                                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
                                                    </span>
                                                    <span className="hidden sm:inline">{liveCount} live</span>
                                                    <span className="sm:hidden">{liveCount}</span>
                                                </span>
                                            )}
                                        </div>
                                        <span className="text-3xs font-semibold text-indigo-600 bg-indigo-50 px-1.5 sm:px-2 py-0.5 rounded-full group-hover:bg-indigo-100 transition-colors flex items-center gap-0.5">
                                            <span>List</span>
                                            <ChevronRightIcon className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                                        </span>
                                    </div>
                                    <p className="text-[11px] sm:text-xs text-slate-500 mt-1 flex items-center gap-1.5 truncate">
                                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${liveCount > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}></span>
                                        <span className="truncate">{liveCount > 0 ? `${liveCount} online` : `${totalUsersCount} active`}</span>
                                    </p>
                                </>
                            );
                        })()}
                    </div>

                    {/* Action Breakdown */}
                    <div className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 shadow-2xs hover:shadow-xs transition-shadow">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider truncate">Key Breakdown</span>
                            <span className="p-1.5 sm:p-2 rounded-lg bg-amber-50 text-amber-600 shrink-0">
                                <ShieldIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                            </span>
                        </div>
                        <div className="mt-1.5 sm:mt-2 flex items-center gap-1 sm:gap-2 flex-wrap text-[10px] sm:text-xs">
                            <span className="px-1.5 sm:px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold border border-emerald-100">
                                {stats.actions?.CREATE || 0} Creates
                            </span>
                            <span className="px-1.5 sm:px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold border border-blue-100">
                                {stats.actions?.UPDATE || 0} Updates
                            </span>
                            <span className="px-1.5 sm:px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold border border-rose-100">
                                {stats.actions?.DELETE || 0} Deletes
                            </span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-1 truncate">Data modifications</p>
                    </div>
                </div>

                {/* Category Navigation Tabs */}
                <div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto pb-px">
                    {[
                        { key: 'ALL', label: 'All Operations', count: stats.totalLogs },
                        { key: 'MUTATION', label: 'Data Changes (CRUD)', count: stats.categories?.MUTATION || 0 },
                        { key: 'APPROVAL', label: 'Approvals & Requests', count: stats.categories?.APPROVAL || 0 },
                        { key: 'AUTH', label: 'Logins & Auth', count: stats.categories?.AUTH || 0 },
                        { key: 'UI_CLICK', label: 'User Clicks & Actions', count: stats.categories?.UI_CLICK || 0 },
                        { key: 'SYSTEM', label: 'System & Backups', count: stats.categories?.SYSTEM || 0 }
                    ].map(tab => (
                        <button
                            key={tab.key}
                            onClick={() => {
                                setActiveCategory(tab.key);
                                if (tab.key === 'UI_CLICK') {
                                    setSelectedActions(['CLICK']);
                                } else if (selectedActions.length === 1 && selectedActions[0] === 'CLICK') {
                                    setSelectedActions(DEFAULT_NON_CLICK_ACTIONS);
                                }
                                setPage(1);
                            }}
                            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-2.5 text-xs font-semibold rounded-t-lg transition-all border-b-2 whitespace-nowrap ${
                                activeCategory === tab.key
                                    ? 'border-blue-600 text-blue-600 bg-white shadow-2xs font-bold'
                                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                            }`}
                        >
                            <span>{tab.label}</span>
                            {tab.count > 0 && (
                                <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
                                    activeCategory === tab.key
                                        ? 'bg-blue-100 text-blue-800'
                                        : 'bg-slate-200/70 text-slate-600'
                                }`}>
                                    {tab.count.toLocaleString()}
                                </span>
                            )}
                        </button>
                    ))}
                </div>

                {/* Filter Toolbar */}
                <div className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 shadow-2xs space-y-2.5 sm:space-y-3">
                    <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2 flex-1 min-w-0 flex-wrap sm:flex-nowrap w-full lg:w-auto">
                            {/* Search Input */}
                            <div className="relative w-full sm:flex-1 sm:min-w-[180px] sm:max-w-sm group">
                                <SearchIcon className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 group-focus-within:text-blue-500 transition-colors" />
                                <input
                                    type="text"
                                    placeholder="Search keyword, user, module..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    className="w-full pl-9 pr-8 py-2 text-xs bg-white border border-gray-200 hover:border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-gray-800 shadow-xs transition-all"
                                />
                                {searchTerm && (
                                    <button
                                        onClick={() => setSearchTerm('')}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                    >
                                        <XIcon className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>

                            {/* User & Module Filters Grid for mobile, inline for desktop */}
                            <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:w-auto sm:gap-2">
                                {/* Filter by User Dropdown Button */}
                                <div className="relative w-full sm:w-auto sm:min-w-[125px]" ref={userDropdownRef}>
                            <button
                                type="button"
                                onClick={() => {
                                    setOpenDropdown(prev => prev === 'user' ? null : 'user');
                                    setUserSearchText('');
                                }}
                                className={`w-full px-3.5 py-2 bg-white border rounded-xl text-xs font-semibold text-left flex items-center justify-between transition-all shadow-xs ${
                                    openDropdown === 'user'
                                        ? 'border-blue-500 ring-2 ring-blue-500/20 text-blue-700 bg-blue-50/20'
                                        : selectedUser !== 'ALL'
                                        ? 'border-blue-300 bg-blue-50/40 text-blue-700 font-bold'
                                        : 'border-gray-200 text-gray-700 hover:border-gray-300'
                                }`}
                            >
                                <span className="truncate">
                                    {selectedUser === 'ALL' ? 'All Users' : getUserLabel(selectedUser)}
                                </span>
                                <ChevronDownIcon className={`w-3.5 h-3.5 ml-1 text-gray-400 flex-shrink-0 transition-transform duration-200 ${openDropdown === 'user' ? 'rotate-180 text-blue-500' : ''}`} />
                            </button>

                            {openDropdown === 'user' && (
                                <div className="absolute z-50 left-0 right-0 sm:right-auto sm:w-76 md:w-80 mt-1.5 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-64 flex flex-col py-1 animate-in fade-in zoom-in-95 duration-150">
                                    {userOptions.length > 5 && (
                                        <div className="p-2 border-b border-gray-100">
                                            <input
                                                type="text"
                                                placeholder="Search user ID or name..."
                                                value={userSearchText}
                                                onChange={(e) => setUserSearchText(e.target.value)}
                                                onClick={(e) => e.stopPropagation()}
                                                className="w-full px-2.5 py-1 text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
                                            />
                                        </div>
                                    )}
                                    <div className="overflow-y-auto max-h-48 py-1">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedUser('ALL');
                                                setPage(1);
                                                setOpenDropdown(null);
                                            }}
                                            className={`w-full px-3.5 py-2 text-left text-xs transition-colors flex items-center justify-between ${
                                                selectedUser === 'ALL' ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-gray-50'
                                            }`}
                                        >
                                            <span>All Users</span>
                                            {selectedUser === 'ALL' && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                        </button>
                                        {userOptions
                                            .filter(u => {
                                                if (!userSearchText) return true;
                                                const q = userSearchText.toLowerCase();
                                                const uname = (u || '').toLowerCase();
                                                const name = (userNamesMap[u] || '').toLowerCase();
                                                return uname.includes(q) || name.includes(q);
                                            })
                                            .map(u => {
                                                const name = userNamesMap[u];
                                                const hasName = name && name.toLowerCase() !== u.toLowerCase();
                                                const isSelected = selectedUser === u;
                                                return (
                                                    <button
                                                        key={u}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedUser(u);
                                                            setPage(1);
                                                            setOpenDropdown(null);
                                                        }}
                                                        className={`w-full px-3.5 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                                                            isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-gray-50'
                                                        }`}
                                                    >
                                                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                                                            <span className={isSelected ? 'font-bold text-blue-800' : 'font-semibold text-slate-800'}>
                                                                {u}
                                                            </span>
                                                            {hasName && (
                                                                <span className={`text-2xs truncate ${isSelected ? 'text-blue-600' : 'text-slate-500 font-normal'}`}>
                                                                    ({name})
                                                                </span>
                                                            )}
                                                        </div>
                                                        {isSelected && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                    </button>
                                                );
                                            })}
                                    </div>
                                </div>
                            )}
                        </div>

                                {/* Filter by Module Dropdown Button */}
                                <div className="relative w-full sm:w-auto sm:min-w-[115px]" ref={moduleDropdownRef}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setOpenDropdown(prev => prev === 'module' ? null : 'module');
                                        setModuleSearchText('');
                                    }}
                                    className={`w-full px-3.5 py-2 bg-white border rounded-xl text-xs font-semibold text-left flex items-center justify-between transition-all shadow-xs ${
                                        openDropdown === 'module'
                                            ? 'border-blue-500 ring-2 ring-blue-500/20 text-blue-700 bg-blue-50/20'
                                            : selectedModule !== 'ALL'
                                            ? 'border-blue-300 bg-blue-50/40 text-blue-700 font-bold'
                                            : 'border-gray-200 text-gray-700 hover:border-gray-300'
                                    }`}
                                >
                                    <span className="truncate">
                                        {selectedModule === 'ALL' ? 'All Modules' : selectedModule}
                                    </span>
                                    <ChevronDownIcon className={`w-3.5 h-3.5 ml-1 text-gray-400 flex-shrink-0 transition-transform duration-200 ${openDropdown === 'module' ? 'rotate-180 text-blue-500' : ''}`} />
                                </button>

                                {openDropdown === 'module' && (
                                    <div className="absolute z-50 left-0 right-0 sm:right-auto sm:w-76 md:w-80 mt-1.5 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-64 flex flex-col py-1 animate-in fade-in zoom-in-95 duration-150">
                                        {moduleOptions.length > 6 && (
                                            <div className="p-2 border-b border-gray-100">
                                                <input
                                                    type="text"
                                                    placeholder="Search module..."
                                                    value={moduleSearchText}
                                                    onChange={(e) => setModuleSearchText(e.target.value)}
                                                    onClick={(e) => e.stopPropagation()}
                                                    className="w-full px-2.5 py-1 text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                />
                                            </div>
                                        )}
                                        <div className="overflow-y-auto max-h-48 py-1">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedModule('ALL');
                                                    setPage(1);
                                                    setOpenDropdown(null);
                                                }}
                                                className={`w-full px-3.5 py-2 text-left text-xs transition-colors flex items-center justify-between ${
                                                    selectedModule === 'ALL' ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-gray-50'
                                                }`}
                                            >
                                                <span>All Modules</span>
                                                {selectedModule === 'ALL' && <CheckIcon className="w-3.5 h-3.5 text-blue-600" />}
                                            </button>
                                            {moduleOptions
                                                .filter(m => !moduleSearchText || m.toLowerCase().includes(moduleSearchText.toLowerCase()))
                                                .map(m => (
                                                    <button
                                                        key={m}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedModule(m);
                                                            setPage(1);
                                                            setOpenDropdown(null);
                                                        }}
                                                        className={`w-full px-3.5 py-2 text-left text-xs transition-colors flex items-center justify-between ${
                                                            selectedModule === m ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-gray-50'
                                                        }`}
                                                    >
                                                        <span className="truncate">{m}</span>
                                                        {selectedModule === m && <CheckIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />}
                                                    </button>
                                                ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Filter by Action Dropdown Button (Multi-Selectable) */}
                        {(() => {
                            const isDefaultNoClicks =
                                selectedActions.includes('NO_CLICKS') ||
                                (selectedActions.length > 0 &&
                                !selectedActions.includes('CLICK') &&
                                actionOptions.filter(a => a !== 'CLICK').every(a => selectedActions.includes(a)));
                            const isAllSelected = selectedActions.length > 0 && !selectedActions.includes('NO_CLICKS') && actionOptions.every(a => selectedActions.includes(a));

                            return (
                                <div className="relative w-full sm:w-auto sm:min-w-[135px] flex-1 sm:flex-none" ref={actionDropdownRef}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setOpenDropdown(prev => prev === 'action' ? null : 'action');
                                            setActionSearchText('');
                                        }}
                                        className={`w-full px-3.5 py-2 bg-white border rounded-xl text-xs font-semibold text-left flex items-center justify-between transition-all shadow-xs ${
                                            openDropdown === 'action'
                                                ? 'border-blue-500 ring-2 ring-blue-500/20 text-blue-700 bg-blue-50/20'
                                                : isDefaultNoClicks
                                                ? 'border-indigo-300 bg-indigo-50/40 text-indigo-700 font-bold'
                                                : selectedActions.length > 0
                                                ? 'border-indigo-400 bg-indigo-50/60 text-indigo-800 font-bold'
                                                : 'border-gray-200 text-gray-700 hover:border-gray-300'
                                        }`}
                                    >
                                        <div className="flex items-center gap-1.5 truncate">
                                            {isDefaultNoClicks ? (
                                                <span className="truncate">All (Except Clicks)</span>
                                            ) : isAllSelected || selectedActions.length === 0 ? (
                                                <span className="truncate">All Actions</span>
                                            ) : selectedActions.length === 1 ? (
                                                <span className="truncate">{selectedActions[0]}</span>
                                            ) : (
                                                <>
                                                    <span className="truncate">Actions</span>
                                                    <span className="inline-flex items-center justify-center px-1.5 py-0.2 text-3xs font-black bg-indigo-600 text-white rounded-full">
                                                        {selectedActions.length}
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-1 ml-1 flex-shrink-0">
                                            {selectedActions.length > 0 && !isDefaultNoClicks && (
                                                <span
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setSelectedActions([]);
                                                        setPage(1);
                                                    }}
                                                    title="Clear actions"
                                                    className="p-0.5 rounded-md hover:bg-indigo-100 text-indigo-500 hover:text-indigo-700 transition-colors cursor-pointer"
                                                >
                                                    <XIcon className="w-3 h-3" />
                                                </span>
                                            )}
                                            <ChevronDownIcon className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${openDropdown === 'action' ? 'rotate-180 text-blue-500' : ''}`} />
                                        </div>
                                    </button>

                                    {openDropdown === 'action' && (
                                        <div className="absolute z-50 left-0 w-76 sm:w-80 max-w-[calc(100vw-2rem)] mt-1.5 bg-white border border-gray-100 rounded-xl shadow-2xl max-h-84 flex flex-col py-1 animate-in fade-in zoom-in-95 duration-150">
                                            {/* Header with Quick Select Actions */}
                                            <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between gap-2 bg-slate-50/80 rounded-t-xl">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="text-xs font-bold text-slate-800 whitespace-nowrap">
                                                        Actions
                                                    </span>
                                                    <span className="text-3xs font-semibold text-slate-400 whitespace-nowrap">
                                                        ({selectedActions.length === 0 ? actionOptions.length : selectedActions.includes('NO_CLICKS') ? actionOptions.filter(a => a !== 'CLICK').length : selectedActions.length}/{actionOptions.length})
                                                    </span>
                                                </div>
                                                <div className="flex items-center p-0.5 bg-slate-100/90 rounded-lg border border-slate-200/80 gap-0.5 shrink-0">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedActions(['NO_CLICKS']);
                                                            setPage(1);
                                                        }}
                                                        title="Select all actions except clicks (Default)"
                                                        className={`text-2xs px-2 py-0.5 rounded-md font-semibold transition-all whitespace-nowrap ${
                                                            isDefaultNoClicks
                                                                ? 'bg-white text-indigo-700 shadow-2xs font-bold'
                                                                : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                                        }`}
                                                    >
                                                        No Clicks
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedActions([...actionOptions]);
                                                            setPage(1);
                                                        }}
                                                        title="Select all actions including clicks"
                                                        className={`text-2xs px-2 py-0.5 rounded-md font-semibold transition-all whitespace-nowrap ${
                                                            isAllSelected
                                                                ? 'bg-white text-blue-700 shadow-2xs font-bold'
                                                                : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                                                        }`}
                                                    >
                                                        All
                                                    </button>
                                                    {selectedActions.length > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setSelectedActions([]);
                                                                setPage(1);
                                                            }}
                                                            title="Clear all selected actions"
                                                            className="text-2xs px-2 py-0.5 rounded-md font-semibold text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition-all whitespace-nowrap"
                                                        >
                                                            Clear
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Action Search if more than 5 */}
                                            {actionOptions.length > 5 && (
                                                <div className="p-2 border-b border-gray-100">
                                                    <input
                                                        type="text"
                                                        placeholder="Search actions..."
                                                        value={actionSearchText}
                                                        onChange={(e) => setActionSearchText(e.target.value)}
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="w-full px-2.5 py-1 text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
                                                    />
                                                </div>
                                            )}

                                            {/* Checkbox Options List */}
                                            <div className="overflow-y-auto max-h-56 p-1 space-y-0.5">
                                                {actionOptions
                                                    .filter(a => !actionSearchText || a.toLowerCase().includes(actionSearchText.toLowerCase()))
                                                    .map(act => {
                                                        const isSelected = selectedActions.length === 0
                                                            ? true
                                                            : selectedActions.includes('NO_CLICKS')
                                                            ? act !== 'CLICK'
                                                            : selectedActions.includes(act);
                                                        const count = stats.actions?.[act] || 0;
                                                        const isClick = act === 'CLICK';
                                                        return (
                                                            <button
                                                                key={act}
                                                                type="button"
                                                                onClick={() => toggleAction(act)}
                                                                className={`w-full px-2.5 py-1.5 text-left text-xs transition-colors rounded-lg flex items-center justify-between ${
                                                                    isSelected
                                                                        ? isClick
                                                                            ? 'bg-slate-100 text-slate-900 font-semibold'
                                                                            : 'bg-indigo-50 text-indigo-900 font-semibold'
                                                                        : 'text-gray-700 hover:bg-gray-50'
                                                                }`}
                                                            >
                                                                <div className="flex items-center gap-2 truncate">
                                                                    <div className={`w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors ${
                                                                        isSelected
                                                                            ? isClick
                                                                                ? 'bg-slate-700 border-slate-700 text-white'
                                                                                : 'bg-indigo-600 border-indigo-600 text-white'
                                                                            : 'border-gray-300 bg-white'
                                                                    }`}>
                                                                        {isSelected && <CheckIcon className="w-2.5 h-2.5 stroke-[3]" />}
                                                                    </div>
                                                                    <span className="truncate">{act}</span>
                                                                    {isClick && (
                                                                        <span className="text-3xs px-1 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200">
                                                                            UI
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {count > 0 && (
                                                                    <span className={`text-3xs font-medium px-1.5 py-0.5 rounded-full ${
                                                                        isSelected ? 'bg-indigo-200/70 text-indigo-800' : 'bg-gray-100 text-gray-500'
                                                                    }`}>
                                                                        {count}
                                                                    </span>
                                                                )}
                                                            </button>
                                                        );
                                                    })}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })()}

                        </div>

                        {/* Date Preset Buttons in a Single Line */}
                        <div className="flex items-center justify-start sm:justify-end gap-1 flex-nowrap shrink-0 overflow-x-auto py-0.5 w-full sm:w-auto hide-scrollbar">
                            {[
                                { key: 'ALL', label: 'All Time' },
                                { key: 'TODAY', label: 'Today' },
                                { key: 'YESTERDAY', label: 'Yesterday' },
                                { key: '7DAYS', label: '7 Days' },
                                { key: '30DAYS', label: '30 Days' },
                                { key: 'CUSTOM', label: 'Custom' }
                            ].map(btn => (
                                <button
                                    key={btn.key}
                                    onClick={() => setDatePreset(btn.key)}
                                    className={`px-2.5 py-1.5 text-2xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                                        datePreset === btn.key
                                            ? 'bg-blue-600 text-white shadow-xs font-bold'
                                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-800'
                                    }`}
                                >
                                    {btn.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Active Filter Tags */}
                    {(() => {
                        const hasSearch = Boolean(searchTerm.trim());
                        const hasUser = selectedUser !== 'ALL';
                        const hasModule = selectedModule !== 'ALL';

                        const hasAnyFilter = hasSearch || hasUser || hasModule;
                        if (!hasAnyFilter) return null;

                        return (
                            <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 flex-wrap text-2xs">
                                <span className="text-slate-400 font-medium">Active:</span>
                                {hasSearch && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                                        Keyword: "{searchTerm}"
                                        <button type="button" onClick={() => setSearchTerm('')} className="hover:text-blue-900">
                                            <XIcon className="w-2.5 h-2.5" />
                                        </button>
                                    </span>
                                )}
                                {hasUser && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                                        User: {getUserLabel(selectedUser)}
                                        <button type="button" onClick={() => setSelectedUser('ALL')} className="hover:text-blue-900">
                                            <XIcon className="w-2.5 h-2.5" />
                                        </button>
                                    </span>
                                )}
                                {hasModule && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                                        Module: {selectedModule}
                                        <button type="button" onClick={() => setSelectedModule('ALL')} className="hover:text-blue-900">
                                            <XIcon className="w-2.5 h-2.5" />
                                        </button>
                                    </span>
                                )}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchTerm('');
                                        setSelectedUser('ALL');
                                        setSelectedModule('ALL');
                                        setSelectedActions(DEFAULT_NON_CLICK_ACTIONS);
                                        setPage(1);
                                    }}
                                    className="text-slate-500 hover:text-rose-600 hover:underline font-medium ml-1"
                                >
                                    Reset all
                                </button>
                            </div>
                        );
                    })()}

                    {/* Custom Date Range Picker when CUSTOM is selected */}
                    {datePreset === 'CUSTOM' && (
                        <div className="pt-2 border-t border-slate-100 flex items-center gap-3 text-xs">
                            <span className="text-slate-500 font-medium">From:</span>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(e) => setStartDate(e.target.value)}
                                className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                            <span className="text-slate-500 font-medium">To:</span>
                            <input
                                type="date"
                                value={endDate}
                                onChange={(e) => setEndDate(e.target.value)}
                                className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                            {(startDate || endDate) && (
                                <button
                                    onClick={() => {
                                        setStartDate('');
                                        setEndDate('');
                                        setDatePreset('ALL');
                                    }}
                                    className="text-xs text-rose-600 hover:underline ml-2"
                                >
                                    Clear dates
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Logs Table Card */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                            <thead>
                                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-2xs">
                                    <th className="py-3 px-4 w-36">Time</th>
                                    <th className="py-3 px-4 w-44">User</th>
                                    <th className="py-3 px-4 w-32">Module</th>
                                    <th className="py-3 px-4 w-28">Action</th>
                                    <th className="py-3 px-4">Operation Description</th>
                                    <th className="py-3 px-4 w-32">IP Address</th>
                                    <th className="py-3 px-4 w-20 text-center">Inspect</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700 font-normal">
                                {isLoading ? (
                                    <tr>
                                        <td colSpan={7} className="py-16 text-center text-slate-400">
                                            <div className="inline-flex items-center gap-2">
                                                <RefreshIcon className="w-5 h-5 animate-spin text-blue-600" />
                                                <span className="font-medium text-sm">Loading activity logs...</span>
                                            </div>
                                        </td>
                                    </tr>
                                ) : logs.length === 0 ? (
                                    <tr>
                                        <td colSpan={7} className="py-16 text-center text-slate-400">
                                            <div className="max-w-xs mx-auto space-y-2">
                                                <ActivityLogIcon className="w-10 h-10 mx-auto text-slate-300" />
                                                <p className="font-semibold text-slate-700">No logs found</p>
                                                <p className="text-xs text-slate-500">
                                                    No activities match your current filter settings. Try clearing search or date filters.
                                                </p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    logs.map((log) => {
                                        const dateObj = new Date(log.timestamp);
                                        const fullDate = dateObj.toLocaleString();
                                        const action = getLogAction(log);
                                        const module = getLogModule(log);
                                        const filledFields = getLogFilledFields(log);

                                        return (
                                            <tr key={log._id} className="hover:bg-slate-50/80 transition-colors">
                                                {/* Time */}
                                                <td className="py-3 px-4 whitespace-nowrap">
                                                    <div className="font-semibold text-slate-800">
                                                        {formatTimeAgo(log.timestamp)}
                                                    </div>
                                                    <div className="text-3xs text-slate-400 font-mono" title={fullDate}>
                                                        {dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                                    </div>
                                                </td>

                                                {/* User */}
                                                <td className="py-3 px-4">
                                                    <div className="flex items-center gap-2">
                                                        <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-xs flex-shrink-0">
                                                            {(log.username || 'U')[0].toUpperCase()}
                                                        </div>
                                                        <div className="min-w-0">
                                                            <div className="font-semibold text-slate-800 truncate">
                                                                {log.displayName || log.username}
                                                            </div>
                                                            <div className="text-3xs text-slate-400 truncate">
                                                                @{log.username} {log.userRole ? `• ${log.userRole}` : ''}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>

                                                {/* Module */}
                                                <td className="py-3 px-4 whitespace-nowrap">
                                                    {getModuleBadge(module)}
                                                </td>

                                                {/* Action */}
                                                <td className="py-3 px-4 whitespace-nowrap">
                                                    {getActionBadge(action, log.actionCategory)}
                                                </td>

                                                {/* Description & Inserted/Filled Fields */}
                                                <td className="py-3 px-4 min-w-[280px]">
                                                    <div className="font-semibold text-slate-800 text-xs leading-relaxed">
                                                        {formatLogDescription(log.description, log)}
                                                    </div>
                                                    {filledFields.length > 0 && (
                                                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                                            <span className={`text-[10px] uppercase font-bold tracking-wider ${
                                                                (action === 'REVISED' || action === 'REVISE') ? 'text-violet-600' : (action === 'UPDATE' || action === 'UPDATE_ORIGINAL') ? 'text-amber-600' : (action === 'DELETE' || action === 'DELETE_REVISION') ? 'text-rose-600' : 'text-slate-400'
                                                            }`}>
                                                                {['APPROVE', 'ACCEPT', 'CLOSE', 'CARD OPEN', 'CARD CLOSE', 'CARD CLOSE (NO SAVE)', 'CLICK'].includes(action) ? 'Details:' : action === 'REJECT' ? 'Reason:' : (action === 'REVISED' || action === 'REVISE') ? 'Revision:' : (action === 'UPDATE' || action === 'UPDATE_ORIGINAL') ? 'Changes:' : (action === 'DELETE' || action === 'DELETE_REVISION') ? 'Deleted Record:' : 'Fields:'}
                                                            </span>
                                                            {filledFields.slice(0, 5).map((f, i) => (
                                                                <span
                                                                    key={i}
                                                                    title={`${f.label}: ${f.oldValue ? `${f.oldValue} ➔ ` : ''}${f.value}`}
                                                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium max-w-[280px] truncate shadow-2xs ${
                                                                        (action === 'REVISED' || action === 'REVISE')
                                                                            ? 'bg-violet-50/90 border border-violet-200/80 text-violet-950'
                                                                            : (action === 'UPDATE' || action === 'UPDATE_ORIGINAL')
                                                                            ? 'bg-amber-50/90 border border-amber-200/80 text-amber-950'
                                                                            : (action === 'DELETE' || action === 'DELETE_REVISION')
                                                                            ? 'bg-rose-50/90 border border-rose-200/80 text-rose-950'
                                                                            : 'bg-blue-50/90 border border-blue-200/80 text-blue-900'
                                                                    }`}
                                                                >
                                                                    <span className={`font-medium text-[10px] ${(action === 'REVISED' || action === 'REVISE') ? 'text-violet-700' : (action === 'UPDATE' || action === 'UPDATE_ORIGINAL') ? 'text-amber-700' : (action === 'DELETE' || action === 'DELETE_REVISION') ? 'text-rose-700' : 'text-blue-600'}`}>{f.label}:</span>
                                                                    {(action === 'UPDATE' || action === 'UPDATE_ORIGINAL' || action === 'REVISED' || action === 'REVISE') && f.oldValue ? (
                                                                        <span className="flex items-center gap-1 text-[10px] truncate">
                                                                            <span className="line-through text-slate-400 font-normal">{f.oldValue}</span>
                                                                            <span className={`font-bold ${(action === 'REVISED' || action === 'REVISE') ? 'text-violet-600' : 'text-amber-600'}`}>➔</span>
                                                                            <span className="font-bold text-slate-800">{f.value}</span>
                                                                        </span>
                                                                    ) : (
                                                                        <span className="font-semibold text-slate-800 text-[10px] truncate">{f.value}</span>
                                                                    )}
                                                                </span>
                                                            ))}
                                                            {filledFields.length > 5 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setSelectedLog(log)}
                                                                    className={`cursor-pointer text-[10px] font-bold px-1.5 py-0.5 rounded border transition-colors ${
                                                                        (action === 'REVISED' || action === 'REVISE')
                                                                            ? 'text-violet-700 hover:text-violet-900 bg-violet-50 hover:bg-violet-100 border-violet-200'
                                                                            : (action === 'UPDATE' || action === 'UPDATE_ORIGINAL')
                                                                            ? 'text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 border-amber-200'
                                                                            : 'text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 border-blue-200'
                                                                    }`}
                                                                    title="Click to view all fields in inspector"
                                                                >
                                                                    +{filledFields.length - 5} more
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                    {log.path && (
                                                        <div className="text-3xs text-slate-400 font-mono mt-1 truncate flex items-center gap-1.5">
                                                            <span className="px-1 py-0.2 bg-slate-100 rounded text-slate-600 font-semibold">{log.method}</span>
                                                            <span>{log.path}</span>
                                                        </div>
                                                    )}
                                                </td>

                                                {/* IP Address & Status */}
                                                <td className="py-3 px-4 whitespace-nowrap">
                                                    <div className="font-mono text-xs text-slate-600">
                                                        {log.ip ? String(log.ip).split(',')[0].trim().replace(/^::ffff:/i, '') : '—'}
                                                    </div>
                                                    {log.status === 'FAILED' ? (
                                                        <span className="inline-flex items-center gap-1 text-3xs font-semibold text-rose-600">
                                                            <XIcon className="w-3 h-3" /> Failed
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 text-3xs font-semibold text-emerald-600">
                                                            <CheckIcon className="w-3 h-3" /> Success
                                                        </span>
                                                    )}
                                                </td>

                                                {/* Inspect Action */}
                                                <td className="py-3 px-4 text-center whitespace-nowrap">
                                                    <button
                                                        onClick={() => setSelectedLog(log)}
                                                        title="Inspect full details"
                                                        className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                                                    >
                                                        <EyeIcon className="w-4 h-4" />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                    <div className="hidden md:block">
                        <TableScrollNav count={logs.length} />
                    </div>

                    {/* Mobile Card List View */}
                    <div className="block md:hidden space-y-3 p-3 bg-slate-50/50">
                        {isLoading ? (
                            <div className="py-12 text-center text-slate-400">
                                <RefreshIcon className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
                                <span className="font-medium text-xs">Loading activity logs...</span>
                            </div>
                        ) : logs.length === 0 ? (
                            <div className="py-12 px-4 text-center text-slate-400">
                                <ActivityLogIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                                <p className="font-bold text-slate-700 text-xs">No logs found</p>
                                <p className="text-[11px] text-slate-400 mt-1">Try adjusting search or filter settings</p>
                            </div>
                        ) : (
                            logs.map((log) => {
                                const dateObj = new Date(log.timestamp);
                                const fullDate = dateObj.toLocaleString();
                                const action = getLogAction(log);
                                const module = getLogModule(log);
                                const filledFields = getLogFilledFields(log);

                                return (
                                    <div
                                        key={log._id}
                                        onClick={() => setSelectedLog(log)}
                                        className="bg-white rounded-xl p-3.5 border border-slate-200/90 shadow-2xs space-y-2.5 hover:border-blue-300 hover:shadow-xs active:scale-[0.99] transition-all cursor-pointer"
                                    >
                                        {/* Card Header: User Avatar & Name + Relative Time */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                                                    {(log.displayName || log.username || 'U')[0].toUpperCase()}
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="font-bold text-slate-800 text-xs sm:text-sm leading-snug truncate">
                                                        {log.displayName || log.username}
                                                    </div>
                                                    <div className="text-[11px] text-slate-400 truncate">
                                                        @{log.username} {log.userRole ? `• ${log.userRole}` : ''}
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <span className="text-xs font-semibold text-slate-700 block">
                                                    {formatTimeAgo(log.timestamp)}
                                                </span>
                                                <span className="text-[10px] text-slate-400 font-mono">
                                                    {dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Module, Action & Status Badges */}
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                                {module}
                                            </span>
                                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold ${
                                                action === 'CREATE' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                                                action === 'UPDATE' || action === 'UPDATE_ORIGINAL' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                                                action === 'DELETE' || action === 'DELETE_REVISION' ? 'bg-rose-50 text-rose-700 border border-rose-200' :
                                                action === 'REVISE' || action === 'REVISED' ? 'bg-violet-50 text-violet-700 border border-violet-200' :
                                                action === 'CLICK' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                                                'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                            }`}>
                                                {action}
                                            </span>
                                            {log.status === 'FAILED' ? (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                                    <XIcon className="w-3 h-3" /> Failed
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                    <CheckIcon className="w-3 h-3" /> Success
                                                </span>
                                            )}
                                        </div>

                                        {/* Operation Description */}
                                        <div className="p-2.5 bg-slate-50/90 rounded-lg text-slate-800 font-semibold text-xs border border-slate-100 leading-relaxed">
                                            {formatLogDescription(log.description, log)}
                                        </div>

                                        {/* Changed / Filled Fields */}
                                        {filledFields.length > 0 && (
                                            <div className="flex flex-wrap items-center gap-1 text-[11px]">
                                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-0.5">
                                                    {['APPROVE', 'ACCEPT', 'CLOSE', 'CARD OPEN', 'CARD CLOSE', 'CARD CLOSE (NO SAVE)', 'CLICK'].includes(action) ? 'Details:' : action === 'REJECT' ? 'Reason:' : (action === 'REVISED' || action === 'REVISE') ? 'Revision:' : (action === 'UPDATE' || action === 'UPDATE_ORIGINAL') ? 'Changes:' : (action === 'DELETE' || action === 'DELETE_REVISION') ? 'Deleted:' : 'Fields:'}
                                                </span>
                                                {filledFields.slice(0, 3).map((f, i) => (
                                                    <span
                                                        key={i}
                                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] sm:text-[11px] font-medium bg-slate-100/90 border border-slate-200/80 text-slate-700 max-w-full truncate"
                                                    >
                                                        <span className="text-slate-400 font-normal">{f.label}:</span>
                                                        {f.oldValue ? (
                                                            <span className="flex items-center gap-1 truncate font-semibold">
                                                                <span className="line-through text-slate-400 font-normal">{f.oldValue}</span>
                                                                <span className="text-slate-400">➔</span>
                                                                <span className="text-slate-900">{f.value}</span>
                                                            </span>
                                                        ) : (
                                                            <span className="font-semibold text-slate-800 truncate">{f.value}</span>
                                                        )}
                                                    </span>
                                                ))}
                                                {filledFields.length > 3 && (
                                                    <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                                        +{filledFields.length - 3} more
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {/* Card Footer: IP Address & Inspect Action */}
                                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                                            <span className="font-mono text-[11px] text-slate-400">
                                                IP: {log.ip ? String(log.ip).split(',')[0].trim().replace(/^::ffff:/i, '') : '—'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setSelectedLog(log);
                                                }}
                                                className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-700 bg-blue-50/80 hover:bg-blue-100 px-2.5 py-1 rounded-lg border border-blue-200/60 transition-colors"
                                            >
                                                <EyeIcon className="w-3.5 h-3.5" />
                                                <span>Inspect</span>
                                            </button>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                    <div className="hidden md:block">
                        <TableScrollNav count={logs.length} />
                    </div>

                    {/* Pagination Footer */}
                    <div className="bg-slate-50 px-4 sm:px-6 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
                        <div className="flex items-center gap-2">
                            <span>Showing {logs.length > 0 ? (page - 1) * limit + 1 : 0} to {Math.min(page * limit, totalLogs)} of {totalLogs.toLocaleString()} entries</span>
                            <span className="text-slate-300">|</span>
                            <span>Rows per page:</span>
                            <div className="relative inline-flex items-center" ref={limitRef}>
                                <button
                                    type="button"
                                    onClick={() => setOpenDropdown(prev => prev === 'limit' ? null : 'limit')}
                                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg border bg-white flex items-center gap-1.5 transition-all shadow-xs ${
                                        openDropdown === 'limit'
                                            ? 'border-blue-500 ring-2 ring-blue-500/20 text-blue-700'
                                            : 'border-gray-200 text-gray-700 hover:border-gray-300'
                                    }`}
                                >
                                    <span>{limit}</span>
                                    <ChevronDownIcon className={`w-3 h-3 text-gray-400 transition-transform duration-200 ${openDropdown === 'limit' ? 'rotate-180 text-blue-500' : ''}`} />
                                </button>
                                {openDropdown === 'limit' && (
                                    <div className="absolute bottom-full mb-1 left-0 w-20 bg-white border border-gray-100 rounded-xl shadow-xl py-1 z-50 animate-in fade-in zoom-in-95 duration-150">
                                        {[25, 50, 100].map(cnt => (
                                            <button
                                                key={cnt}
                                                type="button"
                                                onClick={() => {
                                                    setLimit(cnt);
                                                    setPage(1);
                                                    setOpenDropdown(null);
                                                }}
                                                className={`w-full px-2.5 py-1.5 text-left text-xs transition-colors flex items-center justify-between ${
                                                    limit === cnt ? 'bg-blue-50 text-blue-700 font-bold' : 'text-gray-700 hover:bg-gray-50'
                                                }`}
                                            >
                                                <span>{cnt}</span>
                                                {limit === cnt && <CheckIcon className="w-3 h-3 text-blue-600" />}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <button
                                onClick={() => setPage(p => Math.max(1, p - 1))}
                                disabled={page <= 1}
                                className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-600"
                            >
                                <ChevronLeftIcon className="w-4 h-4" />
                            </button>
                            <span className="px-3 py-1 font-semibold text-slate-800 bg-white border border-slate-200 rounded">
                                Page {page} of {totalPages}
                            </span>
                            <button
                                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                disabled={page >= totalPages}
                                className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-600"
                            >
                                <ChevronRightIcon className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>

                {/* Mobile bottom buffer to ensure all cards scroll completely clear of mobile browser address bar */}
                <div className="h-10 md:hidden pointer-events-none" aria-hidden="true" />
            </div>

            {/* Inspection Modal */}
            {selectedLog && typeof document !== 'undefined' && document.body && createPortal(
                (() => {
                    const modalAction = getLogAction(selectedLog);
                    const modalModule = getLogModule(selectedLog);
                    const modalFilledFields = getLogFilledFields(selectedLog);
                    const cleanPayload = getCleanDetails(selectedLog.details);

                    return (
                        <div
                            className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200"
                            onClick={(e) => { if (e.target === e.currentTarget) setSelectedLog(null); }}
                        >
                            <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[85vh] sm:max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden ring-1 ring-black/5 animate-in zoom-in-95 duration-150" onClick={(e) => e.stopPropagation()}>
                                {/* Modal Header */}
                                <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                                <div className="flex items-center gap-3">
                                    <div className="p-2 rounded-lg bg-blue-100 text-blue-700 shrink-0">
                                        <ActivityLogIcon className="w-5 h-5" />
                                    </div>
                                    <div className="min-w-0">
                                        <h3 className="font-bold text-slate-800 text-sm sm:text-base truncate">Operation Detail & Insertion Inspector</h3>
                                        <p className="text-3xs sm:text-xs text-slate-500 font-mono truncate">Log ID: {selectedLog._id}</p>
                                    </div>
                                </div>
                                <button
                                    onClick={() => setSelectedLog(null)}
                                    className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60"
                                >
                                    <XIcon className="w-5 h-5" />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div className="p-4 sm:p-6 overflow-y-auto space-y-3.5 sm:space-y-4 text-xs">
                                {/* Basic Meta Grid */}
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3 bg-slate-50 p-3 sm:p-4 rounded-xl border border-slate-200">
                                    <div>
                                        <span className="text-slate-400 font-semibold block text-3xs uppercase">Timestamp</span>
                                        <span className="text-slate-800 font-mono font-medium">{new Date(selectedLog.timestamp).toLocaleString()}</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-400 font-semibold block text-3xs uppercase">User</span>
                                        <span className="text-slate-800 font-semibold">{selectedLog.displayName || selectedLog.username} (@{selectedLog.username})</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-400 font-semibold block text-3xs uppercase">Role</span>
                                        <span className="text-slate-800 font-medium">{selectedLog.userRole || 'N/A'}</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-400 font-semibold block text-3xs uppercase">Module</span>
                                        <span className="text-slate-800 font-semibold">{modalModule}</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-400 font-semibold block text-3xs uppercase">Action Type</span>
                                        <div className="mt-0.5">{getActionBadge(modalAction, selectedLog.actionCategory)}</div>
                                    </div>
                                    <div>
                                        <span className="text-slate-400 font-semibold block text-3xs uppercase">IP Address</span>
                                        <span className="text-slate-800 font-mono">{selectedLog.ip ? String(selectedLog.ip).split(',')[0].trim().replace(/^::ffff:/i, '') : '—'}</span>
                                    </div>
                                </div>

                                {/* Detailed Operation Description */}
                                <div>
                                    <div className="flex items-center gap-1.5 mb-1.5">
                                        <FileTextIcon className="w-4 h-4 text-blue-600" />
                                        <h4 className="text-xs font-bold text-slate-700">Detailed Operation Description</h4>
                                    </div>
                                    <div className="p-3.5 bg-blue-50/60 rounded-xl text-slate-800 font-semibold text-xs border border-blue-100 leading-relaxed">
                                        {formatLogDescription(selectedLog.description, selectedLog)}
                                    </div>
                                </div>

                                {/* Inserted & Filled Fields Section */}
                                {modalFilledFields.length > 0 ? (
                                    <div>
                                        <div className="flex items-center justify-between mb-2">
                                            <div className="flex items-center gap-2">
                                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                                                <h4 className="text-xs font-bold text-slate-700">
                                                    {(modalAction === 'REVISED' || modalAction === 'REVISE') ? 'Modified / Revised Fields' : (modalAction === 'UPDATE' || modalAction === 'UPDATE_ORIGINAL') ? 'Modified / Updated Fields' : ['APPROVE', 'ACCEPT', 'REJECT', 'CLOSE', 'CARD OPEN', 'CARD CLOSE', 'CLICK'].includes(modalAction) ? 'Operation Details' : 'Inserted & Filled Fields'} ({modalFilledFields.length} field{modalFilledFields.length > 1 ? 's' : ''})
                                                </h4>
                                            </div>
                                            <span className="text-3xs font-medium text-slate-400">
                                                {modalAction === 'CLICK' ? 'Captured from target record & interaction' : 'Captured from submitted form / request'}
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                                            {modalFilledFields.map((item, idx) => (
                                                <div key={idx} className="bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs flex flex-col justify-between">
                                                    <div className="flex items-center justify-between gap-1 mb-1">
                                                        <span className="text-xs font-semibold text-slate-700">{item.label}</span>
                                                        <span className="text-3xs font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">{item.field}</span>
                                                    </div>
                                                    {(modalAction === 'UPDATE' || modalAction === 'UPDATE_ORIGINAL' || modalAction === 'REVISED' || modalAction === 'REVISE') && item.oldValue ? (
                                                        <div className="flex items-center gap-1.5 font-mono text-xs flex-wrap">
                                                            <span className="line-through text-rose-500 bg-rose-50 px-2 py-0.5 rounded border border-rose-100">{item.oldValue}</span>
                                                            <span className={`${(modalAction === 'REVISED' || modalAction === 'REVISE') ? 'text-violet-600' : 'text-amber-600'} font-bold`}>➔</span>
                                                            <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">{item.value}</span>
                                                        </div>
                                                    ) : (
                                                        <div className="font-mono text-xs font-bold text-slate-900 break-words bg-slate-50 px-2 py-1 rounded border border-slate-100">
                                                            {item.value}
                                                        </div>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-slate-500 text-xs italic">
                                        No specific form insertion fields recorded for this action.
                                    </div>
                                )}

                                {/* Technical Details / Raw Snapshot */}
                                <div>
                                    <div className="flex items-center justify-between mb-1.5">
                                        <h4 className="text-xs font-bold text-slate-700">Raw Payload Snapshot & Context</h4>
                                        <button
                                            onClick={() => {
                                                navigator.clipboard.writeText(JSON.stringify(cleanPayload, null, 2));
                                                if (addNotification) addNotification('Copied details to clipboard', 'info');
                                            }}
                                            className="inline-flex items-center gap-1 text-3xs text-blue-600 hover:text-blue-700 hover:underline font-semibold"
                                        >
                                            <ClipboardIcon className="w-3.5 h-3.5" />
                                            Copy JSON
                                        </button>
                                    </div>
                                    <pre className="p-4 bg-slate-900 text-emerald-400 rounded-xl font-mono text-2xs overflow-x-auto max-h-48 leading-relaxed">
                                        {JSON.stringify(cleanPayload, null, 2)}
                                    </pre>
                                </div>

                                {/* Client & Request Info */}
                                <div className="pt-2 border-t border-slate-200 text-3xs text-slate-500 font-mono space-y-1">
                                    <div>HTTP Method: <span className="text-slate-700 font-bold">{selectedLog.method || 'N/A'}</span> | Route: <span className="text-slate-700 font-bold">{selectedLog.path || 'N/A'}</span></div>
                                    <div className="truncate">User Agent: {selectedLog.userAgent || 'N/A'}</div>
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div className="px-6 py-3 border-t border-slate-200 flex justify-end bg-slate-50">
                                <button
                                    onClick={() => setSelectedLog(null)}
                                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                                >
                                    Close
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })(),
            document.body
        )}

            {/* Clear Logs Confirmation Modal */}
            {showClearModal && typeof document !== 'undefined' && document.body && createPortal(
                <div
                    className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200"
                    onClick={(e) => { if (e.target === e.currentTarget) setShowClearModal(false); }}
                >
                    <div className="bg-white rounded-2xl max-w-md w-full p-4 sm:p-6 shadow-2xl border border-slate-200 space-y-4 ring-1 ring-black/5 animate-in zoom-in-95 duration-150" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-3 text-rose-600">
                            <div className="p-2.5 rounded-full bg-rose-100">
                                <TrashIcon className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-base font-bold text-slate-800">Clear Activity Logs</h3>
                                <p className="text-xs text-slate-500">Purge historical log records from database</p>
                            </div>
                        </div>

                        <div className="space-y-3 text-xs text-slate-700">
                            <label className="block font-semibold">Select Purge Scope:</label>
                            <div className="space-y-2">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="radio"
                                        name="purgeScope"
                                        checked={!clearAllConfirm}
                                        onChange={() => setClearAllConfirm(false)}
                                        className="text-blue-600 focus:ring-blue-500"
                                    />
                                    <span>Delete logs older than:</span>
                                    <div className="relative inline-block group">
                                        <select
                                            value={clearOlderThan}
                                            onChange={(e) => setClearOlderThan(e.target.value)}
                                            disabled={clearAllConfirm}
                                            className="appearance-none bg-white border border-gray-200 hover:border-gray-300 text-gray-700 rounded-lg py-1 pl-2.5 pr-7 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 shadow-xs transition-all cursor-pointer disabled:opacity-50"
                                        >
                                            <option value="7">7 Days</option>
                                            <option value="30">30 Days</option>
                                            <option value="60">60 Days</option>
                                            <option value="90">90 Days</option>
                                        </select>
                                        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2 text-gray-400 group-hover:text-gray-600 transition-colors">
                                            <ChevronDownIcon className="w-3 h-3" />
                                        </div>
                                    </div>
                                </label>

                                <label className="flex items-center gap-2 cursor-pointer text-rose-600 font-semibold">
                                    <input
                                        type="radio"
                                        name="purgeScope"
                                        checked={clearAllConfirm}
                                        onChange={() => setClearAllConfirm(true)}
                                        className="text-rose-600 focus:ring-rose-500"
                                    />
                                    <span>Purge ALL logs completely (Cannot be undone)</span>
                                </label>
                            </div>
                        </div>

                        <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
                            <button
                                onClick={() => {
                                    setShowClearModal(false);
                                    setClearAllConfirm(false);
                                }}
                                disabled={isClearing}
                                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleClearLogs}
                                disabled={isClearing}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 disabled:opacity-50"
                            >
                                {isClearing ? (
                                    <>
                                        <RefreshIcon className="w-3.5 h-3.5 animate-spin" />
                                        Clearing...
                                    </>
                                ) : (
                                    'Confirm & Purge'
                                )}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Active Users Today Modal */}
            {showActiveUsersModal && typeof document !== 'undefined' && document.body && createPortal(
                <div
                    className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200"
                    onClick={(e) => { if (e.target === e.currentTarget) setShowActiveUsersModal(false); }}
                >
                    <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden ring-1 ring-black/5 animate-in zoom-in-95 duration-150" onClick={(e) => e.stopPropagation()}>
                        {/* Modal Header */}
                        {(() => {
                            const activeList = (stats.todayActiveUsersList && stats.todayActiveUsersList.length > 0)
                                ? stats.todayActiveUsersList
                                : deriveActiveUsersFromLogs(logs, userNamesMap);

                            const liveCount = activeList.filter(u => {
                                if (u.isLive || u.isCurrent) return true;
                                if (!u.lastActive) return false;
                                return (Date.now() - new Date(u.lastActive).getTime()) <= 15 * 60 * 1000;
                            }).length;
                            const totalCount = activeList.length || stats.todayActiveUsers || 0;

                            return (
                                <div className="px-6 py-4.5 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-indigo-50/20 to-blue-50/30 flex items-center justify-between">
                                    <div className="flex items-center gap-3.5">
                                        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/25 ring-4 ring-indigo-50 shrink-0">
                                            <UserIcon className="w-5 h-5" />
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h3 className="font-bold text-slate-800 text-base">Active Users Today</h3>
                                                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-bold text-2xs shadow-2xs">
                                                    <span className="relative flex h-2 w-2">
                                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                                                    </span>
                                                    <span>{liveCount} Live Now</span>
                                                </div>
                                                <span className="text-xs text-slate-500 font-medium">
                                                    • {totalCount} active today
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                Users logged in and operating on the system since midnight today
                                            </p>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setShowActiveUsersModal(false)}
                                        className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors"
                                    >
                                        <XIcon className="w-5 h-5" />
                                    </button>
                                </div>
                            );
                        })()}

                        {/* Modal Body: Active Users Cards */}
                        <div className="p-5 overflow-y-auto space-y-3.5 bg-slate-50/40">
                            {(() => {
                                const activeList = (stats.todayActiveUsersList && stats.todayActiveUsersList.length > 0)
                                    ? stats.todayActiveUsersList
                                    : deriveActiveUsersFromLogs(logs, userNamesMap);

                                if (!activeList || activeList.length === 0) {
                                    return (
                                        <div className="py-16 text-center text-slate-400 bg-white rounded-xl border border-slate-200/60">
                                            <UserIcon className="w-12 h-12 mx-auto mb-2 opacity-25 text-slate-400" />
                                            <p className="font-bold text-sm text-slate-700">No active users recorded today yet</p>
                                            <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                                                Activity will appear here automatically when staff log in and perform actions on the ERP
                                            </p>
                                        </div>
                                    );
                                }

                                return activeList.map((user, idx) => {
                                    const lastTime = user.lastActive ? new Date(user.lastActive) : null;
                                    const firstTime = user.firstActive ? new Date(user.firstActive) : null;
                                    const isUserLive = Boolean(
                                        user.isLive ||
                                        user.isCurrent ||
                                        (lastTime && Date.now() - lastTime.getTime() <= 15 * 60 * 1000)
                                    );

                                    const getRelativeTime = (date, isLive) => {
                                        if (isLive) return 'Active now';
                                        if (!date) return '';
                                        const diffSec = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 1000));
                                        if (diffSec < 60) return 'Just now';
                                        const diffMin = Math.floor(diffSec / 60);
                                        if (diffMin < 60) return `${diffMin}m ago`;
                                        const diffHr = Math.floor(diffMin / 60);
                                        return `${diffHr}h ${diffMin % 60}m ago`;
                                    };

                                    const formatDuration = (start, end, isLive, activeMs = null) => {
                                        let durationMs = activeMs;
                                        if (durationMs === null || durationMs === undefined) {
                                            if (!start) return '1s';
                                            const now = Date.now();
                                            const startMs = new Date(start).getTime();
                                            const endMs = end ? new Date(end).getTime() : startMs;
                                            durationMs = isLive ? Math.max(0, now - startMs) : Math.max(0, endMs - startMs);
                                        }
                                        const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
                                        if (totalSeconds < 60) {
                                            return `${totalSeconds}s`;
                                        }
                                        const totalMinutes = Math.floor(totalSeconds / 60);
                                        const remainingSecs = totalSeconds % 60;
                                        const hours = Math.floor(totalMinutes / 60);
                                        const mins = totalMinutes % 60;

                                        if (hours === 0) {
                                            return remainingSecs > 0 ? `${mins}m ${remainingSecs}s` : `${mins} mins`;
                                        }
                                        if (mins === 0) {
                                            return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
                                        }
                                        return `${hours}h ${mins}m`;
                                    };

                                    const initials = (user.name || user.username || 'U')
                                        .split(' ')
                                        .filter(Boolean)
                                        .slice(0, 2)
                                        .map(n => n[0].toUpperCase())
                                        .join('');

                                    return (
                                        <div
                                            key={user.username || idx}
                                            className="bg-white rounded-xl p-4 sm:p-5 border border-slate-200/80 hover:border-indigo-300 hover:shadow-md transition-all duration-200 group"
                                        >
                                            {/* Top Row: User Identity, Live Status & Action Button */}
                                            <div className="flex items-center justify-between gap-3">
                                                <div className="flex items-center gap-3.5 min-w-0">
                                                    <div className="relative shrink-0">
                                                        <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-blue-600 text-white font-black text-sm flex items-center justify-center shadow-xs ring-2 ring-indigo-50">
                                                            {initials}
                                                        </div>
                                                        {isUserLive ? (
                                                            <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-emerald-500 border-2 border-white rounded-full flex items-center justify-center shadow-xs" title="Live Now">
                                                                <span className="animate-ping absolute inline-flex h-2 w-2 rounded-full bg-emerald-400 opacity-75"></span>
                                                            </span>
                                                        ) : (
                                                            <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-slate-300 border-2 border-white rounded-full shadow-xs" title="Offline"></span>
                                                        )}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <h4 className="font-bold text-slate-800 text-[15px] truncate">
                                                                {user.name || user.username}
                                                            </h4>
                                                            <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold border border-slate-200/70">
                                                                @{user.username}
                                                            </span>
                                                            {user.role && (
                                                                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 uppercase tracking-wide">
                                                                    {user.role}
                                                                </span>
                                                            )}
                                                            {/* Prominent Live Active Status Badge */}
                                                            {isUserLive ? (
                                                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200/90 shadow-2xs">
                                                                    <span className="relative flex h-1.5 w-1.5">
                                                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                                                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
                                                                    </span>
                                                                    <span>LIVE NOW</span>
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-500 border border-slate-200/80">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                                                                    <span>Offline</span>
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-xs text-slate-500 mt-1 flex items-center gap-2">
                                                            {user.lastIp && (
                                                                <span>IP: <strong className="font-mono text-slate-700 font-semibold">{user.lastIp}</strong></span>
                                                            )}
                                                            {user.lastIp && firstTime && <span className="text-slate-300">•</span>}
                                                            {firstTime && (
                                                                <span>Started today at {firstTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-2 shrink-0">
                                                    <button
                                                        type="button"
                                                        onClick={() => openUserHistory(user.username, user.name || user.username, user.role)}
                                                        className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-600 hover:text-white hover:border-indigo-600 transition-all shadow-2xs group-hover:border-indigo-300 shrink-0"
                                                    >
                                                        <CalendarIcon className="w-3.5 h-3.5 text-indigo-500 group-hover:text-white transition-colors" />
                                                        <span>History</span>
                                                        <ChevronRightIcon className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Micro-Metrics 3-Column Strip */}
                                            <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                                {/* Metric 1: Total Active Duration */}
                                                <div className="p-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100 flex items-center gap-3" title="Actual time spent actively operating in this ERP">
                                                    <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                        </svg>
                                                    </div>
                                                    <div className="min-w-0">
                                                        <span className="block text-[11px] font-bold text-indigo-900/60 uppercase tracking-wider">Total Active</span>
                                                        <span className="text-sm font-black text-indigo-700 truncate block">
                                                            {formatDuration(firstTime, lastTime, isUserLive, user.activeMs)}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Metric 2: Last Active Time */}
                                                <div className={`p-2.5 rounded-xl border flex items-center gap-3 ${
                                                    isUserLive ? 'bg-emerald-50/60 border-emerald-200/80' : 'bg-slate-50 border-slate-200/70'
                                                }`}>
                                                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                                        isUserLive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
                                                    }`}>
                                                        {isUserLive ? (
                                                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                                                        ) : (
                                                            <svg className="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                            </svg>
                                                        )}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <span className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">Last Active</span>
                                                        <span className="text-sm font-bold text-slate-700 truncate block">
                                                            {lastTime ? lastTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
                                                            <span className={`text-xs font-semibold ml-1.5 ${isUserLive ? 'text-emerald-700 font-bold' : 'text-slate-500'}`}>
                                                                ({getRelativeTime(lastTime, isUserLive)})
                                                            </span>
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Metric 3: Activity & Latest Operation */}
                                                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center gap-3">
                                                    <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                                                        <ActivityLogIcon className="w-4 h-4" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <span className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">Activity Count</span>
                                                        <span className="text-sm font-bold text-slate-700 truncate block">
                                                            {user.actionCount || 1} {user.actionCount === 1 ? 'action' : 'actions'}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                });
                            })()}
                        </div>

                        {/* Modal Footer */}
                        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                            <span className="text-slate-500 text-xs">
                                Times and active durations are tracked from system logs
                            </span>
                            <button
                                type="button"
                                onClick={() => setShowActiveUsersModal(false)}
                                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-semibold shadow-xs transition-colors"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Monthly User Activity History Modal */}
            {userHistoryModal.isOpen && typeof document !== 'undefined' && document.body && createPortal(
                <div
                    className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) {
                            setUserHistoryModal(prev => ({ ...prev, isOpen: false }));
                        }
                    }}
                >
                    <div
                        className="bg-white rounded-2xl max-w-4xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-indigo-50/20 to-blue-50/30 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3.5">
                                <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-blue-600 text-white font-black text-sm flex items-center justify-center shadow-md shadow-indigo-500/25 ring-4 ring-indigo-50 shrink-0">
                                    {(userHistoryModal.displayName || userHistoryModal.username || 'U')
                                        .split(' ')
                                        .filter(Boolean)
                                        .slice(0, 2)
                                        .map(n => n[0].toUpperCase())
                                        .join('')}
                                </div>
                                <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 className="font-bold text-slate-800 text-base">
                                            {userHistoryModal.displayName}
                                        </h3>
                                        <span className="font-mono text-3xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold border border-slate-200/70">
                                            @{userHistoryModal.username}
                                        </span>
                                        {userHistoryModal.userRole && (
                                            <span className="text-3xs font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 uppercase tracking-wide">
                                                {userHistoryModal.userRole}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                                        <span>Monthly Activity & Attendance Breakdown</span>
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2">
                                {/* Month Selector */}
                                <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 shadow-2xs hover:border-indigo-300 transition-colors">
                                    <CalendarIcon className="w-4 h-4 text-indigo-600 shrink-0" />
                                    <select
                                        value={userHistoryModal.selectedMonth}
                                        onChange={(e) => handleMonthChange(e.target.value)}
                                        className="text-xs font-bold text-slate-700 bg-transparent border-0 focus:ring-0 cursor-pointer pr-1"
                                    >
                                        {(userHistoryModal.availableMonths || []).map(m => {
                                            const [y, mon] = (m || '').split('-');
                                            const d = new Date(parseInt(y, 10), parseInt(mon, 10) - 1, 1);
                                            const label = !isNaN(d.getTime()) ? d.toLocaleString('default', { month: 'long', year: 'numeric' }) : m;
                                            return (
                                                <option key={m} value={m}>
                                                    {label}
                                                </option>
                                            );
                                        })}
                                    </select>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => setUserHistoryModal(prev => ({ ...prev, isOpen: false }))}
                                    className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors"
                                >
                                    <XIcon className="w-5 h-5" />
                                </button>
                            </div>
                        </div>

                        {/* Monthly Summary 4-Card Bar */}
                        <div className="px-6 py-3 bg-slate-50/80 border-b border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                            <div className="p-2.5 rounded-xl bg-white border border-slate-200/70 shadow-2xs">
                                <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider block">Days Active</span>
                                <span className="text-sm font-extrabold text-slate-800 mt-0.5 block">
                                    {userHistoryModal.history.length} {userHistoryModal.history.length === 1 ? 'day' : 'days'}
                                </span>
                            </div>
                            <div className="p-2.5 rounded-xl bg-white border border-slate-200/70 shadow-2xs">
                                <span className="text-3xs font-bold text-indigo-500 uppercase tracking-wider block">Total Active Time</span>
                                <span className="text-sm font-extrabold text-indigo-700 mt-0.5 block">
                                    {(() => {
                                        const ms = userHistoryModal.history.reduce((acc, h) => acc + (h.totalActiveMs || 0), 0);
                                        const totalMinutes = Math.floor(ms / 60000);
                                        const hours = Math.floor(totalMinutes / 60);
                                        const mins = totalMinutes % 60;
                                        if (hours === 0) return `${mins || 1} min`;
                                        if (mins === 0) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
                                        return `${hours}h ${mins}m`;
                                    })()}
                                </span>
                            </div>
                            <div className="p-2.5 rounded-xl bg-white border border-slate-200/70 shadow-2xs">
                                <span className="text-3xs font-bold text-emerald-500 uppercase tracking-wider block">Total Operations</span>
                                <span className="text-sm font-extrabold text-emerald-700 mt-0.5 block">
                                    {userHistoryModal.history.reduce((acc, h) => acc + (h.activityCount || 0), 0).toLocaleString()} actions
                                </span>
                            </div>
                            <div className="p-2.5 rounded-xl bg-white border border-slate-200/70 shadow-2xs">
                                <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider block">Daily Average</span>
                                <span className="text-sm font-extrabold text-slate-700 mt-0.5 block">
                                    {userHistoryModal.history.length > 0 ? (() => {
                                        const ms = Math.round(userHistoryModal.history.reduce((acc, h) => acc + (h.totalActiveMs || 0), 0) / userHistoryModal.history.length);
                                        const totalMinutes = Math.floor(ms / 60000);
                                        const hours = Math.floor(totalMinutes / 60);
                                        const mins = totalMinutes % 60;
                                        if (hours === 0) return `${mins || 1} min`;
                                        if (mins === 0) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
                                        return `${hours}h ${mins}m`;
                                    })() : '0 min'}
                                </span>
                            </div>
                        </div>

                        {/* Table Body */}
                        <div className="flex-1 overflow-y-auto bg-slate-50/30">
                            {userHistoryModal.loading ? (
                                <div className="py-16 text-center text-slate-400">
                                    <RefreshIcon className="w-7 h-7 mx-auto mb-2 animate-spin text-indigo-600" />
                                    <p className="text-xs font-semibold text-slate-600">Loading monthly activity history...</p>
                                </div>
                            ) : userHistoryModal.history.length === 0 ? (
                                <div className="py-16 text-center text-slate-400">
                                    <CalendarIcon className="w-10 h-10 mx-auto mb-2 opacity-25 text-slate-400" />
                                    <p className="font-bold text-sm text-slate-700">No activity recorded for this month</p>
                                    <p className="text-xs text-slate-400 mt-1">Select another month from the top right to view historical records.</p>
                                </div>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs border-collapse">
                                        <thead>
                                            <tr className="border-b border-slate-200/80 bg-slate-100/75 text-slate-500 font-bold uppercase tracking-wider text-3xs sticky top-0 z-10 backdrop-blur-xs">
                                                <th className="px-6 py-3">Date</th>
                                                <th className="px-5 py-3">Started Time</th>
                                                <th className="px-5 py-3">Total Active</th>
                                                <th className="px-5 py-3">Last Active</th>
                                                <th className="px-6 py-3 text-right">Activity Count</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 bg-white">
                                            {userHistoryModal.history.map((row) => {
                                                const formatDuration = (ms) => {
                                                    if (!ms || ms < 1000) return '0s';
                                                    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
                                                    if (totalSeconds < 60) return `${totalSeconds}s`;
                                                    const totalMinutes = Math.floor(totalSeconds / 60);
                                                    const remainingSecs = totalSeconds % 60;
                                                    const hours = Math.floor(totalMinutes / 60);
                                                    const mins = totalMinutes % 60;
                                                    if (hours === 0) return remainingSecs > 0 ? `${mins}m ${remainingSecs}s` : `${mins} mins`;
                                                    if (mins === 0) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
                                                    return `${hours}h ${mins}m`;
                                                };

                                                const formatTime = (iso) => {
                                                    if (!iso) return '-';
                                                    try {
                                                        const d = new Date(iso);
                                                        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
                                                    } catch (e) {
                                                        return '-';
                                                    }
                                                };

                                                const formatDate = (dateStr) => {
                                                    if (!dateStr) return '';
                                                    try {
                                                        const [y, m, d] = dateStr.split('-').map(Number);
                                                        const date = new Date(y, m - 1, d);
                                                        return date.toLocaleDateString('default', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
                                                    } catch (e) {
                                                        return dateStr;
                                                    }
                                                };

                                                return (
                                                    <tr key={row.date} className="hover:bg-indigo-50/25 transition-colors group">
                                                        {/* Date */}
                                                        <td className="px-6 py-3.5 whitespace-nowrap">
                                                            <div className="flex items-center gap-2">
                                                                <span className="font-bold text-slate-800">{formatDate(row.date)}</span>
                                                                {row.isToday && (
                                                                    <span className="px-2 py-0.5 rounded-full text-3xs font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                                                                        Today
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>

                                                        {/* Started Time */}
                                                        <td className="px-5 py-3.5 whitespace-nowrap font-mono text-slate-600 font-medium">
                                                            <div className="flex items-center gap-1.5">
                                                                <svg className="w-3.5 h-3.5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                                </svg>
                                                                <span>{formatTime(row.startedTime)}</span>
                                                            </div>
                                                        </td>

                                                        {/* Total Active */}
                                                        <td className="px-5 py-3.5 whitespace-nowrap">
                                                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-bold text-2xs border border-indigo-100 shadow-2xs">
                                                                {formatDuration(row.totalActiveMs)}
                                                            </span>
                                                        </td>

                                                        {/* Last Active */}
                                                        <td className="px-5 py-3.5 whitespace-nowrap font-mono text-slate-600 font-medium">
                                                            <div className="flex items-center gap-2">
                                                                <span>{formatTime(row.lastActive)}</span>
                                                                {row.isLive && (
                                                                    <span className="inline-flex items-center gap-1 text-3xs font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-full border border-emerald-200">
                                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span>
                                                                        Active now
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>

                                                        {/* Activity Count */}
                                                        <td className="px-6 py-3.5 whitespace-nowrap text-right">
                                                            <div className="inline-flex items-center gap-1 justify-end">
                                                                <span className="font-extrabold text-slate-800 text-xs">
                                                                    {row.activityCount}
                                                                </span>
                                                                <span className="text-xs text-slate-400 font-medium">
                                                                    {row.activityCount === 1 ? 'action' : 'actions'}
                                                                </span>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                            <button
                                type="button"
                                onClick={() => {
                                    setUserHistoryModal(prev => ({ ...prev, isOpen: false }));
                                    setShowActiveUsersModal(true);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-semibold shadow-2xs transition-colors"
                            >
                                <ChevronLeftIcon className="w-4 h-4" />
                                <span>Back to Active Users</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setUserHistoryModal(prev => ({ ...prev, isOpen: false }))}
                                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-semibold shadow-xs transition-colors"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default LogManagement;
