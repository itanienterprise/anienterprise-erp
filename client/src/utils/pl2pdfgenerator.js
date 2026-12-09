import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { appendTrTemplatePage } from './plTrTemplatePage';
import { appendNocApplicationPage } from './plNocApplicationPage';
import { openPdfDocument } from './pdfPreviewHelper';
import { api } from './api';

const normalizeImageForPdf = (src) => {
    if (!src || typeof src !== 'string') return Promise.resolve(src);
    if (/^data:image\/(png|jpe?g);/i.test(src)) return Promise.resolve(src);
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            } catch {
                resolve(src);
            }
        };
        img.onerror = () => resolve(src);
        img.src = src;
    });
};

const numberToWordsUSD = (amount) => {
    const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
    const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const convertChunk = (num) => {
        let s = '';
        if (num >= 100) { s += units[Math.floor(num / 100)] + ' Hundred '; num %= 100; }
        if (num >= 10 && num <= 19) { s += teens[num - 10] + ' '; }
        else { if (num >= 20) { s += tens[Math.floor(num / 10)] + ' '; num %= 10; } if (num > 0) { s += units[num] + ' '; } }
        return s;
    };
    if (amount === 0) return 'US Dollar: Zero.';
    const parts = amount.toFixed(2).split('.');
    let dollar = parseInt(parts[0]), cents = parseInt(parts[1]);
    let words = 'US Dollar: ';
    if (dollar === 0) { words += 'Zero '; } else {
        let tw = '';
        if (dollar >= 10000000) { tw += convertChunk(Math.floor(dollar / 10000000)) + 'Crore '; dollar %= 10000000; }
        if (dollar >= 100000) { tw += convertChunk(Math.floor(dollar / 100000)) + 'Lac '; dollar %= 100000; }
        if (dollar >= 1000) { tw += convertChunk(Math.floor(dollar / 1000)) + 'Thousand '; dollar %= 1000; }
        if (dollar > 0) { tw += convertChunk(dollar); }
        words += tw;
    }
    if (cents > 0) {
        words += 'And Cents ' + convertChunk(cents);
    }
    return words.replace(/\s+/g, ' ').trim() + '.';
};

const fitFontSizeOneLine = (doc, text, maxWidth, maxSize = 9, minSize = 4.5, fontStyle = 'bold') => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return maxSize;
    doc.setFont('helvetica', fontStyle);
    let size = maxSize;
    while (size > minSize) {
        doc.setFontSize(size);
        if (doc.getTextWidth(clean) <= maxWidth) return size;
        size -= 0.25;
    }
    doc.setFontSize(minSize);
    return minSize;
};

const parseBuyerOrder = (str, fallbackDate) => {
    let raw = (str || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw) return null;

    let validityNote = '';
    let mainStr = raw;

    const validityMatch = mainStr.match(/(?:\(([^)]+)\)|(This\s+Proforma\s+is\s+valid[^\n]*))/i);
    if (validityMatch) {
        validityNote = (validityMatch[1] || validityMatch[2] || '').trim();
        mainStr = mainStr.replace(validityMatch[0], '').trim();
    }
    if (validityNote) {
        validityNote = validityNote.replace(/^[\s(]+|[\s)]+$/g, '').trim();
        validityNote = validityNote.replace(/\bvalid\b/i, 'Valid');
    }

    let datePart = '';
    const dateMatch = mainStr.match(/\b(?:DATE|DT)\s*:\s*([^\s,()]+)/i);
    if (dateMatch) {
        datePart = 'DATE: ' + dateMatch[1].trim();
        mainStr = mainStr.replace(dateMatch[0], '').trim();
    } else if (fallbackDate) {
        datePart = 'DATE: ' + fallbackDate;
    }

    let prefixTitle = '';
    let orderNoPart = '';
    const prefixMatch = mainStr.match(/^(MASTER\s+PROFORMA\s+INVOICE\s+NO|PROFORMA\s+INVOICE\s+NO|MASTER\s+INVOICE\s+NO|BUYER'?S?\s+ORDER\s+NO)\s*:?\s*/i);
    if (prefixMatch) {
        prefixTitle = prefixMatch[1].replace(/\s+/g, ' ').toUpperCase() + ':';
        orderNoPart = mainStr.slice(prefixMatch[0].length).trim();
    } else {
        orderNoPart = mainStr;
    }

    orderNoPart = orderNoPart.replace(/^[:\-\s]+|[:\-\s]+$/g, '').trim();

    return { prefixTitle, orderNoPart, datePart, validityNote };
};

const formatExporterAddressOneLine = (addressStr) => {
    if (!addressStr) return '';
    return String(addressStr)
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean)
        .join('\n');
};


export const generatePL2PDF = async (record, piRecords = [], lcRecords = [], importers = [], exporters = [], banks = [], ipRecords = [], trSetups = [], products = []) => {
    // Lightweight list strips productsImage; fetch full record when image is present
    if (record && !record.productsImage && record._id && record.hasImage !== false) {
        try {
            const fullRec = await api.get(`/api/packing-lists/${record._id}`);
            if (fullRec && fullRec.productsImage) {
                record = { ...record, productsImage: fullRec.productsImage };
            }
        } catch (err) {
            console.warn('Could not fetch full packing list image for PL2 PDF:', err);
        }
    }
    if (record && record.productsImage) {
        const normalizedImg = await normalizeImageForPdf(record.productsImage);
        if (normalizedImg && normalizedImg !== record.productsImage) {
            record = { ...record, productsImage: normalizedImg };
        }
    }

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 10;
    const contentWidth = pageWidth - (2 * margin);

    doc.setFont("helvetica", "normal");

    const formatDate = (dateStr) => {
        if (!dateStr) return '';
        if (typeof dateStr === 'string') {
            const trimmed = dateStr.trim();
            if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
                const [year, month, day] = trimmed.split('T')[0].split('-');
                return `${day}/${month}/${year}`;
            }
            if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}$/.test(trimmed)) {
                const parts = trimmed.split(/[\/\-]/);
                return `${parts[0].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[2]}`;
            }
        }
        const d = dateStr instanceof Date ? dateStr : new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    };

    // Resolve details using database records if missing
    const cleanPiNumber = (record.piNumber || '').replace(' (REVISED)', '').trim();
    const pi = piRecords.find(p => (p.piNumber || '').trim().toLowerCase() === cleanPiNumber.toLowerCase());
    const lc = lcRecords.find(l => l.lcNo === (record.lcNumber || pi?.lcNumber));
    const importer = importers.find(imp => (imp.name || '').toLowerCase().trim() === (record.partyName || '').toLowerCase().trim());
    console.log('PL2 importer lookup:', record.partyName, '-> found:', !!importer, 'irc:', importer?.irc);

    const bankName = record.bankName || lc?.bankName || pi?.bankName || '';
    let branchName = record.branchName || lc?.bankBranch || pi?.bankBranch || '';
    const matchedBank = Array.isArray(banks) ? banks.find(b => (b.bankName || '').toLowerCase().trim() === bankName.toLowerCase().trim()) : null;
    if (!branchName && matchedBank && matchedBank.branches && matchedBank.branches.length > 0) {
        branchName = matchedBank.branches[0].branch;
    }
    const resolvedBankBin = record.bankBin || matchedBank?.binNo || matchedBank?.bin || matchedBank?.binNumber || lc?.bankBin || pi?.bankBin || '';
    const lcAmendment = record.lcAmendment || '';
    const termsDeliveryPayment = record.termsDeliveryPayment || pi?.termsDeliveryPayment || '';
    const countryOrigin = record.countryOrigin || pi?.countryOrigin || 'INDIA';
    const countryFinalDest = record.countryFinalDest || pi?.countryFinalDest || 'BANGLADESH';
    const descriptionGoods = record.descriptionGoods || pi?.descriptionGoods || '';
    const buyerName = record.buyerName || pi?.buyerName || '';
    const otherReferences = record.otherReferences || pi?.otherReferences || '';
    const certification = record.certification || pi?.certification || '';
    const showSafta = certification && certification.toLowerCase().includes('safta');
    const isPiRevised = (pi?.revisions && pi.revisions.length > 0) || (record.piNumber || '').includes('(REVISED)');
    const hasImage = !!record.productsImage;

    const getCertBlockFontSize = (productCount) => {
        if (hasImage) {
            if (productCount <= 1) return 6.8;
            if (productCount === 2) return 6.2;
            return 5.6;
        }
        if (productCount <= 1) return 8.2;
        if (productCount === 2) return 7.6;
        return 7.0;
    };

    const getDescriptionBlockHeight = (fSize, maxWidth = 0) => {
        const prevFontSize = doc.internal.getFontSize();
        doc.setFontSize(fSize);
        doc.setFont('helvetica', 'bold');

        const irc = importer?.irc || '';
        const coverNote = lc?.marineCoverNote || '';
        const cnDate = lc?.marineCNDate ? formatDate(lc.marineCNDate) : '';
        const insuranceCo = lc?.insuranceCo || 'CONTINENTAL INSURANCE LIMITED';
        const amndText = record.lcAmendment ? record.lcAmendment.replace(/(?:AMENDMENT|ADDN)\s*NO[:\-]?\s*/gi, '') : '';
        const amnd = amndText ? `& ${amndText}` : '';
        let coverNoteAmnd = amnd;
        if (record.lcAmendment && lc?.amendments?.length > 0) {
            const cleanLcAmendment = record.lcAmendment.toUpperCase();
            let matchedAmnd = lc.amendments.find(a => {
                const aNo = (a.amendmentNo || '').toUpperCase();
                return aNo && (cleanLcAmendment.includes(aNo) || aNo.includes(cleanLcAmendment));
            });
            if (!matchedAmnd) {
                matchedAmnd = lc.amendments[lc.amendments.length - 1];
            }
            if (matchedAmnd && (matchedAmnd.addnNo || matchedAmnd.amendmentNo)) {
                let amndDate = matchedAmnd.addnDate || matchedAmnd.amendmentDate;
                let amndDateStr = amndDate ? formatDate(amndDate) : '';
                if (!amndDateStr) {
                    const dateMatch = record.lcAmendment.match(/DATE:\s*([^\s]+)/i);
                    if (dateMatch) {
                        amndDateStr = dateMatch[1];
                    }
                }
                const addnLabel = matchedAmnd.addnNo ? matchedAmnd.addnNo : matchedAmnd.amendmentNo;
                coverNoteAmnd = `& ${addnLabel}${amndDateStr ? `, DATE. ${amndDateStr}` : ''}`;
            }
        }
        const piNo = pi?.piNumber || '';
        const piDate = pi?.date ? formatDate(pi.date) : '';
        const tin = importer?.tin || '';
        const bin = importer?.bin || '';
        const bankBin = resolvedBankBin || '';

        let curY = 0;
        const lineSpacing = hasImage ? fSize * 0.38 : fSize * 0.42;

        const addWrapped = (text) => {
            const lines = maxWidth > 0 ? doc.splitTextToSize(text, maxWidth) : [text];
            curY += lines.length * lineSpacing;
        };

        addWrapped(`IMPORTED AGAINST IRC NO-${irc}`);

        if (maxWidth > 0) {
            const cnDatePart = cnDate ? `, DATED.${cnDate}` : '';
            const amndPart = coverNoteAmnd ? `. ${coverNoteAmnd}` : '';
            addWrapped(`UNDER INSURANCE COVER NOTE NO: ${coverNote}${cnDatePart}${amndPart} OF ${insuranceCo}, BOGURA BRANCH, BOGURA, BANGLADESH.`);
            curY += lineSpacing;
            addWrapped('WE CERTIFY THAT THE COUNTRY OF ORIGIN IS MARKED IN ALL THE PACKETS/BAGS. WE DO THAT THE GOODS ARE SHIPED STRICTLY IN ACCORDANCE WITH THE SPECIFICATION HERE BY CERTIFY QUANTITY AND');
        } else {
            curY += 6 * lineSpacing;
        }

        if (isPiRevised) {
            if (record.lcAmendment) {
                addWrapped(`PRICE AS PER PROFORMA INVOICE: ${record.piNumber || ''} Date:${formatDate(record.piDate)}`);
            } else {
                addWrapped(`PRICE AS PER PROFORMA INVOICE: ${cleanPiNumber} Date:${formatDate(pi?.date || '')}`);
                addWrapped(`& REVISED PI NO: ${record.piNumber || ''} Date:${formatDate(record.piDate)}`);
            }
        } else {
            addWrapped(`PRICE AS PER PROFORMA INVOICE: ${piNo || record.piNumber || ''} Date:${piDate || formatDate(record.piDate)}`);
        }

        const buyerOrderRaw = String(record.buyerOrderNo || pi?.buyerOrderNo || '').trim();
        const fallbackDateStr = formatDate(record.buyerOrderDate || pi?.buyerOrderDate) || '';
        const parsedBO = parseBuyerOrder(buyerOrderRaw, fallbackDateStr);
        if (parsedBO && (parsedBO.prefixTitle || parsedBO.orderNoPart)) {
            const isDuplicate = !parsedBO.prefixTitle && parsedBO.orderNoPart === (record.piNumber || '').trim();
            if (!isDuplicate) {
                const boPrefix = parsedBO.prefixTitle || "BUYER'S ORDER NO:";
                const boDate = parsedBO.datePart ? ` ${parsedBO.datePart}` : '';
                const boLine = `& ${boPrefix} ${parsedBO.orderNoPart}${boDate}`;
                addWrapped(boLine);
                if (parsedBO.validityNote) {
                    addWrapped(`(${parsedBO.validityNote})`);
                }
            }
        }

        if (record.trNumber) {
            const trDateStr = record.trDate ? formatDate(record.trDate) : '';
            const trLine = trDateStr ? `UNDER TR NO. ${record.trNumber} DATE:${trDateStr}` : `UNDER TR NO. ${record.trNumber}`;
            addWrapped(trLine);
            curY += lineSpacing;
        }

        if (showSafta) {
            const ipNumberVal = record.ipNumber || pi?.ipNumber || '';
            const ipNumbersList = ipNumberVal.split(',').map(s => s.trim()).filter(Boolean);

            let filteredIpNumbersList = ipNumbersList;
            if (isPiRevised && pi?.revisions?.length > 0) {
                let targetRevIndex = -1;
                if (record.selectedRevisionNo) {
                    targetRevIndex = pi.revisions.findIndex(r => r.reviseNo === record.selectedRevisionNo);
                }
                if (targetRevIndex === -1 && record.lcAmendment) {
                    const revNumMatch = record.lcAmendment.match(/\d+/);
                    if (revNumMatch) {
                        const amndIdx = parseInt(revNumMatch[0], 10);
                        targetRevIndex = pi.revisions.findIndex(r => r.reviseNo !== 'Original PI' && r.reviseNo.includes(String(amndIdx)));
                        if (targetRevIndex === -1 && pi.revisions[amndIdx]) {
                            targetRevIndex = amndIdx;
                        }
                    }
                }
                if (targetRevIndex === -1) {
                    targetRevIndex = pi.revisions.length - 1;
                }

                const currentRev = pi.revisions[targetRevIndex] || pi;
                const prevRev = targetRevIndex > 0 ? pi.revisions[targetRevIndex - 1] : (pi.revisions.find(r => r.reviseNo === 'Original PI') || pi);
                const prevProducts = prevRev?.productsList || [];
                const changedProducts = [];

                (currentRev.productsList || []).forEach(p => {
                    const prevProd = prevProducts.find(op => op.productName?.trim().toLowerCase() === p.productName?.trim().toLowerCase());
                    const prevQty = prevProd ? (parseFloat(prevProd.quantity) || 0) : 0;
                    const curQty = parseFloat(p.quantity) || 0;
                    if (curQty - prevQty > 0) {
                        changedProducts.push(p.productName?.trim().toLowerCase());
                    }
                });

                if (changedProducts.length > 0) {
                    const matchedIps = ipNumbersList.filter(ipNo => {
                        const ipRec = ipRecords.find(i => i.ipNumber === ipNo);
                        const ipProdName = ipRec?.productName?.trim().toLowerCase() || '';
                        return changedProducts.includes(ipProdName);
                    });
                    if (matchedIps.length > 0) {
                        filteredIpNumbersList = matchedIps;
                    }
                }
            }

            const ipDisplayStr = filteredIpNumbersList.length > 0 ? filteredIpNumbersList.map(ipNo => {
                const ipRec = ipRecords.find(i => i.ipNumber === ipNo);
                const rawDate = ipRec?.openingDate || record.ipDate || pi?.ipDate || '';
                const formattedIpDate = rawDate ? formatDate(rawDate) : '';
                return formattedIpDate ? `${ipNo} DATED.${formattedIpDate}` : ipNo;
            }).join(', ') : 'N/A';

            addWrapped(`IMPORT PERMIT NO. ${ipDisplayStr}`);
        }

        addWrapped(`IMPORTERS TIN NO.${tin}, & BIN-${bin}`);
        if (bankBin) addWrapped(`BANK BIN-${bankBin}`);
        addWrapped('Export Standard packing');
        addWrapped(`COUNTRY OF ORIGIN ${countryOrigin.toUpperCase()}`);

        doc.setFontSize(prevFontSize);
        doc.setFont('helvetica', 'normal');

        return curY;
    };

    const drawDescriptionBlock = (x, startY, fSize, maxWidth = 0) => {
        const irc = importer?.irc || '';
        const coverNote = lc?.marineCoverNote || '';
        const cnDate = lc?.marineCNDate ? formatDate(lc.marineCNDate) : '';
        const insuranceCo = lc?.insuranceCo || 'CONTINENTAL INSURANCE LIMITED';
        const amndText = record.lcAmendment ? record.lcAmendment.replace(/(?:AMENDMENT|ADDN)\s*NO[:\-]?\s*/gi, '') : '';
        const amnd = amndText ? `& ${amndText}` : '';
        let coverNoteAmnd = amnd;
        if (record.lcAmendment && lc?.amendments?.length > 0) {
            const cleanLcAmendment = record.lcAmendment.toUpperCase();
            let matchedAmnd = lc.amendments.find(a => {
                const aNo = (a.amendmentNo || '').toUpperCase();
                return aNo && (cleanLcAmendment.includes(aNo) || aNo.includes(cleanLcAmendment));
            });
            if (!matchedAmnd) {
                matchedAmnd = lc.amendments[lc.amendments.length - 1];
            }
            if (matchedAmnd && (matchedAmnd.addnNo || matchedAmnd.amendmentNo)) {
                let amndDate = matchedAmnd.addnDate || matchedAmnd.amendmentDate;
                let amndDateStr = amndDate ? formatDate(amndDate) : '';
                if (!amndDateStr) {
                    const dateMatch = record.lcAmendment.match(/DATE:\s*([^\s]+)/i);
                    if (dateMatch) {
                        amndDateStr = dateMatch[1];
                    }
                }
                const addnLabel = matchedAmnd.addnNo ? matchedAmnd.addnNo : matchedAmnd.amendmentNo;
                coverNoteAmnd = `& ${addnLabel}${amndDateStr ? `, DATE. ${amndDateStr}` : ''}`;
            }
        }
        const piNo = pi?.piNumber || '';
        const piDate = pi?.date ? formatDate(pi.date) : '';
        const tin = importer?.tin || '';
        const bin = importer?.bin || '';
        const bankBin = resolvedBankBin || '';

        doc.setFontSize(fSize);
        let curY = startY;
        const lineSpacing = hasImage ? fSize * 0.38 : fSize * 0.42;

        const drawWrapped = (text, bold = true) => {
            doc.setFont('helvetica', bold ? 'bold' : 'normal');
            doc.setFontSize(fSize);
            const lines = maxWidth > 0
                ? doc.splitTextToSize(text, maxWidth)
                : [text];
            lines.forEach((line) => {
                doc.text(line, x, curY);
                curY += lineSpacing;
            });
        };

        const drawLine = (parts) => {
            let curX = x;
            parts.forEach(p => {
                doc.setFont("helvetica", p.bold ? "bold" : "normal");
                doc.text(p.text, curX, curY);
                curX += doc.getTextWidth(p.text);
            });
            curY += lineSpacing;
        };

        if (maxWidth > 0) {
            drawWrapped(`IMPORTED AGAINST IRC NO-${irc}`, true);
            const cnDatePart = cnDate ? `, DATED.${cnDate}` : '';
            const amndPart = coverNoteAmnd ? `. ${coverNoteAmnd}` : '';
            drawWrapped(`UNDER INSURANCE COVER NOTE NO: ${coverNote}${cnDatePart}${amndPart} OF ${insuranceCo}, BOGURA BRANCH, BOGURA, BANGLADESH.`);
            curY += lineSpacing;
            drawWrapped('WE CERTIFY THAT THE COUNTRY OF ORIGIN IS MARKED IN ALL THE PACKETS/BAGS. WE DO THAT THE GOODS ARE SHIPED STRICTLY IN ACCORDANCE WITH THE SPECIFICATION HERE BY CERTIFY QUANTITY AND', false);

            if (isPiRevised) {
                if (record.lcAmendment) {
                    drawWrapped(`PRICE AS PER PROFORMA INVOICE: ${record.piNumber || ''} Date:${formatDate(record.piDate)}`, true);
                } else {
                    drawWrapped(`PRICE AS PER PROFORMA INVOICE: ${cleanPiNumber} Date:${formatDate(pi?.date || '')}`, true);
                    drawWrapped(`& REVISED PI NO: ${record.piNumber || ''} Date:${formatDate(record.piDate)}`, true);
                }
            } else {
                drawWrapped(`PRICE AS PER PROFORMA INVOICE: ${piNo || record.piNumber || ''} Date:${piDate || formatDate(record.piDate)}`, true);
            }

            const buyerOrderRaw = String(record.buyerOrderNo || pi?.buyerOrderNo || '').trim();
            const fallbackDateStr = formatDate(record.buyerOrderDate || pi?.buyerOrderDate) || '';
            const parsedBO = parseBuyerOrder(buyerOrderRaw, fallbackDateStr);
            if (parsedBO && (parsedBO.prefixTitle || parsedBO.orderNoPart)) {
                const isDuplicate = !parsedBO.prefixTitle && parsedBO.orderNoPart === (record.piNumber || '').trim();
                if (!isDuplicate) {
                    const boPrefix = parsedBO.prefixTitle || "BUYER'S ORDER NO:";
                    const boDate = parsedBO.datePart ? ` ${parsedBO.datePart}` : '';
                    const boLine = `& ${boPrefix} ${parsedBO.orderNoPart}${boDate}`;
                    drawWrapped(boLine, true);
                    if (parsedBO.validityNote) {
                        drawWrapped(`(${parsedBO.validityNote})`, true);
                    }
                }
            }

            if (record.trNumber) {
                const trDateStr = record.trDate ? formatDate(record.trDate) : '';
                const trLine = trDateStr ? `UNDER TR NO. ${record.trNumber} DATE:${trDateStr}` : `UNDER TR NO. ${record.trNumber}`;
                drawWrapped(trLine, true);
                curY += lineSpacing;
            }
        } else {
            drawLine([
                { text: "IMPORTED AGAINST " },
                { text: "IRC NO-", bold: true },
                { text: irc, bold: true }
            ]);
            const cnDatePart = cnDate ? `, DATED.${cnDate}` : '';
            const amndPart = coverNoteAmnd ? `. ${coverNoteAmnd}` : '';
            drawLine([
                { text: `UNDER INSURANCE COVER NOTE NO: ${coverNote}${cnDatePart}${amndPart}`, bold: true }
            ]);
            drawLine([
                { text: "OF " },
                { text: insuranceCo, bold: true },
                { text: ", BOGURA BRANCH, BOGURA, BANGLADESH." }
            ]);
            curY += lineSpacing;
            drawLine([{ text: "WE CERTIFY THAT THE COUNTRY OF ORIGIN IS MARKED IN ALL THE" }]);
            drawLine([{ text: "PACKETS/BAGS. WE DO THAT THE GOODS ARE SHIPED STRICTLY IN" }]);
            drawLine([{ text: "ACCORDANCE WITH THE SPECIFICATION HERE BY CERTIFY QUANTITY AND" }]);

            if (isPiRevised) {
                if (record.lcAmendment) {
                    drawLine([
                        { text: "PRICE AS PER PROFORMA INVOICE: ", bold: true },
                        { text: record.piNumber || '', bold: true },
                        { text: " Date:", bold: true },
                        { text: formatDate(record.piDate), bold: true }
                    ]);
                } else {
                    drawLine([
                        { text: "PRICE AS PER PROFORMA INVOICE: ", bold: true },
                        { text: cleanPiNumber, bold: true },
                        { text: " Date:", bold: true },
                        { text: formatDate(pi?.date || ''), bold: true }
                    ]);
                    drawLine([
                        { text: "& REVISED PI NO: ", bold: true },
                        { text: record.piNumber || '', bold: true },
                        { text: " Date:", bold: true },
                        { text: formatDate(record.piDate), bold: true }
                    ]);
                }
            } else {
                drawLine([
                    { text: "PRICE AS PER PROFORMA INVOICE: ", bold: true },
                    { text: piNo || record.piNumber || '', bold: true },
                    { text: " Date:", bold: true },
                    { text: piDate || formatDate(record.piDate), bold: true }
                ]);
            }

            const buyerOrderRaw = String(record.buyerOrderNo || pi?.buyerOrderNo || '').trim();
            const fallbackDateStr = formatDate(record.buyerOrderDate || pi?.buyerOrderDate) || '';
            const parsedBO = parseBuyerOrder(buyerOrderRaw, fallbackDateStr);
            if (parsedBO && (parsedBO.prefixTitle || parsedBO.orderNoPart)) {
                const isDuplicate = !parsedBO.prefixTitle && parsedBO.orderNoPart === (record.piNumber || '').trim();
                if (!isDuplicate) {
                    const boPrefix = parsedBO.prefixTitle || "BUYER'S ORDER NO:";
                    const boDate = parsedBO.datePart ? ` ${parsedBO.datePart}` : '';
                    drawLine([
                        { text: `& ${boPrefix} `, bold: true },
                        { text: parsedBO.orderNoPart, bold: true },
                        { text: boDate, bold: true }
                    ]);
                    if (parsedBO.validityNote) {
                        drawLine([
                            { text: `(${parsedBO.validityNote})`, bold: true }
                        ]);
                    }
                }
            }

            if (record.trNumber) {
                const trDateStr = record.trDate ? formatDate(record.trDate) : '';
                drawLine([
                    { text: "UNDER TR NO. ", bold: true },
                    { text: trDateStr ? `${record.trNumber} DATE:${trDateStr}` : record.trNumber, bold: true }
                ]);
                curY += lineSpacing;
            }
        }

        if (showSafta) {
            const ipNumberVal = record.ipNumber || pi?.ipNumber || '';
            const ipNumbersList = ipNumberVal.split(',').map(s => s.trim()).filter(Boolean);

            let filteredIpNumbersList = ipNumbersList;
            if (isPiRevised && pi?.revisions?.length > 0) {
                let targetRevIndex = -1;
                if (record.selectedRevisionNo) {
                    targetRevIndex = pi.revisions.findIndex(r => r.reviseNo === record.selectedRevisionNo);
                }
                if (targetRevIndex === -1 && record.lcAmendment) {
                    const revNumMatch = record.lcAmendment.match(/\d+/);
                    if (revNumMatch) {
                        const amndIdx = parseInt(revNumMatch[0], 10);
                        targetRevIndex = pi.revisions.findIndex(r => r.reviseNo !== 'Original PI' && r.reviseNo.includes(String(amndIdx)));
                        if (targetRevIndex === -1 && pi.revisions[amndIdx]) {
                            targetRevIndex = amndIdx;
                        }
                    }
                }
                if (targetRevIndex === -1) {
                    targetRevIndex = pi.revisions.length - 1;
                }

                const currentRev = pi.revisions[targetRevIndex] || pi;
                const prevRev = targetRevIndex > 0 ? pi.revisions[targetRevIndex - 1] : (pi.revisions.find(r => r.reviseNo === 'Original PI') || pi);
                const prevProducts = prevRev?.productsList || [];
                const changedProducts = [];

                (currentRev.productsList || []).forEach(p => {
                    const prevProd = prevProducts.find(op => op.productName?.trim().toLowerCase() === p.productName?.trim().toLowerCase());
                    const prevQty = prevProd ? (parseFloat(prevProd.quantity) || 0) : 0;
                    const curQty = parseFloat(p.quantity) || 0;
                    if (curQty - prevQty > 0) {
                        changedProducts.push(p.productName?.trim().toLowerCase());
                    }
                });

                if (changedProducts.length > 0) {
                    const matchedIps = ipNumbersList.filter(ipNo => {
                        const ipRec = ipRecords.find(i => i.ipNumber === ipNo);
                        const ipProdName = ipRec?.productName?.trim().toLowerCase() || '';
                        return changedProducts.includes(ipProdName);
                    });
                    if (matchedIps.length > 0) {
                        filteredIpNumbersList = matchedIps;
                    }
                }
            }

            const ipDisplayStr = filteredIpNumbersList.length > 0 ? filteredIpNumbersList.map(ipNo => {
                const ipRec = ipRecords.find(i => i.ipNumber === ipNo);
                const rawDate = ipRec?.openingDate || record.ipDate || pi?.ipDate || '';
                const formattedIpDate = rawDate ? formatDate(rawDate) : '';
                return formattedIpDate ? `${ipNo} DT.${formattedIpDate}` : ipNo;
            }).join(', ') : 'N/A';

            if (maxWidth > 0) {
                drawWrapped(`IMPORT PERMIT NO. ${ipDisplayStr}`);
            } else {
                drawLine([
                    { text: "IMPORT PERMIT NO. ", bold: true },
                    { text: ipDisplayStr, bold: true }
                ]);
            }
        }

        if (maxWidth > 0) {
            drawWrapped(`IMPORTERS TIN NO.${tin}, & BIN-${bin}`, true);
            if (bankBin) {
                drawWrapped(`BANK BIN-${bankBin}`, true);
            }
            drawWrapped('Export Standard packing', false);
            drawWrapped(`COUNTRY OF ORIGIN ${countryOrigin.toUpperCase()}`, true);
        } else {
            drawLine([
                { text: "IMPORTERS TIN NO.", bold: true },
                { text: tin, bold: true },
                { text: ", & " },
                { text: "BIN-", bold: true },
                { text: bin, bold: true }
            ]);

            if (bankBin) {
                drawLine([
                    { text: "BANK BIN-", bold: true },
                    { text: bankBin, bold: true }
                ]);
            }

            drawLine([{ text: "Export Standard packing" }]);

            drawLine([
                { text: "COUNTRY OF ORIGIN ", bold: true },
                { text: countryOrigin.toUpperCase(), bold: true }
            ]);
        }
        return curY;
    };

    const preCarriageBy = record.preCarriageBy && record.preCarriageBy !== 'ROAD' ? record.preCarriageBy : (pi?.preCarriageBy || record.preCarriageBy || 'ROAD');
    const placeOfReceipt = record.placeOfReceipt && record.placeOfReceipt !== 'BY ROAD' ? record.placeOfReceipt : (pi?.placeOfReceipt || pi?.placeOfReceiptByPreCarrier || record.placeOfReceipt || 'BY ROAD');
    const vesselFlightNo = record.vesselFlightNo && record.vesselFlightNo !== 'BY TRUCK' ? record.vesselFlightNo : (pi?.vesselFlightNo || record.vesselFlightNo || 'BY TRUCK');
    const portOfLoading = record.portOfLoading || pi?.portOfLoading || 'ANY PLACE OF INDIA';
    const portOfDischarge = record.portOfDischarge || pi?.portOfDischarge || '';
    const finalDestination = record.finalDestination && record.finalDestination !== 'BANGLADESH' ? record.finalDestination : (pi?.finalDestination || record.finalDestination || 'BANGLADESH');

    const productsList = (record.productsList && record.productsList.length > 0 ? record.productsList : []).map(prod => {
        const piProd = pi?.productsList?.find(p => p.productName?.toLowerCase() === prod.productName?.toLowerCase());

        let qty = prod.quantity;
        let amt = prod.amount;
        let totFrt = prod.totalFreight;

        if ((!qty || parseFloat(qty) === 0) && isPiRevised && pi?.revisions?.length > 0) {
            let targetRevIndex = -1;
            if (record.selectedRevisionNo) {
                targetRevIndex = pi.revisions.findIndex(r => r.reviseNo === record.selectedRevisionNo);
            }
            if (targetRevIndex === -1 && record.lcAmendment) {
                const revNumMatch = record.lcAmendment.match(/\d+/);
                if (revNumMatch) {
                    const amndIdx = parseInt(revNumMatch[0], 10);
                    targetRevIndex = pi.revisions.findIndex(r => r.reviseNo !== 'Original PI' && r.reviseNo.includes(String(amndIdx)));
                    if (targetRevIndex === -1 && pi.revisions[amndIdx]) {
                        targetRevIndex = amndIdx;
                    }
                }
            }
            if (targetRevIndex === -1) {
                targetRevIndex = pi.revisions.length - 1;
            }

            const currentRev = pi.revisions[targetRevIndex] || pi;
            const prevRev = targetRevIndex > 0 ? pi.revisions[targetRevIndex - 1] : (pi.revisions.find(r => r.reviseNo === 'Original PI') || pi);
            const prevProducts = prevRev?.productsList || [];
            const prevProd = prevProducts.find(op => op.productName?.trim().toLowerCase() === prod.productName?.trim().toLowerCase());

            const curProd = (currentRev.productsList || []).find(p => p.productName?.trim().toLowerCase() === prod.productName?.trim().toLowerCase()) || piProd;
            const prevQty = prevProd ? (parseFloat(prevProd.quantity) || 0) : 0;
            const curQty = curProd ? (parseFloat(curProd.quantity) || 0) : 0;
            const diffQty = curQty - prevQty;

            if (diffQty > 0) {
                qty = String(diffQty);
                amt = String((diffQty * (parseFloat(prod.rate || curProd?.rate || 0))).toFixed(2));
                totFrt = String((diffQty * (parseFloat(prod.freight || curProd?.freight || 0))).toFixed(2));
            }
        }

        return {
            ...prod,
            bagCount: prod.bagCount,
            packingType: prod.packingType,
            quantity: qty,
            rate: prod.rate || piProd?.rate || '',
            amount: amt || (qty && prod.rate ? String((parseFloat(qty) * parseFloat(prod.rate)).toFixed(2)) : (piProd?.amount || '')),
            freight: prod.freight || piProd?.freight || '',
            totalFreight: totFrt || (qty && prod.freight ? String((parseFloat(qty) * parseFloat(prod.freight)).toFixed(2)) : (piProd?.totalFreight || ''))
        };
    });

    // Main Border
    doc.setDrawColor(0);
    doc.setLineWidth(0.1);
    doc.rect(margin, margin + 8, contentWidth, pageHeight - (2 * margin) - 8);

    // --- Header ---
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("INVOICE-CUM PACKING LIST", pageWidth / 2, margin + 5.5, { align: 'center' });

    // --- Grid Layout ---
    const leftColWidth = contentWidth * 0.55;
    const rightColWidth = contentWidth - leftColWidth;
    const midX = margin + leftColWidth;

    // Row 1: Exporter vs PI Info
    let y = margin + 8;
    const rawPlPiNumber = record.piNumber || pi?.piNumber || '';
    const cleanPlPiNumber = rawPlPiNumber.replace('(REVISED)', '').trim();
    const plPiList = (record.piNumbers && Array.isArray(record.piNumbers) && record.piNumbers.length > 0)
        ? record.piNumbers.map(s => String(s).replace('(REVISED)', '').trim()).filter(Boolean)
        : cleanPlPiNumber.split(',').map(s => s.trim()).filter(Boolean);
    const displayPlPis = plPiList.length > 0 ? plPiList : (cleanPlPiNumber ? [cleanPlPiNumber] : ['']);

    const buyerOrderRaw = String(record.buyerOrderNo || pi?.buyerOrderNo || '').trim();
    const fallbackDateStr = formatDate(record.buyerOrderDate || pi?.buyerOrderDate) || '';
    const parsedBO = parseBuyerOrder(buyerOrderRaw, fallbackDateStr);
    const hasStructuredBO = Boolean(parsedBO && (parsedBO.prefixTitle || parsedBO.validityNote));
    const hasPlainBO = Boolean(parsedBO && !hasStructuredBO && (parsedBO.orderNoPart || parsedBO.datePart));

    let extraBoHeight = 0;
    if (hasStructuredBO) {
        extraBoHeight = 8;
    } else if (hasPlainBO) {
        extraBoHeight = 4;
    }

    const extraPiLines = displayPlPis.length > 1 ? (displayPlPis.length - 1) : 0;
    const extraHeight = extraPiLines * 4;
    const row1Height = (isPiRevised ? 37.5 : 33.5) + extraHeight + extraBoHeight;
    doc.rect(margin, y, leftColWidth, row1Height);
    doc.rect(midX, y, rightColWidth, row1Height);

    // Exporter Content
    doc.setFontSize(13.5);
    doc.setFont("helvetica", "bold");
    doc.text("Exporter", margin + leftColWidth / 2, y + 5, { align: 'center' });
    const eLW = doc.getTextWidth("Exporter");
    doc.line(margin + (leftColWidth / 2) - (eLW / 2), y + 6, margin + (leftColWidth / 2) + (eLW / 2), y + 6);

    const exporterName = String(record.exporterName || '').trim();
    const maxExpNameWidth = leftColWidth - 8;
    const expNameFontSize = fitFontSizeOneLine(doc, exporterName, maxExpNameWidth, 14, 7.5, 'bold');
    doc.setFontSize(expNameFontSize);
    doc.setFont("helvetica", "bold");
    const nameLines = doc.splitTextToSize(exporterName, maxExpNameWidth);
    const exporterNameY = (isPiRevised || displayPlPis.length > 1) ? y + 12 : y + 11.5;
    doc.text(nameLines, margin + leftColWidth / 2, exporterNameY, { align: 'center' });

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    let exporterInfo = record.exporterAddress || '';
    exporterInfo = formatExporterAddressOneLine(exporterInfo);
    const exporter = exporters?.find(e => e.name === (record.exporterName || pi?.exporterName));
    const exporterPhone = record.exporterContact || exporter?.phone || '';
    const exporterEmail = record.exporterEmail || exporter?.email || '';
    if (exporterPhone) {
        exporterInfo = exporterInfo.trim() + `\nPhone: ${exporterPhone}`;
    }
    if (exporterEmail) {
        exporterInfo = exporterInfo.trim() + `\nEmail: ${exporterEmail}`;
    }
    const exporterAddressY = (nameLines.length > 1)
        ? Math.max(exporterNameY + (nameLines.length * (expNameFontSize * 0.35 + 1.2)), (isPiRevised || displayPlPis.length > 1) ? y + 17 : y + 16)
        : ((isPiRevised || displayPlPis.length > 1) ? y + 17 : y + 16);
    doc.text(doc.splitTextToSize(exporterInfo.trim(), leftColWidth - 10), margin + leftColWidth / 2, exporterAddressY, { align: 'center' });

    // Right: Invoice Info
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("Invoice No.& Date", midX + 2, y + 5.5);

    doc.setFontSize(10);
    doc.text(record.packingListNumber || '', midX + 2, y + 11);

    const dateVal = formatDate(record.date) || '';
    doc.setFontSize(8.5);
    doc.text("DATE-" + dateVal, midX + rightColWidth - 2, y + 11, { align: 'right' });

    doc.line(midX, y + 14, pageWidth - margin, y + 14);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text("Buyer's Order No /Proforma Invoice No.& Date", midX + 2, y + 17.5);

    let curY = y + 17.5;

    if (hasStructuredBO) {
        // PI Numbers FIRST
        curY += 3.5;
        if (isPiRevised) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            displayPlPis.forEach((pNum, idx) => {
                doc.text(pNum, midX + 2, curY + (idx * 4));
            });

            const origPiDateVal = formatDate(pi?.date || '') || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + origPiDateVal, midX + rightColWidth - 2, curY, { align: 'right' });

            curY += (displayPlPis.length * 4);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            doc.text(record.piNumber || '', midX + 2, curY);

            const revisedPiDateVal = formatDate(record.piDate) || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + revisedPiDateVal, midX + rightColWidth - 2, curY, { align: 'right' });
        } else {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(displayPlPis.length > 1 ? 8.5 : 9);
            displayPlPis.forEach((pNum, idx) => {
                doc.text(pNum, midX + 2, curY + (idx * 4));
            });

            const piDateVal = formatDate(record.piDate || pi?.date) || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + piDateVal, midX + rightColWidth - 2, curY, { align: 'right' });
            curY += (displayPlPis.length - 1) * 4;
        }

        // MASTER PROFORMA INVOICE details SECOND
        if (parsedBO.prefixTitle) {
            curY += 3.2;
            const prefixFs = fitFontSizeOneLine(doc, parsedBO.prefixTitle, rightColWidth - 4, 8.5, 6.5, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(prefixFs);
            doc.text(parsedBO.prefixTitle, midX + 2, curY);
        }

        curY += 3.2;
        let dateW = 0;
        if (parsedBO.datePart) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            dateW = doc.getTextWidth(parsedBO.datePart);
            doc.text(parsedBO.datePart, midX + rightColWidth - 2, curY, { align: 'right' });
        }
        if (parsedBO.orderNoPart) {
            const maxOrderW = Math.max(20, rightColWidth - 4 - (dateW > 0 ? (dateW + 4) : 0));
            const orderFs = fitFontSizeOneLine(doc, parsedBO.orderNoPart, maxOrderW, 8.5, 6, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(orderFs);
            doc.text(parsedBO.orderNoPart, midX + 2, curY);
        }

        if (parsedBO.validityNote) {
            curY += 2.8;
            const valFs = fitFontSizeOneLine(doc, parsedBO.validityNote, rightColWidth - 4, 7, 5.5, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(valFs);
            doc.text(parsedBO.validityNote, midX + 2, curY);
        }

    } else if (hasPlainBO) {
        // PI Numbers FIRST
        curY += 3.5;
        if (isPiRevised) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            displayPlPis.forEach((pNum, idx) => {
                doc.text(pNum, midX + 2, curY + (idx * 4));
            });

            const origPiDateVal = formatDate(pi?.date || '') || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + origPiDateVal, midX + rightColWidth - 2, curY, { align: 'right' });

            curY += (displayPlPis.length * 4);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            doc.text(record.piNumber || '', midX + 2, curY);

            const revisedPiDateVal = formatDate(record.piDate) || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + revisedPiDateVal, midX + rightColWidth - 2, curY, { align: 'right' });
        } else {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(displayPlPis.length > 1 ? 8.5 : 9);
            displayPlPis.forEach((pNum, idx) => {
                doc.text(pNum, midX + 2, curY + (idx * 4));
            });

            const piDateVal = formatDate(record.piDate || pi?.date) || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + piDateVal, midX + rightColWidth - 2, curY, { align: 'right' });
            curY += (displayPlPis.length - 1) * 4;
        }

        // Plain Buyer Order SECOND
        curY += 3.5;
        let dateW = 0;
        if (parsedBO.datePart) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            dateW = doc.getTextWidth(parsedBO.datePart);
            doc.text(parsedBO.datePart, midX + rightColWidth - 2, curY, { align: 'right' });
        }
        if (parsedBO.orderNoPart) {
            const maxOrderW = Math.max(20, rightColWidth - 4 - (dateW > 0 ? (dateW + 4) : 0));
            const orderFs = fitFontSizeOneLine(doc, parsedBO.orderNoPart, maxOrderW, 8.5, 6, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(orderFs);
            doc.text(parsedBO.orderNoPart, midX + 2, curY);
        }

    } else {
        if (isPiRevised) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            displayPlPis.forEach((pNum, idx) => {
                doc.text(pNum, midX + 2, y + 22.5 + (idx * 4));
            });

            const origPiDateVal = formatDate(pi?.date || '') || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + origPiDateVal, midX + rightColWidth - 2, y + 22.5, { align: 'right' });

            curY = y + 22.5 + (displayPlPis.length * 4);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            doc.text(record.piNumber || '', midX + 2, curY);

            const revisedPiDateVal = formatDate(record.piDate) || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + revisedPiDateVal, midX + rightColWidth - 2, curY, { align: 'right' });
        } else {
            curY = y + 22.5;
            doc.setFont("helvetica", "bold");
            doc.setFontSize(displayPlPis.length > 1 ? 8.5 : 9);
            displayPlPis.forEach((pNum, idx) => {
                doc.text(pNum, midX + 2, curY + (idx * 4));
            });

            const piDateVal = formatDate(record.piDate || pi?.date) || '';
            doc.setFontSize(8.5);
            doc.text("DATE-" + piDateVal, midX + rightColWidth - 2, curY, { align: 'right' });
            curY += (displayPlPis.length - 1) * 4;
        }
    }

    const divLineY = curY + 2.8;
    doc.line(midX, divLineY, pageWidth - margin, divLineY);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("Seller (if other than consigner)", midX + 2, divLineY + 3.5);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    const buyerLines = doc.splitTextToSize(buyerName || '', rightColWidth - 5);
    doc.text(buyerLines, midX + 2, divLineY + 6.5);

    // Row 2: Importer vs Country/Terms/LC Box
    y += row1Height;

    doc.setFontSize(9);
    let cleanTerms = termsDeliveryPayment || '';
    const againstIndex = cleanTerms.toUpperCase().indexOf('AGAINST');
    if (againstIndex !== -1) {
        cleanTerms = cleanTerms.substring(0, againstIndex + 7).trim();
    }
    // Collapse soft newlines so "AGAINST" is not orphaned on its own line.
    cleanTerms = cleanTerms.replace(/ ?\n/g, ' ').trim();
    const termsLines = doc.splitTextToSize(cleanTerms, rightColWidth - 5);
    const termsHeight = termsLines.length * 4;
    let row2Height = Math.max(55, 24 + termsHeight);
    doc.rect(margin, y, leftColWidth, row2Height);
    doc.rect(midX, y, rightColWidth, row2Height);

    // Importer
    doc.setFontSize(13.5);
    doc.setFont("helvetica", "bold");
    doc.text("Importer", margin + leftColWidth / 2, y + 5, { align: 'center' });
    const iLW = doc.getTextWidth("Importer");
    doc.line(margin + (leftColWidth / 2) - (iLW / 2), y + 6, margin + (leftColWidth / 2) + (iLW / 2), y + 6);

    const partyName = String(record.partyName || '').trim();
    const maxImpNameWidth = leftColWidth - 8;
    const impNameFontSize = fitFontSizeOneLine(doc, partyName, maxImpNameWidth, 14, 7.5, 'bold');
    doc.setFontSize(impNameFontSize);
    doc.setFont("helvetica", "bold");
    const pnLines = doc.splitTextToSize(partyName, maxImpNameWidth);
    const impNameY = y + 11.5;
    doc.text(pnLines, margin + leftColWidth / 2, impNameY, { align: 'center' });

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    let impInfo = record.partyAddress || '';
    const phone = record.partyContact || importer?.phone || '';
    const email = record.partyEmail || importer?.email || '';
    if (phone) {
        impInfo = impInfo.trim() + `\nPhone: ${phone}`;
    }
    if (email) {
        impInfo = impInfo.trim() + `\nEmail: ${email}`;
    }
    const impAddressY = (pnLines.length > 1)
        ? Math.max(y + 16.5, impNameY + (pnLines.length * (impNameFontSize * 0.35 + 1.2)))
        : y + 16.5;
    doc.text(doc.splitTextToSize(impInfo.trim(), leftColWidth - 10), margin + leftColWidth / 2, impAddressY, { align: 'center' });

    // Shipping rows (left)
    doc.line(margin, y + 29, margin + leftColWidth, y + 29);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text("Pre-Carriage by", margin + leftColWidth / 4, y + 32, { align: 'center' });
    doc.text("Place of Receipt by Pre-Carrier", margin + (3 * leftColWidth / 4), y + 32, { align: 'center' });
    doc.setFontSize(8.5);
    doc.text(preCarriageBy, margin + leftColWidth / 4, y + 36, { align: 'center' });
    doc.text(placeOfReceipt, margin + (3 * leftColWidth / 4), y + 36, { align: 'center' });

    doc.line(margin, y + 38.5, margin + leftColWidth, y + 38.5);
    doc.setFontSize(8.5);
    doc.text("Vessel/Flight No.", margin + leftColWidth / 4, y + 41.5, { align: 'center' });
    doc.text("Port of Loading", margin + (3 * leftColWidth / 4), y + 41.5, { align: 'center' });
    doc.setFontSize(8.5);
    doc.text(vesselFlightNo, margin + leftColWidth / 4, y + 45.5, { align: 'center' });
    doc.text(portOfLoading, margin + (3 * leftColWidth / 4), y + 45.5, { align: 'center' });

    doc.line(margin, y + 47.5, margin + leftColWidth, y + 47.5);
    doc.setFontSize(8.5);
    doc.text("Port of Discharge", margin + leftColWidth / 4, y + 50.5, { align: 'center' });
    doc.text("Final Destination", margin + (3 * leftColWidth / 4), y + 50.5, { align: 'center' });
    doc.setFontSize(8.5);
    doc.text(portOfDischarge, margin + leftColWidth / 4, y + 53.5, { align: 'center' });
    doc.text(finalDestination, margin + (3 * leftColWidth / 4), y + 53.5, { align: 'center' });
    doc.line(margin + (leftColWidth / 2), y + 29, margin + (leftColWidth / 2), y + row2Height);

    // Right: Country of Origin / Final Destination
    const subW = rightColWidth / 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("Country of Origin", midX + 2, y + 3);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(countryOrigin, midX + 2, y + 7);

    doc.line(midX + subW, y, midX + subW, y + 10);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("Country of Final Destination", midX + subW + 2, y + 3);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(countryFinalDest, midX + subW + 2, y + 7);

    doc.line(midX, y + 10, pageWidth - margin, y + 10);

    // Terms of Delivery and Payment
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.text("Terms of Delivery and payment:", midX + 2, y + 14);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(termsLines, midX + 2, y + 20);

    // End of Terms box

    // End of Terms box

    // LC Box starting dynamically below the terms text
    let lcNo = record.lcNumber || lc?.lcNo || '';
    if (lcNo) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        let lcY = y + 20 + (termsLines.length * 4.5);
        doc.text(`LC NO: ${lcNo}   DATE: ${formatDate(record.lcDate || lc?.openingDate || lc?.lcDate)}`, midX + 2, lcY);

        if (lcAmendment) {
            lcY += 4.5;
            doc.text(lcAmendment, midX + 2, lcY);
        }

        if (bankName) {
            lcY += 4.5;
            let bankText = `OF ${bankName}`;
            if (branchName) {
                bankText += `,\n${branchName}`;
            }
            const bankLines = doc.splitTextToSize(bankText, rightColWidth - 5);
            doc.text(bankLines, midX + 2, lcY);
        }
    }

    y += row2Height;

    // --- Table Section (4-column) ---
    const numProducts = productsList.length;
    // Certification block is drawn via drawDescriptionBlock (not descriptionGoods / terms text)
    const certFontSize = getCertBlockFontSize(numProducts);
    const certBlockLineCount = 13 + (record.trNumber ? 2 : 0) + (showSafta ? 1 : 0);

    const tableBody = [];
    const firstRowIndexForProduct = [];
    let saftaRowIndex = -1;

    const getProductTableFonts = (count) => {
        if (count === 1) return { value: 11, label: 9, freight: 10 };
        if (count === 2) return { value: 9, label: 7.5, freight: 8.5 };
        return { value: 8, label: 7, freight: 7.5 };
    };
    const numericFonts = getProductTableFonts(numProducts);
    const numericCellPadding = numProducts > 1
        ? { top: 1, left: 1, right: 1, bottom: 1 }
        : { top: 1.5, left: 1.5, right: 1.5, bottom: 1.5 };
    const productRowHeight = (count, withFreight) => {
        if (count === 1) return undefined;
        return withFreight ? 16 : 14;
    };
    const numericCellStyleBase = {
        halign: 'center',
        fontStyle: 'bold',
        valign: 'top',
        textColor: [255, 255, 255],
        cellPadding: numericCellPadding
    };

    const isIndianHsCodeEnabled = (prod, pIdx) => {
        if (record.showIndHsCode === false || pi?.showIndHsCode === false) {
            return false;
        }
        if (prod && prod.showIndHsCode === false) {
            return false;
        }
        const piProd = pi?.productsList?.find(p => (p.productName || '').trim().toLowerCase() === (prod?.productName || '').trim().toLowerCase()) || pi?.productsList?.[pIdx];
        if (piProd && piProd.showIndHsCode === false) {
            return false;
        }
        return Boolean(
            record.showIndHsCode === true ||
            pi?.showIndHsCode === true ||
            prod?.showIndHsCode === true ||
            piProd?.showIndHsCode === true
        );
    };

    const getProductIndHsCode = (prod, pIdx) => {
        const piProd = pi?.productsList?.find(p => (p.productName || '').trim().toLowerCase() === (prod?.productName || '').trim().toLowerCase()) || pi?.productsList?.[pIdx];
        return prod?.hsCodeInd || piProd?.hsCodeInd || pi?.hsCodeInd || '';
    };

    productsList.forEach((prod, pIdx) => {
        const hasFreight = prod.freight && parseFloat(prod.freight) > 0;
        const isLastProduct = pIdx === numProducts - 1;
        const indHsCode = getProductIndHsCode(prod, pIdx);
        const indHsEnabled = Boolean(indHsCode && isIndianHsCodeEnabled(prod, pIdx));
        const hasDoubleHsCode = indHsEnabled;
        let rowHeight = productRowHeight(numProducts, hasFreight);
        if (rowHeight && hasDoubleHsCode) {
            rowHeight += 3;
        }

        firstRowIndexForProduct.push(tableBody.length);

        let requiredNewlines = 1;
        if (hasDoubleHsCode) requiredNewlines += 1;
        if (showSafta && isLastProduct && (!hasFreight || numProducts === 1)) requiredNewlines += 2.5;
        if (numProducts === 1) {
            requiredNewlines += 2;
        } else {
            requiredNewlines = hasDoubleHsCode ? 2 : 1;
        }

        let cellText = "\n".repeat(requiredNewlines);
        if (numProducts === 1) {
            cellText += "\n\n" + "\n".repeat(certBlockLineCount);
        }

        let bottomPadding = 2;
        let singleRowMinHeight = undefined;
        if (numProducts === 1) {
            const descTextHeight = getDescriptionBlockHeight(certFontSize, 108);
            const firstIndHsCode = getProductIndHsCode(prod, 0);
            const firstIndHsEnabled = Boolean(firstIndHsCode && isIndianHsCodeEnabled(prod, 0));
            const hasFirstDoubleHsCode = firstIndHsEnabled;
            const offsetToDesc = -1 + 7.5 + (hasFirstDoubleHsCode ? 4 : 0) + (showSafta ? 16.5 : 0) + 6;
            if (record.productsImage) {
                try {
                    const imgProps = doc.getImageProperties(record.productsImage);
                    const cellW = 108;
                    const maxAvailableForSingleRow = Math.max(35, pageHeight - margin - 22 - y - 8);
                    const maxImgH = Math.max(15, maxAvailableForSingleRow - offsetToDesc - descTextHeight - 6);
                    let imgW = cellW;
                    let imgH = (imgProps.height * imgW) / imgProps.width;
                    if (imgH > maxImgH) {
                        imgH = maxImgH;
                        imgW = (imgProps.width * imgH) / imgProps.height;
                    }
                    bottomPadding = imgH + 6;
                    singleRowMinHeight = Math.min(maxAvailableForSingleRow, offsetToDesc + descTextHeight + imgH + 6);
                } catch (e) {
                    console.error('Error calculating productsImage bottomPadding:', e);
                    bottomPadding = 40;
                    singleRowMinHeight = offsetToDesc + descTextHeight + 40 + 6;
                }
            } else if (record.productsText) {
                try {
                    doc.setFont("helvetica", "normal");
                    doc.setFontSize(8);
                    const textLines = doc.splitTextToSize(record.productsText, 108);
                    const textHeight = textLines.length * 3.5;
                    bottomPadding = textHeight + 6;
                    singleRowMinHeight = offsetToDesc + descTextHeight + textHeight + 6;
                } catch (e) {
                    console.error('Error calculating productsText bottomPadding:', e);
                    bottomPadding = 30;
                    singleRowMinHeight = offsetToDesc + descTextHeight + 30 + 6;
                }
            } else {
                bottomPadding = showSafta ? 15 : 40;
                singleRowMinHeight = showSafta ? offsetToDesc + descTextHeight + 15 : offsetToDesc + descTextHeight + 40;
            }
        }

        const descCellStyle = {
            halign: 'left',
            fontSize: numProducts === 1 ? 7.5 : 9,
            cellPadding: { top: 2, left: 2, right: 2, bottom: bottomPadding },
            valign: 'top'
        };
        if (rowHeight) descCellStyle.minCellHeight = rowHeight;
        else if (singleRowMinHeight) descCellStyle.minCellHeight = singleRowMinHeight;

        const numericCellStyle = {
            ...numericCellStyleBase,
            ...(rowHeight ? { minCellHeight: rowHeight } : {}),
            ...(singleRowMinHeight ? { minCellHeight: singleRowMinHeight } : {})
        };

        tableBody.push([
            { content: cellText, rowSpan: 1, styles: descCellStyle },
            { content: ' ', styles: { ...numericCellStyle } },
            { content: ' ', styles: { ...numericCellStyle } },
            {
                content: ' ',
                styles: {
                    ...numericCellStyle,
                    halign: numProducts > 1 ? 'center' : 'right'
                }
            }
        ]);

        if (showSafta && isLastProduct && hasFreight && numProducts > 1) {
            tableBody.push([
                {
                    content: "THE CERTIFICATE OF ORIGIN UNDER SAFTA\n(South Asian Free Trade Area)",
                    colSpan: 1,
                    styles: {
                        halign: 'center',
                        valign: 'middle',
                        fontStyle: 'bold',
                        fontSize: 9,
                        cellPadding: { top: 3, bottom: 3 }
                    }
                },
                { content: '', styles: { halign: 'center' } },
                { content: '', styles: { halign: 'center' } },
                { content: '', styles: { halign: 'center' } }
            ]);
            saftaRowIndex = tableBody.length - 1;
        }
    });

    if (productsList.length > 1) {
        const descColWidth = contentWidth - 76;
        const descFontSize = certFontSize;
        const topPadding = 4;
        let exactDescHeight = getDescriptionBlockHeight(descFontSize, descColWidth - 6);
        let descRowHeight = topPadding + exactDescHeight + 4;
        if (record.productsImage) {
            try {
                const imgProps = doc.getImageProperties(record.productsImage);
                const cellW = descColWidth - 6;
                let productsRowsHeight = 0;
                productsList.forEach((prod, pIdx) => {
                    const hasFreight = prod.freight && parseFloat(prod.freight) > 0;
                    const indHsCode = getProductIndHsCode(prod, pIdx);
                    const indHsEnabled = Boolean(indHsCode && isIndianHsCodeEnabled(prod, pIdx));
                    const hasDoubleHsCode = indHsEnabled;
                    let rH = productRowHeight(numProducts, hasFreight);
                    if (rH && hasDoubleHsCode) rH += 3;
                    productsRowsHeight += (rH || 14);
                });
                const tableHeaderHeight = 8;
                const maxAvailableForDescRow = Math.max(35, pageHeight - margin - 22 - y - tableHeaderHeight - productsRowsHeight);
                const maxImgH = Math.max(15, maxAvailableForDescRow - (topPadding + exactDescHeight) - 6);
                let imgW = cellW;
                let imgH = (imgProps.height * imgW) / imgProps.width;
                if (imgH > maxImgH) {
                    imgH = maxImgH;
                    imgW = (imgProps.width * imgH) / imgProps.height;
                }
                descRowHeight = Math.min(maxAvailableForDescRow, topPadding + exactDescHeight + imgH + 6);
            } catch (e) {
                descRowHeight = exactDescHeight + 35;
            }
        } else if (record.productsText) {
            try {
                doc.setFont("helvetica", "normal");
                doc.setFontSize(8);
                const textLines = doc.splitTextToSize(record.productsText, descColWidth - 6);
                const textHeight = textLines.length * 3.5;
                descRowHeight = topPadding + exactDescHeight + textHeight + 6;
            } catch (e) {
                descRowHeight = exactDescHeight + 25;
            }
        }
        tableBody.push([
            {
                content: ' ',
                colSpan: 1,
                styles: {
                    halign: 'left',
                    fontStyle: 'normal',
                    fontSize: descFontSize,
                    cellPadding: { top: 2, left: 2, right: 2, bottom: 2 },
                    minCellHeight: descRowHeight,
                    valign: 'top'
                }
            },
            { content: '', styles: { halign: 'center' } },
            { content: '', styles: { halign: 'center' } },
            { content: '', styles: { halign: 'center' } }
        ]);
    }

    autoTable(doc, {
        startY: y,
        rowPageBreak: 'avoid',
        pageBreak: 'avoid',
        margin: { left: margin, right: margin, top: margin, bottom: margin },
        theme: 'grid',
        tableLineColor: [0, 0, 0],
        tableLineWidth: 0.1,
        styles: {
            fontSize: 9.5, cellPadding: 1.5, lineColor: [0, 0, 0], lineWidth: 0.1,
            valign: 'top', textColor: [0, 0, 0], font: 'helvetica'
        },
        headStyles: {
            fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold',
            halign: 'center', lineWidth: 0.1, cellPadding: 1
        },
        head: [
            [
                { content: '', styles: { fillColor: [255, 255, 255] } },
                { content: 'Quantity\n(KG.)', styles: { fillColor: [235, 235, 235] } },
                { content: 'Rate USD\nPer KG.', styles: { fillColor: [235, 235, 235] } },
                { content: 'Amount\nUSD', styles: { fillColor: [235, 235, 235] } }
            ]
        ],
        body: tableBody,
        columnStyles: {
            0: { cellWidth: 'auto' },
            1: { cellWidth: 25, halign: 'center' },
            2: { cellWidth: 26, halign: 'center' },
            3: { cellWidth: 25, halign: numProducts > 1 ? 'center' : 'right' },
        },
        didDrawCell: (data) => {
            const drawNumericText = (text, x, y, fontSize, align) => {
                doc.setFont("helvetica", "bold");
                doc.setFontSize(fontSize);
                doc.setTextColor(0, 0, 0);
                doc.text(text, x, y, { align });
            };

            const drawProductNumericCells = (pIdx, cellX, cellY, cellWidth, colIndex) => {
                const prod = productsList[pIdx];
                const hasFreight = prod.freight && parseFloat(prod.freight) > 0;
                const qtyVal = prod.quantity ? parseFloat(prod.quantity).toLocaleString('en-US') : '0';
                const rateVal = prod.rate ? parseFloat(prod.rate).toFixed(3) : '0.000';
                const amtVal = prod.amount ? parseFloat(prod.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '0.00';
                const align = colIndex === 3 && numProducts === 1 ? 'right' : 'center';
                const textX = align === 'right' ? cellX + cellWidth - 2 : cellX + cellWidth / 2;
                const { value: valueFS, label: labelFS, freight: freightFS } = numericFonts;

                const primaryY = cellY + 6;
                const labelY = cellY + 10;
                const freightY = cellY + 15;

                if (colIndex === 1) {
                    drawNumericText(qtyVal, textX, primaryY, valueFS, align);
                    if (hasFreight) {
                        drawNumericText('Freight', textX, freightY, labelFS, 'center');
                    }
                    return;
                }

                if (colIndex === 2) {
                    drawNumericText(rateVal, textX, primaryY, valueFS, align);
                    drawNumericText('FOB VALUE', textX, labelY, labelFS, 'center');
                    if (hasFreight) {
                        const freightRateVal = parseFloat(prod.freight).toFixed(3);
                        drawNumericText(freightRateVal, textX, freightY, freightFS, 'center');
                    }
                    return;
                }

                if (colIndex === 3) {
                    drawNumericText(amtVal, textX, primaryY, valueFS, align);
                    if (hasFreight) {
                        const freightAmtVal = prod.totalFreight
                            ? parseFloat(prod.totalFreight).toLocaleString('en-IN', { minimumFractionDigits: 2 })
                            : '0.00';
                        drawNumericText(freightAmtVal, textX, freightY, freightFS, align);
                    }
                }
            };

            if (data.section === 'body' && data.column.index === 0 && firstRowIndexForProduct.includes(data.row.index)) {
                const pIdx = firstRowIndexForProduct.indexOf(data.row.index);
                const prod = productsList[pIdx];
                const pName = (prod.productName || '').toUpperCase();

                if (pIdx === 0) {
                    doc.setDrawColor(255, 255, 255);
                    doc.setLineWidth(1.5);
                    doc.line(data.cell.x + 0.5, data.cell.y, data.cell.x + data.cell.width - 0.5, data.cell.y);
                    doc.setDrawColor(0, 0, 0);
                    doc.setLineWidth(0.1);
                }

                const cellX = data.cell.x;
                const cellY = data.cell.y;
                const cellWidth = data.cell.width;
                const centerX = cellX + cellWidth / 2;
                const isMulti = productsList.length > 1;
                const numProds = productsList.length;
                let drawY = pIdx === 0 ? cellY - 1 : cellY + 5;
                let pNameSize = 20, hsCodeFS = 12, nameGap = 7.5;
                if (numProds === 2) {
                    pNameSize = 14; hsCodeFS = 11; nameGap = 6.5;
                } else if (numProds >= 3) {
                    pNameSize = 12; hsCodeFS = 10; nameGap = 5.5;
                }

                const maxPNameWidth = cellWidth - 10;
                const adjustedPNameSize = fitFontSizeOneLine(doc, pName, maxPNameWidth, pNameSize, 8, 'bold');
                doc.setFont("helvetica", "bold");
                doc.setFontSize(adjustedPNameSize);
                const pWidth = doc.getTextWidth(pName);

                if (pWidth <= maxPNameWidth) {
                    doc.text(pName, centerX, drawY, { align: 'center' });
                    doc.setLineWidth(0.3);
                    doc.line(centerX - pWidth / 2, drawY + 1.5, centerX + pWidth / 2, drawY + 1.5);
                    doc.setLineWidth(0.1);
                } else {
                    const wrapFS = 9.5;
                    doc.setFontSize(wrapFS);
                    const lines = doc.splitTextToSize(pName, maxPNameWidth);
                    const lineSpacing = 3.8;
                    const startY = drawY - ((lines.length - 1) * lineSpacing) / 2;
                    lines.forEach((line, lIdx) => {
                        doc.text(line, centerX, startY + (lIdx * lineSpacing), { align: 'center' });
                    });
                    const lastLineY = startY + ((lines.length - 1) * lineSpacing);
                    const lastLineWidth = doc.getTextWidth(lines[lines.length - 1]);
                    doc.setLineWidth(0.3);
                    doc.line(centerX - lastLineWidth / 2, lastLineY + 1.5, centerX + lastLineWidth / 2, lastLineY + 1.5);
                    doc.setLineWidth(0.1);
                }

                drawY += nameGap;

                const indHsCode = getProductIndHsCode(prod, pIdx);
                const isIndHsEnabled = Boolean(indHsCode && isIndianHsCodeEnabled(prod, pIdx));
                if (isIndHsEnabled) {
                    const bdHsLine = `H.S. CODE NO.${prod.hsCode || ''} (BD)`;
                    const indHsLine = `H.S. CODE NO.${indHsCode} (IND)`;
                    const bdFS = fitFontSizeOneLine(doc, bdHsLine, maxPNameWidth, hsCodeFS, 7, 'bold');
                    doc.setFontSize(bdFS);
                    doc.text(bdHsLine, centerX, drawY, { align: 'center' });
                    drawY += 5;
                    const indFS = fitFontSizeOneLine(doc, indHsLine, maxPNameWidth, hsCodeFS, 7, 'bold');
                    doc.setFontSize(indFS);
                    doc.text(indHsLine, centerX, drawY, { align: 'center' });
                } else {
                    const hsCodeLine = `H.S. CODE NO.${prod.hsCode || ''}`;
                    const curHsFS = fitFontSizeOneLine(doc, hsCodeLine, maxPNameWidth, hsCodeFS, 7, 'bold');
                    doc.setFontSize(curHsFS);
                    doc.text(hsCodeLine, centerX, drawY, { align: 'center' });
                }
                const hasFreight = prod.freight && parseFloat(prod.freight) > 0;
                const shouldDrawSaftaInside = showSafta && pIdx === productsList.length - 1 && (!hasFreight || productsList.length === 1);
                if (shouldDrawSaftaInside) {
                    drawY += 1.5;
                    doc.setDrawColor(0, 0, 0);
                    doc.setLineWidth(0.1);
                    doc.line(cellX, drawY, cellX + cellWidth, drawY);

                    drawY += 5;
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(9);
                    doc.text("THE CERTIFICATE OF ORIGIN UNDER SAFTA", centerX, drawY, { align: 'center' });
                    drawY += 4.5;
                    doc.text("(South Asian Free Trade Area)", centerX, drawY, { align: 'center' });
                    drawY += 5.5;
                }

                if (productsList.length === 1) {
                    let descY = drawY + 6;
                    let endY = drawDescriptionBlock(cellX + 3, descY, certFontSize, cellWidth - 6);

                    if (record.productsImage) {
                        try {
                            const imgProps = doc.getImageProperties(record.productsImage);
                            const cellW = cellWidth - 6;
                            const cellBottom = data.cell.y + data.cell.height;
                            const remainingCellH = cellBottom - (endY + 2) - 3;
                            const maxImgH = Math.max(10, remainingCellH);
                            let imgW = cellW;
                            let imgH = (imgProps.height * imgW) / imgProps.width;
                            if (imgH > maxImgH) {
                                imgH = maxImgH;
                                imgW = (imgProps.width * imgH) / imgProps.height;
                            }
                            const imgX = cellX + 3 + (cellW - imgW) / 2;
                            doc.addImage(record.productsImage, imgProps.fileType || 'PNG', imgX, endY + 2, imgW, imgH);
                        } catch (e) {
                            console.error('Error drawing productsImage in single-row cell:', e);
                        }
                    } else if (record.productsText) {
                        try {
                            doc.setFont("helvetica", "normal");
                            doc.setFontSize(8);
                            const textLines = doc.splitTextToSize(record.productsText, cellWidth - 6);
                            textLines.forEach((line, idx) => {
                                doc.text(line, cellX + 3, endY + 4 + (idx * 3.5));
                            });
                        } catch (e) {
                            console.error('Error drawing productsText in single-row cell:', e);
                        }
                    }
                }

                doc.setFont("helvetica", "normal");
                doc.setFontSize(8.5);
            }

            if (data.section === 'body' && data.column.index === 0 && data.row.index === tableBody.length - 1 && productsList.length > 1) {
                const cellX = data.cell.x;
                const cellY = data.cell.y;
                const cellWidth = data.cell.width;
                const cellHeight = data.cell.height;
                let descY = cellY + 4;
                let endY = drawDescriptionBlock(cellX + 3, descY, certFontSize, cellWidth - 6);

                if (record.productsImage) {
                    try {
                        const imgProps = doc.getImageProperties(record.productsImage);
                        const cellW = cellWidth - 6;
                        const cellBottom = cellY + cellHeight;
                        const remainingCellH = cellBottom - (endY + 2) - 3;
                        const maxImgH = Math.max(10, remainingCellH);
                        let imgW = cellW;
                        let imgH = (imgProps.height * imgW) / imgProps.width;
                        if (imgH > maxImgH) {
                            imgH = maxImgH;
                            imgW = (imgProps.width * imgH) / imgProps.height;
                        }
                        const imgX = cellX + 3 + (cellW - imgW) / 2;
                        doc.addImage(record.productsImage, imgProps.fileType || 'PNG', imgX, endY + 2, imgW, imgH);
                    } catch (e) {
                        console.error('Error drawing productsImage in multi-row cell:', e);
                    }
                } else if (record.productsText) {
                    try {
                        doc.setFont("helvetica", "normal");
                        doc.setFontSize(8);
                        const textLines = doc.splitTextToSize(record.productsText, cellWidth - 6);
                        textLines.forEach((line, idx) => {
                            doc.text(line, cellX + 3, endY + 2 + (idx * 3.5));
                        });
                    } catch (e) {
                        console.error('Error drawing productsText in multi-row cell:', e);
                    }
                }
            }

            if (data.section === 'body'
                && [1, 2, 3].includes(data.column.index)
                && firstRowIndexForProduct.includes(data.row.index)) {
                const pIdx = firstRowIndexForProduct.indexOf(data.row.index);
                drawProductNumericCells(
                    pIdx,
                    data.cell.x,
                    data.cell.y,
                    data.cell.width,
                    data.column.index
                );
            }

            if (data.section === 'body' && saftaRowIndex >= 0 && (data.row.index === saftaRowIndex || data.row.index === saftaRowIndex + 1)) {
                const borderY = data.row.index === saftaRowIndex ? data.cell.y + data.cell.height : data.cell.y;
                doc.setDrawColor(255, 255, 255);
                doc.setLineWidth(1.5);
                doc.line(data.cell.x + 0.5, borderY, data.cell.x + data.cell.width - 0.5, borderY);
                doc.setDrawColor(0, 0, 0);
                doc.setLineWidth(0.1);
                doc.line(data.cell.x, borderY - 1, data.cell.x, borderY + 1);
                doc.line(data.cell.x + data.cell.width, borderY - 1, data.cell.x + data.cell.width, borderY + 1);
            }
        },
        didDrawPage: (data) => {
            y = data.cursor.y;
        }
    });
    y = doc.lastAutoTable.finalY;

    // Ensure all content fits on the page by checking remaining space for the footer
    const footerMinSpace = 18; // minimum space needed for Amount Chargeable + Declaration + Signature
    if (pageHeight - margin - y < footerMinSpace) {
        doc.addPage();
        // Redraw page border for the new page
        doc.setDrawColor(0);
        doc.setLineWidth(0.1);
        doc.rect(margin, margin + 8, contentWidth, pageHeight - (2 * margin) - 8);
        y = margin + 10;
    }

    // Total Row
    let grandTotal = 0;
    productsList.forEach(prod => {
        const amt = parseFloat(prod.amount) || 0;
        const frt = parseFloat(prod.totalFreight) || 0;
        grandTotal += amt + frt;
    });
    if (grandTotal === 0 && record.totalAmount) {
        grandTotal = parseFloat(record.totalAmount) || 0;
    }

    const boxBottom = margin + 10 + (pageHeight - (2 * margin) - 10);
    const sigColWidth = 58;
    const sigColX = pageWidth - margin - sigColWidth;
    const totalY = y;

    const amountLabel = "Amount Chargeable (In words) USD ";
    let wordsVal = String(record.totalAmountWords || numberToWordsUSD(grandTotal)).replace(/\s+/g, ' ').trim();
    wordsVal = wordsVal.replace(/^(?:US\s*Dollar\s*:?|USD\s*:?)\s*/i, '');
    const declText = "We declare that this invoice-cum-packing list shows the actual price and details of the goods described and that all particulars are true and correct.\nWe do certify that we have no local agent in Bangladesh and the quoted price is net and no commission is payable.";
    const declTextWidth = sigColX - margin - 8;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    const totalVal = grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 });
    const totalReserved = doc.getTextWidth(totalVal) + 10;
    const amountLineWidth = contentWidth - totalReserved;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    const labelWidth = doc.getTextWidth(amountLabel);
    const wordsMaxWidth = amountLineWidth - labelWidth - 4;
    const wordsFontSize = fitFontSizeOneLine(doc, wordsVal, wordsMaxWidth, 10.5, 6.5, 'bold');

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const declLines = doc.splitTextToSize(declText, declTextWidth);
    const declLineH = 3.3;
    const amountRowHeight = 6;
    const amountLineY = totalY + (amountRowHeight / 2) + 1.2;
    const declY = totalY + amountRowHeight;
    const declBoxHeight = boxBottom - declY;
    const sigImageHeight = 18; // standard system-wide signature height
    const sigImgY = declY + (declBoxHeight - sigImageHeight) / 2;

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.1);
    doc.line(margin, totalY, pageWidth - margin, totalY);
    doc.line(margin, declY, pageWidth - margin, declY);
    doc.line(margin, boxBottom, pageWidth - margin, boxBottom);
    doc.line(margin, totalY, margin, boxBottom);
    doc.line(pageWidth - margin, totalY, pageWidth - margin, boxBottom);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(amountLabel, margin + 2, amountLineY);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(wordsFontSize);
    const wordsX = margin + 2 + labelWidth;
    let wordsWidth = doc.getTextWidth(wordsVal);
    const wordsOpts = { baseline: 'alphabetic' };
    if (wordsWidth > wordsMaxWidth && wordsVal.length > 1) {
        wordsOpts.charSpace = (wordsMaxWidth - wordsWidth) / (wordsVal.length - 1);
    }
    doc.text(wordsVal, wordsX, amountLineY, wordsOpts);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(totalVal, pageWidth - margin - 3, amountLineY, { align: 'right' });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("DECLARATION:", margin + 2, declY + 3.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    declLines.forEach((line, idx) => {
        doc.text(line, margin + 2, declY + 7.5 + (idx * declLineH));
    });

    const sigImageWidth = sigColWidth - 10;
    const sigImageX = sigColX + 5;
    const exporterSignature = record.exporterSignature || pi?.exporterSignature || exporter?.signature || '';

    if (exporterSignature) {
        try {
            doc.addImage(exporterSignature, 'PNG', sigImageX, sigImgY, sigImageWidth, sigImageHeight);
        } catch (e) {
            console.error('Error adding exporter signature to PDF:', e);
        }
    }

    const enrichedProductsList = productsList.map((prod, idx) => {
        const indHsCode = getProductIndHsCode(prod, idx);
        const isIndHsEnabled = Boolean(indHsCode && isIndianHsCodeEnabled(prod, idx));
        return {
            ...prod,
            bagCount: prod.bagCount,
            packingType: prod.packingType,
            hsCodeInd: indHsCode,
            showIndHsCode: isIndHsEnabled,
            freight: prod.freight || '',
            totalFreight: prod.totalFreight || ''
        };
    });

    const trLcNo = lc?.lcNo || record.lcNumber || '';
    const trLcDate = lc?.openingDate ? formatDate(lc.openingDate) : (lc?.lcDate ? formatDate(lc.lcDate) : (record.lcDate ? formatDate(record.lcDate) : ''));
    const trBankBin = resolvedBankBin || '';
    const trIrc = importer?.irc || '';
    const trTin = importer?.tin || '';
    const trBin = importer?.bin || '';
    const trPiNo = isPiRevised ? (record.piNumber || '') : (pi?.piNumber || record.piNumber || '');
    const trPiDate = isPiRevised ? formatDate(record.piDate) : (pi?.date ? formatDate(pi.date) : (record.piDate ? formatDate(record.piDate) : ''));

    const cnDateStr = lc?.marineCNDate ? formatDate(lc.marineCNDate) : '';
    let trCoverNote = lc?.marineCoverNote || '';
    if (trCoverNote && cnDateStr) {
        trCoverNote = `${trCoverNote} DATED.${cnDateStr}`;
    }

    let trAmendmentLine = '';
    if (record.lcAmendment) {
        if (lc?.amendments?.length > 0) {
            const cleanLcAmendment = record.lcAmendment.toUpperCase();
            let matchedAmnd = lc.amendments.find(a => {
                const aNo = (a.amendmentNo || '').toUpperCase();
                return aNo && (cleanLcAmendment.includes(aNo) || aNo.includes(cleanLcAmendment));
            });
            if (!matchedAmnd) {
                matchedAmnd = lc.amendments[lc.amendments.length - 1];
            }
            if (matchedAmnd && (matchedAmnd.addnNo || matchedAmnd.amendmentNo)) {
                let amndDate = matchedAmnd.addnDate || matchedAmnd.amendmentDate;
                let amndDateStr = amndDate ? formatDate(amndDate) : '';
                if (!amndDateStr) {
                    const dateMatch = record.lcAmendment.match(/DATE:\s*([^\s]+)/i);
                    if (dateMatch) {
                        amndDateStr = dateMatch[1];
                    }
                }
                const addnLabel = matchedAmnd.addnNo ? matchedAmnd.addnNo : matchedAmnd.amendmentNo;
                trCoverNote += ` & ${addnLabel}${amndDateStr ? `, DATE. ${amndDateStr}` : ''}`;
            }
        }

        let amndNo = '';
        const amndNoMatch = record.lcAmendment.match(/(?:AMENDMENT|ADDN)\s*(?:NO)?[:\.\-\s]+([A-Za-z0-9\/\-_]+)/i);
        if (amndNoMatch) {
            const rawNo = amndNoMatch[1].replace(/^[-:\s]+|[-:\s]+$/g, '');
            if (rawNo && rawNo.toUpperCase() !== 'DATE') {
                amndNo = rawNo;
            }
        }
        const amndDateMatch = record.lcAmendment.match(/DATE[:\.\s]+([^\s]+)/i);
        const amndDate = amndDateMatch ? amndDateMatch[1] : '';
        if (amndNo) {
            trAmendmentLine = `AMENDMENT NO - ${amndNo}${amndDate ? ` DATE: ${amndDate}` : ''}`;
        } else {
            trAmendmentLine = record.lcAmendment.replace(/ADDN\s*NO/gi, 'AMENDMENT NO').replace(/ADDN/gi, 'AMENDMENT NO');
        }
    }
    const trPiGrandTotal = (grandTotal > 0 ? grandTotal : '') || pi?.grandTotal || record.totalAmount || record.grandTotal || '';

    await appendTrTemplatePage(doc, {
        ...record,
        bankName,
        branchName,
        productsList: enrichedProductsList,
        lcNo: trLcNo,
        lcDate: trLcDate,
        bankBin: trBankBin,
        ircNo: trIrc,
        tinNo: trTin,
        binNo: trBin,
        piNo: trPiNo,
        piDate: trPiDate,
        coverNote: trCoverNote,
        amendmentLine: trAmendmentLine,
        piGrandTotal: trPiGrandTotal,
        showIndHsCode: enrichedProductsList.some(p => p.showIndHsCode),
        packingType: record.packingType || pi?.packingType || '',
        certification: record.certification || pi?.certification || ''
    }, trSetups);

    await appendNocApplicationPage(doc, {
        ...record,
        bankName,
        branchName,
        productsList: enrichedProductsList,
        lcNo: trLcNo,
        lcDate: trLcDate,
        piGrandTotal: trPiGrandTotal,
        countryOrigin,
        portOfDischarge
    }, { piRecords, lcRecords, importers, exporters, banks, ipRecords, products });

    // Open in new tab with clean related filename
    const plNum = record.packingListNumber || record.lcNo || record.invoiceNo || 'Draft';
    const fileName = `Packing_List_${plNum}`;
    openPdfDocument(doc, fileName);
};
