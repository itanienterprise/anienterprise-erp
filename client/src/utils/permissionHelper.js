/**
 * Helper to check permissions for various modules and actions.
 * Supports fallback to role-based access if custom permissions are not defined.
 */

// List of all primary modules in the ERP system
export const MODULES_LIST = [
    { key: 'employees', label: 'HRMS / Employee', specialLabel: 'Reset Password' },
    {
        key: 'attendance',
        label: 'Attendance',
        specialLabels: [
            { key: 'viewAll', label: 'View All Records' },
            { key: 'special', label: 'Process Attendance' },
            { key: 'editLog', label: 'Edit Attendance Log' },
            { key: 'approveLeave', label: 'Accept / Reject Leave' },
            { key: 'editLeave', label: 'Edit Leave' },
            { key: 'deleteLeave', label: 'Delete Leave' },
            { key: 'addShift', label: 'Add Shift' },
            { key: 'editShift', label: 'Edit Shift' },
            { key: 'deleteShift', label: 'Delete Shift' },
            { key: 'deviceMapping', label: 'Device / Mapping Tab' },
            { key: 'addMapping', label: 'Add Mapping' },
            { key: 'editMapping', label: 'Edit Mapping' },
            { key: 'deleteMapping', label: 'Delete Mapping' },
            { key: 'deviceSync', label: 'Device & IP Sync' }
        ]
    },
    {
        key: 'mdm',
        label: 'Access Control / MDM Tracking',
        specialLabels: [
            { key: 'enrollDevice', label: 'Enroll / Edit Device' },
            { key: 'unbindDevice', label: 'Unbind / Delete Device' },
            { key: 'statusChange', label: 'Approve / Suspend Device' },
            { key: 'dispatchPing', label: 'Dispatch Live Ping' },
            { key: 'viewHistory', label: 'View Route History' }
        ]
    },
    { key: 'port', label: 'Port Management' },
    { key: 'importerExporter', label: 'Importer / Exporter / Supplier' },
    { key: 'cnf', label: 'C&F Management' },
    {
        key: 'cnfPayment',
        label: 'C&F Payment',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'ipManagement',
        label: 'IP Management',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'pi',
        label: 'PI Management',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' },
            { key: 'deleteRevision', label: 'Delete Revised PI' }
        ]
    },
    {
        key: 'packingList',
        label: 'Packing List',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    { key: 'trSetup', label: 'TR Setup' },
    {
        key: 'order',
        label: 'Order',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Order' },
            { key: 'orderRequest', label: 'Order Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'purchase',
        label: 'Purchase Management',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Purchase' },
            { key: 'purchaseRequest', label: 'Purchase Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'purchaseReceive',
        label: 'Purchase Receive Management',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Purchase Receive' },
            { key: 'purchaseReceiveRequest', label: 'Purchase Receive Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'lcPurchase',
        label: 'Purchase Deal',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'dealReceive',
        label: 'Deal Receive',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    { key: 'product', label: 'Product Management' },
    { key: 'customer', label: 'Customer Management' },
    {
        key: 'lcReceive',
        label: 'LC Receive',
        specialLabels: [
            { key: 'special', label: 'Approve LC' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'warehouse',
        label: 'Warehouse & Damage',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'transfer',
        label: 'Stock Transfer',
        specialLabels: [
            { key: 'approve', label: 'Approve Transfer' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'stock',
        label: 'Stock & Inventory',
        specialLabels: [
            { key: 'special', label: 'Transfer from Stock' },
            { key: 'showRate', label: 'Show Price / Rate' },
            { key: 'showPrice', label: 'Show Price' },
            { key: 'lcPriceReport', label: 'LC Price Report' }
        ]
    },
    {
        key: 'sales',
        label: 'General Sale',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Sale' },
            { key: 'saleRequest', label: 'Sale Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' }
        ]
    },
    {
        key: 'borderSale',
        label: 'Border Sale',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Sale' },
            { key: 'saleRequest', label: 'Sale Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    { key: 'profitLoss', label: 'Profit & Loss' },
    { key: 'costOfGoods', label: 'Cost of Goods' },
    {
        key: 'paymentCollection',
        label: 'Payment Collection',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'payToCustomer',
        label: 'Pay To Customer',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'bank',
        label: 'Bank Management',
        specialLabels: [
            { key: 'openingBalance', label: 'Opening Balance Activation' },
            { key: 'syncDollarRates', label: 'Sync Bank Dollar Rates' }
        ]
    },
    {
        key: 'deposit',
        label: 'Bank Deposit',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'withdrawal',
        label: 'Bank Withdrawal',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'fundTransfer',
        label: 'Fund Transfer',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'bankStatement',
        label: 'Bank Statement',
        specialLabels: [
            { key: 'openingBalance', label: 'Opening Balance Activation' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'pattyCash',
        label: 'Patty Cash',
        specialLabels: [
            { key: 'openingBalance', label: 'Set Opening Balance' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    { key: 'insurance', label: 'Insurance Management' },
    {
        key: 'insurancePayment',
        label: 'Insurance Payment',
        specialLabels: [
            { key: 'firstApprove', label: '1st Approve' },
            { key: 'secondApprove', label: '2nd Approve' },
            { key: 'special', label: 'Approve Payment' },
            { key: 'paymentRequest', label: 'Payment Request' },
            { key: 'editRequest', label: 'Edit Request' },
            { key: 'approveEditRequest', label: 'Approve Edit Request' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'lcManagement',
        label: 'LC Management',
        specialLabels: [
            { key: 'special', label: 'Add Bill' },
            { key: 'specialEdit', label: 'Edit Bill' },
            { key: 'deleteBill', label: 'Delete Bill' },
            { key: 'editLcReceive', label: 'Edit LC Receive' },
            { key: 'editDollarRate', label: 'Edit Dollar Rate' },
            { key: 'deleteAmendment', label: 'Delete Amendment' },
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'lcGp',
        label: 'LC GatePass',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'lcExpense',
        label: 'LC Expense',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'marginReturn',
        label: 'Margin Return',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    {
        key: 'returnProduct',
        label: 'Return Product',
        specialLabels: [
            { key: 'showEntryBy', label: 'Entry By' }
        ]
    },
    { key: 'backupRestore', label: 'Backup & Restore' },
    { 
        key: 'token', 
        label: 'Token',
        specialLabels: [
            { key: 'special', label: 'Manage All Tokens' }
        ]
    },
    {
        key: 'dashboard',
        label: 'Dashboard Overview',
        specialLabels: [
            { key: 'profile', label: 'Profile & Weekly Activity' },
            { key: 'bankDollarRates', label: 'Bank Dollar Rates' },
            { key: 'syncDollarRates', label: 'Sync Bank Dollar Rates' },
            { key: 'lcGraph', label: 'Weekly/Daily LC Line Graph' },
            { key: 'pieChart', label: 'Product & IP Pie Chart' },
            { key: 'orderSales', label: 'Order & Sales Donut' },
            { key: 'collectionSales', label: 'Collection vs Sales Chart' },
            { key: 'todoList', label: 'To-Do List' },
            { key: 'locationMap', label: 'Location & Map' },
            { key: 'recentActivity', label: 'Recent Activity Feed' },
            { key: 'pendingRequests', label: 'Pending Requests Hub' },
            { key: 'activeUsers', label: 'Active Users Today' },
            { key: 'plAssessmentLcs', label: 'P&L Assessment LCs' }
        ]
    },
    { 
        key: 'log', 
        label: 'Log',
        specialLabels: [
            { key: 'activeUsers', label: 'Active Users Today' }
        ]
    }
].sort((a, b) => (a.label || '').localeCompare(b.label || ''));

/**
 * Gets default permissions based on a role.
 * Used to auto-initialize the matrix in System Access.
 */
export const getDefaultPermissionsForRole = (role) => {
    const roleLower = (role || '').toLowerCase();
    const defaults = {};

    // Initialize all modules to false
    MODULES_LIST.forEach(mod => {
        const permsObj = { view: false, add: false, edit: false, delete: false, special: false };
        if (mod.specialLabels) {
            mod.specialLabels.forEach(sItem => {
                permsObj[sItem.key] = false;
            });
        }
        defaults[mod.key] = permsObj;
    });

    if (roleLower === 'admin') {
        MODULES_LIST.forEach(mod => {
            const permsObj = { view: true, add: true, edit: true, delete: true, special: true };
            if (mod.specialLabels) {
                mod.specialLabels.forEach(sItem => {
                    permsObj[sItem.key] = true;
                });
            }
            defaults[mod.key] = permsObj;
        });
    } else if (roleLower === 'incharge') {
        // Incharge can do almost everything except delete employees or backup/restore
        MODULES_LIST.forEach(mod => {
            if (mod.key !== 'backupRestore' && mod.key !== 'log') {
                const permsObj = {
                    view: true,
                    add: true,
                    edit: true,
                    delete: mod.key !== 'employees',
                    special: true
                };
                if (mod.specialLabels) {
                    mod.specialLabels.forEach(sItem => {
                        permsObj[sItem.key] = sItem.key === 'openingBalance' ? false : !(sItem.key === 'editLcReceive' || sItem.key === 'editDollarRate' || sItem.key === 'deleteBill' || sItem.key === 'approveLeave' || sItem.key === 'editLeave' || sItem.key === 'deleteLeave');
                    });
                }
                defaults[mod.key] = permsObj;
            }
        });
    } else if (roleLower === 'lc manager') {
        // LC Manager can access port, cnf, ip, pi, packing list, tr, lc, warehouse, lcManagement, purchase, transfer
        const lcModules = ['port', 'importerExporter', 'cnf', 'cnfPayment', 'ipManagement', 'pi', 'packingList', 'trSetup', 'lcReceive', 'warehouse', 'transfer', 'lcManagement', 'lcGp', 'lcExpense', 'costOfGoods', 'purchase', 'purchaseReceive', 'lcPurchase', 'dealReceive'];
        lcModules.forEach(key => {
            const mod = MODULES_LIST.find(m => m.key === key);
            const permsObj = { view: true, add: true, edit: true, delete: true, special: true };
            if (mod && mod.specialLabels) {
                mod.specialLabels.forEach(sItem => {
                    permsObj[sItem.key] = sItem.key === 'openingBalance' ? false : !(sItem.key === 'editLcReceive' || sItem.key === 'editDollarRate' || sItem.key === 'deleteBill' || sItem.key === 'approveLeave' || sItem.key === 'editLeave');
                });
            }
            defaults[key] = permsObj;
        });
    } else if (roleLower === 'sales manager') {
        // Sales Manager can access products, customers, sales, borderSale, order, purchase, payment, bank, deposit, withdrawal, fundTransfer, bankStatement, pattyCash, insurance, insurancePayment, returnProduct, transfer
        const salesModules = ['product', 'customer', 'sales', 'borderSale', 'order', 'purchase', 'purchaseReceive', 'transfer', 'profitLoss', 'costOfGoods', 'paymentCollection', 'payToCustomer', 'bank', 'deposit', 'withdrawal', 'fundTransfer', 'bankStatement', 'pattyCash', 'insurance', 'insurancePayment', 'returnProduct', 'lcPurchase', 'dealReceive'];
        salesModules.forEach(key => {
            const mod = MODULES_LIST.find(m => m.key === key);
            const permsObj = { view: true, add: true, edit: true, delete: true, special: true };
            if (mod && mod.specialLabels) {
                mod.specialLabels.forEach(sItem => {
                    if (sItem.key === 'openingBalance') permsObj[sItem.key] = false;
                    else if (sItem.key === 'firstApprove') permsObj[sItem.key] = true;
                    else if (sItem.key === 'secondApprove') permsObj[sItem.key] = false;
                    else permsObj[sItem.key] = !(sItem.key === 'editLcReceive' || sItem.key === 'editDollarRate' || sItem.key === 'deleteBill' || sItem.key === 'approveLeave' || sItem.key === 'editLeave');
                });
            }
            defaults[key] = permsObj;
        });
    } else if (roleLower === 'head of sales') {
        // Head of Sales has approval rights for sales and payment operations
        MODULES_LIST.forEach(mod => {
            if (mod.key !== 'backupRestore' && mod.key !== 'log') {
                const permsObj = { view: true, add: true, edit: true, delete: false, special: true };
                if (mod.specialLabels) {
                    mod.specialLabels.forEach(sItem => {
                        permsObj[sItem.key] = sItem.key === 'openingBalance' ? false : !(sItem.key === 'editLcReceive' || sItem.key === 'editDollarRate' || sItem.key === 'deleteBill' || sItem.key === 'approveLeave' || sItem.key === 'editLeave');
                    });
                }
                defaults[mod.key] = permsObj;
            }
        });
    } else if (roleLower === 'accounts manager') {
        // Accounts Manager can access paymentCollection, payToCustomer, bank, deposit, withdrawal, fundTransfer, bankStatement, pattyCash, insurance, insurancePayment, cnfPayment, returnProduct, purchase
        const accModules = ['paymentCollection', 'payToCustomer', 'bank', 'deposit', 'withdrawal', 'fundTransfer', 'bankStatement', 'pattyCash', 'insurance', 'insurancePayment', 'cnfPayment', 'returnProduct', 'costOfGoods', 'purchase', 'purchaseReceive', 'lcPurchase', 'dealReceive'];
        accModules.forEach(key => {
            const mod = MODULES_LIST.find(m => m.key === key);
            const permsObj = { view: true, add: true, edit: true, delete: true, special: true };
            if (mod && mod.specialLabels) {
                mod.specialLabels.forEach(sItem => {
                    if (sItem.key === 'openingBalance') permsObj[sItem.key] = false;
                    else if (sItem.key === 'firstApprove') permsObj[sItem.key] = false;
                    else if (sItem.key === 'secondApprove') permsObj[sItem.key] = true;
                    else permsObj[sItem.key] = !(sItem.key === 'editLcReceive' || sItem.key === 'editDollarRate' || sItem.key === 'deleteBill');
                });
            }
            defaults[key] = permsObj;
        });
        defaults['employees'] = { view: true, add: false, edit: true, delete: false, special: false };
    } else if (roleLower === 'border manager') {
        // Border Manager can access port, cnf, ip, lcReceive, warehouse, lcManagement, purchase, transfer, borderSale
        const borderModules = ['port', 'importerExporter', 'cnf', 'cnfPayment', 'ipManagement', 'lcReceive', 'warehouse', 'transfer', 'lcManagement', 'lcGp', 'lcExpense', 'purchase', 'purchaseReceive', 'borderSale', 'lcPurchase', 'dealReceive'];
        borderModules.forEach(key => {
            const mod = MODULES_LIST.find(m => m.key === key);
            const permsObj = { view: true, add: true, edit: true, delete: true, special: true };
            if (mod && mod.specialLabels) {
                mod.specialLabels.forEach(sItem => {
                    permsObj[sItem.key] = sItem.key === 'openingBalance' ? false : !(sItem.key === 'editLcReceive' || sItem.key === 'editDollarRate' || sItem.key === 'deleteBill');
                });
            }
            defaults[key] = permsObj;
        });
    } else if (roleLower === 'data entry') {
        // Data entry can do everything except delete and backup/restore
        MODULES_LIST.forEach(mod => {
            if (mod.key !== 'backupRestore' && mod.key !== 'log') {
                const permsObj = { view: true, add: true, edit: true, delete: false, special: false };
                if (mod.specialLabels) {
                    mod.specialLabels.forEach(sItem => {
                        permsObj[sItem.key] = false;
                    });
                }
                defaults[mod.key] = permsObj;
            }
        });
    } else {
        // General staff gets read-only access to standard work modules
        const staffModules = ['product', 'customer', 'stock', 'sales', 'order', 'purchase', 'purchaseReceive', 'transfer'];
        staffModules.forEach(key => {
            defaults[key] = { view: true, add: false, edit: false, delete: false, special: false };
        });
    }

    // Ensure dashboard defaults are populated for all roles unless overridden
    if (!defaults['dashboard'] || defaults['dashboard'].view === false) {
        const canSyncByDefault = (roleLower === 'admin' || roleLower === 'incharge' || roleLower === 'accounts manager');
        defaults['dashboard'] = {
            view: true, add: true, edit: true, delete: false, special: true,
            profile: true, bankDollarRates: true, syncDollarRates: canSyncByDefault, lcGraph: true, pieChart: true, orderSales: true,
            collectionSales: true, todoList: true, locationMap: true, recentActivity: true, pendingRequests: true, activeUsers: true, plAssessmentLcs: true
        };
    }

    return defaults;
};

/**
 * Primary helper to check if current user has permission for an action in a module
 */
export const hasPermission = (currentUser, moduleName, action = 'view') => {
    if (!currentUser) return false;

    let checkAction = action;
    if (action === 'create') checkAction = 'add';

    const username = currentUser.username;
    const roleLower = (currentUser.role || '').toLowerCase();

    // 1. Admin bypass
    if (username === 'admin' || roleLower === 'admin' || roleLower === 'administrator') {
        return true;
    }

    // Special check for openingBalance activation permission
    if (checkAction === 'openingBalance') {
        const isBankScope = moduleName === 'bank' || moduleName === 'bankStatement';
        if (currentUser.permissions) {
            if (currentUser.permissions[moduleName] && currentUser.permissions[moduleName].openingBalance !== undefined) {
                return !!currentUser.permissions[moduleName].openingBalance;
            }
            if (isBankScope && currentUser.permissions.bank && currentUser.permissions.bank.openingBalance !== undefined) {
                return !!currentUser.permissions.bank.openingBalance;
            }
            if (isBankScope && currentUser.permissions.bankStatement && currentUser.permissions.bankStatement.openingBalance !== undefined) {
                return !!currentUser.permissions.bankStatement.openingBalance;
            }
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        if (defaults[moduleName] && defaults[moduleName].openingBalance !== undefined) {
            return !!defaults[moduleName].openingBalance;
        }
        if (isBankScope) {
            return !!(defaults.bank?.openingBalance || defaults.bankStatement?.openingBalance);
        }
        return false;
    }

    // Special alias check for showPrice <-> showRate
    if (checkAction === 'showPrice' || checkAction === 'showRate') {
        if (currentUser.permissions) {
            const modPerms = currentUser.permissions[moduleName];
            if (modPerms) {
                if (modPerms.showPrice !== undefined) return !!modPerms.showPrice;
                if (modPerms.showRate !== undefined) return !!modPerms.showRate;
            }
            if (moduleName === 'stock' && currentUser.permissions.purchase) {
                if (currentUser.permissions.purchase.showPrice !== undefined) return !!currentUser.permissions.purchase.showPrice;
                if (currentUser.permissions.purchase.showRate !== undefined) return !!currentUser.permissions.purchase.showRate;
            }
            if (moduleName === 'purchase' && currentUser.permissions.stock) {
                if (currentUser.permissions.stock.showPrice !== undefined) return !!currentUser.permissions.stock.showPrice;
                if (currentUser.permissions.stock.showRate !== undefined) return !!currentUser.permissions.stock.showRate;
            }
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        if (defaults[moduleName]) {
            if (defaults[moduleName].showPrice !== undefined) return !!defaults[moduleName].showPrice;
            if (defaults[moduleName].showRate !== undefined) return !!defaults[moduleName].showRate;
        }
        return false;
    }

    // Special check for lcPriceReport
    if (checkAction === 'lcPriceReport') {
        if (currentUser.permissions) {
            const stockPerms = currentUser.permissions[moduleName] || currentUser.permissions.stock;
            if (stockPerms && stockPerms.lcPriceReport !== undefined) {
                return !!stockPerms.lcPriceReport;
            }
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        if (defaults[moduleName] && defaults[moduleName].lcPriceReport !== undefined) {
            return !!defaults[moduleName].lcPriceReport;
        }
        if (defaults.stock && defaults.stock.lcPriceReport !== undefined) {
            return !!defaults.stock.lcPriceReport;
        }
        return false;
    }

    // Special check for dashboard & dashboard widgets
    if (moduleName === 'dashboard') {
        if (currentUser.permissions && currentUser.permissions.dashboard) {
            if (currentUser.permissions.dashboard[checkAction] !== undefined) {
                return !!currentUser.permissions.dashboard[checkAction];
            }
            if (checkAction === 'syncDollarRates') {
                if (currentUser.permissions.bank && currentUser.permissions.bank.syncDollarRates !== undefined) {
                    return !!currentUser.permissions.bank.syncDollarRates;
                }
                const defaults = getDefaultPermissionsForRole(currentUser.role);
                return !!(defaults.dashboard?.syncDollarRates || defaults.bank?.syncDollarRates);
            }
            if (checkAction !== 'view' && currentUser.permissions.dashboard.view !== undefined) {
                return !!currentUser.permissions.dashboard.view;
            }
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        if (defaults.dashboard && defaults.dashboard[checkAction] !== undefined) {
            return !!defaults.dashboard[checkAction];
        }
        if (checkAction === 'syncDollarRates') {
            return !!(defaults.bank?.syncDollarRates || defaults.dashboard?.syncDollarRates);
        }
        return true;
    }

    // Special check for bank syncDollarRates
    if (moduleName === 'bank' && checkAction === 'syncDollarRates') {
        if (currentUser.permissions?.bank?.syncDollarRates !== undefined) {
            return !!currentUser.permissions.bank.syncDollarRates;
        }
        if (currentUser.permissions?.dashboard?.syncDollarRates !== undefined) {
            return !!currentUser.permissions.dashboard.syncDollarRates;
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        return !!(defaults.bank?.syncDollarRates || defaults.dashboard?.syncDollarRates);
    }

    // Special fallback for attendance if not explicitly defined in custom permissions
    if (moduleName === 'attendance') {
        if (currentUser.permissions && currentUser.permissions.attendance && currentUser.permissions.attendance[checkAction] !== undefined) {
            return !!currentUser.permissions.attendance[checkAction];
        }
        // Fallback for specific action options to broader actions
        if (currentUser.permissions && currentUser.permissions.attendance) {
            const att = currentUser.permissions.attendance;
            if (checkAction === 'deleteLeave' && att.delete !== undefined) return !!att.delete;
            if (checkAction === 'addShift' && (att.add !== undefined || att.edit !== undefined)) return !!(att.add || att.edit);
            if (checkAction === 'editShift' && att.edit !== undefined) return !!att.edit;
            if (checkAction === 'deleteShift' && (att.delete !== undefined || att.edit !== undefined)) return !!(att.delete || att.edit);
            if (checkAction === 'addMapping' && (att.add !== undefined || att.edit !== undefined)) return !!(att.add || att.edit);
            if (checkAction === 'editMapping' && att.edit !== undefined) return !!att.edit;
            if (checkAction === 'deleteMapping' && (att.delete !== undefined || att.edit !== undefined)) return !!(att.delete || att.edit);
            if (checkAction === 'editLeave' && att.edit !== undefined) return !!att.edit;
            if (checkAction === 'editLog' && att.edit !== undefined) return !!att.edit;
            if (checkAction === 'deviceMapping' && att.deviceMapping !== undefined) return !!att.deviceMapping;
            if (checkAction === 'deviceMapping') return hasPermission(currentUser, 'attendance', 'viewAll');
        }
        if (currentUser.permissions && currentUser.permissions.employees && currentUser.permissions.employees[checkAction] !== undefined) {
            return !!currentUser.permissions.employees[checkAction];
        }
    }

    // Special fallback for deposit if not explicitly defined in custom permissions
    if (moduleName === 'deposit') {
        if (currentUser.permissions && currentUser.permissions.deposit && currentUser.permissions.deposit[checkAction] !== undefined) {
            return !!currentUser.permissions.deposit[checkAction];
        }
        if (checkAction === 'showEntryBy') {
            return hasPermission(currentUser, 'bank', 'view');
        }
        return hasPermission(currentUser, 'bank', action);
    }

    // Special fallback for withdrawal if not explicitly defined in custom permissions
    if (moduleName === 'withdrawal') {
        if (currentUser.permissions && currentUser.permissions.withdrawal && currentUser.permissions.withdrawal[checkAction] !== undefined) {
            return !!currentUser.permissions.withdrawal[checkAction];
        }
        if (checkAction === 'showEntryBy') {
            return hasPermission(currentUser, 'bank', 'view');
        }
        return hasPermission(currentUser, 'bank', action);
    }

    // Special fallback for fundTransfer if not explicitly defined in custom permissions
    if (moduleName === 'fundTransfer' || moduleName === 'fund-transfer') {
        if (currentUser.permissions && currentUser.permissions.fundTransfer && currentUser.permissions.fundTransfer[checkAction] !== undefined) {
            return !!currentUser.permissions.fundTransfer[checkAction];
        }
        if (checkAction === 'showEntryBy') {
            return hasPermission(currentUser, 'bank', 'view');
        }
        return hasPermission(currentUser, 'bank', action);
    }

    // Special fallback for bankStatement if not explicitly defined in custom permissions
    if (moduleName === 'bankStatement' || moduleName === 'statement') {
        if (currentUser.permissions && currentUser.permissions.bankStatement && currentUser.permissions.bankStatement[checkAction] !== undefined) {
            return !!currentUser.permissions.bankStatement[checkAction];
        }
        if (currentUser.permissions && currentUser.permissions.statement && currentUser.permissions.statement[checkAction] !== undefined) {
            return !!currentUser.permissions.statement[checkAction];
        }
        if (checkAction === 'showEntryBy') {
            return hasPermission(currentUser, 'bank', 'view');
        }
        return hasPermission(currentUser, 'bank', action);
    }

    // Special fallback for transfer approve / special
    if (moduleName === 'transfer') {
        if (checkAction === 'approve' || checkAction === 'special') {
            if (currentUser.permissions) {
                const tPerms = currentUser.permissions.transfer;
                if (tPerms) {
                    if (tPerms.approve !== undefined && tPerms.approve) return true;
                    if (tPerms.special !== undefined && tPerms.special) return true;
                }
                const wPerms = currentUser.permissions.warehouse;
                if (wPerms) {
                    if (wPerms.approve !== undefined && wPerms.approve) return true;
                    if (wPerms.special !== undefined && wPerms.special) return true;
                }
            }
            if (roleLower === 'incharge') return true;
            const defaults = getDefaultPermissionsForRole(currentUser.role);
            if (defaults.transfer && (defaults.transfer.approve || defaults.transfer.special)) return true;
            if (defaults.warehouse && (defaults.warehouse.approve || defaults.warehouse.special)) return true;
        }
    }

    // Special fallback for lcPurchase and dealReceive if not explicitly defined in custom permissions
    if (moduleName === 'lcPurchase' || moduleName === 'purchaseDeal') {
        if (currentUser.permissions) {
            if (currentUser.permissions.lcPurchase && currentUser.permissions.lcPurchase[checkAction] !== undefined) {
                return !!currentUser.permissions.lcPurchase[checkAction];
            }
            if (currentUser.permissions.purchaseDeal && currentUser.permissions.purchaseDeal[checkAction] !== undefined) {
                return !!currentUser.permissions.purchaseDeal[checkAction];
            }
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        if (defaults.lcPurchase && defaults.lcPurchase[checkAction] !== undefined) {
            return !!defaults.lcPurchase[checkAction];
        }
        if (defaults.purchaseDeal && defaults.purchaseDeal[checkAction] !== undefined) {
            return !!defaults.purchaseDeal[checkAction];
        }
        return hasPermission(currentUser, 'purchase', action) || hasPermission(currentUser, 'lcManagement', action);
    }

    if (moduleName === 'dealReceive') {
        if (currentUser.permissions && currentUser.permissions.dealReceive && currentUser.permissions.dealReceive[checkAction] !== undefined) {
            return !!currentUser.permissions.dealReceive[checkAction];
        }
        const defaults = getDefaultPermissionsForRole(currentUser.role);
        if (defaults.dealReceive && defaults.dealReceive[checkAction] !== undefined) {
            return !!defaults.dealReceive[checkAction];
        }
        return hasPermission(currentUser, 'purchase', action) || hasPermission(currentUser, 'lcManagement', action);
    }

    // 2. Custom permission check
    if (currentUser.permissions && currentUser.permissions[moduleName]) {
        return !!currentUser.permissions[moduleName][checkAction];
    }

    // 3. Fallback to legacy role-based rules
    const defaults = getDefaultPermissionsForRole(currentUser.role);
    if (defaults[moduleName]) {
        return !!defaults[moduleName][checkAction];
    }

    return false;
};
