import React, { useState, useEffect, useMemo, useCallback } from 'react';
import axios from '../../../utils/api';
import { API_BASE_URL } from '../../../utils/helpers';
import { queryClient } from '../../../utils/queryClient';
import { getSocket } from '../../../utils/socket';
import { getAdjustedLcValues, isProductMatch } from '../../../utils/lcValueUtils';
import {
  TrendingUpIcon,
  CheckIcon,
  CheckCircle2Icon,
  RefreshIcon,
  SearchIcon,
  ArrowRightIcon
} from '../../Icons';

const cleanLc = (val) => String(val || '').replace(/\D/g, '');

const isOrderRecord = (sale) => {
  if (!sale) return false;
  const sType = (sale.saleType || '').trim().toLowerCase();
  const inv = (sale.invoiceNo || sale.saleNo || '').trim().toUpperCase();
  return sType === 'order' || inv.startsWith('ORD') || sale.isOrderEntry === true;
};

const calculateNetSaleQty = (sale, item, entry, returnMap = {}) => {
  const invRef = (sale.invoiceNo || sale.saleNo || '').trim().toUpperCase();
  const pName = (item.productName || item.product || '').trim().toLowerCase();
  const bName = (entry.brandName || entry.brand || item.brand || '').trim().toLowerCase();
  const entryRetQty = parseFloat(entry.returnQty) || 0;
  const listRetQty = returnMap[`${invRef}_${pName}_${bName}`] || returnMap[`${invRef}_${pName}`] || 0;
  const totalRet = Math.max(entryRetQty, listRetQty);

  const orig = parseFloat(entry.originalQuantity) || 0;
  const rawQty = parseFloat(entry.quantity) || 0;
  const baseQty = (orig > 0 && orig >= rawQty) ? orig : rawQty;
  return totalRet > 0 ? Math.max(0, baseQty - totalRet) : rawQty;
};

const KNOWN_BORDER_PATTERNS = [
  'tomato', 'orange', 'kinnow', 'malta', 'apple', 'anar', 'pomegranate',
  'grape', 'dates', 'chili', 'chilli', 'drum stick', 'ginger'
];

const KNOWN_GENERAL_PATTERNS = [
  'dal', 'lentil', 'bran', 'wheat', 'rice', 'garlic', 'chick pea',
  'chickpea', 'chana', 'maize', 'matpe', 'ground nut', 'groundnut', 'pea'
];

const isGeneralProduct = (prod) => {
  if (!prod) return false;
  const name = (prod.name || prod.productName || '').trim().toLowerCase();
  const ipName = (prod.ipName || '').trim().toLowerCase();
  const category = (prod.category || '').toUpperCase().trim();

  if (category === 'GENERAL') return true;
  if (category === 'BORDER') return false;

  if (KNOWN_BORDER_PATTERNS.some(pat => name.includes(pat) || ipName.includes(pat))) {
    return false;
  }

  if (KNOWN_GENERAL_PATTERNS.some(pat => name.includes(pat) || ipName.includes(pat))) {
    return true;
  }

  return false;
};

const formatQtyTonsOrKg = (kg) => {
  const num = Number(kg) || 0;
  if (num >= 1000) {
    return `${(num / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} MT`;
  }
  return `${Math.round(num).toLocaleString('en-IN')} kg`;
};

const PLAssessmentWidget = ({
  lcRecords = [],
  setLcRecords,
  lcStockRecords = [],
  stockRecords = [],
  salesRecords = [],
  products = [],
  onNavigate,
  onRefresh,
  className = ''
}) => {
  const [returnsRecords, setReturnsRecords] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [processingIds, setProcessingIds] = useState(() => new Set());
  const [locallyDoneIds, setLocallyDoneIds] = useState(() => new Set());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const fetchReturns = useCallback(async (force = false) => {
    try {
      if (!force) {
        const cached = queryClient.getQueryData(['returns']);
        if (Array.isArray(cached)) {
          setReturnsRecords(cached);
          const isFresh = queryClient.getQueryState(['returns'])?.dataUpdatedAt &&
            (Date.now() - queryClient.getQueryState(['returns']).dataUpdatedAt < 1000 * 60 * 5);
          if (isFresh) return;
        }
      }
      const res = await axios.get(`${API_BASE_URL}/api/returns`);
      if (Array.isArray(res.data)) {
        setReturnsRecords(res.data);
        queryClient.setQueryData(['returns'], res.data);
      }
    } catch (err) {
      // Non-critical fallback
    }
  }, []);

  useEffect(() => {
    fetchReturns(false);

    const socket = getSocket();
    if (!socket) return;

    const handleDataUpdate = (payload) => {
      if (!payload) return;
      if (payload.type === 'lc-management') {
        if (payload.action === 'update' && payload.data?.lc?._id) {
          const updatedLc = payload.data.lc;
          if (setLcRecords) {
            setLcRecords(prev => prev.map(item => item._id === updatedLc._id ? { ...item, ...updatedLc } : item));
          }
        } else if (onRefresh) {
          onRefresh();
        }
      } else if (payload.type === 'returns') {
        fetchReturns(true);
      }
    };

    socket.on('data_update', handleDataUpdate);
    return () => {
      socket.off('data_update', handleDataUpdate);
    };
  }, [fetchReturns, onRefresh, setLcRecords]);

  // Build return lookup map (matching ProfitLoss.jsx)
  const returnQtyMap = useMemo(() => {
    const map = {};
    (returnsRecords || []).forEach(r => {
      const rStatus = (r.status || '').toLowerCase();
      if (rStatus === 'cancelled' || rStatus === 'rejected') return;
      const inv = (r.invoiceNo || '').trim().toUpperCase();
      const p = (r.productName || r.product || '').trim().toLowerCase();
      const b = (r.brandName || r.brand || '').trim().toLowerCase();
      const q = parseFloat(r.quantity) || 0;
      if (q > 0 && inv) {
        if (p && b) map[`${inv}_${p}_${b}`] = (map[`${inv}_${p}_${b}`] || 0) + q;
        if (p) map[`${inv}_${p}`] = (map[`${inv}_${p}`] || 0) + q;
        map[inv] = (map[inv] || 0) + q;
      }
    });
    return map;
  }, [returnsRecords]);

  // Actual sales (excluding order bookings)
  const actualSalesRecords = useMemo(
    () => (salesRecords || []).filter(sale => !isOrderRecord(sale)),
    [salesRecords]
  );

  // Pre-index net sold quantity per LC number (clean digits)
  const salesQtyByLcMap = useMemo(() => {
    const map = {};
    actualSalesRecords.forEach(sale => {
      const sStatus = (sale.status || '').toLowerCase();
      if (sStatus !== 'accepted' && sStatus !== 'pending') return;

      const saleLcFallback = sale.lcNo || sale.lcNumber || sale.lc_no || '';
      const items = sale.items || [];
      items.forEach(item => {
        const itemLc = (item.lcNo !== undefined && item.lcNo !== null && item.lcNo !== '')
          ? item.lcNo
          : saleLcFallback;
        const brandEntries = (item.brandEntries && item.brandEntries.length > 0)
          ? item.brandEntries
          : [{
              brandName: item.brand || item.brandName || '-',
              quantity: item.quantity,
              originalQuantity: item.originalQuantity,
              returnQty: item.returnQty,
              lcNo: itemLc
            }];

        brandEntries.forEach(entry => {
          const entryLc = (entry.lcNo !== undefined && entry.lcNo !== null && entry.lcNo !== '')
            ? entry.lcNo
            : itemLc;
          const lcKey = cleanLc(entryLc);
          if (!lcKey) return;
          const netQty = calculateNetSaleQty(sale, item, entry, returnQtyMap);
          if (netQty > 0) {
            map[lcKey] = (map[lcKey] || 0) + netQty;
          }
        });
      });
    });
    return map;
  }, [actualSalesRecords, returnQtyMap]);

  const stockSource = useMemo(() => {
    return (lcStockRecords && lcStockRecords.length > 0) ? lcStockRecords : stockRecords;
  }, [lcStockRecords, stockRecords]);

  // Helper to check if a product name belongs to a General product
  const checkIsGeneralProductName = useCallback((rawName) => {
    const trimmed = (rawName || '').trim();
    if (!trimmed) return false;
    const lower = trimmed.toLowerCase();

    const matchedCatalogProd = (products || []).find(p => {
      const pName = (p.name || p.productName || '').trim().toLowerCase();
      const pIp = (p.ipName || '').trim().toLowerCase();
      if (pName === lower || (pIp && pIp === lower)) return true;
      return isProductMatch(trimmed, p.name || p.productName, products);
    });

    if (matchedCatalogProd) {
      return isGeneralProduct(matchedCatalogProd);
    }
    return isGeneralProduct({ name: trimmed });
  }, [products]);

  // Compute eligible LCs:
  // 1) General product LCs only
  // 2) Not already marked done (plAssessmentDone !== true)
  // 3) LC receive qty >= 90% of LC qty
  // 4) Sale qty of that LC >= 90% of LC receive qty
  const eligibleLcs = useMemo(() => {
    if (!Array.isArray(lcRecords) || lcRecords.length === 0) return [];

    const results = [];
    for (const lc of lcRecords) {
      if (!lc || !lc.lcNo) continue;
      if (lc.plAssessmentDone === true) continue;
      if (lc._id && locallyDoneIds.has(lc._id)) continue;

      const lcKey = cleanLc(lc.lcNo);
      if (!lcKey) continue;

      // Determine LC product names (from LC record, or fallback to stock arrivals for this LC)
      let rawProdNames = Array.isArray(lc.productsList) && lc.productsList.length > 0
        ? Array.from(new Set(lc.productsList.map(p => p.product || p.productName).filter(Boolean)))
        : (lc.product || lc.productName ? [lc.product || lc.productName] : []);

      if (rawProdNames.length === 0 && stockSource.length > 0) {
        const stockProds = stockSource
          .filter(s => cleanLc(s.lcNo) === lcKey)
          .map(s => s.productName || s.product)
          .filter(Boolean);
        rawProdNames = Array.from(new Set(stockProds));
      }

      // Only include General product LCs
      const hasGeneralProduct = rawProdNames.some(name => checkIsGeneralProductName(name));
      if (!hasGeneralProduct) continue;

      const adj = getAdjustedLcValues(lc, stockSource, actualSalesRecords);
      const lcQtyKg = adj?.openingQtyKg || 0;
      const receivedQtyKg = adj?.totalReceivedQtyKg || 0;
      if (lcQtyKg <= 0 || receivedQtyKg <= 0) continue;

      const receivePct = (receivedQtyKg / lcQtyKg) * 100;
      if (receivePct < 90) continue;

      const soldQtyKg = salesQtyByLcMap[lcKey] || 0;
      const salePct = (soldQtyKg / receivedQtyKg) * 100;
      if (salePct < 90) continue;

      const productNames = rawProdNames.join(', ');

      results.push({
        _id: lc._id,
        lcNo: lc.lcNo,
        productNames,
        openingDate: lc.openingDate || lc.createdAt,
        lcQtyKg,
        receivedQtyKg,
        soldQtyKg,
        receivePct,
        salePct
      });
    }

    // Sort by newest openingDate
    return results.sort((a, b) => {
      const dateA = a.openingDate ? new Date(a.openingDate).getTime() : 0;
      const dateB = b.openingDate ? new Date(b.openingDate).getTime() : 0;
      return dateB - dateA;
    });
  }, [lcRecords, locallyDoneIds, stockSource, actualSalesRecords, salesQtyByLcMap, checkIsGeneralProductName]);

  const filteredLcs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return eligibleLcs;
    return eligibleLcs.filter(item =>
      (item.lcNo || '').toLowerCase().includes(q) ||
      (item.productNames || '').toLowerCase().includes(q)
    );
  }, [eligibleLcs, searchTerm]);

  const handleMarkDone = async (lcItem) => {
    if (!lcItem?._id || processingIds.has(lcItem._id)) return;
    setErrorMsg('');
    setProcessingIds(prev => {
      const next = new Set(prev);
      next.add(lcItem._id);
      return next;
    });

    try {
      const res = await axios.patch(`${API_BASE_URL}/api/lc-management/${lcItem._id}/pl-assessment-done`);
      const updatedLc = res.data;

      setLocallyDoneIds(prev => {
        const next = new Set(prev);
        next.add(lcItem._id);
        return next;
      });

      if (setLcRecords) {
        setLcRecords(prev => prev.map(rec =>
          rec._id === lcItem._id
            ? { ...rec, ...(updatedLc || {}), plAssessmentDone: true }
            : rec
        ));
      }

      queryClient.setQueryData(['lc-management'], (old) => {
        if (!Array.isArray(old)) return old;
        return old.map(rec =>
          rec._id === lcItem._id
            ? { ...rec, ...(updatedLc || {}), plAssessmentDone: true }
            : rec
        );
      });
    } catch (err) {
      console.error('Failed to mark LC P&L assessment done:', err);
      setErrorMsg(err.response?.data?.message || 'Failed to update LC status. Please try again.');
    } finally {
      setProcessingIds(prev => {
        const next = new Set(prev);
        next.delete(lcItem._id);
        return next;
      });
    }
  };

  const handleOpenInPL = (lcNo) => {
    if (!onNavigate) return;
    try {
      if (lcNo) {
        sessionStorage.setItem('pl_preselect_lc', lcNo);
      } else {
        sessionStorage.removeItem('pl_preselect_lc');
      }
    } catch (e) { /* ignore */ }
    onNavigate('profit-loss-section', lcNo || null);
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    setErrorMsg('');
    try {
      const tasks = [fetchReturns(true)];
      if (onRefresh) {
        tasks.push(Promise.resolve(onRefresh()));
      } else {
        tasks.push(
          axios.get(`${API_BASE_URL}/api/lc-management`).then(res => {
            if (Array.isArray(res.data)) {
              queryClient.setQueryData(['lc-management'], res.data);
              if (setLcRecords) setLcRecords(res.data);
            }
          })
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      // ignore
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className={`dash-card bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs flex flex-col justify-between h-full ${className}`}>
      <div className="flex flex-col flex-1 min-h-0">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-gray-100 min-h-[46px]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
              <TrendingUpIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-gray-900 truncate">P&amp;L Assessment LCs</h2>
              <p className="text-[11px] text-gray-400 truncate">General product LCs ready for P&amp;L</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${
              eligibleLcs.length > 0
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-gray-50 text-gray-500 border-gray-200'
            }`}>
              {eligibleLcs.length} Ready
            </span>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              title="Refresh P&L assessment list"
              className="p-1.5 rounded-lg text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors cursor-pointer"
            >
              <RefreshIcon className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-emerald-600' : ''}`} />
            </button>
          </div>
        </div>

        {/* Search bar when list has items */}
        {eligibleLcs.length > 3 && (
          <div className="relative mt-3">
            <SearchIcon className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search LC No or product..."
              className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400 outline-none transition-all"
            />
          </div>
        )}

        {errorMsg && (
          <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700 font-medium">
            {errorMsg}
          </div>
        )}

        {/* LC List */}
        <div className="mt-3 space-y-2 max-h-[340px] overflow-y-auto dash-scrollbar pr-1 flex-1">
          {filteredLcs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center px-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-2.5">
                <CheckCircle2Icon className="w-6 h-6" />
              </div>
              <p className="text-xs font-bold text-gray-800">
                {searchTerm.trim() ? 'No matching LCs found' : 'All Assessments Done'}
              </p>
              <p className="text-[11px] text-gray-400 mt-1 leading-relaxed">
                {searchTerm.trim()
                  ? 'Try a different LC number or product name.'
                  : 'General product LCs with ≥90% received and ≥90% sold will appear here.'}
              </p>
            </div>
          ) : (
            filteredLcs.map((item) => {
              const isBusy = processingIds.has(item._id);
              const recPctCapped = Math.min(100, Math.max(0, item.receivePct));
              const salePctCapped = Math.min(100, Math.max(0, item.salePct));

              return (
                <div
                  key={item._id || item.lcNo}
                  onClick={() => handleOpenInPL(item.lcNo)}
                  title="Click to open this LC in Profit & Loss"
                  className="p-2.5 rounded-xl border border-gray-200/80 bg-gray-50/40 hover:bg-emerald-50/40 hover:border-emerald-300/80 transition-all cursor-pointer group"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-bold text-gray-900 group-hover:text-emerald-700 transition-colors truncate block max-w-full text-left">
                        LC #{item.lcNo}
                      </span>
                      {item.productNames && (
                        <p className="text-[11px] text-gray-500 truncate mt-0.5" title={item.productNames}>
                          {item.productNames}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkDone(item);
                      }}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold transition-all cursor-pointer shadow-2xs active:scale-95 shrink-0"
                      title="Mark P&L assessment as done"
                    >
                      <CheckIcon className="w-3 h-3" />
                      <span>{isBusy ? '...' : 'Done'}</span>
                    </button>
                  </div>

                  {/* Receive & Sale Progress Bars */}
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div className="bg-white rounded-lg p-1.5 border border-gray-100">
                      <div className="flex items-center justify-between text-[10px] mb-1">
                        <span className="text-gray-500 font-medium">Received</span>
                        <span className="font-bold text-blue-600">{item.receivePct.toFixed(1)}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-500 rounded-full"
                          style={{ width: `${recPctCapped}%` }}
                        />
                      </div>
                      <div className="text-[9px] text-gray-400 mt-1 truncate">
                        {formatQtyTonsOrKg(item.receivedQtyKg)} / {formatQtyTonsOrKg(item.lcQtyKg)}
                      </div>
                    </div>

                    <div className="bg-white rounded-lg p-1.5 border border-gray-100">
                      <div className="flex items-center justify-between text-[10px] mb-1">
                        <span className="text-gray-500 font-medium">Sold</span>
                        <span className="font-bold text-emerald-600">{item.salePct.toFixed(1)}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{ width: `${salePctCapped}%` }}
                        />
                      </div>
                      <div className="text-[9px] text-gray-400 mt-1 truncate">
                        {formatQtyTonsOrKg(item.soldQtyKg)} / {formatQtyTonsOrKg(item.receivedQtyKg)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
        <span>Criteria: ≥90% Rec &amp; ≥90% Sold</span>
        {onNavigate && (
          <button
            type="button"
            onClick={() => handleOpenInPL('')}
            className="inline-flex items-center gap-1 font-bold text-emerald-600 hover:text-emerald-700 cursor-pointer transition-colors"
          >
            <span>Open P&amp;L</span>
            <ArrowRightIcon className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
};

export default PLAssessmentWidget;
